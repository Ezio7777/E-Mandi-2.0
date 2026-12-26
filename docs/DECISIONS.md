# Decisions

What we chose and why. Newest changes go at the bottom. Limits, prices and versions were checked on 2026-12-26 against official docs and package registries.

Status words: **Decided** (in force), **Owner** (chosen by the project owner), **To verify** (decided, but one fact must be proven in the phase named).

## Product

| # | Decision | Why | Status |
|---|---|---|---|
| P1 | New build. Port old logic, UI and tests only where they work and fit. | The old rules for stock and payments are well tested, but the data model does not fit carts, units or delivery. | Owner |
| P2 | Each farmer offers delivery (radius and flat fee), farm pickup, or both. No courier integration. | Matches how farmers sell today and costs nothing. | Owner |
| P3 | Fruits and vegetables only. The old grain items are dropped. | That is the product in the brief. | Decided |
| P4 | Payment is online and before the farmer accepts. No cash on delivery. | A cash flow needs a separate money and trust model. It can be added later. | Decided |
| P5 | Commission is a setting, 0% at launch, copied onto each order. | Changing it later must not change old orders. | Decided |
| P6 | Grades are A, B and C only, always labelled "AI estimate". | From the brief. The old project also had D, which its UI showed as C. | Decided |
| P7 | A listing goes live as soon as the farmer publishes it, showing "Grade pending". A name mismatch hides it until an admin checks. Low confidence keeps it live without a grade. | An AI outage must never stop a farmer from selling. | Decided |
| P8 | Web app first. The mobile app starts only after phase 10. | Owner's instruction. | Owner |

## Architecture

| # | Decision | Why | Status |
|---|---|---|---|
| A1 | The browser talks to Supabase only to sign in. All data and photos go through FastAPI. | One place for rules, and the mobile app gets the same behaviour. | Decided |
| A2 | Row Level Security is on for every table, with no access for the public roles. FastAPI connects as its own role, `emandi_api`, locally and online. It has explicit rights and policies and cannot change the schema. | A leaked public key reads nothing, and a bug in the API cannot drop tables. | To verify in phase 1: this role through the Supabase pooler |
| A3 | Migrations are SQL files in `supabase/migrations`, run by the Supabase CLI. No Alembic. | One tool covers tables, RLS, storage rules and extensions, locally and in production. A test compares the SQLAlchemy models with the real database. | Decided |
| A4 | Jobs live in a Postgres table and run inside the FastAPI process. Claimed with `FOR UPDATE SKIP LOCKED` and a time-limited lease. | Render's free tier has no worker service. The lease means a crashed job is picked up again. | Decided |
| A5 | Expired stock holds are also released during checkout, not only by a job. | A sleeping Render service runs no jobs. The old project depended on a timer for this. | Decided |
| A6 | Redis is only a cache and rate limiter. If it is down, the API uses an in-memory limiter and stays up. | The old readiness check took the whole API down with Redis. | Decided |
| A7 | Notifications are stored in the database. The web app asks for new ones every 30 seconds while the tab is visible. | The old live stream held a database connection open per tab, for up to 5 minutes. | Decided |
| A8 | The TypeScript client is generated from the API's OpenAPI file with Hey API. CI fails if it is out of date. | Web and API can no longer drift apart, which was the main fault of the old project. | Decided |
| A9 | Photos are shrunk on the phone, sent to FastAPI, checked, re-encoded and stored. No direct browser upload. | Removes location data, enforces type and size, and leaves no orphan files. Small files make the extra hop cheap. | Decided |
| A10 | Money is integer paise everywhere, including in the API. | The old API sent rupees as decimals. | Decided |
| A11 | Pincode coordinates come from a free public dataset loaded as a table. | No paid geocoding service. | To verify in phase 2: licence and coverage |

## Money and orders

| # | Decision | Why | Status |
|---|---|---|---|
| M1 | One checkout, one payment, one order per farmer. Refunds are per order. | From the brief. Added a `refunds` table, which the starting list did not have. | Decided |
| M2 | Stock is held for 15 minutes when checkout starts. Rows are locked in listing id order. | Prevents overselling and deadlocks. | Decided |
| M3 | A payment is confirmed in three ways: signed webhook, signed browser result, and a job that asks Razorpay. All use the same idempotent function and accept only a captured payment with the right amount. | The old project trusted only the webhook, so one missed webhook lost the order. | Decided |
| M4 | A refund row is saved before Razorpay is called. A timeout becomes `unknown` and is looked up, never sent again blindly. | The old code could refund twice or not at all. | Decided |
| M5 | Checkout sends the total the buyer saw. If a price changed, the API answers 409 and the buyer confirms again. | Protects buyers from last-second price changes. | Decided |
| M6 | A farmer has 24 hours to accept, then 72 hours to send the goods or have them ready. After that the order is cancelled and refunded automatically. | Fresh goods, and no money stuck because someone was silent. | Decided |
| M7 | The buyer has a 4-digit code. The farmer enters it at handover to mark the order delivered. After 5 wrong codes only the buyer or admin can confirm. | Simple proof of delivery without extra hardware. | Decided |
| M8 | The dispute window is 48 hours after delivery. Then the order completes and the farmer's ledger is credited. | One rule covers disputes, completion and earnings. | Decided |
| M9 | Goods go back on sale only if they never left the farm. | The old code put returned and spoiled goods back on sale. | Decided |
| M10 | Local development uses a mock payment provider. Razorpay test mode is used on the deployed test site. | Razorpay cannot send webhooks to localhost. | Decided |

