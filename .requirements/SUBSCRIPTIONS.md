# FEATURE GUIDE: SUBSCRIPTIONS & BIOMETRIC MANDATE HUB (`SUBSCRIPTIONS`)

> **Module:** `MOD-04: Subscription & Mandate Hub`  
> **Feature IDs:** `FT-MND-01`, `FT-MND-02`, `FT-MND-03`  
> **Backlog IDs:** `PB-MND-01`, `PB-MND-02`, `PB-MND-03`, `PB-MND-04`  
> **Target Frontends:** `wondr by BNI` Mobile App (React Native)

---

## 1. Feature Overview & Linked Requirements

The `subscriptions` module manages the full lifecycle of customer auto-debit mandates (`SUBSCRIPTION_MANDATES`):
1. **One-Time Initial Biometric Mandate Registration (`FT-MND-01`):** Customer selects a biller, enters & validates their `customerRefNumber`, chooses an active BNI funding account and monthly `billingCycleDay` (1–31), and performs a **one-time biometric verification** (Fingerprint / FaceID). The backend verifies the cryptographic signature via `AuthService`, stores a SHA-256 `biometric_token`, and marks `is_biometric_verified = 'Y'`. Subsequent monthly debits execute automatically with zero biometric prompts.
2. **Unified Subscription & Utility Calendar View (`FT-MND-02`):** Aggregates all active/paused mandates into a monthly timeline for `YYYY-MM`, normalizing month-end billing days (29/30/31), computing exact monthly commitment totals via `decimal.js`, and surfacing upcoming charge & price-hike details.
3. **One-Tap Mandate Control (`FT-MND-03`):** Instant state transitions to `PAUSED`, `ACTIVE` (resume), or `TERMINATED` (permanent cancellation) with immediate effect on the next scheduler cycle.

---

## 2. Module File Structure

```text
src/subscriptions/
├── subscriptions.route.ts       # /api/v1/subscriptions routes (CUSTOMER only)
├── subscriptions.controller.ts  # HTTP extraction -> SubscriptionsService -> sendSuccess()
├── subscriptions.service.ts     # Mandate registration, biometric binding, calendar builder, pause/resume/cancel
└── subscriptions.model.ts       # TypeORM SubscriptionMandateEntity, Zod schemas, Calendar & Mandate DTOs
```

Dependencies:
- `AuthService` (`verifyBiometricAssertion` / signature check against `USER_BIOMETRICS`)
- `AccountsService` (verify account ownership and `ACTIVE` status)
- `BillersService` (verify biller is `ACTIVE`, check `regexValidator`, fetch initial `fixedAmount` or inquiry amount)
- `Money` (`decimal.js` for monthly commitment sums and `lastDetectedAmount`)

---

## 3. Database Entities & Constraints Involved

### Table: `SUBSCRIPTION_MANDATES`
| Column | Oracle Type | Transformer / Constraint | Notes |
| :--- | :--- | :--- | :--- |
| `MANDATE_ID` | `NUMBER(10)` | `PK`, `IDENTITY` | Surrogate mandate ID |
| `USER_ID` | `NUMBER(10)` | `FK -> USERS(USER_ID)` | Owning customer |
| `ACCOUNT_ID` | `NUMBER(10)` | `FK -> ACCOUNTS(ACCOUNT_ID)` | Funding BNI account |
| `BILLER_ID` | `NUMBER(10)` | `FK -> BILLERS(BILLER_ID)` | Partner biller |
| `CUSTOMER_REF_NUMBER` | `VARCHAR2(100)` | `NOT NULL` | Email / meter number / subscriber ID |
| `BILLING_CYCLE_DAY` | `NUMBER(2)` | `CHECK (1..31)` | Preferred monthly debit date |
| `BIOMETRIC_TOKEN` | `VARCHAR2(100)` | `NOT NULL` | SHA-256 hex digest (`64` chars) of initial biometric consent payload |
| `IS_BIOMETRIC_VERIFIED` | `CHAR(1)` | `oracleBooleanTransformer`, `CHECK ('Y','N')` | Must be `'Y'` on registration |
| `STATUS` | `VARCHAR2(15)` | `CHECK ('ACTIVE','PAUSED','TERMINATED')` | Mandate lifecycle status |
| `LAST_DETECTED_AMOUNT` | `NUMBER(15, 2)` | `decimalTransformer`, `DEFAULT 0.00` | Initial/last debited bill amount |
| `PRICE_HIKE_AMOUNT` | `NUMBER(15, 2)` | `decimalTransformer`, `NULL` | Persisted upcoming amount when price hike (>20%) is detected (`BE-06`) |
| `PRICE_HIKE_DETECTED_AT` | `TIMESTAMP` | `NULL` | Timestamp when active price hike was first detected |
| `PRICE_HIKE_ACK_AT` | `TIMESTAMP` | `NULL` | Timestamp when customer acknowledged the price hike ("Tetap Lanjutkan") |
| `CREATED_AT` | `TIMESTAMP` | `DEFAULT SYSTIMESTAMP` | Creation timestamp |

