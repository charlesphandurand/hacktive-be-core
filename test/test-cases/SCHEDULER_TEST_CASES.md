# QA Automation Test Case Specification — Batch Scheduler & Auto-Debit Runner (`SCHEDULER`)

> **Module:** `MOD-06: Batch Scheduler & Auto-Debit Runner`  
> **Feature IDs:** `FT-SCH-01`, `FT-SCH-02`, `FT-SCH-03`  
> **Backlog IDs:** `PB-SCH-01`, `PB-SCH-02`, `PB-SCH-03`  
> **Service:** `wondr-subsync-core-be` (`/api/v1/admin/scheduler`)  
> **Target Consumers:** `wondr SubSync Operations Portal` (React.js Web — Admin manual triggers & status) & Push Notifications to Mobile  
> **Authoritative Sources:** `.requirements/SCHEDULER.md`, `.requirements/CODING_RULES.md`, `.requirements/NOTIFICATIONS.md`, `.requirements/TRANSACTIONS.md`, `src/routes.ts`, `src/transactions/transactions.service.ts`, `src/notifications/notifications.service.ts`, `db/migrations/1733300000000-RemoveZombieInactivityTracking.ts`, `lib/money.ts`, `test/setup.ts`

---

## 1. Document Control & QA Scope

### 1.1 Implementation Readiness & Schema Alignment Note
As of specification authoring, `src/scheduler/scheduler.route.ts`, `src/scheduler/scheduler.controller.ts`, `src/scheduler/scheduler.service.ts`, and `src/scheduler/scheduler.model.ts` do not yet exist in the repository:
- `src/routes.ts` mounts a placeholder RBAC guard for `/api/v1/admin/scheduler`:
  - `GET /status` (`ADMIN_OPS`, `ADMIN_BIZ`, `SUPER_ADMIN` -> `501 NOT_IMPLEMENTED`)
  - `POST /run-reminders` & `POST /run-debits` (`ADMIN_OPS`, `SUPER_ADMIN` -> `501 NOT_IMPLEMENTED`; `ADMIN_BIZ` & `CUSTOMER` -> `403 FORBIDDEN`)
- Legacy Zombie Subscription / `TC-SCH-07` inactivity cron logic was permanently removed per migration `1733300000000-RemoveZombieInactivityTracking.ts` and `.requirements/SCHEDULER.md`. `TC-SCH-07` in this specification is mapped to `GET /api/v1/admin/scheduler/status` so `TC-SCH-01`–`TC-SCH-40` remains contiguous while preserving `.requirements/SCHEDULER.md` §7 matrix IDs `TC-SCH-01`–`TC-SCH-06` and `TC-SCH-08` 1-to-1.
- Unit tests use dynamic `require` via `path.resolve` so `npm run typecheck` (`tsc --noEmit`) stays at `0` errors prior to implementation.

### 1.2 Endpoints & Service Contracts in Scope (`/api/v1/admin/scheduler`)
| # | Method | Path | Allowed Roles | Description |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `GET` | `/api/v1/admin/scheduler/status` | `ADMIN_OPS`, `ADMIN_BIZ`, `SUPER_ADMIN` | View cron enablement, `Asia/Jakarta` timezone, active locks, and last run summaries |
| 2 | `POST` | `/api/v1/admin/scheduler/run-reminders` | `ADMIN_OPS`, `SUPER_ADMIN` | Manually execute `05:00 WIB` H-X reminder dispatcher (optional `{ targetDate }`) |
| 3 | `POST` | `/api/v1/admin/scheduler/run-debits` | `ADMIN_OPS`, `SUPER_ADMIN` | Manually execute `05:15 WIB` Day-H auto-debit runner (optional `{ targetDate }`) |

#### Internal Engine Contracts (`SchedulerService` & Helpers)
- `isBillingDayMatch(billingCycleDay: number, targetDate: Date): boolean` (Month-end clamping for days `29`/`30`/`31`)
- `buildMonthlyIdempotencyKey(mandateId: number, targetDate: Date | string): string` (`subsync-m{mandateId}-{YYYY-MM}`)
- `runReminderBatch(targetDate?: string): Promise<ReminderJobSummaryDTO>` (`05:00 WIB`, cron `0 5 * * *`)
- `runDailyDebitBatch(targetDate?: string): Promise<DebitJobSummaryDTO>` (`05:15 WIB`, cron `15 5 * * *`)
- `getStatus(): Promise<SchedulerStatusDTO>`
- `registerCronJobs()` (Skipped automatically when `NODE_ENV === 'test'` or `SCHEDULER_ENABLED !== 'true'`)

