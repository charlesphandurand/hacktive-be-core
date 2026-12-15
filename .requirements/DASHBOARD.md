# FEATURE GUIDE: OPERATIONAL DASHBOARD & BILLER HEALTH (`DASHBOARD`)

> **Module:** `MOD-10: Operational Dashboard, Biller Health & Incident Detail`  
> **Target Frontend:** `wondr SubSync Operations Portal` (React.js Web — Shared Admin Overview & Incident Monitoring)

---

## 1. Feature Overview

The `dashboard` module provides read-only operational visibility accessible to all authenticated admin roles (`ADMIN_OPS`, `ADMIN_BIZ`, `SUPER_ADMIN`):
1. **Batch & Transaction Overview (`/overview`):** Aggregated KPI counts, settled volume, Fee-Based Income (FBI), minimum 14-day daily WIB trend series, category breakdown, and top billers for a configurable date range (up to 366 days).
2. **Per-Biller Health Monitor (`/biller-health`):** Live operational health classification (`NORMAL`, `WASPADA`, `DEGRADED`, `MAINTENANCE`, `INACTIVE`), settlement state (`NORMAL`, `TERTUNDA`, `DITUNDA`), today's (or 7-day fallback) success rate, partner-side error rate (excluding customer `422 BALANCE` errors), retry queue depth, recency/recovery metadata (`lastTransactionStatus`, `lastTransactionAt`, `lastSuccessAt`, `lastPartnerErrorAt`, `consecutiveSuccesses`, `isRecovering`), and simulated partner p95 latency (`LATENCY_THRESHOLD_MS = 400`).
3. **Biller Incident Drill-Down (`/billers/:billerId/incident`):** Detailed incident view combining biller health/recovery metadata, maintenance reason/reactivation schedule, simulated latency series, held transaction/amount/fee impact, and timeline events (including a `tone: 'success'` recovery event when recent transactions succeed after earlier timeouts/queued retries).

---

## 2. Module File Structure

```text
src/dashboard/
├── dashboard.route.ts       # /api/v1/admin/dashboard routes (ADMIN_OPS, ADMIN_BIZ, SUPER_ADMIN)
├── dashboard.controller.ts  # Query/param extraction -> DashboardService -> sendSuccess()
├── dashboard.service.ts     # Overview, biller health, incident aggregation & latency simulation
└── dashboard.model.ts       # Zod query/param schemas & OverviewDTO / BillerHealthDTO / IncidentDTO
```

Shared utilities & services reused:
- `src/analytics/analytics.service.ts` (`getWibDateString`, `resolveWibDateRange`)
- `src/transactions/transactions.model.ts` (`failureGroupOf`)
- `lib/money.ts` (`Money` / `decimal.js` for rates, settled volumes, and held amounts)

---

## 3. API Endpoints Specification

Base Prefix: `/api/v1/admin/dashboard` (All routes require `authenticate` + `requireAdminRole('ADMIN_OPS', 'ADMIN_BIZ', 'SUPER_ADMIN')`)

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/api/v1/admin/dashboard/overview` | KPI cards, ≥14-day WIB trend, category totals, and top billers (`fromDate`, `toDate`, `category`) |
| `GET` | `/api/v1/admin/dashboard/biller-health` | Operational health, settlement state, retry queue count, and simulated p95 latency for all billers |
| `GET` | `/api/v1/admin/dashboard/billers/:billerId/incident` | Detailed incident metrics, latency chart points, held volume/fee impact, and timeline events |

### 3.1 Query & Param Validation
- `GET /overview`:
  - `fromDate` / `toDate`: optional `YYYY-MM-DD` (defaults to today WIB; rejects inverted dates with `400 INVALID_DATE_RANGE` and ranges `> 366` days with `400 DATE_RANGE_TOO_LONG`).
  - `category`: optional enum (`STREAMING`, `UTILITIES`, `SAAS`, `TELCO`).
- `GET /billers/:billerId/incident`:
  - `billerId`: positive integer (`404 BILLER_NOT_FOUND` if missing).

---

## 4. Health, Recency & Recovery Rules

1. **WIB Day Boundaries:** All daily counts (`todayTotal`, `todaySuccess`, `todayFailed`, `todayRetry`, `successRatePercent`) and trend buckets use `Asia/Jakarta` (UTC+7) via `getWibDateString` and `resolveWibDateRange`.
2. **Minimum 14-Day Trend Window:** Even when `fromDate === toDate` (single day), `trend` spans at least 14 WIB days ending on `toDate` so dashboard charts always render a meaningful series.
3. **Partner-Only Error Classification:** Customer-side `422` (`BALANCE` / `Insufficient Balance` / `DORMANT`) failures remain counted in `todayFailed` and `successRatePercent`, but are excluded from partner degradation (`errorRatePercent` and `DEGRADED` status) because the partner Direct API was not at fault.
4. **Sliding-Window Live Health & Same-Day Recovery (`RECENT_WINDOW_SIZE = 10`, `RECOVERY_STABLE_STREAK = 3`):**
   - `BillerHealthDTO` exposes `lastTransactionStatus`, `lastTransactionAt`, `lastSuccessAt`, `lastPartnerErrorAt`, `consecutiveSuccesses`, and `isRecovering` (`true` when today had earlier partner errors and the trailing partner call(s) succeeded).
   - Live degradation (`DEGRADED`) evaluates the latest `RECENT_WINDOW_SIZE` (`10`) partner transactions today (`>= 3` calls with `>= 15%` partner error rate OR `>= 3` partner timeouts) and only remains `DEGRADED` while `isRecovering === false`.
   - Once the partner succeeds again (`isRecovering === true`), `health` steps down from `DEGRADED` to `WASPADA` while `retryQueue > 0` or `consecutiveSuccesses < RECOVERY_STABLE_STREAK`, and returns to `NORMAL` (with `settlement: 'NORMAL'` and `incidentSince: null`) once `retryQueue === 0` and `consecutiveSuccesses >= 3` (subject to latency threshold).
   - When `isRecovering` is true alongside an earlier incident or queued items, `GET /billers/:billerId/incident` appends a `Transaksi terbaru berhasil` (`tone: 'success'`) timeline event.
5. **Simulated Partner Latency:** `latencyP95Ms` is derived deterministically per biller code (FNV-1a hash + ±10% jitter) for operational UI/demo visualization (`null` when biller is not `ACTIVE`), with `LATENCY_THRESHOLD_MS = 400` separating `NORMAL` from `WASPADA` (and elevated `1500–2100 ms` only while `activelyDegraded`).
6. **Money Precision:** All monetary totals (`settledVolume`, `feeBasedIncome`, `heldAmount`, `heldFee`) and percentages are computed via `decimal.js` (`Money`) and serialized as fixed 2-decimal strings.
