-- Moderation: staff roles, report review, suspend / ban / restore, audit log.
-- All authorization lives here in the database. The /admin page is only a client.

-- ── staff ───────────────────────────────────────────────────────────────────
create table if not exists staff_members (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  role       text not null check (role in ('moderator', 'admin')),
  created_at timestamptz not null default now()
);
alter table staff_members enable row level security;   -- no policies: functions only

-- ── report review state ─────────────────────────────────────────────────────
alter table reports add column if not exists status          text not null default 'open';
alter table reports add column if not exists reviewed_by     uuid references auth.users(id) on delete set null;
alter table reports add column if not exists reviewed_at     timestamptz;
alter table reports add column if not exists resolution_note text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'reports_status_check') then
    alter table reports add constraint reports_status_check check (status in ('open', 'dismissed', 'actioned'));
  end if;
end $$;
create index if not exists reports_status_idx on reports (status, created_at desc);
create index if not exists reports_user_idx   on reports (user_id);

-- ── sanctions (one row per suspension / ban; never deleted, only lifted) ───
create table if not exists user_sanctions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  kind       text not null check (kind in ('suspension', 'ban')),
  reason     text not null,
  report_id  uuid references reports(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz,                    -- null = until restored
  lifted_at  timestamptz,
  lifted_by  uuid references auth.users(id) on delete set null,
  lift_note  text
);
create index if not exists user_sanctions_active_idx on user_sanctions (user_id) where lifted_at is null;
alter table user_sanctions enable row level security;  -- no policies: functions only

-- ── audit log (append-only; survives deleted accounts, so no foreign keys) ──
create table if not exists moderation_log (
  id          uuid primary key default gen_random_uuid(),
  actor_id    uuid,
  action      text not null,
  target_user uuid,
  report_id   uuid,
  detail      jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists moderation_log_created_idx on moderation_log (created_at desc);
alter table moderation_log enable row level security;  -- no policies: functions only

revoke all on staff_members, user_sanctions, moderation_log from anon, authenticated;

-- ── private helpers (not callable from the API) ────────────────────────────
create or replace function _mod_guard(p_need text default 'moderator')
returns text language plpgsql stable security definer set search_path = public as $$
declare r text;
begin
  select role into r from staff_members where user_id = auth.uid();
  if r is null or (p_need = 'admin' and r <> 'admin') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return r;
end $$;

create or replace function _mod_log(p_action text, p_target uuid, p_report uuid, p_detail jsonb)
returns void language sql security definer set search_path = public as $$
  insert into moderation_log (actor_id, action, target_user, report_id, detail)
  values (auth.uid(), p_action, p_target, p_report, coalesce(p_detail, '{}'::jsonb));
$$;

-- ── enforcement ─────────────────────────────────────────────────────────────
-- Sign-in and token refresh are blocked through auth.users.banned_until. An access
-- token that was already issued stays valid for up to its lifetime (1 hour by
-- default), so sending messages is also blocked here, immediately.
create or replace function is_suspended()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from user_sanctions s
    where s.user_id = auth.uid() and s.lifted_at is null
      and (s.expires_at is null or s.expires_at > now())
  )
$$;

drop policy if exists messages_not_suspended on messages;
create policy messages_not_suspended on messages as restrictive for insert to authenticated
  with check (not is_suspended());

-- ── staff API ───────────────────────────────────────────────────────────────
create or replace function admin_whoami()
returns text language sql stable security definer set search_path = public as $$
  select role from staff_members where user_id = auth.uid()
$$;

