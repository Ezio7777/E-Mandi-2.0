# API

Base path `/v1`. This is the plan. From phase 1 on, the FastAPI code is the source, and `packages/shared` gets a client generated from its OpenAPI file.

## Rules

- Login: `Authorization: Bearer <Supabase access token>`. Role and account status are read from the database on each request.
- Access words below: **public** (no login), **user** (any role), **farmer**, **buyer**, **admin**. Farmers and buyers can reach only their own records. A record of someone else answers 404.
- Money is integer paise. Quantities are decimal strings, such as `"2.500"`. Times are ISO 8601 in UTC. Field names are camelCase.
- Lists use `?cursor=&limit=` and answer `{ items, nextCursor }`.
- Errors: `{ "error": { "code", "message", "fields", "requestId" } }`. The web app translates `code`.
- `Idempotency-Key` header is required on `POST /checkouts`. Other money actions are safe to repeat because of the order state.
- Common codes: 401 not logged in, 403 not allowed or `account_blocked`, 404, 409 conflict, 422 invalid input, 429 too many requests, 503 `ai_unavailable`.

## System

| Method and path | Access | Purpose |
|---|---|---|
| GET `/health/live` | public | process is up (no base path) |
| GET `/health/ready` | public | database answers; Redis is reported but does not fail it. For the monitor, not for Render's restart check (no base path) |
| GET `/meta` | public | version, time, payment provider, limits for the forms |

## Account

| Method and path | Access | Purpose |
|---|---|---|
| GET `/me` | user | profile, or 404 `profile_required` on first login |
| POST `/me/onboarding` | logged in, no profile yet | role (farmer or buyer), name, phone; once only |
| PATCH `/me` | user | name, phone, language |
| DELETE `/me` | user | close account; refused while orders are open |
| GET, PUT `/me/farm` | farmer | farm profile, location, delivery and pickup settings |
| GET, POST `/me/addresses` | buyer | list, add |
| PATCH, DELETE `/me/addresses/{id}` | buyer | change, remove, set default |
| GET `/pincodes/{pincode}` | public | place, district, state |

## Browse and search

| Method and path | Access | Purpose |
|---|---|---|
| GET `/categories` | public | category tree |
| GET `/produce-types?q=` | public | produce names for the form |
| GET `/listings` | public | search and filter: `q, category, produce, unit, minPrice, maxPrice, grade, pincode, radiusKm, fulfilment, sort` |
| GET `/listings/{id}` | public | one listing with farmer summary |
| GET `/farmers/{id}` | public | farm profile, rating, active listings |
| GET `/farmers/{id}/reviews` | public | reviews |

## Farmer: listings and stock

| Method and path | Access | Purpose |
|---|---|---|
| GET `/farmer/listings` | farmer | own listings, all states |
| POST `/farmer/listings` | farmer | create a draft; every field optional |
| GET, PATCH `/farmer/listings/{id}` | farmer | read, edit (sends `version`); the unit is fixed after the first publish |
| DELETE `/farmer/listings/{id}` | farmer | delete a draft, archive anything else |
| POST `/farmer/listings/{id}/images` | farmer | upload one photo (JPEG, PNG or WebP, up to 5 MB, at most 5) |
| PATCH `/farmer/listings/{id}/images` | farmer | new order |
| DELETE `/farmer/listings/{id}/images/{imageId}` | farmer | remove |
| POST `/farmer/listings/{id}/publish` | farmer | check required fields, go live, start grading |
| POST `/farmer/listings/{id}/pause`, `/resume` | farmer | hide, show |
| POST `/farmer/listings/{id}/stock` | farmer | set stock; sends `expectedStockQty`; 409 if it changed, refused below reserved |
| GET `/farmer/summary` | farmer | dashboard numbers |
| GET `/farmer/earnings` | farmer | owed total, on the way, ledger entries |

## Cart and checkout

