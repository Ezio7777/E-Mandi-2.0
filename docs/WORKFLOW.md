# E-Mandi 2.0 — System Workflow & Architecture (design)

Status: **design for review, no implementation yet.** Companion: [ER_DIAGRAM.md](ER_DIAGRAM.md).
Basis: the existing backend (FastAPI, 25 tables, 5 agents, 555 passing tests) and frontend (Next.js, offline demo, tour). This design changes as little as possible. It adds Supabase, a clean auth switch, onboarding, and the fixes found in the bug review.

---

## 1. One-paragraph pitch (for recruiters)

> A farmer photographs a crop. An AI grades it (A–D), a pricing agent suggests a fair price from market data, and a matching agent finds the right buyers. The buyer reserves stock, pays, and the order completes. An admin console supervises the AI: low-confidence grades go to human review, a fraud agent flags anomalies, and risky actions need admin approval. A voice assistant answers in English, Hindi and Kannada.

Every screen can be tried with one click, with no signup, through the demo mode and guided tour.

## 2. Key decisions

| # | Decision | Why |
|---|---|---|
| D1 | **Supabase Postgres** is the production database (free tier, pgvector enabled). | Free, managed, pgvector already needed for market search. |
| D2 | **Supabase Auth is the identity provider**; our backend stays the **authorization authority**. | Gives email/password and Google OAuth for free. We never trust role claims from the token. |
| D3 | `AUTH_PROVIDER=supabase \| local`. `local` keeps the existing custom auth (used by tests and offline dev). | Keeps the 555 tests valid and avoids a rewrite. |
| D4 | **Google OAuth is env-driven.** Frontend shows the button only if `NEXT_PUBLIC_GOOGLE_CLIENT_ID` is set; backend enables the Google route only if `GOOGLE_CLIENT_ID` is set. | Button hidden (helper text in dev only) and route returns a clear config error in dev / 404 in production, so the app works with no Google credentials. |
| D5 | **Roles are chosen at signup** (FARMER or BUYER) and stored in our `users` table. ADMIN is never self-assignable (seeded or promoted by SQL/CLI). | Prevents privilege escalation. |
| D6 | **RLS enabled with no policies (deny-all) on every table.** The backend connects as a privileged role. | Supabase exposes PostgREST by default; deny-all ensures the public anon key can read nothing. |
| D7 | **Storage behind the existing `ObjectStorage` interface.** Drivers: `supabase` (default, free 1 GB) and `s3` (production option). Private bucket, signed URLs. | Free tier now, AWS later, no code change in services. |
| D8 | **Images are resized to ≤1600 px and re-encoded** before storage. | Keeps 1 GB free storage usable. |
| D9 | **Razorpay in test mode** for the live demo; `mock` provider for offline/demo. Webhook is the source of truth for payment state. | Realistic and free. |
| D10 | **Gemini free tier is the default AI provider**, with OpenAI as a fallback and deterministic rule fallbacks for every agent. | Demo never dies when a provider is down. |
| D11 | Two demo worlds stay: the **offline in-browser demo** (zero network) and the **live demo accounts** (seeded, sandboxed, no destructive actions). | Recruiter link works instantly and the live stack can also be showcased. |
| D12 | Frontend migrates to the live API **vertical by vertical** against the real backend routes, not the old demo contract. | The old paths do not exist on the backend. |
| D13 | The bugs from the review are scheduled as **Phase 0** before new features. | Production-style means the foundation is correct first. |

## 3. System context

```mermaid
flowchart LR
  subgraph Client
    FE["Next.js 15 (Vercel)\nOffline demo + live app"]
  end
  subgraph Supabase["Supabase (free tier)"]
    SA["Auth\nemail+password, Google"]
    DB[("Postgres + pgvector\nRLS deny-all")]
    ST[("Storage\nprivate bucket")]
  end
  subgraph Backend["Backend (Render / Fly / EC2)"]
    API["FastAPI API"]
    WK["arq Worker\n5 agents"]
    RD[("Redis (Upstash free)\nqueue, rate limit,\nvoice sessions")]
  end
  subgraph External
    GM["Gemini / OpenAI\nvision, text, STT, TTS"]
    RZ["Razorpay (test)"]
    GO["Google OAuth"]
  end
  FE -- "sign in / sign up" --> SA
  SA -- "OAuth" --> GO
  FE -- "Bearer Supabase JWT" --> API
  FE -- "signed upload URL" --> ST
  API --> DB
  API --> ST
  API --> RD
  WK --> RD
  WK --> DB
  WK --> GM
  API --> GM
  API -- "create order" --> RZ
  RZ -- "signed webhook" --> API
  FE -- "SSE notifications" --> API
```

