# QA Automation Test Case Specification — Executive Analytics & FBI Reporting (`ANALYTICS`)

> **Module:** `MOD-08: Executive Analytics & FBI Reporting`  
> **Feature IDs:** `FT-BIZ-01`, `FT-BIZ-02`  
> **Backlog IDs:** `PB-BIZ-01`, `PB-BIZ-02`  
> **Service:** `wondr-subsync-core-be` (`/api/v1/admin/analytics`)  
> **Target Consumers:** `wondr SubSync Operations Portal` (React.js Web — Business & Executive Dashboards)  
> **Authoritative Sources:** `.requirements/ANALYTICS.md`, `.requirements/CODING_RULES.md`, `.requirements/DATABASE_SCHEMA.md`, `src/routes.ts`, `src/transactions/transactions.model.ts`, `src/billers/billers.model.ts`, `src/subscriptions/subscriptions.model.ts`, `src/auth/auth.model.ts`, `lib/money.ts`, `lib/errors.ts`

---

## 1. Document Control & QA Scope

### 1.1 Implementation Readiness & Schema Alignment Note
As of specification authoring, `src/analytics/analytics.route.ts`, `src/analytics/analytics.controller.ts`, `src/analytics/analytics.service.ts`, and `src/analytics/analytics.model.ts` do not yet exist in the repository:
- `src/routes.ts` mounts a placeholder RBAC guard: `apiV1Router.use('/admin/analytics', authenticate, requireAdminRole('ADMIN_BIZ', 'SUPER_ADMIN'), notImplementedHandler)` (returning `401` if unauthenticated, `403 FORBIDDEN` for `CUSTOMER` and `ADMIN_OPS`, and `501 NOT_IMPLEMENTED` for `ADMIN_BIZ` and `SUPER_ADMIN`).
- Tests follow strict TDD: `test/unit/analytics.service.test.ts` uses dynamic `require` via `path.resolve` so `npm run typecheck` (`tsc --noEmit`) stays at `0` errors prior to module implementation.

### 1.2 Endpoints & Service Contracts in Scope (`/api/v1/admin/analytics` — `authenticate` + `requireAdminRole('ADMIN_BIZ', 'SUPER_ADMIN')`)
| # | Method | Path | Allowed Roles | Description |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `GET` | `/api/v1/admin/analytics/fbi-summary` | `ADMIN_BIZ`, `SUPER_ADMIN` | `FT-BIZ-01` Total & time-series (`daily` \| `monthly`) Fee-Based Income & volume |
| 2 | `GET` | `/api/v1/admin/analytics/billers` | `ADMIN_BIZ`, `SUPER_ADMIN` | `FT-BIZ-02` Partner biller & category performance ranking |
| 3 | `GET` | `/api/v1/admin/analytics/mandates` | `ADMIN_BIZ`, `SUPER_ADMIN` | Mandate adoption KPIs (`> 3` mandates per active user, biometric coverage, status counts) |
| 4 | `GET` | `/api/v1/admin/analytics/export` | `ADMIN_BIZ`, `SUPER_ADMIN` | RFC-4180 CSV FBI reconciliation export (`Content-Type: text/csv; charset=utf-8`) |

#### Internal Service Contracts (`AnalyticsService`)
- `getFbiSummary(query)`
- `getBillerAnalytics(query)`
- `getMandateKpis()`
- `exportFbiCsv(query): Promise<{ filename: string; csvContent: string }>` (including formula injection sanitization & RFC-4180 escaping)

### 1.3 Standard Test Environment & Quality Gates
- **Environment Guards (`test/setup.ts`):** `NODE_ENV=test`, `SCHEDULER_ENABLED=false`, `DIRECT_API_MOCK_MODE=true`, `TZ=Asia/Jakarta`.
- **Money Precision (`CODING_RULES.md` §5 & §10.4):** All monetary summations (`totalVolumeRupiah`, `totalFeeBasedIncome`, `volumeRupiah`, `feeBasedIncome`, `bniFeeBasedIncome`, CSV columns) MUST use `Money.sum(...)` (`decimal.js`) and serialize as fixed 2-decimal strings (`"0.00"`). Percentages (`successRatePercent`, `over3MandatesAdoptionPercent`, `biometricVerifiedPercent`) MUST handle zero denominators safely (`"0.00"`).
- **Coverage Gate:** `>= 85%` branch/line coverage target on `src/analytics/`.
- **Postman Collection Parity (`CODING_RULES.md` §10.1):** Synchronize `Analytics` folder (4 requests) in `postman/wondr-subsync.postman_collection.json`.

