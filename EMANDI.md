# E-MANDI 2.0

An AI-assisted online marketplace ("mandi") for agricultural produce in India. Farmers list crops, an AI grades the photos and suggests a price, buyers are matched to listings, and orders, payments, disputes and admin review all happen on one platform. A voice assistant (English, Hindi, Kannada) answers price and inventory questions.

**Status:** work in progress. The backend is feature-complete and well tested. The frontend is a polished offline demo, and only authentication is wired to the real backend so far.

## Repo layout

```
Emandi/
├── Backend/     FastAPI modular monolith (Python 3.11+)
├── Frontend/    Next.js 15 app (TypeScript)
└── EMANDI.md    this file
```

## Roles

| Role | What they do |
|---|---|
| FARMER | Upload crop photos, get an AI grade and price suggestion, publish listings, fulfil orders, ask the voice assistant |
| BUYER | Post requirements, get AI matches, browse the marketplace, order and pay, raise disputes |
| ADMIN | Review low-confidence grades, approve agent-proposed actions (e.g. bans), handle disputes and refunds, view risk, analytics and audit logs |

## Backend

**Stack:** FastAPI, SQLAlchemy 2 (async) + asyncpg, PostgreSQL with pgvector, Redis, arq workers, Alembic, LangGraph, argon2 and JWT, boto3 (S3, SNS), Gemini and OpenAI providers, Razorpay (or a mock provider).

**Layers** (under `Backend/app/`): `api/routes` (HTTP) → `services` (business logic) → `repositories` (queries) → `models` (tables). Also `schemas` (Pydantic), `agents`, `workers`, `integrations`, `core` (config, security, rate limit, middleware) and `utils`.

**Domain flows**
- **Auth:** email/password, phone OTP, Google sign-in, demo logins. Access JWT lives 15 minutes. Refresh tokens are opaque and rotated, with reuse detection.
- **Listings:** DRAFT → ANALYZING → ACTIVE (or REVIEW_REQUIRED → ACTIVE/ARCHIVED) → RESERVED → SOLD. Images and certificates (PDF) are stored in S3.
- **AI agents** (run as arq jobs, tracked in `agent_executions`):
  - Crop Grading: vision model returns grade A–D plus confidence. Low confidence goes to admin review.
  - Smart Pricing: market reports plus grade give a suggested price and an explanation.
  - Buyer Matching: filters by distance, price and quantity, then scores. Radius steps widen from 0 to 400 km, then national.
  - Voice Assistant: speech-to-text, intent, read-only tools, then a spoken answer.
  - Fraud/Risk: rule-based anomaly detection that can queue admin-approved actions.
- **Orders:** PENDING → RESERVED (30-minute stock hold) → PAYMENT_PENDING → PAID → CONFIRMED → IN_FULFILLMENT → COMPLETED (plus CANCELLED, DISPUTED, REFUNDED). Idempotency-Key header is supported.
- **Payments:** the provider creates an order and the buyer pays. A signed webhook is the source of truth. Refunds and duplicate-payment auto-refunds are supported.
- **Disputes:** 7-day window after completion, evidence requests, refund-required state.
- **Cross-cutting:** audit log, notifications (list plus SSE stream), analytics, recovery sweepers for stuck jobs, rate limiting, body-size cap, security headers.

**Run it** (needs Postgres with pgvector and Redis; see `Backend/docker/README.md`):
```bash
cd Backend
cp .env.example .env && make install
make migrate && make seed
make dev        # API on :8000, docs at /docs
make worker     # arq worker
make lint       # ruff + mypy
make test       # unit tests;  make test-int for integration tests
```
Docs: `Backend/docs/` (AWS deployment, quality gates, security audit). Infra: `Backend/infra/cloudformation.yaml`, `docker-compose*.yml`, `scripts/`.

## Frontend

**Stack:** Next.js 15 (App Router), React 19, TypeScript, Tailwind + Radix, Redux Toolkit (UI state), TanStack Query (server state), React Hook Form + Zod, Framer Motion, Recharts. Languages: EN, HI, KN.

**Two worlds** (see `Frontend/docs/LIVE_INTEGRATION.md`)
- **Offline demo:** with no `NEXT_PUBLIC_API_URL`, everything is answered in the browser from `src/lib/demo`. This includes the guided tour. It is intended as the portfolio link.
- **Live backend:** requests go through the client in `src/lib/api/emandi`, called via `dual()`. Only auth has been migrated. Un-migrated endpoints throw `NOT_MIGRATED`.

**Structure:** `src/app/(app)/{farmer,buyer,admin}` (role pages), `(auth)`, `(marketing)`, `src/features/*` (feature UI), `src/lib/api` (clients and adapters), `src/services` (query hooks), `src/store`.

