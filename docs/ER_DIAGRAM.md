# E-Mandi 2.0 — Database Schema & ER Diagram (design)

Status: **design for review.** Companion: [WORKFLOW.md](WORKFLOW.md).
Target: **Supabase Postgres** (pgvector enabled). 25 existing tables are kept. Changes are marked **NEW** or **CHANGE** and are listed in section 3.

Conventions: UUID primary keys, `created_at/updated_at` on every table, **money in integer paise**, native Postgres enums, timestamps in UTC (`timestamptz`).

## 1. ER diagram — identity, listings, AI

```mermaid
erDiagram
  USERS ||--o| USER_PROFILES : has
  USERS ||--o| ONBOARDING_STATE : has
  USERS ||--o{ SESSIONS : "local auth only"
  USERS ||--o{ LISTINGS : "farmer sells"
  USERS ||--o{ NOTIFICATIONS : receives
  LISTINGS ||--o{ LISTING_IMAGES : has
  LISTINGS ||--o{ LISTING_DOCUMENTS : has
  LISTINGS ||--o{ CROP_GRADING_RESULTS : "graded by agent"
  CROP_GRADING_RESULTS ||--o{ GRADING_REVIEWS : "admin review"
  CROP_GRADING_RESULTS ||--o| PRICING_RESULTS : "priced from"
  LISTINGS ||--o{ PRICING_RESULTS : has
  USERS ||--o{ GRADING_REVIEWS : "admin decides"

  USERS {
    uuid id PK
    uuid auth_user_id UK "NEW: Supabase auth.users.id"
    string email UK
    string phone UK
    string password_hash "local mode only"
    string google_sub
    enum auth_provider "LOCAL, GOOGLE, PHONE, SUPABASE"
    string full_name
    enum role "FARMER, BUYER, ADMIN"
    bool email_verified
    bool phone_verified
    bool is_active
    bool is_demo
    timestamptz banned_at
    string ban_reason
    timestamptz last_login_at
  }
  USER_PROFILES {
    uuid id PK
    uuid user_id FK,UK
    string display_name
    string business_name
    string city
    string state
    string pincode
    float latitude
    float longitude
    string preferred_language "en, hi, kn"
    string avatar_key "CHANGE: storage key, not s3-specific"
  }
  ONBOARDING_STATE {
    uuid user_id PK,FK "NEW"
    jsonb completed_steps
    timestamptz checklist_dismissed_at
    timestamptz tour_completed_at
  }
  SESSIONS {
    uuid id PK
    uuid user_id FK
    uuid family_id
    string refresh_token_hash
    timestamptz expires_at
    timestamptz family_expires_at "NEW: absolute cap"
    timestamptz revoked_at
  }
  LISTINGS {
    uuid id PK
    uuid farmer_id FK
    string crop_name
    enum crop_category
    decimal quantity_kg
    decimal reserved_kg
    int base_price_paise
    int suggested_price_paise
    enum ai_grade "A, B, C, D"
    float grade_confidence
    enum status "DRAFT, ANALYZING, ACTIVE, RESERVED, SOLD, ARCHIVED, REVIEW_REQUIRED"
    string location
    string city_canonical "NEW: normalised city"
    float latitude
    float longitude
    date harvest_date
  }
  LISTING_IMAGES {
    uuid id PK
    uuid listing_id FK
    string storage_key "CHANGE: was s3_key"
    string sha256
    int width
    int height
    bool is_primary
  }
  LISTING_DOCUMENTS {
    uuid id PK
    uuid listing_id FK
    uuid uploaded_by FK
    string storage_key "CHANGE: was s3_key"
    enum doc_type
    enum status "PENDING_REVIEW, VERIFIED, REJECTED"
    uuid reviewed_by FK
  }
  CROP_GRADING_RESULTS {
    uuid id PK
    uuid listing_id FK
    uuid image_id FK
    enum grade
    float confidence
    float defect_percentage
    string reason
    jsonb issues
    enum provider "gemini, openai, cache, manual"
    bool fallback_used
    bool requires_review
  }
  GRADING_REVIEWS {
    uuid id PK
    uuid grading_result_id FK "CHANGE: nullable"
    uuid listing_id FK
    uuid admin_id FK
    jsonb original_result
    enum decision "APPROVED, OVERRIDDEN, REJECTED"
    enum final_grade
    string reason
  }
  PRICING_RESULTS {
    uuid id PK
    uuid listing_id FK
    uuid grading_result_id FK,UK "CHANGE: unique"
    uuid execution_id FK
    int suggested_paise
    int range_min_paise
    int range_max_paise
    int reference_paise
    string trend
    string scope
    string explanation
    jsonb factors
  }
  NOTIFICATIONS {
    uuid id PK
    uuid user_id FK
    enum type
    string title
    string body
    jsonb data
    bool is_read
  }
```

## 2. ER diagram — marketplace, money, governance