**Trust boundaries:** the browser holds only the Supabase session and the public anon key. All data access goes through the API. The API verifies the JWT signature, issuer and expiry, then loads the user and role from our `users` table on every request.

## 4. Authentication, signup and login

### 4.1 Modes and flags

| Env var | Values | Effect |
|---|---|---|
| `AUTH_PROVIDER` | `supabase` (prod/demo), `local` (tests/dev) | Which verifier the API uses |
| `SUPABASE_URL`, `SUPABASE_JWT_SECRET` or JWKS URL | — | JWT verification |
| `GOOGLE_CLIENT_ID` (backend) | set / unset | Set: Google route enabled. Unset: `google_not_configured` error in dev, 404 in production |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` (frontend) | set / unset | Set: show "Continue with Google". Unset: hide it |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | — | Frontend Supabase client |
| `DEMO_MODE` | `true/false` | Live demo accounts. **Startup fails if true in production** (fix of bug #2) |

In Supabase mode the Google client ID and secret are entered **in the Supabase dashboard**. If Google is disabled, nothing breaks. Email/password works alone.

### 4.2 Signup (email) and first-login profile completion

```mermaid
sequenceDiagram
  actor U as User
  participant FE as Frontend
  participant SA as Supabase Auth
  participant API as FastAPI
  participant DB as Postgres
  U->>FE: /register: name, email, password, role (Farmer or Buyer)
  FE->>SA: signUp(email, password, metadata: full_name)
  SA-->>U: confirmation email (can be off for demo)
  U->>FE: confirms, signs in
  FE->>SA: signInWithPassword
  SA-->>FE: session (access JWT + refresh)
  FE->>API: POST /auth/session/bootstrap {role, language} (Bearer JWT)
  API->>API: verify JWT (sig, iss, exp)
  API->>DB: upsert users(auth_user_id=sub, email, role) + profile + onboarding_state
  API-->>FE: {user, role, onboarding}
  FE->>FE: redirect to /farmer or /buyer, start onboarding
```

Rules:
- `bootstrap` is **idempotent**. The role is accepted **only on first creation** and ignored afterwards.
- `role=ADMIN` in the request is rejected (403).
- If a user signs in with Google first, the frontend shows a one-step **"Choose your role"** screen before `bootstrap`.
- The same email via password and Google is linked by Supabase (verified email only).

### 4.3 Login, Google and session handling

```mermaid
flowchart TD
  A[/login/] --> B{Method}
  B -- "email + password" --> C[Supabase signInWithPassword]
  B -- "Continue with Google\n(only if NEXT_PUBLIC_GOOGLE_CLIENT_ID is set)" --> D[Supabase signInWithOAuth google]
  D --> E[Google consent] --> F[Redirect /auth/callback]
  C --> G[Session in browser]
  F --> G
  G --> H["GET /auth/me (Bearer)"]
  H -- "200 user exists" --> I[Route by role]
  H -- "404 not bootstrapped" --> J[Choose role screen] --> K[POST /auth/session/bootstrap] --> I
  H -- "401" --> L[Supabase refresh once] -- "fails" --> A
  H -- "5xx / offline" --> M[Show retry state, do NOT log out]