## AI

| # | Decision | Why | Status |
|---|---|---|---|
| I1 | Default model `gpt-6-luna` for vision and the assistant, through the Responses API. Names come from env. | $0.10 in and $0.50 out per million tokens, with image input and tool use. Older cheap models such as `gpt-4o-mini` shut down on 2027-01-14. | Decided |
| I2 | Voice: record a short clip, send it to our API, transcribe with `gpt-transcribe`. Replies are read aloud by the phone or browser itself. | $0.0045 per minute, the same code for web and mobile, and free speech output. | To verify in phase 8: accuracy with real Hindi speech |
| I3 | The assistant can only propose a change. A separate Confirm button calls the normal service. The user id comes from the session. | The model has no way to write by itself. | Decided |
| I4 | The supervisor is a small LangGraph router. System events are routed by fixed rules, not by a model. | Cheaper and predictable. | Decided |
| I5 | Risk checks are fixed rules plus image similarity. No model call. | Explainable, free and testable. | Decided |
| I6 | Limits per user per day are counted in Postgres. There is also one daily spending cap for the whole app. | A bug or abuse cannot create a large bill. | Decided |
| I7 | Search uses text, spelling and meaning (`text-embedding-3-small`, 1536 numbers). Without an API key it falls back to text and spelling. | Meaning search is a bonus, not a dependency. | Decided |

## Tools and versions

| # | Decision | Why | Status |
|---|---|---|---|
| T1 | Node 24, pnpm 12, Turborepo 2, Next.js 16, React 19.3.0, Tailwind 4, shadcn/ui. | Current stable versions. React is pinned to the version Expo 58 uses. | Decided |
| T2 | TypeScript 6.0.3, not 7. | The API client generator crashed on 7.1.2 when tested, and ESLint tools do not support it yet. | Decided |
| T3 | Python 3.13 with `uv` and a lockfile. | The old project had no lockfile. A fresh install today breaks one of its test files. | Decided |
| T4 | next-intl with English first. The old Hindi and Kannada text is kept as drafts until a native speaker checks it. | Languages can be switched on without code changes. | Decided |
| T5 | New Supabase key style: `sb_publishable_` and `sb_secret_`. | The old `anon` and `service_role` keys are being retired in early 2027. | Decided |
| T6 | Production settings refuse to start with a mock provider, a placeholder, localhost, live Razorpay keys, or an enabled provider without its key. Payments and AI can be `disabled` until phases 6 and 7; those features then answer 503. Errors never print values. | The old config could start in demo mode and print secrets in the error text. | Decided |

## Hosting

| # | Decision | Why | Status |
|---|---|---|---|
| H1 | A new Vercel project for `apps/web`, deployed from `dev`. The old site stays as it is until `dev` is merged. | Changing the old project's folder setting would break the live site. | Decided |
| H2 | Render connects to Supabase through the session pooler, with a pool of 5. | Render has no IPv6, and the free direct connection needs it. | To verify in phase 1 |
| H3 | Render's own check uses `/health/live`. A free uptime monitor calls `/health/ready` every 10 minutes. | A short database problem must not make Render restart the API. The monitor avoids most cold starts, and one service fits in Render's 750 free hours a month. | Decided |

## Points in the brief I recommend changing

1. **Email OTP may not suit farmers.** Many use a phone number, not email. Phone OTP costs money per SMS and needs sender registration in India, so we start with email and Google as asked. The schema does not depend on email, so phone login can be added.
2. **Vercel's free plan is for personal, non-commercial use only.** It is fine for a demo or portfolio. A real business needs the paid plan.
3. **Login emails need a domain you own.** Supabase's built-in sender reaches only project team members, two emails an hour.
4. **"Deploy on free tiers" and "real users" do not fit together for long.** Supabase pauses a free project after about 7 quiet days, and Render sleeps after 15 minutes.
