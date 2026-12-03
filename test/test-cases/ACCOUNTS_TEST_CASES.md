# QA Automation Test Case Specification — Accounts & Balance Inquiry (`ACCOUNTS`)

> **Module:** `MOD-02: Account & Balance Inquiry`  
> **Feature IDs:** `FT-ACC-01`, `FT-ACC-02`  
> **Backlog IDs:** `PB-ACC-01`, `PB-ACC-02`, `PB-ACC-03`  
> **Service:** `wondr-subsync-core-be` (`/api/v1/accounts`)  
> **Target Consumers:** `wondr by BNI` Mobile App (React Native) & Internal Backend Services (`TransactionsService`, `SchedulerService`, `SubscriptionsService`)  
> **Authoritative Sources:** `.requirements/ACCOUNTS.md`, `.requirements/CODING_RULES.md`, `.requirements/DATABASE_SCHEMA.md`, `.requirements/TRANSACTIONS.md`, `.requirements/SUBSCRIPTIONS.md`, `src/accounts/accounts.model.ts`, `src/routes.ts`, `src/app.ts`, `lib/money.ts`, `lib/oracle-transformers.ts`, `lib/errors.ts`, `lib/middleware/authenticate.ts`, `lib/middleware/authorize.ts`, `lib/middleware/error-handler.ts`, `db/migrations/1733100000000-InitialSchema.ts`, `db/seeds/seed.ts`

---

## 1. Document Control & QA Scope

### 1.1 Implementation Readiness Status (Pre-Automation Note)
As of document creation, `src/accounts/accounts.model.ts` (`AccountEntity`, `AccountStatus`), foundation middlewares (`authenticate`, `requireCustomer`, `validate`, `errorHandler`), `lib/money.ts`, and `lib/oracle-transformers.ts` exist in the repository. `src/accounts/accounts.route.ts`, `src/accounts/accounts.controller.ts`, and `src/accounts/accounts.service.ts` are not yet implemented, and `src/routes.ts` currently mounts a placeholder guard:
`apiV1Router.use('/accounts', authenticate, requireCustomer, notImplementedHandler);` (returning `401` when unauthenticated, `403 FORBIDDEN` for non-customer tokens, and `501 NOT_IMPLEMENTED` for authenticated customers).

### 1.2 Endpoints & Service Contracts in Scope

#### HTTP Endpoints (`/api/v1/accounts` — `authenticate` + `requireCustomer`)
| # | Method | Path | Auth / Actor | Feature / Requirement |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `GET` | `/api/v1/accounts/me` | `CUSTOMER` | `FT-ACC-01`, `PB-ACC-01`, `PB-ACC-02` (List customer's BNI accounts, optional `?status=ACTIVE\|DORMANT\|BLOCKED`) |
| 2 | `GET` | `/api/v1/accounts/:accountId` | `CUSTOMER` | `FT-ACC-01` (Get single owned account detail; enforces `account.userId === req.auth.sub`) |

#### Internal `AccountsService` Methods
| # | Method Signature | Consumers | Feature / Requirement |
| :--- | :--- | :--- | :--- |
| 1 | `listCustomerAccounts(userId: number, status?: AccountStatus)` | `AccountsController` | `FT-ACC-01` |
| 2 | `getCustomerAccountById(userId: number, accountId: number)` | `AccountsController` | `FT-ACC-01` |
| 3 | `checkBalanceAdequacy(accountId: number, requiredAmount: Decimal)` | `TransactionsService`, `SchedulerService` | `FT-ACC-02` |
| 4 | `debitAccountAtomic(queryRunner: QueryRunner, accountId: number, totalDebited: Decimal)` | `TransactionsService` | `FT-ACC-02`, `FT-SCH-02` |
| 5 | `creditAccountAtomic(queryRunner: QueryRunner, accountId: number, refundAmount: Decimal)` | `TransactionsService` | `FT-ACC-02`, `FT-SCH-03` (`504` timeout compensation) |
| 6 | `assertActiveCustomerAccount(userId: number, accountId: number)` (or `verifyMandateFundingAccount`) | `SubscriptionsService` | `FT-MND-01`, `ACCOUNTS.md` §5.4 |

### 1.3 Standard Test Environment & Quality Gates
- **Environment Guards (`test/setup.ts`):** `NODE_ENV=test`, `SCHEDULER_ENABLED=false`, `DIRECT_API_MOCK_MODE=true`, `TZ=Asia/Jakarta`.
- **Money Precision Mandate (`CODING_RULES.md` §5 & §10.4):** All monetary values MUST use `decimal.js` (`Money` wrapper in `lib/money.ts`) and `decimalTransformer` (`NUMBER(15, 2)`). API JSON responses MUST serialize `balance` as a fixed 2-decimal string (e.g., `"8500000.00"`), NEVER a JavaScript `number`. Assertions MUST use exact string equality (`toBe("8500000.00")`), never `toBeCloseTo(...)`.
- **Coverage Gate:** `>= 85%` branch and line coverage on `src/accounts/accounts.service.ts` and `100%` of `ACCOUNTS.md` matrix items (`TC-ACC-01`–`TC-ACC-07`).
- **Postman Collection Parity (`CODING_RULES.md` §10.1):** Synchronize `Accounts` folder in `postman/wondr-subsync.postman_collection.json` alongside test suite creation.

### 1.4 Seed & Synthetic Test Fixtures

| Fixture ID | Owner (`USER_ID`) | Account Number | Account Type | Balance (`IDR`) | Status | Source / Purpose |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `FIX-ACC-DIMAS-ACTIVE` | `1` (`Dimas Aditya`) | `0987654321` | `BNI TAPLUS MUDA` | `"8500000.00"` | `ACTIVE` | `db/seeds/seed.ts` |
| `FIX-ACC-RATNA-ACTIVE` | `2` (`Ratna Sari`) | `0123456789` | `BNI TAPLUS BISNIS` | `"18250000.00"` | `ACTIVE` | `db/seeds/seed.ts` |
| `FIX-ACC-DIMAS-DORMANT` | `1` (`Dimas Aditya`) | `0987654322` | `BNI TAPLUS` | `"500000.00"` | `DORMANT` | Synthetic fixture (`FT-ACC-01/02`) |
| `FIX-ACC-DIMAS-BLOCKED` | `1` (`Dimas Aditya`) | `0987654323` | `BNI TAPLUS` | `"250000.00"` | `BLOCKED` | Synthetic fixture (`FT-ACC-01/02`) |
| `FIX-ACC-DIMAS-EXACT` | `1` (`Dimas Aditya`) | `0987654324` | `BNI TAPLUS` | `"56490.00"` | `ACTIVE` | Synthetic boundary fixture (`TC-ACC-04/05/07`) |
| `FIX-ACC-DIMAS-ZERO` | `1` (`Dimas Aditya`) | `0987654325` | `BNI TAPLUS` | `"0.00"` | `ACTIVE` | Synthetic zero-balance boundary |
| `FIX-ACC-DIMAS-MAX` | `1` (`Dimas Aditya`) | `0987654326` | `BNI TAPLUS BISNIS` | `"9999999999999.99"` | `ACTIVE` | `NUMBER(15, 2)` precision limit (`> Number.MAX_SAFE_INTEGER / 100`) |
| `FIX-USER-NO-ACC` | `99` (`No Accounts User`) | — | — | — | — | Customer with zero rows in `ACCOUNTS` |

