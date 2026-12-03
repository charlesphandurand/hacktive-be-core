# QA Automation Test Case Specification — Biller Catalog & Partner Direct API Config (`BILLERS`)

> **Module:** `MOD-03: Biller Catalog & Partner Config`  
> **Feature IDs:** `FT-BIL-01`, `FT-BIL-02`, `FT-BIL-03`  
> **Backlog IDs:** `PB-BIL-01`, `PB-BIL-02`, `PB-BIL-03`, `PB-BIL-04`  
> **Service:** `wondr-subsync-core-be` (`/api/v1/billers` & `/api/v1/admin/billers`)  
> **Target Consumers:** `wondr by BNI` Mobile App (React Native) & `wondr SubSync Operations Portal` (React.js Web)  
> **Authoritative Sources:** `.requirements/BILLERS.md`, `.requirements/CODING_RULES.md`, `.requirements/DATABASE_SCHEMA.md`, `.requirements/SUBSCRIPTIONS.md`, `.requirements/TRANSACTIONS.md`, `.requirements/SCHEDULER.md`, `src/billers/billers.model.ts`, `src/routes.ts`, `src/app.ts`, `lib/money.ts`, `lib/oracle-transformers.ts`, `lib/errors.ts`, `lib/middleware/authenticate.ts`, `lib/middleware/authorize.ts`, `lib/middleware/error-handler.ts`, `db/migrations/1733100000000-InitialSchema.ts`, `db/seeds/seed.ts`

---

## 1. Document Control & QA Scope

### 1.1 Implementation Readiness Status (Pre-Automation Note)
As of document creation, `src/billers/billers.model.ts` (`BillerEntity`, `BillerCategory`, `BillingNature`, `BillerStatus`), foundation middlewares (`authenticate`, `requireCustomer`, `requireAdminRole`, `validate`, `errorHandler`), `lib/money.ts`, and `lib/oracle-transformers.ts` exist in the repository. `src/billers/billers.route.ts`, `src/billers/billers.controller.ts`, `src/billers/billers.service.ts`, and `lib/direct-api-client.ts` are not yet implemented. In `src/routes.ts`, `/api/v1/billers` is not mounted yet (returns `404 ROUTE_NOT_FOUND`), while `/api/v1/admin/billers` mounts `adminBillersGuard` enforcing RBAC and returning `501 NOT_IMPLEMENTED` for authorized admin roles.

### 1.2 Endpoints & Service Contracts in Scope

#### Customer-Facing Endpoints (`/api/v1/billers` — `authenticate` + `requireCustomer`)
| # | Method | Path | Auth / Actor | Feature / Requirement |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `GET` | `/api/v1/billers` | `CUSTOMER` | `FT-BIL-01`, `PB-BIL-03` (List catalog filtered by `category`, `search`, `status`, pagination; never exposes `INACTIVE` or `endpointUrl`) |
| 2 | `GET` | `/api/v1/billers/:billerId` | `CUSTOMER` | `FT-BIL-01` (Get single biller detail including `regexValidator` & fee breakdown; omits `endpointUrl`) |
| 3 | `POST` | `/api/v1/billers/:billerId/inquiry` | `CUSTOMER` | `FT-BIL-01` (Validate `customerRefNumber` via `regexValidator`, return `fixedAmount` for `FIXED` or invoke `directApiClient.inquiryBill` for `DYNAMIC`, compute `totalPayable = amount + bniFee`) |

#### Admin Endpoints (`/api/v1/admin/billers` — `authenticate` + Admin RBAC)
| # | Method | Path | Allowed Roles | Feature / Requirement |
| :--- | :--- | :--- | :--- | :--- |
| 4 | `GET` | `/api/v1/admin/billers` | `ADMIN_OPS`, `ADMIN_BIZ`, `SUPER_ADMIN` | `FT-BIL-02` (List all billers including `MAINTENANCE` & `INACTIVE` plus `endpointUrl`) |
| 5 | `POST` | `/api/v1/admin/billers` | `ADMIN_BIZ`, `SUPER_ADMIN` | `FT-BIL-02`, `PB-BIL-02` (Create partner biller with regex safety check & `FIXED`/`DYNAMIC` rules) |
| 6 | `PUT` | `/api/v1/admin/billers/:billerId` | `ADMIN_BIZ`, `SUPER_ADMIN` | `FT-BIL-02` (Update biller config, fees, regex, endpoint URL) |
| 7 | `PATCH` | `/api/v1/admin/billers/:billerId/status` | `ADMIN_OPS`, `ADMIN_BIZ`, `SUPER_ADMIN` | `FT-BIL-03`, `PB-BIL-04` (Emergency maintenance circuit breaker & lifecycle toggle) |
| 8 | `DELETE` | `/api/v1/admin/billers/:billerId` | `ADMIN_BIZ`, `SUPER_ADMIN` | `FT-BIL-02` (Soft-deactivate `STATUS = 'INACTIVE'`, preserving FK integrity) |

#### Internal `BillersService` Contracts
- `validateBillerForMandate(billerId, customerRefNumber)` / `getBillerById(billerId)` consumed by `SubscriptionsService`, `TransactionsService`, and `SchedulerService`.

### 1.3 Standard Test Environment & Quality Gates
- **Environment Guards (`test/setup.ts`):** `NODE_ENV=test`, `SCHEDULER_ENABLED=false`, `DIRECT_API_MOCK_MODE=true`, `TZ=Asia/Jakarta`.
- **Money Precision Mandate (`CODING_RULES.md` §5 & §10.4):** `fixedAmount` (`NUMBER(15,2)`), `bniFee` (`NUMBER(8,2)`), `merchantFee` (`NUMBER(8,2)`), `totalEstimated`, `amount`, and `totalPayable` MUST be computed via `Money` (`decimal.js`) and serialized in JSON as fixed 2-decimal strings (e.g., `"54990.00"`).
- **Coverage Gate:** `>= 85%` branch and line coverage on `src/billers/billers.service.ts` and `100%` of `BILLERS.md` matrix items (`TC-BIL-01`–`TC-BIL-07`).
- **Postman Collection Parity (`CODING_RULES.md` §10.1):** Synchronize `Billers` folder (8 requests) in `postman/wondr-subsync.postman_collection.json`.

### 1.4 Seed & Synthetic Test Fixtures

| Fixture ID | `billerId` | `billerCode` | `displayName` | `category` | `billingNature` | `fixedAmount` | `bniFee` | `merchantFee` | `regexValidator` | `status` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `FIX-BIL-SPOTIFY` | `1` | `SPOTIFY_PREM` | `Spotify Premium` | `STREAMING` | `FIXED` | `"54990.00"` | `"1500.00"` | `"0.00"` | `^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$` | `ACTIVE` |
| `FIX-BIL-NETFLIX` | `2` | `NETFLIX_STD` | `Netflix Standard` | `STREAMING` | `FIXED` | `"186000.00"` | `"2000.00"` | `"0.00"` | `^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$` | `ACTIVE` |
| `FIX-BIL-PLN` | `3` | `PLN_POST` | `PLN Pascabayar` | `UTILITIES` | `DYNAMIC` | `"0.00"` | `"2500.00"` | `"1000.00"` | `^[0-9]{11,12}$` | `ACTIVE` |
| `FIX-BIL-INDIHOME` | `4` | `TELKOM_INDI` | `Indihome Fiber` | `TELCO` | `DYNAMIC` | `"0.00"` | `"2500.00"` | `"1500.00"` | `^[0-9]{12}$` | `ACTIVE` |
| `FIX-BIL-SAAS` | `5` | `NOTION_PRO` | `Notion Plus` | `SAAS` | `FIXED` | `"150000.00"` | `"1500.00"` | `"500.00"` | `null` | `ACTIVE` |
| `FIX-BIL-MAINT` | `6` | `VIDIO_PREM` | `Vidio Premier` | `STREAMING` | `FIXED` | `"39000.00"` | `"1000.00"` | `"0.00"` | `^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$` | `MAINTENANCE` |
| `FIX-BIL-INACTIVE` | `7` | `LEGACY_TV` | `Legacy Cable TV` | `STREAMING` | `FIXED` | `"99000.00"` | `"1500.00"` | `"0.00"` | `^[0-9]{8}$` | `INACTIVE` |

---

## 2. Requirements Audit — Strict QA Spec Gaps, Ambiguities & Risk Register

