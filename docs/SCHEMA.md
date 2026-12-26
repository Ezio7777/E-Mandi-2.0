# Database schema

Postgres 17 on Supabase, with `pgvector`, `pg_trgm`, `unaccent` and `citext`. Picture: [02-er-diagram.drawio](diagrams/02-er-diagram.drawio).

The tables below are generated from [schema.spec](diagrams/schema.spec), which also draws the ER diagram. To change the design, edit that file and run `python3 docs/diagrams/generate.py`. From phase 2 on, a test compares it with the real database.

## Rules for every table

- Money is `bigint` paise. Times are `timestamptz` in UTC. Ids are UUIDs unless stated.
- Row Level Security is on, with no access for Supabase's public roles. The API role `emandi_api` gets rights on each table plus one policy per table that lets it in, because RLS without a policy returns no rows. It is not the table owner and cannot change tables. It has the same rights locally and online.
- `order_events`, `ledger_entries` and `audit_logs` are append only. The API role can only read and add rows there.
- Nothing that belongs to an order is ever deleted. Closing an account clears personal fields and removes the login, and the orders stay.
- Every foreign key has an index.

## Fixed value lists

| Type | Values |
|---|---|
| `user_role` | farmer, buyer, admin |
| `account_status` | active, blocked, closed |
| `unit` | kg, quintal, dozen |
| `grade` | A, B, C |
| `listing_status` | draft, active, paused, in_review, blocked, archived |
| `grading_status` | queued, done, needs_review, reviewed, failed |
| `checkout_status` | open, paid, expired, cancelled |
| `order_status` | created, paid, accepted, rejected, shipped, ready_for_pickup, delivered, completed, cancelled, refunded, disputed |
| `stock_state` | held, committed, released, restocked |
| `fulfilment` | delivery, pickup |
| `payment_status` | created, pending, captured, failed, orphaned |
| `refund_status` | requested, processing, processed, failed, unknown |
| `webhook_status` | received, processed, ignored, failed |
| `ledger_type` | sale, delivery_fee, commission, refund, adjustment |
| `dispute_reason` | not_received, bad_quality, wrong_item, short_quantity, other |
| `dispute_status` | open, resolved_farmer, resolved_partial, resolved_refund |
| `severity` | low, medium, high |
| `flag_status` | open, dismissed, actioned |
| `action_status` | proposed, confirmed, done, failed, cancelled, expired |
| `run_status` | running, ok, fallback, failed |
| `job_status` | queued, running, done, failed |

## Stock: how overselling is prevented

A listing has `stock_qty` (goods the farmer has) and `reserved_qty` (held by unpaid checkouts). Buyers can take `stock_qty - reserved_qty`. The database itself refuses `reserved_qty < 0` or `reserved_qty > stock_qty`.

| Step | Change to the listing | `stock_state` |
|---|---|---|
| Checkout starts | reserved + q | held |
| Payment confirmed | reserved - q, stock - q | committed |
| Timer ends, or buyer cancels before paying | reserved - q | released |
| Late payment after the timer, stock still free | stock - q | committed |
| Cancelled or rejected after payment, goods never left | stock + q | restocked |
| Refund after the goods left | no change | committed |

1. Every step locks in this order: the buyer's cart row (only when creating a checkout), the checkout, its orders, then all its listings in id order. One order of locking means no deadlocks.
2. `stock_state` moves only once per step, so a repeated webhook or job changes nothing.
3. Before a new checkout, expired holds on the listings it needs are released, each in its own finished transaction (`SKIP LOCKED`). Only then does the checkout transaction start.
4. Before payment only the whole checkout can be cancelled, never one order of it, because the payment covers all of them.
5. A farmer can lower `stock_qty` only down to `reserved_qty`. The request includes the stock the farmer saw. If it changed meanwhile, the answer is 409.
6. A buyer can have at most 3 open checkouts that have not expired.
7. The unit cannot change after the first publish, because holds and orders use it.
8. A dozen is sold in whole numbers. Kg and quintal allow up to 3 decimals.

## Payments

