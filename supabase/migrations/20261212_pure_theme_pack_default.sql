-- Pure (neutral white / true black) becomes the default theme pack.
--
-- theme_pack was added with default 'cream' before the app had any picker for
-- it, so every existing 'cream' row is the old default rather than a choice
-- someone made. Move those to 'pure'. Anyone who picks Cream from
-- Settings -> Chats -> Theme afterwards keeps it: this runs once.
--
-- Idempotent: the second run finds no 'cream' rows to move that were not
-- chosen after this ran, so run it once, at deploy time.

alter table public.user_settings alter column theme_pack set default 'pure';
update public.user_settings set theme_pack = 'pure' where theme_pack = 'cream';
