# QA Automation Test Case Specification — Transactions, Direct Debit Engine & Retry Queue (`TRANSACTIONS`)

> **Module:** `MOD-07: Operations & Retry Queue Management` + Core Direct Debit Engine (`MOD-06` charging)  
> **Feature IDs:** `FT-ACC-02`, `FT-SCH-02`, `FT-SCH-03`, `FT-OPS-01`, `FT-OPS-02`, `FT-OPS-03`  
> **Backlog IDs:** `PB-SCH-03`, `PB-OPS-01`, `PB-OPS-02`, `PB-OPS-03`  
> **Service:** `wondr-subsync-core-be` (`/api/v1/transactions`, `/api/v1/admin/transactions`)  
> **Target Consumers:** `wondr by BNI` Mobile App (React Native) & `wondr SubSync Operations Portal` (React.js Web)  
> **Authoritative Sources:** `.requirements/TRANSACTIONS.md`, `.requirements/CODING_RULES.md`, `.requirements/DATABASE_SCHEMA.md`, `src/transactions/transactions.model.ts`, `src/accounts/accounts.service.ts`, `src/notifications/notifications.service.ts`, `src/billers/billers.service.ts`, `src/routes.ts`, `lib/direct-api-client.ts`, `lib/errors.ts`, `lib/money.ts`, `db/seeds/seed.ts`

---

## 1. Document Control & QA Scope

### 1.1 Implementation Readiness & Schema Alignment Note
As of specification authoring, `src/transactions/transactions.model.ts` (`TransactionLogEntity`, `TransactionStatus`), shared `lib/direct-api-client.ts` (`directApiClient.inquiryBill` & `directApiClient.chargeBill`), and cross-module dependencies (`AccountsService`, `BillersService`, `NotificationsService`) exist in the repository. `src/transactions/transactions.route.ts`, `src/transactions/transactions.controller.ts`, and `src/transactions/transactions.service.ts` are not yet implemented:
- Customer routes `/api/v1/transactions/*` are not yet mounted in `src/routes.ts` (`404 NOT_FOUND` until implemented).
- Admin Ops routes `/api/v1/admin/transactions/*` currently have a placeholder RBAC guard in `src/routes.ts`: `apiV1Router.use('/admin/transactions', authenticate, requireAdminRole('ADMIN_OPS', 'SUPER_ADMIN'), notImplementedHandler)` (returning `401` unauthenticated, `403 FORBIDDEN` for `CUSTOMER` and `ADMIN_BIZ`, and `501 NOT_IMPLEMENTED` for authorized `ADMIN_OPS`/`SUPER_ADMIN`).
- All tests follow strict TDD: `test/unit/transactions.service.test.ts` uses dynamic `require` via `path.resolve` so `npm run typecheck` (`tsc --noEmit`) stays at `0` errors while unimplemented endpoints/methods fail cleanly in Red phase.

### 1.2 Endpoints & Service Contracts in Scope

#### Customer Routes (`/api/v1/transactions` — `authenticate` + `requireCustomer`)
| # | Method | Path | Actor | Feature / Contract |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `GET` | `/api/v1/transactions` | `CUSTOMER` | Paginated history (`?status=&mandateId=&fromDate=&toDate=&page=&limit=`) scoped to customer |
| 2 | `GET` | `/api/v1/transactions/:transactionId/receipt` | `CUSTOMER` | Itemized E-Receipt (`amount`, `feeAmount`, `totalDebited`, `responseCode`, `executedAt`) |

#### Admin Ops Routes (`/api/v1/admin/transactions` — `authenticate` + `requireAdminRole('ADMIN_OPS', 'SUPER_ADMIN')`)
| # | Method | Path | Allowed Roles | Feature / Contract |
| :--- | :--- | :--- | :--- | :--- |
| 3 | `GET` | `/api/v1/admin/transactions/batches/today` | `ADMIN_OPS`, `SUPER_ADMIN` | `FT-OPS-01` Daily SLA & counts (`Asia/Jakarta`) |
| 4 | `GET` | `/api/v1/admin/transactions/retry-queue` | `ADMIN_OPS`, `SUPER_ADMIN` | `FT-OPS-02` List `RETRY_QUEUE` (optional filter `?status=FAILED\|RETRY_QUEUE`) |
| 5 | `POST` | `/api/v1/admin/transactions/retry-queue` | `ADMIN_OPS`, `SUPER_ADMIN` | `FT-OPS-02` Trigger batch retry of eligible `RETRY_QUEUE` items |
| 6 | `POST` | `/api/v1/admin/transactions/:transactionId/retry` | `ADMIN_OPS`, `SUPER_ADMIN` | `FT-OPS-02` Trigger manual retry on a single `RETRY_QUEUE` / `FAILED` item |
| 7 | `GET` | `/api/v1/admin/transactions/audit` | `ADMIN_OPS`, `SUPER_ADMIN` | `FT-OPS-03` Dispute search by `?cif=` or `?accountNumber=` |

#### Internal Direct Debit & Utility Contracts
- `TransactionsService.executeMandateDebit(input)`: Idempotent 2-phase debit engine (`Phase A`: pessimistic lock + reserve debit + `PENDING`; `Phase B`: Direct API charge + `SUCCESS` update or compensation refund -> `RETRY_QUEUE`/`FAILED` + notifications).
- Retry guardrail: `MAX_RETRY_COUNT = 3` (on retry attempt reaching limit and failing, transition to terminal `FAILED` with `'Max retry attempts exceeded'`).
- `lib/direct-api-client.ts`: Sends `Idempotency-Key` header, honors `DIRECT_API_MOCK_MODE` & `DIRECT_API_TIMEOUT_MS`, maps `ECONNABORTED`/`504` -> `PARTNER_TIMEOUT`, `4xx` -> `PARTNER_CHARGE_REJECTED`, `5xx` -> `PARTNER_UNAVAILABLE`.

### 1.3 Standard Test Environment & Quality Gates
- **Environment Guards:** `NODE_ENV=test`, `SCHEDULER_ENABLED=false`, `DIRECT_API_MOCK_MODE=true`, `EXPO_PUSH_ENABLED=false`, `TZ=Asia/Jakarta`.
- **Money Precision (`CODING_RULES.md` §5 & §10.4):** All monetary sums, subtractions (`Money.sub`), additions (`Money.add`), and SLA rates (`slaSuccessRatePercent`) use `decimal.js` via `lib/money.ts` and serialize as fixed 2-decimal strings (`"56490.00"`, `"8443510.00"`). Never use floating-point `toBeCloseTo`.
- **Coverage Gate:** `>= 85%` branch/line coverage target on `src/transactions/` and `lib/direct-api-client.ts`, with 100% trace coverage of `TC-TX-01`..`TC-TX-08`.
- **Postman Collection Parity (`CODING_RULES.md` §10.1):** Synchronize `Transactions` folder (all 7 requests) in `postman/wondr-subsync.postman_collection.json` and non-secret variables in `postman/wondr-subsync.postman_environment.json`.

### 1.4 Seed & Synthetic Test Fixtures
| Fixture ID | Owner / Key | Attributes | Purpose |
| :--- | :--- | :--- | :--- |
| `FIX-TX-DIMAS-SPOTIFY` | User `1` (`Dimas`, `CIF991001`) | Account `0987654321` (`"8500000.00"`), Biller `SPOTIFY_PREM` (`FIXED` `"54990.00"`, `bniFee: "1500.00"`, `merchantFee: "500.00"`) | `TC-TX-01` happy debit -> `"8443510.00"`, E-Receipt, Audit |
| `FIX-TX-RATNA-LOWBAL` | User `2` (`Ratna`, `CIF991002`) | Account `0123456789` (`"50000.00"`), Biller `SPOTIFY_PREM` (`totalDebited: "56490.00"`) | `TC-TX-02` insufficient funds (`422` -> `FAILED`) |
| `FIX-TX-RATNA-PLN` | User `2` (`Ratna`) | Rich Account (`"5000000.00"`), Biller `PLN_POST` (`DYNAMIC`, `bniFee: "2500.00"`), seeded `RETRY_QUEUE` tx (`retryCount: 1`, `"1850000.00"`, `"2500.00"`, `504`) | `TC-TX-04`, `TC-TX-05` `504` timeout compensation + retry queue |
| `FIX-TX-BIMA-ZERO` | User `3` (`Bima`, `CIF991003`) | Active account, `0` mandates / `0` transactions | Empty history & audit empty arrays |
| `FIX-TX-DIMAS-DORMANT` | User `1` (`Dimas`) | Account (`DORMANT`, `"1000000.00"`), Mandate `ACTIVE` | `ACCOUNT_NOT_ELIGIBLE` `409` handling |
| `FIX-TX-DIMAS-PAUSED` | User `1` (`Dimas`) | Mandate `PAUSED` & another with `isBiometricVerified: false` | Eligibility guard rejection |
| `FIX-TX-DIMAS-MAINT` | User `1` (`Dimas`) | Mandate `ACTIVE`, Biller `MAINTENANCE` | Safe skip/abort without debit |
| `FIX-TX-ADMINS` | `Budi` (`ADMIN_OPS`), `Sari` (`ADMIN_BIZ`), `Raka` (`SUPER_ADMIN`), `SuspendedOps` (`SUSPENDED`) | Portal actors | Admin Ops RBAC + active `ADMIN_OPS` `RETRY_QUEUE_ALERT` target |