### 1.4 Seed & Synthetic Test Fixtures
| Fixture ID | Records | Key Attributes | Purpose |
| :--- | :--- | :--- | :--- |
| `FIX-ANA-USERS` | `User 1..4` (`ACTIVE`), `User 5` (`SUSPENDED`) | `User 1`: **4** `ACTIVE` + 1 `PAUSED` mandates; `User 2`: **3** `ACTIVE` mandates (strict boundary!); `User 3`: **1** `ACTIVE` + 1 `TERMINATED` + 1 unverified biometric; `User 4`: **0** mandates; `User 5`: `SUSPENDED` w/ 4 mandates | `> 3` mandate adoption (`1 / 4 = 25.00%`), biometric %, status counts |
| `FIX-ANA-BILLERS` | `SPOTIFY_PREM`, `NETFLIX_STD`, `PLN_POST`, `NOTION_PRO`, `TELKOM_INDI`, `FORMULA_BILLER` | Categories: `STREAMING` (2), `UTILITIES` (1), `SAAS` (1), `TELCO` (1), plus CSV formula test name `=SUM(A1:A5), "Bad"` | Ranking `bniFeeBasedIncome DESC`, category filtering, CSV escaping |
| `FIX-ANA-TXS` | Multi-month (`2026-11` & `2026-12`) WIB rows | Mix of `SUCCESS` (`54990.33 + 1500.67`, `186000.00 + 2000.00`, `1850000.00 + 2500.00`), `FAILED`, `RETRY_QUEUE`, `PENDING`, including WIB midnight boundary rows (`23:30 WIB` & `00:15 WIB`) | `SUCCESS`-only volume/FBI, `Money.sum` decimal precision, `daily`/`monthly` series, WIB boundary |
| `FIX-ANA-ADMINS` | `Sari` (`ADMIN_BIZ`), `Budi` (`ADMIN_OPS`), `Raka` (`SUPER_ADMIN`) | Portal actors + Customer (`Dimas`) | RBAC enforcement |

---

## 2. Requirements Audit — Strict QA Spec Gaps, Ambiguities & Risk Register

| Gap ID | Severity | Area / File | Finding & Ambiguity | QA Recommended Resolution / Contract |
| :--- | :--- | :--- | :--- | :--- |
| `GAP-ANA-01` | **High** | `GET /fbi-summary` Default Date Range & Status Aggregation (`ANALYTICS.md` §4.1 & §5) | When `fromDate` / `toDate` are omitted, default is 1st day of current WIB month through today WIB. Non-`SUCCESS` rows (`FAILED`, `RETRY_QUEUE`, `PENDING`) must count in `totalTransactions` & failure breakdown, NEVER in `totalVolumeRupiah` / `totalFeeBasedIncome`. | Verify inclusive `00:00:00.000+07:00` to `23:59:59.999+07:00` WIB filtering, `SUCCESS`-only monetary sums, and default range calculation. |
| `GAP-ANA-02` | **High** | `GET /mandates` Strict `> 3` Denominator & Status Scope (`ANALYTICS.md` §1 & §4.3) | Target KPI states `active users with > 3 mandates`. Ambiguous whether `3` qualifies (`>= 3` vs `> 3`), whether `PAUSED`/`TERMINATED` count toward a user's active count, or if `SUSPENDED` users count in denominator. | Strictly require `>= 4` `ACTIVE` mandates on an `ACTIVE` customer (`SUSPENDED` customers excluded from `totalActiveCustomers`); return `"0.00"` when database has `0` active customers or `0` mandates. |
| `GAP-ANA-03` | **High** | CSV Formula Injection & RFC-4180 Quoting (`ANALYTICS.md` §4.4) | Security note requires neutralizing leading `=`, `+`, `-`, `@` with `'`, AND partner names containing commas or double quotes must follow RFC-4180 escaping so columns never shift. | Prefix values starting with `=`, `+`, `-`, `@` (or leading `\t` / `\r`) with `'`, wrap cells containing `,`, `"`, or `\n` in `"..."`, and double internal `"` as `""`. |
| `GAP-ANA-04` | **Medium** | `GET /billers` Ranking Order & Category Filter Sync (`ANALYTICS.md` §4.2 & `TC-ANA-04`) | When `?category=STREAMING` is supplied, both `byBiller` and `byCategory` should reflect the filter cleanly, sorted by `bniFeeBasedIncome DESC`, with `byCategory` matching `Money.sum` over filtered billers. | Order `byBiller` by `Money` descending on `bniFeeBasedIncome` (tie-break `billerId ASC`), filter both arrays consistently on `?category=`, and handle billers with `0` transactions (`successRatePercent: "0.00"`). |
| `GAP-ANA-05` | **Medium** | `GET /export` Format Validation & `INVALID_DATE_RANGE` (`ANALYTICS.md` §4.4 & §5) | Spec lists `?fromDate=...&toDate=...&format=csv`. Unsupported format values (e.g. `xlsx`) and inverted dates (`fromDate > toDate`) need deterministic error codes. | Reject `fromDate > toDate` with `400 INVALID_DATE_RANGE`, default `format` to `'csv'`, and reject non-`'csv'` `format` with `400 VALIDATION_ERROR`. |
| `GAP-ANA-06` | **Low** | `granularity` Time-Series Buckets (`ANALYTICS.md` §4.1) | Supports `'daily'` (`YYYY-MM-DD`) and `'monthly'` (`YYYY-MM`). Bucket order and empty-bucket behavior should remain predictable. | Bucket timestamps in `Asia/Jakarta`, format period keys accurately (`YYYY-MM-DD` vs `YYYY-MM`), and sort ascending chronologically (`period ASC`). |

