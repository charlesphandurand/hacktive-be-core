# DATABASE SCHEMA & PERSISTENCE SPECIFICATION

> **Initiative:** wondr SubSync (Smart Recurring & Subscription Hub)  
> **Database Engine:** Oracle Database Free `23.26.4.0-lite` (`container-registry.oracle.com/database/free:23.26.4.0-lite`, compatible with 19c/21c/23ai syntax)  
> **Driver & ORM:** `oracledb` 6.x (Thin Mode) + TypeORM 0.3.x (`synchronize: false`)

---

## 1. Database Overview & Design Principles

The **wondr SubSync** database serves as the single source of truth for separated mobile customer and internal web admin authentication, asymmetric device biometric public keys, JWT refresh token sessions, partner biller catalogs, customer auto-debit mandates, customizable reminder preferences, and immutable recurring transaction audit logs.

### Core Design Principles
1. **Normalized 12-Table Schema (3NF):**
   - Authoritative table count is **12 tables**: `USERS`, `ADMIN_USERS`, `USER_BIOMETRICS`, `REFRESH_TOKENS`, `ACCOUNTS`, `BILLERS`, `SUBSCRIPTION_MANDATES`, `MANUAL_REMINDERS`, `NOTIFICATION_PREFERENCES`, `NOTIFICATIONS`, `USER_DEVICE_TOKENS`, and `TRANSACTION_LOGS`. *(Note: Added general `NOTIFICATIONS`, `USER_DEVICE_TOKENS` for Expo Push, and `MANUAL_REMINDERS` [BE-13] for manual pay reminders when billers fail or enter maintenance.)*
2. **Domain Isolation & Exclusive Arc:** Mobile banking customers (`USERS`) and internal BNI web portal staff (`ADMIN_USERS`) are stored in separate tables. Both `REFRESH_TOKENS` (`chk_rt_owner`) and `NOTIFICATIONS` (`chk_ntf_owner`) enforce an Exclusive Arc so every session or notification belongs to **either** a customer **or** an admin, never both and never neither.
3. **Oracle 23ai Native Standards:** Uses `NUMBER(x,y)`, `VARCHAR2(n)`, `CLOB`, `TIMESTAMP`, `DATE`, `CHAR(1)` boolean flags (`'Y'` / `'N'`), and `GENERATED ALWAYS AS IDENTITY` surrogate primary keys.
4. **Strict Money Representation:** Monetary columns use `NUMBER(15, 2)` or `NUMBER(8, 2)`. In TypeORM, these map to `decimal.js` `Decimal` instances via `decimalTransformer` (never native JS `number`).
5. **MVP Feasibility:** Auto-debits draw directly from `ACCOUNTS.balance`. Smart *Bill Pocket* sub-accounts are deferred to Phase 2.
6. **1:1 Notification Preferences (MVP Scope):** `NOTIFICATION_PREFERENCES` has a `UNIQUE` constraint on `user_id` (one subscription reminder preference profile per customer). Per-mandate overrides are deferred to Phase 2.
7. **General-Purpose Notifications & Expo Push Delivery:** `NOTIFICATIONS` stores persistent in-app & outbound notification records for any domain (`SUBSCRIPTION`, `TRANSACTION`, `SECURITY`, `OPERATIONS`, `SYSTEM`, `PROMO`) across both customers and admins, with polymorphic entity references (`reference_type` / `reference_id`) and optional `dedup_key` idempotency. `USER_DEVICE_TOKENS` stores customer Expo Push Tokens (`ANDROID` / `IOS`) used by `lib/push-notifier.ts` to deliver real lock-screen push notifications via the Expo Push Service (which routes to FCM for Android and APNs for iOS).

---

## 2. Entity Relationship Diagram (Mermaid)

```mermaid
erDiagram
    USERS ||--o{ USER_BIOMETRICS : "enrolls device key"
    USERS ||--o{ REFRESH_TOKENS : "holds customer session"
    ADMIN_USERS ||--o{ REFRESH_TOKENS : "holds admin session"
    USERS ||--o{ ACCOUNTS : "owns operational account"
    USERS ||--|| NOTIFICATION_PREFERENCES : "configures H-X alerts"
    USERS ||--o{ NOTIFICATIONS : "receives customer inbox alerts"
    USERS ||--o{ USER_DEVICE_TOKENS : "registers Expo push tokens"
    ADMIN_USERS ||--o{ NOTIFICATIONS : "receives admin inbox alerts"
    USERS ||--o{ SUBSCRIPTION_MANDATES : "authorizes mandate"
    ACCOUNTS ||--o{ SUBSCRIPTION_MANDATES : "funds auto-debit"
    BILLERS ||--o{ SUBSCRIPTION_MANDATES : "is billed under"
    SUBSCRIPTION_MANDATES ||--o{ TRANSACTION_LOGS : "generates debit audit"

    USERS {
        NUMBER user_id PK
        VARCHAR2 cif_number UK
        VARCHAR2 email UK
        VARCHAR2 password_hash
        VARCHAR2 full_name
        VARCHAR2 phone_number
        VARCHAR2 status
        TIMESTAMP created_at
    }

    ADMIN_USERS {
        NUMBER admin_id PK
        VARCHAR2 username UK
        VARCHAR2 email UK
        VARCHAR2 password_hash
        VARCHAR2 full_name
        VARCHAR2 role
        VARCHAR2 status
        TIMESTAMP created_at
    }

    USER_BIOMETRICS {
        NUMBER biometric_id PK
        NUMBER user_id FK
        VARCHAR2 device_id
        VARCHAR2 public_key
        CHAR is_active
        TIMESTAMP created_at
        TIMESTAMP last_used_at
    }

    REFRESH_TOKENS {
        NUMBER token_id PK
        NUMBER user_id FK
        NUMBER admin_id FK
        VARCHAR2 token_hash UK
        VARCHAR2 device_info
        TIMESTAMP expires_at
        CHAR is_revoked
        TIMESTAMP created_at
    }

    ACCOUNTS {
        NUMBER account_id PK
        NUMBER user_id FK
        VARCHAR2 account_number UK
        VARCHAR2 account_type
        NUMBER balance
        VARCHAR2 currency
        VARCHAR2 status
        TIMESTAMP created_at
    }

    BILLERS {
        NUMBER biller_id PK
        VARCHAR2 biller_code UK
        VARCHAR2 display_name
        VARCHAR2 category
        VARCHAR2 billing_nature
        NUMBER fixed_amount
        NUMBER bni_fee
        NUMBER merchant_fee
        VARCHAR2 regex_validator
        VARCHAR2 endpoint_url
        VARCHAR2 logo_url
        VARCHAR2 status
        VARCHAR2 maintenance_reason
        VARCHAR2 maintenance_note
        TIMESTAMP maintenance_at
        TIMESTAMP reactivate_at
        NUMBER default_billing_day
        TIMESTAMP created_at
    }

    SUBSCRIPTION_MANDATES {
        NUMBER mandate_id PK
        NUMBER user_id FK
        NUMBER account_id FK
        NUMBER biller_id FK
        VARCHAR2 customer_ref_number
        NUMBER billing_cycle_day
        VARCHAR2 biometric_token
        CHAR is_biometric_verified
        VARCHAR2 status
        NUMBER last_detected_amount
        NUMBER price_hike_amount
        TIMESTAMP price_hike_detected_at
        TIMESTAMP price_hike_ack_at
        TIMESTAMP created_at
    }

    MANUAL_REMINDERS {
        NUMBER reminder_id PK
        NUMBER user_id FK
        NUMBER biller_id FK
        VARCHAR2 customer_ref_number
        NUMBER due_day
        VARCHAR2 status
        TIMESTAMP created_at
    }

    NOTIFICATION_PREFERENCES {
        NUMBER pref_id PK
        NUMBER user_id FK, UK
        NUMBER days_before
        CHAR is_enabled
        CHAR alert_on_price_hike
        TIMESTAMP updated_at
    }

    NOTIFICATIONS {
        NUMBER notification_id PK
        NUMBER user_id FK
        NUMBER admin_id FK
        VARCHAR2 category
        VARCHAR2 event_type
        VARCHAR2 title
        VARCHAR2 body
        VARCHAR2 reference_type
        VARCHAR2 reference_id
        CLOB metadata_json
        VARCHAR2 channel
        VARCHAR2 delivery_status
        CHAR is_read
        TIMESTAMP read_at
        VARCHAR2 dedup_key UK
        TIMESTAMP created_at
    }

    USER_DEVICE_TOKENS {
        NUMBER device_token_id PK
        NUMBER user_id FK
        VARCHAR2 device_id
        VARCHAR2 expo_push_token UK
        VARCHAR2 platform
        VARCHAR2 device_name
        CHAR is_active
        TIMESTAMP last_used_at
        TIMESTAMP created_at
        TIMESTAMP updated_at
    }

    TRANSACTION_LOGS {
        NUMBER transaction_id PK
        NUMBER mandate_id FK
        NUMBER amount
        NUMBER fee_amount
        NUMBER total_debited
        VARCHAR2 status
        VARCHAR2 response_code
        VARCHAR2 failure_reason
        VARCHAR2 failure_code
        NUMBER retry_count
        VARCHAR2 idempotency_key UK
        TIMESTAMP executed_at
    }
```