- A payment counts only when Razorpay says it is **captured** with the right amount and currency. `/verify` checks the signature and then asks Razorpay. Orders are created with automatic capture.
- `failed` can still become `captured`, because one Razorpay order can have several tries.
- **Paid after the timer:** if the checkout expired and all its stock is still free, the whole checkout is revived. If not, or if the buyer had cancelled it, the payment becomes `orphaned` and is refunded in full.
- **Paid twice:** a second captured payment for the same checkout becomes `orphaned` and is refunded in full.

## Refunds

- Refunds come only from a rejected or cancelled paid order, a dispute decision, or an orphaned payment. Reject, cancel and full refund return the whole order total, including the delivery fee.
- One active refund per order, and one per orphaned payment (partial unique indexes that ignore `failed` rows). With the payment row locked, active refunds may never exceed the captured amount.
- `failed` means Razorpay refused. A retry creates a new row. `unknown` means no answer, and it is only looked up.

## Listing states

| From | To | Who |
|---|---|---|
| draft | active | farmer publishes |
| active | paused, and back | farmer |
| active | in_review | system, when the name does not match the photos |
| in_review | active or blocked | admin confirms or changes the grade, or rejects |
| any except draft and archived | blocked | admin, with a reason |
| blocked | paused | admin |
| draft (delete), active, paused | archived | farmer |

If the AI fails after its last try, the grading becomes `needs_review` and the listing stays live without a grade.

## Order states

Picture: [06-order-states.drawio](diagrams/06-order-states.drawio). One function changes the status. It checks this table, writes an `order_events` row and adds the follow-up jobs in the same transaction.

| From | To | Who | Condition |
|---|---|---|---|
| created | paid | system | payment confirmed |
| created | cancelled | buyer, system | whole checkout cancelled, or timer ended |
| cancelled | paid | system | late payment, checkout expired by the timer, stock still free |
| paid | accepted | farmer | before `accept_by` |
| paid | rejected | farmer, system | refused, or 24 hours passed |
| paid | cancelled | buyer, admin | before the farmer accepts |
| accepted | shipped | farmer | delivery orders |
| accepted | ready_for_pickup | farmer | pickup orders |
| accepted | cancelled | farmer, admin, system | goods have not left, or `fulfil_by` (72 hours) passed |
| ready_for_pickup | cancelled | farmer, admin | not collected |
| shipped, ready_for_pickup | delivered | farmer, buyer, admin | farmer needs the handover code; locked after 5 wrong tries |
| shipped, ready_for_pickup | disputed | buyer | not received |
| delivered | completed | buyer, system | buyer confirms, or 48 hours passed |
| delivered | disputed | buyer | within 48 hours |
| disputed | completed | admin | decided for the farmer, or partial refund |
| disputed | refunded | system | full refund processed |
| cancelled, rejected | refunded | system | only if it was paid, and the refund is processed |

`completed` and `refunded` are final. If a refund fails, the order stays where it is and the refund appears in the admin's list.

## Ledger

Entries are written once, when an order completes: `sale` (+ items), `delivery_fee` (+), `commission` (-) and, after a partial refund, `refund` (-). What a farmer is owed is the sum of their entries. Money in orders that are paid but not completed is shown separately as "on the way". Refunded orders never reach the ledger.

A partial refund must be more than 0 and less than the order total. It is taken from the items first, then from the delivery fee. Commission is the rate times `max(0, items - refund)`, rounded half up. The delivery fee has no commission.

## Search

- `search_text` is a full-text index over the title, description, English name and aliases of the produce. A trigger fills it. Changing an alias refreshes the listings that use it.
- `pg_trgm` indexes on title and aliases handle spelling mistakes.
- `embedding` gives search by meaning. Results from the three are merged by rank.
- Price filters use `unit_price_norm`, so ₹2,000 per quintal and ₹20 per kg match. Dozen prices are compared only with dozen prices.
- Distance uses latitude and longitude with a bounding box first. Blocked farmers and sold-out listings are left out.

## Jobs