---

## 3. Master Traceability Matrix

| Requirement / Matrix ID | Description | Covered Test Case IDs | Automation Layer |
| :--- | :--- | :--- | :--- |
| `TC-ANA-01` (`FT-BIZ-01`) | `ADMIN_BIZ` `GET /fbi-summary` exact `SUCCESS` volume & FBI strings | `TC-ANA-01`, `TC-ANA-08`..`TC-ANA-15` | Unit + Integration |
| `TC-ANA-02` (`FT-BIZ-01`) | Date range with `0` tx returns `"0.00"` totals & `"0.00"` SLA (no `NaN`) | `TC-ANA-02`, `TC-ANA-20`, `TC-ANA-28` | Unit + Integration |
| `TC-ANA-03` (`FT-BIZ-01`) | Inverted date range `fromDate > toDate` rejects `400 INVALID_DATE_RANGE` | `TC-ANA-03`, `TC-ANA-21`, `TC-ANA-34` | Unit + Integration |
| `TC-ANA-04` (`FT-BIZ-02`) | `GET /billers?category=STREAMING` ordered `bniFeeBasedIncome DESC` & `Money.sum` rollup | `TC-ANA-04`, `TC-ANA-16`..`TC-ANA-22` | Unit + Integration |
| `TC-ANA-05` (KPIs) | `GET /mandates` adoption (`> 3`), status breakdown & biometric % | `TC-ANA-05`, `TC-ANA-23`..`TC-ANA-28` | Unit + Integration |
| `TC-ANA-06` (P3 Export) | `GET /export?format=csv` headers, RFC-4180 escaping & formula neutralization | `TC-ANA-06`, `TC-ANA-29`..`TC-ANA-35` | Unit + Integration |
| `TC-ANA-07` (RBAC, Security & Parity) | `CUSTOMER`/`ADMIN_OPS` `403`, Unauth `401`, `SUPER_ADMIN` `200`, PII guard, Postman parity | `TC-ANA-07`, `TC-ANA-36`..`TC-ANA-42` | Unit + Integration + Spec |

---

## 4. Role-Based Access Control (RBAC) & Actor Matrix

| Endpoint | Unauth (`No JWT`) | `CUSTOMER` | `ADMIN_OPS` | `ADMIN_BIZ` | `SUPER_ADMIN` |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `GET /api/v1/admin/analytics/fbi-summary` | `401` | `403` | `403` | `200` | `200` |
| `GET /api/v1/admin/analytics/billers` | `401` | `403` | `403` | `200` | `200` |
| `GET /api/v1/admin/analytics/mandates` | `401` | `403` | `403` | `200` | `200` |
| `GET /api/v1/admin/analytics/export` | `401` | `403` | `403` | `200` | `200` |

---

## 5. Detailed Test Cases

### Suite 1 — Core Specification Matrix (`TC-ANA-01` to `TC-ANA-07`)

#### `TC-ANA-01`: `ADMIN_BIZ` Fetches Executive FBI Summary (`GET /api/v1/admin/analytics/fbi-summary`)
- **Traces To:** `FT-BIZ-01`, `.requirements/ANALYTICS.md` `TC-ANA-01`
- **Priority / Type:** P0 / Unit + Integration
- **Preconditions:** `ADMIN_BIZ` (`Sari`) authenticated; `2026-12` contains `SUCCESS` debits plus `FAILED` & `RETRY_QUEUE` rows.
- **Steps:**
  1. Call `GET /api/v1/admin/analytics/fbi-summary?fromDate=2026-12-01&toDate=2026-12-31&granularity=daily` as `ADMIN_BIZ`.
- **Expected Result:**
  - `200 OK`, `currency === 'IDR'`.
  - `summary.totalVolumeRupiah` and `summary.totalFeeBasedIncome` sum ONLY `SUCCESS` transactions as fixed 2-decimal strings (`"0.00"` format).
  - `summary.totalTransactions` counts all statuses (`successfulDebits + failedDebits + retryQueueDebits`), matching exact `successRatePercent`.