**Run it:**
```bash
cd Frontend
npm install
npm run dev                 # http://localhost:3000
npm run typecheck && npm run lint && npm test
```
Use Node 20 or 22 (see Known issues about Node 25).

## Health check (2026-12-21)

| Check | Result |
|---|---|
| Backend `ruff` | clean |
| Backend `mypy` | clean (202 files) |
| Backend tests | not run here (need Postgres and Redis). One reviewer did run alembic upgrade, `alembic check`, downgrade and upgrade against a temporary Postgres container: models match migrations. |
| Frontend `tsc`, `eslint` | clean |
| Frontend `vitest` | 46 of 172 fail on Node 25; 2 of 172 fail with the workaround (both are test bugs) |

## Phase 0 status (2026-12-22)

Backend: 571 tests pass (ruff and mypy clean, `alembic check` clean, downgrade/upgrade cycle verified). Frontend: 173/173 tests, typecheck and lint clean.

**Fixed:** release bundle excludes secret files; production rejects `DEMO_MODE`, mock payments and non-https origins; admin can reject a listing with no AI result; CORS exposes `Idempotency-Replayed` and allows `Last-Event-ID`; OTP login to a never-verified phone drops the pre-registrant's password and sessions; rate limiter no longer counts rejected requests; manual refund resolves the open dispute; refund webhooks arriving before the refund id is stored are retried; duplicate-payment refund can no longer flip a paid order; stale CREATED payments are replaced; dispute `REFUND_REQUIRED` can go back to review; agent runs skip if already finished and are enqueued with a job id; one pricing result per grading result (migration 0007); grading job retries any error and routes to review on the final failure; admin override re-prices on the final grade; voice quantity parsing and "me" language bug; dispute refund amount 500; non-ASCII webhook signature 500; LIKE wildcards escaped; zero-vector search 500; migration 0006 downgrade; missing `.env.example` and `.dockerignore` added; `dump.rdb` untracked. Frontend: token refresh no longer logs out on 5xx/offline, `/auth/me` errors other than 401 no longer redirect to login, TypeError no longer disguised as a network error, OTP lockout counts only wrong-code answers, `market.latest` type, both broken tests, Node 25 `localStorage` shim, `.nvmrc`.

**Still open (deferred, not fixed):** refresh sessions have no absolute lifetime (needs `family_expires_at`); per-account login throttle can be used to lock a victim out; `X-Forwarded-For` trust when the API is directly reachable; Google key refetch amplification; approved-action stuck in APPROVED after a crash; concurrent payment creation with one key on two orders; chunked oversize body returns 400 not 413; deploy scripts `source` the `.env`; voice city names ("Bengaluru" vs "Bangalore") and unknown-crop fallback; rematch re-notifies; match pool capped at oldest 500; `upsert_many` duplicate batch; image-upload abort race; sell-wizard stale price; voice hook mic leak; Google button script duplication; CSP/HSTS headers; order-page WebSocket (backend uses SSE). The frontend is still not wired to the live API beyond login.

## Known issues and bugs (original review, before Phase 0)

Findings come from reading the code with four parallel reviewers. I personally confirmed the ones marked ✔. The rest are reviewer reports that I have not reproduced.

### Critical / high

1. ✔ **Release bundle includes secret files.** `Backend/scripts/release.sh` excludes `.env*` but not `Oauth.json`, `aws.csv`, `razorpay.csv` or `dump.rdb`, which sit in `Backend/`. They get uploaded to S3 and extracted on the server. Fix: build from `git archive` or add the excludes, and add a `.dockerignore`.
2. ✔ **Production can run with demo mode and mock payments.** `Backend/app/core/config.py` (`_validate`) never rejects `DEMO_MODE=true` or `PAYMENT_PROVIDER=mock` in production. Demo mode gives passwordless logins (including admin) and `/payments/simulate`. Your local `.env.production` has exactly this combination.
3. **Live-looking keys in local files.** `Backend/.env.production`, `aws.csv` and `razorpay.csv` hold real-looking AWS, Google, Gemini, OpenAI and Razorpay credentials. They are gitignored and were never committed, but rotate them if they were ever shared.
4. ✔ **Admin cannot reject a listing that has no AI result.** `Backend/app/services/grading.py:247-249` (`review_listing`): with `ai is None`, REJECTED reaches `ai.id` and raises `AttributeError` (500). This is the very case the review queue exists for. Fix: create a MANUAL result row, or make `grading_result_id` nullable.
5. ✔ **CORS blocks needed headers.** `Backend/app/main.py:49-50`: `Idempotency-Replayed` is not in `expose_headers`, so the browser can never see replays. `Last-Event-ID` is not in `allow_headers`, so the SSE stream cannot resume.
6. **Phone-number account takeover.** `Backend/app/services/auth.py:128-138, 193-201`: `register()` stores an unverified phone. A later OTP login for that number lands in the attacker's account (the attacker keeps the password). Fix: on OTP login to an unverified-phone user, clear the password hash and revoke sessions.
7. **One failed token refresh logs the user out.** `Frontend/src/lib/api/emandi/emandi-client.ts:123,144`: any non-OK or network error on refresh wipes tokens and redirects to `/login`. Only treat 400/401/403 as session loss.