| Gap ID | Severity | Area / File | Finding & Ambiguity | QA Recommended Resolution / Contract |
| :--- | :--- | :--- | :--- | :--- |
| `GAP-BIL-01` | **Medium** | `GET /api/v1/billers` (`BILLERS.md` §4.1 table vs Zod) | Table mentions `optional includeMaintenance=true` whereas Zod block defines `status: z.enum(['ACTIVE', 'MAINTENANCE']).optional()`. | Support `status` (`ACTIVE` default, or `MAINTENANCE`), and optionally `includeMaintenance` boolean/string query param returning `['ACTIVE', 'MAINTENANCE']` while strictly NEVER returning `'INACTIVE'` to customers. |
| `GAP-BIL-02` | **Medium** | `GET /api/v1/billers/:billerId` (`BILLERS.md` §4.1) | Does not explicitly state behavior when `:billerId` is `INACTIVE` vs `MAINTENANCE`. | Return `404 BILLER_NOT_FOUND` for `INACTIVE` (hidden from customer catalog), while allowing `200 OK` with `status: "MAINTENANCE"` so mobile can show a maintenance banner. |
| `GAP-BIL-03` | **High** | `totalEstimated` & `merchantFee` (`BILLERS.md` §4.1) | `totalEstimated` on `SPOTIFY_PREM` (`54990.00 + 1500.00 = 56490.00`) and `totalPayable` on `PLN_POST` (`1850000.00 + 2500.00 = 1852500.00`, excluding `merchantFee = 1000.00`) are implied; `DYNAMIC` catalog `totalEstimated` is unspecified (`"0.00"` + `bniFee` vs `bniFee` / `"0.00"`). | On customer inquiry, `totalPayable = Money.add(amount, biller.bniFee)` MUST exclude `merchantFee`. On `FIXED` catalog DTO, `totalEstimated = Money.add(fixedAmount, bniFee)`. |
| `GAP-BIL-04` | **High** | `moneyInputSchema` (`BILLERS.md` §4.2 & `CODING_RULES.md` §5.2) | `z.number().nonnegative().finite()` in §4.2 would accept `10.123` (>2 decimals) and `bniFee`/`merchantFee` > `999999.99` (`NUMBER(8,2)` max), violating `CODING_RULES.md` §5.2.4 and causing Oracle overflow. | Validate `<= 2` decimal places for both string and finite numeric inputs, and enforce `NUMBER(8, 2)` max (`999999.99`) on `bniFee` / `merchantFee` and `NUMBER(15, 2)` max (`9999999999999.99`) on `fixedAmount`. |
| `GAP-BIL-05` | **High** | ReDoS Protection (`BILLERS.md` §5.1) | Mentions rejecting "catastrophically nested quantifiers" without specifying the exact detection rule. | Reject patterns with nested quantifiers (e.g., `(a+)+`, `([a-z]+)*`, `(.*)*`) with `400 INVALID_REGEX_PATTERN` alongside `new RegExp()` syntax failures. |
| `GAP-BIL-06` | **High** | Direct API Error Mapping (`POST /:billerId/inquiry`) | §4.1 flow does not specify exact HTTP status/codes when `directApiClient.inquiryBill()` returns `504` timeout or `400` partner rejection. | Map partner timeout/`504` to `504` / `503 DIRECT_API_TIMEOUT` (or `SERVICE_UNAVAILABLE`) and partner `4xx` customer-not-found/invalid-bill to `400` / `422` without crashing with unhandled `500`. |
| `GAP-BIL-07` | **High** | `endpointUrl` Redaction (`BILLERS.md` §4.1 vs §4.2) | §4.1 notes omitting `endpointUrl` on customer responses while §4.2 requires `endpointUrl` on `GET /api/v1/admin/billers`. | Assert `endpointUrl === undefined` on all customer catalog/detail/inquiry responses, and `typeof endpointUrl === 'string'` on all admin responses. |
| `GAP-BIL-08` | **Medium** | `PUT /api/v1/admin/billers/:billerId` (`BILLERS.md` §4.2) | No separate Zod schema printed for `PUT`. | Support updating config fields (`displayName`, `category`, `billingNature`, `fixedAmount`, `bniFee`, `merchantFee`, `regexValidator`, `endpointUrl`, `logoUrl`, optional `billerCode`), re-applying regex safety, `FIXED`/`DYNAMIC` rules, and self-safe `billerCode` uniqueness (`409` only if taken by a different `billerId`). |
| `GAP-BIL-09` | **Medium** | URL Scheme Safety (`BILLERS.md` §4.2) | `z.string().url()` in Zod accepts non-HTTP protocols like `javascript:alert(1)` or `ftp://`. | Restrict `endpointUrl` and `logoUrl` to `http://` or `https://` (`400 VALIDATION_ERROR`). |

---

## 3. Master Traceability Matrix

| Requirement / Matrix ID | Description | Covered Test Case IDs | Automation Layer |
| :--- | :--- | :--- | :--- |
| `TC-BIL-01` (`FT-BIL-01`) | Customer lists active streaming billers with `"54990.00"` & `"56490.00"` | `TC-BIL-01`, `TC-BIL-08`..`TC-BIL-18` | Integration |
| `TC-BIL-02` (`FT-BIL-01`) | Dynamic inquiry `PLN_POST` (`512345678901`) calls Direct API & adds `bniFee` | `TC-BIL-02`, `TC-BIL-19`..`TC-BIL-26` | Unit + Integration |
| `TC-BIL-03` (`FT-BIL-01`) | Inquiry with invalid PLN meter `'abc'` -> `400 INVALID_CUSTOMER_REF` | `TC-BIL-03`, `TC-BIL-20`, `TC-BIL-21` | Unit + Integration |
| `TC-BIL-04` (`FT-BIL-02`) | `ADMIN_BIZ` creates biller (`201 Created`) & immediately visible on catalog | `TC-BIL-04`, `TC-BIL-32`..`TC-BIL-38` | Unit + Integration |
| `TC-BIL-05` (`FT-BIL-02`) | Duplicate `billerCode` (`409 BILLER_CODE_EXISTS`) & bad regex (`400 INVALID_REGEX_PATTERN`) | `TC-BIL-05`, `TC-BIL-38`, `TC-BIL-41`, `TC-BIL-42` | Unit + Integration |
| `TC-BIL-06` (`FT-BIL-02`) | `ADMIN_OPS` blocked from `POST /api/v1/admin/billers` (`403 FORBIDDEN`) | `TC-BIL-06`, `TC-BIL-27`, `TC-BIL-35`, `TC-BIL-43`, `TC-BIL-50` | Integration |
| `TC-BIL-07` (`FT-BIL-03`) | `ADMIN_OPS` sets `MAINTENANCE` (`200`); inquiry & mandate blocked (`503 BILLER_IN_MAINTENANCE`) | `TC-BIL-07`, `TC-BIL-46`..`TC-BIL-52` | Unit + Integration |
| `PUT` / `DELETE` & Contracts | Admin update, soft-delete, `directApiClient`, Oracle constraints, Postman parity | `TC-BIL-39`..`TC-BIL-45`, `TC-BIL-49`, `TC-BIL-53`..`TC-BIL-60` | Unit + Integration |

**Total Test Cases:** **60** (`TC-BIL-01` through `TC-BIL-60`).

---

## 4. RBAC & Access Control Matrix

| Endpoint | Unauthenticated | `CUSTOMER` | `ADMIN_OPS` | `ADMIN_BIZ` | `SUPER_ADMIN` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `GET /api/v1/billers` | `401` | `200` | `403 FORBIDDEN` | `403 FORBIDDEN` | `403 FORBIDDEN` |
| `GET /api/v1/billers/:billerId` | `401` | `200` / `404` | `403 FORBIDDEN` | `403 FORBIDDEN` | `403 FORBIDDEN` |
| `POST /api/v1/billers/:billerId/inquiry` | `401` | `200` / `400` / `503` | `403 FORBIDDEN` | `403 FORBIDDEN` | `403 FORBIDDEN` |
| `GET /api/v1/admin/billers` | `401` | `403 FORBIDDEN` | `200` | `200` | `200` |
| `POST /api/v1/admin/billers` | `401` | `403 FORBIDDEN` | `403 FORBIDDEN` | `201` | `201` |
| `PUT /api/v1/admin/billers/:billerId` | `401` | `403 FORBIDDEN` | `403 FORBIDDEN` | `200` | `200` |
| `PATCH /api/v1/admin/billers/:billerId/status` | `401` | `403 FORBIDDEN` | `200` | `200` | `200` |
| `DELETE /api/v1/admin/billers/:billerId` | `401` | `403 FORBIDDEN` | `403 FORBIDDEN` | `200` | `200` |