---

## 2. Requirements Audit — Strict QA Spec Gaps, Ambiguities & Risk Register

| Gap ID | Severity | Area / File | Finding & Ambiguity | QA Recommended Resolution / Contract |
| :--- | :--- | :--- | :--- | :--- |
| `GAP-TX-01` | **High** | `AccountsService.debitAccountAtomic` vs `TRANSACTIONS.md` §5 | `AccountsService.debitAccountAtomic` throws `UnprocessableEntityError('INSUFFICIENT_BALANCE')` (`422`) when balance < total, AND `ConflictError('ACCOUNT_NOT_ELIGIBLE')` (`409`) when `status !== 'ACTIVE'` (`DORMANT`/`BLOCKED`). Spec flowchart explicitly highlights insufficient balance (`422`), leaving `DORMANT`/`BLOCKED` outcomes implicit. | Catch both `INSUFFICIENT_BALANCE` (`422`) and `ACCOUNT_NOT_ELIGIBLE` (`409`) in Phase A, rollback the query runner lock, record `TRANSACTION_LOGS` with `status: 'FAILED'`, `responseCode` (`'422'` or `'409'`), descriptive `failureReason`, and leave account balance untouched. |
| `GAP-TX-02` | **High** | Phase B Compensation Refund Order & Error Types (`TRANSACTIONS.md` §5) | `directApiClient.chargeBill` throws `ServiceUnavailableError('PARTNER_TIMEOUT')` (`503`), `ServiceUnavailableError('PARTNER_UNAVAILABLE')` (`503`), or `AppError(400, 'PARTNER_CHARGE_REJECTED')`. Spec shows `'504'` response code on timeout (`response_code = '504'`). | Inside a fresh `QueryRunner` transaction: call `creditAccountAtomic(qr, accountId, totalDebited)` first, update `TRANSACTION_LOGS`: for `PARTNER_TIMEOUT` set `status = 'RETRY_QUEUE', responseCode = '504'`; for other `5xx`/`503` set `status = 'RETRY_QUEUE', responseCode = '503'`; for `4xx` set `status = 'FAILED', responseCode = '400'`. |
| `GAP-TX-03` | **High** | Manual Retry Eligibility & `MAX_RETRY_COUNT` (`TRANSACTIONS.md` §4.2 & §5) | `POST /:transactionId/retry` allows retrying `RETRY_QUEUE` or `FAILED`, whereas spec also sets `MAX_RETRY_COUNT = 3`. Retrying an already-`SUCCESS` or `PENDING` row, or exceeding `retryCount >= 3`, lacks explicit HTTP codes. | Reject retrying `SUCCESS` or `PENDING` with `409 TRANSACTION_NOT_RETRYABLE` (`409 CONFLICT`); enforce `MAX_RETRY_COUNT = 3` cleanly (if `retryCount >= 3` on retry attempt or exhaustion, fail/transition to `FAILED` with `'Max retry attempts exceeded'`). |
| `GAP-TX-04` | **Medium** | `batches/today` WIB Boundary, Zero-Divisor & Volume Scope (§4.2) | Spec prints `slaSuccessRatePercent: "98.80"`, `totalVolumeSettled`, `totalBniFeeCollected`, without stating behavior when `total === 0` or whether `FAILED`/`RETRY_QUEUE` amounts count in `totalVolumeSettled`. | Scope query strictly to today `00:00:00.000`–`23:59:59.999` `Asia/Jakarta` (`UTC+7`); return `slaSuccessRatePercent: "0.00"` when `total === 0`; sum `totalVolumeSettled` (`AMOUNT`) and `totalBniFeeCollected` (`FEE_AMOUNT`) strictly over `STATUS = 'SUCCESS'` rows. |
| `GAP-TX-05` | **Medium** | `GET /admin/transactions/audit` PII & Query Contract (§4.2) | Allows searching by `?cif=` or `?accountNumber=`. Behavior when both are provided or neither is provided, and exact nested shape, need strict enforcement. | Require at least one of `cif` or `accountNumber` (`400 VALIDATION_ERROR` if empty); return `404 CUSTOMER_NOT_FOUND` (`NOT_FOUND`) if unmatched; strip `passwordHash` completely while exposing `mandates` with `biometricToken`, `isBiometricVerified`, `createdAt`, and chronological `transactions`. |
| `GAP-TX-06` | **Medium** | Express Route Order on `/api/v1/admin/transactions` (§4.2) | Static paths `/batches/today`, `/retry-queue`, `/audit` sit alongside `POST /:transactionId/retry`. Wait: `/retry-queue` is both `GET` and `POST`. | Register `/batches/today`, `/retry-queue`, and `/audit` strictly **before** `/:transactionId/retry` so `"retry-queue"` or `"audit"` are never parsed as `:transactionId`. |
| `GAP-TX-07` | **Medium** | `GET /api/v1/transactions` Query Filters & Date Range Validation (§4.1) | Supports `?status=&mandateId=&fromDate=&toDate=&page=&limit=`. Undefined behavior for invalid `status`, `fromDate > toDate`, `limit > 50`, or `mandateId` belonging to another user. | Validate Zod params (`status` enum, positive int `mandateId`, valid dates, `fromDate <= toDate`, `page >= 1`, `limit 1..50`) returning `400 VALIDATION_ERROR`; scope SQL strictly via `mandate.userId = req.auth.sub` so another user's `mandateId` returns `0` items without leaking existence. |
| `GAP-TX-08` | **Low** | Notification Dispatch Resilience in Phase B (§2 & §5) | Phase B dispatches `DEBIT_SUCCESS`, `DEBIT_FAILED`, or `RETRY_QUEUE_ALERT` via `NotificationsService.send`. An Expo/notification error must NEVER undo a settled financial transaction. | Wrap `NotificationsService.send` calls inside Phase B in `try/catch` + log warning so financial settlement remains committed even if notifications fail. |
| `GAP-TX-09` | **Low** | `GET /retry-queue` & `POST /retry-queue` Partial Batch Summary (§4.2) | `GET /retry-queue` mentions "List transactions in `RETRY_QUEUE` (and optionally filterable `FAILED`)". Batch trigger return shape not printed verbatim. | Default `GET /retry-queue` to `status = 'RETRY_QUEUE'` (accept `?status=FAILED` or `?status=ALL` optionally); `POST /retry-queue` processes all `RETRY_QUEUE` items and returns `{ processedCount, succeededCount, failedCount, requeuedCount, results }` with per-item outcome. |

---

## 3. Master Traceability Matrix

