# FEATURE GUIDE: EXECUTIVE ANALYTICS & FBI REPORTING (`ANALYTICS`)

> **Module:** `MOD-08: Executive Analytics & FBI Reporting`  
> **Feature IDs:** `FT-BIZ-01`, `FT-BIZ-02`  
> **Backlog IDs:** `PB-BIZ-01`, `PB-BIZ-02`  
> **Target Frontends:** `wondr SubSync Operations Portal` (React.js Web — Business & Executive Dashboards)

---

## 1. Feature Overview & Linked Requirements

The `analytics` module gives BNI Business Admins (`ADMIN_BIZ`) and Super Admins (`SUPER_ADMIN`) real-time visibility into financial performance, partnership volume, and customer adoption KPIs:
1. **Executive Fee-Based Income (FBI) & Revenue Summary (`FT-BIZ-01`):** Aggregates `TRANSACTION_LOGS.fee_amount` and principal `amount` for `SUCCESS` debits across daily or monthly time buckets, plus SLA success rate and comparison against business targets.
2. **Biller Performance & Category Volume Ranking (`FT-BIZ-02`):** Ranks partner billers and categories (`STREAMING`, `UTILITIES`, `SAAS`, `TELCO`) by settled rupiah volume, FBI contribution, active mandate count, and transaction success ratio.
3. **Mandate Adoption & Risk KPIs:** Tracks MVP success metrics from the Project Brief (`>= 60%` active users with `> 3` mandates, `>= 98.5%` Day-H success rate, `0%` biometric dispute rate, Zombie Subscription pause/flag rate).
4. **CSV Audit Export (`PB` Could-Have P3):** Streams RFC-4180 compliant CSV reports of settled/failed transactions and FBI breakdowns for finance reconciliation.

---

## 2. Module File Structure

```text
src/analytics/
├── analytics.route.ts       # /api/v1/admin/analytics routes (ADMIN_BIZ, SUPER_ADMIN)
├── analytics.controller.ts  # Query extraction -> AnalyticsService -> sendSuccess() or text/csv stream
├── analytics.service.ts     # Oracle SQL aggregations + decimal.js formatting + CSV builder
└── analytics.model.ts       # Zod filter schemas (fromDate, toDate, granularity, category) & Analytics DTOs
```

Shared utilities used:
- `lib/money.ts` (`decimal.js` for summing series totals, computing percentages, and formatting 2-decimal money strings)

---

## 3. Database Entities & Constraints Involved

Read-only analytical aggregations over:
- `TRANSACTION_LOGS` (`amount`, `fee_amount`, `total_debited`, `status`, `executed_at`)
- `BILLERS` (`biller_id`, `biller_code`, `display_name`, `category`)
- `SUBSCRIPTION_MANDATES` (`mandate_id`, `user_id`, `biller_id`, `status`, `is_biometric_verified`, `is_inactivity_flagged`)
- `USERS` (`user_id`, `status`)

---

## 4. API Endpoints Specification

Base Prefix: `/api/v1/admin/analytics` (All routes require `authenticate` + `requireAdminRole('ADMIN_BIZ', 'SUPER_ADMIN')`)

| Method | Path | Allowed Roles | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/admin/analytics/fbi-summary` | `ADMIN_BIZ`, `SUPER_ADMIN` | Total & time-series Fee-Based Income (FBI) and volume (`FT-BIZ-01`) |
| `GET` | `/api/v1/admin/analytics/billers` | `ADMIN_BIZ`, `SUPER_ADMIN` | Biller & category performance ranking (`FT-BIZ-02`) |
| `GET` | `/api/v1/admin/analytics/mandates` | `ADMIN_BIZ`, `SUPER_ADMIN` | Adoption KPIs (active users >3 mandates, biometric coverage, inactivity flags) |
| `GET` | `/api/v1/admin/analytics/export` | `ADMIN_BIZ`, `SUPER_ADMIN` | Download CSV audit report (`Content-Type: text/csv`) |

### 4.1 `GET /api/v1/admin/analytics/fbi-summary`
- **Query Params (Zod):**
  ```ts
  z.object({
    fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), // default: first day of current WIB month
    toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),   // default: today in WIB
    granularity: z.enum(['daily', 'monthly']).default('daily'),
  })
  ```
- **Success Response (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Executive FBI summary retrieved",
    "data": {
      "fromDate": "2026-12-01",
      "toDate": "2026-12-31",
      "granularity": "daily",
      "currency": "IDR",
      "summary": {
        "totalTransactions": 250,
        "successfulDebits": 247,
        "failedDebits": 1,
        "retryQueueDebits": 2,
        "successRatePercent": "98.80",
        "totalVolumeRupiah": "45250000.00",
        "totalFeeBasedIncome": "494000.00"
      },
      "series": [
        {
          "period": "2026-12-01",
          "successfulDebits": 120,
          "volumeRupiah": "21000000.00",
          "feeBasedIncome": "240000.00"
        }
      ]
    }
  }
  ```

### 4.2 `GET /api/v1/admin/analytics/billers`
- **Query Params (Zod):**
  ```ts
  z.object({
    fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    category: z.enum(['STREAMING', 'UTILITIES', 'SAAS', 'TELCO']).optional(),
  })
  ```