---

## 2. Requirements Audit — Strict QA Spec Gaps, Ambiguities & Risk Register

| Gap ID | Severity | Area / File | Finding & Ambiguity | QA Recommended Resolution / Contract |
| :--- | :--- | :--- | :--- | :--- |
| `GAP-ACC-01` | **High** | `ACCOUNTS.md` §5.2 vs `lib/errors.ts` | `ACCOUNTS.md` §5.2 writes `AppError('ACCOUNT_NOT_ELIGIBLE', 409)` and `AppError('INSUFFICIENT_BALANCE', 422)` (code first, statusCode second), whereas `lib/errors.ts` defines `new AppError(statusCode, code, message)` (statusCode first) and subclasses `ConflictError`, `UnprocessableEntityError`, `NotFoundError`, `BadRequestError`. | Implementation MUST use `new ConflictError('ACCOUNT_NOT_ELIGIBLE', ...)` (`409`) and `new UnprocessableEntityError('INSUFFICIENT_BALANCE', ...)` (`422`) so HTTP status codes and `error.code` match `lib/errors.ts`. |
| `GAP-ACC-02` | **High** | `debitAccountAtomic` & `creditAccountAtomic` (`ACCOUNTS.md` §5.2–5.3) | `checkBalanceAdequacy` explicitly requires `Money.isPositive(requiredAmount)`, but §5.2 and §5.3 omit positive-amount validation. Passing `0` or `-100.00` to `debitAccountAtomic` would silently **credit** the account (`balance - (-100)`), and passing `-100.00` to `creditAccountAtomic` would **debit** without checking `>= 0`. | Both `debitAccountAtomic` and `creditAccountAtomic` MUST validate `Money.isPositive(amount)` at entry and throw `BadRequestError('INVALID_MONEY_VALUE', ...)` (`400`) when `<= 0` or invalid. |
| `GAP-ACC-03` | **Medium** | `creditAccountAtomic` (`ACCOUNTS.md` §5.3) | Does not specify behavior when `accountId` does not exist or when an account became `DORMANT`/`BLOCKED` between debit and `504` timeout compensation. | Throw `404 ACCOUNT_NOT_FOUND` if account row is missing. For compensation refunds, credit back to the original account even if `DORMANT` (or document explicitly) so customer funds are never lost after a `504` timeout. |
| `GAP-ACC-04` | **Medium** | Express Route Order (`ACCOUNTS.md` §4) | `GET /me` and `GET /:accountId` share the same router prefix. Registering `GET /:accountId` before `GET /me` causes Express to treat `"me"` as `:accountId`, triggering `400 VALIDATION_ERROR`. | Register `router.get('/me', ...)` strictly **before** `router.get('/:accountId', validate({ params: accountIdParamSchema }), ...)`. |
| `GAP-ACC-05` | **Low** | Sort Order & Empty State (`ACCOUNTS.md` §4.1) | `GET /me` does not specify deterministic sort order or empty-array response when a customer has no accounts or no accounts match `?status=`. | Order deterministically by `ACCOUNT_ID ASC` (`createdAt ASC, accountId ASC`) and return `200 OK` with `data: []` (never `404` on list endpoint). |
| `GAP-ACC-06` | **Medium** | `AccountResponseDTO` Shape (`ACCOUNTS.md` §4.1–4.2) | Example omits `userId` and `user` relation, while TypeORM entity has `userId` and optional `user`. Returning raw entity risks leaking `Decimal` internal object (`{ s, e, d }`) instead of `"8500000.00"`. | Explicitly map every response via a DTO mapper producing `{ accountId, accountNumber, accountType, balance: Money.toFixed2(e.balance), currency, status, createdAt: e.createdAt.toISOString() }`. |
| `GAP-ACC-07` | **High** | Oracle `NUMBER(15, 2)` Precision (`CODING_RULES.md` §5.2 & §6.1) | Max `NUMBER(15, 2)` value is `9999999999999.99` (`10^13 - 0.01`). Converting to JS `number` (`> 2^53` in cents = `90071992547409.91`) loses precision. | Keep all intermediate math and DB serialization in `Decimal` / fixed 2-decimal strings via `decimalTransformer` and `Money`. |
| `GAP-ACC-08` | **Medium** | Status Error Consistency (`ACCOUNTS.md` §5.1, §5.2, §5.4) | Non-`ACTIVE` accounts yield `{ adequate: false }` in `checkBalanceAdequacy`, `409 ACCOUNT_NOT_ELIGIBLE` in `debitAccountAtomic`, and `422 ACCOUNT_NOT_ACTIVE` in mandate funding verification (`SUBSCRIPTIONS.md` `TC-MND-05`). | Tests explicitly assert each contract separately per method context. |

---

## 3. Master Traceability Matrix

