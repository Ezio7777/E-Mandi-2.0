# Supabase runbook (Phase 1)

The API talks to Supabase **Postgres** (via the pooler) and **Storage** (REST, service-role key). Auth stays local until Phase 2.

## 1. Project setup
1. Create a project; note the project ref (`<ref>`).
2. **Database -> Extensions**: enable `vector` (migration 0001 also runs `CREATE EXTENSION IF NOT EXISTS vector`).
3. **Storage**: create a **private** bucket `emandi-uploads`; set `file_size_limit` (<= 10 MB) and `allowed_mime_types` (`image/jpeg,image/png,image/webp,application/pdf`).
   Keys are server-generated (`e-mandi/listings/<id>/<uuid>.<ext>`); the API re-validates size/type/magic bytes on confirm.

## 2. Environment
| Var | Value |
|---|---|
| `DATABASE_URL` | Transaction pooler: `postgresql+asyncpg://postgres.<ref>:<pw>@aws-0-<region>.pooler.supabase.com:6543/postgres` |
| `DIRECT_DATABASE_URL` | Session pooler (`:5432`, same host) or `db.<ref>.supabase.co:5432` (IPv6). Used **only** by Alembic. |
| `DB_SSL` | `auto` (default: on for Supabase hosts). `disable` is rejected in production for Supabase hosts. |
| `DB_POOLER` | `auto` (port 6543 = transaction). Override with `none`/`session`/`transaction` for custom proxies. |
| `STORAGE_DRIVER` | `supabase` (use `s3` later; nothing else changes) |
| `SUPABASE_URL` | `https://<ref>.supabase.co` (https enforced in production) |
| `SUPABASE_SERVICE_ROLE_KEY` | server-side only; never in the frontend, logs or git |
| `SUPABASE_STORAGE_BUCKET` | `emandi-uploads` |

Transaction mode makes the engine pass `statement_cache_size=0`, `prepared_statement_cache_size=0` and unique prepared-statement names
(pgbouncer cannot hold prepared statements across connections). Keep `DB_POOL_SIZE` small (Supabase free tier ~15 pooler clients per role).
Run migrations with `alembic upgrade head` — it picks `DIRECT_DATABASE_URL` automatically.

## 3. Row level security
Migration 0008 enables RLS on every `public` table (including `alembic_version`) with **no policies** and revokes `anon`/`authenticated`
privileges, so PostgREST with the anon key sees nothing. The API connects as the table owner (`postgres`), which bypasses RLS.
Rules: every new table must enable RLS in its migration (`tests/integration/test_rls.py` fails otherwise); never connect the API as `anon`/`authenticated`.
If the API role is not the table owner, `ALTER ROLE <role> BYPASSRLS` (or use `postgres`).

## 4. Storage contract
`/images/init`, `/uploads/init`, `/documents/init` responses gain additive `method` (`POST` for S3, `PUT` for Supabase) and `headers`.
For `PUT` the browser sends the raw file with those headers to `url` (no multipart, no `Authorization`). Signed upload URLs are valid ~2h (Supabase-fixed);
the upload token still expires on our schedule.

## 5. Caveats
- Free tier projects pause after ~1 week idle: ping `/health/ready` from a scheduler.
- Verified against mocked HTTP and local Postgres/PgBouncer-style settings; **not yet run against a live Supabase project**. First deploy: apply migrations, then upload one image end to end.

## 6. Auth (Phase 2)
`AUTH_PROVIDER=local` (default) changes nothing. `AUTH_PROVIDER=supabase` enables `POST /api/v1/auth/session/bootstrap`:
the browser signs in with Supabase (email or Google), then sends the Supabase access token; the API verifies it and returns the **app's own**
`accessToken`/`refreshToken` (same sessions table, refresh rotation, reuse detection, roles and revocation as before). Nothing else in the API changes.

- Verification: JWKS at `<SUPABASE_URL>/auth/v1/.well-known/jwks.json` for ES256/RS256/EdDSA keys (cached, refetched on unknown `kid`);
  HS256 only if `SUPABASE_JWT_SECRET` is set (legacy projects). `iss`, `aud=authenticated`, `exp` enforced; anonymous users and tokens without an email are rejected.
- Identity: `users.auth_user_id` (migration 0009) = Supabase user id. Unknown id + email of an existing local account -> linked **only if Supabase vouches for the email**;
  an unverified local account loses its password and sessions (same anti pre-hijack rule as Google/OTP). Email linked to a different Supabase id -> 409.
- New identity: first call returns `409 role_required`; call again with `role` (`FARMER`|`BUYER`; ADMIN is never self-service). Existing identities ignore `role`.
- `GET /auth/config` (public) -> `{authProvider, googleEnabled}` for the UI. Google remains shown only when `NEXT_PUBLIC_GOOGLE_CLIENT_ID` is set (frontend)
  / `GOOGLE_CLIENT_ID` (backend `/auth/google`); with Supabase, enable the Google provider in the Supabase dashboard instead.
- In Supabase turn on **Confirm email** so email/password users cannot get a session before verifying.
- Local password/OTP/Google routes stay enabled in both modes (existing accounts keep working).

## 7. Frontend sign-in (Phase 3)
Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` (public by design; never the service-role key) and run the backend with `AUTH_PROVIDER=supabase`.
Supabase sign-in is then used for email login/register and Google; otherwise the existing local flows run unchanged. Demo builds never use it.
- Dashboard: **Authentication -> URL configuration**: Site URL = your frontend; add `<frontend>/auth/callback` to Redirect URLs. Enable **Confirm email** and, for Google, the Google provider (client id/secret from your Google Cloud OAuth client; authorised redirect = `https://<ref>.supabase.co/auth/v1/callback`).
- Flow: Supabase proves identity -> `POST /auth/session/bootstrap` -> app tokens (kept as before); the Supabase session is dropped immediately after the exchange.
- Google button shows only when `NEXT_PUBLIC_GOOGLE_CLIENT_ID` is set. Email-confirmation links must be opened in the same browser that registered (PKCE); otherwise the user logs in normally after confirming.
- New accounts via Google/link get a one-step role chooser on `/auth/callback`.