### 1.3 Standard Test Environment & Quality Gates
- **Environment Guards (`test/setup.ts`):** `NODE_ENV=test`, `SCHEDULER_ENABLED=false`, `DIRECT_API_MOCK_MODE=true`, `EXPO_PUSH_ENABLED=false`, `TZ=Asia/Jakarta`.
- **Money Precision (`CODING_RULES.md` §5 & §10.4):** Exact fixed 2-decimal string outputs (`"54990.00"`, `"1500.00"`, `"0.00"`), never `toBeCloseTo`.
- **Coverage Gate:** `>= 85%` branch/line coverage target on `src/scheduler/`.
- **Postman Collection Parity (`CODING_RULES.md` §10.1):** Synchronize `Scheduler` folder (3 requests) in `postman/wondr-subsync.postman_collection.json`.

### 1.4 Seed & Synthetic Test Fixtures
| Fixture ID | Owner / Config | Attributes | Purpose |
| :--- | :--- | :--- | :--- |
| `FIX-SCH-DIMAS` | User `1` (`Dimas`) | `daysBefore: 3, isEnabled: true, alertOnPriceHike: true`; Spotify due `25` (`54990.00 + 1500.00`); Netflix due `31` (`186000.00 + 2000.00`) | `TC-SCH-01`, `TC-SCH-03`, `TC-SCH-04`, `TC-SCH-06` month-end clamping |
| `FIX-SCH-SILENT` | User `2` (`SilentUser`) | `daysBefore: 3, isEnabled: false, alertOnPriceHike: true`; Spotify due `25` | `TC-SCH-01` `skippedSilentMode` |
| `FIX-SCH-RATNA-DYN` | User `3` (`Ratna`) | `daysBefore: 3, isEnabled: true, alertOnPriceHike: true`; `PLN_POST` (`DYNAMIC`, due `25`, `lastDetectedAmount: "1000000.00"` vs inquiry `"1300000.00"`, `+30%`) | `TC-SCH-02` price hike & dynamic debit |
| `FIX-SCH-LOWBAL` | User `4` (`LowBal`) | `daysBefore: 3, isEnabled: true`; account `"10000.00"`; due `25` | Low balance preview flag & Day-H `FAILED` |
| `FIX-SCH-DEFAULT-PREF` | User `5` (`NoPref`) | `0` rows in `NOTIFICATION_PREFERENCES`; due `25` | Auto default `H-3` reminder check |
| `FIX-SCH-BLOCKERS` | Dimas mandates | Biller `MAINTENANCE` (due `25`), Biller `INACTIVE` (due `25`), `PAUSED` mandate, `isBiometricVerified: false`, `DORMANT` account | `TC-SCH-05` & Circuit breakers |
| `FIX-SCH-ADMINS` | `Budi` (`ADMIN_OPS`), `Sari` (`ADMIN_BIZ`), `Raka` (`SUPER_ADMIN`), `SuspendedOps` (`SUSPENDED`) | Portal admins | Scheduler RBAC + `OPERATIONS` alerts |

---

## 2. Requirements Audit — Strict QA Spec Gaps, Ambiguities & Risk Register

| Gap ID | Severity | Area / File | Finding & Ambiguity | QA Recommended Resolution / Contract |
| :--- | :--- | :--- | :--- | :--- |
| `GAP-SCH-01` | **High** | `GET /api/v1/admin/scheduler/status` (`SCHEDULER.md` §4) | §4 defines summary ("View cron enablement, timezone (`Asia/Jakarta`), active locks, and last run summaries") without printing a verbatim JSON contract. | Return `200 OK` with `{ cronEnabled: boolean, timezone: 'Asia/Jakarta', schedules: { reminders: '0 5 * * *', debits: '15 5 * * *' }, activeLocks: string[], lastRuns: { DAILY_REMINDERS: ..., DAILY_AUTO_DEBIT: ... } }`, reflecting live updates after manual runs. |
| `GAP-SCH-02` | **High** | `targetDate` Calendar Validation (`SCHEDULER.md` §4.1–4.2) | Regex `/^\d{4}-\d{2}-\d{2}$/` matches impossible calendar strings like `"2026-02-30"` or `"2026-13-01"`. | Parse year/month/day strictly and reject calendar rollovers (`2026-02-30` -> `400 VALIDATION_ERROR`). |
| `GAP-SCH-03` | **High** | Reminder `H-X` Date Arithmetic Across Month Rollovers (§5.2) | Adding `pref.daysBefore` to `targetDate` can cross month/year boundaries (e.g., `2026-02-25 + 3d = 2026-02-28`, matching `billingCycleDay = 31` via month-end clamping; `2026-12-29 + 3d = 2027-01-01`). | Compute `(targetDate + daysBefore)` in calendar WIB (`Date.UTC`), then evaluate `isBillingDayMatch(mandate.billingCycleDay, targetDueDate)`. |
| `GAP-SCH-04` | **Medium** | Customer Missing `NOTIFICATION_PREFERENCES` Row (§3 & §5.1) | A newly registered customer with an active mandate might not have triggered `GET /notifications/preferences` auto-provisioning yet. | Treat missing preference row in `runReminderBatch` cleanly as default `{ daysBefore: 3, isEnabled: true, alertOnPriceHike: true }` without skipping or throwing. |
| `GAP-SCH-05` | **Medium** | Re-Running `runReminderBatch` Idempotency (`SCHEDULER.md` §1) | `dedupKey = reminder:m{mandateId}:{YYYY-MM-DD}` prevents duplicate `NOTIFICATIONS` rows/pushes on re-runs, requiring graceful handling of `deduplicated: true`. | Dispatch via `NotificationsService.send`; if `deduplicated === true`, do NOT increment `failures` (or count duplicate as failure), leaving DB rows and push count unchanged. |
| `GAP-SCH-06` | **Medium** | `activeLocks` Concurrency & Exception Cleanup (§5.4) | Acquiring `'DAILY_REMINDERS'` or `'DAILY_AUTO_DEBIT'` without `try/finally` would permanently wedge the scheduler after an unhandled error. | Acquire lock cleanly (`409 JOB_ALREADY_RUNNING` if already active), keep the two job locks independent, and release inside `finally`. |
| `GAP-SCH-07` | **Low** | `node-cron` Test Safety (`SCHEDULER.md` §5.4) | Registering `node-cron` tasks during Jest test imports creates open handles and triggers unwanted timer warnings. | Guard `registerCronJobs()` with `NODE_ENV !== 'test' && process.env.SCHEDULER_ENABLED === 'true'` and execute cron registration only at server startup (`src/server.ts`). |

