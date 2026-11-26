-- Undoes 0011 (friends and votes): removes the functions and the three tables
-- (with everything people shared, their friend lists and their votes).
begin;
drop function if exists public.r2_social_save(text, text, boolean, jsonb);
drop function if exists public.r2_friend_request(text, text, text);
drop function if exists public.r2_friend_answer(text, text, text, boolean);
drop function if exists public.r2_friend_remove(text, text, text);
drop function if exists public.r2_friends(text, text);
drop function if exists public.r2_vote(text, text, uuid, boolean);
drop function if exists public.r2_vote_counts(text, text);
drop table if exists public.r2_votes;
drop table if exists public.r2_friends;
drop table if exists public.r2_profiles;
commit;
