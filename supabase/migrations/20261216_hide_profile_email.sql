-- Hide email addresses from other users (column privileges).
revoke select on profiles from anon, authenticated;
grant select (id, display_name, photo_url, about, created_at, updated_at) on profiles to authenticated;