---

## 5. Detailed Test Case Suites

---

### Suite 1: Customer Biller Catalog (`GET /api/v1/billers`, `GET /api/v1/billers/:billerId`)

#### `TC-BIL-01` — Customer filters catalog by `?category=STREAMING` (`BILLERS.md` Matrix `TC-BIL-01`)
- **Priority:** `P0` | **Type:** Functional / Precision | **Traces To:** `FT-BIL-01`, `TC-BIL-01` | **Layer:** Integration (`billers.integration.test.ts`)
- **Preconditions:** Seeded `SPOTIFY_PREM`, `NETFLIX_STD` (`ACTIVE`), `VIDIO_PREM` (`MAINTENANCE`), `LEGACY_TV` (`INACTIVE`), `PLN_POST` (`UTILITIES`).
- **Test Steps:**
  1. Send `GET /api/v1/billers?category=STREAMING` with `Authorization: Bearer <customerToken>`.
- **Expected Results:**
  - HTTP `200 OK`, `success: true`, `message: "Biller catalog retrieved"`.
  - `data` contains only `ACTIVE` `STREAMING` billers (`SPOTIFY_PREM`, `NETFLIX_STD`), excluding `VIDIO_PREM`, `LEGACY_TV`, and `PLN_POST`.
  - `SPOTIFY_PREM` item has `fixedAmount: "54990.00"`, `bniFee: "1500.00"`, `merchantFee: "0.00"`, `totalEstimated: "56490.00"`, `endpointUrl: undefined`.
  - `meta` has `{ page: 1, limit: 20, total: 2, totalPages: 1 }`.

#### `TC-BIL-08` — Default customer catalog excludes `MAINTENANCE` and `INACTIVE` billers
- **Priority:** `P0` | **Type:** Functional | **Traces To:** `FT-BIL-01`, `FT-BIL-03` | **Layer:** Integration
- **Preconditions:** Active, `MAINTENANCE`, and `INACTIVE` billers exist.
- **Test Steps:**
  1. Send `GET /api/v1/billers` with no query params.
- **Expected Results:**
  - HTTP `200 OK`; every item in `data` has `status === "ACTIVE"`. `VIDIO_PREM` and `LEGACY_TV` are absent.

#### `TC-BIL-09` — Customer catalog `?status=MAINTENANCE` / `?includeMaintenance=true` exposes `MAINTENANCE` but never `INACTIVE`
- **Priority:** `P1` | **Type:** Functional / Security | **Traces To:** `BILLERS.md` §4.1, `GAP-BIL-01` | **Layer:** Integration
- **Preconditions:** `VIDIO_PREM` (`MAINTENANCE`) and `LEGACY_TV` (`INACTIVE`) exist.
- **Test Steps:**
  1. Call `GET /api/v1/billers?status=MAINTENANCE`.
  2. Attempt `GET /api/v1/billers?status=INACTIVE`.
- **Expected Results:**
  - Step 1 returns `200 OK` containing `VIDIO_PREM` (`status: "MAINTENANCE"`) and NOT `LEGACY_TV`.
  - Step 2 returns `400 VALIDATION_ERROR` (Zod rejects `INACTIVE` on customer route).

#### `TC-BIL-10` — Customer catalog `?search=` performs case-insensitive search on `displayName` / `billerCode`
- **Priority:** `P1` | **Type:** Functional / Search | **Traces To:** `FT-BIL-01`, `BILLERS.md` §4.1 | **Layer:** Integration
- **Preconditions:** `Spotify Premium` (`SPOTIFY_PREM`), `PLN Pascabayar` (`PLN_POST`).
- **Test Steps:**
  1. Call `GET /api/v1/billers?search=spot`.
  2. Call `GET /api/v1/billers?search=PLN_POST`.
- **Expected Results:**
  - Step 1 matches `SPOTIFY_PREM`; Step 2 matches `PLN_POST`.

#### `TC-BIL-11` — Customer catalog pagination (`page`, `limit`, `total`, `totalPages`) & deterministic sort
- **Priority:** `P1` | **Type:** Functional / Pagination | **Traces To:** `CODING_RULES.md` §8.3, `BILLERS.md` §4.1 | **Layer:** Integration
- **Preconditions:** 5 `ACTIVE` billers seeded (`billerId` 1..5).
- **Test Steps:**
  1. Call `GET /api/v1/billers?page=1&limit=2`.
  2. Call `GET /api/v1/billers?page=2&limit=2`.
  3. Call `GET /api/v1/billers?page=3&limit=2`.
- **Expected Results:**
  - Page 1: 2 items, `meta: { page: 1, limit: 2, total: 5, totalPages: 3 }`.
  - Page 2: 2 disjoint items, `meta.page === 2`.
  - Page 3: 1 item, `meta.page === 3`.

#### `TC-BIL-12` — Customer catalog Zod query validation boundaries (`category`, `search > 60`, `page < 1`, `limit > 100`)
- **Priority:** `P1` | **Type:** Boundary Value | **Traces To:** `BILLERS.md` §4.1 | **Layer:** Integration
- **Preconditions:** Valid customer JWT.
- **Test Steps:**
  1. Call with `?category=CRYPTO`, `?search=${'a'.repeat(61)}`, `?page=0`, `?limit=101`, `?limit=0`.
- **Expected Results:**
  - All 5 return HTTP `400 Bad Request`, `error.code === "VALIDATION_ERROR"`.

#### `TC-BIL-13` — Unauthenticated (`401`) and Admin (`403`) blocked from customer catalog routes
- **Priority:** `P0` | **Type:** Security / RBAC | **Traces To:** `BILLERS.md` §4.1 | **Layer:** Integration
- **Preconditions:** `ADMIN_OPS`, `ADMIN_BIZ`, `SUPER_ADMIN` JWTs.
- **Test Steps:**
  1. Call `GET /api/v1/billers`, `GET /api/v1/billers/1`, `POST /api/v1/billers/1/inquiry` unauthenticated.
  2. Call `GET /api/v1/billers` with Admin JWTs.
- **Expected Results:**
  - Step 1 returns `401 UNAUTHORIZED`; Step 2 returns `403 FORBIDDEN`.

#### `TC-BIL-14` — Customer `GET /api/v1/billers/:billerId` returns single `ACTIVE` biller with `regexValidator` and fee breakdown
- **Priority:** `P0` | **Type:** Functional | **Traces To:** `FT-BIL-01`, `BILLERS.md` §4.1 | **Layer:** Integration
- **Preconditions:** `FIX-BIL-PLN` (`billerId: 3`, `ACTIVE`).
- **Test Steps:**
  1. Call `GET /api/v1/billers/3` with customer JWT.
- **Expected Results:**
  - HTTP `200 OK`, `data` contains `billerId: 3`, `billerCode: "PLN_POST"`, `regexValidator: "^[0-9]{11,12}$"`, `bniFee: "2500.00"`, `merchantFee: "1000.00"`, `fixedAmount: "0.00"`, `endpointUrl: undefined`.

#### `TC-BIL-15` — Customer `GET /api/v1/billers/:billerId` allows `MAINTENANCE` detail (with `status: "MAINTENANCE"`) and hides `INACTIVE` (`404`)
- **Priority:** `P1` | **Type:** Functional / Lifecycle | **Traces To:** `GAP-BIL-02`, `FT-BIL-03` | **Layer:** Integration
- **Preconditions:** `FIX-BIL-MAINT` (`billerId: 6`, `MAINTENANCE`) and `FIX-BIL-INACTIVE` (`billerId: 7`, `INACTIVE`).
- **Test Steps:**
  1. Call `GET /api/v1/billers/6`.
  2. Call `GET /api/v1/billers/7`.
- **Expected Results:**
  - Step 1 returns `200 OK` with `data.status === "MAINTENANCE"`.
  - Step 2 returns `404 BILLER_NOT_FOUND`.