| Requirement / Matrix ID | Description | Covered Test Case IDs | Automation Layer |
| :--- | :--- | :--- | :--- |
| `TC-ACC-01` (`FT-ACC-01`) | Customer lists own accounts with `"8500000.00"` string & `"IDR"` | `TC-ACC-01`, `TC-ACC-08`, `TC-ACC-09`, `TC-ACC-10`, `TC-ACC-12`, `TC-ACC-13`, `TC-ACC-14` | Integration |
| `TC-ACC-02` (`FT-ACC-01`) | Unauthenticated (`401`) & Admin (`403`) blocked on `/accounts/*` | `TC-ACC-02`, `TC-ACC-19` | Integration |
| `TC-ACC-03` (`FT-ACC-01`) | Cross-customer isolation (`GET /:accountId` of another user -> `404`) | `TC-ACC-03`, `TC-ACC-15`, `TC-ACC-16`, `TC-ACC-17`, `TC-ACC-18`, `TC-ACC-20` | Integration |
| `TC-ACC-04` (`FT-ACC-02`) | `checkBalanceAdequacy` exact equality (`"56490.00"` >= `"56490.00"`) | `TC-ACC-04`, `TC-ACC-21`, `TC-ACC-22`, `TC-ACC-26` | Unit |
| `TC-ACC-05` (`FT-ACC-02`) | `checkBalanceAdequacy` 0.01 short (`"56489.99"` < `"56490.00"`) | `TC-ACC-05`, `TC-ACC-23`, `TC-ACC-24`, `TC-ACC-25` | Unit |
| `TC-ACC-06` (`FT-ACC-02`) | `debitAccountAtomic` rejects `DORMANT` / `BLOCKED` (`ACCOUNT_NOT_ELIGIBLE`) | `TC-ACC-06`, `TC-ACC-27`, `TC-ACC-28`, `TC-ACC-29`, `TC-ACC-30`, `TC-ACC-31`, `TC-ACC-32`, `TC-ACC-33` | Unit |
| `TC-ACC-07` (`FT-ACC-02`) | Concurrent `debitAccountAtomic` serialization (`pessimistic_write`, `BALANCE >= 0`) | `TC-ACC-07`, `TC-ACC-34`..`TC-ACC-38` | Unit |
| `FT-MND-01` (`ACCOUNTS.md` §5.4) | Mandate funding source ownership & `ACTIVE` status verification | `TC-ACC-39`, `TC-ACC-40`, `TC-ACC-41` | Unit |
| Non-Functional & Parity | Oracle DDL constraints, `decimalTransformer`, security headers, Postman parity | `TC-ACC-42`..`TC-ACC-46` | Unit + Integration |

**Total Test Cases:** **46** (`TC-ACC-01` through `TC-ACC-46`).

---

## 4. RBAC & Access Control Matrix