```

- Token refresh is handled by the Supabase client (single-flight). A transient 5xx or network error never clears the session (fixes frontend bugs #3 and #7).
- Logout calls `supabase.auth.signOut()` and clears the route-hint cookie.
- Demo logins never touch Supabase (see section 9).

## 5. Core business workflow (end to end)

```mermaid
flowchart TD
  subgraph Farmer
    F1[Sign up as Farmer] --> F2[Onboarding + tour]
    F2 --> F3[Sell wizard: crop, quantity, location, photos]
    F3 --> F4[Photos to signed upload URL, confirm]
  end
  F4 --> G1[Listing = ANALYZING]
  G1 --> AG1{{Agent 1: Crop Grading}}
  AG1 -- "confidence >= 0.75" --> P1[Grade saved, listing ACTIVE]
  AG1 -- "low / provider down" --> R1[REVIEW_REQUIRED]
  R1 --> AD1[Admin reviews: approve, override or reject]
  AD1 -- "approve/override" --> P1
  AD1 -- "reject" --> X1[ARCHIVED]
  P1 --> AG2{{Agent 2: Smart Pricing}}
  AG2 --> F5[Farmer sees suggested price + range + why; sets price]
  F5 --> M0[Listing visible in marketplace]
  M0 --> AG3{{Agent 3: Buyer Matching}}
  subgraph Buyer
    B1[Sign up as Buyer] --> B2[Onboarding + tour]
    B2 --> B3[Post requirement]
    B3 --> AG3
    B2 --> B4[Browse marketplace]
  end
  AG3 --> B5[Ranked matches with explanation]
  B5 --> O1[Place order, Idempotency-Key]
  B4 --> O1
  O1 --> O2[RESERVED: stock held 30 min]
  O2 --> PAY[Create payment, Razorpay checkout]
  PAY -- "webhook captured" --> O3[PAID]
  PAY -- "timeout / failed" --> O4[CANCELLED, stock restocked]
  O3 --> O5[Farmer confirms] --> O6[IN_FULFILLMENT] --> O7[COMPLETED]
  O7 --> D1{Problem within 7 days?}
  D1 -- yes --> DS[Dispute] --> AD2[Admin resolves / refund] --> O8[REFUNDED or COMPLETED]
  AG5{{Agent 5: Fraud and Risk}} -. "watches listings, orders, payments" .-> AN[Anomaly queue]
  AN --> AD3[Admin approves proposed action, e.g. ban]
  AG4{{Agent 4: Voice Assistant}} -. "read-only answers" .-> F2
```

### 5.1 Order and payment state machine

```mermaid
stateDiagram-v2
  [*] --> RESERVED: place order (stock held 30 min)
  RESERVED --> PAYMENT_PENDING: payment created
  RESERVED --> CANCELLED: expired / buyer cancels
  PAYMENT_PENDING --> PAID: webhook payment.captured
  PAYMENT_PENDING --> CANCELLED: expired
  PAID --> CONFIRMED: farmer confirms
  CONFIRMED --> IN_FULFILLMENT
  IN_FULFILLMENT --> COMPLETED
  COMPLETED --> DISPUTED: within 7 days
  PAID --> DISPUTED
  DISPUTED --> REFUNDED: full refund
  DISPUTED --> COMPLETED: seller favoured
  CANCELLED --> [*]
  REFUNDED --> [*]
```

Design rules carried from the review: refund events that arrive before the provider id is stored are **retried, not dropped**; any refund that moves an order to REFUNDED also **resolves its open dispute**; a stale CREATED payment is **expired and replaced**; a duplicate-payment auto-refund **never** flips an order that has another successful payment.

### 5.2 Listing state machine

`DRAFT → ANALYZING → ACTIVE | REVIEW_REQUIRED`, `REVIEW_REQUIRED → ACTIVE | ARCHIVED`, `ACTIVE → RESERVED → SOLD`, `ACTIVE/RESERVED → ARCHIVED`. Also allowed in code: `SOLD → ACTIVE` (full-refund restock, once), `ARCHIVED → DRAFT`, `REVIEW_REQUIRED → ANALYZING`. A reject with no AI result must work (creates a MANUAL result row).

## 6. The 5-agent system

All agents run as **arq jobs** and are tracked in `agent_executions` (status, attempts, tool calls, duration, provider, fallback). Agents never talk to each other directly. They communicate through **database state and events**, which keeps them independent and replayable.

| # | Agent | Trigger | Reads | Writes | AI | Fallback |
|---|---|---|---|---|---|---|
| 1 | **Crop Grading** | farmer calls `POST /grading` after photos are confirmed | images | `crop_grading_results`, listing grade/status | Vision (Gemini → OpenAI) | cache by image hash → REVIEW_REQUIRED |
| 2 | **Smart Pricing** | grading completed or admin decision | grade, `market_reports` (pgvector search), location | `pricing_results`, `suggested_price_paise` | Text explanation | rule-based explanation |
| 3 | **Buyer Matching** | requirement created or listing activated, plus 30-min rematch sweep | requirements, listings, distance | `matches` (5 scores + reasons) | Match explanation | template text |
| 4 | **Voice Assistant** | farmer/buyer voice or text question | read-only tools: prices, listings, orders | spoken answer (TTS optional) | STT → intent → tools → polish | text-only answer |
| 5 | **Fraud & Risk** | events: listing, order, payment, grading | rules over recent activity | `anomaly_events`, `pending_actions` | optional summary | rules alone are sufficient |

### 6.1 How they cooperate

```mermaid
sequenceDiagram
  participant FE as Farmer UI
  participant API
  participant Q as Redis queue
  participant A1 as Grading
  participant A2 as Pricing
  participant A3 as Matching
  participant A5 as Fraud
  participant DB
  participant AD as Admin
  FE->>API: confirm photos
  API->>DB: listing ANALYZING + agent_execution(job_id)
  API->>Q: enqueue grading (job id = execution id)
  Q->>A1: run
  A1->>DB: grading result, listing ACTIVE or REVIEW_REQUIRED
  A1->>Q: events: pricing, risk(grading.completed), matching (if ACTIVE)
  Q->>A2: price listing
  A2->>DB: pricing result + notification
  Q->>A5: evaluate rules
  A5->>DB: anomaly (if any)
  Q->>A3: rematch open requirements
  A3->>DB: matches + notifications
  A5-->>AD: pending_action (e.g. BAN_USER)
  AD->>API: approve or reject
  API->>DB: execute + audit log
