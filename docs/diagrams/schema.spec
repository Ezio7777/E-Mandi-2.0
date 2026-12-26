# Source for docs/SCHEMA.md (tables section) and 02-er-diagram.drawio. Run: python3 docs/diagrams/generate.py
# table: @name | page | purpose          column: name | type | flags | note
# flags: PK, UK, ? (nullable), >table (foreign key). All tables also have created_at; tables marked + also have updated_at.
@profiles+ | identity | One row per person who finished signup. Role lives here and nowhere else.
id | uuid | PK | our own id, used by every other table
auth_user_id | uuid | UK ? | auth.users.id; set to null when the account is closed
role | user_role | | farmer, buyer or admin; API accepts only farmer or buyer
status | account_status | | active, blocked, closed
full_name | text | |
phone | text | ? | contact number; shown to the other party only after payment
locale | text | | default en
blocked_reason | text | ? |
@farmer_details+ | identity | Farm profile and fulfilment settings, one per farmer.
farmer_id | uuid | PK >profiles |
farm_name | text | |
about | text | ? |
village | text | ? |
district | text | |
state | text | |
pincode | text | >pincodes |
lat | double | | from pincode or phone location
lng | double | | rounded to about 1 km in public responses
offers_pickup | bool | | at least one of pickup or delivery must be true
offers_delivery | bool | |
delivery_radius_km | int | ? | required when offers_delivery
delivery_fee_paise | bigint | | default 0, per order
rating_sum | int | | kept in the same transaction as the review
rating_count | int | |
@addresses+ | identity | Buyer delivery addresses.
id | uuid | PK |
profile_id | uuid | >profiles |
label | text | | Home, Shop
contact_name | text | |
contact_phone | text | |
line1 | text | |
line2 | text | ? |
city | text | |
state | text | |
pincode | text | >pincodes |
lat | double | ? |
lng | double | ? |
is_default | bool | | one default per profile (partial unique index)
deleted_at | timestamptz | ? |
@pincodes | identity | Reference data: Indian pincodes with coordinates, so no paid geocoding is needed.
pincode | text | PK |
place | text | |
district | text | |
state | text | |
lat | double | |
lng | double | |
@categories | catalog | Fruits, Vegetables and sub-groups.
id | int | PK |
slug | text | UK |
name_key | text | | translation key
parent_id | int | ? >categories |
sort_order | int | |
@produce_types | catalog | Standard produce names, so "tamatar" and "Tomato" are the same thing.
id | int | PK |
category_id | int | >categories |
slug | text | UK |
name_en | text | |
aliases | text[] | | Hindi, Kannada and common spellings
allowed_units | unit[] | |
@listings+ | catalog | What a farmer sells. Draft fields may be empty until publish.
id | uuid | PK |
farmer_id | uuid | >profiles |
produce_type_id | int | ? >produce_types | required to publish
title | text | ? | required to publish
description | text | ? |
unit | unit | ? | kg, quintal, dozen; fixed after the first publish
price_paise | bigint | ? | per one unit; more than 0
unit_price_norm | numeric | ? | generated: per kg for weight, per dozen for dozen
stock_qty | numeric(12,3) | | goods the farmer still has
reserved_qty | numeric(12,3) | | held by unpaid checkouts; 0 <= reserved <= stock
min_order_qty | numeric(12,3) | | default 1
status | listing_status | | draft, active, paused, in_review, blocked, archived
blocked_reason | text | ? | shown to the farmer
grade | grade | ? | A, B or C; null until graded; AI estimate
current_grading_id | uuid | ? >gradings |
grading_input_hash | text | ? | photos + produce + title; a change clears the grade and grades again
harvested_on | date | ? |
search_text | tsvector | ? | filled by a trigger from title, description and produce names
embedding | vector(1536) | ? | filled by a job
version | int | | optimistic lock for edits
@listing_images | catalog | Up to 5 photos. Re-encoded, location data removed.
id | uuid | PK |
listing_id | uuid | >listings |
storage_path | text | UK |
thumb_path | text | |
position | int | | 0 is the main photo; unique per listing
width | int | |
height | int | |
sha256 | text | | exact duplicate check
phash | bigint | | near duplicate check for the risk agent
@gradings | catalog | One AI grading for one set of photos, produce and title.
id | uuid | PK |
listing_id | uuid | >listings |
agent_run_id | uuid | ? >agent_runs |
input_hash | text | | unique with listing_id; the same input reuses the row
status | grading_status | | queued, done, needs_review, reviewed, failed
detected_produce | text | ? |
name_matches | bool | ? | false puts the listing in review
photo_quality | text | ? | good, poor, unusable
ai_grade | grade | ? |
confidence | numeric(4,3) | ? | 0 to 1
reasons | jsonb | |
final_grade | grade | ? | after admin review, else the AI grade
reviewed_by | uuid | ? >profiles |
review_decision | text | ? | confirm, change, reject
review_note | text | ? |
reviewed_at | timestamptz | ? |
@carts+ | commerce | One cart per buyer.
id | uuid | PK |
buyer_id | uuid | UK >profiles |
@cart_items+ | commerce | No stock is held by a cart.
id | uuid | PK |
cart_id | uuid | >carts |
listing_id | uuid | >listings | unique with cart_id
quantity | numeric(12,3) | |
seen_price_paise | bigint | | used to warn about price changes
@checkouts+ | commerce | One payment attempt group: one checkout, one or more orders.
id | uuid | PK |
buyer_id | uuid | >profiles |
idempotency_key | text | | unique with buyer_id
request_hash | text | | same key with another body is rejected
status | checkout_status | | open, paid, expired, cancelled
total_paise | bigint | | sum of its orders; at least 100 (Razorpay minimum)
expires_at | timestamptz | | stock hold ends here
@orders+ | commerce | One order per farmer in a checkout.
id | uuid | PK |
order_no | text | UK | short code people can read out
checkout_id | uuid | >checkouts | unique with farmer_id
buyer_id | uuid | >profiles |
farmer_id | uuid | >profiles |
status | order_status | | see the order states section
stock_state | stock_state | | held, committed, released, restocked
fulfilment | fulfilment | | delivery or pickup
address_snapshot | jsonb | ? | copy of the delivery address
pickup_snapshot | jsonb | ? | copy of the farm address
items_paise | bigint | |
delivery_fee_paise | bigint | |
total_paise | bigint | | items + delivery fee
commission_bps | int | | copied at checkout; 0 at launch
handover_code | text | ? | 4 digits; the buyer gives it on receipt
handover_attempts | int | | after 5 wrong codes only buyer or admin can confirm
accept_by | timestamptz | ? | set when paid
fulfil_by | timestamptz | ? | set when accepted
complete_after | timestamptz | ? | set when delivered; the dispute window
cancel_reason | text | ? |
@order_items | commerce | Copies of what was bought, so later edits never change an order.
id | uuid | PK |
order_id | uuid | >orders |
listing_id | uuid | >listings | unique with order_id
title | text | |
unit | unit | |
unit_price_paise | bigint | |
quantity | numeric(12,3) | |
line_total_paise | bigint | | price x quantity, rounded half up; more than 0
grade | grade | ? |
@order_events | commerce | Status history shown as the tracking timeline. Append only.
id | bigint | PK |
order_id | uuid | >orders |
from_status | order_status | ? |
to_status | order_status | |
actor_id | uuid | ? >profiles | null means system
note | text | ? |
@payments+ | money | One provider order for one checkout.
id | uuid | PK |
checkout_id | uuid | >checkouts |
provider | text | | mock, razorpay, later stripe
provider_order_id | text | UK ? |
provider_payment_id | text | UK ? |
status | payment_status | | created, pending, captured, failed, orphaned
amount_paise | bigint | |
method | text | ? |
failure_reason | text | ? |
captured_at | timestamptz | ? |
@refunds+ | money | Every refund request, saved before the provider is called.
id | uuid | PK | also sent to the provider as the idempotency reference
payment_id | uuid | >payments |
order_id | uuid | ? >orders | null when a whole late or duplicate payment is returned
amount_paise | bigint | |
reason | text | |
status | refund_status | | requested, processing, processed, failed, unknown
provider_refund_id | text | UK ? |
requested_by | uuid | ? >profiles |
processed_at | timestamptz | ? |
@webhook_events | money | Raw provider events. Saved first, processed by a job.
id | bigint | PK |
provider | text | | unique with event_id
event_id | text | | x-razorpay-event-id
event_type | text | |
payload | jsonb | |
status | webhook_status | | received, processed, ignored, failed
error | text | ? |
processed_at | timestamptz | ? |
@ledger_entries | money | What each farmer is owed. Append only. No real payouts.
id | bigint | PK |
farmer_id | uuid | >profiles |
order_id | uuid | ? >orders | unique with entry_type, except adjustments
entry_type | ledger_type | | sale, delivery_fee, commission, refund, adjustment
amount_paise | bigint | | plus = owed to the farmer, minus = deducted
note | text | ? |
created_by | uuid | ? >profiles |
@reviews+ | trust | Buyer rates the farmer once per completed order.
id | uuid | PK |
order_id | uuid | UK >orders |
buyer_id | uuid | >profiles |
farmer_id | uuid | >profiles |
rating | int | | 1 to 5
comment | text | ? |
hidden_at | timestamptz | ? | hidden by admin
@disputes+ | trust | One dispute per order.
id | uuid | PK |
order_id | uuid | UK >orders |
opened_by | uuid | >profiles |
reason | dispute_reason | | not_received, bad_quality, wrong_item, short_quantity, other
status | dispute_status | | open, resolved_farmer, resolved_partial, resolved_refund
refund_paise | bigint | ? | partial: more than 0 and less than the order total
resolved_by | uuid | ? >profiles |
resolution_note | text | ? |
resolved_at | timestamptz | ? |
@dispute_messages | trust | Messages and photo proof from both sides.
id | uuid | PK |
dispute_id | uuid | >disputes |
author_id | uuid | >profiles |
body | text | |
image_paths | text[] | | private bucket, signed links only
@fraud_flags+ | trust | Raised by the risk agent. Never blocks by itself.
id | uuid | PK |
rule | text | |
severity | severity | | low, medium, high
subject_type | text | | profile, listing, order, payment
subject_id | uuid | |
reason | text | |
evidence | jsonb | |
dedupe_key | text | UK | the same problem is flagged once
status | flag_status | | open, dismissed, actioned
reviewed_by | uuid | ? >profiles |
review_note | text | ? |
@audit_logs | trust | Admin and sensitive actions. Append only. Field names, not personal values.
id | bigint | PK |
actor_id | uuid | ? | plain id without a foreign key
action | text | |
entity_type | text | |
entity_id | text | |
details | jsonb | |
request_id | text | ? |
@assistant_sessions+ | agents | One conversation. Deleted after 30 days.
id | uuid | PK |
profile_id | uuid | >profiles |
locale | text | |
last_message_at | timestamptz | |
@assistant_messages | agents | Text only. Audio is never stored.
id | bigint | PK |
session_id | uuid | >assistant_sessions |
role | text | | user, assistant, tool
content | text | |
via_voice | bool | |
@assistant_actions+ | agents | A change the assistant proposes. Runs only after the user presses Confirm.
id | uuid | PK |
session_id | uuid | >assistant_sessions |
profile_id | uuid | >profiles |
tool | text | |
arguments | jsonb | | validated by the same schema as the normal API
summary | text | | the sentence the user confirms
status | action_status | | proposed, confirmed, done, failed, cancelled, expired
expires_at | timestamptz | | 10 minutes
result | jsonb | ? |
@agent_runs | agents | Log of every agent run.
id | uuid | PK |
agent | text | | supervisor, grading, assistant, risk
trigger | text | | user, event, schedule
profile_id | uuid | ? >profiles |
job_id | bigint | ? >jobs |
subject_type | text | ? |
subject_id | uuid | ? |
input_summary | text | | no personal data
output | jsonb | ? |
model | text | ? |
prompt_version | text | ? |
tokens_in | int | |
tokens_out | int | |
cost_micro_usd | bigint | | estimate
duration_ms | int | ? |
audio_seconds | int | ? | speech input; used for the daily voice limit
status | run_status | | running, ok, fallback, failed
error | text | ? |
@jobs+ | agents | Background work. Written in the same transaction as the change that needs it.
id | bigint | PK |
kind | text | |
payload | jsonb | |
status | job_status | | queued, running, done, failed
priority | int | |
run_after | timestamptz | |
attempts | int | |
max_attempts | int | |
locked_until | timestamptz | ? | a crashed job is picked up again after this
locked_by | text | ? |
dedupe_key | text | ? | unique among queued and running jobs
last_error | text | ? |
@notifications | agents | In-app messages.
id | uuid | PK |
profile_id | uuid | >profiles |
kind | text | | translation key
params | jsonb | |
link | text | ? |
read_at | timestamptz | ? |