| Method and path | Access | Purpose |
|---|---|---|
| GET `/cart` | buyer | items by farmer, with price and stock warnings |
| PUT `/cart/items/{listingId}` | buyer | add or set quantity |
| DELETE `/cart/items/{listingId}` | buyer | remove |
| POST `/checkouts/quote` | buyer | delivery options, fees and total for an address |
| POST `/checkouts` | buyer | hold stock, create orders and payment; minimum ₹1; sends `expectedTotalPaise` |
| GET `/checkouts/{id}` | buyer | status, time left, payment details |
| POST `/checkouts/{id}/payment` | buyer | try again after a failed payment |
| POST `/checkouts/{id}/verify` | buyer | signed result; the API then asks Razorpay whether it is captured |
| POST `/checkouts/{id}/cancel` | buyer | give up and release stock |
| POST `/checkouts/{id}/mock-pay` | buyer | local only; does not exist in production |
| POST `/webhooks/razorpay` | signature | save event once, answer 200 |

## Orders

| Method and path | Access | Purpose |
|---|---|---|
| GET `/orders?as=buyer\|farmer&status=` | user | own orders |
| GET `/orders/{id}` | buyer, farmer of the order | details and timeline; buyer also sees the handover code |
| POST `/orders/{id}/accept`, `/reject` | farmer | reject needs a reason |
| POST `/orders/{id}/ship` | farmer | delivery orders |
| POST `/orders/{id}/ready` | farmer | pickup orders |
| POST `/orders/{id}/deliver` | farmer, buyer | farmer sends the handover code; buyer confirms receipt |
| POST `/orders/{id}/complete` | buyer | all fine, close early |
| POST `/orders/{id}/cancel` | buyer, farmer | buyer from `paid`, farmer from `accepted` or `ready_for_pickup`. Unpaid: cancel the checkout |
| POST `/orders/{id}/review` | buyer | 1 to 5 and a comment, once, after completion |
| POST `/orders/{id}/dispute` | buyer | reason and message |
| GET `/disputes/{id}` | both parties | status and messages |
| POST `/disputes/{id}/messages` | both parties | text and up to 3 photos |

## Assistant

| Method and path | Access | Purpose |
|---|---|---|
| POST `/assistant/messages` | user | send text; answers with text, cards and proposed changes |
| POST `/assistant/voice` | user | audio up to 60 seconds; returns the text to check before sending |
| GET `/assistant/sessions/{id}` | user | history |
| DELETE `/assistant/sessions/{id}` | user | delete history |
| POST `/assistant/actions/{id}/confirm`, `/cancel` | user | run or drop a proposed change |

Tools for a farmer: create listing draft, my listings, update stock, my orders, my earnings. For a buyer: search produce, listing details, add to cart, my orders. There is no tool for payments, refunds or account changes.

## Notifications

| Method and path | Access | Purpose |
|---|---|---|
| GET `/notifications` | user | list and unread count |
| POST `/notifications/read` | user | mark some or all as read |

## Admin

Every write below adds an audit log entry in the same transaction.

| Method and path | Purpose |
|---|---|
| GET `/admin/dashboard` | totals, open work, AI cost |
| GET `/admin/users`, `/admin/users/{id}` | search, details |
| POST `/admin/users/{id}/block`, `/unblock` | reason needed; blocking hides the farmer's listings |
| GET `/admin/listings` | all listings |
| POST `/admin/listings/{id}/block`, `/unblock` | reason needed |
| GET `/admin/orders`, `/admin/orders/{id}` | all orders with payment and events |
| POST `/admin/orders/{id}/cancel`, `/deliver` | help with a stuck order |
| GET `/admin/transactions` | payments, refunds, webhook problems |
| POST `/admin/refunds/{id}/retry` | send a refused refund again as a new refund |
| GET `/admin/gradings?status=needs_review` | review queue |
| POST `/admin/gradings/{id}/review` | confirm, change, or reject (blocks the listing with a reason) |
| GET `/admin/flags`, POST `/admin/flags/{id}/resolve` | fraud flags |
| GET `/admin/disputes`, `/admin/disputes/{id}` | list; details with messages and photo proof |
| POST `/admin/disputes/{id}/resolve` | for farmer, partial or full refund |
| GET `/admin/ledger`, POST `/admin/ledger/adjustments` | what each farmer is owed, corrections |
| POST `/admin/reviews/{id}/hide` | hide a review |
| GET `/admin/audit-logs`, `/admin/agent-runs`, `/admin/jobs` | logs |
| POST `/admin/jobs/{id}/retry` | run a failed job again |

Demo mode has no endpoints. It runs in the browser on sample data that CI checks against the same API description.
