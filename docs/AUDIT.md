# Audit of the old project

Date: 2026-12-26. Code audited: branch `legacy` (commit `b4d3c45`), which is `main` plus the work that was still uncommitted on 22 December.

How it was checked: every old test was run, the API, worker and web app were started, and a real browser visited the screens. Four reviewers read the code, and a second reviewer tried to disprove each finding. Findings marked **(ran)** were seen while running. The rest come from reading the code.

## Summary

- The old backend mostly works. The old web app is a good-looking demo that is not connected to it.
- The Vercel site has never talked to a backend. It serves sample data that lives inside the browser.
- The backend was never deployed, and its design needs a second worker service that Render's free tier does not offer.
- The data model has no cart, checkout, address, unit or delivery choice, so it cannot be extended into the new product. The stock and payment rules, their tests and the visual design are worth porting.
- No real secret was found in git history.

## a. What it does and what actually works

FastAPI backend with 25 tables, 5 agents and 111 API paths. Next.js web app for farmer, buyer and admin.

| Check | Result (ran) |
|---|---|
| Backend tests | 605 of 605 pass: 274 unit, 331 integration, on real Postgres and Redis |
| Fresh install | One test file fails with today's library versions (pypdf 7). It passes with pypdf 6. |
| Backend lint and types | Clean |
| Web tests, types, lint | 183 of 183 pass. Clean. |
| Web build | Works in demo mode and in live mode |
| Sign up as farmer and buyer, live mode | Works |
| Order, stock hold, mock payment, status, through the API | Works |
| Role check: farmer calling an admin endpoint | Correctly refused |
| Assistant, text question about a price | Works, on sample data |
| Live web screens that load data from the backend | Only sign-in and profile |
| Demo mode, all three roles | Works, with no network calls |
| Security warnings in web packages | 6: 1 critical, 3 high, 2 moderate |

Not tested, because it needs real accounts: Google login, Supabase, S3 uploads, Razorpay, OpenAI, Gemini and SMS. Every one of these is faked in the old tests.

## b. What is broken, and why

### Product gaps

| Problem | Root cause |
|---|---|
| No cart, checkout or addresses. One payment covers one order. | Built for a single "buy now" order. |
| Only kilograms. No quintal or dozen. | The unit is written into column names, prices and checks. |
| No delivery or pickup choice. Only the buyer can finish an order. | Fulfilment was one vague state. |
| Marketplace needs login and has no text search or sorting. | Browse was only a simple filter. |
| The same crop under different names is not matched. | Crop names are stored as typed. |

### Faults in the backend

| Severity | Problem | Root cause |
|---|---|---|
| High | Unpaid stock is released only by a separate worker. | Timers live in a second process that the free tier cannot run. |
| High | A crash after saving a refund leaves the buyer unrefunded. | The call to the provider is kept in memory, not in a durable job. |
| High | A refund timeout is saved as failed, so it can be paid twice. | Timeout and refusal are treated the same. |
| High | A missed webhook means a paid order is never confirmed. | The webhook is the only way to confirm. |
| High | A full refund puts delivered or spoiled goods back on sale. | Restocking ignores where the goods are. |
| High | A farmer can change photos and keep the old grade. | The grade is not tied to the photos. |
| High | Each open notification stream holds a database connection for up to 5 minutes. | The session closes only when the stream ends. |
| High | Clearing expired orders can deadlock with checkout. | Rows are locked in a different order. |
| High | Login and OTP rate limits switch off when Redis fails. | The limiter allows everything on error. |
| High | Running the tests can migrate a real database. | Tests replace one database address but not the second one. |
| Medium | Photos keep their GPS location. | Files are stored exactly as uploaded. |
| Medium | Two login systems at once. | Supabase login is swapped for a home-made token. |
| Medium | Banning a farmer does not stop sales. | Browse and checkout never check the farmer's status. |
| Medium | Startup errors can print secrets in logs. | The settings validator includes the input in its message. |
| Medium | No limit or log for AI tokens and cost. | Usage data is thrown away. |

### Faults in the web app