---

## 3. Master Traceability Matrix

| Requirement / Matrix ID | Description | Covered Test Case IDs | Automation Layer |
| :--- | :--- | :--- | :--- |
| `TC-SCH-01` (`FT-SCH-01`) | H-X reminder batch dispatches for `isEnabled=true` & skips silent mode | `TC-SCH-01`, `TC-SCH-17`..`TC-SCH-23` | Unit + Integration |
| `TC-SCH-02` (`FT-SCH-01`, `FT-NTF-03`) | Reminder flags `priceHikeDetected: true` on `+30%` `DYNAMIC` bill | `TC-SCH-02`, `TC-SCH-18`, `TC-SCH-19` | Unit + Integration |
| `TC-SCH-03` (`FT-SCH-02`) | Day-H debit executes without biometric prompt; totals `"54990.00"` & `"1500.00"` | `TC-SCH-03`, `TC-SCH-27`, `TC-SCH-28` | Unit + Integration |
| `TC-SCH-04` (`FT-SCH-03`) | Second Day-H run for same date skips settled rows (`skippedAlreadySettled`) | `TC-SCH-04`, `TC-SCH-16` | Unit + Integration |
| `TC-SCH-05` (`FT-BIL-03`) | `MAINTENANCE` biller skipped cleanly without creating transaction log | `TC-SCH-05`, `TC-SCH-24` | Unit |
| `TC-SCH-06` (`FT-MND-02`) | Month-end clamping matches `billingCycleDay: 31` on `2026-02-28` | `TC-SCH-06`, `TC-SCH-09`..`TC-SCH-15` | Unit + Integration |
| `TC-SCH-07` (Status & Observability) | `GET /admin/scheduler/status` reflects cron guard, TZ, locks & last runs | `TC-SCH-07`, `TC-SCH-31`, `TC-SCH-36`, `TC-SCH-38` | Unit + Integration |
| `TC-SCH-08` (RBAC, Validation & Parity) | `CUSTOMER`/`ADMIN_BIZ` `403`, Unauth `401`, invalid `targetDate`, Postman parity | `TC-SCH-08`, `TC-SCH-32`..`TC-SCH-35`, `TC-SCH-37`, `TC-SCH-39`, `TC-SCH-40` | Unit + Integration + Spec |

---

## 4. Role-Based Access Control (RBAC) & Actor Matrix

| Endpoint | Unauth (`No JWT`) | `CUSTOMER` | `ADMIN_BIZ` | `ADMIN_OPS` | `SUPER_ADMIN` |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `GET /api/v1/admin/scheduler/status` | `401` | `403` | `200` | `200` | `200` |
| `POST /api/v1/admin/scheduler/run-reminders` | `401` | `403` | `403` | `200` | `200` |
| `POST /api/v1/admin/scheduler/run-debits` | `401` | `403` | `403` | `200` | `200` |

---

## 5. Detailed Test Cases

### Suite 1 — Core Specification Matrix (`TC-SCH-01` to `TC-SCH-08`)

#### `TC-SCH-01`: Reminder Batch Dispatches H-X Reminder & Skips Silent Auto-Debit Customer
- **Traces To:** `FT-SCH-01`, `.requirements/SCHEDULER.md` `TC-SCH-01`
- **Priority / Type:** P0 / Unit + Integration (`POST /api/v1/admin/scheduler/run-reminders`)
- **Preconditions:** Dimas has `daysBefore: 3, isEnabled: true` (Spotify due day `25`); `SilentUser` has `daysBefore: 3, isEnabled: false` (Spotify due day `25`).
- **Steps:**
  1. Trigger `runReminderBatch('2026-12-22')` (or `POST /run-reminders` with `{ targetDate: '2026-12-22' }`).