---

## 3. Data Dictionary (All 12 Tables)

### 3.1 `USERS` (Mobile Bank Customers)
Stores customer identities for the `wondr by BNI` mobile application.

| Column | Oracle Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `USER_ID` | `NUMBER(10)` | `PK`, `GENERATED ALWAYS AS IDENTITY` | Unique surrogate customer ID |
| `CIF_NUMBER` | `VARCHAR2(15)` | `UNIQUE`, `NOT NULL` | BNI Customer Information File (CIF) number |
| `EMAIL` | `VARCHAR2(100)` | `UNIQUE`, `NOT NULL` | Registered customer email |
| `PASSWORD_HASH` | `VARCHAR2(255)` | `NOT NULL` | BCrypt password hash |
| `FULL_NAME` | `VARCHAR2(100)` | `NOT NULL` | Customer full legal name |
| `PHONE_NUMBER` | `VARCHAR2(20)` | `NOT NULL` | Mobile number (`+62` / `08` format) |
| `STATUS` | `VARCHAR2(15)` | `NOT NULL`, `DEFAULT 'ACTIVE'`, `CHECK (status IN ('ACTIVE', 'SUSPENDED'))` | Account login eligibility |
| `CREATED_AT` | `TIMESTAMP` | `NOT NULL`, `DEFAULT SYSTIMESTAMP` | Registration timestamp |

### 3.2 `ADMIN_USERS` (Internal BNI Web Portal Staff)
Stores internal BNI operations, business, and super-admin staff accessing `wondr SubSync Operations Portal`.

| Column | Oracle Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `ADMIN_ID` | `NUMBER(10)` | `PK`, `GENERATED ALWAYS AS IDENTITY` | Unique surrogate admin ID |
| `USERNAME` | `VARCHAR2(50)` | `UNIQUE`, `NOT NULL` | Portal login username |
| `EMAIL` | `VARCHAR2(100)` | `UNIQUE`, `NOT NULL` | Corporate BNI email |
| `PASSWORD_HASH` | `VARCHAR2(255)` | `NOT NULL` | BCrypt password hash |
| `FULL_NAME` | `VARCHAR2(100)` | `NOT NULL` | Staff full name |
| `ROLE` | `VARCHAR2(20)` | `NOT NULL`, `CHECK (role IN ('ADMIN_OPS', 'ADMIN_BIZ', 'SUPER_ADMIN'))` | RBAC role |
| `STATUS` | `VARCHAR2(15)` | `NOT NULL`, `DEFAULT 'ACTIVE'`, `CHECK (status IN ('ACTIVE', 'SUSPENDED'))` | Portal access status |
| `CREATED_AT` | `TIMESTAMP` | `NOT NULL`, `DEFAULT SYSTIMESTAMP` | Creation timestamp |

### 3.3 `USER_BIOMETRICS` (Device Biometric Public Keys)
Stores asymmetric public keys (RSA-2048 or ECDSA P-256) bound to customer mobile devices for challenge-response biometric verification. Never stores raw biometric data.

| Column | Oracle Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `BIOMETRIC_ID` | `NUMBER(10)` | `PK`, `GENERATED ALWAYS AS IDENTITY` | Unique enrollment ID |
| `USER_ID` | `NUMBER(10)` | `NOT NULL`, `FK -> USERS(USER_ID)` | Owning customer |
| `DEVICE_ID` | `VARCHAR2(100)` | `NOT NULL` | Unique mobile hardware/app device identifier |
| `PUBLIC_KEY` | `VARCHAR2(1000)` | `NOT NULL` | Base64/SPKI public key from device keystore |
| `IS_ACTIVE` | `CHAR(1)` | `NOT NULL`, `DEFAULT 'Y'`, `CHECK (is_active IN ('Y', 'N'))` | Active status (`'N'` when revoked) |
| `CREATED_AT` | `TIMESTAMP` | `NOT NULL`, `DEFAULT SYSTIMESTAMP` | Enrollment timestamp |
| `LAST_USED_AT` | `TIMESTAMP` | `NULL` | Last successful signature verification |

- **Composite Unique Constraint (`uq_user_device`):** `UNIQUE (user_id, device_id)`.

### 3.4 `REFRESH_TOKENS` (JWT Session Persistence & Revocation)
Tracks issued refresh tokens for both customers and admins using an Exclusive Arc.

| Column | Oracle Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `TOKEN_ID` | `NUMBER(10)` | `PK`, `GENERATED ALWAYS AS IDENTITY` | Unique session record ID |
| `USER_ID` | `NUMBER(10)` | `NULL`, `FK -> USERS(USER_ID)` | Customer owner (`NULL` for admin sessions) |
| `ADMIN_ID` | `NUMBER(10)` | `NULL`, `FK -> ADMIN_USERS(admin_id)` | Admin owner (`NULL` for customer sessions) |
| `TOKEN_HASH` | `VARCHAR2(255)` | `UNIQUE`, `NOT NULL` | SHA-256 hex digest of refresh token |
| `DEVICE_INFO` | `VARCHAR2(150)` | `NULL` | Client device/user-agent label |
| `EXPIRES_AT` | `TIMESTAMP` | `NOT NULL` | Expiration timestamp |
| `IS_REVOKED` | `CHAR(1)` | `NOT NULL`, `DEFAULT 'N'`, `CHECK (is_revoked IN ('Y', 'N'))` | Revocation flag (`'Y'` = revoked) |
| `CREATED_AT` | `TIMESTAMP` | `NOT NULL`, `DEFAULT SYSTIMESTAMP` | Issuance timestamp |

- **Exclusive Arc Constraint (`chk_rt_owner`):** `(user_id IS NOT NULL AND admin_id IS NULL) OR (user_id IS NULL AND admin_id IS NOT NULL)`.

### 3.5 `ACCOUNTS` (Operational BNI Savings Accounts)
Stores customer savings accounts used as auto-debit funding sources.

| Column | Oracle Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `ACCOUNT_ID` | `NUMBER(10)` | `PK`, `GENERATED ALWAYS AS IDENTITY` | Internal account ID |
| `USER_ID` | `NUMBER(10)` | `NOT NULL`, `FK -> USERS(USER_ID)` | Account owner |
| `ACCOUNT_NUMBER` | `VARCHAR2(20)` | `UNIQUE`, `NOT NULL` | 10-digit BNI account number |
| `ACCOUNT_TYPE` | `VARCHAR2(30)` | `NOT NULL`, `DEFAULT 'TAPLUS'` | Savings product (e.g., `BNI TAPLUS MUDA`, `BNI TAPLUS BISNIS`) |
| `BALANCE` | `NUMBER(15, 2)` | `NOT NULL`, `DEFAULT 0.00`, `CHECK (balance >= 0)` | Current balance in IDR (non-negative enforced at DB) |
| `CURRENCY` | `VARCHAR2(3)` | `NOT NULL`, `DEFAULT 'IDR'` | ISO currency code |
| `STATUS` | `VARCHAR2(15)` | `NOT NULL`, `DEFAULT 'ACTIVE'`, `CHECK (status IN ('ACTIVE', 'DORMANT', 'BLOCKED'))` | Debit eligibility status |
| `CREATED_AT` | `TIMESTAMP` | `NOT NULL`, `DEFAULT SYSTIMESTAMP` | Creation timestamp |