- **Unique Constraint (`uq_user_biller_ref`):** `UNIQUE (USER_ID, BILLER_ID, CUSTOMER_REF_NUMBER)`.

### Table: `MANUAL_REMINDERS` (`BE-13`)
| Column | Oracle Type | Transformer / Constraint | Notes |
| :--- | :--- | :--- | :--- |
| `REMINDER_ID` | `NUMBER(10)` | `PK`, `IDENTITY` | Surrogate manual reminder ID |
| `USER_ID` | `NUMBER(10)` | `FK -> USERS(USER_ID)` | Owning customer |
| `BILLER_ID` | `NUMBER(10)` | `FK -> BILLERS(BILLER_ID)` | Referenced biller (`MAINTENANCE` permitted) |
| `CUSTOMER_REF_NUMBER` | `VARCHAR2(100)` | `NOT NULL` | Validated subscriber reference ID |
| `DUE_DAY` | `NUMBER(2)` | `CHECK (1..31)` | Monthly reminder due day |
| `STATUS` | `VARCHAR2(12)` | `CHECK ('ACTIVE','CANCELLED')` | Soft-delete / auto-cancel status |
| `CREATED_AT` | `TIMESTAMP` | `DEFAULT SYSTIMESTAMP` | Creation timestamp |

---

## 4. API Endpoints Specification

Base Prefix: `/api/v1/subscriptions` *(Canonical route for Journey Map `/api/v1/mandates/register` & `/api/v1/subscriptions/calendar`)* — All routes require `authenticate` + `requireCustomer`.

| Method | Path | Description |
| :--- | :--- | :--- |
| `POST` | `/api/v1/subscriptions` | Register new auto-debit mandate with one-time biometric verification (`FT-MND-01`) |
| `GET` | `/api/v1/subscriptions` | List customer's mandates (`mandateNumber`, `priceHike`, filter by `status`, `category`) |
| `GET` | `/api/v1/subscriptions/calendar` | Unified monthly calendar view (`?month=YYYY-MM`) with `totalPaid`, `totalUpcoming`, integer `paidPercent`, `previousMonthTotal`, `deltaFromPreviousMonth`, `fundingSummary`, and item `paymentStatus` / `priceHike` (`FT-MND-02`, `BE-08`) |
| `POST` | `/api/v1/subscriptions/manual-reminders` | Save manual pay reminder when biller is unreachable/`MAINTENANCE` (`BE-13`) |
| `GET` | `/api/v1/subscriptions/manual-reminders` | List customer's `ACTIVE` manual reminders (`BE-13`) |
| `DELETE` | `/api/v1/subscriptions/manual-reminders/:reminderId` | Soft-cancel an owned manual reminder (`status: 'CANCELLED'`, `BE-13`) |
| `GET` | `/api/v1/subscriptions/:mandateId` | Get mandate detail with biller, account, `recentTransactions` (`referenceNumber`, `failureCode`), and 6-month `amountHistory` (`BE-07`) |
| `PATCH` | `/api/v1/subscriptions/:mandateId/status` | Pause, Resume, or Terminate mandate (`FT-MND-03`) |
| `POST` | `/api/v1/subscriptions/:mandateId/price-hike/acknowledge` | Customer confirms active price hike ("Tetap Lanjutkan"), promoting `priceHikeAmount` to `lastDetectedAmount` (`BE-06`; `409 PRICE_HIKE_NOT_ACTIVE` if none) |

> [!IMPORTANT]
> Register `/calendar` and `/manual-reminders*` strictly **before** parameterized `/:mandateId` in `subscriptions.route.ts`.

### 4.1 `POST /api/v1/subscriptions` (One-Time Biometric Mandate Binding)
- **Request Body (Zod):**
  ```ts
  z.object({
    accountId: z.number().int().positive(),
    billerId: z.number().int().positive(),
    customerRefNumber: z.string().trim().min(1).max(100),
    billingCycleDay: z.number().int().min(1).max(31),
    biometricAuth: z.object({
      deviceId: z.string().min(3).max(100),
      challenge: z.string().min(16),
      signature: z.string().min(16),
    }),
  })
  ```
