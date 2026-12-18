-- Applied 2026-12-18 (weekly security upkeep). Defense in depth: the two private "city" tables had RLS off.
-- Only postgres (owner, bypasses RLS) uses them, through private.city_latest_releases (security invoker);
-- anon/authenticated have no grants and no usage on the private schema. No data changed.
alter table private.city_repos enable row level security;
alter table private.city_releases enable row level security;
revoke all on table private.city_repos, private.city_releases from public, anon, authenticated;
