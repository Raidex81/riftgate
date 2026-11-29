-- Undoes 0012 (app covers): removes the three functions and the two columns (with every cover chosen).
begin;
drop function if exists public.r2_app_cover(text, text, public.community_apps.id%type, text);
drop function if exists public.r2_app_cover_mine(text, text, public.community_apps.id%type, text);
drop function if exists public.r2_app_set_owner(text, text, public.community_apps.id%type, text);
alter table public.community_apps drop constraint if exists community_apps_cover_check;
alter table public.community_apps drop column if exists cover;
alter table public.community_apps drop column if exists owner;
commit;