#### `TC-ANA-02`: Empty Date Range Returns Clean Zeroed Metrics (`"0.00"`, `series: []`, No `NaN`)
- **Traces To:** `FT-BIZ-01`, `.requirements/ANALYTICS.md` `TC-ANA-02`
- **Priority / Type:** P0 / Unit + Integration
- **Preconditions:** Query window `2025-01-01` to `2025-01-31` has zero transactions.
- **Steps:**
  1. Call `GET /api/v1/admin/analytics/fbi-summary?fromDate=2025-01-01&toDate=2025-01-31`.
- **Expected Result:**
  - `200 OK`, `summary`: `{ totalTransactions: 0, successfulDebits: 0, failedDebits: 0, retryQueueDebits: 0, successRatePercent: '0.00', totalVolumeRupiah: '0.00', totalFeeBasedIncome: '0.00' }`, `series: []`.

#### `TC-ANA-03`: Inverted Date Range (`fromDate > toDate`) Rejected (`400 INVALID_DATE_RANGE`)
- **Traces To:** `FT-BIZ-01`, `.requirements/ANALYTICS.md` `TC-ANA-03`
- **Priority / Type:** P0 / Unit + Integration
- **Steps:**
  1. Call `GET /api/v1/admin/analytics/fbi-summary?fromDate=2026-12-31&toDate=2026-12-01`.
- **Expected Result:**
  - `400 Bad Request` with `error.code === 'INVALID_DATE_RANGE'`.

#### `TC-ANA-04`: Biller & Category Ranking Filtered by `STREAMING` & Ranked `bniFeeBasedIncome DESC`
- **Traces To:** `FT-BIZ-02`, `.requirements/ANALYTICS.md` `TC-ANA-04`
- **Priority / Type:** P0 / Unit + Integration (`GET /api/v1/admin/analytics/billers`)
- **Preconditions:** `STREAMING` has `Netflix` (`bniFeeBasedIncome` `"2000.00"`+) and `Spotify` (`"1500.67"`).
- **Steps:**
  1. Call `GET /api/v1/admin/analytics/billers?category=STREAMING&fromDate=2026-12-01&toDate=2026-12-31`.
- **Expected Result:**
  - `200 OK`; `byBiller` contains only `STREAMING` billers sorted by `bniFeeBasedIncome DESC`.
  - `byCategory` matches `STREAMING` totals equal to `Money.sum(...)` of `byBiller` amounts/fees.

#### `TC-ANA-05`: Mandate Adoption KPIs Return `> 3` Percent & Biometric Verification Coverage
- **Traces To:** `KPIs`, `.requirements/ANALYTICS.md` `TC-ANA-05`
- **Priority / Type:** P0 / Unit + Integration (`GET /api/v1/admin/analytics/mandates`)
- **Preconditions:** `4` active customers (1 with 4 active mandates, 1 with 3 active mandates), `1` suspended customer.
- **Steps:**
  1. Call `GET /api/v1/admin/analytics/mandates` as `ADMIN_BIZ`.
- **Expected Result:**
  - `200 OK`; `totalActiveCustomers === 4`, `customersWithOver3Mandates === 1`, `over3MandatesAdoptionPercent === '25.00'`.
  - Includes `mandatesByStatus: { active, paused, terminated }` and `biometricVerifiedPercent`.

#### `TC-ANA-06`: CSV Audit Export Returns `text/csv` Headers & Valid RFC-4180 Body
- **Traces To:** `P3 Export`, `.requirements/ANALYTICS.md` `TC-ANA-06`
- **Priority / Type:** P0 / Unit + Integration (`GET /api/v1/admin/analytics/export`)
- **Steps:**
  1. Call `GET /api/v1/admin/analytics/export?fromDate=2026-12-01&toDate=2026-12-31&format=csv` as `ADMIN_BIZ`.
- **Expected Result:**
  - `200 OK`, `Content-Type` starts with `text/csv`, `Content-Disposition` contains `attachment;` and `.csv` filename.
  - CSV first line equals exact header: `transaction_id,executed_at,biller_code,biller_name,category,status,amount_idr,fee_amount_idr,total_debited_idr,idempotency_key`.

#### `TC-ANA-07`: `CUSTOMER` and `ADMIN_OPS` Blocked (`403 FORBIDDEN`) on `/api/v1/admin/analytics/*`
- **Traces To:** `RBAC`, `.requirements/ANALYTICS.md` `TC-ANA-07`
- **Priority / Type:** P0 / Integration
- **Steps:**
  1. Call `/fbi-summary` as `CUSTOMER` and as `ADMIN_OPS`.
- **Expected Result:**
  - Both return `403 FORBIDDEN`.

---

### Suite 2 — FBI Summary Aggregation Deep-Dive (`TC-ANA-08` to `TC-ANA-15`)

