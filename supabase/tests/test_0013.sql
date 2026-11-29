\set ON_ERROR_STOP 1
create temp table t13 as select (public.create_login_session('boss', 'pw-boss-1'))->>'token' as boss, (public.create_login_session('maker', 'pw-maker-1'))->>'token' as maker;
grant select on t13 to anon;
set role anon;
do $$ declare x record; r jsonb; v bigint; begin
  select * into x from t13;
  if x.boss is null or x.maker is null then raise exception 'no sessions'; end if;
  -- not an admin / bad token: nothing
  r := public.r2_app_publish('maker', x.maker, 'Nope', 'https://github.com/x/y', null, null, null, null); if (r->>'success')::boolean then raise exception 'non-admin published'; end if;
  r := public.r2_app_publish('boss', 'wrong', 'Nope', 'https://github.com/x/y', null, null, null, null); if (r->>'success')::boolean then raise exception 'bad token published'; end if;
  r := public.r2_app_publish('boss', x.boss, 'Bad', 'javascript:x', null, null, null, null); if (r->>'success')::boolean then raise exception 'bad link'; end if;
  r := public.r2_app_publish('boss', x.boss, 'Bad', 'https://github.com/x/y', null, null, 'javascript:x', null); if (r->>'success')::boolean then raise exception 'bad cover'; end if;
  -- the admin publishes with a cover and an owner
  r := public.r2_app_publish('boss', x.boss, 'Dune Companion', 'https://github.com/Raidex81/dune-companion', 'Raidex81', 'A companion', 'data:image/jpeg;base64,BBBB', 'MAKER');
  if not (r->>'success')::boolean then raise exception 'publish: %', r; end if;
  v := (r->>'id')::bigint;
  -- the owner and the admin change its cover; a stranger can't
  if not public.r2_app_cover_set('maker', x.maker, v, 'https://example.com/c.png') then raise exception 'owner cover'; end if;
  if not public.r2_app_cover_set('boss', x.boss, v, 'data:image/jpeg;base64,CCCC') then raise exception 'admin cover'; end if;
  if public.r2_app_cover_set('boss', 'wrong', v, 'https://example.com/d.png') then raise exception 'bad token cover'; end if;
  if public.r2_app_owner_set('maker', x.maker, v, 'maker') then raise exception 'non-admin owner'; end if;
  if not public.r2_app_owner_set('boss', x.boss, v, null) then raise exception 'clear owner'; end if;
  if public.r2_app_cover_set('maker', x.maker, v, 'https://example.com/e.png') then raise exception 'no longer the owner'; end if;
  -- removing: admins only
  if public.r2_app_remove('maker', x.maker, v) then raise exception 'non-admin removed'; end if;
  if not public.r2_app_remove('boss', x.boss, v) then raise exception 'admin remove'; end if;
  raise notice 'admin session: ok';
end $$;
-- everyone reads the cover and owner columns
select count(cover) >= 0 as anon_reads_cover from public.community_apps;
reset role;