| Endpoint | Unauthenticated | `CUSTOMER` (Owner) | `CUSTOMER` (Non-Owner) | `ADMIN_OPS` | `ADMIN_BIZ` | `SUPER_ADMIN` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GET /api/v1/accounts/me` | `401 UNAUTHORIZED` | `200 OK` (own list) | `200 OK` (own list only) | `403 FORBIDDEN` | `403 FORBIDDEN` | `403 FORBIDDEN` |
| `GET /api/v1/accounts/me?status=ACTIVE` | `401 UNAUTHORIZED` | `200 OK` (filtered) | `200 OK` (filtered) | `403 FORBIDDEN` | `403 FORBIDDEN` | `403 FORBIDDEN` |
| `GET /api/v1/accounts/:accountId` | `401 UNAUTHORIZED` | `200 OK` | `404 ACCOUNT_NOT_FOUND` | `403 FORBIDDEN` | `403 FORBIDDEN` | `403 FORBIDDEN` |

---

## 5. Detailed Test Case Suites

---

### Suite 1: List Customer Accounts (`GET /api/v1/accounts/me`)

#### `TC-ACC-01` — Authenticated customer (`Dimas`) retrieves operational accounts with string balance (`ACCOUNTS.md` Matrix `TC-ACC-01`)
- **Priority:** `P0` | **Type:** Functional / Precision | **Traces To:** `FT-ACC-01`, `TC-ACC-01` | **Layer:** Integration (`accounts.integration.test.ts`)
- **Preconditions:** Customer `Dimas` (`userId: 1`) has `FIX-ACC-DIMAS-ACTIVE` (`0987654321`, balance `"8500000.00"`, `currency: "IDR"`, `status: "ACTIVE"`).
- **Test Steps:**
  1. Send `GET /api/v1/accounts/me` with `Authorization: Bearer <dimasAccessToken>`.
- **Expected Results:**
  - HTTP `200 OK`, header `x-request-id` present.
  - Body: `success === true`, `message === "Customer accounts retrieved"`, `Array.isArray(data) === true`.
  - Contains account `0987654321` with `accountType: "BNI TAPLUS MUDA"`, `typeof balance === "string"`, `balance === "8500000.00"`, `currency: "IDR"`, `status: "ACTIVE"`, ISO-8601 `createdAt`.
  - Does NOT include any accounts owned by `Ratna` (`userId: 2`).

#### `TC-ACC-02` — Unauthenticated, expired JWT, and Admin tokens blocked on `GET /api/v1/accounts/me` (`ACCOUNTS.md` Matrix `TC-ACC-02`)
- **Priority:** `P0` | **Type:** Security / Domain Isolation | **Traces To:** `FT-ACC-01`, `TC-ACC-02` | **Layer:** Integration
- **Preconditions:** Expired customer Access JWT; valid `ADMIN_OPS`, `ADMIN_BIZ`, and `SUPER_ADMIN` JWTs.
- **Test Steps:**
  1. Call `GET /api/v1/accounts/me` with no `Authorization` header.
  2. Call `GET /api/v1/accounts/me` with expired customer Bearer JWT.
  3. Call `GET /api/v1/accounts/me` with `ADMIN_OPS`, `ADMIN_BIZ`, and `SUPER_ADMIN` Bearer JWTs.
- **Expected Results:**
  - Step 1: HTTP `401 Unauthorized`, `error.code === "UNAUTHORIZED"`.
  - Step 2: HTTP `401 Unauthorized`, `error.code === "TOKEN_EXPIRED"`.
  - Step 3: All 3 Admin roles return HTTP `403 Forbidden`, `error.code === "FORBIDDEN"`.

#### `TC-ACC-08` — Filter customer accounts by `?status=ACTIVE` (`PB-ACC-02` Mobile Registration Dropdown)
- **Priority:** `P0` | **Type:** Functional / Filtering | **Traces To:** `FT-ACC-01`, `ACCOUNTS.md` §4.1 & §6 | **Layer:** Integration
- **Preconditions:** `Dimas` (`userId: 1`) owns `ACTIVE`, `DORMANT`, and `BLOCKED` accounts.
- **Test Steps:**
  1. Send `GET /api/v1/accounts/me?status=ACTIVE` with `dimasAccessToken`.
- **Expected Results:**
  - HTTP `200 OK`, `success: true`.
  - All returned items have `status === "ACTIVE"`; `DORMANT` and `BLOCKED` accounts are excluded.

#### `TC-ACC-09` — Filter customer accounts by `?status=DORMANT` and `?status=BLOCKED`
- **Priority:** `P1` | **Type:** Functional / Filtering | **Traces To:** `FT-ACC-01`, `ACCOUNTS.md` §4.1 | **Layer:** Integration
- **Preconditions:** `Dimas` owns `FIX-ACC-DIMAS-DORMANT` and `FIX-ACC-DIMAS-BLOCKED`.
- **Test Steps:**
  1. Send `GET /api/v1/accounts/me?status=DORMANT`.
  2. Send `GET /api/v1/accounts/me?status=BLOCKED`.
- **Expected Results:**
  - Step 1 returns only `DORMANT` account(s) (`0987654322`).
  - Step 2 returns only `BLOCKED` account(s) (`0987654323`).

#### `TC-ACC-10` — Customer with zero accounts or empty filter match receives `200 OK` with empty array `[]`
- **Priority:** `P2` | **Type:** Edge Case | **Traces To:** `FT-ACC-01`, `GAP-ACC-05` | **Layer:** Integration
- **Preconditions:** Customer `userId: 99` has zero accounts; `Ratna` (`userId: 2`) has zero `BLOCKED` accounts.
- **Test Steps:**
  1. Call `GET /api/v1/accounts/me` as `userId: 99`.
  2. Call `GET /api/v1/accounts/me?status=BLOCKED` as `Ratna`.
- **Expected Results:**
  - Both return HTTP `200 OK` with `success: true` and `data: []`.

#### `TC-ACC-11` — Invalid `?status=` query parameter rejected by Zod (`400 VALIDATION_ERROR`)
- **Priority:** `P1` | **Type:** Negative / Validation | **Traces To:** `ACCOUNTS.md` §4.1 | **Layer:** Integration
- **Preconditions:** Valid `dimasAccessToken`.
- **Test Steps:**
  1. Call `GET /api/v1/accounts/me?status=CLOSED`.
  2. Call `GET /api/v1/accounts/me?status=active` (lowercase mismatch).
- **Expected Results:**
  - Both return HTTP `400 Bad Request`, `error.code === "VALIDATION_ERROR"`, `error.details` referencing `status`.

#### `TC-ACC-12` — Multiple accounts returned in deterministic order (`ACCOUNT_ID ASC`) without leaking `user` relation
- **Priority:** `P2` | **Type:** Functional / Determinism | **Traces To:** `GAP-ACC-05`, `GAP-ACC-06` | **Layer:** Integration
- **Preconditions:** `Dimas` owns 5 accounts across `ACTIVE`, `DORMANT`, `BLOCKED`.
- **Test Steps:**
  1. Call `GET /api/v1/accounts/me` twice consecutively.
- **Expected Results:**
  - Both responses return identical `accountId` ordering (ascending).
  - No item exposes nested `user`, `passwordHash`, or TypeORM internal `Decimal` `{ s, e, d }` objects.

#### `TC-ACC-13` — Fixed 2-decimal string serialization across edge balances (`"0.00"`, `"54990.50"`, `"9999999999999.99"`)
- **Priority:** `P0` | **Type:** Money Safety / Serialization | **Traces To:** `CODING_RULES.md` §5.2, `ACCOUNTS.md` §4.1 | **Layer:** Integration
- **Preconditions:** `Dimas` owns `"0.00"`, `"54990.50"`, and `"9999999999999.99"` accounts.
- **Test Steps:**
  1. Call `GET /api/v1/accounts/me`.
- **Expected Results:**
  - Every `balance` field is `typeof item.balance === "string"` and matches `/^\d+\.\d{2}$/`.
  - Exact strings `"0.00"`, `"54990.50"`, and `"9999999999999.99"` are preserved without float rounding (`"9999999999999.99"` never becomes `"10000000000000.00"`).

#### `TC-ACC-14` — `x-request-id` correlation header echoed on `/api/v1/accounts/*` success & error envelopes
- **Priority:** `P2` | **Type:** Observability / Contract | **Traces To:** `src/app.ts` L43–L49 | **Layer:** Integration
- **Preconditions:** Valid `dimasAccessToken`.
- **Test Steps:**
  1. Call `GET /api/v1/accounts/me` with `x-request-id: qa-acc-001`.
  2. Call `GET /api/v1/accounts/me?status=INVALID` with `x-request-id: qa-acc-002`.
- **Expected Results:**
  - Step 1 echoes `x-request-id: qa-acc-001`.
  - Step 2 echoes `x-request-id: qa-acc-002` and `error.requestId === "qa-acc-002"`.

---

### Suite 2: Single Account Detail & Ownership Isolation (`GET /api/v1/accounts/:accountId`)

#### `TC-ACC-15` — Owner retrieves single `ACTIVE` account detail (`200 OK`)
- **Priority:** `P0` | **Type:** Functional | **Traces To:** `FT-ACC-01`, `ACCOUNTS.md` §4.2 | **Layer:** Integration
- **Preconditions:** `Dimas` owns `FIX-ACC-DIMAS-ACTIVE` (`accountId: 1`).
- **Test Steps:**
  1. Call `GET /api/v1/accounts/1` with `dimasAccessToken`.
- **Expected Results:**
  - HTTP `200 OK`, `success: true`, `data` is a single `AccountResponseDTO` object with `accountId: 1`, `accountNumber: "0987654321"`, `balance: "8500000.00"`, `currency: "IDR"`, `status: "ACTIVE"`.

#### `TC-ACC-16` — Owner can view their own `DORMANT` or `BLOCKED` account detail (`200 OK`)
- **Priority:** `P1` | **Type:** Functional | **Traces To:** `FT-ACC-01`, `ACCOUNTS.md` §4.2 | **Layer:** Integration
- **Preconditions:** `Dimas` owns `FIX-ACC-DIMAS-DORMANT` (`accountId: 3`) and `FIX-ACC-DIMAS-BLOCKED` (`accountId: 4`).
- **Test Steps:**
  1. Call `GET /api/v1/accounts/3` and `GET /api/v1/accounts/4` with `dimasAccessToken`.
- **Expected Results:**
  - Both return `200 OK` with accurate `status` (`"DORMANT"` / `"BLOCKED"`) and exact string balances.

#### `TC-ACC-03` — Cross-customer isolation: `Dimas` requesting `Ratna`'s `accountId` returns `404 ACCOUNT_NOT_FOUND` (`ACCOUNTS.md` Matrix `TC-ACC-03`)
- **Priority:** `P0` | **Type:** Security / IDOR Prevention | **Traces To:** `FT-ACC-01`, `TC-ACC-03` | **Layer:** Integration
- **Preconditions:** `Ratna` (`userId: 2`) owns `FIX-ACC-RATNA-ACTIVE` (`accountId: 2`).
- **Test Steps:**
  1. `Dimas` (`userId: 1`) sends `GET /api/v1/accounts/2` with `dimasAccessToken`.
- **Expected Results:**
  - HTTP `404 Not Found`, `success: false`, `error.code === "ACCOUNT_NOT_FOUND"`.
  - Does NOT leak `Ratna`'s `accountNumber`, `balance`, or even confirm that `accountId: 2` belongs to another customer.

#### `TC-ACC-17` — Non-existent `accountId` returns `404 ACCOUNT_NOT_FOUND`
- **Priority:** `P1` | **Type:** Negative | **Traces To:** `ACCOUNTS.md` §4.2 | **Layer:** Integration
- **Preconditions:** No account with `accountId: 999999`.
- **Test Steps:**
  1. Call `GET /api/v1/accounts/999999` with `dimasAccessToken`.
- **Expected Results:**
  - HTTP `404 Not Found`, `error.code === "ACCOUNT_NOT_FOUND"`.

#### `TC-ACC-18` — Invalid `:accountId` path param rejected by Zod (`0`, `-1`, `1.5`, `abc`)
- **Priority:** `P1` | **Type:** Boundary Value / Validation | **Traces To:** `ACCOUNTS.md` §4.2 | **Layer:** Integration
- **Preconditions:** Valid `dimasAccessToken`.
- **Test Steps:**
  1. Call `GET /api/v1/accounts/0`, `/api/v1/accounts/-1`, `/api/v1/accounts/1.5`, `/api/v1/accounts/abc`.
- **Expected Results:**
  - All 4 return HTTP `400 Bad Request`, `error.code === "VALIDATION_ERROR"`, `error.details` pointing to `accountId`.

#### `TC-ACC-19` — Unauthenticated (`401`) and Admin (`403`) blocked on `GET /api/v1/accounts/:accountId`
- **Priority:** `P0` | **Type:** Security / RBAC | **Traces To:** `TC-ACC-02`, `ACCOUNTS.md` §4 | **Layer:** Integration
- **Preconditions:** Valid `ADMIN_OPS` JWT.
- **Test Steps:**
  1. Call `GET /api/v1/accounts/1` without `Authorization`.
  2. Call `GET /api/v1/accounts/1` with `ADMIN_OPS` Bearer JWT.
- **Expected Results:**
  - Step 1 returns `401 UNAUTHORIZED`.
  - Step 2 returns `403 FORBIDDEN`.

#### `TC-ACC-20` — Route precedence check: `GET /api/v1/accounts/me` never collides with `/:accountId`
- **Priority:** `P1` | **Type:** Routing / Regression | **Traces To:** `GAP-ACC-04` | **Layer:** Integration
- **Preconditions:** Valid `dimasAccessToken`.
- **Test Steps:**
  1. Call `GET /api/v1/accounts/me`.
- **Expected Results:**
  - Returns `200 OK` with array `data`, NOT `400 VALIDATION_ERROR` (`"me"` parsed as positive integer `:accountId`).

---

### Suite 3: Pre-Debit Balance Adequacy Check (`checkBalanceAdequacy`)

#### `TC-ACC-04` — Exact boundary equality (`balance = "56490.00"`, `required = "56490.00"`) returns `adequate: true` (`ACCOUNTS.md` Matrix `TC-ACC-04`)
- **Priority:** `P0` | **Type:** Unit / Boundary | **Traces To:** `FT-ACC-02`, `TC-ACC-04` | **Layer:** Unit (`accounts.service.test.ts`)
- **Preconditions:** `FIX-ACC-DIMAS-EXACT` (`balance = Money.from("56490.00")`, `status = "ACTIVE"`).
- **Test Steps:**
  1. Call `accountsService.checkBalanceAdequacy(exactAccount.accountId, Money.from("56490.00"))`.
- **Expected Results:**
  - Returns `{ adequate: true, currentBalance: Decimal("56490.00"), accountStatus: "ACTIVE" }`.
  - `Money.eq(result.currentBalance, "56490.00") === true`.

#### `TC-ACC-05` — 1-cent short boundary (`balance = "56489.99"`, `required = "56490.00"`) returns `adequate: false` (`ACCOUNTS.md` Matrix `TC-ACC-05`)
- **Priority:** `P0` | **Type:** Unit / Decimal Precision | **Traces To:** `FT-ACC-02`, `TC-ACC-05` | **Layer:** Unit
- **Preconditions:** Account with `balance = Money.from("56489.99")`, `status = "ACTIVE"`.
- **Test Steps:**
  1. Call `accountsService.checkBalanceAdequacy(account.accountId, Money.from("56490.00"))`.
- **Expected Results:**
  - Returns `{ adequate: false, currentBalance: Decimal("56489.99"), accountStatus: "ACTIVE" }`.

#### `TC-ACC-21` — Surplus balance returns `adequate: true` without mutating DB balance
- **Priority:** `P1` | **Type:** Unit | **Traces To:** `FT-ACC-02` | **Layer:** Unit
- **Preconditions:** `FIX-ACC-DIMAS-ACTIVE` (`balance = "8500000.00"`).
- **Test Steps:**
  1. Call `checkBalanceAdequacy(accountId, Money.from("56490.00"))`.
- **Expected Results:**
  - Returns `adequate: true`; DB balance remains `"8500000.00"`.

#### `TC-ACC-22` — IEEE-754 float trap check (`0.10 + 0.20 = 0.30` vs `"0.30"`)
- **Priority:** `P0` | **Type:** Unit / Money Safety | **Traces To:** `CODING_RULES.md` §5 | **Layer:** Unit
- **Preconditions:** Account with `balance = Money.from("0.30")`, `status = "ACTIVE"`.
- **Test Steps:**
  1. Call `checkBalanceAdequacy(accountId, Money.add("0.10", "0.20"))`.
- **Expected Results:**
  - Returns `{ adequate: true }` (proving `decimal.js` eliminates `0.1 + 0.2 === 0.30000000000000004` false negative).

#### `TC-ACC-23` — `DORMANT` and `BLOCKED` accounts return `adequate: false` even when balance exceeds required amount
- **Priority:** `P0` | **Type:** Unit / Business Rule | **Traces To:** `FT-ACC-02`, `ACCOUNTS.md` §5.1 | **Layer:** Unit
- **Preconditions:** `FIX-ACC-DIMAS-DORMANT` (`500000.00`, `DORMANT`) and `FIX-ACC-DIMAS-BLOCKED` (`250000.00`, `BLOCKED`).
- **Test Steps:**
  1. Call `checkBalanceAdequacy(dormantId, Money.from("1000.00"))`.
  2. Call `checkBalanceAdequacy(blockedId, Money.from("1000.00"))`.
- **Expected Results:**
  - Returns `{ adequate: false, accountStatus: "DORMANT" }` and `{ adequate: false, accountStatus: "BLOCKED" }`.

#### `TC-ACC-24` — Non-existent `accountId` throws `404 ACCOUNT_NOT_FOUND`
- **Priority:** `P1` | **Type:** Unit / Negative | **Traces To:** `ACCOUNTS.md` §5.1 | **Layer:** Unit
- **Preconditions:** No account with ID `999999`.
- **Test Steps:**
  1. Call `checkBalanceAdequacy(999999, Money.from("1000.00"))`.
- **Expected Results:**
  - Rejects with `AppError` (`statusCode: 404`, `code: "ACCOUNT_NOT_FOUND"`).

#### `TC-ACC-25` — Zero or negative `requiredAmount` throws `400 INVALID_MONEY_VALUE`
- **Priority:** `P1` | **Type:** Unit / Boundary | **Traces To:** `ACCOUNTS.md` §5.1 | **Layer:** Unit
- **Preconditions:** Active account exists.
- **Test Steps:**
  1. Call `checkBalanceAdequacy(accountId, Money.from("0.00"))`.
  2. Call `checkBalanceAdequacy(accountId, Money.from("-100.00"))`.
- **Expected Results:**
  - Both reject with `statusCode: 400`, `code: "INVALID_MONEY_VALUE"`.

#### `TC-ACC-26` — Zero-balance active account returns `adequate: false` for `"0.01"`
- **Priority:** `P2` | **Type:** Unit / Boundary | **Traces To:** `FT-ACC-02` | **Layer:** Unit
- **Preconditions:** `FIX-ACC-DIMAS-ZERO` (`0.00`, `ACTIVE`).
- **Test Steps:**
  1. Call `checkBalanceAdequacy(zeroId, Money.from("0.01"))`.
- **Expected Results:**
  - Returns `{ adequate: false, currentBalance: Decimal("0.00"), accountStatus: "ACTIVE" }`.

---

### Suite 4: Atomic Pessimistic-Locked Debit (`debitAccountAtomic`)

#### `TC-ACC-27` — Normal atomic debit acquires `pessimistic_write` lock and deducts exact Decimal amount
- **Priority:** `P0` | **Type:** Unit / Concurrency & Money | **Traces To:** `FT-ACC-02`, `ACCOUNTS.md` §5.2 | **Layer:** Unit (`accounts.service.test.ts`)
- **Preconditions:** `FIX-ACC-DIMAS-ACTIVE` (`8500000.00`, `ACTIVE`), active `QueryRunner` transaction.
- **Test Steps:**
  1. Spy on `setLock` in `queryRunner.manager.createQueryBuilder`.
  2. Call `debitAccountAtomic(queryRunner, accountId, Money.from("56490.00"))`.
  3. Commit transaction.
- **Expected Results:**
  - `setLock` was called with `'pessimistic_write'`.
  - Returns `{ previousBalance: Decimal("8500000.00"), newBalance: Decimal("8443510.00") }`.
  - Persisted DB balance equals `"8443510.00"`.

#### `TC-ACC-28` — Exact full-balance debit leaves `"0.00"` without violating `chk_accounts_balance`
- **Priority:** `P0` | **Type:** Unit / Boundary | **Traces To:** `FT-ACC-02`, `chk_accounts_balance` | **Layer:** Unit
- **Preconditions:** `FIX-ACC-DIMAS-EXACT` (`56490.00`, `ACTIVE`).
- **Test Steps:**
  1. Call `debitAccountAtomic(queryRunner, exactId, Money.from("56490.00"))`.
- **Expected Results:**
  - Returns `previousBalance = "56490.00"`, `newBalance = "0.00"`.
  - Persisted balance is `"0.00"`.

#### `TC-ACC-29` — Insufficient balance by 1 cent (`"56490.01"` on `"56490.00"`) throws `422 INSUFFICIENT_BALANCE`
- **Priority:** `P0` | **Type:** Unit / Negative | **Traces To:** `FT-ACC-02`, `GAP-ACC-01` | **Layer:** Unit
- **Preconditions:** `FIX-ACC-DIMAS-EXACT` (`56490.00`, `ACTIVE`).
- **Test Steps:**
  1. Call `debitAccountAtomic(queryRunner, exactId, Money.from("56490.01"))`.
- **Expected Results:**
  - Rejects with `statusCode: 422`, `code: "INSUFFICIENT_BALANCE"`.
  - Balance remains `"56490.00"`.

#### `TC-ACC-06` — `debitAccountAtomic` on `DORMANT` or `BLOCKED` account throws `409 ACCOUNT_NOT_ELIGIBLE` (`ACCOUNTS.md` Matrix `TC-ACC-06`)
- **Priority:** `P0` | **Type:** Unit / Business Rule | **Traces To:** `FT-ACC-02`, `TC-ACC-06`, `GAP-ACC-01` | **Layer:** Unit
- **Preconditions:** `FIX-ACC-DIMAS-DORMANT` (`500000.00`, `DORMANT`) and `FIX-ACC-DIMAS-BLOCKED` (`250000.00`, `BLOCKED`).
- **Test Steps:**
  1. Call `debitAccountAtomic(queryRunner, dormantId, Money.from("10000.00"))`.
  2. Call `debitAccountAtomic(queryRunner, blockedId, Money.from("10000.00"))`.
- **Expected Results:**
  - Both reject with `statusCode: 409`, `code: "ACCOUNT_NOT_ELIGIBLE"`.
  - Balances remain `"500000.00"` and `"250000.00"`.

#### `TC-ACC-30` — `debitAccountAtomic` on non-existent account rejects with `404` / `409`
- **Priority:** `P1` | **Type:** Unit / Negative | **Traces To:** `ACCOUNTS.md` §5.2 | **Layer:** Unit
- **Preconditions:** Missing account ID `999999`.
- **Test Steps:**
  1. Call `debitAccountAtomic(queryRunner, 999999, Money.from("1000.00"))`.
- **Expected Results:**
  - Rejects cleanly (`404 ACCOUNT_NOT_FOUND` or `409 ACCOUNT_NOT_ELIGIBLE`).

#### `TC-ACC-31` — `debitAccountAtomic` rejects zero or negative `totalDebited` (`400 INVALID_MONEY_VALUE`)
- **Priority:** `P0` | **Type:** Unit / Security | **Traces To:** `GAP-ACC-02` | **Layer:** Unit
- **Preconditions:** Active account (`8500000.00`).
- **Test Steps:**
  1. Call `debitAccountAtomic(queryRunner, accountId, Money.from("0.00"))`.
  2. Call `debitAccountAtomic(queryRunner, accountId, Money.from("-50000.00"))`.
- **Expected Results:**
  - Both throw `400 INVALID_MONEY_VALUE`; balance does NOT increase and remains `"8500000.00"`.

#### `TC-ACC-07` — Concurrent `debitAccountAtomic` calls exceeding total balance (`ACCOUNTS.md` Matrix `TC-ACC-07`)
- **Priority:** `P0` | **Type:** Unit / Concurrency | **Traces To:** `FT-ACC-02`, `TC-ACC-07` | **Layer:** Unit
- **Preconditions:** `FIX-ACC-DIMAS-EXACT` (`balance: "56490.00"`). Per-row `pessimistic_write` lock serializes concurrent transactions.
- **Test Steps:**
  1. Launch two concurrent transactions (`Promise.allSettled`) each attempting `debitAccountAtomic(qr, exactId, Money.from("40000.00"))` (total `80000.00 > 56490.00`).
- **Expected Results:**
  - Exactly **1** succeeds (`fulfilled`) leaving `newBalance: "16490.00"`.
  - Exactly **1** fails (`rejected`) with `code: "INSUFFICIENT_BALANCE"` (`422`).
  - Final balance is `"16490.00"` (`>= 0`, `chk_accounts_balance` preserved).

#### `TC-ACC-32` — `QueryRunner` rollback restores original account balance
- **Priority:** `P0` | **Type:** Unit / Atomicity | **Traces To:** `CODING_RULES.md` §6.3 | **Layer:** Unit
- **Preconditions:** `FIX-ACC-DIMAS-ACTIVE` (`8500000.00`).
- **Test Steps:**
  1. Start transaction, call `debitAccountAtomic(qr, accountId, Money.from("100000.00"))`, then call `qr.rollbackTransaction()`.
- **Expected Results:**
  - Stored DB balance is restored to `"8500000.00"`.

#### `TC-ACC-33` — Large `NUMBER(15, 2)` debit (`"9999999999999.99" - "0.01"`) preserves exact cent precision
- **Priority:** `P1` | **Type:** Unit / Precision | **Traces To:** `GAP-ACC-07`, `CODING_RULES.md` §5 | **Layer:** Unit
- **Preconditions:** `FIX-ACC-DIMAS-MAX` (`9999999999999.99`, `ACTIVE`).
- **Test Steps:**
  1. Call `debitAccountAtomic(qr, maxId, Money.from("0.01"))`.
- **Expected Results:**
  - `Money.toFixed2(result.newBalance) === "9999999999999.98"`.

---

### Suite 5: Atomic Compensation / Refund (`creditAccountAtomic`)

#### `TC-ACC-34` — `creditAccountAtomic` acquires `pessimistic_write` lock and refunds exact Decimal amount
- **Priority:** `P0` | **Type:** Unit / Compensation | **Traces To:** `FT-ACC-02`, `ACCOUNTS.md` §5.3 | **Layer:** Unit
- **Preconditions:** Account with `"8443510.00"`.
- **Test Steps:**
  1. Call `creditAccountAtomic(qr, accountId, Money.from("56490.00"))`.
- **Expected Results:**
  - `setLock('pessimistic_write')` invoked.
  - Returns `previousBalance = "8443510.00"`, `newBalance = "8500000.00"`.

#### `TC-ACC-35` — `creditAccountAtomic` avoids float drift (`"100.10" + "0.20" = "100.30"`)
- **Priority:** `P1` | **Type:** Unit / Precision | **Traces To:** `CODING_RULES.md` §5 | **Layer:** Unit
- **Preconditions:** Account with `"100.10"`.
- **Test Steps:**
  1. Call `creditAccountAtomic(qr, accountId, Money.from("0.20"))`.
- **Expected Results:**
  - `Money.toFixed2(result.newBalance) === "100.30"`.

#### `TC-ACC-36` — `creditAccountAtomic` rejects zero or negative `refundAmount` (`400 INVALID_MONEY_VALUE`)
- **Priority:** `P0` | **Type:** Unit / Security | **Traces To:** `GAP-ACC-02` | **Layer:** Unit
- **Preconditions:** Active account (`8500000.00`).
- **Test Steps:**
  1. Call `creditAccountAtomic(qr, accountId, Money.from("0.00"))` and `Money.from("-100.00")`.
- **Expected Results:**
  - Both reject with `400 INVALID_MONEY_VALUE`; balance remains `"8500000.00"`.

#### `TC-ACC-37` — `creditAccountAtomic` on non-existent account throws `404 ACCOUNT_NOT_FOUND`
- **Priority:** `P1` | **Type:** Unit / Negative | **Traces To:** `GAP-ACC-03` | **Layer:** Unit
- **Preconditions:** Missing `accountId: 999999`.
- **Test Steps:**
  1. Call `creditAccountAtomic(qr, 999999, Money.from("50000.00"))`.
- **Expected Results:**
  - Rejects with `404 ACCOUNT_NOT_FOUND`.

#### `TC-ACC-38` — Debit + `504` compensation refund round-trip leaves exact original balance
- **Priority:** `P0` | **Type:** Unit / Integration Flow | **Traces To:** `ACCOUNTS.md` §5.3, `TRANSACTIONS.md` | **Layer:** Unit
- **Preconditions:** `FIX-ACC-DIMAS-ACTIVE` (`8500000.00`).
- **Test Steps:**
  1. Commit debit of `"56490.00"`.
  2. Commit refund of `"56490.00"`.
- **Expected Results:**
  - Final balance equals `"8500000.00"` to the exact cent.

---

### Suite 6: Mandate Funding Source Eligibility (`ACCOUNTS.md` §5.4)

#### `TC-ACC-39` — Owned `ACTIVE` account passes mandate funding eligibility check
- **Priority:** `P0` | **Type:** Unit | **Traces To:** `FT-MND-01`, `ACCOUNTS.md` §5.4 | **Layer:** Unit
- **Preconditions:** `FIX-ACC-DIMAS-ACTIVE` owned by `userId: 1`.
- **Test Steps:**
  1. Call `assertActiveCustomerAccount(1, dimasActiveId)`.
- **Expected Results:**
  - Resolves with `AccountEntity` (`status === 'ACTIVE'`).

#### `TC-ACC-40` — Owned `DORMANT` or `BLOCKED` account rejected with `422 ACCOUNT_NOT_ACTIVE`
- **Priority:** `P0` | **Type:** Unit / Business Rule | **Traces To:** `SUBSCRIPTIONS.md` `TC-MND-05`, `ACCOUNTS.md` §5.4 | **Layer:** Unit
- **Preconditions:** `FIX-ACC-DIMAS-DORMANT` and `FIX-ACC-DIMAS-BLOCKED` owned by `userId: 1`.
- **Test Steps:**
  1. Call `assertActiveCustomerAccount(1, dormantId)`.
  2. Call `assertActiveCustomerAccount(1, blockedId)`.
- **Expected Results:**
  - Both reject with `statusCode: 422`, `code: "ACCOUNT_NOT_ACTIVE"`.

#### `TC-ACC-41` — Non-owned or non-existent account rejected with `404 ACCOUNT_NOT_FOUND`
- **Priority:** `P0` | **Type:** Unit / Isolation | **Traces To:** `SUBSCRIPTIONS.md` `TC-MND-05`, `ACCOUNTS.md` §5.4 | **Layer:** Unit
- **Preconditions:** `FIX-ACC-RATNA-ACTIVE` owned by `userId: 2`.
- **Test Steps:**
  1. Call `assertActiveCustomerAccount(1, ratnaActiveId)` and `assertActiveCustomerAccount(1, 999999)`.
- **Expected Results:**
  - Both reject with `statusCode: 404`, `code: "ACCOUNT_NOT_FOUND"`.

---

### Suite 7: Oracle Constraints, Precision, Security Headers & Postman Parity

#### `TC-ACC-42` — Oracle constraints (`chk_accounts_balance`, `chk_accounts_status`, `ACCOUNT_NUMBER` unique) & `errorHandler` mapping
- **Priority:** `P1` | **Type:** Data Integrity | **Traces To:** `db/migrations/1733100000000-InitialSchema.ts`, `error-handler.ts` | **Layer:** Unit
- **Preconditions:** Mock Oracle store & `errorHandler`.
- **Test Steps:**
  1. Attempt inserting/saving negative balance `Money.from("-0.01")` -> `ORA-02290`.
  2. Attempt invalid status `'CLOSED'` -> `ORA-02290`.
  3. Attempt duplicate `accountNumber: "0987654321"` -> `ORA-00001`.
  4. Pass `ORA-02290`, `ORA-00001`, and `ORA-00054` to `errorHandler`.
- **Expected Results:**
  - `ORA-02290` maps to `400 CONSTRAINT_VIOLATION`, `ORA-00001` maps to `409 CONFLICT`, `ORA-00054` maps to `409 RESOURCE_BUSY` with zero SQL leaked.

#### `TC-ACC-43` — `decimalTransformer` round-trips `AccountEntity.balance` across high precision & fractional values
- **Priority:** `P1` | **Type:** Unit / ORM | **Traces To:** `lib/oracle-transformers.ts`, `src/accounts/accounts.model.ts` | **Layer:** Unit
- **Preconditions:** `decimalTransformer` imported.
- **Test Steps:**
  1. Round-trip `"0.00"`, `"56490.00"`, `"8500000.00"`, `"9999999999999.99"`.
- **Expected Results:**
  - `to(...)` returns fixed 2-decimal string; `from(...)` returns `Decimal` instance matching `Money.eq(...)`.

#### `TC-ACC-44` — Security headers (Helmet) & CORS allowlist verified on `/api/v1/accounts/me`
- **Priority:** `P2` | **Type:** Security | **Traces To:** `src/app.ts`, `CODING_RULES.md` §7.6 | **Layer:** Integration
- **Preconditions:** Valid `dimasAccessToken`.
- **Test Steps:**
  1. Request `GET /api/v1/accounts/me` with `Origin: http://localhost:5173`.
  2. Request `GET /api/v1/accounts/me` with disallowed `Origin: https://evil.example.com`.
- **Expected Results:**
  - Step 1 includes `x-content-type-options: nosniff`, removes `x-powered-by`, and sets `access-control-allow-origin: http://localhost:5173`.
  - Step 2 omits `access-control-allow-origin` and returns error (`>= 400`).

#### `TC-ACC-45` — Sequential micro-debit stress (100 debits of `"0.10"` from `"10.00"`) leaves exact `"0.00"`
- **Priority:** `P1` | **Type:** Unit / Money Drift | **Traces To:** `CODING_RULES.md` §5 | **Layer:** Unit
- **Preconditions:** Account with `balance = Money.from("10.00")`.
- **Test Steps:**
  1. Execute 100 sequential `debitAccountAtomic` calls of `Money.from("0.10")`.
  2. Attempt 101st debit of `Money.from("0.01")`.
- **Expected Results:**
  - After 100 debits, `Money.toFixed2(account.balance) === "0.00"` (zero IEEE-754 drift).
  - 101st debit rejects with `422 INSUFFICIENT_BALANCE`.

#### `TC-ACC-46` — Postman Collection v2.1 parity check for `Accounts` folder
- **Priority:** `P1` | **Type:** Contract / Post-Test Gate | **Traces To:** `CODING_RULES.md` §10.1, `postman/wondr-subsync.postman_collection.json` | **Layer:** Unit
- **Preconditions:** Postman collection updated.
- **Test Steps:**
  1. Parse `postman/wondr-subsync.postman_collection.json` and inspect `Accounts` folder.
- **Expected Results:**
  - Valid JSON; `Accounts` folder contains requests for `GET {{baseUrl}}/api/v1/accounts/me`, `GET {{baseUrl}}/api/v1/accounts/me?status=ACTIVE`, and `GET {{baseUrl}}/api/v1/accounts/{{accountId}}`, all using `Bearer {{customerAccessToken}}` and test scripts asserting `200` and `json.success === true`.

---

## 6. Automation Implementation Blueprint

- **`test/helpers/accounts-test-helpers.ts`:** `InMemoryAccountsStore` with per-`accountId` async row lock (`pessimistic_write`), transaction rollback snapshots, Oracle constraint checks (`chk_accounts_balance`, `chk_accounts_status`, unique `ACCOUNT_NUMBER`), and seed fixtures.
- **`test/unit/accounts.service.test.ts`:** Covers `TC-ACC-04`..`TC-ACC-07`, `TC-ACC-21`..`TC-ACC-43`, `TC-ACC-45`, `TC-ACC-46`.
- **`test/integration/accounts.integration.test.ts`:** Covers `TC-ACC-01`..`TC-ACC-03`, `TC-ACC-08`..`TC-ACC-20`, `TC-ACC-44` via `supertest(app)`.
- **`postman/wondr-subsync.postman_collection.json`:** Synced `Accounts` folder (`TC-ACC-46`).
