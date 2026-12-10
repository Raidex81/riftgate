-- Close the usernames table (Dec 2026). Supabase databases have been leaking all year
-- through tables the public "anon" key can read (UpGuard: 16,326 projects). Here anyone
-- could read every account's device id and birth date, and the device id is what lets an
-- account without a password set one -- a way to take such an account over.
-- Now: only id, username and created_at can be read; signing up and reading your own
-- profile go through functions that check the password or the login session.

-- 1. Sign up on the server (the old client inserted the row itself)
create or replace function public.r2_register(input_username text, input_password text, input_device_id text, input_date_of_birth date)
returns jsonb language plpgsql security definer set search_path = public, private, extensions as $$
begin
  if input_username is null or input_username !~ '^[A-Za-z0-9._-]{3,24}$' then
    return jsonb_build_object('success', false, 'error', 'Usernames are 3 to 24 letters, numbers, dots, dashes or underscores.');
  end if;
  if private.is_reserved_username(input_username) then
    return jsonb_build_object('success', false, 'error', 'That ending is reserved for admins. Pick another username.');
  end if;
  if input_password is null or length(input_password) < 8 or length(input_password) > 200 then
    return jsonb_build_object('success', false, 'error', 'Use at least 8 characters for your password.');
  end if;
  if input_device_id is null or length(input_device_id) < 8 or length(input_device_id) > 200 then
    return jsonb_build_object('success', false, 'error', 'Missing device id.');
  end if;
  if input_date_of_birth is not null and (input_date_of_birth < date '1900-01-01' or input_date_of_birth > current_date) then
    return jsonb_build_object('success', false, 'error', 'That date of birth doesn''t look right.');
  end if;
  if exists (select 1 from public.usernames where lower(username) = lower(input_username)) then
    return jsonb_build_object('success', false, 'error', 'That username is taken. Try another.', 'taken', true);
  end if;
  insert into public.usernames (username, device_id, date_of_birth) values (input_username, input_device_id, input_date_of_birth);
  insert into private.account_secrets as s (username, device_id, password_hash)
  values (input_username, input_device_id, crypt(input_password, gen_salt('bf', 12)))
  on conflict (username) do update set device_id = coalesce(s.device_id, excluded.device_id),
    password_hash = excluded.password_hash, updated_at = now();
  return jsonb_build_object('success', true);
exception when unique_violation then
  return jsonb_build_object('success', false, 'error', 'That username was just taken. Try another.', 'taken', true);
end $$;
revoke all on function public.r2_register(text, text, text, date) from public;
grant execute on function public.r2_register(text, text, text, date) to anon, authenticated;

-- 2. Your own birth date and mature-content choice, for a signed-in session only
create or replace function public.r2_my_profile(input_username text, input_token text)
returns jsonb language plpgsql security definer set search_path = public, private as $$
declare v record;
begin
  if not private.r2_session_ok(input_username, input_token) then
    return jsonb_build_object('success', false, 'error', 'Not signed in.');
  end if;
  select date_of_birth, show_mature_content into v from public.usernames where username = input_username;
  return jsonb_build_object('success', true, 'dateOfBirth', v.date_of_birth, 'showMatureContent', coalesce(v.show_mature_content, false));
end $$;
revoke all on function public.r2_my_profile(text, text) from public;
grant execute on function public.r2_my_profile(text, text) to anon, authenticated;

-- 3. The table: readable usernames only; no direct writes
revoke all on table public.usernames from anon, authenticated;
grant select (id, username, created_at) on table public.usernames to anon, authenticated;
drop policy if exists "Allow public insert" on public.usernames;

-- 4. Old functions that changed an account with no password or session at all
revoke execute on function public.set_own_login_password(text, text) from public, anon, authenticated;
revoke execute on function public.set_own_date_of_birth(text, date) from public, anon, authenticated;
revoke execute on function public.set_own_mature_content_preference(text, boolean) from public, anon, authenticated;
revoke execute on function public.mark_suggestion_fix_applied(uuid, text) from public, anon, authenticated;

-- 5. Suggestions: nobody posts under an admin's name, and no giant posts
drop policy if exists "Allow public insert" on public.suggestions;
create policy "Allow public insert" on public.suggestions for insert to anon, authenticated
  with check ((username is null or (char_length(username) <= 24 and lower(username) !~ '(_adm|_root|_admin|_administrator)$'))
              and char_length(coalesce(suggestion_text, '')) between 3 and 4000);
revoke update, delete on table public.suggestions from anon, authenticated;

-- 6. Tables only the server functions touch: no direct access at all
revoke all on table public.admins, public.admin_config, public.share_allowlist, public.share_access_requests from anon, authenticated;
-- tables the apps only read: no direct writes
revoke insert, update, delete on table public.community_apps, public.mature_overrides, public.removed_items,
  public.suggestion_replies, public.shared_files, public.shared_links from anon, authenticated;