### Medium

- **Refund edge cases** (`Backend/app/services/payment.py`, `transitions.py`):
  - An admin refund on a disputed order leaves the dispute open forever.
  - A refund webhook that arrives before the provider refund id is saved is dropped as "unmatched" and the refund stays PROCESSING.
  - A duplicate-payment auto-refund can flip a legitimately paid order to REFUNDED.
  - A dispute in REFUND_REQUIRED has no way out if refunds keep failing.
- **Stuck payment attempt:** a CREATED payment with a `pending:` id after a provider crash blocks the buyer until the reservation expires (`payment.py:105-127`).
- **Job runtime** (`app/agents/runtime.py`, `services/recovery.py`, `workers/*`):
  - `start()` can flip a COMPLETED run back to RUNNING.
  - The recovery sweeper enqueues without a `_job_id`, so duplicate pricing results and notifications happen. `pricing_results.grading_result_id` has no unique constraint.
  - `grading_jobs.py` only retries `GradingUnavailable`; any other exception leaves the listing in ANALYZING for 30+ minutes.
  - Pricing and risk dispatch happens after the grade commit, so a crash between them means a listing never gets a price.
- **Pricing ignores admin overrides:** price is computed from the unreviewed AI grade and never recomputed after approval or override (`grading.py`).
- **Voice assistant:**
  - Quantity regexes misparse "1,000 kg" (as 0, then a 100 kg default), "1.5 kg" (as 5) and "2.5 quintal" (as 500 kg) in `voice_intents.py`.
  - An unknown crop silently falls back to the previous crop's price (`voice_graph.py:127-128`).
  - City names are compared inconsistently ("Bengaluru" vs "Bangalore"), so listings, market reports and the pricing scope are missed.
  - "show me tomato price" is detected as Hindi (`utils/lang.py`).
  - A DB error inside a tool is not rolled back, which turns a friendly error into a 500.
- **Rate limiter never recovers.** `app/core/rate_limit.py:19-30` adds the request to the window before checking the limit, so a client that keeps retrying stays blocked. It also makes the per-email login lock a lockout tool for attackers.
- **Oversize chunked bodies return 400, not 413** (`body_limit.py`), and the 413 has no CORS or request-id headers.
- **Deploy scripts source `.env` as shell** (`backup_db.sh`, `restore_db.sh`, `healthcheck.sh`, `deploy.sh`). A secret containing `$`, `;` or a backtick breaks the script or runs as root.
- **Migration 0006 downgrade** leaves the `documenttype` and `documentstatus` enums behind, so downgrade then upgrade fails.
- **Frontend:**
  - Any `/auth/me` error (even a 5xx or offline blip) redirects to `/login` and clears the session hint (`role-guard.tsx`, `services/auth.ts`).
  - `market.latest` is typed as an array but the backend returns a single object (`emandi-client.ts:281`).
  - The image upload abort race in `use-image-upload.ts` can submit the wrong image for grading.

### Low

- Refund amounts with more than 2 decimals return 500 in `routes/disputes.py:80`.
- A non-ASCII webhook signature header raises `TypeError` in `payments/base.py:57`.
- Concurrent payment creation with the same Idempotency-Key on two orders gives an unhandled `IntegrityError`.
- Order idempotency hashing treats `"10"` and `"10.0"` as different requests.
- Refresh sessions have no absolute lifetime. Each rotation extends them.
- `client_ip` trusts `X-Forwarded-For`, so per-IP limits can be bypassed when the API is reachable directly.
- The Google key set is re-fetched for every unknown `kid`.
- A PendingAction can stay APPROVED forever after a crash. The duplicate check runs outside the transaction.
- `ILIKE` filters do not escape `%` and `_` (`repositories/listing.py`, `market.py`).
- `market.upsert_many` fails on duplicate keys within a batch or very large batches.
- `/market/search?q=??` gives a NaN similarity and a 500 with the hash embedding provider.
- The rematch sweeper re-notifies buyers although nothing changed. The match pool is capped at the oldest 500 listings.
- Voice polishing can pass through free text from listings (prompt-injection surface).
- `Backend/dump.rdb` (stale Redis rate-limit data) is tracked in git. It holds no secrets. Remove it with `git rm --cached` and add it to `.gitignore`.
- **Frontend:**
  - OTP "too many wrong codes" counts network errors too.
  - All `TypeError`s are shown as "Cannot reach the server" (`lib/api/live.ts:39`).
  - The Google button appends a script tag on every mount.
  - The voice hook leaks the mic stream on a double click.
  - The sell wizard keeps a stale price after changing the crop.
  - Order pages open a WebSocket to `/ws/orders/{id}`, which the backend does not provide (it uses SSE).
  - There is no CSP or HSTS in `next.config.ts`.
  - The `emandi_session` route-gate cookie is client-writable (documented as UX-only).