#### `TC-ANA-08`: `granularity=daily` Groups Multi-Day Transactions Into Sorted `YYYY-MM-DD` Series Buckets
- **Traces To:** `FT-BIZ-01`, `GAP-ANA-06`
- **Priority / Type:** P0 / Unit + Integration
- **Steps:** Query `2026-12-01`..`2026-12-31` with `granularity=daily`.
- **Expected Result:** `series` sorted chronologically ascending with exact `volumeRupiah`, `feeBasedIncome`, and `successfulDebits` per WIB date.

#### `TC-ANA-09`: `granularity=monthly` Groups Cross-Month Transactions Into `YYYY-MM` Buckets
- **Traces To:** `FT-BIZ-01`, `GAP-ANA-06`
- **Priority / Type:** P1 / Unit
- **Steps:** Query `2026-11-01`..`2026-12-31` with `granularity=monthly`.
- **Expected Result:** `series` returns `2026-11` and `2026-12` buckets in ascending order.

#### `TC-ANA-10`: `fbi-summary` Respects `Asia/Jakarta` (UTC+7) Day Cutoff Boundaries
- **Traces To:** `GAP-ANA-01`, `.requirements/ANALYTICS.md` §5
- **Priority / Type:** P0 / Unit + Integration
- **Preconditions:** Transactions at `2026-12-01T16:30:00.000Z` (`2026-12-01 23:30 WIB`) and `2026-12-01T17:15:00.000Z` (`2026-12-02 00:15 WIB`).
- **Steps:** Query `fromDate=2026-12-01&toDate=2026-12-01`.
- **Expected Result:** Only `23:30 WIB` included in `2026-12-01`; `00:15 WIB` excluded into `2026-12-02`.

#### `TC-ANA-11`: `fbi-summary` Defaults Omitted Dates to 1st of Current WIB Month Through Today WIB
- **Traces To:** `GAP-ANA-01`, `.requirements/ANALYTICS.md` §4.1
- **Priority / Type:** P1 / Unit
- **Steps:** Freeze clock to `2026-12-15T10:00:00.000Z` (`17:00 WIB`), call `getFbiSummary({})`.
- **Expected Result:** `fromDate === '2026-12-01'`, `toDate === '2026-12-15'`, `granularity === 'daily'`.

#### `TC-ANA-12`: `Money.sum` Fractional Precision Prevents IEEE-754 Drift Across High-Precision Sums
- **Traces To:** `.requirements/ANALYTICS.md` §5, `CODING_RULES.md` §5
- **Priority / Type:** P0 / Unit
- **Preconditions:** Rows with `"0.10"`, `"0.20"`, `"54990.33"`, `"1500.67"`.
- **Steps:** Sum via `getFbiSummary`.
- **Expected Result:** Exact 2-decimal fixed strings with zero `0.30000000000000004` drift.

#### `TC-ANA-13`: `PENDING`, `FAILED`, and `RETRY_QUEUE` Count Toward `totalTransactions` Only (Never FBI/Volume)
- **Traces To:** `GAP-ANA-01`
- **Priority / Type:** P0 / Unit
- **Steps:** Include `PENDING`, `FAILED`, and `RETRY_QUEUE` rows inside date range and call `getFbiSummary`.
- **Expected Result:** All three contribute `0.00` to `totalVolumeRupiah` / `totalFeeBasedIncome` while accurately inflating `totalTransactions`, `failedDebits`, `retryQueueDebits`, and lowering `successRatePercent`.

#### `TC-ANA-14`: Rejects Invalid `granularity` or Malformed/Impossible Dates (`400 VALIDATION_ERROR`)
- **Traces To:** Validation
- **Priority / Type:** P1 / Unit + Integration
- **Steps:** Submit `granularity=weekly`, `fromDate=2026/12/01`, `toDate=2026-02-30`.
- **Expected Result:** Rejects with `400 VALIDATION_ERROR`.

#### `TC-ANA-15`: Single-Day Boundary Query (`fromDate === toDate`) Succeeds Accurately
- **Traces To:** `.requirements/ANALYTICS.md` §5
- **Priority / Type:** P2 / Unit
- **Steps:** Query `fromDate=2026-12-10&toDate=2026-12-10`.
- **Expected Result:** Returns exact single-day totals and at most 1 `daily` series entry.

---

### Suite 3 — Biller & Category Ranking Deep-Dive (`TC-ANA-16` to `TC-ANA-22`)

#### `TC-ANA-16`: `GET /billers` Without Category Filter Returns All Categories Ranked by `bniFeeBasedIncome DESC`
- **Traces To:** `FT-BIZ-02`, `GAP-ANA-04`
- **Priority / Type:** P0 / Unit + Integration
- **Steps:** Call `GET /api/v1/admin/analytics/billers?fromDate=2026-12-01&toDate=2026-12-31`.
- **Expected Result:** `byBiller` contains billers sorted descending by `bniFeeBasedIncome`; `byCategory` aggregates all present categories accurately via `Money.sum`.

