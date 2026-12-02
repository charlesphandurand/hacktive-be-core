# FEATURE GUIDE: SMART NOTIFICATIONS & ANOMALY ALERTS (`NOTIFICATIONS`)

> **Module:** `MOD-05: Smart Notification & Anomaly Alert`  
> **Feature IDs:** `FT-NTF-01`, `FT-NTF-03` *(plus Inactivity Alert from User Journey)*  
> **Backlog IDs:** `PB-NTF-01`, `PB-NTF-02`  
> **Target Frontends:** `wondr by BNI` Mobile App (React Native)

---

## 1. Feature Overview & Linked Requirements

The `notifications` module empowers mobile customers to eliminate surprise auto-debits and notification fatigue while detecting billing anomalies before money leaves their account:
1. **Customizable Early-Warning Setting (`FT-NTF-01`):** Customers configure their preferred reminder lead time (`daysBefore`: `0` to `14`, default `3` = `H-3`) or mute reminders completely (`isEnabled = false` = Silent Auto-Debit).
2. **Price Hike Anomaly Detection (`FT-NTF-03`):** Evaluates whether a `DYNAMIC` biller's upcoming invoice exceeds `lastDetectedAmount` by **strictly more than 20%** (`> 20.00%`) using `decimal.js`, flagging the reminder if `alertOnPriceHike = true`.
3. **Zombie Subscription Inactivity Warning:** Flags mandates unused for `> 45` days (`isInactivityFlagged = true`) inside reminder payloads when `alertOnInactivity = true`, giving customers one-tap Pause/Cancel deep links.
4. **Push Notification Dispatcher Abstraction:** Builds structured FCM/APNS payloads via `lib/push-notifier.ts` invoked by `SchedulerService` at `05:00 WIB`.

> [!NOTE]
> **MVP Scope Alignment (`1:1` per User):** Per `DATABASE_SCHEMA.md`, `NOTIFICATION_PREFERENCES` has `UNIQUE(USER_ID)`. Every customer holds one global notification preference profile (`days_before`, `is_enabled`, `alert_on_price_hike`, `alert_on_inactivity`). Per-mandate overrides are deferred to Phase 2.

---

## 2. Module File Structure

```text
src/notifications/
├── notifications.route.ts       # /api/v1/notifications routes (CUSTOMER only)
├── notifications.controller.ts  # Request extraction -> NotificationsService -> sendSuccess()
├── notifications.service.ts     # Get/Upsert preferences, Price Hike evaluator, Alert payload builder
└── notifications.model.ts       # TypeORM NotificationPreferenceEntity, Zod schemas, Alert DTOs
```

Shared utilities used:
- `lib/money.ts` (`decimal.js` for exact `> 20%` price hike math and balance preview)
- `lib/push-notifier.ts` (outbound push notification interface + mock capture for tests)

---

## 3. Database Entities & Constraints Involved

### Table: `NOTIFICATION_PREFERENCES`
| Column | Oracle Type | Transformer / Constraint | Notes |
| :--- | :--- | :--- | :--- |
| `PREF_ID` | `NUMBER(10)` | `PK`, `IDENTITY` | Surrogate ID |
| `USER_ID` | `NUMBER(10)` | `UNIQUE`, `FK -> USERS(USER_ID)` | 1:1 per customer |
| `DAYS_BEFORE` | `NUMBER(2)` | `DEFAULT 3`, `CHECK (days_before BETWEEN 0 AND 14)` | `0` = Day-H, `1..14` = `H-X` |
| `IS_ENABLED` | `CHAR(1)` | `oracleBooleanTransformer`, `DEFAULT 'Y'`, `CHECK ('Y','N')` | `false` = Silent Auto-Debit / Mute |
| `ALERT_ON_PRICE_HIKE` | `CHAR(1)` | `oracleBooleanTransformer`, `DEFAULT 'Y'`, `CHECK ('Y','N')` | Price hike alert opt-in |
| `ALERT_ON_INACTIVITY` | `CHAR(1)` | `oracleBooleanTransformer`, `DEFAULT 'Y'`, `CHECK ('Y','N')` | Zombie sub alert opt-in |
| `UPDATED_AT` | `TIMESTAMP` | `DEFAULT SYSTIMESTAMP` | Updated on every `PUT` |

---

## 4. API Endpoints Specification

Base Prefix: `/api/v1/notifications` *(Canonical route for Journey Map `/api/v1/users/notif-preferences`)* — All routes require `authenticate` + `requireCustomer`.

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/notifications/preferences` | `CUSTOMER` | Fetch customer's reminder & anomaly preferences (auto-provisions default `H-3` if missing) |
| `PUT` | `/api/v1/notifications/preferences` | `CUSTOMER` | Update `daysBefore`, `isEnabled`, `alertOnPriceHike`, `alertOnInactivity` (`FT-NTF-01`) |
| `GET` | `/api/v1/notifications/upcoming-preview` | `CUSTOMER` | Preview upcoming reminders, price-hike flags, inactivity warnings, and balance sufficiency |

### 4.1 `GET /api/v1/notifications/preferences`
- **Success Response (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Notification preferences retrieved",
    "data": {
      "prefId": 1,
      "userId": 1,
      "daysBefore": 3,
      "isEnabled": true,
      "alertOnPriceHike": true,
      "alertOnInactivity": true,
      "updatedAt": "2026-12-01T01:00:00.000Z"
    }
  }
  ```

### 4.2 `PUT /api/v1/notifications/preferences`
- **Request Body (Zod):**
  ```ts
  z.object({
    daysBefore: z.number().int().min(0).max(14),
    isEnabled: z.boolean(),
    alertOnPriceHike: z.boolean(),
    alertOnInactivity: z.boolean(),
  })
  ```