#### `TC-BIL-16` — Customer `GET /api/v1/billers/:billerId` returns `404` for unknown ID and `400` for invalid ID syntax
- **Priority:** `P1` | **Type:** Negative / Validation | **Traces To:** `BILLERS.md` §4.1 | **Layer:** Integration
- **Preconditions:** Valid customer JWT.
- **Test Steps:**
  1. Call `GET /api/v1/billers/999999`.
  2. Call `GET /api/v1/billers/0`, `/api/v1/billers/-1`, `/api/v1/billers/abc`.
- **Expected Results:**
  - Step 1 returns `404 BILLER_NOT_FOUND`.
  - Step 2 returns `400 VALIDATION_ERROR`.

#### `TC-BIL-17` — Customer catalog & detail strictly omit `endpointUrl` across all DTOs
- **Priority:** `P0` | **Type:** Security | **Traces To:** `BILLERS.md` §4.1, `GAP-BIL-07` | **Layer:** Integration
- **Preconditions:** Active billers have `endpointUrl: "https://api.partner.mock/v1/..."`.
- **Test Steps:**
  1. Call `GET /api/v1/billers` and `GET /api/v1/billers/1`.
- **Expected Results:**
  - `endpointUrl` property is `undefined` on every item and absent from serialized JSON.

#### `TC-BIL-18` — Customer catalog returns `200 OK` with empty `data: []` when filter matches nothing
- **Priority:** `P2` | **Type:** Edge Case | **Traces To:** `FT-BIL-01` | **Layer:** Integration
- **Preconditions:** Valid customer JWT.
- **Test Steps:**
  1. Call `GET /api/v1/billers?search=NoSuchPartnerXYZ`.
- **Expected Results:**
  - HTTP `200 OK`, `data: []`, `meta: { page: 1, limit: 20, total: 0, totalPages: 0 }`.

---

### Suite 2: Customer Bill Inquiry (`POST /api/v1/billers/:billerId/inquiry`)

#### `TC-BIL-02` — Dynamic bill inquiry (`PLN_POST`) invokes Direct API and returns exact `amount`, `bniFee`, `totalPayable` (`BILLERS.md` Matrix `TC-BIL-02`)
- **Priority:** `P0` | **Type:** Functional / Direct API | **Traces To:** `FT-BIL-01`, `TC-BIL-02` | **Layer:** Unit + Integration
- **Preconditions:** `FIX-BIL-PLN` (`billerId: 3`, `DYNAMIC`, `bniFee: "2500.00"`, `merchantFee: "1000.00"`). Mock `directApiClient.inquiryBill` returns `{ amount: "1850000.00", customerName: "RATNA SARI" }`.
- **Test Steps:**
  1. Send `POST /api/v1/billers/3/inquiry` with `{ "customerRefNumber": "512345678901" }`.
- **Expected Results:**
  - HTTP `200 OK`, `success: true`, `message: "Bill inquiry succeeded"`.
  - `directApiClient.inquiryBill` called once with `(pln.endpointUrl, { billerCode: "PLN_POST", customerRefNumber: "512345678901" })`.
  - `data` equals `{ billerId: 3, billerCode: "PLN_POST", customerRefNumber: "512345678901", billingNature: "DYNAMIC", amount: "1850000.00", bniFee: "2500.00", totalPayable: "1852500.00", currency: "IDR", customerName: "RATNA SARI" }`.

#### `TC-BIL-03` — Inquiry with invalid PLN meter `'abc'` fails regex check (`400 INVALID_CUSTOMER_REF`) (`BILLERS.md` Matrix `TC-BIL-03`)
- **Priority:** `P0` | **Type:** Negative / Validation | **Traces To:** `FT-BIL-01`, `TC-BIL-03` | **Layer:** Unit + Integration
- **Preconditions:** `FIX-BIL-PLN` (`^[0-9]{11,12}$`).
- **Test Steps:**
  1. Send `POST /api/v1/billers/3/inquiry` with `{ "customerRefNumber": "abc" }`.
- **Expected Results:**
  - HTTP `400 Bad Request`, `error.code === "INVALID_CUSTOMER_REF"`.
  - `directApiClient.inquiryBill` is NOT called.

#### `TC-BIL-19` — `FIXED` biller inquiry (`SPOTIFY_PREM`) returns `fixedAmount` + `bniFee` without calling Direct API
- **Priority:** `P0` | **Type:** Functional | **Traces To:** `BILLERS.md` §4.1 | **Layer:** Unit + Integration
- **Preconditions:** `FIX-BIL-SPOTIFY` (`billerId: 1`, `FIXED`, `fixedAmount: "54990.00"`, `bniFee: "1500.00"`).
- **Test Steps:**
  1. Send `POST /api/v1/billers/1/inquiry` with `{ "customerRefNumber": "dimas.aditya@gmail.com" }`.
- **Expected Results:**
  - HTTP `200 OK`, `data: { billerId: 1, billerCode: "SPOTIFY_PREM", billingNature: "FIXED", amount: "54990.00", bniFee: "1500.00", totalPayable: "56490.00", currency: "IDR" }`.
  - `directApiClient.inquiryBill` is NOT called.

#### `TC-BIL-20` — Regex boundaries for `PLN_POST` (`10`, `11`, `12`, `13` digits) and `TELKOM_INDI` (`11`, `12`, `13` digits)
- **Priority:** `P1` | **Type:** Boundary Value | **Traces To:** `FT-BIL-01`, `DATABASE_SCHEMA.md` §6 | **Layer:** Unit + Integration
- **Preconditions:** `PLN_POST` (`^[0-9]{11,12}$`), `TELKOM_INDI` (`^[0-9]{12}$`).
- **Test Steps:**
  1. `PLN_POST` with `"5123456789"` (10 digits), `"51234567890"` (11 digits), `"512345678901"` (12 digits), `"5123456789012"` (13 digits).
  2. `TELKOM_INDI` with `"12345678901"` (11), `"123456789012"` (12), `"1234567890123"` (13).
- **Expected Results:**
  - `11` & `12` digits succeed on `PLN_POST` (`200`); `10` & `13` fail (`400 INVALID_CUSTOMER_REF`).
  - `12` digits succeed on `TELKOM_INDI` (`200`); `11` & `13` fail (`400 INVALID_CUSTOMER_REF`).

#### `TC-BIL-21` — Biller with `regexValidator: null` accepts any valid non-empty `customerRefNumber` (1–100 chars)
- **Priority:** `P1` | **Type:** Edge Case | **Traces To:** `BILLERS.md` §4.1 | **Layer:** Unit + Integration
- **Preconditions:** `FIX-BIL-SAAS` (`billerId: 5`, `regexValidator: null`).
- **Test Steps:**
  1. Send `POST /api/v1/billers/5/inquiry` with `{ "customerRefNumber": "workspace-dimas-01" }`.
- **Expected Results:**
  - HTTP `200 OK`, `amount: "150000.00"`, `bniFee: "1500.00"`, `totalPayable: "151500.00"`.

#### `TC-BIL-22` — Inquiry on `MAINTENANCE` biller returns `503 BILLER_IN_MAINTENANCE` without calling Direct API
- **Priority:** `P0` | **Type:** Circuit Breaker | **Traces To:** `FT-BIL-03`, `TC-BIL-07` | **Layer:** Unit + Integration
- **Preconditions:** `FIX-BIL-MAINT` (`billerId: 6`, `MAINTENANCE`).
- **Test Steps:**
  1. Send `POST /api/v1/billers/6/inquiry` with `{ "customerRefNumber": "dimas.aditya@gmail.com" }`.
- **Expected Results:**
  - HTTP `503 Service Unavailable`, `error.code === "BILLER_IN_MAINTENANCE"`.
  - `directApiClient.inquiryBill` is NOT called.

#### `TC-BIL-23` — Inquiry on `INACTIVE` biller returns `400 BILLER_INACTIVE` (or `404`) without calling Direct API
- **Priority:** `P1` | **Type:** Negative / Lifecycle | **Traces To:** `BILLERS.md` §4.1 | **Layer:** Unit + Integration
- **Preconditions:** `FIX-BIL-INACTIVE` (`billerId: 7`, `INACTIVE`).
- **Test Steps:**
  1. Send `POST /api/v1/billers/7/inquiry` with `{ "customerRefNumber": "12345678" }`.
- **Expected Results:**
  - HTTP `400` (`BILLER_INACTIVE`) or `404`; `directApiClient.inquiryBill` is NOT called.

