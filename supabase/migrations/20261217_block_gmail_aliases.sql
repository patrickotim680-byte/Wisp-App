-- Block Gmail alias abuse at signup (extends the Before User Created hook).
-- Keeps the existing disposable-domain check by renaming it and calling it first.

do $$
begin
  if to_regprocedure('public.hook_before_user_created_domains(jsonb)') is null
     and to_regprocedure('public.hook_before_user_created(jsonb)') is not null then
    alter function public.hook_before_user_created(jsonb)
      rename to hook_before_user_created_domains;
  end if;
end $$;

-- Canonical Gmail form: lowercase, no dots, no +tag, googlemail.com -> gmail.com.
create or replace function public.gmail_canonical(addr text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when split_part(lower(addr), '@', 2) in ('gmail.com', 'googlemail.com')
    then replace(split_part(split_part(lower(addr), '@', 1), '+', 1), '.', '') || '@gmail.com'
    else null
  end
$$;

create or replace function public.hook_before_user_created(event jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  r     jsonb;
  addr  text := lower(coalesce(event->'user'->>'email', ''));
  canon text;
begin
  -- 1) existing disposable-domain check
  if to_regprocedure('public.hook_before_user_created_domains(jsonb)') is not null then
    execute 'select public.hook_before_user_created_domains($1)' into r using event;
    if r->'error' is not null then
      return r;
    end if;
  end if;

  -- 2) Gmail aliases
  canon := public.gmail_canonical(addr);
  if canon is not null then
    if position('+' in split_part(addr, '@', 1)) > 0 then
      return jsonb_build_object('error', jsonb_build_object(
        'http_code', 400,
        'message', 'Please use your main email address without a "+" part.'));
    end if;
    if exists (
      select 1 from auth.users u
      where lower(u.email) like any (array['%@gmail.com', '%@googlemail.com'])
        and public.gmail_canonical(u.email) = canon
    ) then
      return jsonb_build_object('error', jsonb_build_object(
        'http_code', 400,
        'message', 'An account with this email address already exists.'));
    end if;
  end if;

  return '{}'::jsonb;
end;
$$;

grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;
grant execute on function public.gmail_canonical(text) to supabase_auth_admin;
revoke execute on function public.hook_before_user_created(jsonb) from authenticated, anon, public;
revoke execute on function public.gmail_canonical(text) from authenticated, anon, public;