| Kind | When | What |
|---|---|---|
| `listing.grade` | publish, or a change of photos, produce or title | run the grading agent |
| `listing.embed` | title or description change | make the search embedding |
| `payment.event` | webhook saved | apply it |
| `payment.reconcile` | 2 and 10 minutes after payment starts, then 30 minutes, 2 hours and 24 hours while it is not final | ask Razorpay for the status |
| `refund.send`, `refund.check` | refund requested, or unknown | send once, then look up |
| `checkout.expire` | at `expires_at` | ask Razorpay once more, then cancel and release stock |
| `order.accept_timeout` | at `accept_by` | reject and refund |
| `order.fulfil_timeout` | at `fulfil_by`; 7 days after shipping | accepted: cancel and refund. Shipped or waiting for pickup: alert the admin |
| `order.complete` | at `complete_after` | complete and write the ledger |
| `risk.check` | listing, order, payment and account events | run the risk rules |
| `cleanup.daily` | once a day | old chats, old jobs, unused files |

A runner takes a job with `FOR UPDATE SKIP LOCKED` and sets `locked_until`. If the process dies, the job is free again when that time passes. Failed jobs wait longer each time, then stay as `failed` for the admin to see.

## Storage buckets

| Bucket | Access | Content |
|---|---|---|
| `listing-images` | public read, API writes | re-encoded photos, at most 1600 px, no location data |
| `dispute-evidence` | private, short signed links | photo proof for the two parties and admin |

## Tables

<!-- tables:begin (generated from docs/diagrams/schema.spec) -->

### 1. People and places

#### `profiles`

One row per person who finished signup. Role lives here and nowhere else.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | uuid | PK |  | our own id, used by every other table |
| `auth_user_id` | uuid | unique | yes | auth.users.id; set to null when the account is closed |
| `role` | user_role |  |  | farmer, buyer or admin; API accepts only farmer or buyer |
| `status` | account_status |  |  | active, blocked, closed |
| `full_name` | text |  |  |  |
| `phone` | text |  | yes | contact number; shown to the other party only after payment |
| `locale` | text |  |  | default en |
| `blocked_reason` | text |  | yes |  |

Also: `created_at`, `updated_at`.

#### `farmer_details`

Farm profile and fulfilment settings, one per farmer.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `farmer_id` | uuid | PK, FK `profiles` |  |  |
| `farm_name` | text |  |  |  |
| `about` | text |  | yes |  |
| `village` | text |  | yes |  |
| `district` | text |  |  |  |
| `state` | text |  |  |  |
| `pincode` | text | FK `pincodes` |  |  |
| `lat` | double |  |  | from pincode or phone location |
| `lng` | double |  |  | rounded to about 1 km in public responses |
| `offers_pickup` | bool |  |  | at least one of pickup or delivery must be true |
| `offers_delivery` | bool |  |  |  |
| `delivery_radius_km` | int |  | yes | required when offers_delivery |
| `delivery_fee_paise` | bigint |  |  | default 0, per order |
| `rating_sum` | int |  |  | kept in the same transaction as the review |
| `rating_count` | int |  |  |  |

Also: `created_at`, `updated_at`.

#### `addresses`

Buyer delivery addresses.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | uuid | PK |  |  |
| `profile_id` | uuid | FK `profiles` |  |  |
| `label` | text |  |  | Home, Shop |
| `contact_name` | text |  |  |  |
| `contact_phone` | text |  |  |  |
| `line1` | text |  |  |  |
| `line2` | text |  | yes |  |
| `city` | text |  |  |  |
| `state` | text |  |  |  |
| `pincode` | text | FK `pincodes` |  |  |
| `lat` | double |  | yes |  |
| `lng` | double |  | yes |  |
| `is_default` | bool |  |  | one default per profile (partial unique index) |
| `deleted_at` | timestamptz |  | yes |  |

Also: `created_at`, `updated_at`.

#### `pincodes`

Reference data: Indian pincodes with coordinates, so no paid geocoding is needed.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `pincode` | text | PK |  |  |
| `place` | text |  |  |  |
| `district` | text |  |  |  |
| `state` | text |  |  |  |
| `lat` | double |  |  |  |
| `lng` | double |  |  |  |