| Severity | Problem | Root cause |
|---|---|---|
| Critical | Every live screen outside sign-in and profile that loads data shows an error (ran). | Only the sign-in calls were moved to the real API. |
| High | The Pay button never opens Razorpay. | It is a TODO that returns a fake success. |
| High | The sell wizard cannot work with the backend. | It uploads and grades photos before a listing exists. |
| High | Going back in the wizard keeps the old price for a new crop. | The price is filled only when empty. |
| High | An empty quantity box orders the farmer's whole stock. | The full stock is the fallback value. |
| Medium | On the public site any email and password logs in. | It is a demo that looks like the real product. |
| Medium | Every listing says "AI graded", even when it is not. | The badge is fixed text. |

### Faults in the setup

There is no CI, although the docs say there is. Python packages have no lockfile. The production env template crashes a local start, and the web app has no env template at all. The container ignores the port that Render assigns.

## c. Why Vercel and Render are not in sync

There are four separate causes.

1. **The web app was deployed without an API address.** The code then switches to demo mode silently, so the site looks healthy while using fake data. The README even recommends this setup.
2. **There is no Render service.** GitHub shows only Vercel deployments, and the owner confirmed the backend was never deployed.
3. **Connecting them would not have helped.** The web app was written against an invented API. Of its 36 calls outside sign-in, 20 have no matching endpoint, and most of the other 16 send or expect different data.
4. **The backend could not run there as it is.** It ignores Render's port, needs a worker service, and its proxy settings expect its own server.

**How the new project prevents this:** the web client is generated from the backend's own API description, CI fails when they differ, a missing API address stops the build, and demo mode is a separate, clearly labelled area. Phase 1 ends only when the deployed web app shows a reply from the deployed backend.

## d. What is worth reusing

"Port" means the code moves with changes. "Reference" means we rebuild it and copy the idea.

| From the old project | How | Main change |
|---|---|---|
| Stock hold, commit and release (`services/inventory.py`) | Port | Units, one global lock order, no silent clamping |
| Order creation and state table (`services/order.py`, `transitions.py`) | Port | Checkout, delivery, pickup, timeouts |
| Webhook handling (`services/payment.py`) | Port | Refund half is rewritten |
| Payment provider interface | Port | Add result check and status lookup |
| Tests for orders, payments, races and access rules | Port first | They describe the hard cases best |
| Risk rules | Port | Read from the jobs table |
| Grading prompt and strict result checks | Port | OpenAI only, smaller images |
| Errors, request ids, paging, money helpers | Port | Small fixes |
| Crop names in Hindi and Kannada | Port as data | Needs a native speaker's check |
| Colours and spacing (`styles/tokens.css`) | Port | Tailwind 4 format, fix weak contrast |
| English, Hindi and Kannada text | Port | New translation library |
| Sell wizard, cards, lists, empty and error states | Reference | They depend on removed code |
| Price suggestion engine | Reference | Not in the new brief; possible later feature |

## e. What to delete, after approval

`legacy` keeps all of it. On `dev`, phase 1 removes:

- The whole `Backend/` and `Frontend/` folders, once the parts above are ported or noted.
- AWS: CloudFormation, S3, SMS, deploy, backup and release scripts, Caddy.
- The Redis job queue and worker, the local password and token system, Gemini.
- The fake in-browser backend, the mock API server, Redux and the guided tour.
- Old docs that describe things that do not exist (`QUALITY.md`, `AWS_DEPLOYMENT.md`, `BACKEND_CONTRACT.md`).
- Buyer requirements and matching. They are not in the new brief.

Your local, uncommitted credential files are not deleted. See the next section.

## f. Secrets

**In git:** none found. Each real value in the local files was searched for in the full history, along with common key patterns. The only match was a placeholder password that is part of the public code. `Backend/dump.rdb`, a Redis dump, was committed. It holds only old rate-limit counters and is now untracked.

**On this computer:** old credential files exist outside git. The owner has the list. Some of them were not covered by the ignore rules on `main`. This is fixed on `dev`.

No key has to be rotated because of git. I still recommend this, because the old release script would have copied these files to S3 if it was ever run:

| Key | What to do |
|---|---|
| AWS access key | **Delete it.** The new project does not use AWS. |
| Gemini key | **Delete it.** Not used any more. |
| OpenAI key | Create a new one with a monthly limit, then delete the old one. |
| Google OAuth secret | Create a new secret for the new project. |
| Razorpay key and webhook secret | Create new test keys. |
| `JWT_SECRET` | It is the public placeholder. Never use it. The new project does not need one. |

After that, move the old credential files out of the project folder or delete them.