#### `TC-ANA-17`: `?category=STREAMING` Filters Both `byBiller` and `byCategory` Consistently
- **Traces To:** `FT-BIZ-02`, `GAP-ANA-04`
- **Priority / Type:** P1 / Unit + Integration
- **Steps:** Filter `?category=UTILITIES`.
- **Expected Result:** Every `byBiller` item has `category === 'UTILITIES'` and `byCategory` has only `['UTILITIES']`.

#### `TC-ANA-18`: `byCategory` Totals Equal Exact `Money.sum` of Underlying `byBiller` Items
- **Traces To:** `.requirements/ANALYTICS.md` §5
- **Priority / Type:** P0 / Unit
- **Steps:** Verify `byCategory[STREAMING].bniFeeBasedIncome === Money.toFixed2(Money.sum(...streamingBillers.bniFeeBasedIncome))`.
- **Expected Result:** Zero rounding discrepancy.

#### `TC-ANA-19`: `activeMandatesCount` Reflects `ACTIVE` Mandates Only (Excludes `PAUSED`/`TERMINATED`)
- **Traces To:** `.requirements/ANALYTICS.md` §4.2
- **Priority / Type:** P1 / Unit
- **Steps:** Compare biller having `2` `ACTIVE` + `1` `PAUSED` + `1` `TERMINATED` mandates.
- **Expected Result:** `activeMandatesCount === 2`.

#### `TC-ANA-20`: Biller With `0` Transactions Shows `totalTransactions: 0` and `"0.00"` Totals/Rate
- **Traces To:** `GAP-ANA-04`, §5
- **Priority / Type:** P1 / Unit
- **Steps:** Query range where a biller has no transactions.
- **Expected Result:** `successRatePercent === '0.00'`, `totalVolumeRupiah === '0.00'`, `bniFeeBasedIncome === '0.00'`.

#### `TC-ANA-21`: `GET /billers` Respects Date Range and Rejects `fromDate > toDate` (`400 INVALID_DATE_RANGE`)
- **Traces To:** `.requirements/ANALYTICS.md` §4.2 & §5
- **Priority / Type:** P1 / Unit + Integration
- **Steps:** Query `?fromDate=2026-12-31&toDate=2026-12-01`.
- **Expected Result:** `400 INVALID_DATE_RANGE`.

#### `TC-ANA-22`: `GET /billers` Rejects Unknown Category Enum (`400 VALIDATION_ERROR`)
- **Traces To:** Validation
- **Priority / Type:** P2 / Unit
- **Steps:** Pass `category=CRYPTO`.
- **Expected Result:** `400 VALIDATION_ERROR`.

---

### Suite 4 — Mandate Adoption & Risk KPIs Deep-Dive (`TC-ANA-23` to `TC-ANA-28`)

#### `TC-ANA-23`: Strict `> 3` Mandates Threshold (4 Active Qualifies, 3 Active Does Not Qualify)
- **Traces To:** `GAP-ANA-02`, `.requirements/ANALYTICS.md` §1 & §4.3
- **Priority / Type:** P0 / Unit + Integration
- **Preconditions:** `User 1` = 4 active + 1 paused; `User 2` = 3 active.
- **Steps:** Call `getMandateKpis()`.
- **Expected Result:** `customersWithOver3Mandates === 1` (`User 2` with exactly 3 is NOT counted).

#### `TC-ANA-24`: `PAUSED` and `TERMINATED` Mandates Excluded From Qualifying a Customer for `> 3`
- **Traces To:** `GAP-ANA-02`
- **Priority / Type:** P1 / Unit
- **Preconditions:** User has 2 `ACTIVE` + 2 `PAUSED` + 1 `TERMINATED` mandates (total 5 rows, only 2 active).
- **Steps:** Call `getMandateKpis()`.
- **Expected Result:** User is NOT counted in `customersWithOver3Mandates`.

#### `TC-ANA-25`: `SUSPENDED` Customers Excluded From `totalActiveCustomers` Denominator
- **Traces To:** `GAP-ANA-02`
- **Priority / Type:** P1 / Unit
- **Preconditions:** 4 `ACTIVE` customers, 1 `SUSPENDED` customer (even with 4 active mandates).
- **Steps:** Call `getMandateKpis()`.
- **Expected Result:** `totalActiveCustomers === 4`; suspended customer excluded from `customersWithOver3Mandates`.

#### `TC-ANA-26`: `mandatesByStatus` Accurately Tallies `active`, `paused`, and `terminated`
- **Traces To:** `.requirements/ANALYTICS.md` §4.3
- **Priority / Type:** P1 / Unit
- **Steps:** Call `getMandateKpis()`.
- **Expected Result:** Sums match exact counts across store (`{ active, paused, terminated }`).