Also: `created_at`.

### 2. Listings and grading

#### `categories`

Fruits, Vegetables and sub-groups.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | int | PK |  |  |
| `slug` | text | unique |  |  |
| `name_key` | text |  |  | translation key |
| `parent_id` | int | FK `categories` | yes |  |
| `sort_order` | int |  |  |  |

Also: `created_at`.

#### `produce_types`

Standard produce names, so "tamatar" and "Tomato" are the same thing.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | int | PK |  |  |
| `category_id` | int | FK `categories` |  |  |
| `slug` | text | unique |  |  |
| `name_en` | text |  |  |  |
| `aliases` | text[] |  |  | Hindi, Kannada and common spellings |
| `allowed_units` | unit[] |  |  |  |

Also: `created_at`.

#### `listings`

What a farmer sells. Draft fields may be empty until publish.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | uuid | PK |  |  |
| `farmer_id` | uuid | FK `profiles` |  |  |
| `produce_type_id` | int | FK `produce_types` | yes | required to publish |
| `title` | text |  | yes | required to publish |
| `description` | text |  | yes |  |
| `unit` | unit |  | yes | kg, quintal, dozen; fixed after the first publish |
| `price_paise` | bigint |  | yes | per one unit; more than 0 |
| `unit_price_norm` | numeric |  | yes | generated: per kg for weight, per dozen for dozen |
| `stock_qty` | numeric(12,3) |  |  | goods the farmer still has |
| `reserved_qty` | numeric(12,3) |  |  | held by unpaid checkouts; 0 <= reserved <= stock |
| `min_order_qty` | numeric(12,3) |  |  | default 1 |
| `status` | listing_status |  |  | draft, active, paused, in_review, blocked, archived |
| `blocked_reason` | text |  | yes | shown to the farmer |
| `grade` | grade |  | yes | A, B or C; null until graded; AI estimate |
| `current_grading_id` | uuid | FK `gradings` | yes |  |
| `grading_input_hash` | text |  | yes | photos + produce + title; a change clears the grade and grades again |
| `harvested_on` | date |  | yes |  |
| `search_text` | tsvector |  | yes | filled by a trigger from title, description and produce names |
| `embedding` | vector(1536) |  | yes | filled by a job |
| `version` | int |  |  | optimistic lock for edits |

Also: `created_at`, `updated_at`.

#### `listing_images`

Up to 5 photos. Re-encoded, location data removed.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | uuid | PK |  |  |
| `listing_id` | uuid | FK `listings` |  |  |
| `storage_path` | text | unique |  |  |
| `thumb_path` | text |  |  |  |
| `position` | int |  |  | 0 is the main photo; unique per listing |
| `width` | int |  |  |  |
| `height` | int |  |  |  |
| `sha256` | text |  |  | exact duplicate check |
| `phash` | bigint |  |  | near duplicate check for the risk agent |

Also: `created_at`.

#### `gradings`

One AI grading for one set of photos, produce and title.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | uuid | PK |  |  |
| `listing_id` | uuid | FK `listings` |  |  |
| `agent_run_id` | uuid | FK `agent_runs` | yes |  |
| `input_hash` | text |  |  | unique with listing_id; the same input reuses the row |
| `status` | grading_status |  |  | queued, done, needs_review, reviewed, failed |
| `detected_produce` | text |  | yes |  |
| `name_matches` | bool |  | yes | false puts the listing in review |
| `photo_quality` | text |  | yes | good, poor, unusable |
| `ai_grade` | grade |  | yes |  |
| `confidence` | numeric(4,3) |  | yes | 0 to 1 |
| `reasons` | jsonb |  |  |  |
| `final_grade` | grade |  | yes | after admin review, else the AI grade |
| `reviewed_by` | uuid | FK `profiles` | yes |  |
| `review_decision` | text |  | yes | confirm, change, reject |
| `review_note` | text |  | yes |  |
| `reviewed_at` | timestamptz |  | yes |  |

Also: `created_at`.

### 3. Cart, checkout and orders

#### `carts`