| Requirement / Matrix ID | Description | Covered Test Case IDs | Automation Layer |
| :--- | :--- | :--- | :--- |
| `TC-TX-01` (`FT-SCH-02`, `FT-ACC-02`) | Happy debit `54990.00 + 1500.00` from `8500000.00` -> `SUCCESS`, balance `"8443510.00"` | `TC-TX-01`, `TC-TX-10`, `TC-TX-22`, `TC-TX-24` | Unit |
| `TC-TX-02` (`FT-ACC-02`) | Insufficient balance (`50000.00 < 56490.00`) -> `FAILED`, balance unchanged | `TC-TX-02`, `TC-TX-11`, `TC-TX-14`, `TC-TX-25` | Unit |
| `TC-TX-03` (`FT-SCH-03`) | Re-run with existing `SUCCESS` `idempotencyKey` -> no Direct API call or double debit | `TC-TX-03`, `TC-TX-09`, `TC-TX-19` | Unit |
| `TC-TX-04` (`FT-SCH-03`, `FT-OPS-02`) | Direct API `504` timeout refunds balance & moves tx to `RETRY_QUEUE` | `TC-TX-04`, `TC-TX-15`, `TC-TX-16`, `TC-TX-17` | Unit |
| `TC-TX-05` (`FT-OPS-02`) | `ADMIN_OPS` triggers `POST /retry-queue` -> re-debit, `retryCount + 1`, `SUCCESS` | `TC-TX-05`, `TC-TX-41`..`TC-TX-48` | Integration |
| `TC-TX-06` (`FT-OPS-01`) | `ADMIN_OPS` `GET /batches/today` accurate counts, SLA rate & fee totals | `TC-TX-06`, `TC-TX-35`..`TC-TX-40` | Integration |
| `TC-TX-07` (`FT-OPS-03`) | `ADMIN_OPS` `GET /audit?cif=CIF991001` returns biometric proof & tx logs | `TC-TX-07`, `TC-TX-49`..`TC-TX-54` | Integration |
| `TC-TX-08` (Security & Receipts) | Cross-customer `404` on receipt; `CUSTOMER` / `ADMIN_BIZ` `403` on `/admin/transactions/*` | `TC-TX-08`, `TC-TX-26`..`TC-TX-34` | Integration |
| Locking, Client, Oracle & Parity | `DYNAMIC` biller, mandate/biller guards, `directApiClient` Axios/headers, `pessimistic_write`, `ORA-*`, Postman | `TC-TX-12`, `TC-TX-13`, `TC-TX-18`, `TC-TX-20`, `TC-TX-21`, `TC-TX-23`, `TC-TX-55`..`TC-TX-60` | Unit + Integration + Spec |

---

## 4. Role-Based Access Control (RBAC) & Actor Matrix

| Endpoint | Unauth (`No JWT`) | `CUSTOMER` (Owner) | `CUSTOMER` (Other) | `ADMIN_BIZ` | `ADMIN_OPS` | `SUPER_ADMIN` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `GET /api/v1/transactions` | `401` | `200` (own) | `200` (own) | `403` | `403` | `403` |
| `GET /api/v1/transactions/:transactionId/receipt` | `401` | `200` | `404` | `403` | `403` | `403` |
| `GET /api/v1/admin/transactions/batches/today` | `401` | `403` | `403` | `403` | `200` | `200` |
| `GET /api/v1/admin/transactions/retry-queue` | `401` | `403` | `403` | `403` | `200` | `200` |
| `POST /api/v1/admin/transactions/retry-queue` | `401` | `403` | `403` | `403` | `200` | `200` |
| `POST /api/v1/admin/transactions/:transactionId/retry` | `401` | `403` | `403` | `403` | `200` | `200` |
| `GET /api/v1/admin/transactions/audit` | `401` | `403` | `403` | `403` | `200` | `200` |

---

## 5. Detailed Test Cases

### Suite 1 — Core Specification Matrix (`TC-TX-01` to `TC-TX-08`)

#### `TC-TX-01`: Execute Direct Debit for Fixed Biller With Sufficient Balance (`SUCCESS`)
- **Traces To:** `FT-SCH-02`, `FT-ACC-02`, `.requirements/TRANSACTIONS.md` `TC-TX-01`
- **Priority / Type:** P0 / Unit (`TransactionsService.executeMandateDebit`)
- **Preconditions:** Dimas owns `ACTIVE` mandate (`Spotify`, `FIXED`, `fixedAmount: "54990.00"`, `bniFee: "1500.00"`, `merchantFee: "500.00"`, `isBiometricVerified: true`) funded by account `"8500000.00"`; `directApiClient.chargeBill` returns `{ responseCode: '200', partnerRef: 'OK-01' }`.
- **Steps:**
  1. Call `service.executeMandateDebit({ mandateId: dimasSpotifyMandate.mandateId, idempotencyKey: 'subsync-m1-2026-12' })`.
- **Expected Result:**
  - Transaction log persisted with `status: 'SUCCESS'`, `amount: "54990.00"`, `feeAmount: "1500.00"`, `totalDebited: "56490.00"`, `responseCode: "200"`, `retryCount: 0`.
  - Dimas's account balance becomes exact `"8443510.00"`.
  - `directApiClient.chargeBill` called once with header payload `idempotencyKey: 'subsync-m1-2026-12'`, `amount: '54990.00'`.
  - Mandate `lastDetectedAmount` updated to `"54990.00"`.

#### `TC-TX-02`: Execute Direct Debit Fails Gracefully When Balance Is Insufficient
- **Traces To:** `FT-ACC-02`, `.requirements/TRANSACTIONS.md` `TC-TX-02`
- **Priority / Type:** P0 / Unit (`TransactionsService.executeMandateDebit`)
- **Preconditions:** Ratna's account has balance `"50000.00"`; mandate `Spotify` requires `totalDebited = "56490.00"`.
- **Steps:**
  1. Call `service.executeMandateDebit({ mandateId: ratnaLowBalMandate.mandateId, idempotencyKey: 'subsync-lowbal-2026-12' })`.
- **Expected Result:**
  - Transaction returns & persists `status: 'FAILED'`, `failureReason: 'Insufficient Balance'` (case-insensitive match on `"Insufficient Balance"`), `responseCode: '422'`.
  - Account balance remains untouched (`"50000.00"`).
  - `directApiClient.chargeBill` was NOT called (`0` times).

#### `TC-TX-03`: Idempotency Short-Circuit Prevents Double-Debit When Key Already `SUCCESS`
- **Traces To:** `FT-SCH-03`, `.requirements/TRANSACTIONS.md` `TC-TX-03`
- **Priority / Type:** P0 / Unit (`TransactionsService.executeMandateDebit`)
- **Preconditions:** `TRANSACTION_LOGS` already contains `dimasSuccessTx` with `idempotencyKey: 'seed-subsync-m1-2026-11'` and `status: 'SUCCESS'`; Dimas balance is `"8500000.00"`.
- **Steps:**
  1. Call `service.executeMandateDebit({ mandateId: dimasSpotifyMandate.mandateId, idempotencyKey: 'seed-subsync-m1-2026-11' })`.
- **Expected Result:**
  - Returns existing `SUCCESS` transaction (`transactionId === dimasSuccessTx.transactionId`).
  - `directApiClient.chargeBill` called `0` times.
  - Account balance stays `"8500000.00"` and total `TRANSACTION_LOGS` count does not increase.

#### `TC-TX-04`: Direct API `504` Timeout Triggers Atomic Compensation Refund & Moves Transaction to `RETRY_QUEUE`
- **Traces To:** `FT-SCH-03`, `FT-OPS-02`, `.requirements/TRANSACTIONS.md` `TC-TX-04`
- **Priority / Type:** P0 / Unit (`TransactionsService.executeMandateDebit`)
- **Preconditions:** Dimas account balance `"8500000.00"`; `directApiClient.chargeBill` rejects with `ServiceUnavailableError('PARTNER_TIMEOUT', 'Partner Direct API timed out')`.
- **Steps:**
  1. Call `service.executeMandateDebit({ mandateId: dimasSpotifyMandate.mandateId, idempotencyKey: 'subsync-timeout-2026-12' })`.
- **Expected Result:**
  - Account balance is refunded back to exact `"8500000.00"`.
  - `TRANSACTION_LOGS` row has `status: 'RETRY_QUEUE'`, `responseCode: '504'`, `failureReason` populated.
  - Active `ADMIN_OPS` users receive `OPERATIONS` (`RETRY_QUEUE_ALERT`) notification.

#### `TC-TX-05`: `ADMIN_OPS` Triggers `POST /api/v1/admin/transactions/retry-queue` After Partner Recovery
- **Traces To:** `FT-OPS-02`, `.requirements/TRANSACTIONS.md` `TC-TX-05`
- **Priority / Type:** P0 / Integration (`POST /api/v1/admin/transactions/retry-queue`)
- **Preconditions:** `ratnaRetryTx` (`RETRY_QUEUE`, `retryCount: 1`, `totalDebited: "1852500.00"`, `idempotencyKey: 'seed-subsync-m3-2026-11'`) funded by `ratnaRichAccount` (`"5000000.00"`); `directApiClient.chargeBill` now returns `200 OK`.
- **Steps:**
  1. `ADMIN_OPS` sends `POST /api/v1/admin/transactions/retry-queue` with `Authorization: Bearer <budiOpsToken>`.
- **Expected Result:**
  - HTTP `200 OK`, `body.success === true`.
  - `ratnaRetryTx` transitions to `status: 'SUCCESS'`, `responseCode: '200'`, `retryCount: 2`, `failureReason: null`.
  - `ratnaRichAccount` balance becomes `"3147500.00"` (`5000000.00 - 1852500.00`).
  - Partner Direct API called with exact same `idempotencyKey: 'seed-subsync-m3-2026-11'`.

