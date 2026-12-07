-- =============================================================================
-- 0014 · Date of birth and mature-content setting with the login session;
--        fixed search_path on the older functions
-- -----------------------------------------------------------------------------
-- Purpose
--   1. The app's date-of-birth and mature-content calls used the old
--      username-only versions (0004), so anyone who knew a username could fill
--      in a missing date of birth or switch the setting for someone else.
--      New versions check the caller's login session (0005), as Friends,
--      themes and Applications already do:
--      * r2_set_date_of_birth(username, token, dob) -> boolean
--        (only fills in a date of birth that is still missing, like before)
--      * r2_set_mature(username, token, value) -> boolean
--        (turning it on still needs an adult or admin account)
--      The username-only versions stay for now so older apps keep working;
--      they are retired once every install runs the version that uses these.
--   2. Functions created before the project's search_path rule get the same
--      fixed search_path (public, extensions) the API already uses for them,
--      so they behave exactly as before but can't be redirected to other
--      objects through the caller's search_path (linter 0011).
-- Prerequisites: 0004 (private.is_adult_or_admin), 0009 (private.r2_session_ok).
-- Old-client effect: none.
-- Safe to run twice.
-- Verify:
--   select public.r2_set_mature('nobody', 'x', false);   -- false
-- Rollback: rollback_20261207001400.sql
-- =============================================================================
begin;

create or replace function public.r2_set_date_of_birth(input_username text, input_token text, new_dob date)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if input_username is null or input_token is null or not private.r2_session_ok(input_username, input_token) then
    return false;
  end if;
  if new_dob is null or new_dob < date '1900-01-01' or new_dob > current_date then
    return false;
  end if;
  update public.usernames set date_of_birth = new_dob
   where username = input_username and date_of_birth is null;
  return found;
end;
$$;
revoke execute on function public.r2_set_date_of_birth(text, text, date) from public;
grant execute on function public.r2_set_date_of_birth(text, text, date) to anon, authenticated, service_role;

create or replace function public.r2_set_mature(input_username text, input_token text, new_value boolean)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if input_username is null or input_token is null or new_value is null
     or not private.r2_session_ok(input_username, input_token) then
    return false;
  end if;
  if new_value and not private.is_adult_or_admin(input_username) then
    return false;
  end if;
  update public.usernames set show_mature_content = new_value where username = input_username;
  return found;
end;
$$;
revoke execute on function public.r2_set_mature(text, text, boolean) from public;
grant execute on function public.r2_set_mature(text, text, boolean) to anon, authenticated, service_role;

-- 2. fixed search_path (the one PostgREST already runs them with)
do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'private') and p.prokind = 'f' and p.proconfig is null
       and p.proname in ('add_admin', 'add_shared_file', 'add_shared_link', 'add_to_share_allowlist', 'admin_password_is_default',
                         'approve_share_access_request', 'check_allowlist_only', 'cleanup_expired_shared_files', 'cleanup_expired_shared_links',
                         'deny_share_access_request', 'force_clean_shared_links', 'get_admin_list', 'get_admin_usernames',
                         'get_share_access_requests', 'get_share_allowlist', 'get_shared_files', 'get_shared_links', 'is_reserved_username',
                         'remove_admin', 'remove_from_share_allowlist', 'set_admin_password', 'set_own_admin_password',
                         'super_add_admin', 'super_set_role', 'verify_admin_password')
       and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('alter function %s set search_path = public, extensions', f);
  end loop;
end $$;

commit;