#### `TC-ANA-27`: `biometricVerifiedPercent` Reflects Unverified Mandate Ratios Accurately
- **Traces To:** `.requirements/ANALYTICS.md` §4.3
- **Priority / Type:** P1 / Unit
- **Preconditions:** Test both 100% verified store and store containing 1 `isBiometricVerified: false` mandate.
- **Steps:** Call `getMandateKpis()` before and after inserting an unverified mandate.
- **Expected Result:** Drops cleanly below `"100.00"` with exact 2-decimal rounding.

#### `TC-ANA-28`: Empty Database Returns `"0.00"` KPIs Without `NaN`
- **Traces To:** `.requirements/ANALYTICS.md` §5
- **Priority / Type:** P1 / Unit
- **Preconditions:** Clear all users and mandates from store.
- **Steps:** Call `getMandateKpis()`.
- **Expected Result:** `{ totalActiveCustomers: 0, customersWithOver3Mandates: 0, over3MandatesAdoptionPercent: '0.00', mandatesByStatus: { active: 0, paused: 0, terminated: 0 }, biometricVerifiedPercent: '0.00' }`.

---

### Suite 5 — CSV Audit Export Deep-Dive (`TC-ANA-29` to `TC-ANA-35`)

#### `TC-ANA-29`: CSV Header Row & Exact Content-Type / Content-Disposition Download Headers
- **Traces To:** `.requirements/ANALYTICS.md` §4.4
- **Priority / Type:** P0 / Unit + Integration
- **Steps:** Call `GET /api/v1/admin/analytics/export?fromDate=2026-12-01&toDate=2026-12-31&format=csv`.
- **Expected Result:** Header matches `transaction_id,executed_at,biller_code,biller_name,category,status,amount_idr,fee_amount_idr,total_debited_idr,idempotency_key`; filename reflects date range.

#### `TC-ANA-30`: CSV Export Neutralizes Formula Injection (`=`, `+`, `-`, `@` Prefixed With `'`)
- **Traces To:** `GAP-ANA-03`, `.requirements/ANALYTICS.md` §4.4
- **Priority / Type:** P0 / Unit + Integration
- **Preconditions:** Biller display name or free-text field starting with `=cmd|'/C calc'!A0`, `+SUM(1,2)`, `-1+1`, `@IMPORTXML`.
- **Steps:** Export CSV covering transactions for that biller.
- **Expected Result:** Neutralized values start with `'` (e.g. `'=cmd...`, `'+SUM...`) inside CSV output so Excel/Sheets cannot execute formulas.

#### `TC-ANA-31`: CSV Export Escapes Commas & Double Quotes per RFC-4180
- **Traces To:** `GAP-ANA-03`, `.requirements/ANALYTICS.md` §4.4
- **Priority / Type:** P1 / Unit + Integration
- **Preconditions:** Biller `displayName` is `Acme, "Pro" Billing`.
- **Steps:** Export CSV and parse rows.
- **Expected Result:** Cell serialized as `"Acme, ""Pro"" Billing"`, preserving exact 10-column row alignment.

#### `TC-ANA-32`: CSV Export Includes `fee_amount_idr`, `amount_idr`, `total_debited_idr` in Exact 2-Decimal Format
- **Traces To:** `CODING_RULES.md` §5
- **Priority / Type:** P1 / Unit
- **Steps:** Export CSV and inspect money columns.
- **Expected Result:** Formatted as `54990.33,1500.67,56491.00`.

#### `TC-ANA-33`: CSV Export Over Empty Date Range Returns Header-Only CSV (`200 OK`)
- **Traces To:** `.requirements/ANALYTICS.md` §5
- **Priority / Type:** P2 / Unit
- **Steps:** Export range `2025-01-01`..`2025-01-31`.
- **Expected Result:** `200 OK` with header line only (`1` non-empty line).

#### `TC-ANA-34`: `GET /export` Rejects `fromDate > toDate` (`400 INVALID_DATE_RANGE`)
- **Traces To:** `GAP-ANA-05`
- **Priority / Type:** P1 / Integration + Unit
- **Steps:** Export `?fromDate=2026-12-31&toDate=2026-12-01&format=csv`.
- **Expected Result:** `400 INVALID_DATE_RANGE`.

#### `TC-ANA-35`: `GET /export` Defaults `format` to `csv` When Omitted & Rejects Unsupported Format (`?format=xlsx`)
- **Traces To:** `GAP-ANA-05`
- **Priority / Type:** P1 / Integration + Unit
- **Steps:** Call `/export?fromDate=2026-12-01&toDate=2026-12-31` (omitted format) and `?format=xlsx`.
- **Expected Result:** Omitted format succeeds (`200 text/csv`); `format=xlsx` returns `400 VALIDATION_ERROR`.