#### `TC-BIL-24` — Inquiry on non-existent `billerId` returns `404 BILLER_NOT_FOUND`
- **Priority:** `P1` | **Type:** Negative | **Traces To:** `BILLERS.md` §4.1 | **Layer:** Integration
- **Preconditions:** No biller `999999`.
- **Test Steps:**
  1. Send `POST /api/v1/billers/999999/inquiry` with `{ "customerRefNumber": "512345678901" }`.
- **Expected Results:**
  - HTTP `404 Not Found`, `error.code === "BILLER_NOT_FOUND"`.

#### `TC-BIL-25` — Direct API `504` timeout & `4xx` business error handled gracefully without `500` crash
- **Priority:** `P0` | **Type:** Fault Injection | **Traces To:** `GAP-BIL-06`, `CODING_RULES.md` §10.5 | **Layer:** Unit + Integration
- **Preconditions:** `FIX-BIL-PLN` (`billerId: 3`).
- **Test Steps:**
  1. Mock `directApiClient.inquiryBill` to reject/return `504` Gateway Timeout.
  2. Mock `directApiClient.inquiryBill` to reject/return `400` Invalid Meter Number.
- **Expected Results:**
  - Step 1 returns `503` / `504` structured error envelope (`DIRECT_API_TIMEOUT` / `SERVICE_UNAVAILABLE`).
  - Step 2 returns `400` / `422` structured error envelope (`INVALID_CUSTOMER_REF` / `BILLER_INQUIRY_FAILED`).
  - Never leaks raw Axios error stack or `endpointUrl`.

#### `TC-BIL-26` — Inquiry Zod body validation (`""`, missing, `101` chars)
- **Priority:** `P2` | **Type:** Boundary Value | **Traces To:** `BILLERS.md` §4.1 | **Layer:** Integration
- **Preconditions:** Valid customer JWT.
- **Test Steps:**
  1. Send `POST /api/v1/billers/3/inquiry` with `{}`, `{ "customerRefNumber": "" }`, and `{ "customerRefNumber": "x".repeat(101) }`.
- **Expected Results:**
  - All 3 return `400 Bad Request`, `error.code === "VALIDATION_ERROR"`.

---

### Suite 3: Admin Biller Listing (`GET /api/v1/admin/billers`)

#### `TC-BIL-27` — All Admin roles (`ADMIN_OPS`, `ADMIN_BIZ`, `SUPER_ADMIN`) can list all billers including `MAINTENANCE`, `INACTIVE`, and `endpointUrl`
- **Priority:** `P0` | **Type:** Functional / RBAC | **Traces To:** `FT-BIL-02`, `BILLERS.md` §4.2 | **Layer:** Integration
- **Preconditions:** `ACTIVE`, `MAINTENANCE`, and `INACTIVE` billers seeded.
- **Test Steps:**
  1. Call `GET /api/v1/admin/billers` as `ADMIN_OPS`, `ADMIN_BIZ`, and `SUPER_ADMIN`.
- **Expected Results:**
  - All 3 return `200 OK` with `ACTIVE`, `MAINTENANCE`, and `INACTIVE` billers (`total: 7`), each exposing `endpointUrl`.

#### `TC-BIL-28` — Customer & unauthenticated callers blocked on `GET /api/v1/admin/billers` (`403` / `401`)
- **Priority:** `P0` | **Type:** Security / Domain Isolation | **Traces To:** `BILLERS.md` §4.2 | **Layer:** Integration
- **Preconditions:** Customer JWT.
- **Test Steps:**
  1. Call `GET /api/v1/admin/billers` without token and with customer token.
- **Expected Results:**
  - Unauthenticated returns `401 UNAUTHORIZED`; Customer returns `403 FORBIDDEN`.

#### `TC-BIL-29` — Admin listing filters by `status=MAINTENANCE`, `status=INACTIVE`, `category`, `search`, and pagination
- **Priority:** `P1` | **Type:** Functional / Filtering | **Traces To:** `FT-BIL-02` | **Layer:** Integration
- **Preconditions:** Seeded billers.
- **Test Steps:**
  1. Call `GET /api/v1/admin/billers?status=INACTIVE`.
  2. Call `GET /api/v1/admin/billers?status=MAINTENANCE&category=STREAMING`.
- **Expected Results:**
  - Step 1 returns only `LEGACY_TV`; Step 2 returns only `VIDIO_PREM`.

#### `TC-BIL-30` — Admin listing supports `page` / `limit` pagination envelope
- **Priority:** `P2` | **Type:** Functional / Pagination | **Traces To:** `CODING_RULES.md` §8.3 | **Layer:** Integration
- **Preconditions:** 7 billers seeded.
- **Test Steps:**
  1. Call `GET /api/v1/admin/billers?page=2&limit=3`.
- **Expected Results:**
  - Returns 3 items, `meta: { page: 2, limit: 3, total: 7, totalPages: 3 }`.

#### `TC-BIL-31` — Admin listing rejects invalid filter values (`400 VALIDATION_ERROR`)
- **Priority:** `P2` | **Type:** Negative | **Traces To:** `BILLERS.md` §4.2 | **Layer:** Integration
- **Preconditions:** Valid `ADMIN_BIZ` JWT.
- **Test Steps:**
  1. Call `GET /api/v1/admin/billers?status=DELETED` and `?limit=101`.
- **Expected Results:**
  - Both return `400 VALIDATION_ERROR`.

---

### Suite 4: Admin Biller Creation (`POST /api/v1/admin/billers`)

#### `TC-BIL-04` — `ADMIN_BIZ` creates `FIXED` biller (`201 Created`) and biller is immediately visible on mobile catalog (`BILLERS.md` Matrix `TC-BIL-04`)
- **Priority:** `P0` | **Type:** Functional / E2E | **Traces To:** `FT-BIL-02`, `TC-BIL-04` | **Layer:** Integration
- **Preconditions:** Valid `ADMIN_BIZ` JWT and Customer JWT.
- **Test Steps:**
  1. `ADMIN_BIZ` sends `POST /api/v1/admin/billers` with:
     ```json
     {
       "billerCode": "CHATGPT_PLUS",
       "displayName": "ChatGPT Plus",
       "category": "SAAS",
       "billingNature": "FIXED",
       "fixedAmount": "320000.00",
       "bniFee": "2000.00",
       "merchantFee": "500.00",
       "regexValidator": "^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$",
       "endpointUrl": "https://api.partner.mock/v1/openai/charge"
     }
     ```
  2. Customer calls `GET /api/v1/billers?category=SAAS`.
- **Expected Results:**
  - Step 1 returns `201 Created`, `data` contains `billerCode: "CHATGPT_PLUS"`, `fixedAmount: "320000.00"`, `bniFee: "2000.00"`, `merchantFee: "500.00"`, `status: "ACTIVE"`.
  - Step 2 returns `200 OK` containing `"CHATGPT_PLUS"` (`totalEstimated: "322000.00"`, `endpointUrl: undefined`).

#### `TC-BIL-32` — `SUPER_ADMIN` creates `DYNAMIC` biller and normalizes `fixedAmount` to `"0.00"`
- **Priority:** `P0` | **Type:** Functional / Business Rule | **Traces To:** `FT-BIL-02`, `BILLERS.md` §5.2 | **Layer:** Unit + Integration
- **Preconditions:** Valid `SUPER_ADMIN` JWT.
- **Test Steps:**
  1. `SUPER_ADMIN` sends `POST /api/v1/admin/billers` with `billingNature: "DYNAMIC"` and `fixedAmount: "99999.00"`.
- **Expected Results:**
  - HTTP `201 Created`; saved `fixedAmount` is normalized to `"0.00"`.

#### `TC-BIL-33` — `FIXED` biller with `fixedAmount = "0.00"` rejected (`400 FIXED_AMOUNT_REQUIRED`)
- **Priority:** `P0` | **Type:** Negative / Business Rule | **Traces To:** `BILLERS.md` §5.2 | **Layer:** Unit + Integration
- **Preconditions:** Valid `ADMIN_BIZ` JWT.
- **Test Steps:**
  1. Send `POST /api/v1/admin/billers` with `billingNature: "FIXED"`, `fixedAmount: "0.00"`.
- **Expected Results:**
  - HTTP `400 Bad Request`, `error.code === "FIXED_AMOUNT_REQUIRED"`.