- **Expected Result:**
  - `businessDateWib === '2026-12-22'`, `notificationsSent >= 1`, `skippedSilentMode >= 1`.
  - Dimas receives `SUBSCRIPTION` notification with `dedupKey: 'reminder:m1:2026-12-22'`.
  - `SilentUser` receives `0` reminder notifications.

#### `TC-SCH-02`: Reminder Batch Flags `priceHikeDetected: true` on `+30%` `DYNAMIC` Bill Inquiry
- **Traces To:** `FT-SCH-01`, `FT-NTF-03`, `.requirements/SCHEDULER.md` `TC-SCH-02`
- **Priority / Type:** P0 / Unit + Integration
- **Preconditions:** Ratna has `PLN_POST` (`DYNAMIC`, due day `25`, `lastDetectedAmount: "1000000.00"`, `alertOnPriceHike: true`, `daysBefore: 3`); `directApiClient.inquiryBill` returns `"1300000.00"` (`+30%`).
- **Steps:**
  1. Run reminder batch for `targetDate: '2026-12-22'`.
- **Expected Result:**
  - `priceHikeWarnings >= 1`.
  - Persisted notification has `eventType === 'PRICE_HIKE_ALERT'` and parsed `metadata.flags.priceHikeDetected === true`.

#### `TC-SCH-03`: Day-H Auto-Debit Runner Debits Eligible Mandates Without Biometric Prompt
- **Traces To:** `FT-SCH-02`, `.requirements/SCHEDULER.md` `TC-SCH-03`
- **Priority / Type:** P0 / Unit + Integration (`POST /api/v1/admin/scheduler/run-debits`)
- **Preconditions:** Dimas Spotify mandate due day `25` (`54990.00` + `1500.00`, account `"8500000.00"`, `isBiometricVerified: true`).
- **Steps:**
  1. Run `runDailyDebitBatch('2026-12-25')` (isolated on Spotify mandate).
- **Expected Result:**
  - Executes `executeMandateDebit` with `idempotencyKey: 'subsync-m{mandateId}-2026-12'`, persists `TRANSACTION_LOGS` (`SUCCESS`), deducts Dimas account by `"56490.00"` -> `"8443510.00"`.
  - Returns `totalVolumeSettled: "54990.00"`, `totalBniFeeCollected: "1500.00"` cleanly for that mandate.

#### `TC-SCH-04`: Re-Running Day-H Auto-Debit Skips Already-Settled Mandates (`skippedAlreadySettled`)
- **Traces To:** `FT-SCH-03`, `.requirements/SCHEDULER.md` `TC-SCH-04`
- **Priority / Type:** P0 / Unit + Integration
- **Preconditions:** Day-H debit batch already completed once for `targetDate: '2026-12-25'`.
- **Steps:**
  1. Run `runDailyDebitBatch('2026-12-25')` a second time.
- **Expected Result:**
  - `skippedAlreadySettled >= 1`, `succeeded === 0`.
  - Direct API `chargeBill` call count does NOT increase; Dimas's balance is NOT deducted a second time.

#### `TC-SCH-05`: `MAINTENANCE` Biller Is Skipped Cleanly by Circuit Breaker (`FT-BIL-03`)
- **Traces To:** `FT-BIL-03`, `.requirements/SCHEDULER.md` `TC-SCH-05`
- **Priority / Type:** P0 / Unit (`runDailyDebitBatch`)
- **Preconditions:** Mandate due day `25` points to `MAINT_TELCO` (`status: 'MAINTENANCE'`).
- **Steps:**
  1. Run `runDailyDebitBatch('2026-12-25')`.
- **Expected Result:**
  - `MAINT_TELCO` mandate is excluded from `eligibleMandates` and creates `0` `TRANSACTION_LOGS` rows.

#### `TC-SCH-06`: Month-End Clamping Matches `billingCycleDay = 31` on `2026-02-28`
- **Traces To:** `FT-MND-02`, `.requirements/SCHEDULER.md` `TC-SCH-06`
- **Priority / Type:** P0 / Unit + Integration
- **Preconditions:** Dimas Netflix mandate (`186000.00` + `2000.00`) has `billingCycleDay: 31`.
- **Steps:**
  1. Run `runDailyDebitBatch('2026-02-28')`.
- **Expected Result:**
  - Netflix mandate is matched on `2026-02-28` and settled with `idempotencyKey: 'subsync-m{netflixMandateId}-2026-02'`.

#### `TC-SCH-07`: `GET /api/v1/admin/scheduler/status` Returns Cron Config, TZ & Last Run Summaries
- **Traces To:** `GAP-SCH-01`, `.requirements/SCHEDULER.md` §4
- **Priority / Type:** P0 / Integration (`GET /api/v1/admin/scheduler/status`)
- **Preconditions:** `ADMIN_OPS`, `ADMIN_BIZ`, and `SUPER_ADMIN` tokens.
- **Steps:**
  1. Call `GET /api/v1/admin/scheduler/status` as `ADMIN_OPS` and `ADMIN_BIZ`.