---

### Suite 6 — RBAC, Security, Error Envelopes & Postman Parity (`TC-ANA-36` to `TC-ANA-42`)

#### `TC-ANA-36`: `SUPER_ADMIN` Is Authorized on All 4 Analytics Endpoints (`200 OK`)
- **Traces To:** `.requirements/ANALYTICS.md` §4
- **Priority / Type:** P0 / Integration
- **Steps:** Call `/fbi-summary`, `/billers`, `/mandates`, `/export` with `rakaSuperToken`.
- **Expected Result:** All 4 return `200 OK`.

#### `TC-ANA-37`: `ADMIN_OPS` Is Blocked (`403 FORBIDDEN`) Across All 4 Analytics Endpoints
- **Traces To:** `RBAC`, `TC-ANA-07`
- **Priority / Type:** P0 / Integration
- **Steps:** Call `/fbi-summary`, `/billers`, `/mandates`, `/export` with `budiOpsToken`.
- **Expected Result:** All 4 return `403 FORBIDDEN`.

#### `TC-ANA-38`: `CUSTOMER` Is Blocked (`403 FORBIDDEN`) Across All 4 Analytics Endpoints
- **Traces To:** `RBAC`, `TC-ANA-07`
- **Priority / Type:** P0 / Integration
- **Steps:** Call all 4 routes with customer JWT.
- **Expected Result:** All 4 return `403 FORBIDDEN`.

#### `TC-ANA-39`: Unauthenticated Requests Return `401 UNAUTHORIZED` Across All 4 Analytics Endpoints
- **Traces To:** `Auth`
- **Priority / Type:** P0 / Integration
- **Steps:** Call all 4 routes without Authorization header.
- **Expected Result:** All 4 return `401 UNAUTHORIZED`.

#### `TC-ANA-40`: Analytics Payloads & CSV Export Strictly Omit Customer PII/Secrets (`passwordHash`, `biometricToken`, `accountNumber`)
- **Traces To:** `CODING_RULES.md` §9
- **Priority / Type:** P0 / Integration
- **Steps:** Call `/fbi-summary`, `/billers`, `/mandates`, `/export` and verify serialized bodies.
- **Expected Result:** Zero occurrences of `passwordHash`, `biometricToken`, customer `accountNumber`, or `$2b$`.

#### `TC-ANA-41`: Standard Error Envelope (`x-request-id`) & Zero Secret/SQL Leaks Across Analytics Failures
- **Traces To:** `CODING_RULES.md` §6
- **Priority / Type:** P0 / Unit + Integration
- **Steps:** Assert error headers/bodies on `400`, `401`, `403`, and unit `errorHandler`.
- **Expected Result:** Valid `{ success: false, error: { code, message, requestId } }` matching `x-request-id`.

#### `TC-ANA-42`: Postman `Analytics` Folder Parity (All 4 Requests, Variables & Zero Secrets)
- **Traces To:** `CODING_RULES.md` §10.1
- **Priority / Type:** P0 / Unit + Spec Parity
- **Steps:** Parse `postman/wondr-subsync.postman_collection.json` & `environment.json`, check `Analytics` folder (`fbi-summary`, `billers`, `mandates`, `export`), test scripts, and `fromDate`/`toDate`.
- **Expected Result:** `4` requests with scripts, valid JSON, zero hardcoded secrets.

---

## 6. Automation Blueprint

| File | Purpose |
| :--- | :--- |
| [analytics-test-helpers.ts](file:///c:/hacktiv8/alp/sc/core-be/test/helpers/analytics-test-helpers.ts) | Deterministic multi-category, multi-month, WIB boundary, and KPI boundary dataset on `InMemoryTransactionsStore` |
| [analytics.service.test.ts](file:///c:/hacktiv8/alp/sc/core-be/test/unit/analytics.service.test.ts) | Jest unit tests for `Money.sum` rollups, granularity buckets, strict `> 3` KPIs, zero-divisors, CSV formula injection & escaping, and Postman parity |
| [analytics.integration.test.ts](file:///c:/hacktiv8/alp/sc/core-be/test/integration/analytics.integration.test.ts) | Supertest HTTP tests covering all 4 `/api/v1/admin/analytics/*` routes, RBAC, date range errors, CSV headers, and PII omission |
| [wondr-subsync.postman_collection.json](file:///c:/hacktiv8/alp/sc/core-be/postman/wondr-subsync.postman_collection.json) | `Analytics` folder (4 requests with test scripts) |
| [wondr-subsync.postman_environment.json](file:///c:/hacktiv8/alp/sc/core-be/postman/wondr-subsync.postman_environment.json) | `fromDate` and `toDate` placeholder variables |
