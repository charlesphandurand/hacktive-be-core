# QA Automation Test Case Specification — Subscriptions & Biometric Mandate Hub (`SUBSCRIPTIONS`)

> **Module:** `MOD-04: Subscription & Mandate Hub`  
> **Feature IDs:** `FT-MND-01`, `FT-MND-02`, `FT-MND-03`  
> **Backlog IDs:** `PB-MND-01`, `PB-MND-02`, `PB-MND-03`, `PB-MND-04`  
> **Service:** `wondr-subsync-core-be` (`/api/v1/subscriptions`)  
> **Target Consumers:** `wondr by BNI` Mobile App (React Native)  
> **Authoritative Sources:** `.requirements/SUBSCRIPTIONS.md`, `.requirements/CODING_RULES.md`, `.requirements/DATABASE_SCHEMA.md`, `.requirements/AUTH.md`, `.requirements/ACCOUNTS.md`, `.requirements/BILLERS.md`, `src/subscriptions/subscriptions.model.ts`, `src/auth/auth.service.ts`, `src/accounts/accounts.service.ts`, `src/billers/billers.service.ts`, `src/routes.ts`, `src/app.ts`, `db/migrations/1733300000000-RemoveZombieInactivityTracking.ts`, `db/seeds/seed.ts`

---

## 1. Document Control & QA Scope

### 1.1 Implementation Readiness & Schema Alignment Note
As of document creation, `src/subscriptions/subscriptions.model.ts` (`SubscriptionMandateEntity`, `MandateStatus`), cross-module dependencies (`AuthService.verifyBiometricChallengeAndSignature`, `AccountsService.assertActiveCustomerAccount`, `BillersService.validateBillerForMandate`), and foundation middlewares exist in the repository. `src/subscriptions/subscriptions.route.ts`, `src/subscriptions/subscriptions.controller.ts`, and `src/subscriptions/subscriptions.service.ts` are not yet implemented, and `src/routes.ts` currently mounts a placeholder guard:
`apiV1Router.use('/subscriptions', authenticate, requireCustomer, notImplementedHandler);` (returning `401` when unauthenticated, `403 FORBIDDEN` for Admin tokens, and `501 NOT_IMPLEMENTED` for authenticated customers).

> **Zombie Inactivity Scope Alignment:** Per migration `1733300000000-RemoveZombieInactivityTracking.ts`, `src/subscriptions/subscriptions.model.ts`, and `.requirements/SUBSCRIPTIONS.md`, legacy Zombie Subscription columns (`LAST_ACTIVITY_DATE`, `IS_INACTIVITY_FLAGGED`), endpoints (`GET /inactivity`, `POST /:mandateId/activity`), and `TC-MND-08` have been **removed** from the specification and entity model.

### 1.2 Endpoints & Service Contracts in Scope (`/api/v1/subscriptions` — `authenticate` + `requireCustomer`)

