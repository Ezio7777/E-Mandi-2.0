# Plan

Read with [DECISIONS.md](DECISIONS.md) (why), [SCHEMA.md](SCHEMA.md) (data and rules), [API.md](API.md) (endpoints) and [PROGRESS.md](PROGRESS.md) (where we are).

## Architecture in short

- **Web** (`apps/web`, Next.js on Vercel) shows screens and signs users in with Supabase. It gets all data from the API.
- **API** (`apps/backend`, FastAPI on Render) holds every rule. Routes call services, services call repositories.
- **Jobs** run inside the API process from a Postgres table, because Render's free tier has no worker.
- **Supabase** gives Postgres, login and photo storage. **Upstash Redis** is only a cache and rate limiter.
- **`packages/shared`** holds the API client generated from the backend, so web and mobile always match it.

Pictures: [architecture](diagrams/01-system-architecture.drawio), [database](diagrams/02-er-diagram.drawio), [login](diagrams/03-auth-flow.drawio), [listing](diagrams/04-listing-and-grading-flow.drawio), [checkout](diagrams/05-checkout-and-payment-flow.drawio), [order states](diagrams/06-order-states.drawio), [agents](diagrams/07-agent-workflow.drawio), [deployment](diagrams/08-deployment.drawio). Open them at diagrams.net or with the draw.io extension for VS Code.

## Definition of done, every phase

1. Lint, type check, tests and build pass on this computer and in CI.
2. New rules have tests. Database tests run on a real local Postgres.
3. Every new screen has loading, empty and error states, works on a 360 px wide phone and by keyboard, and its text is in the translation file.
4. SCHEMA.md, API.md, the matching diagram and the env examples are updated in the same commit.
5. It was tried on the deployed test site, not only locally.
6. PROGRESS.md says what is done, mocked, untested and next. Then we stop and wait for the owner.

## Phases

Order: 0 to 10 finish the web product. Mobile is phase 11 and starts only after that.

### Phase 0: audit and design (waiting for approval)

Audit, plan, schema, API list, decisions, diagrams, env templates, setup guide.

### Phase 1: monorepo and first real connection

| Task | Done when |
|---|---|
| 1.1 pnpm workspace, Turborepo, shared lint and format rules, pinned versions | `pnpm install && pnpm build` works on a clean clone |
| 1.2 Backend skeleton: typed settings, errors, logs, request ids, `/health`, `/v1/meta` | settings tests cover every refusal in production mode; payments and AI can be `disabled` |
| 1.3 Web skeleton: Next.js, Tailwind 4, shadcn/ui, colours, fonts, next-intl | a style page shows the base components in light mode |
| 1.4 Generated API client in `packages/shared` | CI fails when the client is out of date |
| 1.5 Supabase CLI project and local Redis; one command starts everything | `pnpm dev` runs web, API and database with no cloud account |
| 1.6 GitHub Actions: lint, types, tests, build, secret scan, diagram check | red on a planted error, green after |
| 1.7 Remove `Backend/` and `Frontend/`; port notes recorded | only the new structure is left on `dev` |
| 1.8 Create the `emandi_api` login, then deploy web and API from `dev` | the Vercel page shows a live reply from Render, including after a cold start |

### Phase 2: database

| Task | Done when |
|---|---|
| 2.1 Migrations for extensions, types, tables, indexes, checks | reset from zero works; SCHEMA.md matches the database (tested) |
| 2.2 RLS, rights and policies for `emandi_api`, append-only rights, storage buckets | tests run as `emandi_api`: it can use every table and cannot change any; the public key reads nothing |
| 2.3 SQLAlchemy models | a test finds no difference from the database |
| 2.4 Jobs table and runner | tests: two runners never take the same job; a killed job is picked up again |
| 2.5 Seed: categories, produce names, pincodes, sample users | runs twice without duplicates; refuses production |
| 2.6 Apply to the online project | migrations applied; the API connects through the pooler as `emandi_api` |

### Phase 3: login, roles, profiles

| Task | Done when |
|---|---|
| 3.1 Token check in FastAPI | tests: wrong key, issuer, audience, expired, unknown key |
| 3.2 Email code and Google login on the web | both work locally, on the test site and on a preview link (the return address is the current site) |
| 3.3 Choose farmer or buyer, once | asking for admin is refused; a second try is refused |
| 3.4 Farm profile, addresses, pincode lookup | saved and shown; a farm needs pickup or delivery |
| 3.5 Role layouts and guards, `make_admin` script | each role sees only its area; the API enforces it |