```mermaid
erDiagram
  USERS ||--o{ BUYER_REQUIREMENTS : posts
  BUYER_REQUIREMENTS ||--o{ MATCHES : "agent produces"
  LISTINGS ||--o{ MATCHES : "appears in"
  USERS ||--o{ ORDERS : "buyer places"
  USERS ||--o{ ORDERS : "farmer fulfils"
  MATCHES ||--o| ORDERS : "may lead to"
  ORDERS ||--|{ ORDER_ITEMS : contains
  LISTINGS ||--o{ ORDER_ITEMS : "sold as"
  ORDERS ||--o{ PAYMENTS : "paid by"
  PAYMENTS ||--o{ PAYMENT_EVENTS : "webhooks"
  PAYMENTS ||--o{ REFUNDS : has
  ORDERS ||--o{ DISPUTES : has
  DISPUTES ||--o{ REFUNDS : "may require"
  USERS ||--o{ AGENT_EXECUTIONS : "triggers (indirect)"
  AGENT_EXECUTIONS ||--o{ MATCHES : produces
  AGENT_EXECUTIONS ||--o{ PRICING_RESULTS : produces
  ANOMALY_EVENTS ||--o{ PENDING_ACTIONS : "may propose"
  USERS ||--o{ PENDING_ACTIONS : "admin decides"
  USERS ||--o{ AUDIT_LOGS : "actor"
  USERS ||--o{ IDEMPOTENCY_KEYS : owns

  BUYER_REQUIREMENTS {
    uuid id PK
    uuid buyer_id FK
    string crop_name
    decimal quantity_kg
    enum min_grade
    string location
    string city_canonical "NEW"
    int max_price_paise
    date needed_by
    enum status "OPEN, MATCHED, FULFILLED, CANCELLED"
  }
  MATCHES {
    uuid id PK
    uuid requirement_id FK
    uuid listing_id FK
    uuid execution_id FK
    float score
    float grade_score
    float quantity_score
    float location_score
    float price_score
    float availability_score
    float distance_km
    int rank
    jsonb reasons
    string explanation
    enum status "SUGGESTED, ACCEPTED, DISMISSED"
  }
  ORDERS {
    uuid id PK
    uuid buyer_id FK
    uuid farmer_id FK
    uuid requirement_id FK
    uuid match_id FK
    enum status
    int total_amount_paise
    string currency
    timestamptz reservation_expires_at
    string delivery_address
    string idempotency_key
    timestamptz stock_committed_at
    timestamptz restocked_at
  }
  ORDER_ITEMS {
    uuid id PK
    uuid order_id FK
    uuid listing_id FK
    decimal quantity_kg
    int unit_price_paise
    int line_total_paise
    enum grade_at_purchase
  }
  PAYMENTS {
    uuid id PK
    uuid order_id FK
    uuid payer_id FK
    string provider "razorpay, mock"
    string provider_order_id
    string provider_payment_id
    int amount_paise
    enum status "CREATED, PENDING, SUCCESS, FAILED, REFUND_REQUESTED, REFUNDED"
    string idempotency_key UK
    string failure_reason
  }
  PAYMENT_EVENTS {
    uuid id PK
    uuid payment_id FK
    string provider_event_id UK
    string event_type
    jsonb payload
    timestamptz processed_at "null = retry"
    int attempts "NEW"
  }
  REFUNDS {
    uuid id PK
    uuid payment_id FK
    uuid dispute_id FK
    int amount_paise
    enum status "REQUESTED, PROCESSING, COMPLETED, FAILED"
    string provider_refund_id
    uuid requested_by FK
  }
  DISPUTES {
    uuid id PK
    uuid order_id FK
    uuid raised_by FK
    string category
    string description
    enum status "OPEN, UNDER_REVIEW, EVIDENCE_REQUESTED, RESOLVED, REFUND_REQUIRED, CLOSED"
    jsonb evidence
    string resolution
    uuid resolved_by FK
  }
  AGENT_EXECUTIONS {
    uuid id PK
    enum agent_name "CROP_GRADING, SMART_PRICING, BUYER_MATCHING, VOICE_ASSISTANT, FRAUD_RISK"
    string trigger_type
    enum status "QUEUED, RUNNING, COMPLETED, FAILED, REVIEW_REQUIRED"
    string idempotency_key UK
    string related_entity_type
    string related_entity_id
    int attempt
    string provider
    bool fallback_used
    jsonb tool_calls
    int duration_ms
  }
  ANOMALY_EVENTS {
    uuid id PK
    string rule_id
    enum severity "LOW, MEDIUM, HIGH"
    enum status "FLAGGED_FOR_REVIEW, DISMISSED, ACTION_REQUESTED, RESOLVED"
    string entity_type
    string entity_id
    string reason
    string dedupe_key UK
    uuid reviewed_by FK
  }
  PENDING_ACTIONS {
    uuid id PK
    enum action_type "BAN_USER, APPROVE_LOW_CONFIDENCE_GRADE, RESOLVE_SERIOUS_DISPUTE"
    jsonb payload
    string entity_id
    string requested_via "agent, admin"
    enum status "PENDING, APPROVED, REJECTED, EXECUTED, FAILED"
    uuid decided_by FK
    timestamptz executed_at
  }
  AUDIT_LOGS {
    uuid id PK
    uuid actor_id FK
    string actor_role
    string action
    string entity_type
    string entity_id
    jsonb previous_state
    jsonb new_state
    string ip_address
    string request_id
  }
  IDEMPOTENCY_KEYS {
    uuid id PK
    uuid user_id FK
    string scope
    string key
    string request_hash "normalised payload"
    int response_status
    jsonb response_body
    timestamptz expires_at
  }
```