### Frontend not yet wired to the live backend

Only auth uses the real client. Everything else throws `NOT_MIGRATED` in a live build, and several old paths do not exist on the backend. Do not port them as they are:
- Payments: the old `/payments/initiate` and `/payments/confirm` have no backend equivalent. The backend flow is `POST /payments` with an `Idempotency-Key`, then provider checkout, then a webhook, then polling. `payment-provider.ts` never opens a real widget.
- Voice: `/voice/ask` becomes `/voice/audio` (with `session_id`).
- Uploads: `/uploads/sample` and `/uploads/confirm` differ.
- Admin: `/admin/analytics`, `/users`, `/listings`, `/transactions`, `/risk`, `/approvals` and `/audit-logs` map to `/admin/anomalies`, `/admin/pending-actions`, `/audit/logs` and `/analytics/*`.

### Test status

- **Node 25:** its built-in `localStorage` shadows jsdom's, so 46 frontend tests fail with "localStorage.clear is not a function". Use Node 20 or 22, or run with `NODE_OPTIONS=--no-experimental-webstorage`. Consider adding an `.nvmrc` and a shim in `vitest.setup.ts`.
- With that workaround, 2 tests still fail. Both are test bugs, not app bugs:
  - `demo-entry.test.ts` ("a demo session survives a reload"): the live client is mocked to throw, so the real local 401 never runs, and `noNetwork()` contradicts the live step.
  - `auth.live.test.ts` (google): `mockResolvedValue` reuses one consumed `Response`. Use `mockImplementation(() => Promise.resolve(json(...)))`.

## Suggested order of work

1. Rotate any shared keys, fix `release.sh`, and add the production guard in `config.py`.
2. Fix the small high-impact bugs: the grading reject crash, the CORS headers, the refresh-logout and `/auth/me` redirect handling.
3. Harden payments and refunds: the webhook-before-refund-id race, the dispute stranding, the stuck CREATED payment.
4. Make jobs idempotent: `_job_id`, a unique constraint on pricing results, retry on all errors.
5. Fix the voice parsing and city canonicalisation.
6. Continue the frontend live migration stage by stage, starting with listings, then orders and payments, following the real backend routes.

## Phase 1 status (Supabase wiring, 2026-12-22)
Done: pooler-aware DB connection (`app/core/db_url.py`, `DIRECT_DATABASE_URL` for Alembic), RLS deny-all migration 0008, Supabase Storage driver
(`STORAGE_DRIVER=supabase`), additive `method`/`headers` on upload-init responses, frontend PUT upload support. Runbook: `Backend/docs/SUPABASE.md`.
Backend 590 passed / 1 skipped; frontend 174 passed. Not yet verified against a live Supabase project. Next: Phase 2 (Supabase Auth).

## Phase 2 status (Supabase Auth, 2026-12-22)
Done: `AUTH_PROVIDER` switch, `SupabaseTokenVerifier` (JWKS first, HS256 fallback), `POST /auth/session/bootstrap` (+ `GET /auth/config`),
`users.auth_user_id` (migration 0009), frontend client `auth.bootstrap`. Backend 604 tests, frontend 176. Not done: supabase-js login/register/callback/choose-role UI
(needs `NEXT_PUBLIC_SUPABASE_URL`/`ANON_KEY` + `@supabase/supabase-js`), live Supabase verification.

## Phase 3 status (Supabase login UI, 2026-12-22)
Done: `@supabase/supabase-js` (PKCE; session dropped right after exchange), `src/lib/supabase/client.ts`, `/auth/callback` page with role chooser,
Supabase-aware `useLogin`/`useRegister`/Google button (+ "check your email" panel), `authApi.bootstrap`, env `NEXT_PUBLIC_SUPABASE_URL`/`ANON_KEY`. Frontend 183 tests, `next build` OK.
Not done: live verification against a Supabase project; phone OTP still uses the local backend flow.
