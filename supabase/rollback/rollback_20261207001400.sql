-- Undoes 0014's new functions (the app falls back to the username-only versions).
-- The fixed search_path from 0014 is harmless and stays.
begin;
drop function if exists public.r2_set_date_of_birth(text, text, date);
drop function if exists public.r2_set_mature(text, text, boolean);
commit;