- **Success Response (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Biller performance analytics retrieved",
    "data": {
      "currency": "IDR",
      "byBiller": [
        {
          "billerId": 1,
          "billerCode": "SPOTIFY_PREM",
          "displayName": "Spotify Premium",
          "category": "STREAMING",
          "activeMandatesCount": 140,
          "totalTransactions": 138,
          "successfulDebits": 137,
          "failedDebits": 1,
          "successRatePercent": "99.28",
          "totalVolumeRupiah": "7533630.00",
          "bniFeeBasedIncome": "205500.00"
        }
      ],
      "byCategory": [
        {
          "category": "STREAMING",
          "totalTransactions": 200,
          "totalVolumeRupiah": "19251630.00",
          "bniFeeBasedIncome": "331500.00"
        }
      ]
    }
  }
  ```

### 4.3 `GET /api/v1/admin/analytics/mandates`
- **Success Response (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Mandate adoption KPIs retrieved",
    "data": {
      "totalActiveCustomers": 1200,
      "customersWithOver3Mandates": 780,
      "over3MandatesAdoptionPercent": "65.00",
      "mandatesByStatus": {
        "active": 4100,
        "paused": 210,
        "terminated": 95
      },
      "biometricVerifiedPercent": "100.00",
      "inactivityFlaggedCount": 142
    }
  }
  ```

### 4.4 `GET /api/v1/admin/analytics/export?fromDate=...&toDate=...&format=csv`
- **Headers:**
  - `Content-Type: text/csv; charset=utf-8`
  - `Content-Disposition: attachment; filename="subsync-fbi-report-2026-12-01_2026-12-31.csv"`
- **CSV Columns:** `transaction_id,executed_at,biller_code,biller_name,category,status,amount_idr,fee_amount_idr,total_debited_idr,idempotency_key`
- **Security Note:** Neutralize CSV formula injection (prefix cells starting with `=`, `+`, `-`, `@` with `'`) for any free-text strings.

---

## 5. Business Rules & Strict Aggregation Safety

1. **Date Range Validation:** Ensure `fromDate <= toDate` (`400 INVALID_DATE_RANGE` if inverted) and interpret inclusive WIB day boundaries (`fromDate 00:00:00 +07:00` to `toDate 23:59:59.999 +07:00`).
2. **Decimal Aggregation Formatting:** Oracle `SUM(...)` results fetched through `oracledb` / TypeORM MUST be normalized through `Money.from(...)` and `Money.toFixed2(...)` before returning JSON. Never run JS `reduce((acc, x) => acc + Number(x), 0)` when computing `byCategory` or grand totals — use `Money.sum(...)`.
3. **Division by Zero Protection:** When `totalTransactions === 0`, return `successRatePercent: "0.00"` cleanly without `NaN` or `Infinity`.
4. **Empty Database State:** Always return valid zeroed structures (`"0.00"`, `[]`) when no transactions exist in the requested date range.

---

## 6. Frontend Connection Guide

### Web Admin Portal (`wondr SubSync Operations Portal` - React.js)
- **Executive FBI Dashboard (`PB-BIZ-01`):** Render KPI cards (`totalFeeBasedIncome`, `totalVolumeRupiah`, `successRatePercent`) and a line/bar chart from `GET /api/v1/admin/analytics/fbi-summary?granularity=daily`.
- **Biller Ranking Table (`PB-BIZ-02`):** Render sortable table from `GET /api/v1/admin/analytics/billers` and category pie/donut chart from `data.byCategory`.
- **CSV Download Button:** Trigger authenticated Axios `blob` download on `GET /api/v1/admin/analytics/export?fromDate=...&toDate=...&format=csv`.

---

## 7. How to Test (`Jest` + `Supertest`)

### Test Files
- `test/unit/analytics.service.test.ts` — `Money.sum` category rollups, zero-transaction edge case (`"0.00"`), date range validation, CSV escaping.
- `test/integration/analytics.integration.test.ts` — `ADMIN_BIZ` / `SUPER_ADMIN` access, `ADMIN_OPS` / `CUSTOMER` RBAC rejection, `text/csv` download headers, accurate aggregation from seeded/executed transactions.

### Required Test Case Matrix

| Test ID | Traces To | Scenario | Expected Outcome |
| :--- | :--- | :--- | :--- |
| `TC-ANA-01` | `FT-BIZ-01` | `ADMIN_BIZ` (`sari.biz`) calls `GET /api/v1/admin/analytics/fbi-summary` | `200 OK`, exact `totalFeeBasedIncome` & `totalVolumeRupiah` formatted as `"0.00"` strings matching `SUCCESS` logs only |
| `TC-ANA-02` | `FT-BIZ-01` | Query date range with zero transactions | `200 OK`, returns `"0.00"` totals and `successRatePercent: "0.00"` (no `NaN`) |
| `TC-ANA-03` | `FT-BIZ-01` | `fromDate > toDate` | `400 INVALID_DATE_RANGE` |
| `TC-ANA-04` | `FT-BIZ-02` | `ADMIN_BIZ` calls `GET /api/v1/admin/analytics/billers?category=STREAMING` | `200 OK`, billers ordered by `bniFeeBasedIncome DESC`, category totals match `Money.sum` of billers |
| `TC-ANA-05` | KPIs | `ADMIN_BIZ` calls `GET /api/v1/admin/analytics/mandates` | `200 OK`, returns adoption percentages and `biometricVerifiedPercent` |
| `TC-ANA-06` | P3 Export | `ADMIN_BIZ` calls `GET /api/v1/admin/analytics/export?format=csv` | `200 OK`, `Content-Type: text/csv`, valid CSV header & rows |
| `TC-ANA-07` | RBAC | `CUSTOMER` or `ADMIN_OPS` calls `/api/v1/admin/analytics/fbi-summary` | `403 FORBIDDEN` |
