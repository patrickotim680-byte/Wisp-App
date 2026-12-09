-- Wisp security hardening pass 1.
-- - Removes anonymous EXECUTE from public SECURITY DEFINER functions.
-- - Fixes mutable search_path on touch_updated_at().
-- - Restricts message updates to the sender or chat admins.
-- - Adds safer storage MIME restrictions for public/profile buckets.
-- - Adds WITH CHECK to public bucket update policy so an update cannot move an
--   object outside the owner's folder.

begin;

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end $$;

revoke execute on all functions in schema public from public;
revoke execute on all functions in schema public from anon;
grant execute on all functions in schema public to authenticated;
alter default privileges in schema public revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon;
alter default privileges in schema public grant execute on functions to authenticated;

drop policy if exists messages_update on public.messages;
create policy messages_update on public.messages for update to authenticated
  using (sender_id = auth.uid() or public.is_admin(chat_id))
  with check (sender_id = auth.uid() or public.is_admin(chat_id));

drop policy if exists own_public_update on storage.objects;
create policy own_public_update on storage.objects for update to authenticated
  using (
    bucket_id = any (array['avatars'::text, 'wallpapers'::text, 'sounds'::text])
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = any (array['avatars'::text, 'wallpapers'::text, 'sounds'::text])
    and (storage.foldername(name))[1] = auth.uid()::text
  );

update storage.buckets
   set allowed_mime_types = array['image/jpeg','image/png','image/webp','image/gif']::text[],
       file_size_limit = 5242880
 where id = 'avatars';

update storage.buckets
   set allowed_mime_types = array['image/jpeg','image/png','image/webp']::text[],
       file_size_limit = 10485760
 where id = 'wallpapers';

update storage.buckets
   set allowed_mime_types = array['audio/mpeg','audio/mp3','audio/ogg','audio/wav','audio/webm','audio/mp4']::text[],
       file_size_limit = 5242880
 where id = 'sounds';

update storage.buckets
   set allowed_mime_types = array['audio/webm','audio/ogg','audio/wav','audio/mpeg','audio/mp4']::text[],
       file_size_limit = 26214400
 where id = 'voice';

commit;