### 3.6 `BILLERS` (Direct API Partner Catalog)
Dynamic partner catalog managed via the Web Admin Portal without backend redeployment.

| Column | Oracle Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `BILLER_ID` | `NUMBER(10)` | `PK`, `GENERATED ALWAYS AS IDENTITY` | Unique biller ID |
| `BILLER_CODE` | `VARCHAR2(30)` | `UNIQUE`, `NOT NULL` | Stable code (e.g., `SPOTIFY_PREM`, `PLN_POST`) |
| `DISPLAY_NAME` | `VARCHAR2(100)` | `NOT NULL` | Commercial display name |
| `CATEGORY` | `VARCHAR2(30)` | `NOT NULL`, `CHECK (category IN ('STREAMING', 'UTILITIES', 'SAAS', 'TELCO'))` | Catalog category |
| `BILLING_NATURE` | `VARCHAR2(10)` | `NOT NULL`, `CHECK (billing_nature IN ('FIXED', 'DYNAMIC'))` | `FIXED` (static price) vs `DYNAMIC` (Direct API inquiry) |
| `FIXED_AMOUNT` | `NUMBER(15, 2)` | `NOT NULL`, `DEFAULT 0.00` | Base amount when `BILLING_NATURE = 'FIXED'` |
| `BNI_FEE` | `NUMBER(8, 2)` | `NOT NULL`, `DEFAULT 0.00` | BNI admin fee (Fee-Based Income) |
| `MERCHANT_FEE` | `NUMBER(8, 2)` | `NOT NULL`, `DEFAULT 0.00` | Partner merchant operational fee |
| `REGEX_VALIDATOR` | `VARCHAR2(150)` | `NULL` | Regex for validating `customer_ref_number` |
| `ENDPOINT_URL` | `VARCHAR2(255)` | `NOT NULL` | Direct REST API endpoint for inquiry/charge |
| `LOGO_URL` | `VARCHAR2(255)` | `NULL` | Partner icon URL for Mobile/Web UI |
| `STATUS` | `VARCHAR2(15)` | `NOT NULL`, `DEFAULT 'ACTIVE'`, `CHECK (status IN ('ACTIVE', 'MAINTENANCE', 'INACTIVE'))` | Circuit-breaker & lifecycle state |
| `MAINTENANCE_REASON` | `VARCHAR2(150)` | `NULL` | Reason recorded while `STATUS = 'MAINTENANCE'` (added in `1733400000000-BillerMaintenanceSchedule`) |
| `MAINTENANCE_NOTE` | `VARCHAR2(500)` | `NULL` | Optional operational note while in `MAINTENANCE` |
| `MAINTENANCE_AT` | `TIMESTAMP` | `NULL` | Timestamp when biller entered `MAINTENANCE` |
| `REACTIVATE_AT` | `TIMESTAMP` | `NULL` | Optional scheduled reactivation timestamp (`* * * * *` cron flips back to `ACTIVE`) |
| `DEFAULT_BILLING_DAY` | `NUMBER(2)` | `NULL`, `CHECK (DEFAULT_BILLING_DAY BETWEEN 1 AND 31)` | Optional default billing day for FIXED billers (`BE-12`) |
| `CREATED_AT` | `TIMESTAMP` | `NOT NULL`, `DEFAULT SYSTIMESTAMP` | Creation timestamp |

### 3.7 `SUBSCRIPTION_MANDATES` (Authorized Auto-Debit Mandates)
Binds a customer, funding account, and biller with initial biometric proof and anomaly tracking.

| Column | Oracle Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `MANDATE_ID` | `NUMBER(10)` | `PK`, `GENERATED ALWAYS AS IDENTITY` | Unique mandate ID |
| `USER_ID` | `NUMBER(10)` | `NOT NULL`, `FK -> USERS(USER_ID)` | Owning customer |
| `ACCOUNT_ID` | `NUMBER(10)` | `NOT NULL`, `FK -> ACCOUNTS(ACCOUNT_ID)` | Source BNI account |
| `BILLER_ID` | `NUMBER(10)` | `NOT NULL`, `FK -> BILLERS(BILLER_ID)` | Subscribed biller |
| `CUSTOMER_REF_NUMBER` | `VARCHAR2(100)` | `NOT NULL` | Biller customer ID / email / meter number |
| `BILLING_CYCLE_DAY` | `NUMBER(2)` | `NOT NULL`, `CHECK (billing_cycle_day BETWEEN 1 AND 31)` | Monthly due day (1-31) |
| `BIOMETRIC_TOKEN` | `VARCHAR2(100)` | `NOT NULL` | SHA-256 hash of initial biometric consent proof |
| `IS_BIOMETRIC_VERIFIED` | `CHAR(1)` | `NOT NULL`, `DEFAULT 'Y'`, `CHECK (is_biometric_verified IN ('Y', 'N'))` | Verified initial consent flag |
| `STATUS` | `VARCHAR2(15)` | `NOT NULL`, `DEFAULT 'ACTIVE'`, `CHECK (status IN ('ACTIVE', 'PAUSED', 'TERMINATED'))` | Lifecycle control state |
| `LAST_DETECTED_AMOUNT` | `NUMBER(15, 2)` | `NOT NULL`, `DEFAULT 0.00` | Last known/debited principal amount (price hike baseline) |
| `PRICE_HIKE_AMOUNT` | `NUMBER(15, 2)` | `NULL` | Persisted hiked amount detected by scheduler (`BE-06`) |
| `PRICE_HIKE_DETECTED_AT` | `TIMESTAMP` | `NULL` | Timestamp when price hike was detected (`BE-06`) |
| `PRICE_HIKE_ACK_AT` | `TIMESTAMP` | `NULL` | Timestamp when customer acknowledged price hike (`BE-06`) |
| `CREATED_AT` | `TIMESTAMP` | `NOT NULL`, `DEFAULT SYSTIMESTAMP` | Mandate registration timestamp |

- **Unique Constraint (`uq_user_biller_ref`):** `UNIQUE (user_id, biller_id, customer_ref_number)`.

### 3.7b `MANUAL_REMINDERS` (Manual Payment Reminders — `BE-13`)
Stores customer manual payment reminders created when a biller times out or is under `MAINTENANCE`.

| Column | Oracle Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `REMINDER_ID` | `NUMBER(10)` | `PK`, `GENERATED ALWAYS AS IDENTITY` | Unique reminder ID |
| `USER_ID` | `NUMBER(10)` | `NOT NULL`, `FK -> USERS(USER_ID)` | Owning customer |
| `BILLER_ID` | `NUMBER(10)` | `NOT NULL`, `FK -> BILLERS(BILLER_ID)` | Target biller |
| `CUSTOMER_REF_NUMBER` | `VARCHAR2(100)` | `NOT NULL` | Validated subscriber reference ID |
| `DUE_DAY` | `NUMBER(2)` | `NOT NULL`, `CHECK (DUE_DAY BETWEEN 1 AND 31)` | Monthly reminder day |
| `STATUS` | `VARCHAR2(12)` | `NOT NULL`, `DEFAULT 'ACTIVE'`, `CHECK (STATUS IN ('ACTIVE', 'CANCELLED'))` | Reminder lifecycle state |
| `CREATED_AT` | `TIMESTAMP` | `NOT NULL`, `DEFAULT SYSTIMESTAMP` | Creation timestamp |

### 3.8 `NOTIFICATION_PREFERENCES` (Customer Subscription Reminder Settings)
1:1 customer preferences for subscription early-warning reminders (`FT-NTF-01`) and smart anomaly alerts (`FT-NTF-03`).