- **Expected Result:**
  - Both return `200 OK` with `timezone: 'Asia/Jakarta'`, `cronEnabled: false` (in test mode), `activeLocks: []`, and `lastRuns`.

#### `TC-SCH-08`: `CUSTOMER` and `ADMIN_BIZ` Blocked (`403 FORBIDDEN`) on `POST /run-debits`
- **Traces To:** `RBAC`, `.requirements/SCHEDULER.md` `TC-SCH-08`
- **Priority / Type:** P0 / Integration
- **Preconditions:** Valid `CUSTOMER` and `ADMIN_BIZ` JWTs.
- **Steps:**
  1. Call `POST /api/v1/admin/scheduler/run-debits` as `CUSTOMER` and `ADMIN_BIZ`.
- **Expected Result:**
  - Both return `403 FORBIDDEN`.

---

### Suite 2 — Month-End Clamping & Idempotency Key Unit Edge Cases (`TC-SCH-09` to `TC-SCH-16`)

#### `TC-SCH-09`: `isBillingDayMatch` Non-Leap February Clamping (`2026-02-28` Matches Days `28, 29, 30, 31`)
- **Traces To:** `.requirements/SCHEDULER.md` §5.2
- **Priority / Type:** P0 / Unit
- **Steps:** Check `isBillingDayMatch(28..31, new Date('2026-02-28'))` and `isBillingDayMatch(27, new Date('2026-02-28'))`.
- **Expected Result:** `28..31` -> `true`; `27` -> `false`.

#### `TC-SCH-10`: `isBillingDayMatch` Leap Year February (`2028-02-28` Does NOT Clamp `29..31`; `2028-02-29` Clamps `29..31`)
- **Traces To:** `.requirements/SCHEDULER.md` §5.2
- **Priority / Type:** P1 / Unit
- **Steps:** Test `isBillingDayMatch(29..31, ...)` on `2028-02-28` vs `2028-02-29`.
- **Expected Result:** `2028-02-28` returns `false` for `29, 30, 31`; `2028-02-29` returns `true` for `29, 30, 31`.

#### `TC-SCH-11`: `isBillingDayMatch` 30-Day Month Clamping (`2026-04-30` Clamps `30, 31` Only)
- **Traces To:** `.requirements/SCHEDULER.md` §5.2
- **Priority / Type:** P1 / Unit
- **Steps:** Test `30` & `31` on `2026-04-30` and `2026-04-29`.
- **Expected Result:** `2026-04-30` matches `30` & `31`; `2026-04-29` does NOT match `30` or `31`.

#### `TC-SCH-12`: `isBillingDayMatch` Never Clamps on Non-Last Day of 31-Day Month
- **Traces To:** `.requirements/SCHEDULER.md` §5.2
- **Priority / Type:** P2 / Unit
- **Steps:** Test `isBillingDayMatch(31, new Date('2026-12-25'))`.
- **Expected Result:** Returns `false`.

#### `TC-SCH-13`: Reminder `H-X` Cross-Month Clamping (`2026-02-25` + `daysBefore: 3` -> Matches `billingCycleDay: 31`)
- **Traces To:** `GAP-SCH-03`, `FT-SCH-01`
- **Priority / Type:** P1 / Unit
- **Steps:** Run `runReminderBatch('2026-02-25')` when Dimas has `daysBefore: 3` and Netflix `billingCycleDay: 31`.
- **Expected Result:** Target due date `2026-02-28` matches Netflix (`31`), dispatching reminder cleanly.

#### `TC-SCH-14`: Reminder `H-X` Cross-Year Rollover (`2026-12-29` + `daysBefore: 3` -> `2027-01-01`)
- **Traces To:** `GAP-SCH-03`
- **Priority / Type:** P2 / Unit
- **Steps:** Mandate with `billingCycleDay: 1`, `daysBefore: 3`; run `runReminderBatch('2026-12-29')`.
- **Expected Result:** Matches due day `1` on `2027-01-01` and dispatches reminder with `dedupKey: reminder:m{id}:2026-12-29`.

#### `TC-SCH-15`: `daysBefore = 0` Dispatches Same-Day Morning (`05:00 WIB`) Reminder on `billingCycleDay`
- **Traces To:** `FT-SCH-01`, `FT-NTF-01`
- **Priority / Type:** P1 / Unit
- **Steps:** Customer preference `daysBefore: 0`; run `runReminderBatch('2026-12-25')` for Spotify due day `25`.
- **Expected Result:** Reminder dispatched on `2026-12-25` with `metadata.daysBefore === 0`.