#### `TC-TX-06`: `ADMIN_OPS` Calls `GET /api/v1/admin/transactions/batches/today` With Accurate SLA & Fee Totals
- **Traces To:** `FT-OPS-01`, `.requirements/TRANSACTIONS.md` `TC-TX-06`
- **Priority / Type:** P0 / Integration (`GET /api/v1/admin/transactions/batches/today`)
- **Preconditions:** Today WIB has `3` transactions: `1` `SUCCESS` (`amount: "186000.00"`, `feeAmount: "2000.00"`), `1` `RETRY_QUEUE` (`1850000.00`), `1` `FAILED` (`54990.00`); plus `1` historical `SUCCESS` transaction from `7` days ago.
- **Steps:**
  1. `ADMIN_OPS` sends `GET /api/v1/admin/transactions/batches/today`.
- **Expected Result:**
  - HTTP `200 OK`, `body.success === true`.
  - `data.counts` = `{ total: 3, pending: 0, success: 1, failed: 1, retryQueue: 1 }` (excludes the 7-day-old row!).
  - `data.slaSuccessRatePercent === "33.33"`.
  - `data.totalVolumeSettled === "186000.00"`, `data.totalBniFeeCollected === "2000.00"`.

#### `TC-TX-07`: `ADMIN_OPS` Searches `GET /api/v1/admin/transactions/audit?cif=CIF991001`
- **Traces To:** `FT-OPS-03`, `.requirements/TRANSACTIONS.md` `TC-TX-07`
- **Priority / Type:** P0 / Integration (`GET /api/v1/admin/transactions/audit`)
- **Preconditions:** Dimas (`CIF991001`) owns mandates (including `biometricToken`, `isBiometricVerified: true`) and transaction logs (`dimasSuccessTx`, `dimasTodaySuccessTx`); Ratna (`CIF991002`) owns separate mandates/transactions.
- **Steps:**
  1. `ADMIN_OPS` sends `GET /api/v1/admin/transactions/audit?cif=CIF991001`.
- **Expected Result:**
  - HTTP `200 OK`, `body.success === true`.
  - Response includes Dimas's customer profile (without `passwordHash`), linked accounts, mandates containing `biometricToken` & `isBiometricVerified` proof, and chronological `TRANSACTION_LOGS` containing only Dimas's transactions.

#### `TC-TX-08`: Cross-Customer E-Receipt Returns `404` & Customer/Non-Ops Admin Blocked From `/admin/transactions/*` (`403`)
- **Traces To:** `Security`, `.requirements/TRANSACTIONS.md` `TC-TX-08`
- **Priority / Type:** P0 / Integration (RBAC & Ownership)
- **Preconditions:** `ratnaFailedTx` belongs to Ratna; `CUSTOMER` (`Dimas`), `ADMIN_BIZ` (`Sari`), `ADMIN_OPS` (`Budi`) tokens.
- **Steps:**
  1. Dimas calls `GET /api/v1/transactions/${ratnaFailedTx.transactionId}/receipt`.
  2. Dimas calls all 5 `/api/v1/admin/transactions/*` endpoints.
  3. `ADMIN_BIZ` (`Sari`) calls `/batches/today`, `GET /retry-queue`, `POST /retry-queue`, `POST /:id/retry`, `/audit`.
- **Expected Result:**
  - Step 1 returns `404 NOT_FOUND`.
  - Step 2 returns `403 FORBIDDEN` on all 5 admin routes.
  - Step 3 returns `403 FORBIDDEN` on all 5 `ADMIN_OPS`-restricted routes.

---

### Suite 2 — Direct Debit Engine Deep-Dive (`TC-TX-09` to `TC-TX-18`)

#### `TC-TX-09`: In-Flight `PENDING` Idempotency Key Throws `409 TRANSACTION_IN_PROGRESS`
- **Traces To:** `FT-SCH-03`, `.requirements/TRANSACTIONS.md` §5
- **Priority / Type:** P0 / Unit
- **Preconditions:** `TRANSACTION_LOGS` already has a `PENDING` row with `idempotencyKey: 'subsync-inflight-1'`.
- **Steps:**
  1. Call `service.executeMandateDebit({ mandateId: dimasSpotifyMandate.mandateId, idempotencyKey: 'subsync-inflight-1' })`.
- **Expected Result:**
  - Rejects with `ConflictError` (`409`, `code: 'TRANSACTION_IN_PROGRESS'`); zero balance modification or Direct API calls.

#### `TC-TX-10`: `DYNAMIC` Biller Calls `directApiClient.inquiryBill` Before Charging & Updates `lastDetectedAmount`
- **Traces To:** `FT-SCH-02`, `.requirements/TRANSACTIONS.md` §5
- **Priority / Type:** P0 / Unit
- **Preconditions:** Active `DYNAMIC` mandate (`PLN_POST`, `bniFee: "2500.00"`, old `lastDetectedAmount: "1000000.00"`) on `ratnaRichAccount` (`"5000000.00"`). `inquiryBill` returns `amount: "1850000.00"`.
- **Steps:**
  1. Call `service.executeMandateDebit({ mandateId: ratnaPlnMandate.mandateId, idempotencyKey: 'subsync-dyn-pln-1' })`.
- **Expected Result:**
  - `inquiryBill` called first with `billerCode: 'PLN_POST'`, `customerRefNumber: '512345678901'`.
  - `chargeBill` called with `amount: '1850000.00'`.
  - `totalDebited = "1852500.00"`, `ratnaRichAccount.balance = "3147500.00"`, `mandate.lastDetectedAmount = "1850000.00"`.

#### `TC-TX-11`: Exact-Balance Boundary (`balance === totalDebited`) Succeeds vs `0.01` Short Fails
- **Traces To:** `FT-ACC-02`, `CODING_RULES.md` §5
- **Priority / Type:** P0 / Unit
- **Preconditions:** `Spotify` requires `54990.00 + 1500.00 = "56490.00"`.
- **Steps:**
  1. Set Ratna balance to `"56490.00"` and execute debit (`key-exact`).
  2. Reset balance to `"56489.99"` and execute debit (`key-short`).
- **Expected Result:**
  - Step 1: `status === 'SUCCESS'`, final balance `"0.00"`.
  - Step 2: `status === 'FAILED'`, `failureReason` indicates `"Insufficient Balance"`, final balance remains `"56489.99"`.

#### `TC-TX-12`: `PAUSED` / `TERMINATED` / Unverified Biometric Mandate Aborts Cleanly Without Debit
- **Traces To:** `.requirements/TRANSACTIONS.md` §5 [2]
- **Priority / Type:** P1 / Unit
- **Preconditions:** `dimasPausedMandate` (`status: 'PAUSED'`), `dimasUnverifiedMandate` (`isBiometricVerified: false`), and nonexistent `mandateId: 999999`.
- **Steps:**
  1. Execute debit on each of the 3 invalid mandates.
- **Expected Result:**
  - Each rejects with `AppError` (`404` for missing mandate, `409` / `422` for `PAUSED` or unverified biometric), calling `directApiClient` `0` times and keeping balance unchanged.

#### `TC-TX-13`: `MAINTENANCE` / `INACTIVE` Biller Aborts/Skips Debit Without Creating `SUCCESS` Charge
- **Traces To:** `.requirements/TRANSACTIONS.md` §5 [2]
- **Priority / Type:** P1 / Unit
- **Preconditions:** `dimasMaintMandate` points to `MAINTENANCE` biller.
- **Steps:**
  1. Call `executeMandateDebit` on `dimasMaintMandate`.
- **Expected Result:**
  - Aborts (`ServiceUnavailableError` `503` or returns `{ status: 'SKIPPED' }` / rejects without touching `ACCOUNTS.balance` or calling `chargeBill`).

#### `TC-TX-14`: `DORMANT` / `BLOCKED` Account Fails Safely With Preserved Balance (`GAP-TX-01`)
- **Traces To:** `GAP-TX-01`, `AccountsService.debitAccountAtomic`
- **Priority / Type:** P0 / Unit
- **Preconditions:** `dimasDormantMandate` points to `DORMANT` account with `"1000000.00"` balance.
- **Steps:**
  1. Call `executeMandateDebit` on `dimasDormantMandate`.
- **Expected Result:**
  - Does not call `chargeBill`, persists `TRANSACTION_LOGS` with `status: 'FAILED'`, balance stays `"1000000.00"`.