#### `TC-BIL-05` — Reject duplicate `billerCode` (`409 BILLER_CODE_EXISTS`) and invalid `regexValidator` (`"^{12}$"`) (`400 INVALID_REGEX_PATTERN`) (`BILLERS.md` Matrix `TC-BIL-05`)
- **Priority:** `P0` | **Type:** Negative / Validation | **Traces To:** `FT-BIL-02`, `TC-BIL-05` | **Layer:** Unit + Integration
- **Preconditions:** `SPOTIFY_PREM` already exists.
- **Test Steps:**
  1. Submit `POST /api/v1/admin/billers` with `billerCode: "SPOTIFY_PREM"`.
  2. Submit `POST /api/v1/admin/billers` with `billerCode: "NEW_PLN"`, `regexValidator: "^{12}$"`.
  3. Submit `POST /api/v1/admin/billers` with `billerCode: "NEW_BAD_RE"`, `regexValidator: "[unclosed("`.
- **Expected Results:**
  - Step 1 returns `409 Conflict`, `error.code === "BILLER_CODE_EXISTS"`.
  - Steps 2 & 3 return `400 Bad Request`, `error.code === "INVALID_REGEX_PATTERN"`.

#### `TC-BIL-06` — `ADMIN_OPS` and `CUSTOMER` blocked from `POST /api/v1/admin/billers` (`403 FORBIDDEN`) (`BILLERS.md` Matrix `TC-BIL-06`)
- **Priority:** `P0` | **Type:** Security / RBAC | **Traces To:** `FT-BIL-02`, `TC-BIL-06` | **Layer:** Integration
- **Preconditions:** Valid `ADMIN_OPS` and `CUSTOMER` JWTs.
- **Test Steps:**
  1. `ADMIN_OPS` calls `POST /api/v1/admin/billers` with valid payload.
  2. `CUSTOMER` calls `POST /api/v1/admin/billers` with valid payload.
- **Expected Results:**
  - Both return `403 Forbidden`, `error.code === "FORBIDDEN"`. No biller created.

#### `TC-BIL-34` — Reject negative fees, >2 decimal places, and invalid `moneyInputSchema` strings (`400`)
- **Priority:** `P0` | **Type:** Money Safety / Validation | **Traces To:** `CODING_RULES.md` §5.2, `GAP-BIL-04` | **Layer:** Integration
- **Preconditions:** Valid `ADMIN_BIZ` JWT.
- **Test Steps:**
  1. Submit `bniFee: "-100.00"`, `merchantFee: "-1.00"`, `fixedAmount: "100.123"`, `bniFee: "15.999"`, `bniFee: 15.999`, `fixedAmount: "abc"`.
- **Expected Results:**
  - All return HTTP `400 Bad Request` (`VALIDATION_ERROR` / `INVALID_MONEY_VALUE`).

#### `TC-BIL-35` — `billerCode` Zod pattern & length boundaries (`min 3`, `max 30`, `^[A-Z0-9_]+$`)
- **Priority:** `P1` | **Type:** Boundary Value | **Traces To:** `BILLERS.md` §4.2 | **Layer:** Integration
- **Preconditions:** Valid `ADMIN_BIZ` JWT.
- **Test Steps:**
  1. Submit `billerCode: "AB"` (2 chars), `"A".repeat(31)` (31 chars), `"spotify-prem"` (lowercase/hyphen).
  2. Submit `billerCode: "A_1"` (3 chars) and `"B".repeat(30)` (30 chars).
- **Expected Results:**
  - First 3 return `400 VALIDATION_ERROR`; valid 3-char & 30-char codes return `201 Created`.

#### `TC-BIL-36` — `displayName`, `category`, `billingNature`, `regexValidator`, `endpointUrl`, `logoUrl` Zod boundaries
- **Priority:** `P1` | **Type:** Boundary Value | **Traces To:** `BILLERS.md` §4.2, `GAP-BIL-09` | **Layer:** Integration
- **Preconditions:** Valid `ADMIN_BIZ` JWT.
- **Test Steps:**
  1. Submit `displayName: "A"`, `category: "FOOD"`, `billingNature: "HYBRID"`, `regexValidator: "a".repeat(151)`, `endpointUrl: "not-a-url"`, `endpointUrl: "javascript:alert(1)"`, `logoUrl: "ftp://example.com/logo.png"`.
- **Expected Results:**
  - All return `400 VALIDATION_ERROR`.

#### `TC-BIL-37` — Numeric `moneyInputSchema` (`fixedAmount: 54990`, `bniFee: 1500.5`) accepted and formatted as 2-decimal strings
- **Priority:** `P2` | **Type:** Functional / Contract | **Traces To:** `BILLERS.md` §4.2 | **Layer:** Integration
- **Preconditions:** Valid `ADMIN_BIZ` JWT.
- **Test Steps:**
  1. Create biller passing numeric `fixedAmount: 54990`, `bniFee: 1500.5`, `merchantFee: 0`.
- **Expected Results:**
  - HTTP `201 Created`; response formats `fixedAmount: "54990.00"`, `bniFee: "1500.50"`, `merchantFee: "0.00"`.

#### `TC-BIL-38` — Reject ReDoS-prone nested quantifier `regexValidator` (`"(a+)+$"`) with `400 INVALID_REGEX_PATTERN`
- **Priority:** `P1` | **Type:** Security / ReDoS | **Traces To:** `BILLERS.md` §5.1, `GAP-BIL-05` | **Layer:** Unit + Integration
- **Preconditions:** Valid `ADMIN_BIZ` JWT.
- **Test Steps:**
  1. Submit `POST /api/v1/admin/billers` with `regexValidator: "(a+)+$"`.
- **Expected Results:**
  - HTTP `400 Bad Request`, `error.code === "INVALID_REGEX_PATTERN"`.

---

### Suite 5: Admin Biller Update (`PUT /api/v1/admin/billers/:billerId`)

#### `TC-BIL-39` — `ADMIN_BIZ` & `SUPER_ADMIN` update biller fees, `displayName`, and `endpointUrl` (`200 OK`)
- **Priority:** `P0` | **Type:** Functional | **Traces To:** `FT-BIL-02`, `BILLERS.md` §4.2 | **Layer:** Integration
- **Preconditions:** `FIX-BIL-SPOTIFY` (`billerId: 1`).
- **Test Steps:**
  1. Send `PUT /api/v1/admin/billers/1` updating `fixedAmount: "59990.00"`, `bniFee: "2000.00"`, `endpointUrl: "https://api.partner.mock/v2/spotify/charge"`.
- **Expected Results:**
  - HTTP `200 OK`, updated DTO reflects `"59990.00"`, `"2000.00"`, and new `endpointUrl`.

#### `TC-BIL-40` — Transitioning `DYNAMIC -> FIXED` requires `fixedAmount > 0`; `FIXED -> DYNAMIC` normalizes `fixedAmount` to `"0.00"`
- **Priority:** `P0` | **Type:** Business Rule | **Traces To:** `BILLERS.md` §5.2, `GAP-BIL-08` | **Layer:** Unit + Integration
- **Preconditions:** `PLN_POST` (`billerId: 3`, `DYNAMIC`), `SPOTIFY_PREM` (`billerId: 1`, `FIXED`).
- **Test Steps:**
  1. `PUT /api/v1/admin/billers/3` changing `billingNature: "FIXED"` with `fixedAmount: "0.00"`.
  2. `PUT /api/v1/admin/billers/1` changing `billingNature: "DYNAMIC"`.
- **Expected Results:**
  - Step 1 rejects with `400 FIXED_AMOUNT_REQUIRED`.
  - Step 2 returns `200 OK` with `fixedAmount: "0.00"`.

#### `TC-BIL-41` — Updating `regexValidator` with invalid pattern (`"^{12}$"`) rejected with `400 INVALID_REGEX_PATTERN`
- **Priority:** `P0` | **Type:** Negative / Validation | **Traces To:** `BILLERS.md` §5.1 | **Layer:** Unit + Integration
- **Preconditions:** `FIX-BIL-PLN` (`billerId: 3`).
- **Test Steps:**
  1. `PUT /api/v1/admin/billers/3` with `regexValidator: "^{12}$"`.
- **Expected Results:**
  - HTTP `400 Bad Request`, `error.code === "INVALID_REGEX_PATTERN"`; original regex preserved.