| Column | Oracle Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `PREF_ID` | `NUMBER(10)` | `PK`, `GENERATED ALWAYS AS IDENTITY` | Unique preference ID |
| `USER_ID` | `NUMBER(10)` | `UNIQUE`, `NOT NULL`, `FK -> USERS(USER_ID)` | Owning customer (1:1) |
| `DAYS_BEFORE` | `NUMBER(2)` | `NOT NULL`, `DEFAULT 3`, `CHECK (days_before IN (1, 2, 3, 5, 7))` | Reminder lead days `H-X` (`BE-09`) |
| `IS_ENABLED` | `CHAR(1)` | `NOT NULL`, `DEFAULT 'Y'`, `CHECK (is_enabled IN ('Y', 'N'))` | `'N'` = Silent Auto-Debit / Mute |
| `ALERT_ON_PRICE_HIKE` | `CHAR(1)` | `NOT NULL`, `DEFAULT 'Y'`, `CHECK (alert_on_price_hike IN ('Y', 'N'))` | Enable >20% tariff increase warnings |
| `UPDATED_AT` | `TIMESTAMP` | `NOT NULL`, `DEFAULT SYSTIMESTAMP` | Last modification timestamp |

### 3.9 `NOTIFICATIONS` (General-Purpose Customer & Admin Inbox / Delivery Log)
Domain-agnostic persistent notification store supporting both mobile customers (`USERS`) and internal web portal staff (`ADMIN_USERS`) via an Exclusive Arc. Used by any module (`SUBSCRIPTION`, `TRANSACTION`, `SECURITY`, `OPERATIONS`, `SYSTEM`, `PROMO`).

| Column | Oracle Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `NOTIFICATION_ID` | `NUMBER(10)` | `PK`, `GENERATED ALWAYS AS IDENTITY` | Unique notification ID |
| `USER_ID` | `NUMBER(10)` | `NULL`, `FK -> USERS(USER_ID)` | Customer recipient (`NULL` for admin alerts) |
| `ADMIN_ID` | `NUMBER(10)` | `NULL`, `FK -> ADMIN_USERS(ADMIN_ID)` | Admin recipient (`NULL` for customer alerts) |
| `CATEGORY` | `VARCHAR2(30)` | `NOT NULL`, `CHECK (category IN ('SUBSCRIPTION', 'TRANSACTION', 'SECURITY', 'OPERATIONS', 'SYSTEM', 'PROMO'))` | High-level notification category for inbox filtering |
| `EVENT_TYPE` | `VARCHAR2(50)` | `NOT NULL` | Extensible uppercase event code (e.g., `MANDATE_REMINDER`, `DEBIT_SUCCESS`, `RETRY_QUEUE_ALERT`, `SYSTEM_ANNOUNCEMENT`) |
| `TITLE` | `VARCHAR2(150)` | `NOT NULL` | Short display title |
| `BODY` | `VARCHAR2(500)` | `NOT NULL` | Human-readable notification message |
| `REFERENCE_TYPE` | `VARCHAR2(30)` | `NULL` | Polymorphic source entity type (e.g., `MANDATE`, `TRANSACTION`, `BILLER`, `ACCOUNT`) |
| `REFERENCE_ID` | `VARCHAR2(64)` | `NULL` | Polymorphic source entity identifier for deep links |
| `METADATA_JSON` | `CLOB` | `NULL` | Optional structured JSON payload (action buttons, amounts, anomaly flags, deep link) |
| `CHANNEL` | `VARCHAR2(20)` | `NOT NULL`, `DEFAULT 'BOTH'`, `CHECK (channel IN ('IN_APP', 'PUSH', 'BOTH'))` | Target delivery channel |
| `DELIVERY_STATUS` | `VARCHAR2(20)` | `NOT NULL`, `DEFAULT 'SENT'`, `CHECK (delivery_status IN ('PENDING', 'SENT', 'FAILED', 'SKIPPED'))` | Outbound delivery state (`SENT` for in-app/push success, `SKIPPED` if push suppressed) |
| `IS_READ` | `CHAR(1)` | `NOT NULL`, `DEFAULT 'N'`, `CHECK (is_read IN ('Y', 'N'))` | Inbox read indicator (`'Y'` = read, `'N'` = unread) |
| `READ_AT` | `TIMESTAMP` | `NULL` | Timestamp when recipient marked notification as read |
| `DEDUP_KEY` | `VARCHAR2(100)` | `UNIQUE`, `NULL` | Optional idempotency key preventing duplicate alerts (e.g., `reminder:m2:2026-12-22`). Multiple `NULL`s allowed in Oracle. |
| `CREATED_AT` | `TIMESTAMP` | `NOT NULL`, `DEFAULT SYSTIMESTAMP` | Creation timestamp |

- **Exclusive Arc Constraint (`chk_ntf_owner`):** `(user_id IS NOT NULL AND admin_id IS NULL) OR (user_id IS NULL AND admin_id IS NOT NULL)`.

### 3.10 `USER_DEVICE_TOKENS` (Expo Push Tokens for Android & iOS)
Stores active Expo Push Tokens (`ExponentPushToken[...]` / `ExpoPushToken[...]`) per customer device so `lib/push-notifier.ts` can deliver lock-screen push notifications via Expo Push Service (routing to FCM for Android and APNs for iOS).

| Column | Oracle Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `DEVICE_TOKEN_ID` | `NUMBER(10)` | `PK`, `GENERATED ALWAYS AS IDENTITY` | Unique device token record ID |
| `USER_ID` | `NUMBER(10)` | `NOT NULL`, `FK -> USERS(USER_ID)` | Owning mobile customer |
| `DEVICE_ID` | `VARCHAR2(100)` | `NOT NULL` | Client hardware/app installation identifier |
| `EXPO_PUSH_TOKEN` | `VARCHAR2(255)` | `UNIQUE`, `NOT NULL` | Expo push token (`ExponentPushToken[...]` / `ExpoPushToken[...]`) |
| `PLATFORM` | `VARCHAR2(10)` | `NOT NULL`, `CHECK (platform IN ('ANDROID', 'IOS'))` | Mobile OS platform |
| `DEVICE_NAME` | `VARCHAR2(100)` | `NULL` | Optional friendly device label (e.g., `iPhone 15 Pro`, `Pixel 8`) |
| `IS_ACTIVE` | `CHAR(1)` | `NOT NULL`, `DEFAULT 'Y'`, `CHECK (is_active IN ('Y', 'N'))` | `'N'` when logged out or auto-deactivated on Expo `DeviceNotRegistered` |
| `LAST_USED_AT` | `TIMESTAMP` | `NULL` | Last registration refresh or successful push delivery |
| `CREATED_AT` | `TIMESTAMP` | `NOT NULL`, `DEFAULT SYSTIMESTAMP` | First registration timestamp |
| `UPDATED_AT` | `TIMESTAMP` | `NOT NULL`, `DEFAULT SYSTIMESTAMP` | Last modification timestamp |

### 3.11 `TRANSACTION_LOGS` (Audit Trail & Retry Queue)
Immutable execution log for auto-debit settlements, failures, and retry queues.

| Column | Oracle Type | Constraints | Description |
| :--- | :--- | :--- | :--- |
| `TRANSACTION_ID` | `NUMBER(10)` | `PK`, `GENERATED ALWAYS AS IDENTITY` | Unique transaction ID |
| `MANDATE_ID` | `NUMBER(10)` | `NOT NULL`, `FK -> SUBSCRIPTION_MANDATES(MANDATE_ID)` | Linked mandate |
| `AMOUNT` | `NUMBER(15, 2)` | `NOT NULL` | Principal bill amount |
| `FEE_AMOUNT` | `NUMBER(8, 2)` | `NOT NULL`, `DEFAULT 0.00` | BNI admin fee (`bni_fee` snapshot) |
| `TOTAL_DEBITED` | `NUMBER(15, 2)` | `NOT NULL` | Total debited from account (`amount + fee_amount`) |
| `STATUS` | `VARCHAR2(20)` | `NOT NULL`, `DEFAULT 'PENDING'`, `CHECK (status IN ('PENDING', 'SUCCESS', 'FAILED', 'RETRY_QUEUE'))` | Execution outcome |
| `RESPONSE_CODE` | `VARCHAR2(10)` | `NULL` | Direct API HTTP/status code (`200`, `400`, `504`) |
| `FAILURE_REASON` | `VARCHAR2(255)` | `NULL` | Error description (e.g., `Insufficient Balance`) |
| `FAILURE_CODE` | `VARCHAR2(40)` | `NULL` | Closed enum failure code (`INSUFFICIENT_BALANCE`, `PARTNER_TIMEOUT`, etc., `BE-10`) |
| `RETRY_COUNT` | `NUMBER(2)` | `NOT NULL`, `DEFAULT 0` | Number of retry attempts executed |
| `IDEMPOTENCY_KEY` | `VARCHAR2(64)` | `UNIQUE`, `NOT NULL` | Unique key preventing duplicate debits |
| `EXECUTED_AT` | `TIMESTAMP` | `NOT NULL`, `DEFAULT SYSTIMESTAMP` | Execution timestamp |