## 3. Standalone tables

| Table | Purpose | Key columns |
|---|---|---|
| `market_reports` | Mandi price data for the Pricing agent and market search | `crop`, `location`, `market`, `min/max/average_price_paise`, `report_date`, `source`, `is_sample`, **`embedding vector(768)`**, unique `(crop, market, report_date, source)` |
| `otp_challenges` | Phone OTP, **local mode only** | `phone`, `code_hash`, `attempts`, `expires_at`, `consumed_at` |

Voice sessions live in **Redis** (30-minute TTL), not in Postgres.

## 4. Change list against the current schema

| Type | Table | Change | Reason |
|---|---|---|---|
| NEW | `users.auth_user_id` | `uuid unique null` | Link to Supabase Auth identity |
| CHANGE | `auth_provider` enum | add `SUPABASE` | New provider value |
| NEW | `onboarding_state` | table (see section 1) | Checklist and tour progress |
| CHANGE | `listing_images.s3_key`, `listing_documents.s3_key`, `user_profiles.avatar_s3_key` | rename to `storage_key`, `avatar_key` | Storage driver is Supabase or S3 |
| CHANGE | `grading_reviews.grading_result_id` | nullable | Admin can reject a listing with no AI result |
| CHANGE | `pricing_results.grading_result_id` | `UNIQUE` | Stops duplicate pricing from retried jobs |
| NEW | `payment_events.attempts` | `int default 0` | Retry unmatched refund events instead of dropping them |
| NEW | `sessions.family_expires_at` | `timestamptz` | Absolute refresh lifetime (local mode) |
| NEW | `listings.city_canonical`, `buyer_requirements.city_canonical` | `text, indexed` | Consistent "Bengaluru = Bangalore" matching |
| CHANGE | `agent_executions.idempotency_key` | confirm `UNIQUE` | Used as the arq `_job_id` |
| NEW | RLS migration | `ENABLE ROW LEVEL SECURITY` on all tables, no policies | Anon key can read nothing |
| FIX | migration 0006 downgrade | drop `documenttype`, `documentstatus` enums | Downgrade then upgrade must work |

All changes are additive or renames, and ship as Alembic migrations `0007+` (applied migrations are never edited).

## 5. Indexes that matter

- `users(auth_user_id)` unique, `users(email)`, `users(phone)`.
- `listings(status, crop_name, city_canonical)` for marketplace search; `listings(farmer_id, status)`.
- `matches(requirement_id, rank)`, unique `(requirement_id, listing_id)`.
- `orders(buyer_id, status)`, `orders(farmer_id, status)`, partial index on `reservation_expires_at` where status in (RESERVED, PAYMENT_PENDING) for the expiry sweeper.
- `payments(order_id)`, `payments(idempotency_key)` unique; `payment_events(provider_event_id)` unique; partial index on `processed_at IS NULL`.
- `market_reports` HNSW or ivfflat index on `embedding`; btree on `(crop, report_date desc)`.
- `audit_logs(entity_type, entity_id, timestamp desc)`; `anomaly_events(status, severity)`.
- `agent_executions(status, created_at)` for the stuck-job sweeper.

## 6. Data integrity rules

- `reserved_kg <= quantity_kg` and `quantity_kg >= 0` (check constraints).
- `order_items.line_total_paise = round(quantity_kg * unit_price_paise)`, computed server-side only.
- Payment captured amount and currency must equal the order total, or the event is flagged.
- Refund total for a payment never exceeds the captured amount (checked under a row lock, lock order: order → payment → dispute).
- `audit_logs` is append-only (trigger blocks update and delete).
- No hard deletes of orders, payments, disputes or audit rows. Users are deactivated, not removed.

## 7. Supabase-specific notes

- Use the **pooler** connection string. For the transaction pooler (port 6543), asyncpg must set `statement_cache_size=0`. Migrations run over the **direct** or session connection.
- Enable the `vector` extension in the first migration (`CREATE EXTENSION IF NOT EXISTS vector`).
- `auth.users` is managed by Supabase. We only store its id in `users.auth_user_id` and never write to the `auth` schema.
- Free tier: 500 MB database, 1 GB storage. Seed data is capped (about 2,000 market rows) and images are resized before storage.
