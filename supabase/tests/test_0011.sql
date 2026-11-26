\set ON_ERROR_STOP 1
-- three accounts with live sessions
insert into public.usernames (username, device_id) values ('ana', 'd1'), ('bruno', 'd2'), ('carla', 'd3') on conflict do nothing;
insert into private.account_secrets (username, password_hash) values
  ('ana', extensions.crypt('pw-ana-1', extensions.gen_salt('bf'))), ('bruno', extensions.crypt('pw-bruno-1', extensions.gen_salt('bf'))), ('carla', extensions.crypt('pw-carla-1', extensions.gen_salt('bf')))
  on conflict (username) do update set password_hash = excluded.password_hash, must_reset = false;
create temp table tok as select
  (public.create_login_session('ana', 'pw-ana-1'))->>'token' as ana,
  (public.create_login_session('bruno', 'pw-bruno-1'))->>'token' as bruno,
  (public.create_login_session('carla', 'pw-carla-1'))->>'token' as carla;
grant select on tok to anon;
set role anon;
do $$ declare t record; r jsonb; begin
  select * into t from tok;
  if t.ana is null or t.bruno is null or t.carla is null then raise exception 'no sessions'; end if;
  -- a wrong token changes nothing
  r := public.r2_friend_request('ana', 'wrong', 'bruno'); if (r->>'success')::boolean then raise exception 'bad token accepted'; end if;
  -- no such account; yourself
  r := public.r2_friend_request('ana', t.ana, 'nobody'); if (r->>'success')::boolean then raise exception 'unknown account'; end if;
  r := public.r2_friend_request('ana', t.ana, 'ANA'); if (r->>'success')::boolean then raise exception 'self'; end if;
  -- ana asks bruno (any case); bruno sees it, accepts by asking back
  r := public.r2_friend_request('ana', t.ana, 'BRUNO'); if r->>'state' is distinct from 'requested' or r->>'friend' is distinct from 'bruno' then raise exception 'request: %', r; end if;
  r := public.r2_friends('bruno', t.bruno); if r->'incoming' is distinct from '["ana"]'::jsonb then raise exception 'incoming: %', r; end if;
  r := public.r2_friend_request('bruno', t.bruno, 'ana'); if r->>'state' is distinct from 'friends' then raise exception 'mutual: %', r; end if;
  -- ana shares; carla (not a friend) asks ana but ana hasn't answered: carla sees nothing of ana
  r := public.r2_social_save('ana', t.ana, true, '{"now":[{"title":"Hades II","type":"game"}]}'); if not (r->>'success')::boolean then raise exception 'save: %', r; end if;
  r := public.r2_friend_request('carla', t.carla, 'ana');
  r := public.r2_friends('carla', t.carla); if jsonb_array_length(r->'friends') is distinct from 0 or r->'outgoing' is distinct from '["ana"]'::jsonb then raise exception 'carla: %', r; end if;
  -- bruno sees ana's shelf
  r := public.r2_friends('bruno', t.bruno);
  if r->'friends'->0->>'username' is distinct from 'ana' or r->'friends'->0->'shelf'->'now'->0->>'title' is distinct from 'Hades II' then raise exception 'shelf: %', r; end if;
  -- ana stops sharing: bruno sees her as a friend, but no shelf (and the shelf is wiped)
  r := public.r2_social_save('ana', t.ana, false, '{"now":[{"title":"secret"}]}');
  r := public.r2_friends('bruno', t.bruno); if r->'friends'->0->'shelf' is distinct from 'null'::jsonb or (r->'friends'->0->>'sharing')::boolean is distinct from false then raise exception 'not sharing: %', r; end if;
  -- ana declines carla
  if not public.r2_friend_answer('ana', t.ana, 'carla', false) then raise exception 'decline'; end if;
  r := public.r2_friends('carla', t.carla); if jsonb_array_length(r->'outgoing') is distinct from 0 then raise exception 'declined still waiting'; end if;
  -- bruno unfriends ana
  if not public.r2_friend_remove('bruno', t.bruno, 'ana') then raise exception 'remove'; end if;
  r := public.r2_friends('ana', t.ana); if jsonb_array_length(r->'friends') is distinct from 0 then raise exception 'still friends'; end if;
  raise notice 'friends: ok';
end $$;
-- nobody reads the tables directly
do $$ begin perform count(*) from public.r2_profiles; raise exception 'anon read profiles'; exception when insufficient_privilege then raise notice 'profiles closed: ok'; end $$;
do $$ begin perform count(*) from public.r2_friends; raise exception 'anon read friends'; exception when insufficient_privilege then raise notice 'friends closed: ok'; end $$;
do $$ begin perform count(*) from public.r2_votes; raise exception 'anon read votes'; exception when insufficient_privilege then raise notice 'votes closed: ok'; end $$;
reset role;
-- votes
insert into public.suggestions (id, text) values ('11111111-1111-1111-1111-111111111111', '[Feature Request] Friends') on conflict do nothing;
set role anon;
do $$ declare t record; n integer; r jsonb; begin
  select * into t from tok;
  if t.ana is null then raise exception 'no sessions'; end if;
  if public.r2_vote('ana', 'wrong', '11111111-1111-1111-1111-111111111111', true) is not null then raise exception 'bad token voted'; end if;
  if public.r2_vote('ana', t.ana, '22222222-2222-2222-2222-222222222222', true) is not null then raise exception 'no such suggestion'; end if;
  n := public.r2_vote('ana', t.ana, '11111111-1111-1111-1111-111111111111', true); if n is distinct from 1 then raise exception 'vote 1: %', n; end if;
  n := public.r2_vote('ana', t.ana, '11111111-1111-1111-1111-111111111111', true); if n is distinct from 1 then raise exception 'twice: %', n; end if;
  n := public.r2_vote('bruno', t.bruno, '11111111-1111-1111-1111-111111111111', true); if n is distinct from 2 then raise exception 'vote 2: %', n; end if;
  r := public.r2_vote_counts('ana', t.ana); if (r->'counts'->>'11111111-1111-1111-1111-111111111111')::int is distinct from 2 or r->'mine' is distinct from '["11111111-1111-1111-1111-111111111111"]'::jsonb then raise exception 'counts: %', r; end if;
  r := public.r2_vote_counts(null, null); if r->'mine' is distinct from '[]'::jsonb then raise exception 'anonymous mine: %', r; end if;
  n := public.r2_vote('ana', t.ana, '11111111-1111-1111-1111-111111111111', false); if n is distinct from 1 then raise exception 'unvote: %', n; end if;
  raise notice 'votes: ok';
end $$;
reset role;
delete from public.suggestions where id = '11111111-1111-1111-1111-111111111111';
select count(*) as votes_left_after_delete from public.r2_votes;