One cart per buyer.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | uuid | PK |  |  |
| `buyer_id` | uuid | FK `profiles`, unique |  |  |

Also: `created_at`, `updated_at`.

#### `cart_items`

No stock is held by a cart.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | uuid | PK |  |  |
| `cart_id` | uuid | FK `carts` |  |  |
| `listing_id` | uuid | FK `listings` |  | unique with cart_id |
| `quantity` | numeric(12,3) |  |  |  |
| `seen_price_paise` | bigint |  |  | used to warn about price changes |

Also: `created_at`, `updated_at`.

#### `checkouts`

One payment attempt group: one checkout, one or more orders.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | uuid | PK |  |  |
| `buyer_id` | uuid | FK `profiles` |  |  |
| `idempotency_key` | text |  |  | unique with buyer_id |
| `request_hash` | text |  |  | same key with another body is rejected |
| `status` | checkout_status |  |  | open, paid, expired, cancelled |
| `total_paise` | bigint |  |  | sum of its orders; at least 100 (Razorpay minimum) |
| `expires_at` | timestamptz |  |  | stock hold ends here |

Also: `created_at`, `updated_at`.

#### `orders`

One order per farmer in a checkout.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | uuid | PK |  |  |
| `order_no` | text | unique |  | short code people can read out |
| `checkout_id` | uuid | FK `checkouts` |  | unique with farmer_id |
| `buyer_id` | uuid | FK `profiles` |  |  |
| `farmer_id` | uuid | FK `profiles` |  |  |
| `status` | order_status |  |  | see the order states section |
| `stock_state` | stock_state |  |  | held, committed, released, restocked |
| `fulfilment` | fulfilment |  |  | delivery or pickup |
| `address_snapshot` | jsonb |  | yes | copy of the delivery address |
| `pickup_snapshot` | jsonb |  | yes | copy of the farm address |
| `items_paise` | bigint |  |  |  |
| `delivery_fee_paise` | bigint |  |  |  |
| `total_paise` | bigint |  |  | items + delivery fee |
| `commission_bps` | int |  |  | copied at checkout; 0 at launch |
| `handover_code` | text |  | yes | 4 digits; the buyer gives it on receipt |
| `handover_attempts` | int |  |  | after 5 wrong codes only buyer or admin can confirm |
| `accept_by` | timestamptz |  | yes | set when paid |
| `fulfil_by` | timestamptz |  | yes | set when accepted |
| `complete_after` | timestamptz |  | yes | set when delivered; the dispute window |
| `cancel_reason` | text |  | yes |  |

Also: `created_at`, `updated_at`.

#### `order_items`

Copies of what was bought, so later edits never change an order.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | uuid | PK |  |  |
| `order_id` | uuid | FK `orders` |  |  |
| `listing_id` | uuid | FK `listings` |  | unique with order_id |
| `title` | text |  |  |  |
| `unit` | unit |  |  |  |
| `unit_price_paise` | bigint |  |  |  |
| `quantity` | numeric(12,3) |  |  |  |
| `line_total_paise` | bigint |  |  | price x quantity, rounded half up; more than 0 |
| `grade` | grade |  | yes |  |

Also: `created_at`.

#### `order_events`

Status history shown as the tracking timeline. Append only.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | bigint | PK |  |  |
| `order_id` | uuid | FK `orders` |  |  |
| `from_status` | order_status |  | yes |  |
| `to_status` | order_status |  |  |  |
| `actor_id` | uuid | FK `profiles` | yes | null means system |
| `note` | text |  | yes |  |

Also: `created_at`.

### 4. Payments and ledger

#### `payments`

One provider order for one checkout.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | uuid | PK |  |  |
| `checkout_id` | uuid | FK `checkouts` |  |  |
| `provider` | text |  |  | mock, razorpay, later stripe |
| `provider_order_id` | text | unique | yes |  |
| `provider_payment_id` | text | unique | yes |  |
| `status` | payment_status |  |  | created, pending, captured, failed, orphaned |
| `amount_paise` | bigint |  |  |  |
| `method` | text |  | yes |  |
| `failure_reason` | text |  | yes |  |
| `captured_at` | timestamptz |  | yes |  |

