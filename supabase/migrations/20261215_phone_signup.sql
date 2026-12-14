-- Phone sign-ups have no email, so the display name needs a last fallback.
create or replace function handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, email, display_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email,'@',1), 'New user'))
  on conflict (id) do nothing;
  insert into user_settings (user_id) values (new.id) on conflict do nothing;
  insert into presence (user_id) values (new.id) on conflict do nothing;
  return new;
end $$;
