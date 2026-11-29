-- =============================================================================
-- 0013 · Applications: admin actions with the login session (no password prompt)
-- -----------------------------------------------------------------------------
-- Purpose
--   An admin signed in to Riftgate publishes, removes and changes the cover of
--   apps in Applications without typing their password again: the call is
--   checked against their login session (0005) and the admins list, as Friends
--   and themes already are. The app's owner changes its cover the same way.
--   * r2_app_publish(username, token, name, url, author, description, cover, owner) -> jsonb {success, id, error}
--   * r2_app_remove(username, token, app) -> boolean (admins)
--   * r2_app_cover_set(username, token, app, cover) -> boolean (admins, or the app's owner)
--   * r2_app_owner_set(username, token, app, owner) -> boolean (admins)
--   Also lets everyone read the two columns 0012 added (cover, owner), in case
--   the table's reading rights were given column by column.
-- Prerequisites: 0005, 0009 (private.r2_session_ok), 0012 (cover, owner).
-- Old-client effect: none (2.0.8's admin password route keeps working).
-- Safe to run twice.
-- Verify:
--   select public.r2_app_remove('nobody', 'x', null);   -- false
-- Rollback: rollback_20261129001300.sql
-- =============================================================================
begin;

grant select (cover, owner) on public.community_apps to anon, authenticated;

-- True when the token is a live session of an admin account
create or replace function private.r2_admin_session(p_username text, p_token text)
returns boolean
language sql
stable
security definer
set search_path = private, public, extensions
as $$
  select p_username is not null and p_token is not null
     and exists (select 1 from public.admins where username = p_username)
     and private.r2_session_ok(p_username, p_token);
$$;
revoke execute on function private.r2_admin_session(text, text) from public, anon, authenticated;

create or replace function public.r2_app_publish(input_username text, input_token text,
  p_name text, p_url text, p_author text, p_description text, p_cover text, p_owner text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_id    public.community_apps.id%type;
  v_owner text;
begin
  if not private.r2_admin_session(input_username, input_token) then
    return jsonb_build_object('success', false, 'error', 'Only admins publish apps. Sign in again if you are one.');
  end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 80 or coalesce(p_url, '') !~ '^https://[^\s]+$' or char_length(p_url) > 300 then
    return jsonb_build_object('success', false, 'error', 'An app needs a name and an https:// link.');
  end if;
  if nullif(btrim(coalesce(p_owner, '')), '') is not null then
    select username into v_owner from public.usernames where lower(username) = lower(btrim(p_owner)) limit 1;
    if v_owner is null then
      return jsonb_build_object('success', false, 'error', format('There''s no Riftgate account called %s.', btrim(p_owner)));
    end if;
  end if;
  insert into public.community_apps (name, url, author, description, cover, owner)
  values (btrim(p_name), btrim(p_url), nullif(btrim(coalesce(p_author, '')), ''), nullif(btrim(coalesce(p_description, '')), ''),
          nullif(btrim(coalesce(p_cover, '')), ''), v_owner)
  returning id into v_id;
  return jsonb_build_object('success', true, 'id', v_id);
exception
  when check_violation then
    return jsonb_build_object('success', false, 'error', 'That cover can''t be used. Choose a PNG or JPEG.');
end;
$$;
revoke execute on function public.r2_app_publish(text, text, text, text, text, text, text, text) from public;
grant execute on function public.r2_app_publish(text, text, text, text, text, text, text, text) to anon, authenticated, service_role;

create or replace function public.r2_app_remove(input_username text, input_token text, p_app_id public.community_apps.id%type)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if not private.r2_admin_session(input_username, input_token) then
    return false;
  end if;
  delete from public.community_apps where id = p_app_id;
  return found;
end;
$$;
revoke execute on function public.r2_app_remove(text, text, public.community_apps.id%type) from public;
grant execute on function public.r2_app_remove(text, text, public.community_apps.id%type) to anon, authenticated, service_role;

create or replace function public.r2_app_cover_set(input_username text, input_token text, p_app_id public.community_apps.id%type, p_cover text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if input_username is null or input_token is null or not private.r2_session_ok(input_username, input_token) then
    return false;
  end if;
  update public.community_apps set cover = nullif(btrim(coalesce(p_cover, '')), '')
   where id = p_app_id
     and (exists (select 1 from public.admins where username = input_username)
          or (owner is not null and lower(owner) = lower(input_username)));
  return found;
exception
  when check_violation then return false;
end;
$$;
revoke execute on function public.r2_app_cover_set(text, text, public.community_apps.id%type, text) from public;
grant execute on function public.r2_app_cover_set(text, text, public.community_apps.id%type, text) to anon, authenticated, service_role;

create or replace function public.r2_app_owner_set(input_username text, input_token text, p_app_id public.community_apps.id%type, p_owner text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_owner text;
begin
  if not private.r2_admin_session(input_username, input_token) then
    return false;
  end if;
  if nullif(btrim(coalesce(p_owner, '')), '') is not null then
    select username into v_owner from public.usernames where lower(username) = lower(btrim(p_owner)) limit 1;
    if v_owner is null then return false; end if;
  end if;
  update public.community_apps set owner = v_owner where id = p_app_id;
  return found;
end;
$$;
revoke execute on function public.r2_app_owner_set(text, text, public.community_apps.id%type, text) from public;
grant execute on function public.r2_app_owner_set(text, text, public.community_apps.id%type, text) to anon, authenticated, service_role;

commit;