#### `TC-SCH-16`: `buildMonthlyIdempotencyKey` Produces Exact `subsync-m{id}-{YYYY-MM}` Format (`<= 64` chars)
- **Traces To:** `FT-SCH-03`, `.requirements/SCHEDULER.md` §5.3
- **Priority / Type:** P0 / Unit
- **Steps:** Build key for `mandateId: 7`, `targetDate: '2026-02-28'` and `'2026-12-25'`.
- **Expected Result:** Returns `'subsync-m7-2026-02'` and `'subsync-m7-2026-12'`, length `<= 64`.

---

### Suite 3 — Reminder Batch Unit Deep-Dive (`TC-SCH-17` to `TC-SCH-23`)

#### `TC-SCH-17`: Customer Without `NOTIFICATION_PREFERENCES` Row Uses Default `H-3` Safely (`GAP-SCH-04`)
- **Traces To:** `GAP-SCH-04`
- **Priority / Type:** P1 / Unit
- **Steps:** User `5` has `0` preference rows and Spotify due day `25`; run `runReminderBatch('2026-12-22')`.
- **Expected Result:** Matched and sent using default `daysBefore: 3`.

#### `TC-SCH-18`: Reminder Batch Respects `alertOnPriceHike: false` Even When Inquiry Exceeds `+30%`
- **Traces To:** `FT-NTF-03`
- **Priority / Type:** P1 / Unit
- **Steps:** Set Ratna `alertOnPriceHike = false`, inquiry `+30%`, run `runReminderBatch('2026-12-22')`.
- **Expected Result:** Reminder sent (`MANDATE_REMINDER`), `priceHikeDetected: false`, `priceHikeWarnings === 0`.

#### `TC-SCH-19`: Reminder Batch Flags `balanceSufficient: false` When Balance < `amount + bniFee`
- **Traces To:** `FT-SCH-01`
- **Priority / Type:** P1 / Unit
- **Steps:** Run `runReminderBatch('2026-12-22')` for `LowBal` (`"10000.00"` vs `"56490.00"`).
- **Expected Result:** Reminder metadata has `flags.balanceSufficient === false`.

#### `TC-SCH-20`: Re-Running `runReminderBatch` Twice on Same Date Deduplicates Zero Extra Rows (`GAP-SCH-05`)
- **Traces To:** `GAP-SCH-05`, `FT-SCH-01`
- **Priority / Type:** P0 / Unit
- **Steps:** Invoke `runReminderBatch('2026-12-22')` twice sequentially.
- **Expected Result:** Second run creates `0` new `NOTIFICATIONS` rows, triggers `0` new Expo pushes, and `failures === 0`.

#### `TC-SCH-21`: Reminder Batch Ignores `PAUSED` / `TERMINATED` Mandates and `MAINTENANCE` Billers
- **Traces To:** `.requirements/SCHEDULER.md` §1
- **Priority / Type:** P1 / Unit
- **Steps:** Run reminder batch on `2026-12-22` with `PAUSED` and `MAINTENANCE` mandates due day `25`.
- **Expected Result:** `0` reminders generated for paused mandates or maintenance billers.

#### `TC-SCH-22`: Single `DYNAMIC` Inquiry Error Increments `failures` Without Aborting Remaining Mandates
- **Traces To:** Resilience
- **Priority / Type:** P1 / Unit
- **Steps:** Mock `directApiClient.inquiryBill` to fail with `504` on `PLN_POST` while Spotify succeeds; run `runReminderBatch('2026-12-22')`.
- **Expected Result:** Batch resolves cleanly; Spotify reminder still sent; `failures === 1`.

#### `TC-SCH-23`: Reminder Batch on Date With `0` Matched Mandates Returns Clean Zero Summary
- **Traces To:** Edge Case
- **Priority / Type:** P2 / Unit
- **Steps:** Run `runReminderBatch('2026-12-03')` when no mandates are due `H-X` from `2026-12-03`.
- **Expected Result:** `{ matchedMandates: 0, notificationsSent: 0, skippedSilentMode: 0, priceHikeWarnings: 0, failures: 0 }`.

---

### Suite 4 — Day-H Auto-Debit Runner & Lock Guards (`TC-SCH-24` to `TC-SCH-31`)

#### `TC-SCH-24`: Day-H Runner Skips `INACTIVE` Biller Cleanly
- **Traces To:** `FT-BIL-03`, `.requirements/SCHEDULER.md` §5.4
- **Priority / Type:** P1 / Unit
- **Steps:** Mandate due day `25` has `INACTIVE` biller; run `runDailyDebitBatch('2026-12-25')`.
- **Expected Result:** Skipped without debit or `TRANSACTION_LOGS` entry.

#### `TC-SCH-25`: Day-H Runner Filters Out `PAUSED`, `TERMINATED`, and `isBiometricVerified = false` Mandates
- **Traces To:** `.requirements/SCHEDULER.md` §5.4
- **Priority / Type:** P0 / Unit
- **Steps:** Mandates due day `25` with `PAUSED` / `isBiometricVerified: false`.
- **Expected Result:** Not debited (`0` calls to `executeMandateDebit`).