#### `TC-TX-15`: Direct API `4xx` Rejection Refunds Reservation, Persists `FAILED` & Notifies Customer (`DEBIT_FAILED`)
- **Traces To:** `GAP-TX-02`, `.requirements/TRANSACTIONS.md` §5 [5]
- **Priority / Type:** P0 / Unit
- **Preconditions:** `directApiClient.chargeBill` throws `AppError(400, 'PARTNER_CHARGE_REJECTED', 'Invalid Subscriber')`.
- **Steps:**
  1. Call `executeMandateDebit` for `dimasSpotifyMandate`.
- **Expected Result:**
  - Account refunded back to `"8500000.00"`.
  - Transaction updated to `status: 'FAILED'`, `responseCode: '400'`, `failureReason` recorded.
  - Customer receives notification (`category: 'TRANSACTION'`, `eventType: 'DEBIT_FAILED'`, `dedupKey: tx:{transactionId}:FAILED`).

#### `TC-TX-16`: Direct API `5xx`/`PARTNER_UNAVAILABLE` Moves to `RETRY_QUEUE` & Alerts Active `ADMIN_OPS` Only
- **Traces To:** `GAP-TX-02`, `.requirements/TRANSACTIONS.md` §5 [5]
- **Priority / Type:** P1 / Unit
- **Preconditions:** `budiOps` (`ADMIN_OPS`, `ACTIVE`), `suspendedOps` (`ADMIN_OPS`, `SUSPENDED`), `sariBiz` (`ADMIN_BIZ`, `ACTIVE`); `chargeBill` rejects with `ServiceUnavailableError('PARTNER_UNAVAILABLE')`.
- **Steps:**
  1. Call `executeMandateDebit`.
- **Expected Result:**
  - Account refunded to `"8500000.00"`, tx saved as `RETRY_QUEUE`.
  - `OPERATIONS` (`RETRY_QUEUE_ALERT`) persisted for `budiOps` only (NOT `suspendedOps`, NOT `sariBiz`).

#### `TC-TX-17`: `SUCCESS` Dispatch Fires `DEBIT_SUCCESS` Notification & Remains Committed Even If Push/Notification Errors (`GAP-TX-08`)
- **Traces To:** `GAP-TX-08`, `.requirements/TRANSACTIONS.md` §5 [5]
- **Priority / Type:** P1 / Unit
- **Preconditions:** `NotificationsService.prototype.send` spied to throw `new Error('Notification DB hiccup')`; `chargeBill` returns `200 OK`.
- **Steps:**
  1. Execute debit for `dimasSpotifyMandate`.
- **Expected Result:**
  - `executeMandateDebit` still completes cleanly with `status: 'SUCCESS'`, `responseCode: '200'`, and balance `"8443510.00"`.

#### `TC-TX-18`: `MAX_RETRY_COUNT = 3` Transitions Exhausted Transaction to Terminal `FAILED`
- **Traces To:** `.requirements/TRANSACTIONS.md` §5 (Retry Guardrails), `GAP-TX-03`
- **Priority / Type:** P0 / Unit
- **Preconditions:** `RETRY_QUEUE` transaction has `retryCount: 2`; `chargeBill` still throws `504` timeout when retried (attempt 3).
- **Steps:**
  1. Trigger retry on the `retryCount: 2` transaction.
  2. Attempt a 4th manual retry on a transaction already at `retryCount: 3`.
- **Expected Result:**
  - Step 1: Account balance refunded, `retryCount` becomes `3`, status transitions from `RETRY_QUEUE` -> terminal `FAILED` (`failureReason: 'Max retry attempts exceeded'`).
  - Step 2: Rejects (`409` / `422` max retry cap) without charging account or calling partner API.

---

### Suite 3 — `directApiClient`, Locking & Decimal Arithmetic (`TC-TX-19` to `TC-TX-25`)

#### `TC-TX-19`: Retrying `RETRY_QUEUE` Row Reuses Exact Same `idempotencyKey` Across Phase B Calls
- **Traces To:** `FT-SCH-03`, `.requirements/TRANSACTIONS.md` §5
- **Priority / Type:** P0 / Unit
- **Preconditions:** `ratnaRetryTx` has `idempotencyKey: 'seed-subsync-m3-2026-11'`.
- **Steps:**
  1. Retry `ratnaRetryTx` cleanly when partner succeeds.
- **Expected Result:**
  - `directApiClient.chargeBill` receives `{ idempotencyKey: 'seed-subsync-m3-2026-11', ... }` matching original key; no duplicate row created.

#### `TC-TX-20`: Phase A Releases DB `pessimistic_write` Lock (`commitTransaction`) Strictly Before Phase B `chargeBill`
- **Traces To:** `.requirements/TRANSACTIONS.md` §5 (`Phase A + Phase B`)
- **Priority / Type:** P0 / Unit
- **Preconditions:** `txStore.events` logs lock, commit, and `directApiClient.chargeBill` sequence.
- **Steps:**
  1. Run `executeMandateDebit` for `dimasSpotifyMandate`.
- **Expected Result:**
  - Event sequence strictly observes `queryRunner.startTransaction` -> `setLock:pessimistic_write` -> `queryRunner.commitTransaction` BEFORE `directApiClient.chargeBill`.

#### `TC-TX-21`: Live `lib/direct-api-client.ts` Sends `Idempotency-Key` Header & Maps Axios `504`/`ECONNABORTED`, `4xx`, `5xx`
- **Traces To:** `lib/direct-api-client.ts`, `CODING_RULES.md`
- **Priority / Type:** P0 / Unit (`jest.requireActual('../../lib/direct-api-client')`)
- **Preconditions:** `DIRECT_API_MOCK_MODE='false'`, `axios.post` spied/mocked via Jest.
- **Steps:**
  1. `chargeBill` success (`200`) -> verify `headers['Idempotency-Key']`.
  2. `axios.isAxiosError` timeout (`code: 'ECONNABORTED'` / status `504`) -> expect `PARTNER_TIMEOUT` (`503`).
  3. Axios `400` -> expect `PARTNER_CHARGE_REJECTED` (`400`).
  4. Axios `500` -> expect `PARTNER_UNAVAILABLE` (`503`).
- **Expected Result:**
  - All 4 Axios paths behave per `lib/direct-api-client.ts` contract, then `DIRECT_API_MOCK_MODE` restored to `'true'`.

#### `TC-TX-22`: `decimal.js` Fractional Precision Preserved (`33333.33 + 1666.67` & `"0.01" + "0.02"`)
- **Traces To:** `CODING_RULES.md` §5
- **Priority / Type:** P1 / Unit
- **Preconditions:** Custom fixed biller with `fixedAmount: "33333.33"`, `bniFee: "1666.67"`; account `"100000.01"`.
- **Steps:**
  1. Execute debit.
- **Expected Result:**
  - `totalDebited === "35000.00"`, remaining account balance === `"65000.01"` (zero IEEE-754 drift).

#### `TC-TX-23`: Concurrent Lock Contention (`ORA-00054`) Rolls Back Phase A Without Calling Partner API
- **Traces To:** `lib/middleware/error-handler.ts`, `CODING_RULES.md` §4
- **Priority / Type:** P1 / Unit
- **Preconditions:** `txStore.nextLockError = ORA-00054` simulating Oracle `NOWAIT` busy lock on `ACCOUNTS`.
- **Steps:**
  1. Execute debit or handle lock contention error.
- **Expected Result:**
  - QueryRunner `rollbackTransaction` called, `directApiClient.chargeBill` NOT called, balance untouched.

#### `TC-TX-24`: `merchantFee` Is Excluded From Customer `totalDebited` (`amount + bniFee` Only)
- **Traces To:** `.requirements/TRANSACTIONS.md` §3 & `BILLERS.md`
- **Priority / Type:** P1 / Unit
- **Preconditions:** `Spotify` has `fixedAmount: "54990.00"`, `bniFee: "1500.00"`, `merchantFee: "500.00"`.
- **Steps:**
  1. Execute debit for `dimasSpotifyMandate`.
- **Expected Result:**
  - `feeAmount === "1500.00"`, `totalDebited === "56490.00"` (NOT `"56990.00"`).

#### `TC-TX-25`: Retry When Account Balance Dropped Below `totalDebited` Marks `FAILED` Without Partner Call
- **Traces To:** `FT-ACC-02`, `FT-OPS-02`
- **Priority / Type:** P1 / Unit
- **Preconditions:** `ratnaRetryTx` (`totalDebited: "1852500.00"`) exists in `RETRY_QUEUE`, but `ratnaRichAccount` balance lowered to `"100000.00"`.
- **Steps:**
  1. Retry `ratnaRetryTx`.
