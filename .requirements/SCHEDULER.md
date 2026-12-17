# FEATURE GUIDE: BATCH SCHEDULER & AUTO-DEBIT RUNNER (`SCHEDULER`)

> **Module:** `MOD-06: Batch Scheduler & Auto-Debit Runner`  
> **Feature IDs:** `FT-SCH-01`, `FT-SCH-02`, `FT-SCH-03`  
> **Backlog IDs:** `PB-SCH-01`, `PB-SCH-02`, `PB-SCH-03`  
> **Target Frontends:** `wondr SubSync Operations Portal` (React.js Web — Admin manual triggers & status) & Push Notifications to Mobile

---

## 1. Feature Overview & Linked Requirements

The `scheduler` module automates daily recurring operations in `Asia/Jakarta` (WIB, UTC+7) using `node-cron`, and exposes protected Admin Operations endpoints so `ADMIN_OPS` can inspect job status or trigger batch runs manually during demos and operational recovery:
1. **05:00 WIB — Flexible Early-Warning Notification Dispatcher (`FT-SCH-01`):** Matches `ACTIVE` mandates against each customer's `NOTIFICATION_PREFERENCES.days_before` (`H-X` ∈ `{1,2,3,5,7}`), skips users with `is_enabled = 'N'` (Silent Auto-Debit), queries `DYNAMIC` bill amounts, evaluates & persists `> 20%` price-hike state (`PRICE_HIKE_AMOUNT`, `PRICE_HIKE_DETECTED_AT`) regardless of `alertOnPriceHike`, checks balance adequacy, dispatches reminders via `NotificationsService.send()` with daily `dedupKey` (`reminder:m{mandateId}:{YYYY-MM-DD}`), and dispatches `MANUAL_REMINDER` notifications (`manual-reminder:r{reminderId}:{YYYY-MM-DD}`) for `ACTIVE` `MANUAL_REMINDERS` (`BE-13`) without inquiry or debit.
2. **05:15 WIB — Day-H Automated Direct Debit Runner (`FT-SCH-02`, `FT-SCH-03`):** Executes automatic debits via `TransactionsService.executeMandateDebit()` for all `ACTIVE`, `is_biometric_verified = 'Y'` mandates due today whose biller & account are `ACTIVE` — with **zero** recurring biometric prompt, deterministic monthly `idempotency_key`, customer e-receipt/failure notifications, and optional `OPERATIONS` summary/alert notifications to active `ADMIN_OPS` staff when debits fail or enter `RETRY_QUEUE`.
3. **05:30 WIB — Daily Retry Queue Sweep (`DAILY_RETRY_QUEUE`):** Calls `schedulerService.runRetryQueueBatch()` -> `TransactionsService.processRetryQueue()` to automatically sweep eligible `RETRY_QUEUE` transactions (`retryCount < 3`) and update `lastRuns.DAILY_RETRY_QUEUE` in `GET /api/v1/admin/scheduler/status`.
4. **Every Minute (`* * * * *`) — Scheduled Biller Reactivation (`FT-BIL-03`):** Calls `BillersService.reactivateDueBillers()` in `Asia/Jakarta` to automatically flip `MAINTENANCE` billers back to `ACTIVE` (and clear `maintenance_reason`, `maintenance_note`, `maintenance_at`, `reactivate_at`) once `BILLERS.reactivate_at <= NOW()`.

---

## 2. Module File Structure

```text
src/scheduler/
├── scheduler.route.ts       # /api/v1/admin/scheduler routes (ADMIN_OPS, SUPER_ADMIN) + node-cron bootstrapper
├── scheduler.controller.ts  # Request extraction -> SchedulerService -> sendSuccess()
├── scheduler.service.ts     # runReminderBatch(date), runDailyDebitBatch(date), runRetryQueueBatch(), lock guard
└── scheduler.model.ts       # Zod query/body schemas (optional targetDate override for testing), JobRunSummaryDTO
```

Dependencies:
- `node-cron` (registered only in `src/server.ts` when `SCHEDULER_ENABLED === 'true'` and `NODE_ENV !== 'test'`)
- `TransactionsService.executeMandateDebit(...)`
- `NotificationsService.evaluatePriceHike(...)`, `buildReminderPayload(...)`, & `send(...)`
- `BillersService` (`directApiClient.inquiryBill`)
- `Money` (`decimal.js`)

---

## 3. Database Entities & Constraints Involved