| # | Method | Path | Auth / Actor | Feature / Requirement |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `POST` | `/api/v1/subscriptions` | `CUSTOMER` | `FT-MND-01`, `PB-MND-01`–`02` (Register auto-debit mandate with one-time RSA/ECDSA biometric verification) |
| 2 | `GET` | `/api/v1/subscriptions` | `CUSTOMER` | `FT-MND-02` (List customer's mandates filtered optionally by `status` and `category`) |
| 3 | `GET` | `/api/v1/subscriptions/calendar` | `CUSTOMER` | `FT-MND-02`, `PB-MND-03` (Unified monthly timeline `?month=YYYY-MM`, month-end clamping, `decimal.js` totals) |
| 4 | `GET` | `/api/v1/subscriptions/:mandateId` | `CUSTOMER` | `FT-MND-02` (Single mandate detail with biller, account, and recent `TRANSACTION_LOGS`, ownership enforced) |
| 5 | `PATCH` | `/api/v1/subscriptions/:mandateId/status` | `CUSTOMER` | `FT-MND-03`, `PB-MND-04` (Pause, Resume, or Terminate mandate; `TERMINATED` is irreversible) |

### 1.3 Standard Test Environment & Quality Gates
- **Environment Guards (`test/setup.ts`):** `NODE_ENV=test`, `SCHEDULER_ENABLED=false`, `DIRECT_API_MOCK_MODE=true`, `TZ=Asia/Jakarta`.
- **Money Precision Mandate (`CODING_RULES.md` §5 & §10.4):** All monetary outputs (`lastDetectedAmount`, `bniFee`, `estimatedAmount`, `estimatedTotal`, `totalEstimatedCommitment`, `totalEstimatedFees`, `totalEstimatedWithFees`) MUST be computed via `Money` (`decimal.js`) and serialized as fixed 2-decimal strings (`"54990.00"`).
- **Coverage Gate:** `>= 85%` branch and line coverage on `src/subscriptions/subscriptions.service.ts` and `100%` of `SUBSCRIPTIONS.md` matrix items (`TC-MND-01`–`TC-MND-07`).
- **Postman Collection Parity (`CODING_RULES.md` §10.1):** Synchronize `Subscriptions` folder (5 requests) in `postman/wondr-subsync.postman_collection.json`.

### 1.4 Seed & Synthetic Test Fixtures

| Fixture ID | Owner (`USER_ID`) | Account (`ACCOUNT_ID`) | Biller (`BILLER_ID`) | `customerRefNumber` | `billingCycleDay` | `status` | `lastDetectedAmount` | Purpose |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `FIX-MND-DIMAS-SPOTIFY` | `1` (`Dimas`) | `1` (`0987654321`) | `1` (`SPOTIFY_PREM`, `FIXED`) | `dimas.aditya@gmail.com` | `25` | `ACTIVE` | `"54990.00"` | Seeded active mandate + `SUCCESS` tx |
| `FIX-MND-DIMAS-NETFLIX` | `1` (`Dimas`) | `1` (`0987654321`) | `2` (`NETFLIX_STD`, `FIXED`) | `dimas.aditya@gmail.com` | `31` | `ACTIVE` | `"186000.00"` | Month-end clamping (`31` -> Feb `28`/`29`) |
| `FIX-MND-RATNA-PLN` | `2` (`Ratna`) | `2` (`0123456789`) | `3` (`PLN_POST`, `DYNAMIC`) | `512345678901` | `20` | `ACTIVE` | `"1850000.00"` | Cross-customer isolation + `RETRY_QUEUE` tx |
| `FIX-MND-DIMAS-PAUSED` | `1` (`Dimas`) | `1` (`0987654321`) | `5` (`NOTION_PRO`, `FIXED`) | `dimas-ws` | `15` | `PAUSED` | `"150000.00"` | Excluded from calendar active totals + resume target |
| `FIX-MND-DIMAS-TERM` | `1` (`Dimas`) | `1` (`0987654321`) | `4` (`TELKOM_INDI`, `DYNAMIC`) | `123456789012` | `10` | `TERMINATED` | `"425000.00"` | Irreversible state test + re-registration tuple |
| `FIX-MND-DIMAS-INACT-BIL` | `1` (`Dimas`) | `1` (`0987654321`) | `7` (`LEGACY_TV`, `INACTIVE`) | `12345678` | `12` | `PAUSED` | `"99000.00"` | `PAUSED -> ACTIVE` blocked when biller `INACTIVE` |

---

## 2. Requirements Audit — Strict QA Spec Gaps, Ambiguities & Risk Register

| Gap ID | Severity | Area / File | Finding & Ambiguity | QA Recommended Resolution / Contract |
| :--- | :--- | :--- | :--- | :--- |
| `GAP-MND-01` | **High** | `AuthService.verifyBiometricChallengeAndSignature` vs `SUBSCRIPTIONS.md` §5.1 | `SUBSCRIPTIONS.md` §5.1 & `TC-MND-02` expect `401 INVALID_BIOMETRIC_SIGNATURE` for inactive device, expired challenge, or invalid signature. Actual `src/auth/auth.service.ts` throws `404 BIOMETRIC_DEVICE_NOT_FOUND` (inactive/missing device), `401 INVALID_BIOMETRIC_CHALLENGE` (expired/replayed challenge), and `401 INVALID_BIOMETRIC_SIGNATURE` (bad signature). | Tests assert `401` (`INVALID_BIOMETRIC_SIGNATURE` / `INVALID_BIOMETRIC_CHALLENGE`) for signature/challenge failures and `404` / `401` when device is missing/revoked, documenting the exact error codes from `src/auth/auth.service.ts`. |
| `GAP-MND-02` | **High** | `uq_user_biller_ref` vs `TERMINATED` re-registration (`SUBSCRIPTIONS.md` §3) | `SUBSCRIPTION_MANDATES` has `UNIQUE (USER_ID, BILLER_ID, CUSTOMER_REF_NUMBER)`. Rejecting `TERMINATED` duplicates forever prevents customers from re-subscribing after cancelling (`TC-MND-07` explicitly notes "customer must register a new mandate"). | Reject duplicate `ACTIVE` or `PAUSED` tuples with `409 MANDATE_ALREADY_EXISTS`; if an existing row for `(userId, billerId, customerRefNumber)` has `status === 'TERMINATED'`, reactivate/update it in-place inside a transaction with fresh `biometricToken`, `accountId`, `billingCycleDay`, `status = 'ACTIVE'`, and `lastDetectedAmount`. |
| `GAP-MND-03` | **Medium** | Express Route Order (`SUBSCRIPTIONS.md` §4) | `GET /calendar` and `GET /:mandateId` share the same path pattern. Registering `GET /:mandateId` before `GET /calendar` parses `"calendar"` as `:mandateId` (`400 VALIDATION_ERROR`). | Register `router.get('/calendar', ...)` strictly **before** `router.get('/:mandateId', ...)`. |
| `GAP-MND-04` | **High** | `biometricToken` Exposure (`SUBSCRIPTIONS.md` §4.1) | Security note forbids leaking raw `biometricToken` or `signature` to customer client lists while storing the 64-char SHA-256 hex digest in `SUBSCRIPTION_MANDATES.BIOMETRIC_TOKEN`. | Assert `biometricToken` (64-char hex `/^[0-9a-f]{64}$/`) is saved in DB, and assert `data.biometricToken` and `data.signature` are omitted (`undefined`) in customer API responses. |
| `GAP-MND-05` | **High** | Validation Order in `POST /subscriptions` (`SUBSCRIPTIONS.md` §5.1) | `AuthService.verifyBiometricChallengeAndSignature` consumes the single-use challenge immediately. Calling it before account/biller/duplicate checks would waste the challenge on a `409` or `503`. | Strictly execute steps 1–4 (account ownership/status -> biller status/regex -> duplicate conflict) **before** calling `AuthService.verifyBiometricChallengeAndSignature`. |
| `GAP-MND-06` | **Medium** | `PATCH /:mandateId/status` Edge Cases (`SUBSCRIPTIONS.md` §4.3) | Does not specify behavior for same-status no-op (`ACTIVE -> ACTIVE`, `PAUSED -> PAUSED`) or `PAUSED -> ACTIVE` when the biller is `MAINTENANCE` vs `INACTIVE`. | Allow same-status transition idempotently for `ACTIVE`/`PAUSED` (`200 OK`); reject `PAUSED -> ACTIVE` with `400 BILLER_INACTIVE` if biller is `INACTIVE` (and allow `ACTIVE | PAUSED -> TERMINATED` even if biller is `INACTIVE`/`MAINTENANCE`). |
| `GAP-MND-07` | **Medium** | Calendar `DYNAMIC` Amounts & `PAUSED` Totals (`SUBSCRIPTIONS.md` §4.2 & §5.2) | Calendar example shows `FIXED` items; `DYNAMIC` mandates have `biller.fixedAmount = "0.00"` and rely on `mandate.lastDetectedAmount` for estimated amount. | Use `biller.fixedAmount` when `FIXED` and `mandate.lastDetectedAmount` when `DYNAMIC`. Exclude `PAUSED` and `TERMINATED` mandates from `activeCount`, `totalEstimatedCommitment`, `totalEstimatedFees`, and `totalEstimatedWithFees`. |
| `GAP-MND-08` | **Low** | `GET /subscriptions` & `GET /:mandateId` DTOs (`SUBSCRIPTIONS.md` §4) | Query filter Zod (`status`, `category`) and detail recent-transactions limit/formatting are not printed verbatim. | Validate `status` (`ACTIVE\|PAUSED\|TERMINATED`) & `category` (`STREAMING\|UTILITIES\|SAAS\|TELCO`); sort mandates by `mandateId ASC` and recent transactions by `executedAt DESC, transactionId DESC` with 2-decimal money strings. |

---

## 3. Master Traceability Matrix

| Requirement / Matrix ID | Description | Covered Test Case IDs | Automation Layer |
| :--- | :--- | :--- | :--- |
| `TC-MND-01` (`FT-MND-01`) | Register mandate with valid account, active biller, valid ref, RSA/ECDSA signature | `TC-MND-01`, `TC-MND-08`, `TC-MND-09`, `TC-MND-15`, `TC-MND-16`, `TC-MND-17` | Unit + Integration |
| `TC-MND-02` (`FT-MND-01`) | Reject invalid biometric signature, expired/replayed challenge, revoked/wrong device | `TC-MND-02`, `TC-MND-13`, `TC-MND-14` | Unit + Integration |
| `TC-MND-03` (`FT-MND-01`) | Reject registration when biller is `MAINTENANCE` (`503`) or `INACTIVE` (`400`) | `TC-MND-03`, `TC-MND-11`, `TC-MND-12` | Unit + Integration |
| `TC-MND-04` (`FT-MND-01`) | Reject duplicate `ACTIVE`/`PAUSED` mandate (`409`); reactivate `TERMINATED` tuple | `TC-MND-04`, `TC-MND-10` | Unit + Integration |
| `TC-MND-05` (`FT-MND-01`) | Reject non-owned account (`404 ACCOUNT_NOT_FOUND`) & `DORMANT`/`BLOCKED` (`422`) | `TC-MND-05` | Unit + Integration |
| `TC-MND-06` (`FT-MND-02`) | Calendar `YYYY-MM` month-end clamping (`31` -> `28`/`29`/`30`) & `decimal.js` totals | `TC-MND-06`, `TC-MND-26`..`TC-MND-34`, `TC-MND-51` | Unit + Integration |
| `TC-MND-07` (`FT-MND-03`) | State machine `ACTIVE <-> PAUSED -> TERMINATED` & irreversible `409` | `TC-MND-07`, `TC-MND-40`..`TC-MND-46` | Unit + Integration |
| List, Detail & Security | List filters, detail + transactions, RBAC, Oracle constraints, Postman parity | `TC-MND-18`..`TC-MND-25`, `TC-MND-35`..`TC-MND-39`, `TC-MND-47`..`TC-MND-52` | Unit + Integration |

**Total Test Cases:** **52** (`TC-MND-01` through `TC-MND-52`).

---

## 4. RBAC & Access Control Matrix

| Endpoint | Unauthenticated | `CUSTOMER` (Owner) | `CUSTOMER` (Non-Owner) | `ADMIN_OPS` | `ADMIN_BIZ` | `SUPER_ADMIN` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `POST /api/v1/subscriptions` | `401` | `201` (with own `accountId` & device) | `404 ACCOUNT_NOT_FOUND` (foreign `accountId`) | `403 FORBIDDEN` | `403 FORBIDDEN` | `403 FORBIDDEN` |
| `GET /api/v1/subscriptions` | `401` | `200` (own mandates only) | `200` (own mandates only) | `403 FORBIDDEN` | `403 FORBIDDEN` | `403 FORBIDDEN` |
| `GET /api/v1/subscriptions/calendar` | `401` | `200` (own mandates only) | `200` (own mandates only) | `403 FORBIDDEN` | `403 FORBIDDEN` | `403 FORBIDDEN` |
| `GET /api/v1/subscriptions/:mandateId` | `401` | `200` | `404 MANDATE_NOT_FOUND` | `403 FORBIDDEN` | `403 FORBIDDEN` | `403 FORBIDDEN` |
| `PATCH /api/v1/subscriptions/:mandateId/status` | `401` | `200` / `409` | `404 MANDATE_NOT_FOUND` | `403 FORBIDDEN` | `403 FORBIDDEN` | `403 FORBIDDEN` |

---

## 5. Detailed Test Case Suites

---

### Suite 1: One-Time Biometric Mandate Registration (`POST /api/v1/subscriptions`)

#### `TC-MND-01` — Register mandate with valid account, active biller, valid ref regex, and valid RSA-2048 & ECDSA P-256 biometric signature (`SUBSCRIPTIONS.md` Matrix `TC-MND-01`)
- **Priority:** `P0` | **Type:** Functional / E2E Crypto | **Traces To:** `FT-MND-01`, `TC-MND-01` | **Layer:** Unit + Integration
- **Preconditions:** Customer `Dimas` (`userId: 1`) owns active account `1` (`0987654321`) and active enrolled RSA device `device-rsa-dimas-001` & EC device `device-ec-dimas-001`. Active billers `PLN_POST` (`billerId: 3`, `DYNAMIC`, `bniFee: "2500.00"`) and `NOTION_PRO` (`billerId: 5`, `FIXED`, `fixedAmount: "150000.00"`, `bniFee: "1500.00"`) exist.
- **Test Steps:**
  1. **RSA-2048 (`FIXED`):** Obtain challenge `C1` via `POST /api/v1/auth/biometrics/challenge` for `device-rsa-dimas-001`; sign `C1` with RSA private key; send `POST /api/v1/subscriptions` with `{ accountId: 1, billerId: 5, customerRefNumber: "dimas-new-ws", billingCycleDay: 15, biometricAuth: { deviceId: "device-rsa-dimas-001", challenge: C1, signature: sig1 } }`.
  2. **ECDSA P-256 (`DYNAMIC`):** Obtain challenge `C2` for `device-ec-dimas-001`; sign `C2` with EC private key; send `POST /api/v1/subscriptions` for `PLN_POST` (`billerId: 3`, `customerRefNumber: "512345678909"`, `billingCycleDay: 20`).
- **Expected Results:**
  - Step 1: HTTP `201 Created`, `success: true`, `message: "Subscription mandate registered with biometric consent"`, `data` contains `{ mandateId, accountId: 1, billerId: 5, billerName: "Notion Plus", category: "SAAS", customerRefNumber: "dimas-new-ws", billingCycleDay: 15, isBiometricVerified: true, status: "ACTIVE", lastDetectedAmount: "150000.00", bniFee: "1500.00", estimatedTotal: "151500.00", createdAt }`.
  - Step 1 response omits `biometricToken` and `signature`.
  - DB `SUBSCRIPTION_MANDATES` row has `IS_BIOMETRIC_VERIFIED = true`, `STATUS = 'ACTIVE'`, and `BIOMETRIC_TOKEN` matching `/^[0-9a-f]{64}$/` (64-char SHA-256 hex), plus `USER_BIOMETRICS.LAST_USED_AT` updated.
  - Step 2: HTTP `201 Created` with `status: "ACTIVE"`, `isBiometricVerified: true`, `lastDetectedAmount: "0.00"` (or inquiry amount).

#### `TC-MND-02` — Reject invalid biometric signature or expired challenge (`SUBSCRIPTIONS.md` Matrix `TC-MND-02`)
- **Priority:** `P0` | **Type:** Negative / Crypto Security | **Traces To:** `FT-MND-01`, `TC-MND-02`, `GAP-MND-01` | **Layer:** Unit + Integration
- **Preconditions:** Active account `1`, active biller `5` (`NOTION_PRO`), active RSA device `device-rsa-dimas-001`.
- **Test Steps:**
  1. Obtain challenge `C1`; tamper 2 chars of valid Base64 signature; call `POST /api/v1/subscriptions` with `{ accountId: 1, billerId: 5, customerRefNumber: "tamper-test", billingCycleDay: 10, biometricAuth }`.
  2. Advance fake timer `121s` past challenge TTL (`> 120s`); sign expired challenge with valid RSA private key; call `POST /api/v1/subscriptions`.
- **Expected Results:**
  - Step 1 returns `401 Unauthorized`, `error.code === "INVALID_BIOMETRIC_SIGNATURE"`.
  - Step 2 returns `401 Unauthorized` (`INVALID_BIOMETRIC_CHALLENGE` or `INVALID_BIOMETRIC_SIGNATURE`).
  - Zero mandates persisted for `"tamper-test"` or expired attempt.

#### `TC-MND-03` — Reject registration when biller is `MAINTENANCE` (`503 BILLER_IN_MAINTENANCE`) (`SUBSCRIPTIONS.md` Matrix `TC-MND-03`)
- **Priority:** `P0` | **Type:** Circuit Breaker | **Traces To:** `FT-MND-01`, `FT-BIL-03`, `TC-MND-03`, `GAP-MND-05` | **Layer:** Unit + Integration
- **Preconditions:** `VIDIO_PREM` (`billerId: 6`) has `status: 'MAINTENANCE'`; valid challenge `C1` obtained.
- **Test Steps:**
  1. Send `POST /api/v1/subscriptions` for `billerId: 6`.
- **Expected Results:**
  - HTTP `503 Service Unavailable`, `error.code === "BILLER_IN_MAINTENANCE"`.
  - No mandate created; single-use challenge was NOT prematurely burned (`GAP-MND-05`).

#### `TC-MND-04` — Reject duplicate `ACTIVE` or `PAUSED` mandate (`409 MANDATE_ALREADY_EXISTS`) (`SUBSCRIPTIONS.md` Matrix `TC-MND-04`)
- **Priority:** `P0` | **Type:** Negative / Uniqueness | **Traces To:** `FT-MND-01`, `TC-MND-04` | **Layer:** Unit + Integration
- **Preconditions:** `Dimas` already has `ACTIVE` mandate `(user 1, biller 1, "dimas.aditya@gmail.com")` and `PAUSED` mandate `(user 1, biller 5, "dimas-ws")`.
- **Test Steps:**
  1. Submit `POST /api/v1/subscriptions` for `(billerId: 1, customerRefNumber: "dimas.aditya@gmail.com")` with valid biometric signature.
  2. Submit `POST /api/v1/subscriptions` for `(billerId: 5, customerRefNumber: "dimas-ws")` with valid biometric signature.
- **Expected Results:**
  - Both return `409 Conflict`, `error.code === "MANDATE_ALREADY_EXISTS"`.
  - Existing `ACTIVE` and `PAUSED` mandate rows remain unchanged.

#### `TC-MND-05` — Reject non-owned `accountId` (`404 ACCOUNT_NOT_FOUND`) and `DORMANT`/`BLOCKED` account (`422 ACCOUNT_NOT_ACTIVE`) (`SUBSCRIPTIONS.md` Matrix `TC-MND-05`)
- **Priority:** `P0` | **Type:** Security / Business Rule | **Traces To:** `FT-MND-01`, `TC-MND-05` | **Layer:** Unit + Integration
- **Preconditions:** `Ratna` owns `accountId: 2` (`ACTIVE`); `Dimas` owns `accountId: 3` (`DORMANT`) and `accountId: 4` (`BLOCKED`).
- **Test Steps:**
  1. `Dimas` submits `POST /api/v1/subscriptions` with `accountId: 2` (`Ratna`'s account) or `accountId: 999999`.
  2. `Dimas` submits `POST /api/v1/subscriptions` with `accountId: 3` (`DORMANT`).
  3. `Dimas` submits `POST /api/v1/subscriptions` with `accountId: 4` (`BLOCKED`).
- **Expected Results:**
  - Step 1 returns `404 Not Found`, `error.code === "ACCOUNT_NOT_FOUND"`.
  - Steps 2 & 3 return `422 Unprocessable Entity`, `error.code === "ACCOUNT_NOT_ACTIVE"`.
  - No mandate created.

#### `TC-MND-08` — Two different customers can subscribe to the same biller + `customerRefNumber` independently
- **Priority:** `P1` | **Type:** Multi-Tenant Isolation | **Traces To:** `uq_user_biller_ref` | **Layer:** Integration
- **Preconditions:** `Dimas` owns `ACTIVE` mandate `(user 1, biller 1, "dimas.aditya@gmail.com")`.
- **Test Steps:**
  1. `Ratna` (`userId: 2`, `accountId: 2`, `device-rsa-ratna-001`) registers mandate for `(billerId: 1, customerRefNumber: "dimas.aditya@gmail.com")`.
- **Expected Results:**
  - HTTP `201 Created`; `Ratna` gets her own independent mandate row.

#### `TC-MND-09` — Same customer can register multiple mandates on same biller with different `customerRefNumber`
- **Priority:** `P1` | **Type:** Functional | **Traces To:** `uq_user_biller_ref` | **Layer:** Integration
- **Preconditions:** `Dimas` has `(1, 1, "dimas.aditya@gmail.com")`.
- **Test Steps:**
  1. `Dimas` registers `(1, 1, "dimas.family@gmail.com")`.
- **Expected Results:**
  - HTTP `201 Created`; both mandates exist as `ACTIVE`.

#### `TC-MND-10` — Re-registering a previously `TERMINATED` `(userId, billerId, customerRefNumber)` reactivates with fresh biometric consent
- **Priority:** `P1` | **Type:** Functional / Edge Case | **Traces To:** `GAP-MND-02`, `SUBSCRIPTIONS.md` §3 | **Layer:** Unit + Integration
- **Preconditions:** `Dimas` has `TERMINATED` mandate `5` for `(user 1, biller 4, "123456789012")` with old `biometricToken`.
- **Test Steps:**
  1. `Dimas` submits `POST /api/v1/subscriptions` for `(accountId: 1, billerId: 4, customerRefNumber: "123456789012", billingCycleDay: 22)` with a fresh signed challenge.
- **Expected Results:**
  - HTTP `201 Created` (no `ORA-00001` crash), `status: "ACTIVE"`, `billingCycleDay: 22`, `isBiometricVerified: true`, and `BIOMETRIC_TOKEN` updated to the new 64-char SHA-256 hash.

#### `TC-MND-11` — Reject registration when biller is `INACTIVE` (`400 BILLER_INACTIVE`) or missing (`404 BILLER_NOT_FOUND`)
- **Priority:** `P1` | **Type:** Negative | **Traces To:** `SUBSCRIPTIONS.md` §5.1 | **Layer:** Unit + Integration
- **Preconditions:** `LEGACY_TV` (`billerId: 7`, `INACTIVE`).
- **Test Steps:**
  1. Submit `POST /api/v1/subscriptions` with `billerId: 7` (`customerRefNumber: "12345678"`).
  2. Submit `POST /api/v1/subscriptions` with `billerId: 999999`.
- **Expected Results:**
  - Step 1 returns `400 BILLER_INACTIVE`; Step 2 returns `404 BILLER_NOT_FOUND`.

#### `TC-MND-12` — Reject invalid `customerRefNumber` against `biller.regexValidator` (`400 INVALID_CUSTOMER_REF`)
- **Priority:** `P0` | **Type:** Negative / Validation | **Traces To:** `SUBSCRIPTIONS.md` §5.1 | **Layer:** Unit + Integration
- **Preconditions:** `PLN_POST` (`billerId: 3`, `^[0-9]{11,12}$`).
- **Test Steps:**
  1. Submit `POST /api/v1/subscriptions` with `billerId: 3`, `customerRefNumber: "abc"`.
- **Expected Results:**
  - HTTP `400 Bad Request`, `error.code === "INVALID_CUSTOMER_REF"`.

#### `TC-MND-13` — Reject replayed single-use biometric challenge on `POST /api/v1/subscriptions`
- **Priority:** `P0` | **Type:** Security / Replay Prevention | **Traces To:** `FT-MND-01`, `AUTH.md` §4.7 | **Layer:** Integration
- **Preconditions:** Valid challenge `C1` already used to create mandate `A` (`201 Created`).
- **Test Steps:**
  1. Reuse exact `{ deviceId, challenge: C1, signature }` to register another distinct mandate `B` (`customerRefNumber: "replay-check"`).
- **Expected Results:**
  - HTTP `401 Unauthorized` (`INVALID_BIOMETRIC_CHALLENGE` / `INVALID_BIOMETRIC_SIGNATURE`); mandate `B` is NOT persisted.

#### `TC-MND-14` — Reject revoked (`IS_ACTIVE = 'N'`) or another customer's biometric `deviceId`
- **Priority:** `P0` | **Type:** Security / Isolation | **Traces To:** `FT-MND-01`, `GAP-MND-01` | **Layer:** Integration
- **Preconditions:** `device-revoked-001` (`isActive: false`) on `Dimas`; `device-rsa-ratna-001` belongs to `Ratna`.
- **Test Steps:**
  1. `Dimas` calls `POST /api/v1/subscriptions` using `deviceId: "device-revoked-001"`.
  2. `Dimas` calls `POST /api/v1/subscriptions` using `deviceId: "device-rsa-ratna-001"`.
- **Expected Results:**
  - Both fail (`401` / `404`) and persist zero mandates.

#### `TC-MND-15` — `billingCycleDay` boundary validation (`0`, `1`, `31`, `32`, `15.5`, `"25"`)
- **Priority:** `P1` | **Type:** Boundary Value | **Traces To:** `SUBSCRIPTIONS.md` §4.1 | **Layer:** Integration
- **Preconditions:** Valid `Dimas` JWT and signed challenge.
- **Test Steps:**
  1. Submit `billingCycleDay: 0`, `32`, `15.5`, `-1`.
  2. Submit `billingCycleDay: 1` (min) and `31` (max) on two distinct refs.
- **Expected Results:**
  - Invalid days return `400 VALIDATION_ERROR`.
  - Days `1` and `31` succeed with `201 Created`.

#### `TC-MND-16` — Zod validation on `POST /api/v1/subscriptions` (`accountId`, `billerId`, `customerRefNumber`, `biometricAuth`)
- **Priority:** `P1` | **Type:** Validation | **Traces To:** `SUBSCRIPTIONS.md` §4.1 | **Layer:** Integration
- **Preconditions:** Valid `Dimas` JWT.
- **Test Steps:**
  1. Submit `{}`, `accountId: 0`, `billerId: -1`, `customerRefNumber: "   "` (trims to empty), `customerRefNumber: "x".repeat(101)`, `biometricAuth.deviceId: "ab"`, `biometricAuth.challenge: "short"`, `biometricAuth.signature: "short"`.
- **Expected Results:**
  - All return `400 Bad Request`, `error.code === "VALIDATION_ERROR"`.

#### `TC-MND-17` — Unauthenticated (`401`) and Admin (`403`) callers blocked on `POST /api/v1/subscriptions`
- **Priority:** `P0` | **Type:** Security / RBAC | **Traces To:** `SUBSCRIPTIONS.md` §4 | **Layer:** Integration
- **Preconditions:** `ADMIN_OPS`, `ADMIN_BIZ`, `SUPER_ADMIN` JWTs.
- **Test Steps:**
  1. Call `POST /api/v1/subscriptions` without token and with each Admin token.
- **Expected Results:**
  - Unauthenticated returns `401 UNAUTHORIZED`; all 3 Admin roles return `403 FORBIDDEN`.

#### `TC-MND-18` — Mass-assignment prevention on `POST /api/v1/subscriptions` (`userId`, `status`, `isBiometricVerified`, `biometricToken`)
- **Priority:** `P1` | **Type:** Security | **Traces To:** `FT-MND-01` | **Layer:** Integration
- **Preconditions:** Valid `Dimas` (`userId: 1`) JWT and challenge.
- **Test Steps:**
  1. Include `{ userId: 2, status: "PAUSED", isBiometricVerified: false, biometricToken: "forged-token", lastDetectedAmount: "1.00" }` in valid `POST /api/v1/subscriptions` body for `SPOTIFY_PREM`.
- **Expected Results:**
  - Created mandate belongs to `userId: 1`, has `status: "ACTIVE"`, `isBiometricVerified: true`, server-computed 64-char SHA-256 `biometricToken`, and `lastDetectedAmount: "54990.00"`.

---

### Suite 2: List Customer Mandates (`GET /api/v1/subscriptions`)

#### `TC-MND-19` — Authenticated customer lists only their own mandates with safe DTOs
- **Priority:** `P0` | **Type:** Functional / Isolation | **Traces To:** `FT-MND-02`, `SUBSCRIPTIONS.md` §4 | **Layer:** Integration
- **Preconditions:** `Dimas` owns 5 mandates (2 `ACTIVE`, 2 `PAUSED`, 1 `TERMINATED`); `Ratna` owns 1 `ACTIVE` mandate (`512345678901`).
- **Test Steps:**
  1. `Dimas` calls `GET /api/v1/subscriptions`.
- **Expected Results:**
  - HTTP `200 OK`, `success: true`, returns only `Dimas`'s mandates (sorted deterministically by `mandateId ASC`).
  - Does NOT contain `Ratna`'s mandate (`512345678901`), `biometricToken`, or `signature`.

#### `TC-MND-20` — Filter mandates by `?status=ACTIVE`, `?status=PAUSED`, and `?status=TERMINATED`
- **Priority:** `P1` | **Type:** Functional / Filtering | **Traces To:** `SUBSCRIPTIONS.md` §4 | **Layer:** Integration
- **Preconditions:** `Dimas` owns `ACTIVE`, `PAUSED`, and `TERMINATED` mandates.
- **Test Steps:**
  1. Call `GET /api/v1/subscriptions?status=ACTIVE`, `?status=PAUSED`, `?status=TERMINATED`.
- **Expected Results:**
  - Each returns `200 OK` containing only mandates matching the requested `status`.

#### `TC-MND-21` — Filter mandates by `?category=STREAMING` and combined `?status=ACTIVE&category=STREAMING`
- **Priority:** `P1` | **Type:** Functional / Filtering | **Traces To:** `SUBSCRIPTIONS.md` §4 | **Layer:** Integration
- **Preconditions:** `Dimas` has `ACTIVE` `STREAMING` mandates (`SPOTIFY_PREM`, `NETFLIX_STD`) and `PAUSED` `SAAS` (`NOTION_PRO`).
- **Test Steps:**
  1. Call `GET /api/v1/subscriptions?category=STREAMING`.
  2. Call `GET /api/v1/subscriptions?status=ACTIVE&category=STREAMING`.
- **Expected Results:**
  - Both return `200 OK` with `SPOTIFY_PREM` and `NETFLIX_STD`.

#### `TC-MND-22` — Customer with zero mandates receives `200 OK` with `data: []`
- **Priority:** `P2` | **Type:** Edge Case | **Traces To:** `FT-MND-02` | **Layer:** Integration
- **Preconditions:** Customer `userId: 99` has zero mandates.
- **Test Steps:**
  1. Call `GET /api/v1/subscriptions` as `userId: 99`.
- **Expected Results:**
  - HTTP `200 OK`, `data: []`.

#### `TC-MND-23` — Invalid `?status` or `?category` query param returns `400 VALIDATION_ERROR`
- **Priority:** `P1` | **Type:** Validation | **Traces To:** `GAP-MND-08` | **Layer:** Integration
- **Preconditions:** Valid `Dimas` JWT.
- **Test Steps:**
  1. Call `GET /api/v1/subscriptions?status=CANCELLED` and `?category=FOOD`.
- **Expected Results:**
  - Both return `400 VALIDATION_ERROR`.

#### `TC-MND-24` — Unauthenticated (`401`) and Admin (`403`) blocked on `GET /api/v1/subscriptions`
- **Priority:** `P0` | **Type:** Security / RBAC | **Traces To:** `SUBSCRIPTIONS.md` §4 | **Layer:** Integration
- **Preconditions:** `ADMIN_OPS` JWT.
- **Test Steps:**
  1. Call `GET /api/v1/subscriptions` without token and with `ADMIN_OPS` JWT.
- **Expected Results:**
  - Unauthenticated returns `401 UNAUTHORIZED`; `ADMIN_OPS` returns `403 FORBIDDEN`.

#### `TC-MND-25` — Listed mandates serialize `lastDetectedAmount`, `bniFee`, and `estimatedTotal` as 2-decimal strings
- **Priority:** `P0` | **Type:** Money Safety | **Traces To:** `CODING_RULES.md` §5.2 | **Layer:** Integration
- **Preconditions:** `Dimas` owns seeded mandates.
- **Test Steps:**
  1. Inspect monetary fields on items from `GET /api/v1/subscriptions`.
- **Expected Results:**
  - `lastDetectedAmount` and `bniFee` match `/^\d+\.\d{2}$/` as strings.

---

### Suite 3: Unified Subscription Calendar View (`GET /api/v1/subscriptions/calendar`)

#### `TC-MND-06` — Calendar `?month=2026-02` clamps `billingCycleDay: 31` to `"2026-02-28"` and computes exact `decimal.js` totals (`SUBSCRIPTIONS.md` Matrix `TC-MND-06`)
- **Priority:** `P0` | **Type:** Functional / Date & Money | **Traces To:** `FT-MND-02`, `TC-MND-06` | **Layer:** Unit + Integration
- **Preconditions:** `Dimas` has `ACTIVE` mandates: `SPOTIFY_PREM` (day `25`, `"54990.00"`, fee `"1500.00"`) and `NETFLIX_STD` (day `31`, `"186000.00"`, fee `"2000.00"`), plus `PAUSED` (`NOTION_PRO`) and `TERMINATED` (`TELKOM_INDI`).
- **Test Steps:**
  1. Call `GET /api/v1/subscriptions/calendar?month=2026-02`.
- **Expected Results:**
  - HTTP `200 OK`, `success: true`, `message: "Subscription calendar retrieved"`.
  - `data` matches:
    - `month: "2026-02"`, `currency: "IDR"`
    - `totalEstimatedCommitment: "240990.00"`
    - `totalEstimatedFees: "3500.00"`
    - `totalEstimatedWithFees: "244490.00"`
    - `activeCount: 2`
  - `items`: Spotify has `effectiveDueDate: "2026-02-25"`, `estimatedTotal: "56490.00"`; Netflix has `billingCycleDay: 31`, `effectiveDueDate: "2026-02-28"`, `estimatedTotal: "188000.00"`.
  - `PAUSED` and `TERMINATED` mandates are excluded from `activeCount` and commitment totals.

#### `TC-MND-26` — Leap year February (`?month=2028-02`) clamps day `31` & `30` to `"2028-02-29"` while keeping day `29` as `"2028-02-29"`
- **Priority:** `P0` | **Type:** Boundary Value / Calendar | **Traces To:** `FT-MND-02`, `SUBSCRIPTIONS.md` §5.2 | **Layer:** Unit + Integration
- **Preconditions:** `Dimas` has `NETFLIX_STD` (`billingCycleDay: 31`).
- **Test Steps:**
  1. Call `GET /api/v1/subscriptions/calendar?month=2028-02`.
- **Expected Results:**
  - Netflix item has `effectiveDueDate: "2028-02-29"`.

#### `TC-MND-27` — 30-day month (`?month=2026-04`) clamps day `31` to `"2026-04-30"`
- **Priority:** `P1` | **Type:** Boundary Value / Calendar | **Traces To:** `SUBSCRIPTIONS.md` §5.2 | **Layer:** Unit + Integration
- **Preconditions:** `Dimas` has `NETFLIX_STD` (`billingCycleDay: 31`).
- **Test Steps:**
  1. Call `GET /api/v1/subscriptions/calendar?month=2026-04`.
- **Expected Results:**
  - Netflix item has `effectiveDueDate: "2026-04-30"`.

#### `TC-MND-28` — 31-day month (`?month=2026-12`) keeps day `31` unclamped as `"2026-12-31"`
- **Priority:** `P1` | **Type:** Boundary Value / Calendar | **Traces To:** `SUBSCRIPTIONS.md` §5.2 | **Layer:** Unit + Integration
- **Preconditions:** `Dimas` has `NETFLIX_STD` (`billingCycleDay: 31`).
- **Test Steps:**
  1. Call `GET /api/v1/subscriptions/calendar?month=2026-12`.
- **Expected Results:**
  - Netflix item has `effectiveDueDate: "2026-12-31"`.

#### `TC-MND-29` — Default `?month` uses current WIB (`Asia/Jakarta`) `YYYY-MM`
- **Priority:** `P1` | **Type:** Timezone / Unit | **Traces To:** `SUBSCRIPTIONS.md` §4.2, `CODING_RULES.md` §6.2 | **Layer:** Unit
- **Preconditions:** `jest.useFakeTimers()` set to `2026-11-30T18:00:00.000Z` (which is `2026-12-01 01:00 WIB` in `Asia/Jakarta`).
- **Test Steps:**
  1. Call `subscriptionsService.getCalendar(1, undefined)`.
- **Expected Results:**
  - `result.month === "2026-12"` (evaluated in WIB, not UTC `"2026-11"`).

#### `TC-MND-30` — Calendar `DYNAMIC` biller uses `lastDetectedAmount` and includes `bniFee`
- **Priority:** `P1` | **Type:** Functional / Money | **Traces To:** `GAP-MND-07` | **Layer:** Unit + Integration
- **Preconditions:** `Ratna` owns `PLN_POST` (`DYNAMIC`, `bniFee: "2500.00"`, `lastDetectedAmount: "1850000.00"`).
- **Test Steps:**
  1. `Ratna` calls `GET /api/v1/subscriptions/calendar?month=2026-02`.
- **Expected Results:**
  - PLN item has `estimatedAmount: "1850000.00"`, `bniFee: "2500.00"`, `estimatedTotal: "1852500.00"`; totals match `"1850000.00"`, `"2500.00"`, `"1852500.00"`.

#### `TC-MND-31` — Calendar excludes `PAUSED` and `TERMINATED` mandates from active totals
- **Priority:** `P0` | **Type:** Business Rule | **Traces To:** `SUBSCRIPTIONS.md` §5.2 | **Layer:** Unit + Integration
- **Preconditions:** `Dimas` has 2 `ACTIVE` mandates + `PAUSED` (`150000.00`) + `TERMINATED` (`425000.00`).
- **Test Steps:**
  1. Pause `SPOTIFY_PREM`, then call `GET /api/v1/subscriptions/calendar?month=2026-02`.
- **Expected Results:**
  - `activeCount === 1` (`NETFLIX_STD` only); `totalEstimatedCommitment === "186000.00"`, `totalEstimatedFees === "2000.00"`, `totalEstimatedWithFees === "188000.00"`.

#### `TC-MND-32` — Customer with zero active mandates gets `"0.00"` totals and `activeCount: 0`
- **Priority:** `P2` | **Type:** Edge Case | **Traces To:** `FT-MND-02` | **Layer:** Unit + Integration
- **Preconditions:** Customer `userId: 99` has zero mandates.
- **Test Steps:**
  1. Call `GET /api/v1/subscriptions/calendar?month=2026-02` as `userId: 99`.
- **Expected Results:**
  - `activeCount: 0`, `totalEstimatedCommitment: "0.00"`, `totalEstimatedFees: "0.00"`, `totalEstimatedWithFees: "0.00"`, `items: []`.

#### `TC-MND-33` — Invalid `?month` formats (`"2026-13"`, `"2026-00"`, `"2026/02"`, `"bad"`) rejected (`400 VALIDATION_ERROR`)
- **Priority:** `P1` | **Type:** Validation | **Traces To:** `SUBSCRIPTIONS.md` §4.2 | **Layer:** Integration
- **Preconditions:** Valid `Dimas` JWT.
- **Test Steps:**
  1. Call `/api/v1/subscriptions/calendar?month=2026-13`, `2026-00`, `2026/02`, `bad`.
- **Expected Results:**
  - All 4 return `400 VALIDATION_ERROR`.

#### `TC-MND-34` — Route precedence check: `/calendar` never collides with `/:mandateId`
- **Priority:** `P1` | **Type:** Routing / Regression | **Traces To:** `GAP-MND-03` | **Layer:** Integration
- **Preconditions:** Valid `Dimas` JWT.
- **Test Steps:**
  1. Call `GET /api/v1/subscriptions/calendar`.
- **Expected Results:**
  - Returns `200 OK` (NOT `400 VALIDATION_ERROR` parsing `"calendar"` as `:mandateId`).

---

### Suite 4: Single Mandate Detail (`GET /api/v1/subscriptions/:mandateId`)

#### `TC-MND-35` — Owner retrieves mandate detail with linked biller, account, and recent `TRANSACTION_LOGS`
- **Priority:** `P0` | **Type:** Functional | **Traces To:** `FT-MND-02`, `SUBSCRIPTIONS.md` §4 | **Layer:** Integration
- **Preconditions:** `Dimas` owns mandate `1` (`SPOTIFY_PREM`) with seeded `SUCCESS` transaction (`amount: "54990.00"`, `feeAmount: "1500.00"`, `totalDebited: "56490.00"`).
- **Test Steps:**
  1. `Dimas` calls `GET /api/v1/subscriptions/1`.
- **Expected Results:**
  - HTTP `200 OK`, `success: true`, `data` includes mandate info (`mandateId: 1`, `status: "ACTIVE"`, `lastDetectedAmount: "54990.00"`), biller info, account info (`accountNumber: "0987654321"`), and `recentTransactions` array containing transaction `totalDebited: "56490.00"`, `status: "SUCCESS"`.
  - Omits `biometricToken` (or masks if non-raw) and `passwordHash`.

#### `TC-MND-36` — Cross-customer isolation: `Dimas` requesting `Ratna`'s mandate returns `404 MANDATE_NOT_FOUND`
- **Priority:** `P0` | **Type:** Security / IDOR Prevention | **Traces To:** `FT-MND-02` | **Layer:** Integration
- **Preconditions:** `Ratna` owns mandate `3` (`512345678901`).
- **Test Steps:**
  1. `Dimas` calls `GET /api/v1/subscriptions/3`.
- **Expected Results:**
  - HTTP `404 Not Found`, `error.code === "MANDATE_NOT_FOUND"`. Does NOT leak `512345678901`.

#### `TC-MND-37` — Non-existent `:mandateId` returns `404 MANDATE_NOT_FOUND`
- **Priority:** `P1` | **Type:** Negative | **Traces To:** `SUBSCRIPTIONS.md` §4 | **Layer:** Integration
- **Preconditions:** Valid `Dimas` JWT.
- **Test Steps:**
  1. Call `GET /api/v1/subscriptions/999999`.
- **Expected Results:**
  - HTTP `404 MANDATE_NOT_FOUND`.

#### `TC-MND-38` — Invalid `:mandateId` path params (`0`, `-1`, `1.5`, `abc`) return `400 VALIDATION_ERROR`
- **Priority:** `P1` | **Type:** Validation | **Traces To:** `SUBSCRIPTIONS.md` §4 | **Layer:** Integration
- **Preconditions:** Valid `Dimas` JWT.
- **Test Steps:**
  1. Call `GET /api/v1/subscriptions/0`, `-1`, `1.5`, `abc`.
- **Expected Results:**
  - All 4 return `400 VALIDATION_ERROR`.

#### `TC-MND-39` — Unauthenticated (`401`) and Admin (`403`) blocked on `GET /api/v1/subscriptions/:mandateId`
- **Priority:** `P0` | **Type:** Security / RBAC | **Traces To:** `SUBSCRIPTIONS.md` §4 | **Layer:** Integration
- **Preconditions:** `ADMIN_OPS` JWT.
- **Test Steps:**
  1. Call `GET /api/v1/subscriptions/1` unauthenticated and with `ADMIN_OPS`.
- **Expected Results:**
  - `401 UNAUTHORIZED` and `403 FORBIDDEN`.

---

### Suite 5: One-Tap Mandate Control (`PATCH /api/v1/subscriptions/:mandateId/status`)

#### `TC-MND-07` — Mandate state machine: Pause (`ACTIVE -> PAUSED`), Resume (`PAUSED -> ACTIVE`), Cancel (`-> TERMINATED`), then reject Resume (`TERMINATED -> ACTIVE`) (`SUBSCRIPTIONS.md` Matrix `TC-MND-07`)
- **Priority:** `P0` | **Type:** Functional / State Machine | **Traces To:** `FT-MND-03`, `TC-MND-07` | **Layer:** Unit + Integration
- **Preconditions:** `Dimas` owns `ACTIVE` mandate `1` (`SPOTIFY_PREM`).
- **Test Steps:**
  1. `PATCH /api/v1/subscriptions/1/status` with `{ "status": "PAUSED", "reason": "Vacation" }`.
  2. `PATCH /api/v1/subscriptions/1/status` with `{ "status": "ACTIVE" }`.
  3. `PATCH /api/v1/subscriptions/1/status` with `{ "status": "TERMINATED", "reason": "No longer needed" }`.
  4. `PATCH /api/v1/subscriptions/1/status` with `{ "status": "ACTIVE" }`.
  5. `PATCH /api/v1/subscriptions/1/status` with `{ "status": "PAUSED" }`.
- **Expected Results:**
  - Steps 1–3 return `200 OK` with updated `status` (`PAUSED`, `ACTIVE`, `TERMINATED`).
  - Steps 4 & 5 return `409 Conflict`, `error.code === "MANDATE_TERMINATED_IRREVERSIBLE"`.

#### `TC-MND-40` — Direct transition `PAUSED -> TERMINATED` allowed
- **Priority:** `P1` | **Type:** State Machine | **Traces To:** `SUBSCRIPTIONS.md` §4.3 | **Layer:** Unit + Integration
- **Preconditions:** `Dimas` owns `PAUSED` mandate `4` (`NOTION_PRO`).
- **Test Steps:**
  1. `PATCH /api/v1/subscriptions/4/status` with `{ "status": "TERMINATED" }`.
- **Expected Results:**
  - HTTP `200 OK`, `data.status === "TERMINATED"`.

#### `TC-MND-41` — Reject `PAUSED -> ACTIVE` when linked biller is `INACTIVE` (`400 BILLER_INACTIVE`)
- **Priority:** `P1` | **Type:** Business Rule | **Traces To:** `SUBSCRIPTIONS.md` §4.3, `GAP-MND-06` | **Layer:** Unit + Integration
- **Preconditions:** `Dimas` owns `PAUSED` mandate `6` linked to `LEGACY_TV` (`INACTIVE`).
- **Test Steps:**
  1. `PATCH /api/v1/subscriptions/6/status` with `{ "status": "ACTIVE" }`.
- **Expected Results:**
  - HTTP `400 Bad Request`, `error.code === "BILLER_INACTIVE"`. Mandate stays `PAUSED`.

#### `TC-MND-42` — Same-status idempotent updates (`ACTIVE -> ACTIVE`, `PAUSED -> PAUSED`) return `200 OK`
- **Priority:** `P2` | **Type:** Idempotency | **Traces To:** `GAP-MND-06` | **Layer:** Integration
- **Preconditions:** `Dimas` owns `ACTIVE` mandate `1` and `PAUSED` mandate `4`.
- **Test Steps:**
  1. `PATCH /api/v1/subscriptions/1/status` with `{ "status": "ACTIVE" }`.
  2. `PATCH /api/v1/subscriptions/4/status` with `{ "status": "PAUSED" }`.
- **Expected Results:**
  - Both return `200 OK`.

#### `TC-MND-43` — Cross-customer isolation on `PATCH /:mandateId/status` (`404 MANDATE_NOT_FOUND`)
- **Priority:** `P0` | **Type:** Security / IDOR Prevention | **Traces To:** `FT-MND-03` | **Layer:** Integration
- **Preconditions:** `Ratna` owns mandate `3` (`ACTIVE`).
- **Test Steps:**
  1. `Dimas` sends `PATCH /api/v1/subscriptions/3/status` with `{ "status": "TERMINATED" }`.
- **Expected Results:**
  - HTTP `404 MANDATE_NOT_FOUND`; `Ratna`'s mandate remains `ACTIVE`.

#### `TC-MND-44` — `PATCH /:mandateId/status` on missing mandate returns `404` and blocks Admin (`403`)
- **Priority:** `P1` | **Type:** Negative / RBAC | **Traces To:** `SUBSCRIPTIONS.md` §4.3 | **Layer:** Integration
- **Preconditions:** `ADMIN_OPS` JWT.
- **Test Steps:**
  1. `Dimas` calls `PATCH /api/v1/subscriptions/999999/status` with `{ "status": "PAUSED" }`.
  2. `ADMIN_OPS` calls `PATCH /api/v1/subscriptions/1/status` with `{ "status": "PAUSED" }`.
- **Expected Results:**
  - Step 1 returns `404 MANDATE_NOT_FOUND`; Step 2 returns `403 FORBIDDEN`.

#### `TC-MND-45` — Zod validation on `PATCH /:mandateId/status` (`status`, `reason > 200`, invalid `:mandateId`)
- **Priority:** `P1` | **Type:** Validation | **Traces To:** `SUBSCRIPTIONS.md` §4.3 | **Layer:** Integration
- **Preconditions:** Valid `Dimas` JWT.
- **Test Steps:**
  1. Send `{ "status": "CANCELLED" }`, `{}`, `{ "status": "PAUSED", "reason": "r".repeat(201) }`, and path `/api/v1/subscriptions/abc/status`.
- **Expected Results:**
  - All 4 return `400 VALIDATION_ERROR`.

#### `TC-MND-46` — Terminating a mandate immediately removes it from next calendar computation
- **Priority:** `P1` | **Type:** Functional / E2E | **Traces To:** `FT-MND-02`, `FT-MND-03` | **Layer:** Integration
- **Preconditions:** `Dimas` owns `ACTIVE` mandates `1` and `2`.
- **Test Steps:**
  1. Terminate mandate `1` (`PATCH /api/v1/subscriptions/1/status` -> `TERMINATED`).
  2. Call `GET /api/v1/subscriptions/calendar?month=2026-02`.
- **Expected Results:**
  - Calendar returns `activeCount: 1`, `totalEstimatedCommitment: "186000.00"`, `totalEstimatedFees: "2000.00"`, `totalEstimatedWithFees: "188000.00"`.

---

### Suite 6: Oracle Constraints, Precision, Security Headers & Postman Parity

#### `TC-MND-47` — Oracle constraints (`chk_mandates_cycle`, `chk_mandates_status`, `uq_user_biller_ref`) & `errorHandler` mapping
- **Priority:** `P1` | **Type:** Data Integrity | **Traces To:** `InitialSchema.ts`, `error-handler.ts` | **Layer:** Unit
- **Preconditions:** Mock Oracle store & `errorHandler`.
- **Test Steps:**
  1. Insert `billingCycleDay: 0` and `32` (`ORA-02290`), invalid `status` (`ORA-02290`), duplicate `(userId, billerId, customerRefNumber)` (`ORA-00001`).
  2. Map `ORA-02290`, `ORA-00001`, `ORA-02291` via `errorHandler`.
- **Expected Results:**
  - `ORA-02290` -> `400 CONSTRAINT_VIOLATION`, `ORA-00001` -> `409 CONFLICT`, `ORA-02291` -> `400 FOREIGN_KEY_VIOLATION`.

#### `TC-MND-48` — `decimalTransformer` and `oracleBooleanTransformer` round-trip `SubscriptionMandateEntity`
- **Priority:** `P1` | **Type:** Unit / ORM | **Traces To:** `lib/oracle-transformers.ts`, `subscriptions.model.ts` | **Layer:** Unit
- **Preconditions:** Transformers imported.
- **Test Steps:**
  1. Round-trip `lastDetectedAmount` (`"54990.00"`, `"1850000.00"`) and `isBiometricVerified` (`true <-> 'Y'`, `false <-> 'N'`).
- **Expected Results:**
  - Exact `Decimal` instances and boolean values preserved.

#### `TC-MND-49` — Zero leakage of `biometricToken`, `signature`, `passwordHash`, or SQL across responses
- **Priority:** `P0` | **Type:** Security | **Traces To:** `SUBSCRIPTIONS.md` §4.1, `GAP-MND-04` | **Layer:** Unit + Integration
- **Preconditions:** Registered mandates exist.
- **Test Steps:**
  1. Inspect responses from `POST /subscriptions`, `GET /subscriptions`, `GET /subscriptions/calendar`, `GET /subscriptions/1`.
- **Expected Results:**
  - None expose raw `biometricToken`, `signature`, `passwordHash`, or SQL statements.

#### `TC-MND-50` — Helmet headers, CORS, and `x-request-id` correlation on `/api/v1/subscriptions/*`
- **Priority:** `P2` | **Type:** Security | **Traces To:** `src/app.ts` | **Layer:** Integration
- **Preconditions:** Valid `Dimas` JWT.
- **Test Steps:**
  1. Request `GET /api/v1/subscriptions` with `x-request-id: qa-mnd-001` and `Origin: http://localhost:5173`, then with disallowed `Origin: https://evil.example.com`.
- **Expected Results:**
  - Allowed request echoes `x-request-id: qa-mnd-001`, `x-content-type-options: nosniff`, `access-control-allow-origin: http://localhost:5173`; disallowed request is blocked.

#### `TC-MND-51` — `decimal.js` multi-mandate calendar summation eliminates IEEE-754 float drift (`"54990.10" + "186000.20" === "240990.30"`)
- **Priority:** `P0` | **Type:** Unit / Money Safety | **Traces To:** `CODING_RULES.md` §5, `SUBSCRIPTIONS.md` §5.2 | **Layer:** Unit
- **Preconditions:** Active mandates with fractional `.10` and `.20` amounts and `.05` + `.10` fees.
- **Test Steps:**
  1. Call `subscriptionsService.getCalendar(userId, '2026-02')`.
- **Expected Results:**
  - Exact `"240990.30"` commitment string without float `.30000000000004` drift.

#### `TC-MND-52` — Postman Collection v2.1 parity check for `Subscriptions` folder
- **Priority:** `P1` | **Type:** Contract / Post-Test Gate | **Traces To:** `CODING_RULES.md` §10.1 | **Layer:** Unit
- **Preconditions:** Postman collection updated.
- **Test Steps:**
  1. Parse `postman/wondr-subsync.postman_collection.json` and inspect `Subscriptions` folder.
- **Expected Results:**
  - Valid JSON; `Subscriptions` folder contains all 5 endpoints (`POST /subscriptions`, `GET /subscriptions`, `GET /subscriptions/calendar`, `GET /subscriptions/:mandateId`, `PATCH /subscriptions/:mandateId/status`), uses `{{customerAccessToken}}` and `{{...}}` placeholders, and includes `"test"` event scripts.

---

## 6. Automation Implementation Blueprint

- **`test/helpers/subscriptions-test-helpers.ts`:** `InMemorySubscriptionsStore` + `createMockSubscriptionsDataSource` supporting `USERS`, `USER_BIOMETRICS`, `ACCOUNTS`, `BILLERS`, `SUBSCRIPTION_MANDATES`, and `TRANSACTION_LOGS`, hydrating relations (`biller`, `account`) automatically and enforcing Oracle constraints.
- **`test/unit/subscriptions.service.test.ts`:** Covers `TC-MND-01`–`TC-MND-07`, `TC-MND-10`–`TC-MND-12`, `TC-MND-26`–`TC-MND-32`, `TC-MND-40`, `TC-MND-41`, `TC-MND-47`–`TC-MND-49`, `TC-MND-51`, `TC-MND-52`.
- **`test/integration/subscriptions.integration.test.ts`:** Covers `TC-MND-01`–`TC-MND-28`, `TC-MND-30`–`TC-MND-46`, `TC-MND-49`, `TC-MND-50` via `supertest(app)`.
- **`postman/wondr-subsync.postman_collection.json`:** Synced `Subscriptions` folder (`TC-MND-52`).
