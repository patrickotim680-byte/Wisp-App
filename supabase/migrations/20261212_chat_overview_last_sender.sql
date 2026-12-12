-- Chat list: say who sent the last message and whether it was deleted, so the
-- list can show "You: hi", "Sam: hi" and "This message was deleted" instead of
-- "No messages yet". Return type changes, so the function has to be dropped
-- first. Safe to run more than once.
drop function if exists chat_overview();
create function chat_overview()
returns table (chat_id uuid, type chat_type, name text, icon_url text, other_id uuid,
               last_body text, last_kind msg_kind, last_at timestamptz, unread int,
               pinned boolean, archived boolean, muted boolean, folder_id uuid,
               locked boolean, e2ee boolean, disappear_seconds int, member_count int,
               last_sender uuid, last_deleted boolean)
language sql security definer stable set search_path = public as $$
  select c.id, c.type,
         coalesce(c.name, op.display_name),
         coalesce(c.icon_url, op.photo_url),
         o.user_id,
         (select case when m.deleted_all then null when m.cipher is not null then null else m.body end
            from messages m where m.chat_id = c.id and m.created_at >= me.cleared_at
            order by m.created_at desc limit 1),
         (select m.kind from messages m where m.chat_id = c.id and m.created_at >= me.cleared_at
            order by m.created_at desc limit 1),
         c.last_message_at,
         (select count(*)::int from messages m where m.chat_id = c.id
            and m.created_at > me.last_read_at and m.sender_id <> auth.uid()
            and (m.expires_at is null or m.expires_at > now())),
         me.pinned, me.archived,
         (me.mute_forever or coalesce(me.muted_until > now(), false)),
         me.folder_id, me.locked, c.e2ee, c.disappear_seconds,
         (select count(*)::int from chat_members k where k.chat_id = c.id),
         (select m.sender_id from messages m where m.chat_id = c.id and m.created_at >= me.cleared_at
            order by m.created_at desc limit 1),
         (select m.deleted_all from messages m where m.chat_id = c.id and m.created_at >= me.cleared_at
            order by m.created_at desc limit 1)
    from chat_members me
    join chats c on c.id = me.chat_id
    left join chat_members o on o.chat_id = c.id and o.user_id <> auth.uid() and c.type = 'dm'
    left join profiles op on op.id = o.user_id
   where me.user_id = auth.uid() and me.left_at is null
   order by me.pinned desc, c.last_message_at desc;
$$;

grant execute on function chat_overview() to authenticated;