#### `TC-BIL-42` — Self-update keeping same `billerCode` succeeds; colliding with another biller's `billerCode` returns `409 BILLER_CODE_EXISTS`
- **Priority:** `P1` | **Type:** Edge Case / Uniqueness | **Traces To:** `GAP-BIL-08` | **Layer:** Unit + Integration
- **Preconditions:** `SPOTIFY_PREM` (`billerId: 1`), `NETFLIX_STD` (`billerId: 2`).
- **Test Steps:**
  1. `PUT /api/v1/admin/billers/1` keeping `billerCode: "SPOTIFY_PREM"`.
  2. `PUT /api/v1/admin/billers/1` changing `billerCode: "NETFLIX_STD"`.
- **Expected Results:**
  - Step 1 returns `200 OK`.
  - Step 2 returns `409 Conflict`, `error.code === "BILLER_CODE_EXISTS"`.

#### `TC-BIL-43` — `ADMIN_OPS` and `CUSTOMER` blocked from `PUT /api/v1/admin/billers/:billerId` (`403 FORBIDDEN`)
- **Priority:** `P0` | **Type:** Security / RBAC | **Traces To:** `BILLERS.md` §4.2 | **Layer:** Integration
- **Preconditions:** `ADMIN_OPS` & `CUSTOMER` JWTs.
- **Test Steps:**
  1. Both call `PUT /api/v1/admin/billers/1`.
- **Expected Results:**
  - Both return `403 FORBIDDEN`.

#### `TC-BIL-44` — Updating non-existent `billerId` returns `404 BILLER_NOT_FOUND`
- **Priority:** `P1` | **Type:** Negative | **Traces To:** `BILLERS.md` §4.2 | **Layer:** Integration
- **Preconditions:** Valid `ADMIN_BIZ` JWT.
- **Test Steps:**
  1. `PUT /api/v1/admin/billers/999999` with valid body.
- **Expected Results:**
  - HTTP `404 BILLER_NOT_FOUND`.

#### `TC-BIL-45` — Invalid `:billerId` path param on Admin routes returns `400 VALIDATION_ERROR`
- **Priority:** `P2` | **Type:** Validation | **Traces To:** `BILLERS.md` §4.2 | **Layer:** Integration
- **Preconditions:** Valid `ADMIN_BIZ` JWT.
- **Test Steps:**
  1. Call `PUT /api/v1/admin/billers/abc`, `PATCH /api/v1/admin/billers/0/status`, `DELETE /api/v1/admin/billers/-5`.
- **Expected Results:**
  - All 3 return `400 VALIDATION_ERROR`.

---

### Suite 6: Maintenance Circuit Breaker, Soft Delete & Internal Contracts

#### `TC-BIL-07` — `ADMIN_OPS` sets `PLN_POST` to `MAINTENANCE`; subsequent customer inquiry returns `503 BILLER_IN_MAINTENANCE` (`BILLERS.md` Matrix `TC-BIL-07`)
- **Priority:** `P0` | **Type:** Functional / Circuit Breaker | **Traces To:** `FT-BIL-03`, `TC-BIL-07` | **Layer:** Integration
- **Preconditions:** `FIX-BIL-PLN` (`billerId: 3`, `ACTIVE`), `ADMIN_OPS` JWT, Customer JWT.
- **Test Steps:**
  1. `ADMIN_OPS` sends `PATCH /api/v1/admin/billers/3/status` with `{ "status": "MAINTENANCE" }`.
  2. Customer calls `GET /api/v1/billers` (default active filter).
  3. Customer calls `POST /api/v1/billers/3/inquiry` with `{ "customerRefNumber": "512345678901" }`.
- **Expected Results:**
  - Step 1 returns `200 OK` with `data.status === "MAINTENANCE"`.
  - Step 2 excludes `PLN_POST` from active list.
  - Step 3 returns `503 Service Unavailable`, `error.code === "BILLER_IN_MAINTENANCE"`.

#### `TC-BIL-46` — `ADMIN_BIZ` and `SUPER_ADMIN` can recover a biller (`MAINTENANCE -> ACTIVE`) restoring catalog & inquiry
- **Priority:** `P0` | **Type:** Functional / Recovery | **Traces To:** `FT-BIL-03` | **Layer:** Integration
- **Preconditions:** `FIX-BIL-MAINT` (`billerId: 6`, `MAINTENANCE`).
- **Test Steps:**
  1. `ADMIN_BIZ` sends `PATCH /api/v1/admin/billers/6/status` with `{ "status": "ACTIVE" }`.
  2. Customer calls `POST /api/v1/billers/6/inquiry` with `{ "customerRefNumber": "dimas.aditya@gmail.com" }`.
- **Expected Results:**
  - Step 1 returns `200 OK` (`status: "ACTIVE"`); Step 2 succeeds with `200 OK`.

#### `TC-BIL-47` — Invalid status enum on `PATCH /status` rejected with `400 VALIDATION_ERROR`
- **Priority:** `P1` | **Type:** Negative / Validation | **Traces To:** `BILLERS.md` §4.2 | **Layer:** Integration
- **Preconditions:** `ADMIN_OPS` JWT.
- **Test Steps:**
  1. Send `PATCH /api/v1/admin/billers/3/status` with `{ "status": "PAUSED" }` and `{}`.
- **Expected Results:**
  - Both return `400 VALIDATION_ERROR`.

#### `TC-BIL-48` — `PATCH /status` on non-existent biller returns `404 BILLER_NOT_FOUND` and blocks `CUSTOMER` (`403`)
- **Priority:** `P1` | **Type:** Negative / RBAC | **Traces To:** `BILLERS.md` §4.2 | **Layer:** Integration
- **Preconditions:** `ADMIN_OPS` & `CUSTOMER` JWTs.
- **Test Steps:**
  1. `ADMIN_OPS` calls `PATCH /api/v1/admin/billers/999999/status` with `{ "status": "MAINTENANCE" }`.
  2. `CUSTOMER` calls `PATCH /api/v1/admin/billers/3/status` with `{ "status": "MAINTENANCE" }`.
- **Expected Results:**
  - Step 1 returns `404 BILLER_NOT_FOUND`; Step 2 returns `403 FORBIDDEN`.

#### `TC-BIL-49` — Soft-delete (`DELETE /api/v1/admin/billers/:billerId`) sets `STATUS = 'INACTIVE'` preserving DB record
- **Priority:** `P0` | **Type:** Functional / FK Integrity | **Traces To:** `BILLERS.md` §4.2 & §5.6 | **Layer:** Unit + Integration
- **Preconditions:** `FIX-BIL-SPOTIFY` (`billerId: 1`, `ACTIVE`), `ADMIN_BIZ` JWT.
- **Test Steps:**
  1. `ADMIN_BIZ` calls `DELETE /api/v1/admin/billers/1`.
  2. Customer calls `GET /api/v1/billers` and `GET /api/v1/billers/1`.
  3. Admin calls `GET /api/v1/admin/billers?status=INACTIVE`.
- **Expected Results:**
  - Step 1 returns `200 OK` with `status: "INACTIVE"`; DB row still exists (not hard-deleted).
  - Step 2 excludes `billerId: 1` from catalog and returns `404` on `/billers/1`.
  - Step 3 lists `SPOTIFY_PREM` as `INACTIVE`.

#### `TC-BIL-50` — `ADMIN_OPS` & `CUSTOMER` blocked from `DELETE /api/v1/admin/billers/:billerId` (`403 FORBIDDEN`)
- **Priority:** `P0` | **Type:** Security / RBAC | **Traces To:** `BILLERS.md` §4.2 | **Layer:** Integration
- **Preconditions:** `ADMIN_OPS` & `CUSTOMER` JWTs.
- **Test Steps:**
  1. Both call `DELETE /api/v1/admin/billers/1`.
- **Expected Results:**
  - Both return `403 FORBIDDEN`; biller remains `ACTIVE`.

#### `TC-BIL-51` — `DELETE` on non-existent biller returns `404 BILLER_NOT_FOUND`; idempotent re-delete of `INACTIVE` biller succeeds cleanly
- **Priority:** `P2` | **Type:** Edge Case | **Traces To:** `BILLERS.md` §4.2 | **Layer:** Integration
- **Preconditions:** `FIX-BIL-INACTIVE` (`billerId: 7`, `INACTIVE`).
- **Test Steps:**
  1. `ADMIN_BIZ` calls `DELETE /api/v1/admin/billers/999999`.
  2. `ADMIN_BIZ` calls `DELETE /api/v1/admin/billers/7`.