The scheduler does not own a dedicated table; it orchestrates queries and updates across:
- `SUBSCRIPTION_MANDATES` (`billing_cycle_day`, `status`, `is_biometric_verified`, `last_detected_amount`, `price_hike_amount`, `price_hike_detected_at`)
- `MANUAL_REMINDERS` (`reminder_id`, `due_day`, `status = 'ACTIVE'`)
- `NOTIFICATION_PREFERENCES` (`days_before`, `is_enabled`, `alert_on_price_hike`)
- `NOTIFICATIONS` (persisted customer reminders with daily `dedup_key`, plus `OPERATIONS` summary/retry alerts for `ADMIN_OPS`)
- `BILLERS` (`status = 'ACTIVE'` circuit-breaker check, `billing_nature`, `fixed_amount`, `bni_fee`, `endpoint_url`)
- `ACCOUNTS` (`status = 'ACTIVE'`, `balance`)
- `TRANSACTION_LOGS` (`idempotency_key` = `subsync-m{mandateId}-{YYYY-MM}` for monthly Day-H runs)

---

## 4. API Endpoints Specification

Base Prefix: `/api/v1/admin/scheduler` (All routes require `authenticate` + `requireAdminRole('ADMIN_OPS', 'SUPER_ADMIN')`)

| Method | Path | Allowed Roles | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/admin/scheduler/status` | `ADMIN_OPS`, `ADMIN_BIZ`, `SUPER_ADMIN` | View cron enablement, timezone (`Asia/Jakarta`), active locks, and last run summaries |
| `POST` | `/api/v1/admin/scheduler/run-reminders` | `ADMIN_OPS`, `SUPER_ADMIN` | Manually run `05:00 WIB` H-X reminder dispatcher (supports optional `targetDate` `YYYY-MM-DD`) |
| `POST` | `/api/v1/admin/scheduler/run-debits` | `ADMIN_OPS`, `SUPER_ADMIN` | Manually run Day-H auto-debit batch (supports optional `targetDate` `YYYY-MM-DD`) |

### 4.1 `POST /api/v1/admin/scheduler/run-reminders`
- **Optional Request Body (Zod):**
  ```ts
  z.object({
    targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), // Defaults to today in Asia/Jakarta
  }).optional()
  ```
- **Success Response (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Reminder batch executed",
    "data": {
      "jobName": "DAILY_REMINDERS",
      "businessDateWib": "2026-12-22",
      "matchedMandates": 12,
      "notificationsSent": 10,
      "skippedSilentMode": 2,
      "priceHikeWarnings": 1,
      "failures": 0
    }
  }
  ```

### 4.2 `POST /api/v1/admin/scheduler/run-debits`
- **Optional Request Body (Zod):**
  ```ts
  z.object({
    targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), // Defaults to today in Asia/Jakarta
  }).optional()
  ```
