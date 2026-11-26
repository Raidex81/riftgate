-- =============================================================================
-- 0011 · Friends (what your friends play, watch and read) and votes on ideas
-- -----------------------------------------------------------------------------
-- Purpose
--   Friends (Riftgate 2.0.8):
--   * public.r2_profiles: what someone shares with their friends — what they're
--     playing, watching and reading now, their favourites and what they finished
--     lately (the "shelf", made by the app from their Journal) — and whether they
--     share at all (off until they turn it on). Nobody reads it directly.
--   * public.r2_friends: friend requests; a request someone accepted is a
--     friendship. Nobody reads it directly.
--   * r2_social_save(username, token, sharing, shelf) -> jsonb
--   * r2_friend_request(username, token, other) -> jsonb {success, state, friend}
--       state: 'requested', or 'friends' when the other had already asked you
--   * r2_friend_answer(username, token, other, accept) -> boolean
--   * r2_friend_remove(username, token, other) -> boolean (a friend, a request
--     you made or one you got)
--   * r2_friends(username, token) -> jsonb {me, friends, incoming, outgoing}:
--     a friend's shelf only when you're friends AND they share.
--   Votes (Suggestions → Most wanted):
--   * public.r2_votes: one vote per account per suggestion. Nobody reads it directly.
--   * r2_vote(username, token, suggestion, on) -> integer (its votes now), null
--     when the session isn't valid or the suggestion doesn't exist.
--   * r2_vote_counts(username, token) -> jsonb {counts: {id: n}, mine: [id]}
--     (counts for everyone; "mine" only with a valid session).
--   Everything that changes something is checked against the caller's login
--   session (0005, private.r2_session_ok from 0009).
-- Prerequisites: 0005, 0009.
-- Old-client effect: none (only Riftgate 2.0.8 and later call these).
-- Safe to run twice.
-- Verify:
--   select public.r2_vote_counts(null, null);          -- {"counts": {}, "mine": []}
--   select public.r2_friends('nobody', 'x');           -- {"success": false, ...}
-- Rollback: rollback_20261126001100.sql
-- =============================================================================
begin;

-- ---- Friends --------------------------------------------------------------------
create table if not exists public.r2_profiles (
  username    text primary key references public.usernames (username) on update cascade on delete cascade,
  sharing     boolean not null default false,
  shelf       jsonb not null default '{}'::jsonb check (jsonb_typeof(shelf) = 'object' and pg_column_size(shelf) <= 32768),
  updated_at  timestamptz not null default now()
);
alter table public.r2_profiles enable row level security;
revoke all on table public.r2_profiles from public, anon, authenticated;

create table if not exists public.r2_friends (
  requester   text not null references public.usernames (username) on update cascade on delete cascade,
  addressee   text not null references public.usernames (username) on update cascade on delete cascade,
  accepted    boolean not null default false,
  created_at  timestamptz not null default now(),
  primary key (requester, addressee),
  check (requester <> addressee)
);
create index if not exists r2_friends_addressee_idx on public.r2_friends (addressee);
alter table public.r2_friends enable row level security;
revoke all on table public.r2_friends from public, anon, authenticated;