create or replace function admin_list_reports(p_status text default 'open', p_limit int default 50, p_before timestamptz default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  perform _mod_guard('moderator');
  select coalesce(jsonb_agg(t.j order by t.created_at desc), '[]'::jsonb) into v from (
    select r.created_at, jsonb_build_object(
      'id', r.id, 'created_at', r.created_at, 'status', r.status, 'reason', r.reason,
      'reporter_id', r.reporter_id, 'reporter_name', rp.display_name,
      'user_id', r.user_id, 'user_name', up.display_name,
      'message_id', r.message_id, 'message_kind', m.kind,
      'message_excerpt', case when m.id is not null and not m.deleted_all and m.cipher is null and c.e2ee is not true
                              then left(m.body, 500) end,
      'message_encrypted', (m.id is not null and (m.cipher is not null or c.e2ee is true)),
      'user_open_reports', (select count(*) from reports r2 where r2.user_id = r.user_id and r2.status = 'open'),
      'user_total_reports', (select count(*) from reports r2 where r2.user_id = r.user_id),
      'user_sanctioned', exists (select 1 from user_sanctions s where s.user_id = r.user_id and s.lifted_at is null
                                 and (s.expires_at is null or s.expires_at > now())),
      'reviewed_at', r.reviewed_at, 'resolution_note', r.resolution_note
    ) as j
    from reports r
    left join profiles rp on rp.id = r.reporter_id
    left join profiles up on up.id = r.user_id
    left join messages m  on m.id = r.message_id
    left join chats c     on c.id = m.chat_id
    where (p_status = 'all' or r.status = p_status)
      and (p_before is null or r.created_at < p_before)
    order by r.created_at desc
    limit least(greatest(p_limit, 1), 100)
  ) t;
  return v;
end $$;

create or replace function admin_resolve_report(p_report uuid, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform _mod_guard('moderator');
  if p_status not in ('dismissed', 'actioned') then raise exception 'bad status'; end if;
  update reports set status = p_status, reviewed_by = auth.uid(), reviewed_at = now(),
         resolution_note = nullif(left(btrim(coalesce(p_note, '')), 500), '')
   where id = p_report;
  if not found then raise exception 'report not found'; end if;
  perform _mod_log('report_' || p_status, (select user_id from reports where id = p_report), p_report,
                   jsonb_build_object('note', nullif(btrim(coalesce(p_note, '')), '')));
end $$;

create or replace function admin_find_users(p_query text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb; q text := lower(btrim(coalesce(p_query, '')));
begin
  perform _mod_guard('moderator');
  if length(q) < 3 then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(t.j order by t.created_at desc), '[]'::jsonb) into v from (
    select u.created_at, jsonb_build_object(
      'id', u.id, 'display_name', p.display_name, 'email', u.email, 'phone', u.phone, 'created_at', u.created_at,
      'sanctioned', exists (select 1 from user_sanctions s where s.user_id = u.id and s.lifted_at is null
                            and (s.expires_at is null or s.expires_at > now()))
    ) as j
    from auth.users u left join profiles p on p.id = u.id
    where u.id::text = q
       or strpos(lower(coalesce(u.email, '')), q) > 0
       or strpos(lower(coalesce(p.display_name, '')), q) > 0
       or strpos(coalesce(u.phone, ''), q) > 0
    order by u.created_at desc
    limit 20
  ) t;
  return v;
end $$;

create or replace function admin_user_overview(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  perform _mod_guard('moderator');
  select jsonb_build_object(
    'id', u.id, 'display_name', p.display_name, 'email', u.email, 'phone', u.phone,
    'created_at', u.created_at, 'last_sign_in_at', u.last_sign_in_at,
    'is_staff', exists (select 1 from staff_members sm where sm.user_id = u.id),
    'reports_filed', (select count(*) from reports r where r.reporter_id = u.id),
    'reports_against', (select count(*) from reports r where r.user_id = u.id),
    'active_sanction', (select to_jsonb(s) from user_sanctions s
                        where s.user_id = u.id and s.lifted_at is null and (s.expires_at is null or s.expires_at > now())
                        order by s.created_at desc limit 1),
    'sanctions', coalesce((select jsonb_agg(to_jsonb(s) order by s.created_at desc)
                           from user_sanctions s where s.user_id = u.id), '[]'::jsonb),
    'recent_reports', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'created_at', r.created_at,
                                  'status', r.status, 'reason', r.reason) order by r.created_at desc)
                                from (select * from reports where user_id = u.id order by created_at desc limit 20) r), '[]'::jsonb)
  ) into v
  from auth.users u left join profiles p on p.id = u.id
  where u.id = p_user;
  if v is null then raise exception 'user not found'; end if;
  return v;
end $$;