- **Expected Results:**
  - Step 1 returns `404 BILLER_NOT_FOUND`; Step 2 returns `200 OK` with `status: "INACTIVE"`.

#### `TC-BIL-52` — Internal `validateBillerForMandate` enforces `ACTIVE` status and `regexValidator` for `SubscriptionsService`
- **Priority:** `P0` | **Type:** Unit / Cross-Module Contract | **Traces To:** `SUBSCRIPTIONS.md` §5.1, `BILLERS.md` §5.5 | **Layer:** Unit (`billers.service.test.ts`)
- **Preconditions:** Active, `MAINTENANCE`, `INACTIVE` billers.
- **Test Steps:**
  1. Call `validateBillerForMandate(3, "512345678901")` -> valid.
  2. Call `validateBillerForMandate(3, "bad-ref")` -> `400 INVALID_CUSTOMER_REF`.
  3. Call `validateBillerForMandate(6, "dimas.aditya@gmail.com")` -> `503 BILLER_IN_MAINTENANCE`.
  4. Call `validateBillerForMandate(7, "12345678")` -> `400 BILLER_INACTIVE`.
  5. Call `validateBillerForMandate(999999, "123")` -> `404 BILLER_NOT_FOUND`.
- **Expected Results:**
  - Matches each exact status code and error code.

#### `TC-BIL-53` — `lib/direct-api-client.ts` mock mode determinism & timeout configuration
- **Priority:** `P1` | **Type:** Unit / Adapter | **Traces To:** `CODING_RULES.md` §3 & §10.5 | **Layer:** Unit
- **Preconditions:** `DIRECT_API_MOCK_MODE=true`.
- **Test Steps:**
  1. Load `lib/direct-api-client` and invoke `inquiryBill` for `PLN_POST` and `TELKOM_INDI`.
- **Expected Results:**
  - Returns deterministic mock `amount` as a 2-decimal string without making live network calls.

---

### Suite 7: Oracle Constraints, Decimal Precision, Security Headers & Postman Parity

#### `TC-BIL-54` — Oracle check & unique constraints (`chk_billers_category`, `chk_billers_nature`, `chk_billers_status`, unique `BILLER_CODE`) & `errorHandler` mapping
- **Priority:** `P1` | **Type:** Data Integrity | **Traces To:** `InitialSchema.ts`, `error-handler.ts` | **Layer:** Unit
- **Preconditions:** Mock Oracle store & `errorHandler`.
- **Test Steps:**
  1. Insert invalid category, billingNature, status (`ORA-02290`), duplicate `billerCode` (`ORA-00001`).
  2. Map `ORA-02290`, `ORA-00001`, `ORA-02292` via `errorHandler`.
- **Expected Results:**
  - `ORA-02290` -> `400 CONSTRAINT_VIOLATION`; `ORA-00001` -> `409 CONFLICT`; `ORA-02292` -> `409 RESOURCE_IN_USE`.

#### `TC-BIL-55` — `decimalTransformer` round-trips `BillerEntity` `fixedAmount`, `bniFee`, and `merchantFee`
- **Priority:** `P1` | **Type:** Unit / ORM | **Traces To:** `lib/oracle-transformers.ts`, `billers.model.ts` | **Layer:** Unit
- **Preconditions:** `decimalTransformer` imported.
- **Test Steps:**
  1. Round-trip `"54990.00"`, `"1500.00"`, `"999999.99"`, `"9999999999999.99"`.
- **Expected Results:**
  - `to(...)` returns fixed 2-decimal string; `from(...)` returns `Decimal` instance matching `Money.eq(...)`.

#### `TC-BIL-56` — `totalPayable` & `totalEstimated` fee math strictly uses `decimal.js` and excludes `merchantFee` from customer total
- **Priority:** `P0` | **Type:** Unit / Money Safety | **Traces To:** `CODING_RULES.md` §5, `GAP-BIL-03` | **Layer:** Unit
- **Preconditions:** `PLN_POST` (`bniFee: "2500.00"`, `merchantFee: "1000.00"`), Direct API `amount: "1850000.10"`, plus fractional `"0.10" + "0.20"`.
- **Test Steps:**
  1. Run `inquiryBill` for `PLN_POST` with `amount: "1850000.10"`.
- **Expected Results:**
  - `totalPayable === "1852500.10"` (`amount + bniFee`, excluding `merchantFee`).

#### `TC-BIL-57` — Security headers (Helmet), CORS allowlist, and `x-request-id` on `/api/v1/billers` & `/api/v1/admin/billers`
- **Priority:** `P2` | **Type:** Security | **Traces To:** `src/app.ts` | **Layer:** Integration
- **Preconditions:** Valid Customer & Admin JWTs.
- **Test Steps:**
  1. Request `/api/v1/admin/billers` with `Origin: http://localhost:5173` and `x-request-id: qa-bil-001`.
  2. Request with disallowed `Origin: https://evil.example.com`.
- **Expected Results:**
  - Step 1 returns `x-request-id: qa-bil-001`, `x-content-type-options: nosniff`, `access-control-allow-origin: http://localhost:5173`.
  - Step 2 omits `access-control-allow-origin` and returns error (`>= 400`).

#### `TC-BIL-58` — No SQL statements, internal stack traces, or secret leakage in biller error envelopes
- **Priority:** `P1` | **Type:** Security | **Traces To:** `lib/middleware/error-handler.ts` | **Layer:** Integration
- **Preconditions:** Trigger `400`, `403`, `404`, `409`, `503` errors across customer & admin routes.
- **Test Steps:**
  1. Inspect all error JSON payloads.
- **Expected Results:**
  - Standard `{ success: false, error: { code, message, requestId } }` with zero SQL or stack traces.

#### `TC-BIL-59` — All seeded regex patterns (`SPOTIFY_PREM`, `NETFLIX_STD`, `PLN_POST`, `TELKOM_INDI`) compile cleanly in JS `new RegExp()`
- **Priority:** `P0` | **Type:** Regression Guard | **Traces To:** `DATABASE_SCHEMA.md` §6 (corrected regexes) | **Layer:** Unit
- **Preconditions:** Seeded billers from `InMemoryBillersStore`.
- **Test Steps:**
  1. Compile every non-null `biller.regexValidator` with `new RegExp(pattern)`.
  2. Test positive and negative sample strings against each compiled `RegExp`.
- **Expected Results:**
  - Zero `SyntaxError: Nothing to repeat` exceptions; valid/invalid refs match specifications.

#### `TC-BIL-60` — Postman Collection v2.1 parity check for `Billers` folder
- **Priority:** `P1` | **Type:** Contract / Post-Test Gate | **Traces To:** `CODING_RULES.md` §10.1 | **Layer:** Unit
- **Preconditions:** Postman collection updated.
- **Test Steps:**
  1. Parse `postman/wondr-subsync.postman_collection.json` and inspect `Billers` folder.
- **Expected Results:**
  - Valid JSON; `Billers` folder contains all 8 endpoints (3 customer using `{{customerAccessToken}}`, 5 admin using `{{adminAccessToken}}`), 2-decimal string money payloads, and `"test"` event scripts.

---

## 6. Automation Implementation Blueprint

- **`test/helpers/billers-test-helpers.ts`:** `InMemoryBillersStore` (Oracle constraints + seed fixtures), `createMockBillersDataSource`, and `createMockDirectApiClient`.
- **`test/unit/billers.service.test.ts`:** Covers `TC-BIL-02`, `TC-BIL-03`, `TC-BIL-05`, `TC-BIL-19`–`TC-BIL-23`, `TC-BIL-25`, `TC-BIL-32`, `TC-BIL-33`, `TC-BIL-38`, `TC-BIL-40`–`TC-BIL-42`, `TC-BIL-49`, `TC-BIL-52`–`TC-BIL-56`, `TC-BIL-59`, `TC-BIL-60`.
- **`test/integration/billers.integration.test.ts`:** Covers `TC-BIL-01`–`TC-BIL-51`, `TC-BIL-57`, `TC-BIL-58` via `supertest(app)`.
- **`postman/wondr-subsync.postman_collection.json`:** Synced `Billers` folder (`TC-BIL-60`).