create or replace function public.r2_social_save(input_username text, input_token text, p_sharing boolean, p_shelf jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if input_username is null or input_token is null or not private.r2_session_ok(input_username, input_token) then
    return jsonb_build_object('success', false, 'error', 'Sign in again to share with your friends.');
  end if;
  if p_shelf is not null and (jsonb_typeof(p_shelf) <> 'object' or pg_column_size(p_shelf) > 32768) then
    return jsonb_build_object('success', false, 'error', 'That''s too much to share at once.');
  end if;
  insert into public.r2_profiles (username, sharing, shelf, updated_at)
  values (input_username, coalesce(p_sharing, false), case when coalesce(p_sharing, false) then coalesce(p_shelf, '{}'::jsonb) else '{}'::jsonb end, now())
  on conflict (username) do update
    set sharing = excluded.sharing, shelf = excluded.shelf, updated_at = now();
  return jsonb_build_object('success', true);
end;
$$;
revoke execute on function public.r2_social_save(text, text, boolean, jsonb) from public;
grant execute on function public.r2_social_save(text, text, boolean, jsonb) to anon, authenticated, service_role;

create or replace function public.r2_friend_request(input_username text, input_token text, p_other text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_other text;
begin
  if input_username is null or input_token is null or not private.r2_session_ok(input_username, input_token) then
    return jsonb_build_object('success', false, 'error', 'Sign in again to add friends.');
  end if;
  select username into v_other from public.usernames where lower(username) = lower(btrim(coalesce(p_other, ''))) limit 1;
  if v_other is null then
    return jsonb_build_object('success', false, 'error', 'There''s no Riftgate account with that name.');
  end if;
  if v_other = input_username then
    return jsonb_build_object('success', false, 'error', 'That''s you!');
  end if;
  -- already friends, or already asked
  if exists (select 1 from public.r2_friends where accepted and ((requester = input_username and addressee = v_other) or (requester = v_other and addressee = input_username))) then
    return jsonb_build_object('success', true, 'state', 'friends', 'friend', v_other);
  end if;
  -- they had asked you: this makes you friends
  if exists (select 1 from public.r2_friends where requester = v_other and addressee = input_username) then
    update public.r2_friends set accepted = true where requester = v_other and addressee = input_username;
    return jsonb_build_object('success', true, 'state', 'friends', 'friend', v_other);
  end if;
  if exists (select 1 from public.r2_friends where requester = input_username and addressee = v_other) then
    return jsonb_build_object('success', true, 'state', 'requested', 'friend', v_other);
  end if;
  if (select count(*) from public.r2_friends where requester = input_username and not accepted) >= 50 then
    return jsonb_build_object('success', false, 'error', 'You have 50 requests waiting for an answer. Wait for some of them first.');
  end if;
  if (select count(*) from public.r2_friends where requester = input_username or addressee = input_username) >= 300 then
    return jsonb_build_object('success', false, 'error', 'You have 300 friends and requests already.');
  end if;
  insert into public.r2_friends (requester, addressee) values (input_username, v_other);
  return jsonb_build_object('success', true, 'state', 'requested', 'friend', v_other);
end;
$$;
revoke execute on function public.r2_friend_request(text, text, text) from public;
grant execute on function public.r2_friend_request(text, text, text) to anon, authenticated, service_role;

create or replace function public.r2_friend_answer(input_username text, input_token text, p_other text, p_accept boolean)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if input_username is null or input_token is null or not private.r2_session_ok(input_username, input_token) then
    return false;
  end if;
  if coalesce(p_accept, false) then
    update public.r2_friends set accepted = true where requester = p_other and addressee = input_username and not accepted;
  else
    delete from public.r2_friends where requester = p_other and addressee = input_username and not accepted;
  end if;
  return found;
end;
$$;
revoke execute on function public.r2_friend_answer(text, text, text, boolean) from public;
grant execute on function public.r2_friend_answer(text, text, text, boolean) to anon, authenticated, service_role;

create or replace function public.r2_friend_remove(input_username text, input_token text, p_other text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if input_username is null or input_token is null or not private.r2_session_ok(input_username, input_token) then
    return false;
  end if;
  delete from public.r2_friends
   where (requester = input_username and addressee = p_other) or (requester = p_other and addressee = input_username);
  return found;
end;
$$;
revoke execute on function public.r2_friend_remove(text, text, text) from public;
grant execute on function public.r2_friend_remove(text, text, text) to anon, authenticated, service_role;

create or replace function public.r2_friends(input_username text, input_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v jsonb;
begin
  if input_username is null or input_token is null or not private.r2_session_ok(input_username, input_token) then
    return jsonb_build_object('success', false, 'error', 'Sign in again to see your friends.');
  end if;
  select jsonb_build_object(
    'success', true,
    'me', coalesce((select jsonb_build_object('sharing', p.sharing, 'updated_at', p.updated_at) from public.r2_profiles p where p.username = input_username),
                   jsonb_build_object('sharing', false)),
    'friends', coalesce((
      select jsonb_agg(jsonb_build_object(
               'username', f.friend,
               'since', f.created_at,
               'sharing', coalesce(p.sharing, false),
               'shelf', case when coalesce(p.sharing, false) then p.shelf else null end,
               'updated_at', case when coalesce(p.sharing, false) then p.updated_at else null end)
             order by p.updated_at desc nulls last, f.friend)
      from (select case when requester = input_username then addressee else requester end as friend, created_at
              from public.r2_friends
             where accepted and (requester = input_username or addressee = input_username)) f
      left join public.r2_profiles p on p.username = f.friend), '[]'::jsonb),
    'incoming', coalesce((select jsonb_agg(requester order by created_at desc) from public.r2_friends where addressee = input_username and not accepted), '[]'::jsonb),
    'outgoing', coalesce((select jsonb_agg(addressee order by created_at desc) from public.r2_friends where requester = input_username and not accepted), '[]'::jsonb))
  into v;
  return v;
end;
$$;
revoke execute on function public.r2_friends(text, text) from public;
grant execute on function public.r2_friends(text, text) to anon, authenticated, service_role;

-- ---- Votes on suggestions --------------------------------------------------------
create table if not exists public.r2_votes (
  suggestion_id  uuid not null references public.suggestions (id) on delete cascade,
  username       text not null references public.usernames (username) on update cascade on delete cascade,
  created_at     timestamptz not null default now(),
  primary key (suggestion_id, username)
);
alter table public.r2_votes enable row level security;
revoke all on table public.r2_votes from public, anon, authenticated;

create or replace function public.r2_vote(input_username text, input_token text, p_suggestion uuid, p_on boolean)
returns integer
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if input_username is null or input_token is null or not private.r2_session_ok(input_username, input_token) then
    return null;
  end if;
  if not exists (select 1 from public.suggestions where id = p_suggestion) then
    return null;
  end if;
  if coalesce(p_on, true) then
    insert into public.r2_votes (suggestion_id, username) values (p_suggestion, input_username) on conflict do nothing;
  else
    delete from public.r2_votes where suggestion_id = p_suggestion and username = input_username;
  end if;
  return (select count(*)::integer from public.r2_votes where suggestion_id = p_suggestion);
end;
$$;
revoke execute on function public.r2_vote(text, text, uuid, boolean) from public;
grant execute on function public.r2_vote(text, text, uuid, boolean) to anon, authenticated, service_role;

create or replace function public.r2_vote_counts(input_username text, input_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_me boolean := input_username is not null and input_token is not null and private.r2_session_ok(input_username, input_token);
begin
  return jsonb_build_object(
    'counts', coalesce((select jsonb_object_agg(suggestion_id::text, n) from (select suggestion_id, count(*) n from public.r2_votes group by suggestion_id) c), '{}'::jsonb),
    'mine', case when v_me then coalesce((select jsonb_agg(suggestion_id::text) from public.r2_votes where username = input_username), '[]'::jsonb) else '[]'::jsonb end);
end;
$$;
revoke execute on function public.r2_vote_counts(text, text) from public;
grant execute on function public.r2_vote_counts(text, text) to anon, authenticated, service_role;

commit;
