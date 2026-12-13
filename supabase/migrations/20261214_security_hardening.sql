-- Security hardening (2026-12-14). Safe to re-run.
-- 1. delete-for-everyone: admin rights apply to groups only, never a DM
-- 2. messages can no longer be rewritten through direct UPDATEs
-- 3. nobody can change their own role, or add themselves to a chat
-- 4. owner can't be removed/demoted by an admin; DMs have no roles

create or replace function delete_for_everyone(p_message uuid)
returns void language plpgsql security definer set search_path = public as $$
declare m messages; grp boolean;
begin
  select * into m from messages where id = p_message;
  if m.id is null or not is_member(m.chat_id) then raise exception 'not allowed'; end if;
  -- admin rights apply to groups only; in a DM nobody can delete the other person's messages
  grp := exists (select 1 from chats c where c.id = m.chat_id and c.type <> 'dm');
  if m.sender_id <> auth.uid() and not (grp and is_admin(m.chat_id)) then raise exception 'not allowed'; end if;
  if m.sender_id = auth.uid() and m.created_at < now() - interval '1 hour' and not (grp and is_admin(m.chat_id)) then
    raise exception 'delete-for-everyone window (1 hour) has passed';
  end if;
  update messages set deleted_all = true, body = null, cipher = null, iv = null,
                      attachment = null, kind = 'text' where id = p_message;
end $$;

create or replace function edit_message(p_message uuid, p_body text)
returns void language plpgsql security definer set search_path = public as $$
declare m messages;
begin
  select * into m from messages where id = p_message;
  if m.id is null or m.sender_id is distinct from auth.uid() then raise exception 'not your message'; end if;
  if m.deleted_all then raise exception 'message was deleted'; end if;
  if m.created_at < now() - interval '15 minutes' then raise exception 'edit window (15 min) has passed'; end if;
  update messages set body = p_body, edited_at = now() where id = p_message;
end $$;

create or replace function remove_member(p_chat uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin(p_chat) then raise exception 'admins only'; end if;
  if exists (select 1 from chats where id = p_chat and type = 'dm') then
    raise exception 'nobody can be removed from a direct chat';
  end if;
  if p_user <> auth.uid() and exists (select 1 from chat_members where chat_id = p_chat and user_id = p_user and role = 'owner') then
    raise exception 'the owner cannot be removed';
  end if;
  delete from chat_members where chat_id = p_chat and user_id = p_user;
  insert into messages (chat_id, sender_id, kind, body)
  values (p_chat, auth.uid(), 'system',
          (select display_name from profiles where id = p_user) || ' was removed');
end $$;

create or replace function set_member_role(p_chat uuid, p_user uuid, p_role member_role)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin(p_chat) then raise exception 'admins only'; end if;
  if exists (select 1 from chats where id = p_chat and type = 'dm') then
    raise exception 'roles do not apply to a direct chat';
  end if;
  -- only the owner can hand out, take away or change ownership
  if (p_role = 'owner' or exists (select 1 from chat_members where chat_id = p_chat and user_id = p_user and role = 'owner'))
     and not exists (select 1 from chat_members where chat_id = p_chat and user_id = auth.uid() and role = 'owner') then
    raise exception 'only the owner can change ownership';
  end if;
  update chat_members set role = p_role where chat_id = p_chat and user_id = p_user;
end $$;

-- messages are only ever changed through the security-definer functions (edit_message,
-- delete_for_everyone, toggle_pin, mark_view_once_seen, ...). No direct UPDATE policy: with
-- one, any sender could rewrite or un-delete their own rows and any admin could rewrite
-- other people's messages straight through the API.
drop policy if exists messages_update on messages;

drop policy if exists members_insert on chat_members;
create policy members_insert on chat_members for insert to authenticated
  with check (
    role = 'member'                                             -- nobody can add themselves as admin/owner
    and exists (select 1 from chats c where c.id = chat_id and c.type <> 'dm')
    and (case when (select perm_add_members from chats c where c.id = chat_id) = 'everyone'
              then is_member(chat_id) else is_admin(chat_id) end)
  );                                                            -- joining by invite goes through join_via_invite()

drop policy if exists members_update on chat_members;
create policy members_update on chat_members for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());   -- your own row only

drop policy if exists chats_update on chats;
create policy chats_update on chats for update to authenticated
  using (case when perm_edit_info = 'everyone' or type = 'dm' then is_member(id) else is_admin(id) end)
  with check (is_member(id));

-- a member can change their own personal settings (pin, mute, wallpaper...) but never their
-- role or which chat/user the row belongs to; that goes through set_member_role() only
create or replace function guard_member_columns()
returns trigger language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon')
     and (new.role is distinct from old.role or new.chat_id <> old.chat_id
          or new.user_id <> old.user_id or new.joined_at is distinct from old.joined_at) then
    raise exception 'role and membership can only be changed by the chat admin functions';
  end if;
  return new;
end $$;
drop trigger if exists chat_members_guard on chat_members;
create trigger chat_members_guard before update on chat_members
  for each row execute function guard_member_columns();

drop policy if exists members_delete on chat_members;
create policy members_delete on chat_members for delete to authenticated
  using (user_id = auth.uid());                                  -- removing someone else goes through remove_member()

-- DMs: the starter was stored as 'owner'. Make both people plain members.
update chat_members m set role = 'member' from chats c where c.id = m.chat_id and c.type = 'dm' and m.role <> 'member';