- **Expected Result:**
  - Fails pre-debit adequacy check, sets `status: 'FAILED'`, `failureReason` contains `"Insufficient Balance"`, increments `retryCount` to `2`, balance remains `"100000.00"`, partner API NOT called.

---

### Suite 4 — Customer Transaction History & E-Receipt HTTP Integration (`TC-TX-26` to `TC-TX-34`)

#### `TC-TX-26`: Customer `GET /api/v1/transactions` Returns Paginated Owned History Sorted Latest First
- **Traces To:** `.requirements/TRANSACTIONS.md` §4.1
- **Priority / Type:** P0 / Integration (`GET /api/v1/transactions`)
- **Preconditions:** Dimas has `2` transactions; Ratna has `2` transactions.
- **Steps:**
  1. Dimas sends `GET /api/v1/transactions?page=1&limit=10`.
- **Expected Result:**
  - HTTP `200 OK`, returns only Dimas's `2` transactions sorted by `executedAt DESC`, with fixed 2-decimal `amount`, `feeAmount`, `totalDebited`, plus `meta: { page: 1, limit: 10, total: 2, totalPages: 1 }`.

#### `TC-TX-27`: Customer `GET /api/v1/transactions` Filters by `status`, `mandateId`, and Date Range (`fromDate`, `toDate`)
- **Traces To:** `.requirements/TRANSACTIONS.md` §4.1, `GAP-TX-07`
- **Priority / Type:** P1 / Integration
- **Preconditions:** Dimas owns tx on Netflix (`today`) and Spotify (`7 days ago`).
- **Steps:**
  1. Filter `?mandateId=${dimasSpotifyMandate.mandateId}&status=SUCCESS`.
  2. Filter `?mandateId=${ratnaPlnMandate.mandateId}` (cross-user mandate).
