-- AI agents as chat participants (see AGENT-BRIDGE.md).
-- An agent is a locked auth user + profile, so it can be a chat_member and a
-- messages.sender_id. The edge function `agent-bridge` is the only writer.

create table if not exists agents (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references auth.users(id) on delete cascade,
  profile_id  uuid not null unique references auth.users(id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 40),
  endpoint    text not null,
  enabled     boolean not null default true,
  created_at  timestamptz not null default now()
);
create index if not exists agents_owner_idx on agents (owner_id);

-- Bearer tokens live apart from agents so they can never be selected by a client.
create table if not exists agent_secrets (
  agent_id uuid primary key references agents(id) on delete cascade,
  token    text not null
);

alter table agents        enable row level security;
alter table agent_secrets enable row level security;   -- no policies: service role only

revoke all on agents, agent_secrets from anon;
revoke all on agent_secrets from authenticated;
revoke insert, update on agents from authenticated;     -- created/edited by the edge function only

drop policy if exists agents_owner_read on agents;
create policy agents_owner_read on agents for select to authenticated
  using (owner_id = auth.uid());

drop policy if exists agents_owner_delete on agents;
create policy agents_owner_delete on agents for delete to authenticated
  using (owner_id = auth.uid());

-- Agent accounts are private to their owner: invisible in people search and in
-- direct profile reads for everyone else. security definer is needed because
-- other users cannot read the agents table.
create or replace function is_hidden_agent(p_id uuid)
returns boolean language plpgsql security definer stable set search_path = public as $$
begin
  return exists (select 1 from agents a where a.profile_id = p_id and a.owner_id is distinct from auth.uid());
end $$;
revoke all on function is_hidden_agent(uuid) from public, anon;
grant execute on function is_hidden_agent(uuid) to authenticated;

drop policy if exists profiles_read on profiles;
create policy profiles_read on profiles for select to authenticated
  using (id = auth.uid() or (not blocked_between(id, auth.uid()) and not is_hidden_agent(id)));

-- Same as the live (hardened) version, plus the is_hidden_agent filter.
create or replace function search_people(p_query text, p_limit int default 25)
returns table (id uuid, display_name text, photo_url text, about text, blocked boolean)
language plpgsql security definer stable set search_path = public as $$
begin
  perform check_pin_rate_limit('search_people', 20, 1);
  return query
    select p.id, p.display_name,
           case when field_visible(p.id, auth.uid(), s.photo_vis) then p.photo_url end,
           case when field_visible(p.id, auth.uid(), s.about_vis) then p.about end,
           exists (select 1 from blocks b where b.blocker_id = auth.uid() and b.blocked_id = p.id)
      from profiles p left join user_settings s on s.user_id = p.id
     where p.id <> auth.uid()
       and not blocked_between(p.id, auth.uid())
       and not is_hidden_agent(p.id)
       and (p.display_name ilike '%'||p_query||'%' or lower(p.email) = lower(p_query))
     order by p.display_name limit p_limit;
end $$;