```

Rules for reliability (from the review):
- **Dedupe:** enqueue with `_job_id = execution_id`. `start()` is a no-op on terminal states.
- **Unique constraint** on `pricing_results.grading_result_id`.
- **Retry on any exception** (not only `GradingUnavailable`), and route to review on the final failure.
- Pricing and risk events are written in the **same transaction** as the grade, so a crash cannot lose them. A recovery sweeper re-dispatches anything missing.
- An admin approve/override **re-prices** the listing using the final grade.
- The human stays in control: agents can only **propose** actions. Sensitive actions (ban, serious dispute) require admin approval.

### 6.2 Voice assistant detail

Audio or text → language detection (en/hi/kn) → intent (closed set) → **read-only** tools (market price, my listings, my orders) → templated answer → optional LLM polish validated against the facts → optional TTS. Quantity parsing must handle `1,000 kg`, `1.5 kg` and quintals. City names are canonicalised (Bengaluru = Bangalore) everywhere.

## 7. Frontend onboarding and demo tour

### 7.1 Entry points

```mermaid
flowchart LR
  L[Landing page] --> T["Try demo: Farmer / Buyer / Admin"]
  L --> S[Sign up / Log in]
  T --> OFF["Offline demo\n(in-browser data, zero network)"]
  S --> LIVE[Live app on Supabase]
  OFF --> TOUR[Guided tour]
  LIVE --> OB[First-run onboarding checklist]
  OB --> TOURL["Optional: replay tour on demo data"]
```

Recruiter path: **landing → one click → fully working role dashboard with a tour**, in under 10 seconds, no signup.

### 7.2 Per-role onboarding (live app)

`onboarding_state` stores completed steps per user. A dismissible checklist card shows on the dashboard.

| Role | Checklist | Tour highlights (about 2 min) |
|---|---|---|
| Farmer | 1 complete profile and location · 2 choose language · 3 create first listing · 4 review AI grade and price · 5 publish | Dashboard → Sell wizard (photos → AI grade → price card) → My listings → Orders → Voice assistant |
| Buyer | 1 profile and delivery location · 2 post a requirement · 3 view AI matches · 4 place a test order · 5 pay in test mode | Marketplace → Requirement form → Matches with score breakdown → Checkout → Orders |
| Admin | 1 review a flagged grade · 2 approve an agent action · 3 open the audit log | Analytics → Grading review → Approvals → Risk → Disputes → Audit logs |

Tour rules (kept from the current build): sequential, no overlap, route-aware, honours reduced motion. The tour runs **only on demo data**, never over a real user's data. Live users get the checklist and a "Replay tour in demo" link.

### 7.3 Screens (existing routes retained)

Public: `/`, `/how-it-works`, `/login`, `/register`, `/demo`, plus new `/auth/callback` and `/auth/choose-role`.
Farmer: dashboard, sell, listings, listing detail, orders, payments, assistant, profile.
Buyer: marketplace, listing detail, requirements, matches, orders, checkout, payments, profile.
Admin: analytics, grading, approvals, risk, disputes, listings, users, transactions, audit logs.

## 8. Storage and upload flow

```mermaid
sequenceDiagram
  participant FE
  participant API
  participant ST as Supabase Storage
  FE->>API: POST /images/upload-url {listing_id, type, size}
  API->>API: ownership + limits check
  API-->>FE: signed upload URL + object key
  FE->>ST: PUT file (progress via XHR)
  FE->>API: POST /images/confirm {key}
  API->>ST: read, validate magic bytes + dimensions, resize <=1600px
  API->>API: sha256, store row, enqueue grading