Also: `created_at`, `updated_at`.

#### `refunds`

Every refund request, saved before the provider is called.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | uuid | PK |  | also sent to the provider as the idempotency reference |
| `payment_id` | uuid | FK `payments` |  |  |
| `order_id` | uuid | FK `orders` | yes | null when a whole late or duplicate payment is returned |
| `amount_paise` | bigint |  |  |  |
| `reason` | text |  |  |  |
| `status` | refund_status |  |  | requested, processing, processed, failed, unknown |
| `provider_refund_id` | text | unique | yes |  |
| `requested_by` | uuid | FK `profiles` | yes |  |
| `processed_at` | timestamptz |  | yes |  |

Also: `created_at`, `updated_at`.

#### `webhook_events`

Raw provider events. Saved first, processed by a job.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | bigint | PK |  |  |
| `provider` | text |  |  | unique with event_id |
| `event_id` | text |  |  | x-razorpay-event-id |
| `event_type` | text |  |  |  |
| `payload` | jsonb |  |  |  |
| `status` | webhook_status |  |  | received, processed, ignored, failed |
| `error` | text |  | yes |  |
| `processed_at` | timestamptz |  | yes |  |

Also: `created_at`.

#### `ledger_entries`

What each farmer is owed. Append only. No real payouts.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | bigint | PK |  |  |
| `farmer_id` | uuid | FK `profiles` |  |  |
| `order_id` | uuid | FK `orders` | yes | unique with entry_type, except adjustments |
| `entry_type` | ledger_type |  |  | sale, delivery_fee, commission, refund, adjustment |
| `amount_paise` | bigint |  |  | plus = owed to the farmer, minus = deducted |
| `note` | text |  | yes |  |
| `created_by` | uuid | FK `profiles` | yes |  |

Also: `created_at`.

### 5. Trust and admin

#### `reviews`

Buyer rates the farmer once per completed order.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | uuid | PK |  |  |
| `order_id` | uuid | FK `orders`, unique |  |  |
| `buyer_id` | uuid | FK `profiles` |  |  |
| `farmer_id` | uuid | FK `profiles` |  |  |
| `rating` | int |  |  | 1 to 5 |
| `comment` | text |  | yes |  |
| `hidden_at` | timestamptz |  | yes | hidden by admin |

Also: `created_at`, `updated_at`.

#### `disputes`

One dispute per order.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | uuid | PK |  |  |
| `order_id` | uuid | FK `orders`, unique |  |  |
| `opened_by` | uuid | FK `profiles` |  |  |
| `reason` | dispute_reason |  |  | not_received, bad_quality, wrong_item, short_quantity, other |
| `status` | dispute_status |  |  | open, resolved_farmer, resolved_partial, resolved_refund |
| `refund_paise` | bigint |  | yes | partial: more than 0 and less than the order total |
| `resolved_by` | uuid | FK `profiles` | yes |  |
| `resolution_note` | text |  | yes |  |
| `resolved_at` | timestamptz |  | yes |  |

Also: `created_at`, `updated_at`.

#### `dispute_messages`

Messages and photo proof from both sides.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | uuid | PK |  |  |
| `dispute_id` | uuid | FK `disputes` |  |  |
| `author_id` | uuid | FK `profiles` |  |  |
| `body` | text |  |  |  |
| `image_paths` | text[] |  |  | private bucket, signed links only |

Also: `created_at`.

#### `fraud_flags`

Raised by the risk agent. Never blocks by itself.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | uuid | PK |  |  |
| `rule` | text |  |  |  |
| `severity` | severity |  |  | low, medium, high |
| `subject_type` | text |  |  | profile, listing, order, payment |
| `subject_id` | uuid |  |  |  |
| `reason` | text |  |  |  |
| `evidence` | jsonb |  |  |  |
| `dedupe_key` | text | unique |  | the same problem is flagged once |
| `status` | flag_status |  |  | open, dismissed, actioned |
| `reviewed_by` | uuid | FK `profiles` | yes |  |
| `review_note` | text |  | yes |  |