- **Flow:**
  1. Upsert `NOTIFICATION_PREFERENCES` for `req.auth.sub`.
  2. Set `updatedAt = new Date()`.
  3. Return updated preference DTO (`200 OK`).
- **Errors:**
  - `400 VALIDATION_ERROR`: `daysBefore < 0`, `daysBefore > 14`, or non-integer `daysBefore`.

---

## 5. Business Rules & Anomaly Evaluation Logic

### 5.1 Price Hike Anomaly Detection (`evaluatePriceHike`)
Signature:
```ts
evaluatePriceHike(
  previousAmount: Decimal,
  currentAmount: Decimal
): { isPriceHike: boolean; increasePercent: string; thresholdAmount: string }
```
Rules (`decimal.js` ONLY):
1. If `Money.lte(previousAmount, 0)`, return `{ isPriceHike: false, increasePercent: '0.00', thresholdAmount: '0.00' }` (first-time baseline has no prior reference).
2. Compute `thresholdAmount = Money.mul(previousAmount, '1.20')` (exactly +20%).
3. `isPriceHike = Money.gt(currentAmount, thresholdAmount)` — i.e., **strictly greater than 20%** (e.g., previous `100000.00`, threshold `120000.00`; `120000.00` is `false`, `120000.01` or `125000.00` is `true`).
4. Compute `increasePercent = Money.toFixed2(Money.percentIncrease(previousAmount, currentAmount))`.

### 5.2 Reminder Message Construction (`buildReminderPayload`)
When `SchedulerService` runs the `05:00 WIB` reminder job for a matched mandate:
1. Respect `isEnabled`: if `false`, **skip** sending push notification (Silent Auto-Debit mode; Day-H debit still executes automatically).
2. Determine upcoming amount (`fixedAmount` if `FIXED`, or `directApiClient.inquiryBill` if `DYNAMIC`).
3. Check `isPriceHike` if `alertOnPriceHike === true`.
4. Check `mandate.isInactivityFlagged` if `alertOnInactivity === true`.
5. Check balance adequacy (`Money.gte(account.balance, totalEstimated)`) to include `"balanceSufficient": true | false`.
6. Dispatch via `pushNotifier.sendToUser(userId, payload)`:
   ```json
   {
     "type": "SUBSYNC_REMINDER",
     "userId": 1,
     "mandateId": 2,
     "title": "Upcoming Auto-Debit: Netflix Standard",
     "body": "Rp 186.000 will be debited in 3 days. Warning: unused for 50 days.",
     "flags": {
       "priceHikeDetected": false,
       "inactivityFlagged": true,
       "balanceSufficient": true
     },
     "data": {
       "estimatedAmount": "186000.00",
       "bniFee": "2000.00",
       "totalEstimated": "188000.00",
       "daysBefore": 3,
       "actions": ["PAUSE_MANDATE", "CANCEL_MANDATE"]
     }
   }
   ```

---

## 6. Frontend Connection Guide

### Mobile App (`wondr by BNI` - React Native)
- **Notification Preferences Screen (`PB-NTF-02`):**
  - Fetch `GET /api/v1/notifications/preferences` on mount.
  - Render slider / pill selector (`0` to `14` days, highlighting presets `H-7`, `H-3` default, `H-2`, `H-1`, `Day-H`), master toggle (`isEnabled` — "Silent Auto-Debit" when off), and switches for `alertOnPriceHike` & `alertOnInactivity`.
  - Save via `PUT /api/v1/notifications/preferences`.
- **Actionable Push Notification Handling:** When FCM/APNS delivers `SUBSYNC_REMINDER` with `inactivityFlagged: true` or `priceHikeDetected: true`, tapping **Pause** or **Cancel** navigates directly to the mandate detail or calls `PATCH /api/v1/subscriptions/:mandateId/status`.

---

## 7. How to Test (`Jest` + `Supertest`)

### Test Files
- `test/unit/notifications.service.test.ts` — Exact `+20%` boundary math via `decimal.js`, silent mode suppression, inactivity + price hike flag composition.
- `test/integration/notifications.integration.test.ts` — `GET`/`PUT` preferences, Zod range `0..14` checks, auth boundary.

### Required Test Case Matrix

| Test ID | Traces To | Scenario | Expected Outcome |
| :--- | :--- | :--- | :--- |
| `TC-NTF-01` | `FT-NTF-01` | Customer calls `GET /api/v1/notifications/preferences` | `200 OK`, returns `daysBefore`, `isEnabled`, `alertOnPriceHike`, `alertOnInactivity` |
| `TC-NTF-02` | `FT-NTF-01` | Customer updates preferences (`daysBefore: 2, isEnabled: true`) via `PUT` | `200 OK`, persisted with updated `updatedAt` |
| `TC-NTF-03` | `FT-NTF-01` | Customer sets `isEnabled: false` (Silent Auto-Debit) | `200 OK`, reminder dispatcher skips push notification while Day-H debit remains unaffected |
| `TC-NTF-04` | `FT-NTF-01` | Customer submits `daysBefore: -1` or `daysBefore: 15` | `400 VALIDATION_ERROR` |
| `TC-NTF-05` | `FT-NTF-03` | `evaluatePriceHike("100000.00", "120000.00")` (exact 20%) vs `evaluatePriceHike("100000.00", "120000.01")` (>20%) | Exact `20.00%` returns `isPriceHike: false`; `120000.01` returns `isPriceHike: true` |
| `TC-NTF-06` | `FT-NTF-03` | `buildReminderPayload` when `alertOnPriceHike = false` despite +50% bill increase | `flags.priceHikeDetected` suppressed (`false`) |
| `TC-NTF-07` | `FT-NTF-01` | Admin token calls `PUT /api/v1/notifications/preferences` | `403 FORBIDDEN` |