### Phase 4: listings, photos, stock

| Task | Done when |
|---|---|
| 4.1 Draft, edit, publish, pause, archive | states tested, including two edits at once |
| 4.2 Photo upload with shrink, check and re-encode | GPS is gone; wrong type, size and huge images are refused |
| 4.3 Sell flow in 5 short steps with large controls | a listing can be published on a phone in under 2 minutes |
| 4.4 Stock updates | cannot go below reserved stock |
| 4.5 Farmer dashboard | real numbers |

### Phase 5: search and browsing

| Task | Done when |
|---|---|
| 5.1 One search service: filters, text, spelling, distance | "tamatar" and "tomatto" find tomatoes; prices compare across kg and quintal |
| 5.2 Meaning search with embeddings | works with a key; same screens work without one |
| 5.3 Browse, filters, listing page, farmer page, all without login | pages are fast with 5,000 seeded listings; query plans checked |

### Phase 6: cart, checkout, payments, orders

| Task | Done when |
|---|---|
| 6.1 Cart and price quote | price and stock changes are shown to the buyer |
| 6.2 Checkout with stock hold | 50 buyers at once for the last items: never oversold, no deadlock |
| 6.3 Payment interface, mock and Razorpay test mode | webhook, browser result and status check in any order give one result |
| 6.4 Order states, timers, handover code | every allowed and refused move is tested, also silent farmer, silent buyer and wrong codes |
| 6.5 Refunds | crash, timeout, repeat, double payment and late payment tests pass |
| 6.6 Ledger, farmer earnings, reviews, disputes with photos | ledger total equals completed orders in a random test |
| 6.7 Basic admin pages for refunds and disputes | needed before anyone uses the test site |

### Phase 7: grading agent

| Task | Done when |
|---|---|
| 7.1 Agent run log, limits, timeout, daily budget, mock provider | over the limit gives a clear message, not an error page |
| 7.2 Grading agent with strict output | wrong or strange model output never reaches a listing |
| 7.3 Result on listings, re-grade when photos change | the old grade disappears with the old photos |
| 7.4 Admin review queue | confirm, change, reject, each in the audit log |
| 7.5 Try 30 real photos | accuracy and cost are written in PROGRESS.md |

### Phase 8: supervisor and assistant

| Task | Done when |
|---|---|
| 8.1 Supervisor and the interface for a fifth agent | routes are tested without a model |
| 8.2 Text assistant with tools per role | a buyer cannot reach farmer tools; ids in the text are ignored |
| 8.3 Propose and confirm | nothing changes without the button; proposals expire |
| 8.4 Voice input and spoken replies | tried with real English and Hindi speech; result recorded |

### Phase 9: risk agent and full admin panel

| Task | Done when |
|---|---|
| 9.1 Rules: copied photos, strange prices, cancellations, payment failures, account activity | each rule has a test for a hit and for a normal case |
| 9.2 Dashboard, users, listings, transactions, flags, audit log, agent runs, jobs | every action has a reason and an audit entry |

### Phase 10: demo, polish, security

| Task | Done when |
|---|---|
| 10.1 Demo tour for all three roles with a clear label | a test proves it makes no network call; sample data matches the API description |
| 10.2 Security review: access, headers, limits, packages | findings fixed or listed |
| 10.3 End-to-end tests: sell, buy, reject, dispute, refund | run in CI |
| 10.4 Speed, accessibility and slow network check | targets written and met on a mid-range phone |
| 10.5 Hand over: merge steps, backup and restore tried once | the owner can follow SETUP.md alone |

### Phase 11: mobile app

Expo app for farmer and buyer using the same API and `packages/shared`. Detailed tasks are written when phase 10 is accepted.

## Main risks

| Risk | What we do |
|---|---|
| Free API server is slow to wake (about a minute) | loading screen that explains it, uptime monitor, public pages cached on Vercel |
| 512 MB memory with photo processing | small photos, one at a time |
| AI cost | mock by default, limits per user, daily budget, limit in the OpenAI account |
| Grading is wrong | shown as an estimate, admin review, buyers can dispute |
| Farmers without email | phone login can be added; see DECISIONS.md |