---

## 4. TypeORM Entity Mapping Reference

| Oracle Column Type | TypeORM `@Column` / Decorator Config | TypeScript Property Type | Transformer |
| :--- | :--- | :--- | :--- |
| `NUMBER(10) GENERATED ALWAYS AS IDENTITY` | `@PrimaryGeneratedColumn({ name: 'ID', type: 'number' })` | `number` | None |
| `NUMBER(10)` (FK / integer) | `@Column({ name: 'USER_ID', type: 'number', precision: 10, scale: 0 })` | `number` | None |
| `NUMBER(2)` (days / cycle) | `@Column({ name: 'DAYS_BEFORE', type: 'number', precision: 2, scale: 0 })` | `number` | None |
| `NUMBER(15, 2)` (money) | `@Column({ name: 'BALANCE', type: 'number', precision: 15, scale: 2, transformer: decimalTransformer })` | `Decimal` | `decimalTransformer` |
| `NUMBER(8, 2)` (fee) | `@Column({ name: 'BNI_FEE', type: 'number', precision: 8, scale: 2, transformer: decimalTransformer })` | `Decimal` | `decimalTransformer` |
| `CHAR(1)` (`'Y'` / `'N'`) | `@Column({ name: 'IS_ACTIVE', type: 'char', length: 1, transformer: oracleBooleanTransformer })` | `boolean` | `oracleBooleanTransformer` |
| `VARCHAR2(n)` | `@Column({ name: 'EMAIL', type: 'varchar2', length: 100 })` | `string` | None |
| `CLOB` | `@Column({ name: 'METADATA_JSON', type: 'clob', nullable: true })` | `string \| null` | None (JSON stringify/parse in service) |
| `TIMESTAMP` | `@Column({ name: 'CREATED_AT', type: 'timestamp' })` | `Date` | None |

---

## 5. Complete Oracle Database 23ai DDL Script

Run this script via Oracle SQL Developer, DBeaver, SQLcl, or a migration runner in `/db/migrations/`:

```sql
-- =================================================================
-- WONDR SUBSYNC — ORACLE DATABASE 23ai DDL SPECIFICATION
-- Target: Oracle DB 23ai / 23c (Compatible with 19c / 21c)
-- Schema: Clean 11-Table Normalized Architecture
-- =================================================================

-- 1. DROP EXISTING TABLES (Reverse Dependency Order)
BEGIN
    EXECUTE IMMEDIATE 'DROP TABLE TRANSACTION_LOGS CASCADE CONSTRAINTS';
    EXECUTE IMMEDIATE 'DROP TABLE USER_DEVICE_TOKENS CASCADE CONSTRAINTS';
    EXECUTE IMMEDIATE 'DROP TABLE NOTIFICATIONS CASCADE CONSTRAINTS';
    EXECUTE IMMEDIATE 'DROP TABLE NOTIFICATION_PREFERENCES CASCADE CONSTRAINTS';
    EXECUTE IMMEDIATE 'DROP TABLE SUBSCRIPTION_MANDATES CASCADE CONSTRAINTS';
    EXECUTE IMMEDIATE 'DROP TABLE REFRESH_TOKENS CASCADE CONSTRAINTS';
    EXECUTE IMMEDIATE 'DROP TABLE USER_BIOMETRICS CASCADE CONSTRAINTS';
    EXECUTE IMMEDIATE 'DROP TABLE ACCOUNTS CASCADE CONSTRAINTS';
    EXECUTE IMMEDIATE 'DROP TABLE BILLERS CASCADE CONSTRAINTS';
    EXECUTE IMMEDIATE 'DROP TABLE ADMIN_USERS CASCADE CONSTRAINTS';
    EXECUTE IMMEDIATE 'DROP TABLE USERS CASCADE CONSTRAINTS';
EXCEPTION
    WHEN OTHERS THEN
        NULL;
END;
/

-- 2. CREATE TABLE USERS (Mobile Bank Customers)
CREATE TABLE USERS (
    user_id          NUMBER(10) GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    cif_number       VARCHAR2(15) NOT NULL UNIQUE,
    email            VARCHAR2(100) NOT NULL UNIQUE,
    password_hash    VARCHAR2(255) NOT NULL,
    full_name        VARCHAR2(100) NOT NULL,
    phone_number     VARCHAR2(20) NOT NULL,
    status           VARCHAR2(15) DEFAULT 'ACTIVE' NOT NULL,
    created_at       TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
    CONSTRAINT chk_users_status CHECK (status IN ('ACTIVE', 'SUSPENDED'))
);

-- 3. CREATE TABLE ADMIN_USERS (Internal BNI Web Portal Admins)
CREATE TABLE ADMIN_USERS (
    admin_id         NUMBER(10) GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    username         VARCHAR2(50) NOT NULL UNIQUE,
    email            VARCHAR2(100) NOT NULL UNIQUE,
    password_hash    VARCHAR2(255) NOT NULL,
    full_name        VARCHAR2(100) NOT NULL,
    role             VARCHAR2(20) NOT NULL,
    status           VARCHAR2(15) DEFAULT 'ACTIVE' NOT NULL,
    created_at       TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
    CONSTRAINT chk_admin_role CHECK (role IN ('ADMIN_OPS', 'ADMIN_BIZ', 'SUPER_ADMIN')),
    CONSTRAINT chk_admin_status CHECK (status IN ('ACTIVE', 'SUSPENDED'))
);

-- 4. CREATE TABLE USER_BIOMETRICS (Device Fingerprint Public Keys)
CREATE TABLE USER_BIOMETRICS (
    biometric_id     NUMBER(10) GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id          NUMBER(10) NOT NULL,
    device_id        VARCHAR2(100) NOT NULL,
    public_key       VARCHAR2(1000) NOT NULL,
    is_active        CHAR(1) DEFAULT 'Y' NOT NULL,
    created_at       TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
    last_used_at     TIMESTAMP,
    CONSTRAINT fk_bio_user FOREIGN KEY (user_id) REFERENCES USERS(user_id),
    CONSTRAINT chk_bio_active CHECK (is_active IN ('Y', 'N')),
    CONSTRAINT uq_user_device UNIQUE (user_id, device_id)
);

-- 5. CREATE TABLE REFRESH_TOKENS (JWT Session Management - Exclusive Arc)
CREATE TABLE REFRESH_TOKENS (
    token_id         NUMBER(10) GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id          NUMBER(10),
    admin_id         NUMBER(10),
    token_hash       VARCHAR2(255) NOT NULL UNIQUE,
    device_info      VARCHAR2(150),
    expires_at       TIMESTAMP NOT NULL,
    is_revoked       CHAR(1) DEFAULT 'N' NOT NULL,
    created_at       TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
    CONSTRAINT fk_rt_user FOREIGN KEY (user_id) REFERENCES USERS(user_id),
    CONSTRAINT fk_rt_admin FOREIGN KEY (admin_id) REFERENCES ADMIN_USERS(admin_id),
    CONSTRAINT chk_rt_revoked CHECK (is_revoked IN ('Y', 'N')),
    CONSTRAINT chk_rt_owner CHECK (
        (user_id IS NOT NULL AND admin_id IS NULL) OR
        (user_id IS NULL AND admin_id IS NOT NULL)
    )
);

-- 6. CREATE TABLE ACCOUNTS (Operational Savings Accounts)
CREATE TABLE ACCOUNTS (
    account_id       NUMBER(10) GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id          NUMBER(10) NOT NULL,
    account_number   VARCHAR2(20) NOT NULL UNIQUE,
    account_type     VARCHAR2(30) DEFAULT 'TAPLUS' NOT NULL,
    balance          NUMBER(15, 2) DEFAULT 0.00 NOT NULL,
    currency         VARCHAR2(3) DEFAULT 'IDR' NOT NULL,
    status           VARCHAR2(15) DEFAULT 'ACTIVE' NOT NULL,
    created_at       TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
    CONSTRAINT fk_accounts_user FOREIGN KEY (user_id) REFERENCES USERS(user_id),
    CONSTRAINT chk_accounts_balance CHECK (balance >= 0),
    CONSTRAINT chk_accounts_status CHECK (status IN ('ACTIVE', 'DORMANT', 'BLOCKED'))
);

-- 7. CREATE TABLE BILLERS (Direct API Partner Catalog)
CREATE TABLE BILLERS (
    biller_id        NUMBER(10) GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    biller_code      VARCHAR2(30) NOT NULL UNIQUE,
    display_name     VARCHAR2(100) NOT NULL,
    category         VARCHAR2(30) NOT NULL,
    billing_nature   VARCHAR2(10) NOT NULL,
    fixed_amount     NUMBER(15, 2) DEFAULT 0.00 NOT NULL,
    bni_fee          NUMBER(8, 2) DEFAULT 0.00 NOT NULL,
    merchant_fee     NUMBER(8, 2) DEFAULT 0.00 NOT NULL,
    regex_validator  VARCHAR2(150),
    endpoint_url     VARCHAR2(255) NOT NULL,
    logo_url           VARCHAR2(255),
    status             VARCHAR2(15) DEFAULT 'ACTIVE' NOT NULL,
    maintenance_reason VARCHAR2(150),
    maintenance_note   VARCHAR2(500),
    maintenance_at     TIMESTAMP,
    reactivate_at      TIMESTAMP,
    created_at         TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
    CONSTRAINT chk_billers_category CHECK (category IN ('STREAMING', 'UTILITIES', 'SAAS', 'TELCO')),
    CONSTRAINT chk_billers_nature CHECK (billing_nature IN ('FIXED', 'DYNAMIC')),
    CONSTRAINT chk_billers_status CHECK (status IN ('ACTIVE', 'MAINTENANCE', 'INACTIVE'))
);

-- 8. CREATE TABLE SUBSCRIPTION_MANDATES (Auto-Debit Mandates & Initial Biometric Consent)
CREATE TABLE SUBSCRIPTION_MANDATES (
    mandate_id              NUMBER(10) GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id                 NUMBER(10) NOT NULL,
    account_id              NUMBER(10) NOT NULL,
    biller_id               NUMBER(10) NOT NULL,
    customer_ref_number     VARCHAR2(100) NOT NULL,
    billing_cycle_day       NUMBER(2) NOT NULL,
    biometric_token         VARCHAR2(100) NOT NULL,
    is_biometric_verified   CHAR(1) DEFAULT 'Y' NOT NULL,
    status                  VARCHAR2(15) DEFAULT 'ACTIVE' NOT NULL,
    last_detected_amount    NUMBER(15, 2) DEFAULT 0.00 NOT NULL,
    created_at              TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
    CONSTRAINT fk_mandates_user FOREIGN KEY (user_id) REFERENCES USERS(user_id),
    CONSTRAINT fk_mandates_account FOREIGN KEY (account_id) REFERENCES ACCOUNTS(account_id),
    CONSTRAINT fk_mandates_biller FOREIGN KEY (biller_id) REFERENCES BILLERS(biller_id),
    CONSTRAINT chk_mandates_cycle CHECK (billing_cycle_day BETWEEN 1 AND 31),
    CONSTRAINT chk_mandates_biometric CHECK (is_biometric_verified IN ('Y', 'N')),
    CONSTRAINT chk_mandates_status CHECK (status IN ('ACTIVE', 'PAUSED', 'TERMINATED')),
    CONSTRAINT uq_user_biller_ref UNIQUE (user_id, biller_id, customer_ref_number)
);

-- 9. CREATE TABLE NOTIFICATION_PREFERENCES (1:1 Customer Subscription Reminder Settings)
CREATE TABLE NOTIFICATION_PREFERENCES (
    pref_id             NUMBER(10) GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id             NUMBER(10) NOT NULL UNIQUE,
    days_before         NUMBER(2) DEFAULT 3 NOT NULL,
    is_enabled          CHAR(1) DEFAULT 'Y' NOT NULL,
    alert_on_price_hike CHAR(1) DEFAULT 'Y' NOT NULL,
    updated_at          TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
    CONSTRAINT fk_notif_user FOREIGN KEY (user_id) REFERENCES USERS(user_id),
    CONSTRAINT chk_notif_days CHECK (days_before BETWEEN 0 AND 14),
    CONSTRAINT chk_notif_enabled CHECK (is_enabled IN ('Y', 'N')),
    CONSTRAINT chk_notif_hike CHECK (alert_on_price_hike IN ('Y', 'N'))
);

-- 10. CREATE TABLE NOTIFICATIONS (General-Purpose Customer & Admin Inbox - Exclusive Arc)
CREATE TABLE NOTIFICATIONS (
    notification_id     NUMBER(10) GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id             NUMBER(10),
    admin_id            NUMBER(10),
    category            VARCHAR2(30) NOT NULL,
    event_type          VARCHAR2(50) NOT NULL,
    title               VARCHAR2(150) NOT NULL,
    body                VARCHAR2(500) NOT NULL,
    reference_type      VARCHAR2(30),
    reference_id        VARCHAR2(64),
    metadata_json       CLOB,
    channel             VARCHAR2(20) DEFAULT 'BOTH' NOT NULL,
    delivery_status     VARCHAR2(20) DEFAULT 'SENT' NOT NULL,
    is_read             CHAR(1) DEFAULT 'N' NOT NULL,
    read_at             TIMESTAMP,
    dedup_key           VARCHAR2(100) UNIQUE,
    created_at          TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
    CONSTRAINT fk_ntf_user FOREIGN KEY (user_id) REFERENCES USERS(user_id),
    CONSTRAINT fk_ntf_admin FOREIGN KEY (admin_id) REFERENCES ADMIN_USERS(admin_id),
    CONSTRAINT chk_ntf_owner CHECK (
        (user_id IS NOT NULL AND admin_id IS NULL) OR
        (user_id IS NULL AND admin_id IS NOT NULL)
    ),
    CONSTRAINT chk_ntf_category CHECK (category IN ('SUBSCRIPTION', 'TRANSACTION', 'SECURITY', 'OPERATIONS', 'SYSTEM', 'PROMO')),
    CONSTRAINT chk_ntf_channel CHECK (channel IN ('IN_APP', 'PUSH', 'BOTH')),
    CONSTRAINT chk_ntf_delivery CHECK (delivery_status IN ('PENDING', 'SENT', 'FAILED', 'SKIPPED')),
    CONSTRAINT chk_ntf_read CHECK (is_read IN ('Y', 'N'))
);

-- 11. CREATE TABLE USER_DEVICE_TOKENS (Expo Push Tokens for Android & iOS)
CREATE TABLE USER_DEVICE_TOKENS (
    device_token_id     NUMBER(10) GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id             NUMBER(10) NOT NULL,
    device_id           VARCHAR2(100) NOT NULL,
    expo_push_token     VARCHAR2(255) NOT NULL UNIQUE,
    platform            VARCHAR2(10) NOT NULL,
    device_name         VARCHAR2(100),
    is_active           CHAR(1) DEFAULT 'Y' NOT NULL,
    last_used_at        TIMESTAMP,
    created_at          TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
    updated_at          TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
    CONSTRAINT fk_dev_tokens_user FOREIGN KEY (user_id) REFERENCES USERS(user_id),
    CONSTRAINT chk_dev_tokens_platform CHECK (platform IN ('ANDROID', 'IOS')),
    CONSTRAINT chk_dev_tokens_active CHECK (is_active IN ('Y', 'N'))
);

-- 12. CREATE TABLE TRANSACTION_LOGS (Audit Trail & Retry Queue)
CREATE TABLE TRANSACTION_LOGS (
    transaction_id      NUMBER(10) GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    mandate_id          NUMBER(10) NOT NULL,
    amount              NUMBER(15, 2) NOT NULL,
    fee_amount          NUMBER(8, 2) DEFAULT 0.00 NOT NULL,
    total_debited       NUMBER(15, 2) NOT NULL,
    status              VARCHAR2(20) DEFAULT 'PENDING' NOT NULL,
    response_code       VARCHAR2(10),
    failure_reason      VARCHAR2(255),
    retry_count         NUMBER(2) DEFAULT 0 NOT NULL,
    idempotency_key     VARCHAR2(64) NOT NULL UNIQUE,
    executed_at         TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
    CONSTRAINT fk_tx_mandate FOREIGN KEY (mandate_id) REFERENCES SUBSCRIPTION_MANDATES(mandate_id),
    CONSTRAINT chk_tx_status CHECK (status IN ('PENDING', 'SUCCESS', 'FAILED', 'RETRY_QUEUE'))
);

-- 13. PERFORMANCE INDEXES
CREATE INDEX idx_bio_user_device ON USER_BIOMETRICS(user_id, device_id, is_active);
CREATE INDEX idx_rt_user_id ON REFRESH_TOKENS(user_id);
CREATE INDEX idx_rt_admin_id ON REFRESH_TOKENS(admin_id);
CREATE INDEX idx_mandates_cycle ON SUBSCRIPTION_MANDATES(billing_cycle_day, status);
CREATE INDEX idx_ntf_user_read_created ON NOTIFICATIONS(user_id, is_read, created_at);
CREATE INDEX idx_ntf_admin_read_created ON NOTIFICATIONS(admin_id, is_read, created_at);
CREATE INDEX idx_dev_tokens_user_active ON USER_DEVICE_TOKENS(user_id, is_active);
CREATE INDEX idx_tx_mandate_status ON TRANSACTION_LOGS(mandate_id, status);
CREATE INDEX idx_tx_executed_at ON TRANSACTION_LOGS(executed_at);
```