- **Success Response (`201 Created`):**
  ```json
  {
    "success": true,
    "message": "Subscription mandate registered with biometric consent",
    "data": {
      "mandateId": 4,
      "mandateNumber": "MDT-20261202-0004",
      "accountId": 1,
      "billerId": 1,
      "billerName": "Spotify Premium",
      "category": "STREAMING",
      "customerRefNumber": "dimas.aditya@gmail.com",
      "billingCycleDay": 25,
      "isBiometricVerified": true,
      "status": "ACTIVE",
      "lastDetectedAmount": "54990.00",
      "bniFee": "1500.00",
      "estimatedTotal": "56490.00",
      "priceHike": null,
      "createdAt": "2026-12-02T02:15:00.000Z"
    }
  }
  ```
  *(Security Note: Never return raw `biometricToken` or `signature` to non-audit client lists if unnecessary, or return masked/prefix only.)*

### 4.2 `GET /api/v1/subscriptions/calendar?month=YYYY-MM`
- **Query Params (Zod):**
  ```ts
  z.object({
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(), // defaults to current WIB YYYY-MM
  })
  ```
- **Success Response (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Subscription calendar retrieved",
    "data": {
      "month": "2026-02",
      "currency": "IDR",
      "totalEstimatedCommitment": "240990.00",
      "totalEstimatedFees": "3500.00",
      "totalEstimatedWithFees": "244490.00",
      "totalPaid": "56490.00",
      "totalUpcoming": "188000.00",
      "paidPercent": 23,
      "previousMonthTotal": "56490.00",
      "deltaFromPreviousMonth": "188000.00",
      "fundingSummary": {
        "accountId": 1,
        "accountNumber": "0987654321",
        "accountType": "BNI TAPLUS MUDA",
        "balance": "8500000.00",
        "isSufficient": true,
        "shortfall": "0.00"
      },
      "activeCount": 2,
      "items": [
        {
          "mandateId": 1,
          "billerId": 1,
          "billerCode": "SPOTIFY_PREM",
          "displayName": "Spotify Premium",
          "category": "STREAMING",
          "billingNature": "FIXED",
          "billingCycleDay": 25,
          "effectiveDueDate": "2026-02-25",
          "estimatedAmount": "54990.00",
          "bniFee": "1500.00",
          "estimatedTotal": "56490.00",
          "status": "ACTIVE",
          "paymentStatus": "PAID",
          "transactionId": 101,
          "priceHike": null
        },
        {
          "mandateId": 2,
          "billerId": 2,
          "billerCode": "NETFLIX_STD",
          "displayName": "Netflix Standard",
          "category": "STREAMING",
          "billingNature": "FIXED",
          "billingCycleDay": 31,
          "effectiveDueDate": "2026-02-28",
          "estimatedAmount": "186000.00",
          "bniFee": "2000.00",
          "estimatedTotal": "188000.00",
          "status": "ACTIVE",
          "paymentStatus": "UPCOMING",
          "transactionId": null,
          "priceHike": null
        }
      ]
    }
  }
  ```

### 4.3 `PATCH /api/v1/subscriptions/:mandateId/status`
- **Request Body (Zod):**
  ```ts
  z.object({
    status: z.enum(['ACTIVE', 'PAUSED', 'TERMINATED']),
    reason: z.string().max(200).optional(),
  })
  ```
- **State Machine Rules:**
  - `ACTIVE -> PAUSED`: Allowed
  - `PAUSED -> ACTIVE`: Allowed (provided biller is not `INACTIVE`)
  - `ACTIVE | PAUSED -> TERMINATED`: Allowed (permanent)
  - `TERMINATED -> ACTIVE | PAUSED`: **Rejected (`409 MANDATE_TERMINATED_IRREVERSIBLE`)** — customer must register a new mandate with fresh biometric consent.

---

## 5. Business Rules & Core Service Flow

### 5.1 Mandate Registration Flow (`POST /api/v1/subscriptions`)
1. Verify `accountId` belongs to `req.auth.sub` and `account.status === 'ACTIVE'` via `AccountsService`.
2. Fetch `biller` via `BillersService`:
   - Reject `503 BILLER_IN_MAINTENANCE` if `status === 'MAINTENANCE'`.
   - Reject `400 BILLER_INACTIVE` if `status === 'INACTIVE'`.
3. Validate `customerRefNumber` against `biller.regexValidator` (`400 INVALID_CUSTOMER_REF` on mismatch).
4. Verify no conflicting `ACTIVE`/`PAUSED` mandate exists for `(userId, billerId, customerRefNumber)` (`409 MANDATE_ALREADY_EXISTS`).
5. Call `AuthService.verifyBiometricChallengeAndSignature(userId, biometricAuth)`:
   - Rejects `401 INVALID_BIOMETRIC_SIGNATURE` if device key inactive, challenge expired, or cryptographic signature invalid.
6. Compute `biometricToken = sha256("${userId}:${billerId}:${customerRefNumber}:${biometricAuth.challenge}:${timestamp}")` (64-char hex fits `VARCHAR2(100)`).
7. Determine initial `lastDetectedAmount`:
   - If `FIXED`, use `biller.fixedAmount`.
   - If `DYNAMIC`, optionally run inquiry or default to `"0.00"` until first inquiry/debit.
8. Insert `SUBSCRIPTION_MANDATES` with `isBiometricVerified = true`, `status = 'ACTIVE'`.

### 5.2 Month-End Clamping & Decimal Totals in Calendar
- For any `month` (`YYYY-MM`), `lastDayOfMonth = new Date(year, month, 0).getDate()`.
- `effectiveDueDay = Math.min(mandate.billingCycleDay, lastDayOfMonth)`.
- Sum `totalEstimatedCommitment`, `totalEstimatedFees`, and `totalEstimatedWithFees` across `ACTIVE` mandates strictly using `Money.sum(...)` (`decimal.js`). Exclude `PAUSED` and `TERMINATED` mandates from active monthly commitment totals (return them separately or annotate clearly).

---

## 6. Frontend Connection Guide

### Mobile App (`wondr by BNI` - React Native)
- **Registration Wizard (`PB-MND-01`, `PB-MND-02`):**
  1. Call `GET /api/v1/accounts/me?status=ACTIVE` to pick funding account.
  2. Call `POST /api/v1/billers/:billerId/inquiry` to validate ID and show amount/fees.
  3. Call `POST /api/v1/auth/biometrics/challenge` -> trigger `react-native-biometrics` Fingerprint/FaceID prompt -> send `{ accountId, billerId, customerRefNumber, billingCycleDay, biometricAuth }` to `POST /api/v1/subscriptions`.
- **Calendar Screen (`PB-MND-03`):** Call `GET /api/v1/subscriptions/calendar?month=YYYY-MM`; color-code dots by `category` (`STREAMING`, `UTILITIES`, `SAAS`, `TELCO`) and render `totalEstimatedWithFees`.
- **One-Tap Actions (`PB-MND-04`):** Buttons for **Pause** (`{ status: 'PAUSED' }`), **Resume** (`{ status: 'ACTIVE' }`), and **Cancel** (`{ status: 'TERMINATED' }`) call `PATCH /api/v1/subscriptions/:mandateId/status`.

---

## 7. How to Test (`Jest` + `Supertest`)

### Test Files
- `test/unit/subscriptions.service.test.ts` — Month-end calendar clamping (Feb 28 vs leap Feb 29 vs Apr 30), state machine transitions, `decimal.js` commitment sums.
- `test/integration/subscriptions.integration.test.ts` — Full HTTP biometric registration, duplicate mandate conflict, maintenance blocking, calendar & pause/cancel endpoints.

### Required Test Case Matrix

| Test ID | Traces To | Scenario | Expected Outcome |
| :--- | :--- | :--- | :--- |
| `TC-MND-01` | `FT-MND-01` | Register mandate with valid account, active biller, valid ref regex, and valid RSA/ECDSA biometric signature | `201 Created`, `isBiometricVerified: true`, `biometricToken` saved (64-char SHA-256), `status: 'ACTIVE'` |
| `TC-MND-02` | `FT-MND-01` | Register mandate with invalid biometric signature or expired challenge | `401 INVALID_BIOMETRIC_SIGNATURE`, no mandate persisted |
| `TC-MND-03` | `FT-MND-01` | Register mandate when biller status is `MAINTENANCE` | `503 BILLER_IN_MAINTENANCE` |
| `TC-MND-04` | `FT-MND-01` | Register duplicate mandate (`userId`, `billerId`, `customerRefNumber`) | `409 MANDATE_ALREADY_EXISTS` |
| `TC-MND-05` | `FT-MND-01` | Register mandate using another customer's `accountId` or `DORMANT` account | `404 ACCOUNT_NOT_FOUND` / `422 ACCOUNT_NOT_ACTIVE` |
| `TC-MND-06` | `FT-MND-02` | Call `GET /api/v1/subscriptions/calendar?month=2026-02` with mandate on `billingCycleDay: 31` | `200 OK`, `effectiveDueDate: "2026-02-28"`, exact `decimal.js` string totals |
| `TC-MND-07` | `FT-MND-03` | Pause (`ACTIVE -> PAUSED`), Resume (`PAUSED -> ACTIVE`), Cancel (`-> TERMINATED`), then attempt Resume (`TERMINATED -> ACTIVE`) | First 3 return `200 OK`; final attempt returns `409 MANDATE_TERMINATED_IRREVERSIBLE` |