#### `TC-SCH-26`: Day-H Runner Skips `DORMANT` / `BLOCKED` Customer Accounts
- **Traces To:** `.requirements/SCHEDULER.md` §5.4
- **Priority / Type:** P1 / Unit
- **Steps:** Mandate due day `25` linked to `DORMANT` account (`"1000000.00"`).
- **Expected Result:** Skipped before calling `executeMandateDebit`; dormant balance untouched.

#### `TC-SCH-27`: Mixed Day-H Batch Accurately Tallies `succeeded`, `failed`, `queuedForRetry`, Volume & Fees
- **Traces To:** `FT-SCH-02`, `.requirements/SCHEDULER.md` §4.2
- **Priority / Type:** P0 / Unit
- **Steps:** Batch with 3 eligible mandates on day `25`: Spotify (`SUCCESS` `54990.00 + 1500.00`), LowBal (`FAILED`), PLN (`504` -> `RETRY_QUEUE`).
- **Expected Result:**
  - `eligibleMandates === 3`, `succeeded === 1`, `failed === 1`, `queuedForRetry === 1`.
  - `totalVolumeSettled === '54990.00'`, `totalBniFeeCollected === '1500.00'` (only `SUCCESS` summed!).

#### `TC-SCH-28`: Day-H Batch Executes `DYNAMIC` Biller via `inquiryBill` + `chargeBill` Without Biometric Prompt
- **Traces To:** `FT-SCH-02`
- **Priority / Type:** P1 / Unit
- **Steps:** Run Day-H debit when `PLN_POST` inquiry returns `"1850000.00"`.
- **Expected Result:** Debits `"1852500.00"` (`1850000.00 + 2500.00`), updates `lastDetectedAmount`.

#### `TC-SCH-29`: Day-H Batch With Zero Eligible Mandates Returns `"0.00"` Totals
- **Traces To:** Edge Case
- **Priority / Type:** P2 / Unit
- **Steps:** Run `runDailyDebitBatch('2026-12-03')`.
- **Expected Result:** `{ eligibleMandates: 0, succeeded: 0, failed: 0, queuedForRetry: 0, skippedAlreadySettled: 0, totalVolumeSettled: '0.00', totalBniFeeCollected: '0.00' }`.

#### `TC-SCH-30`: Day-H Batch Dispatches `OPERATIONS` Batch Summary/Alert to Active `ADMIN_OPS`
- **Traces To:** `.requirements/SCHEDULER.md` §1
- **Priority / Type:** P1 / Unit
- **Steps:** Run batch with a failure / `RETRY_QUEUE` item; inspect `NOTIFICATIONS` for `adminId: budiOps.adminId`.
- **Expected Result:** Active `ADMIN_OPS` receives `OPERATIONS` notification (`RETRY_QUEUE_ALERT` or `BATCH_SUMMARY`); `SUSPENDED` admin excluded.

#### `TC-SCH-31`: In-Process `activeLocks` Rejects Concurrent Same Job (`409 JOB_ALREADY_RUNNING`), Allows Independent Job & Always Unlocks in `finally`
- **Traces To:** `GAP-SCH-06`, `.requirements/SCHEDULER.md` §5.4
- **Priority / Type:** P0 / Unit
- **Steps:**
  1. Launch slow `runDailyDebitBatch` and concurrently trigger a second `runDailyDebitBatch`.
  2. Concurrently run `runReminderBatch` while `DAILY_AUTO_DEBIT` is locked.
  3. Force internal error in debit batch, then re-run cleanly.
- **Expected Result:**
  - Step 1 second call rejects with `409` (`JOB_ALREADY_RUNNING`).
  - Step 2 succeeds (`DAILY_REMINDERS` independent of `DAILY_AUTO_DEBIT`).
  - Step 3 `finally` unlocks `'DAILY_AUTO_DEBIT'` so retry succeeds.

---

### Suite 5 — Scheduler HTTP Integration (`TC-SCH-32` to `TC-SCH-37`)

#### `TC-SCH-32`: `POST /run-reminders` & `POST /run-debits` Accept Optional Empty Body `{}` (Defaults to Today WIB)
- **Traces To:** `.requirements/SCHEDULER.md` §4.1–4.2
- **Priority / Type:** P1 / Integration
- **Steps:** Send `POST /api/v1/admin/scheduler/run-reminders` and `/run-debits` with no body (`ADMIN_OPS`).
- **Expected Result:** Both return `200 OK` with valid `businessDateWib` (`YYYY-MM-DD`).

#### `TC-SCH-33`: `POST /run-reminders` & `POST /run-debits` Reject Malformed & Impossible `targetDate` (`2026-02-30` -> `400`)
- **Traces To:** `GAP-SCH-02`
- **Priority / Type:** P0 / Integration
- **Steps:** Send `{ targetDate: '25-12-2026' }`, `{ targetDate: '2026-02-30' }`, and `{ targetDate: '2026-13-01' }`.
- **Expected Result:** All return `400 VALIDATION_ERROR`.

