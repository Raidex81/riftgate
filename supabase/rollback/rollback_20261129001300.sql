-- Undoes 0013: admin actions in Applications go back to asking for the password.
begin;
drop function if exists public.r2_app_publish(text, text, text, text, text, text, text, text);
drop function if exists public.r2_app_remove(text, text, public.community_apps.id%type);
drop function if exists public.r2_app_cover_set(text, text, public.community_apps.id%type, text);
drop function if exists public.r2_app_owner_set(text, text, public.community_apps.id%type, text);
drop function if exists private.r2_admin_session(text, text);
commit;
