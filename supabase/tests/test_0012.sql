\set ON_ERROR_STOP 1
-- (the real community_apps table predates the migrations; tests/run.sh makes a stand-in first)
insert into public.community_apps (name, url) values ('Yliop', 'https://github.com/Raidex81/daybook');
insert into public.usernames (username, device_id) values ('boss', 'd'), ('maker', 'd2') on conflict do nothing;
insert into private.account_secrets (username, password_hash) values ('boss', extensions.crypt('pw-boss-1', extensions.gen_salt('bf'))), ('maker', extensions.crypt('pw-maker-1', extensions.gen_salt('bf')))
  on conflict (username) do update set password_hash = excluded.password_hash, must_reset = false;
insert into public.admins (username) values ('boss') on conflict do nothing;
create temp table t as select (select id from public.community_apps where name = 'Yliop') as app, (public.create_login_session('maker', 'pw-maker-1'))->>'token' as tok;
grant select on t to anon;
set role anon;
do $$ declare x record; begin
  select * into x from t;
  if x.tok is null then raise exception 'no session'; end if;
  -- not an admin, wrong password; a picture that isn't one
  if public.r2_app_cover('maker', 'pw-maker-1', x.app, 'https://example.com/a.png') then raise exception 'non-admin set a cover'; end if;
  if public.r2_app_cover('boss', 'wrong', x.app, 'https://example.com/a.png') then raise exception 'wrong password'; end if;
  if public.r2_app_cover('boss', 'pw-boss-1', x.app, 'javascript:alert(1)') then raise exception 'bad cover accepted'; end if;
  -- an admin sets one
  if not public.r2_app_cover('boss', 'pw-boss-1', x.app, 'data:image/jpeg;base64,AAAA') then raise exception 'admin cover'; end if;
  -- the maker can't until they're its owner
  if public.r2_app_cover_mine('maker', x.tok, x.app, 'https://example.com/b.png') then raise exception 'not the owner yet'; end if;
  if public.r2_app_set_owner('boss', 'pw-boss-1', x.app, 'nobody') then raise exception 'unknown owner'; end if;
  if not public.r2_app_set_owner('boss', 'pw-boss-1', x.app, 'MAKER') then raise exception 'set owner'; end if;
  if public.r2_app_cover_mine('maker', 'wrong', x.app, 'https://example.com/b.png') then raise exception 'bad token'; end if;
  if not public.r2_app_cover_mine('maker', x.tok, x.app, 'https://example.com/b.png') then raise exception 'owner cover'; end if;
  raise notice 'covers: ok';
end $$;
reset role;
select name, cover, owner from public.community_apps where name = 'Yliop';