Also: `created_at`, `updated_at`.

#### `audit_logs`

Admin and sensitive actions. Append only. Field names, not personal values.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | bigint | PK |  |  |
| `actor_id` | uuid |  | yes | plain id without a foreign key |
| `action` | text |  |  |  |
| `entity_type` | text |  |  |  |
| `entity_id` | text |  |  |  |
| `details` | jsonb |  |  |  |
| `request_id` | text |  | yes |  |

Also: `created_at`.

### 6. Agents, jobs and messages

#### `assistant_sessions`

One conversation. Deleted after 30 days.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | uuid | PK |  |  |
| `profile_id` | uuid | FK `profiles` |  |  |
| `locale` | text |  |  |  |
| `last_message_at` | timestamptz |  |  |  |

Also: `created_at`, `updated_at`.

#### `assistant_messages`

Text only. Audio is never stored.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | bigint | PK |  |  |
| `session_id` | uuid | FK `assistant_sessions` |  |  |
| `role` | text |  |  | user, assistant, tool |
| `content` | text |  |  |  |
| `via_voice` | bool |  |  |  |

Also: `created_at`.

#### `assistant_actions`

A change the assistant proposes. Runs only after the user presses Confirm.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | uuid | PK |  |  |
| `session_id` | uuid | FK `assistant_sessions` |  |  |
| `profile_id` | uuid | FK `profiles` |  |  |
| `tool` | text |  |  |  |
| `arguments` | jsonb |  |  | validated by the same schema as the normal API |
| `summary` | text |  |  | the sentence the user confirms |
| `status` | action_status |  |  | proposed, confirmed, done, failed, cancelled, expired |
| `expires_at` | timestamptz |  |  | 10 minutes |
| `result` | jsonb |  | yes |  |

Also: `created_at`, `updated_at`.

#### `agent_runs`

Log of every agent run.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | uuid | PK |  |  |
| `agent` | text |  |  | supervisor, grading, assistant, risk |
| `trigger` | text |  |  | user, event, schedule |
| `profile_id` | uuid | FK `profiles` | yes |  |
| `job_id` | bigint | FK `jobs` | yes |  |
| `subject_type` | text |  | yes |  |
| `subject_id` | uuid |  | yes |  |
| `input_summary` | text |  |  | no personal data |
| `output` | jsonb |  | yes |  |
| `model` | text |  | yes |  |
| `prompt_version` | text |  | yes |  |
| `tokens_in` | int |  |  |  |
| `tokens_out` | int |  |  |  |
| `cost_micro_usd` | bigint |  |  | estimate |
| `duration_ms` | int |  | yes |  |
| `audio_seconds` | int |  | yes | speech input; used for the daily voice limit |
| `status` | run_status |  |  | running, ok, fallback, failed |
| `error` | text |  | yes |  |

Also: `created_at`.

#### `jobs`

Background work. Written in the same transaction as the change that needs it.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | bigint | PK |  |  |
| `kind` | text |  |  |  |
| `payload` | jsonb |  |  |  |
| `status` | job_status |  |  | queued, running, done, failed |
| `priority` | int |  |  |  |
| `run_after` | timestamptz |  |  |  |
| `attempts` | int |  |  |  |
| `max_attempts` | int |  |  |  |
| `locked_until` | timestamptz |  | yes | a crashed job is picked up again after this |
| `locked_by` | text |  | yes |  |
| `dedupe_key` | text |  | yes | unique among queued and running jobs |
| `last_error` | text |  | yes |  |

Also: `created_at`, `updated_at`.

#### `notifications`

In-app messages.

| Column | Type | Key | Empty? | Notes |
|---|---|---|---|---|
| `id` | uuid | PK |  |  |
| `profile_id` | uuid | FK `profiles` |  |  |
| `kind` | text |  |  | translation key |
| `params` | jsonb |  |  |  |
| `link` | text |  | yes |  |
| `read_at` | timestamptz |  | yes |  |

Also: `created_at`.

<!-- tables:end -->