- **Success Response (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Day-H auto-debit batch executed",
    "data": {
      "jobName": "DAILY_AUTO_DEBIT",
      "businessDateWib": "2026-12-25",
      "eligibleMandates": 15,
      "succeeded": 13,
      "failed": 1,
      "queuedForRetry": 1,
      "skippedAlreadySettled": 0,
      "totalVolumeSettled": "2450990.00",
      "totalBniFeeCollected": "24500.00"
    }
  }
  ```

---

## 5. Business Rules, Cron Schedule & Edge Cases

### 5.1 Cron Schedule (`Asia/Jakarta`)
| Job | Cron Expression | WIB Time | Method |
| :--- | :--- | :--- | :--- |
| Flexible H-X Reminders | `0 5 * * *` | 05:00 WIB | `schedulerService.runReminderBatch()` |
| Day-H Auto-Debit Runner | `15 5 * * *` | 05:15 WIB | `schedulerService.runDailyDebitBatch()` |
| Daily Retry Queue Sweep | `30 5 * * *` | 05:30 WIB | `schedulerService.runRetryQueueBatch()` |
| Scheduled Biller Reactivation | `* * * * *` | Every minute (WIB) | `billersService.reactivateDueBillers()` |

### 5.2 Month-End `billing_cycle_day` Clamping (29 / 30 / 31)
A customer whose `billing_cycle_day` is `31` must still be notified and debited in February (28/29 days) or April (30 days).
- Helper `isBillingDayMatch(billingCycleDay: number, targetDate: Date): boolean`:
  - Compute `day = targetDate.getDate()` and `lastDay = lastDayOfMonth(targetDate)`.
  - Match if `billingCycleDay === day` **OR** (`day === lastDay && billingCycleDay > lastDay`).
- Apply this identical matching rule for `(targetDate + pref.daysBefore)` in the reminder dispatcher and `(targetDate)` in the Day-H debit runner.

### 5.3 Deterministic Monthly Idempotency Key (`FT-SCH-03`)
For Day-H scheduled debits, generate:
```ts
const periodKey = `${year}-${String(month).padStart(2, '0')}`; // e.g., "2026-12"
const idempotencyKey = `subsync-m${mandate.mandateId}-${periodKey}`;
```
- Fits easily inside `VARCHAR2(64)`.
- Guarantees that if the `05:15 WIB` cron job crashes halfway or an admin clicks `run-debits` twice on the same day/month, already-settled mandates (`SUCCESS`) are cleanly skipped with **zero** risk of double-debiting!

### 5.4 Circuit Breaker & Eligibility Filtering
1. `runDailyDebitBatch` MUST filter out:
   - `mandate.status !== 'ACTIVE'` (`PAUSED` or `TERMINATED`)
   - `mandate.isBiometricVerified !== true`
   - `biller.status !== 'ACTIVE'` (`MAINTENANCE` or `INACTIVE` — `FT-BIL-03`)
   - `account.status !== 'ACTIVE'` (`DORMANT` or `BLOCKED`)
2. **In-Process Overlap Guard:** Maintain an `activeLocks` Set (`'DAILY_REMINDERS'`, `'DAILY_AUTO_DEBIT'`, `'DAILY_RETRY_QUEUE'`). If a job is already running, throw `409 JOB_ALREADY_RUNNING` on manual trigger or log & skip on cron tick.
3. **Test Environment Safety:** Never register `node-cron` timers when `NODE_ENV === 'test'` or `SCHEDULER_ENABLED !== 'true'`. Tests invoke `POST /api/v1/admin/scheduler/run-*` or service methods directly.

---

## 6. Frontend Connection Guide

### Web Admin Portal (`wondr SubSync Operations Portal` - React.js)
- **Batch Scheduler Control Panel:** `ADMIN_OPS` views `GET /api/v1/admin/scheduler/status` to check last run counts/timestamps and can trigger `POST /api/v1/admin/scheduler/run-reminders` or `/run-debits` for live operational demonstrations or manual recovery.

---

## 7. How to Test (`Jest` + `Supertest`)

### Test Files
- `test/unit/scheduler.service.test.ts` — Month-end clamping (`29/30/31` in Feb/Apr), deterministic idempotency key format, overlap lock rejection, `MAINTENANCE` biller skip, silent mode skip.
- `test/integration/scheduler.integration.test.ts` — Admin manual trigger routes, RBAC enforcement (`CUSTOMER` & `ADMIN_BIZ` blocked with `403`), end-to-end reminder + Day-H debit execution.

### Required Test Case Matrix

| Test ID | Traces To | Scenario | Expected Outcome |
| :--- | :--- | :--- | :--- |
| `TC-SCH-01` | `FT-SCH-01` | Run reminder batch for `targetDate: "2026-12-22"` when Dimas has `daysBefore = 3`, `isEnabled = true`, and Spotify due day `25` | Push notification dispatched for Spotify (`1`); Silent user (`isEnabled = false`) skipped (`skippedSilentMode = 1`) |
| `TC-SCH-02` | `FT-SCH-01`, `FT-NTF-03` | Run reminder batch for `DYNAMIC` biller whose inquiry amount is `+30%` above `lastDetectedAmount` | Reminder payload includes `priceHikeDetected: true` |
| `TC-SCH-03` | `FT-SCH-02` | Run Day-H debit batch for `targetDate: "2026-12-25"` (Spotify active, biometric verified) | Debits Dimas's account without biometric prompt, writes `TRANSACTION_LOGS` (`SUCCESS`), returns `totalVolumeSettled: "54990.00"`, `totalBniFeeCollected: "1500.00"` |
| `TC-SCH-04` | `FT-SCH-03` | Run Day-H debit batch a second time for the same `targetDate` | `skippedAlreadySettled` increments; account balance is NOT deducted a second time |
| `TC-SCH-05` | `FT-BIL-03` | Biller is in `MAINTENANCE`; run Day-H debit batch on its `billing_cycle_day` | Mandate is skipped cleanly; no `TRANSACTION_LOGS` entry created |
| `TC-SCH-06` | `FT-MND-02` | Run Day-H debit batch on `targetDate: "2026-02-28"` with mandate having `billingCycleDay = 31` | Mandate is matched and executed on Feb 28 (month-end clamping works) |
| `TC-SCH-08` | RBAC | `CUSTOMER` or `ADMIN_BIZ` calls `POST /api/v1/admin/scheduler/run-debits` | `403 FORBIDDEN` |