-- Moderators: suspend up to 30 days. Admins: any suspension, permanent bans.
create or replace function admin_sanction_user(p_user uuid, p_kind text, p_reason text,
                                               p_hours int default null, p_report uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare me_role text; sid uuid; exp timestamptz;
begin
  me_role := _mod_guard('moderator');
  if p_kind not in ('suspension', 'ban') then raise exception 'bad kind'; end if;
  if p_kind = 'ban' and me_role <> 'admin' then raise exception 'admins only' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'a reason is required'; end if;
  if p_user = auth.uid() then raise exception 'you cannot sanction yourself'; end if;
  if exists (select 1 from staff_members where user_id = p_user) then raise exception 'staff accounts cannot be sanctioned'; end if;
  if not exists (select 1 from auth.users where id = p_user) then raise exception 'user not found'; end if;
  if me_role <> 'admin' and exists (select 1 from user_sanctions where user_id = p_user and kind = 'ban' and lifted_at is null) then
    raise exception 'this user is banned; only an admin can change that' using errcode = '42501';
  end if;
  if p_kind = 'suspension' then
    if p_hours is null then
      if me_role <> 'admin' then raise exception 'choose a duration'; end if;
    elsif p_hours < 1 or p_hours > 720 then
      raise exception 'duration must be 1 to 720 hours';
    else
      exp := now() + make_interval(hours => p_hours);
    end if;
  end if;

  update user_sanctions set lifted_at = now(), lifted_by = auth.uid(), lift_note = 'replaced by a newer sanction'
   where user_id = p_user and lifted_at is null;
  insert into user_sanctions (user_id, kind, reason, report_id, created_by, expires_at)
  values (p_user, p_kind, btrim(p_reason), p_report, auth.uid(), exp)
  returning id into sid;

  -- Blocks sign-in and token refresh; deleting sessions signs them out everywhere.
  update auth.users set banned_until = coalesce(exp, now() + interval '100 years') where id = p_user;
  delete from auth.sessions where user_id = p_user;

  if p_report is not null then
    update reports set status = 'actioned', reviewed_by = auth.uid(), reviewed_at = now(),
           resolution_note = left(btrim(p_reason), 500)
     where id = p_report;
  end if;
  perform _mod_log(p_kind, p_user, p_report,
                   jsonb_build_object('reason', btrim(p_reason), 'expires_at', exp, 'sanction_id', sid));
  return sid;
end $$;

-- "Rewind": lifts the active suspension or ban. Nothing is ever deleted, so the
-- account comes back exactly as it was. Admins only.
create or replace function admin_restore_user(p_user uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform _mod_guard('admin');
  if length(btrim(coalesce(p_note, ''))) < 5 then raise exception 'a note is required'; end if;
  update user_sanctions set lifted_at = now(), lifted_by = auth.uid(), lift_note = btrim(p_note)
   where user_id = p_user and lifted_at is null;
  if not found then raise exception 'this user has no active suspension or ban'; end if;
  update auth.users set banned_until = null where id = p_user;
  perform _mod_log('restore', p_user, null, jsonb_build_object('note', btrim(p_note)));
end $$;

create or replace function admin_audit_log(p_limit int default 100)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  perform _mod_guard('admin');
  select coalesce(jsonb_agg(jsonb_build_object(
    'at', l.created_at, 'action', l.action,
    'actor_id', l.actor_id, 'actor_name', a.display_name,
    'target_user', l.target_user, 'target_name', t.display_name,
    'report_id', l.report_id, 'detail', l.detail) order by l.created_at desc), '[]'::jsonb) into v
  from (select * from moderation_log order by created_at desc limit least(greatest(p_limit, 1), 300)) l
  left join profiles a on a.id = l.actor_id
  left join profiles t on t.id = l.target_user;
  return v;
end $$;

-- ── privileges ──────────────────────────────────────────────────────────────
revoke execute on function _mod_guard(text), _mod_log(text, uuid, uuid, jsonb) from public, anon, authenticated;
revoke execute on function is_suspended(), admin_whoami(),
  admin_list_reports(text, int, timestamptz), admin_resolve_report(uuid, text, text),
  admin_find_users(text), admin_user_overview(uuid),
  admin_sanction_user(uuid, text, text, int, uuid), admin_restore_user(uuid, text),
  admin_audit_log(int) from public, anon;
grant execute on function is_suspended(), admin_whoami(),
  admin_list_reports(text, int, timestamptz), admin_resolve_report(uuid, text, text),
  admin_find_users(text), admin_user_overview(uuid),
  admin_sanction_user(uuid, text, text, int, uuid), admin_restore_user(uuid, text),
  admin_audit_log(int) to authenticated;