---

## 6. Seed Data Script (With Corrected Regexes & Sample Transactions)

> [!IMPORTANT]
> **Regex Correction Applied:** The original source SRD omitted `[0-9]` in the PLN (`'^{11,12}$'`) and Indihome (`'^{12}$'`) regex patterns, which causes JavaScript `new RegExp()` to throw `SyntaxError: Nothing to repeat`. The seed script below fixes them to `'^[0-9]{11,12}$'` and `'^[0-9]{12}$'`.

```sql
-- SEED DATA: USERS (Bank Customers)
INSERT INTO USERS (cif_number, email, password_hash, full_name, phone_number)
VALUES ('CIF991001', 'dimas.aditya@gmail.com', '$2a$10$e8mockHashPasswordDimas1234567890123456789012', 'Dimas Aditya', '081298765432');

INSERT INTO USERS (cif_number, email, password_hash, full_name, phone_number)
VALUES ('CIF991002', 'ratna.sari@gmail.com', '$2a$10$e8mockHashPasswordRatna1234567890123456789012', 'Ratna Sari', '081387654321');

-- SEED DATA: ADMIN_USERS (Internal BNI Web Portal Admins)
INSERT INTO ADMIN_USERS (username, email, password_hash, full_name, role)
VALUES ('budi.ops', 'budi.ops@bni.co.id', '$2a$10$e8mockHashPasswordBudi12345678901234567890123', 'Budi Hartanto', 'ADMIN_OPS');

INSERT INTO ADMIN_USERS (username, email, password_hash, full_name, role)
VALUES ('sari.biz', 'sari.biz@bni.co.id', '$2a$10$e8mockHashPasswordSari12345678901234567890123', 'Sari Kusuma', 'ADMIN_BIZ');

-- SEED DATA: USER_BIOMETRICS
INSERT INTO USER_BIOMETRICS (user_id, device_id, public_key, is_active, last_used_at)
VALUES (1, 'device-ios-dimas-001', 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA_MOCK_PUBKEY_DIMAS', 'Y', SYSTIMESTAMP);

INSERT INTO USER_BIOMETRICS (user_id, device_id, public_key, is_active, last_used_at)
VALUES (2, 'device-android-ratna-001', 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA_MOCK_PUBKEY_RATNA', 'Y', SYSTIMESTAMP);

-- SEED DATA: REFRESH_TOKENS
INSERT INTO REFRESH_TOKENS (user_id, admin_id, token_hash, device_info, expires_at)
VALUES (1, NULL, 'sha256_mock_customer_rt_001', 'wondr-iOS/17.4 (iPhone 15)', SYSTIMESTAMP + INTERVAL '7' DAY);

INSERT INTO REFRESH_TOKENS (user_id, admin_id, token_hash, device_info, expires_at)
VALUES (NULL, 1, 'sha256_mock_admin_rt_001', 'Chrome/130.0 (BNI Ops Portal)', SYSTIMESTAMP + INTERVAL '1' DAY);

-- SEED DATA: ACCOUNTS
INSERT INTO ACCOUNTS (user_id, account_number, account_type, balance)
VALUES (1, '0987654321', 'BNI TAPLUS MUDA', 8500000.00);

INSERT INTO ACCOUNTS (user_id, account_number, account_type, balance)
VALUES (2, '0123456789', 'BNI TAPLUS BISNIS', 18250000.00);

-- SEED DATA: BILLERS (Fixed valid regexes for PLN & Indihome)
INSERT INTO BILLERS (biller_code, display_name, category, billing_nature, fixed_amount, bni_fee, merchant_fee, regex_validator, endpoint_url)
VALUES ('SPOTIFY_PREM', 'Spotify Premium', 'STREAMING', 'FIXED', 54990.00, 1500.00, 0.00, '^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$', 'https://api.partner.mock/v1/spotify/charge');

INSERT INTO BILLERS (biller_code, display_name, category, billing_nature, fixed_amount, bni_fee, merchant_fee, regex_validator, endpoint_url)
VALUES ('NETFLIX_STD', 'Netflix Standard', 'STREAMING', 'FIXED', 186000.00, 2000.00, 0.00, '^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$', 'https://api.partner.mock/v1/netflix/charge');

INSERT INTO BILLERS (biller_code, display_name, category, billing_nature, fixed_amount, bni_fee, merchant_fee, regex_validator, endpoint_url)
VALUES ('PLN_POST', 'PLN Pascabayar', 'UTILITIES', 'DYNAMIC', 0.00, 2500.00, 1000.00, '^[0-9]{11,12}$', 'https://api.partner.mock/v1/pln/inquiry');

INSERT INTO BILLERS (biller_code, display_name, category, billing_nature, fixed_amount, bni_fee, merchant_fee, regex_validator, endpoint_url)
VALUES ('TELKOM_INDI', 'Indihome Fiber', 'TELCO', 'DYNAMIC', 0.00, 2500.00, 1500.00, '^[0-9]{12}$', 'https://api.partner.mock/v1/indihome/inquiry');

-- SEED DATA: NOTIFICATION_PREFERENCES
INSERT INTO NOTIFICATION_PREFERENCES (user_id, days_before, is_enabled, alert_on_price_hike)
VALUES (1, 3, 'Y', 'Y');

INSERT INTO NOTIFICATION_PREFERENCES (user_id, days_before, is_enabled, alert_on_price_hike)
VALUES (2, 2, 'Y', 'Y');

-- SEED DATA: NOTIFICATIONS (Sample Customer & Admin Inbox Entries)
INSERT INTO NOTIFICATIONS (user_id, admin_id, category, event_type, title, body, reference_type, reference_id, metadata_json, channel, delivery_status, is_read, dedup_key)
VALUES (1, NULL, 'SUBSCRIPTION', 'MANDATE_REMINDER', 'Pengingat debet: Netflix Standard', 'Autodebet Netflix Standard dijalankan 3 hari lagi. Pastikan saldo cukup, ya.', 'MANDATE', '2', '{"estimatedAmount":"186000.00","bniFee":"2000.00","totalEstimated":"188000.00","daysBefore":3,"actions":["PAUSE_MANDATE","CANCEL_MANDATE"],"billerName":"Netflix Standard","dueDate":"2026-12-28"}', 'BOTH', 'SENT', 'N', 'seed-ntf-cust-m2-2026-11');

INSERT INTO NOTIFICATIONS (user_id, admin_id, category, event_type, title, body, reference_type, reference_id, metadata_json, channel, delivery_status, is_read, dedup_key)
VALUES (NULL, 1, 'OPERATIONS', 'RETRY_QUEUE_ALERT', 'Direct API Timeout Queued for Retry', 'Transaction #2 for PLN Pascabayar timed out (504) and moved to RETRY_QUEUE.', 'TRANSACTION', '2', '{"responseCode":"504","billerCode":"PLN_POST","retryCount":1}', 'IN_APP', 'SENT', 'N', 'seed-ntf-admin-tx2-2026-11');

-- SEED DATA: USER_DEVICE_TOKENS (Sample Expo Push Tokens for iOS & Android)
INSERT INTO USER_DEVICE_TOKENS (user_id, device_id, expo_push_token, platform, device_name, is_active, last_used_at)
VALUES (1, 'device-ios-dimas-001', 'ExponentPushToken[mockDimasIosToken0001]', 'IOS', 'iPhone 15', 'Y', SYSTIMESTAMP);

INSERT INTO USER_DEVICE_TOKENS (user_id, device_id, expo_push_token, platform, device_name, is_active, last_used_at)
VALUES (2, 'device-android-ratna-001', 'ExponentPushToken[mockRatnaAndroidToken0002]', 'ANDROID', 'Samsung Galaxy S24', 'Y', SYSTIMESTAMP);

-- SEED DATA: SUBSCRIPTION_MANDATES
INSERT INTO SUBSCRIPTION_MANDATES (user_id, account_id, biller_id, customer_ref_number, billing_cycle_day, biometric_token, is_biometric_verified, status, last_detected_amount)
VALUES (1, 1, 1, 'dimas.aditya@gmail.com', 25, 'BIO-TOK-987123-XF9', 'Y', 'ACTIVE', 54990.00);

INSERT INTO SUBSCRIPTION_MANDATES (user_id, account_id, biller_id, customer_ref_number, billing_cycle_day, biometric_token, is_biometric_verified, status, last_detected_amount)
VALUES (1, 1, 2, 'dimas.aditya@gmail.com', 28, 'BIO-TOK-456789-QA2', 'Y', 'ACTIVE', 186000.00);

INSERT INTO SUBSCRIPTION_MANDATES (user_id, account_id, biller_id, customer_ref_number, billing_cycle_day, biometric_token, is_biometric_verified, status, last_detected_amount)
VALUES (2, 2, 3, '512345678901', 20, 'BIO-TOK-112233-MM1', 'Y', 'ACTIVE', 1850000.00);

-- SEED DATA: TRANSACTION_LOGS (Sample history + retry queue for Ops/Biz testing)
INSERT INTO TRANSACTION_LOGS (mandate_id, amount, fee_amount, total_debited, status, response_code, failure_reason, retry_count, idempotency_key, executed_at)
VALUES (1, 54990.00, 1500.00, 56490.00, 'SUCCESS', '200', NULL, 0, 'seed-subsync-m1-2026-11', SYSTIMESTAMP - INTERVAL '7' DAY);

INSERT INTO TRANSACTION_LOGS (mandate_id, amount, fee_amount, total_debited, status, response_code, failure_reason, retry_count, idempotency_key, executed_at)
VALUES (3, 1850000.00, 2500.00, 1852500.00, 'RETRY_QUEUE', '504', 'Partner Direct API Gateway Timeout', 1, 'seed-subsync-m3-2026-11', SYSTIMESTAMP - INTERVAL '1' DAY);

COMMIT;
```