- **Expected Result:**
  - Step 1 returns only Spotify tx (`length === 1`).
  - Step 2 returns `200 OK` with `0` items (never leaks Ratna's mandate transactions).

#### `TC-TX-28`: `GET /api/v1/transactions` Rejects Invalid Query Parameters (`400 VALIDATION_ERROR`)
- **Traces To:** `GAP-TX-07`
- **Priority / Type:** P1 / Integration
- **Preconditions:** Dimas authenticated.
- **Steps:**
  1. Send `?status=UNKNOWN`, `?limit=51`, `?page=0`, `?fromDate=2026-12-10&toDate=2026-12-01`.
- **Expected Result:**
  - All return HTTP `400 Bad Request` (`error.code === 'VALIDATION_ERROR'`).

#### `TC-TX-29`: `GET /api/v1/transactions/:transactionId/receipt` Returns Full Itemized E-Receipt DTO
- **Traces To:** `.requirements/TRANSACTIONS.md` §4.1
- **Priority / Type:** P0 / Integration
- **Preconditions:** `dimasSuccessTx` (`54990.00`, `1500.00`, `56490.00`, `Spotify Premium`).
- **Steps:**
  1. Dimas calls `GET /api/v1/transactions/${dimasSuccessTx.transactionId}/receipt`.
- **Expected Result:**
  - HTTP `200 OK`, `body.data` matches E-Receipt contract: `{ transactionId, idempotencyKey, status: 'SUCCESS', billerName: 'Spotify Premium', billerCode: 'SPOTIFY_PREM', customerRefNumber: 'dimas.aditya@gmail.com', accountNumber: '0987654321', amount: '54990.00', feeAmount: '1500.00', totalDebited: '56490.00', currency: 'IDR', responseCode: '200', executedAt }`.

#### `TC-TX-30`: `GET /api/v1/transactions/:transactionId/receipt` Rejects Non-Numeric ID (`400`) & Missing ID (`404`)
- **Traces To:** Validation
- **Priority / Type:** P1 / Integration
- **Preconditions:** Dimas authenticated.
- **Steps:**
  1. Call `GET /api/v1/transactions/abc/receipt`.
  2. Call `GET /api/v1/transactions/999999/receipt`.
- **Expected Result:**
  - `400 VALIDATION_ERROR` and `404 NOT_FOUND`.

#### `TC-TX-31`: Customer With `0` Transactions Receives Empty History (`items: []`, `total: 0`)
- **Traces To:** `.requirements/TRANSACTIONS.md` §4.1
- **Priority / Type:** P2 / Integration
- **Preconditions:** Customer `Bima` has `0` transactions.
- **Steps:**
  1. Bima calls `GET /api/v1/transactions`.
- **Expected Result:**
  - HTTP `200 OK`, `data: []`, `meta: { page: 1, limit: 20, total: 0, totalPages: 0 }`.

#### `TC-TX-32`: Admin Tokens Rejected (`403 FORBIDDEN`) on Customer Transaction History & E-Receipt Routes
- **Traces To:** `RBAC`
- **Priority / Type:** P0 / Integration
- **Preconditions:** `ADMIN_OPS`, `ADMIN_BIZ`, `SUPER_ADMIN` tokens.
- **Steps:**
  1. Send `GET /api/v1/transactions` and `GET /api/v1/transactions/1/receipt` as Admin.
- **Expected Result:**
  - `403 FORBIDDEN`.

#### `TC-TX-33`: Unauthenticated Requests Rejected (`401 UNAUTHORIZED`) on Customer Transaction Routes
- **Traces To:** `Auth`
- **Priority / Type:** P0 / Integration
- **Preconditions:** No JWT header.
- **Steps:**
  1. Call `GET /api/v1/transactions` and `GET /api/v1/transactions/1/receipt`.
- **Expected Result:**
  - `401 UNAUTHORIZED`.

#### `TC-TX-34`: Customer History Pagination (`page=2&limit=1`)
- **Traces To:** `.requirements/TRANSACTIONS.md` §4.1
- **Priority / Type:** P2 / Integration
- **Preconditions:** Dimas has `2` transactions.
- **Steps:**
  1. Request `GET /api/v1/transactions?page=2&limit=1`.
- **Expected Result:**
  - `200 OK`, `data` length `1`, `meta: { page: 2, limit: 1, total: 2, totalPages: 2 }`.

---

### Suite 5 — Admin Ops Batch Monitor (`TC-TX-35` to `TC-TX-40`)

#### `TC-TX-35`: `GET /batches/today` Returns `"0.00"` SLA & Zero Counts When No Transactions Executed Today
- **Traces To:** `GAP-TX-04`, `FT-OPS-01`
- **Priority / Type:** P1 / Integration
- **Preconditions:** Clear today's rows so only 7-day-old `dimasSuccessTx` remains.
- **Steps:**
  1. `ADMIN_OPS` calls `GET /api/v1/admin/transactions/batches/today`.
- **Expected Result:**
  - `200 OK`, `counts: { total: 0, pending: 0, success: 0, failed: 0, retryQueue: 0 }`, `slaSuccessRatePercent: "0.00"`, `totalVolumeSettled: "0.00"`, `totalBniFeeCollected: "0.00"`.

#### `TC-TX-36`: `GET /batches/today` Respects `Asia/Jakarta` (UTC+7) Midnight Boundary
- **Traces To:** `GAP-TX-04`, `FT-OPS-01`
- **Priority / Type:** P1 / Integration
- **Preconditions:** Test clocks at `2026-12-03T16:30:00.000Z` (= `2026-12-03 23:30 WIB`) and `2026-12-03T17:15:00.000Z` (= `2026-12-04 00:15 WIB`).
- **Steps:**
  1. Verify rows at `23:30 WIB` are included in `2026-12-03` batch while `00:15 WIB` counts into `2026-12-04` batch.
- **Expected Result:**
  - Exact `businessDateWib` and counts align with `Asia/Jakarta` UTC+7 calendar day.

#### `TC-TX-37`: `GET /batches/today` Counts `PENDING`, `SUCCESS`, `FAILED`, and `RETRY_QUEUE` Accurately
- **Traces To:** `FT-OPS-01`
- **Priority / Type:** P1 / Integration
- **Preconditions:** Insert `1` additional `PENDING` row for today (total `4` today: `1 PENDING`, `1 SUCCESS`, `1 FAILED`, `1 RETRY_QUEUE`).
- **Steps:**
  1. Call `GET /api/v1/admin/transactions/batches/today`.
- **Expected Result:**
  - `counts: { total: 4, pending: 1, success: 1, failed: 1, retryQueue: 1 }`, `slaSuccessRatePercent: "25.00"`.

#### `TC-TX-38`: `SUPER_ADMIN` Is Authorized on `GET /api/v1/admin/transactions/batches/today` (`200 OK`)
- **Traces To:** `RBAC`
- **Priority / Type:** P1 / Integration
- **Preconditions:** `SUPER_ADMIN` JWT (`rakaSuperToken`).
- **Steps:**
  1. Call `GET /api/v1/admin/transactions/batches/today`.
- **Expected Result:**
  - `200 OK`.

#### `TC-TX-39`: `ADMIN_BIZ` and `CUSTOMER` Blocked (`403 FORBIDDEN`) on `GET /batches/today`
- **Traces To:** `RBAC`
- **Priority / Type:** P0 / Integration
- **Preconditions:** `sariBizToken`, `dimasToken`.
- **Steps:**
  1. Call `GET /api/v1/admin/transactions/batches/today` with each token.
- **Expected Result:**
  - Both return `403 FORBIDDEN`.

#### `TC-TX-40`: Unauthenticated Call to `GET /batches/today` Rejected (`401 UNAUTHORIZED`)
- **Traces To:** `Auth`
- **Priority / Type:** P0 / Integration
- **Preconditions:** No Authorization header.
- **Steps:**
  1. Call `GET /api/v1/admin/transactions/batches/today`.
- **Expected Result:**
  - `401 UNAUTHORIZED`.

---

### Suite 6 — Admin Ops Retry Queue (`TC-TX-41` to `TC-TX-48`)

#### `TC-TX-41`: `GET /api/v1/admin/transactions/retry-queue` Returns `RETRY_QUEUE` Items & Optional `?status=FAILED`
- **Traces To:** `FT-OPS-02`, `GAP-TX-09`
- **Priority / Type:** P0 / Integration
- **Preconditions:** Store has `ratnaRetryTx` (`RETRY_QUEUE`) and `ratnaFailedTx` (`FAILED`).
- **Steps:**
  1. Call `GET /api/v1/admin/transactions/retry-queue`.
  2. Call `GET /api/v1/admin/transactions/retry-queue?status=FAILED`.
- **Expected Result:**
  - Step 1 lists `ratnaRetryTx` only (`status: 'RETRY_QUEUE'`).
  - Step 2 lists `ratnaFailedTx` (`status: 'FAILED'`).

#### `TC-TX-42`: `POST /retry-queue` With Empty Queue Completes Cleanly (`processedCount: 0`)
- **Traces To:** `FT-OPS-02`, `GAP-TX-09`
- **Priority / Type:** P2 / Integration
- **Preconditions:** Update all `RETRY_QUEUE` rows to `SUCCESS`.
- **Steps:**
  1. `ADMIN_OPS` calls `POST /api/v1/admin/transactions/retry-queue`.
- **Expected Result:**
  - `200 OK` with `{ processedCount: 0, succeededCount: 0, failedCount: 0, requeuedCount: 0 }`.

#### `TC-TX-43`: `POST /retry-queue` Handles Mixed Batch Outcomes (`1` Success + `1` Still Timing Out -> `RETRY_QUEUE`)
- **Traces To:** `FT-OPS-02`, `GAP-TX-09`
- **Priority / Type:** P1 / Integration
- **Preconditions:** Two `RETRY_QUEUE` rows: Item A succeeds (`200`), Item B times out (`504`) leaving Item B refunded and still `RETRY_QUEUE` (`retryCount + 1`).
- **Steps:**
  1. Trigger `POST /api/v1/admin/transactions/retry-queue`.
- **Expected Result:**
  - `200 OK`, `processedCount: 2`, `succeededCount: 1`, `requeuedCount: 1`.

#### `TC-TX-44`: `POST /admin/transactions/:transactionId/retry` Retries Single `RETRY_QUEUE` Row & Preserves `idempotencyKey`
- **Traces To:** `FT-OPS-02`, `GAP-TX-03`
- **Priority / Type:** P0 / Integration
- **Preconditions:** `ratnaRetryTx` in `RETRY_QUEUE`; partner recovers (`200`).
- **Steps:**
  1. `ADMIN_OPS` sends `POST /api/v1/admin/transactions/${ratnaRetryTx.transactionId}/retry`.
- **Expected Result:**
  - `200 OK`, `data.status === 'SUCCESS'`, `data.retryCount === 2`, account debited once, `idempotencyKey` unchanged.

#### `TC-TX-45`: Single Manual Retry Rejects Already-`SUCCESS` (`409`) or Nonexistent (`404`) or Invalid Param (`400`)
- **Traces To:** `GAP-TX-03`
- **Priority / Type:** P1 / Integration
- **Preconditions:** `dimasSuccessTx` (`SUCCESS`).
- **Steps:**
  1. Call `POST /api/v1/admin/transactions/${dimasSuccessTx.transactionId}/retry`.
  2. Call `POST /api/v1/admin/transactions/999999/retry` and `POST /api/v1/admin/transactions/abc/retry`.
- **Expected Result:**
  - Step 1 returns `409` (`TRANSACTION_NOT_RETRYABLE` / `CONFLICT`).
  - Missing returns `404 NOT_FOUND`; invalid ID returns `400 VALIDATION_ERROR`.

#### `TC-TX-46`: Single Manual Retry Exhausts `MAX_RETRY_COUNT = 3` cleanly
- **Traces To:** `FT-OPS-02`, `GAP-TX-03`
- **Priority / Type:** P1 / Integration
- **Preconditions:** `ratnaRetryTx` set to `retryCount: 2`, partner keeps returning `504`.
- **Steps:**
  1. Call `POST /api/v1/admin/transactions/${ratnaRetryTx.transactionId}/retry`.
- **Expected Result:**
  - Account stays refunded, `retryCount === 3`, status transitions to terminal `FAILED` (`failureReason: 'Max retry attempts exceeded'`).

#### `TC-TX-47`: `SUPER_ADMIN` Authorized on Retry Queue Endpoints (`200 OK`)
- **Traces To:** `RBAC`
- **Priority / Type:** P1 / Integration
- **Preconditions:** `SUPER_ADMIN` token.
- **Steps:**
  1. `SUPER_ADMIN` calls `GET /retry-queue`, `POST /:id/retry`, and `POST /retry-queue`.
- **Expected Result:**
  - All return `200 OK`.

#### `TC-TX-48`: `CUSTOMER` and `ADMIN_BIZ` Blocked (`403`), Unauthenticated Blocked (`401`) on Retry Endpoints
- **Traces To:** `RBAC`
- **Priority / Type:** P0 / Integration
- **Preconditions:** Tokens + unauth.
- **Steps:**
  1. Call `GET /retry-queue`, `POST /retry-queue`, `POST /1/retry`.
- **Expected Result:**
  - `401 UNAUTHORIZED` without token; `403 FORBIDDEN` for `CUSTOMER` and `ADMIN_BIZ`.

---

### Suite 7 — Admin Ops Dispute Audit Trail (`TC-TX-49` to `TC-TX-54`)

#### `TC-TX-49`: `GET /audit?accountNumber=0987654321` Searches Customer Audit Trail by Account Number
- **Traces To:** `FT-OPS-03`, `GAP-TX-05`
- **Priority / Type:** P0 / Integration
- **Preconditions:** Dimas owns account `0987654321`.
- **Steps:**
  1. `ADMIN_OPS` sends `GET /api/v1/admin/transactions/audit?accountNumber=0987654321`.
- **Expected Result:**
  - `200 OK`, returns Dimas's customer record (no `passwordHash`), linked account, mandates with `biometricToken`, and transaction logs.

#### `TC-TX-50`: `GET /audit` Rejects Request Missing Both `cif` and `accountNumber` (`400 VALIDATION_ERROR`)
- **Traces To:** `.requirements/TRANSACTIONS.md` §4.2, `GAP-TX-05`
- **Priority / Type:** P0 / Integration
- **Preconditions:** `ADMIN_OPS` authenticated.
- **Steps:**
  1. Send `GET /api/v1/admin/transactions/audit` (no query params).
- **Expected Result:**
  - HTTP `400 Bad Request`, `error.code === 'VALIDATION_ERROR'`.

#### `TC-TX-51`: `GET /audit` Returns `404 NOT_FOUND` for Nonexistent `cif` or `accountNumber`
- **Traces To:** `GAP-TX-05`
- **Priority / Type:** P1 / Integration
- **Preconditions:** `ADMIN_OPS` authenticated.
- **Steps:**
  1. Call `/audit?cif=CIFUNKNOWN99` and `/audit?accountNumber=9999999999`.
- **Expected Result:**
  - Both return `404 NOT_FOUND`.

#### `TC-TX-52`: `GET /audit` for Valid Customer With Zero Transactions Returns Clean Empty Arrays
- **Traces To:** `FT-OPS-03`
- **Priority / Type:** P2 / Integration
- **Preconditions:** Bima (`CIF991003`) has `0` mandates and `0` transactions.
- **Steps:**
  1. Call `GET /api/v1/admin/transactions/audit?cif=CIF991003`.
- **Expected Result:**
  - `200 OK`, returns customer profile, accounts, `mandates: []`, `transactions: []`.

#### `TC-TX-53`: `SUPER_ADMIN` Can Access `/audit`; `ADMIN_BIZ` and `CUSTOMER` Blocked (`403`); Unauth (`401`)
- **Traces To:** `RBAC`
- **Priority / Type:** P0 / Integration
- **Preconditions:** All role tokens.
- **Steps:**
  1. `SUPER_ADMIN` calls `/audit?cif=CIF991001` -> `200 OK`.
  2. `ADMIN_BIZ` and `CUSTOMER` call `/audit?cif=CIF991001` -> `403 FORBIDDEN`.
  3. Unauth calls `/audit?cif=CIF991001` -> `401 UNAUTHORIZED`.
- **Expected Result:**
  - Exact RBAC enforcement across all actors.

#### `TC-TX-54`: Audit Response Strictly Excludes `passwordHash` & Secrets While Including Biometric Consent Proof
- **Traces To:** `FT-OPS-03`, `CODING_RULES.md` §9
- **Priority / Type:** P0 / Integration
- **Preconditions:** Dimas has `passwordHash` in `USERS` and 64-char SHA-256 `biometricToken` in `SUBSCRIPTION_MANDATES`.
- **Steps:**
  1. Call `GET /api/v1/admin/transactions/audit?cif=CIF991001` and serialize `res.body`.
- **Expected Result:**
  - Serialized response does NOT contain `'passwordHash'` or bcrypt prefix `'$2b$'`.
  - Mandates include `biometricToken`, `isBiometricVerified: true`, and `createdAt`.

---

### Suite 8 — Oracle Constraints, Route Order, Error Envelopes & Postman Parity (`TC-TX-55` to `TC-TX-60`)

#### `TC-TX-55`: Oracle `ORA-00001` Unique `IDEMPOTENCY_KEY` Constraint Mapped to `409 CONFLICT`
- **Traces To:** `db/migrations/1733100000000`, `lib/middleware/error-handler.ts`
- **Priority / Type:** P1 / Unit
- **Preconditions:** `dimasSuccessTx` uses `idempotencyKey: 'seed-subsync-m1-2026-11'`.
- **Steps:**
  1. Bypass service and directly persist a second `TransactionLogEntity` with the same `idempotencyKey`.
  2. Pass caught error through Express `errorHandler`.
- **Expected Result:**
  - Store throws `ORA-00001`; `errorHandler` maps to `409 CONFLICT` without leaking SQL.

#### `TC-TX-56`: Oracle `ORA-02290` Check Constraints (`chk_tx_status`, `chk_accounts_balance >= 0`) Map to `400 CONSTRAINT_VIOLATION`
- **Traces To:** `db/migrations/1733100000000`, `lib/middleware/error-handler.ts`
- **Priority / Type:** P1 / Unit
- **Preconditions:** `InMemoryTransactionsStore` + `errorHandler`.
- **Steps:**
  1. Insert transaction with invalid status `'CANCELLED'`.
  2. Persist account with negative balance `"-0.01"`.
- **Expected Result:**
  - Store throws `ORA-02290`; `errorHandler` returns `400 CONSTRAINT_VIOLATION`.

#### `TC-TX-57`: Oracle `ORA-02291` (`fk_tx_mandate`) Maps to `400 FOREIGN_KEY_VIOLATION` & `ORA-00054` Maps to `409 RESOURCE_BUSY`
- **Traces To:** `lib/middleware/error-handler.ts`
- **Priority / Type:** P1 / Unit
- **Preconditions:** `InMemoryTransactionsStore` + `errorHandler`.
- **Steps:**
  1. Insert transaction with nonexistent `mandateId: 999999`.
  2. Pass `ORA-00054` error through `errorHandler`.
- **Expected Result:**
  - `ORA-02291` -> `400 FOREIGN_KEY_VIOLATION`; `ORA-00054` -> `409 RESOURCE_BUSY`.

#### `TC-TX-58`: Static Admin Transaction Routes Never Shadowed by `/:transactionId/retry` Parameter Parsing
- **Traces To:** `GAP-TX-06`
- **Priority / Type:** P0 / Integration
- **Preconditions:** `ADMIN_OPS` authenticated.
- **Steps:**
  1. Call `GET /api/v1/admin/transactions/batches/today`, `GET /api/v1/admin/transactions/retry-queue`, `POST /api/v1/admin/transactions/retry-queue`, and `GET /api/v1/admin/transactions/audit?cif=CIF991001`.
- **Expected Result:**
  - Zero `400 VALIDATION_ERROR` parameter errors; every static path resolves to its dedicated handler (`200 OK`).

#### `TC-TX-59`: Standard Error Envelope (`x-request-id`) & Zero Secret/SQL Leakage Across Transaction Failures
- **Traces To:** `CODING_RULES.md` §6, §9
- **Priority / Type:** P0 / Unit + Integration
- **Preconditions:** Forced `401`, `403`, `404`, `500` errors.
- **Steps:**
  1. Verify headers & bodies in both `errorHandler` unit check and HTTP Supertest calls.
- **Expected Result:**
  - Every failure includes `x-request-id`, `{ success: false, error: { code, message, requestId } }`, and never exposes `passwordHash`, JWT secrets, or raw SQL.

#### `TC-TX-60`: Environment Guard (`DIRECT_API_MOCK_MODE`, `EXPO_PUSH_ENABLED`) & Postman Collection Parity (7 Requests)
- **Traces To:** `CODING_RULES.md` §10.1
- **Priority / Type:** P0 / Unit + Spec Parity
- **Preconditions:** `postman/wondr-subsync.postman_collection.json` and `postman/wondr-subsync.postman_environment.json`.
- **Steps:**
  1. Verify test env flags (`SCHEDULER_ENABLED='false'`, `EXPO_PUSH_ENABLED='false'`, `TZ='Asia/Jakarta'`).
  2. Verify Postman `Transactions` folder has all **7** endpoints (2 Customer + 5 Admin) using `{{baseUrl}}`, `{{customerAccessToken}}`, `{{adminAccessToken}}`, `{{transactionId}}`, `{{cifNumber}}`, status test scripts, valid JSON, and zero hardcoded secrets.
- **Expected Result:**
  - All checks pass.

---

## 6. Automation Blueprint

| File | Purpose |
| :--- | :--- |
| [transactions-test-helpers.ts](file:///c:/hacktiv8/alp/sc/core-be/test/helpers/transactions-test-helpers.ts) | Unified in-memory Oracle mock store + `DataSource` (supporting `EntityManager.createQueryBuilder` `.setLock('pessimistic_write')`, rollback snapshots, Oracle constraints `ORA-00001`/`02290`/`02291`/`00054`) + `createMockDirectApiClient()` |
| [transactions.service.test.ts](file:///c:/hacktiv8/alp/sc/core-be/test/unit/transactions.service.test.ts) | Jest unit tests covering `executeMandateDebit`, `MAX_RETRY_COUNT`, `Phase A -> commit -> Phase B` order, `lib/direct-api-client.ts`, Oracle constraint mapping, and Postman parity |
| [transactions.integration.test.ts](file:///c:/hacktiv8/alp/sc/core-be/test/integration/transactions.integration.test.ts) | Supertest HTTP tests against `src/app.ts` covering all 7 Customer & Admin Ops routes, RBAC, isolation, batch SLA, retry queue, audit search, and static route order |
| [wondr-subsync.postman_collection.json](file:///c:/hacktiv8/alp/sc/core-be/postman/wondr-subsync.postman_collection.json) | `Transactions` folder (7 requests with Postman test assertions) |
| [wondr-subsync.postman_environment.json](file:///c:/hacktiv8/alp/sc/core-be/postman/wondr-subsync.postman_environment.json) | Placeholder variables (`cifNumber`, `accountNumber`, existing `transactionId`) |
