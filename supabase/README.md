# Riftgate backend (Supabase)

Everything Riftgate runs on Supabase, kept as code. Production project:
`hblndwtdksnxlzlhiqir` ("Raidex81's Project").

## Current state (Riftgate 2.0)

- **Database:** migrations `0001`–`0009` below are applied; **`0010` (the opt-in usage
  count, new in October 2026) and `0012`/`0013` (covers for Applications, and admin actions there without the password prompt, November 2026) still need applying (`0011`, Friends and votes, is applied)** in the SQL Editor before those work (the app works without them and says so). `select public.get_backend_info();` shows the live version;
  the app reads it to decide which server features it can use.
- **Edge Functions deployed:**

  | Function | What it does | "Verify JWT" |
  |---|---|---|
  | `media-proxy` | Calls TMDB/RAWG/SteamGridDB/YouTube/Steam with keys stored as secrets; only allowlisted endpoints | On |
  | `account-email` | Creates password-reset codes and email-confirmation links and emails them via Resend | On |
  | `verify-email` | Landing page for the email-confirmation link (plain text) | **Off** (opened from an email) |
  | `vault` | All Vault file transfers: password check, signed upload/download links, deletes and clean-ups | On |
  | `send-password-reset-email`, `send-verification-email` | Old versions, only used by app versions before 1.6.0 — to be switched off once everyone has updated | — |

- **Secrets** (Edge Functions → Secrets): `TMDB_API_KEY`, `RAWG_API_KEY`,
  `YOUTUBE_API_KEY`, `STEAMGRIDDB_API_KEY`, `STEAM_API_KEY`,
  `RESEND_API_KEY`, optional `RESEND_FROM`. Never commit their values.
- **Storage:** bucket `riftgate-shares` is private, 50 MB per file, with no
  public storage rules — only the `vault` function touches it.

## Folders

- `migrations/` — apply in filename order, each in the Supabase SQL
  Editor. The header of each file says what it does, how it affects older
  app versions, how to verify it, and which rollback file undoes it.

  | # | File | Summary |
  |---|---|---|
  | 0001 | `20260925000100_backend_info_and_p0_codify.sql` | `get_backend_info()`, removes public storage rules and legacy access |
  | 0002 | `20260925000200_private_account_secrets.sql` | Moves password hashes, emails and tokens into the private schema |
  | 0003 | `20260925000300_auth_hardening.sql` | Lockout after wrong passwords, bcrypt cost 12, safer admin checks |
  | 0004 | `20260925000400_profile_rpcs.sql` | Date of birth / mature-content settings through checked functions |
  | 0005 | `20260925000500_login_sessions.sql` | Revocable login sessions (tokens) instead of stored passwords |
  | 0006 | `20260925000600_account_email_server_side.sql` | Reset codes / confirmation tokens only visible to `account-email` |
  | 0007 | `20260926000700_vault_function.sql` | Vault through the `vault` function, bucket private + 50 MB |
  | 0008 | `20260926000800_vault_clean_fix.sql` | "Clean Vault now" passes Supabase's safe-delete check |
  | 0009 | `20261002000900_r2_themes.sql` | Shared theme gallery: `public.r2_themes` (public read only), `r2_publish_theme` / `r2_delete_theme` checked against the login session, `r2_use_theme` counter. Safe to run twice. Verify: `select count(*) from public.r2_themes;` |
  | 0010 | `20261011001000_usage_pings.sql` | Opt-in anonymous weekly count (October 2026): `public.r2_usage_pings` (no direct access), `r2_usage_ping(install, version, platform)` records this week's visit, `r2_usage_weekly(username, password)` for admins. Safe to run twice. Verify: `select public.r2_usage_ping(repeat('a', 32), '2.1.0', 'win');` then `delete from public.r2_usage_pings where install = repeat('a', 32);` |
  | 0011 | `20261126001100_r2_friends_and_votes.sql` | Friends and votes (November 2026): `public.r2_profiles` (what you share with friends: playing, watching, reading, favourites; off until you turn it on), `public.r2_friends` (requests; accepted = friends), `public.r2_votes` (one vote per account per suggestion), all with no direct access. `r2_social_save`, `r2_friend_request`, `r2_friend_answer`, `r2_friend_remove`, `r2_friends` (a friend's shelf only when you're friends and they share), `r2_vote`, `r2_vote_counts`, every change checked against the login session. Safe to run twice. Verify: `select public.r2_vote_counts(null, null);` |
  | 0012 | `20261129001200_r2_app_covers.sql` | Covers for Applications (November 2026): `community_apps` gets `cover` (a shrunk picture or an https link) and `owner` (the account it belongs to); `r2_app_cover` (admins), `r2_app_cover_mine` (the owner, checked against the login session), `r2_app_set_owner` (admins). Safe to run twice. Verify: `select column_name from information_schema.columns where table_name = 'community_apps' and column_name in ('cover', 'owner');` |
  | 0013 | `20261129001300_r2_app_admin_session.sql` | Applications without the admin password prompt (November 2026): `r2_app_publish`, `r2_app_remove`, `r2_app_cover_set` (admins or the app's owner), `r2_app_owner_set`, all checked against the login session and the admins list; lets everyone read `cover`/`owner`. Safe to run twice. Verify: `select public.r2_app_remove('nobody', 'x', null);` (false) |

- `rollback/` — one undo script per migration (0008 needs none).
- `tests/` — `run.sh` applies every migration to a throwaway local
  Postgres (with a stand-in for Supabase's own setup) and checks the
  results. Never point it at production.
- `functions/<name>/index.ts` — source of each Edge Function. To update
  one: Supabase → Edge Functions → the function → **Code**, paste the
  file, **Deploy updates**.