> **Note on `/db/seeds/` TypeScript Seeder:** In Node.js, generate real BCrypt hashes (`bcrypt.hash('Password123!', 10)`) for the seed users so local login tests work out of the box, and make the seeder idempotent (`MERGE` or check-before-insert by `email`/`biller_code`/`idempotency_key`).

---

## 7. Core Operational SQL Queries (Backend Reference)

### 7.1 Scheduler: Flexible Notification Matching (`05:00 WIB`)
Matches active mandates whose billing day equals the day of month for `(today + days_before)` (with month-end clamping handled in application/SQL logic when `billing_cycle_day > lastDayOfTargetMonth`):

```sql
SELECT
    u.user_id,
    u.full_name,
    u.phone_number,
    m.mandate_id,
    b.biller_id,
    b.display_name AS biller_name,
    b.billing_nature,
    b.fixed_amount,
    b.bni_fee,
    b.endpoint_url,
    m.customer_ref_number,
    m.billing_cycle_day,
    m.last_detected_amount,
    np.days_before,
    np.alert_on_price_hike,
    a.balance AS current_balance
FROM SUBSCRIPTION_MANDATES m
JOIN USERS u ON m.user_id = u.user_id
JOIN ACCOUNTS a ON m.account_id = a.account_id
JOIN BILLERS b ON m.biller_id = b.biller_id
JOIN NOTIFICATION_PREFERENCES np ON u.user_id = np.user_id
WHERE m.status = 'ACTIVE'
  AND b.status = 'ACTIVE'
  AND np.is_enabled = 'Y'
  AND (
      m.billing_cycle_day = EXTRACT(DAY FROM (TRUNC(SYSDATE) + np.days_before))
      OR (
          EXTRACT(DAY FROM (TRUNC(SYSDATE) + np.days_before)) = EXTRACT(DAY FROM LAST_DAY(TRUNC(SYSDATE) + np.days_before))
          AND m.billing_cycle_day > EXTRACT(DAY FROM LAST_DAY(TRUNC(SYSDATE) + np.days_before))
      )
  );
```

### 7.2 Scheduler: Day-H Automated Direct Debit Runner
Fetches eligible active mandates due today. Explicitly filters `b.status = 'ACTIVE'` (respecting the `MAINTENANCE` circuit breaker) and `a.status = 'ACTIVE'`:

```sql
SELECT
    m.mandate_id,
    m.user_id,
    m.account_id,
    a.account_number,
    a.balance AS current_balance,
    b.biller_id,
    b.biller_code,
    b.billing_nature,
    b.fixed_amount,
    b.bni_fee,
    b.endpoint_url,
    m.customer_ref_number,
    m.biometric_token
FROM SUBSCRIPTION_MANDATES m
JOIN ACCOUNTS a ON m.account_id = a.account_id
JOIN BILLERS b ON m.biller_id = b.biller_id
WHERE m.status = 'ACTIVE'
  AND m.is_biometric_verified = 'Y'
  AND b.status = 'ACTIVE'
  AND a.status = 'ACTIVE'
  AND (
      m.billing_cycle_day = EXTRACT(DAY FROM TRUNC(SYSDATE))
      OR (
          EXTRACT(DAY FROM TRUNC(SYSDATE)) = EXTRACT(DAY FROM LAST_DAY(TRUNC(SYSDATE)))
          AND m.billing_cycle_day > EXTRACT(DAY FROM LAST_DAY(TRUNC(SYSDATE)))
      )
  );
```

### 7.3 Admin Dashboard: Biller Performance & Fee-Based Income (FBI)
Aggregates transaction volume and BNI Fee-Based Income per biller and category:

```sql
SELECT
    b.biller_id,
    b.biller_code,
    b.category,
    b.display_name AS biller_name,
    COUNT(t.transaction_id) AS total_transactions,
    SUM(CASE WHEN t.status = 'SUCCESS' THEN 1 ELSE 0 END) AS successful_debits,
    SUM(CASE WHEN t.status = 'FAILED' THEN 1 ELSE 0 END) AS failed_debits,
    SUM(CASE WHEN t.status = 'RETRY_QUEUE' THEN 1 ELSE 0 END) AS retry_queue_debits,
    NVL(SUM(CASE WHEN t.status = 'SUCCESS' THEN t.amount ELSE 0 END), 0) AS total_volume_rupiah,
    NVL(SUM(CASE WHEN t.status = 'SUCCESS' THEN t.fee_amount ELSE 0 END), 0) AS bni_fee_based_income
FROM BILLERS b
LEFT JOIN SUBSCRIPTION_MANDATES m ON b.biller_id = m.biller_id
LEFT JOIN TRANSACTION_LOGS t ON m.mandate_id = t.mandate_id
GROUP BY b.biller_id, b.biller_code, b.category, b.display_name
ORDER BY bni_fee_based_income DESC;
```
