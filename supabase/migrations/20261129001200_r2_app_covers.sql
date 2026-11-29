-- =============================================================================
-- 0012 · Covers for Applications (and who an app belongs to)
-- -----------------------------------------------------------------------------
-- Purpose
--   An app in Applications can have its own cover (a screenshot of it), chosen
--   by an admin or by the person whose app it is; without one, its GitHub
--   preview picture is shown, as before (Riftgate 2.0.8).
--   * public.community_apps gets two columns, readable like the rest of it:
--       cover: a picture (data:image/…, under 450 KB; the app shrinks it first)
--              or an https:// link
--       owner: the Riftgate account the app belongs to (set by an admin)
--   * r2_app_cover(admin_username, admin_password, app, cover) -> boolean (admins)
--   * r2_app_cover_mine(username, token, app, cover) -> boolean (the app's owner,
--       checked against their login session)
--   * r2_app_set_owner(admin_username, admin_password, app, owner) -> boolean (admins)
--   A null cover takes the cover away.
-- Prerequisites: 0003 (verify_admin_login), 0009 (private.r2_session_ok).
-- Old-client effect: none (older apps read the columns they know).
-- Safe to run twice.
-- Verify:
--   select column_name from information_schema.columns where table_name = 'community_apps' and column_name in ('cover', 'owner');
-- Rollback: rollback_20261129001200.sql
-- =============================================================================
begin;

alter table public.community_apps add column if not exists cover text;
alter table public.community_apps add column if not exists owner text;
alter table public.community_apps drop constraint if exists community_apps_cover_check;
alter table public.community_apps add constraint community_apps_cover_check
  check (cover is null or (char_length(cover) <= 460000 and (cover like 'data:image/%' or cover like 'https://%')));

create or replace function public.r2_app_cover(p_admin_username text, p_admin_password text, p_app_id public.community_apps.id%type, p_cover text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if p_admin_password is null or not public.verify_admin_login(p_admin_username, p_admin_password) then
    return false;
  end if;
  update public.community_apps set cover = nullif(btrim(coalesce(p_cover, '')), '') where id = p_app_id;
  return found;
exception
  when check_violation then return false;
end;
$$;
revoke execute on function public.r2_app_cover(text, text, public.community_apps.id%type, text) from public;
grant execute on function public.r2_app_cover(text, text, public.community_apps.id%type, text) to anon, authenticated, service_role;

create or replace function public.r2_app_cover_mine(input_username text, input_token text, p_app_id public.community_apps.id%type, p_cover text)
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
   where id = p_app_id and owner is not null and lower(owner) = lower(input_username);
  return found;
exception
  when check_violation then return false;
end;
$$;
revoke execute on function public.r2_app_cover_mine(text, text, public.community_apps.id%type, text) from public;
grant execute on function public.r2_app_cover_mine(text, text, public.community_apps.id%type, text) to anon, authenticated, service_role;

create or replace function public.r2_app_set_owner(p_admin_username text, p_admin_password text, p_app_id public.community_apps.id%type, p_owner text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_owner text;
begin
  if p_admin_password is null or not public.verify_admin_login(p_admin_username, p_admin_password) then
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
revoke execute on function public.r2_app_set_owner(text, text, public.community_apps.id%type, text) from public;
grant execute on function public.r2_app_set_owner(text, text, public.community_apps.id%type, text) to anon, authenticated, service_role;

commit;
