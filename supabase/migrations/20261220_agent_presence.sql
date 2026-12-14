-- Agents never sign in, so their presence row went stale ("last seen 3:42 PM").
-- Mark every agent permanently online. Data only; schema.sql is unchanged.
insert into presence (user_id, is_online, last_seen)
select profile_id, true, now() from agents
on conflict (user_id) do update set is_online = true, last_seen = now();