#### `TC-SCH-34`: `SUPER_ADMIN` Authorized on `/status`, `/run-reminders`, and `/run-debits` (`200 OK`)
- **Traces To:** `RBAC`
- **Priority / Type:** P1 / Integration
- **Steps:** Call all 3 endpoints with `rakaSuperToken`.
- **Expected Result:** All 3 return `200 OK`.

#### `TC-SCH-35`: `CUSTOMER` Blocked (`403`) on `/status` & `/run-reminders`; `ADMIN_BIZ` Allowed `/status` (`200`) Only
- **Traces To:** `RBAC`, `.requirements/SCHEDULER.md` §4
- **Priority / Type:** P0 / Integration
- **Steps:** Call `/status` & `/run-reminders` with `CUSTOMER` and `ADMIN_BIZ`.
- **Expected Result:** `CUSTOMER` gets `403` on both; `ADMIN_BIZ` gets `200` on `/status` and `403` on `/run-reminders`.

#### `TC-SCH-36`: `GET /admin/scheduler/status` Reflects `lastRuns` Summaries After Triggering Jobs
- **Traces To:** `GAP-SCH-01`
- **Priority / Type:** P1 / Integration
- **Steps:** Trigger `/run-reminders` (`2026-12-22`) and `/run-debits` (`2026-12-25`), then call `GET /status`.
- **Expected Result:** `status.lastRuns` contains populated summaries matching the executed runs.

#### `TC-SCH-37`: Unauthenticated Requests Return `401 UNAUTHORIZED` Across All 3 Scheduler Routes
- **Traces To:** `Auth`
- **Priority / Type:** P0 / Integration
- **Steps:** Call `GET /status`, `POST /run-reminders`, `POST /run-debits` without JWT.
- **Expected Result:** All return `401 UNAUTHORIZED`.

---

### Suite 6 — Cron Safety, Error Envelopes & Postman Parity (`TC-SCH-38` to `TC-SCH-40`)

#### `TC-SCH-38`: Cron Registration Safety Guard Skips `node-cron` Under `NODE_ENV=test` / `SCHEDULER_ENABLED=false`
- **Traces To:** `GAP-SCH-07`, `.requirements/SCHEDULER.md` §5.4
- **Priority / Type:** P0 / Unit
- **Steps:** Call `registerCronJobs()` (if exported) with `NODE_ENV='test'` and verify `cron.schedule` is NOT called; confirm `test/setup.ts` guards.
- **Expected Result:** Zero active cron handles scheduled in test environment.

#### `TC-SCH-39`: Standard Error Envelope & Zero Secret Leakage Across Scheduler Failures
- **Traces To:** `CODING_RULES.md` §6, §9
- **Priority / Type:** P0 / Unit + Integration
- **Steps:** Verify `401`, `403`, `400` responses include `x-request-id` and standard `{ success: false, error }` without SQL/secret strings.
- **Expected Result:** Clean structured error envelopes.

#### `TC-SCH-40`: Postman `Scheduler` Folder Parity (All 3 Requests, Variables & Zero Secrets)
- **Traces To:** `CODING_RULES.md` §10.1
- **Priority / Type:** P0 / Unit + Spec Parity
- **Steps:** Parse `postman/wondr-subsync.postman_collection.json` & `environment.json`, check `Scheduler` folder (`status`, `run-reminders`, `run-debits`), test scripts, and `{{targetDate}}`.
- **Expected Result:** `3` requests with scripts, valid JSON, zero hardcoded secrets.

---

## 6. Automation Blueprint

| File | Purpose |
| :--- | :--- |
| [scheduler-test-helpers.ts](file:///c:/hacktiv8/alp/sc/core-be/test/helpers/scheduler-test-helpers.ts) | Deterministic scheduler fixtures built on `InMemoryTransactionsStore` & `createMockTransactionsDataSource` |
| [scheduler.service.test.ts](file:///c:/hacktiv8/alp/sc/core-be/test/unit/scheduler.service.test.ts) | Jest unit tests (`isBillingDayMatch`, `buildMonthlyIdempotencyKey`, `runReminderBatch`, `runDailyDebitBatch`, locks, cron safety, Postman parity) |
| [scheduler.integration.test.ts](file:///c:/hacktiv8/alp/sc/core-be/test/integration/scheduler.integration.test.ts) | Supertest HTTP tests for all 3 `/api/v1/admin/scheduler/*` endpoints against `src/app.ts` |
| [wondr-subsync.postman_collection.json](file:///c:/hacktiv8/alp/sc/core-be/postman/wondr-subsync.postman_collection.json) | `Scheduler` folder (3 requests with test scripts) |
| [wondr-subsync.postman_environment.json](file:///c:/hacktiv8/alp/sc/core-be/postman/wondr-subsync.postman_environment.json) | `targetDate` placeholder variable |
