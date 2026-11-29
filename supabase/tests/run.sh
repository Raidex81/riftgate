# Local test for migrations 0001-0006 against a throwaway Postgres 16 with pgcrypto.
# Usage (from repo root): PGHOST=/tmp PGPORT=5433 bash supabase/tests/run.sh   (never point it at production)
set -e
P="psql -h /tmp -p 5433 -U postgres -v ON_ERROR_STOP=1 -q"
$P -c "drop database if exists rgtest" ; $P -c "create database rgtest"
$P -d rgtest -f supabase/tests/mock_supabase.sql
$P -d rgtest -f supabase/migrations/20260925000100_backend_info_and_p0_codify.sql
$P -d rgtest -f supabase/migrations/20260925000200_private_account_secrets.sql
$P -d rgtest -f supabase/tests/test_0002.sql
$P -d rgtest -f supabase/migrations/20260925000300_auth_hardening.sql
$P -d rgtest -f supabase/tests/test_0003.sql
$P -d rgtest -f supabase/migrations/20260925000100_backend_info_and_p0_codify.sql
$P -d rgtest -f supabase/migrations/20260925000200_private_account_secrets.sql
$P -d rgtest -c "select username, password_hash is not null has_pw, email, email_verified, device_id from private.account_secrets order by 1" 
$P -d rgtest -c "select verify_login('alice','newpassword1') still_ok, verify_login('dave','davepw') dave_ok"
$P -d rgtest -f supabase/migrations/20260925000400_profile_rpcs.sql
$P -d rgtest -f supabase/tests/test_0004.sql
$P -d rgtest -f supabase/migrations/20260925000500_login_sessions.sql
$P -d rgtest -f supabase/tests/test_0005.sql
$P -d rgtest -f supabase/migrations/20260925000600_account_email_server_side.sql
$P -d rgtest -f supabase/tests/test_0006.sql
$P -d rgtest -f supabase/migrations/20260926000700_vault_function.sql
$P -d rgtest -f supabase/tests/test_0007.sql
$P -d rgtest -f supabase/migrations/20260926000800_vault_clean_fix.sql
$P -d rgtest -f supabase/tests/test_0008.sql
$P -d rgtest -f supabase/migrations/20261002000900_r2_themes.sql
$P -d rgtest -f supabase/migrations/20261011001000_usage_pings.sql
$P -d rgtest -f supabase/migrations/20261126001100_r2_friends_and_votes.sql
$P -d rgtest -f supabase/tests/test_0011.sql
$P -d rgtest -f supabase/migrations/20261126001100_r2_friends_and_votes.sql
$P -d rgtest -c "create table if not exists public.community_apps (id bigserial primary key, name text not null, url text not null, author text, description text, visit_count integer not null default 0, created_at timestamptz not null default now()); alter table public.community_apps enable row level security; grant select on public.community_apps to anon;"
$P -d rgtest -f supabase/migrations/20261129001200_r2_app_covers.sql
$P -d rgtest -f supabase/tests/test_0012.sql
$P -d rgtest -f supabase/migrations/20261129001200_r2_app_covers.sql
$P -d rgtest -f supabase/migrations/20261129001300_r2_app_admin_session.sql
$P -d rgtest -f supabase/tests/test_0013.sql
$P -d rgtest -f supabase/migrations/20261129001300_r2_app_admin_session.sql