```

Private bucket only. Display uses short-lived signed URLs. The upload abort/replace race is fixed on the client (abort map keyed by controller identity).

## 9. Demo modes

| Mode | Data | Network | Used for |
|---|---|---|---|
| **Offline demo** | in-browser fixtures | none | public portfolio link, tour |
| **Live demo accounts** | seeded rows flagged `is_demo` on Supabase | real API | showing the full stack in an interview |

Live demo sessions are **sandboxed**: `forbid_demo` blocks bans, refunds, deletions and real payment capture. The `/payments/simulate` endpoint exists **only** when `DEMO_MODE=true` and `ENVIRONMENT != production`. A nightly job resets demo data.

## 10. Payments

1. Buyer places an order (stock reserved 30 min). 2. `POST /payments` with an `Idempotency-Key` creates a Razorpay order. 3. Frontend opens Razorpay checkout (test keys). 4. Razorpay sends a signed webhook; the API verifies HMAC **before** any write, stores the raw event, applies it idempotently. 5. Frontend polls (or receives an SSE event) until PAID. The browser's "success" callback is **never trusted**.

Money is stored as **integer paise** everywhere. Rupees appear only in the API schema and UI.

## 11. Security and operations

- JWT verified (algorithm pinned, issuer and expiry checked). Role and active/banned state read from DB on every request.
- RLS deny-all on all tables. Service connection uses the Supabase **pooler**. With the transaction pooler, asyncpg needs `statement_cache_size=0`.
- Rate limits fixed so rejected requests do **not** extend the window. `X-Forwarded-For` is trusted only from known proxies.
- CORS exposes `Idempotency-Replayed` and allows `Last-Event-ID`.
- Production startup validation: no demo mode, no mock payments, https origins only, strong secrets.
- Release bundles built from `git archive`. Secrets come from the host's secret store, never from files.
- Observability: request id on every response and log line, agent execution table, audit log, `/health/*`.
- Supabase free tier note: projects **pause after about a week of inactivity**. A scheduled keep-alive ping (GitHub Actions cron hitting `/health/ready`) avoids a cold demo.

## 12. Deployment topology (free or near-free)

| Piece | Host |
|---|---|
| Frontend | Vercel |
| API and worker | Render / Fly.io free instance (or the existing AWS CloudFormation stack) |
| Postgres, Auth, Storage | Supabase free |
| Redis | Upstash free |
| AI | Gemini free tier |
| Payments | Razorpay test mode |

## 13. Implementation roadmap

| Phase | Scope | Exit check |
|---|---|---|
| 0 | Fix the review bugs: release.sh, production config guard, grading reject, CORS headers, phone-takeover, refund/dispute races, job idempotency, rate limiter, voice parsing. Add `.nvmrc`; fix 2 test bugs. | Existing tests green plus new regression tests |
| 1 | Supabase wiring: DB URL and pooler, migrations on Supabase, RLS deny-all migration, `ObjectStorage` supabase driver | `alembic upgrade head` on Supabase; upload works |
| 2 | Auth: `AUTH_PROVIDER` switch, JWT verifier, `bootstrap`, Google flag, frontend login/register/callback/choose-role | Sign up, login and Google (flag on/off) work |
| 3 | Frontend live migration: listings → grading/pricing → matching → orders/payments → voice → admin | Each vertical passes against the real API |
| 4 | Onboarding checklist and live-demo seed, tour polish | A recruiter can finish each role's tour |
| 5 | Deploy, keep-alive cron, README with diagrams, demo video | Public URL works end to end |


## 14. Supervision model (no LLM supervisor)

Coordination comes from five layers, not an AI boss: (1) deterministic rules, (2) the event runtime (`dispatch()` → QUEUED row → commit → enqueue; `run_tracked()` → RUNNING → COMPLETED / REVIEW_REQUIRED / FAILED), (3) recovery sweepers, (4) human admins approving risky actions, (5) `audit_logs` + `agent_executions`. Grading is a plain pipeline; Pricing, Matching, Voice and Fraud are LangGraph graphs. The LLM only grades photos, writes price explanations, classifies unknown voice intents and polishes wording; Matching uses no LLM.
