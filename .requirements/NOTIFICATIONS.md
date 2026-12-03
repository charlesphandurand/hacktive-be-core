# FEATURE GUIDE: GENERAL NOTIFICATIONS HUB & SMART SUBSCRIPTION ALERTS (`NOTIFICATIONS`)

> **Module:** `MOD-05: General Notifications Hub & Smart Anomaly Alerts`  
> **Feature IDs:** `FT-NTF-01`, `FT-NTF-03` *(plus Inactivity Alert from User Journey & General Customer/Admin Notification Inbox)*  
> **Backlog IDs:** `PB-NTF-01`, `PB-NTF-02`  
> **Target Frontends:** `wondr by BNI` Mobile App (React Native) & `wondr SubSync Operations Portal` (React.js Web)

---

## 1. Feature Overview & Linked Requirements

The `notifications` module is architected in **two cleanly separated layers**:

### Layer A — General-Purpose Notification Core (Customers & Admins)
1. **Persistent Multi-Domain Inbox (`NOTIFICATIONS`):** Stores notification records for **both mobile customers (`USERS`) and internal web portal admins (`ADMIN_USERS`)** via an Exclusive Arc (`chk_ntf_owner`). Any module (`auth`, `subscriptions`, `transactions`, `billers`, `scheduler`, or future modules) can persist and dispatch alerts across categories (`SUBSCRIPTION`, `TRANSACTION`, `SECURITY`, `OPERATIONS`, `SYSTEM`, `PROMO`).
2. **Idempotent Internal Producer API (`NotificationsService.send` / `sendBulk`):** Provides a single reusable delivery pipeline with optional `dedupKey` idempotency (preventing duplicate alerts on scheduler re-runs or retries) and polymorphic deep-link references (`referenceType`, `referenceId`, `metadataJson`).
3. **Expo Push Notifications Delivery (`USER_DEVICE_TOKENS` + `lib/push-notifier.ts`):** Delivers lock-screen & background push notifications to **both Android (via FCM v1) and iOS (via APNs)** through one unified **Expo Push Service** HTTP API (`POST https://exp.host/--/api/v2/push/send`) using customer Expo Push Tokens (`ExponentPushToken[...]` / `ExpoPushToken[...]`), with `EXPO_PUSH_ENABLED=false` mock capture mode for deterministic local/automated tests.
4. **Admin Operational Alerts & Announcements:** Internal portal staff receive operational inbox alerts (e.g., batch debit failure spikes, `RETRY_QUEUE` escalations, biller maintenance) and authorized admins (`ADMIN_OPS`, `SUPER_ADMIN`) can dispatch targeted or broadcast announcements to customers or admins.

### Layer B — Subscription Early-Warning Preferences & Anomaly Helpers (MVP Scope)
5. **Customizable Early-Warning Setting (`FT-NTF-01`):** Customers configure their subscription reminder lead time (`daysBefore`: `0` to `14`, default `3` = `H-3`) or mute subscription reminders (`isEnabled = false` = Silent Auto-Debit) in `NOTIFICATION_PREFERENCES`.
6. **Price Hike Anomaly Detection (`FT-NTF-03`):** Evaluates whether a `DYNAMIC` biller's upcoming invoice exceeds `lastDetectedAmount` by **strictly more than 20%** (`> 20.00%`) using `decimal.js`, flagging the reminder if `alertOnPriceHike = true`.
7. **Zombie Subscription Inactivity Warning:** Flags mandates unused for `> 45` days (`isInactivityFlagged = true`) inside reminder payloads when `alertOnInactivity = true`, giving customers one-tap Pause/Cancel deep links.

> [!NOTE]
> **MVP Scope Alignment (`NOTIFICATION_PREFERENCES` vs `NOTIFICATIONS`):**
> - `NOTIFICATION_PREFERENCES` (`1:1` per customer, `UNIQUE(USER_ID)`) governs **subscription recurring reminder** settings (`daysBefore`, `isEnabled`, `alertOnPriceHike`, `alertOnInactivity`). Per-mandate overrides are deferred to Phase 2.
> - `NOTIFICATIONS` (`1:N` per customer or admin via Exclusive Arc) is **domain-agnostic** and stores all inbox/pushed notifications across the entire platform. Critical `SECURITY`, `TRANSACTION` (e-receipt/debit failure), `OPERATIONS`, and `SYSTEM` notifications are persisted regardless of Silent Auto-Debit mode.

---

## 2. Module File Structure

```text
src/notifications/
├── notifications.route.ts       # Customer (/api/v1/notifications, including /device-tokens) & Admin (/api/v1/admin/notifications) routers
├── notifications.controller.ts  # Request extraction -> NotificationsService -> sendSuccess / sendPaginated
├── notifications.service.ts     # Generic send/sendBulk, Device token registry, Customer & Admin inbox CRUD, Preferences CRUD, Price Hike & Reminder helpers
└── notifications.model.ts       # TypeORM NotificationEntity, NotificationPreferenceEntity, UserDeviceTokenEntity, Zod schemas, DTOs
```

Shared utilities used:
- `lib/money.ts` (`decimal.js` for exact `> 20%` price hike math and upcoming balance preview)
- `lib/push-notifier.ts` (Expo Push Service adapter for Android FCM / iOS APNs + mock capture when `EXPO_PUSH_ENABLED=false`)

---

## 3. Database Entities & Constraints Involved

### 3.1 Table: `NOTIFICATIONS` (General-Purpose Customer & Admin Inbox)
| Column | Oracle Type | Transformer / Constraint | Notes |
| :--- | :--- | :--- | :--- |
| `NOTIFICATION_ID` | `NUMBER(10)` | `PK`, `IDENTITY` | Surrogate ID |
| `USER_ID` | `NUMBER(10)` | `NULL`, `FK -> USERS(USER_ID)` | Customer recipient (`NULL` for admin alerts) |
| `ADMIN_ID` | `NUMBER(10)` | `NULL`, `FK -> ADMIN_USERS(ADMIN_ID)` | Admin recipient (`NULL` for customer alerts) |
| `CATEGORY` | `VARCHAR2(30)` | `CHECK (IN ('SUBSCRIPTION','TRANSACTION','SECURITY','OPERATIONS','SYSTEM','PROMO'))` | Inbox filter category |
| `EVENT_TYPE` | `VARCHAR2(50)` | `NOT NULL` | Extensible uppercase code (e.g., `MANDATE_REMINDER`, `DEBIT_SUCCESS`, `RETRY_QUEUE_ALERT`, `SYSTEM_ANNOUNCEMENT`) |
| `TITLE` | `VARCHAR2(150)` | `NOT NULL` | Display title |
| `BODY` | `VARCHAR2(500)` | `NOT NULL` | Display message |
| `REFERENCE_TYPE` | `VARCHAR2(30)` | `NULL` | Polymorphic entity (`MANDATE`, `TRANSACTION`, `BILLER`, `ACCOUNT`) |
| `REFERENCE_ID` | `VARCHAR2(64)` | `NULL` | Polymorphic ID for deep links |
| `METADATA_JSON` | `CLOB` | `NULL` | JSON-encoded metadata (actions, amounts, flags, deep link) |
| `CHANNEL` | `VARCHAR2(20)` | `DEFAULT 'BOTH'`, `CHECK (IN ('IN_APP','PUSH','BOTH'))` | Delivery channel |
| `DELIVERY_STATUS` | `VARCHAR2(20)` | `DEFAULT 'SENT'`, `CHECK (IN ('PENDING','SENT','FAILED','SKIPPED'))` | Outbound delivery state |
| `IS_READ` | `CHAR(1)` | `oracleBooleanTransformer`, `DEFAULT 'N'`, `CHECK ('Y','N')` | Read state |
| `READ_AT` | `TIMESTAMP` | `NULL` | Timestamp when marked read |
| `DEDUP_KEY` | `VARCHAR2(100)` | `UNIQUE`, `NULL` | Optional idempotency key (multiple `NULL`s allowed in Oracle) |
| `CREATED_AT` | `TIMESTAMP` | `DEFAULT SYSTIMESTAMP` | Creation timestamp |

- **Exclusive Arc Constraint (`chk_ntf_owner`):** `(user_id IS NOT NULL AND admin_id IS NULL) OR (user_id IS NULL AND admin_id IS NOT NULL)`.

### 3.2 Table: `NOTIFICATION_PREFERENCES` (Customer Subscription Reminder Settings)
| Column | Oracle Type | Transformer / Constraint | Notes |
| :--- | :--- | :--- | :--- |
| `PREF_ID` | `NUMBER(10)` | `PK`, `IDENTITY` | Surrogate ID |
| `USER_ID` | `NUMBER(10)` | `UNIQUE`, `FK -> USERS(USER_ID)` | 1:1 per customer |
| `DAYS_BEFORE` | `NUMBER(2)` | `DEFAULT 3`, `CHECK (days_before BETWEEN 0 AND 14)` | `0` = Day-H, `1..14` = `H-X` |
| `IS_ENABLED` | `CHAR(1)` | `oracleBooleanTransformer`, `DEFAULT 'Y'`, `CHECK ('Y','N')` | `false` = Silent Auto-Debit / Mute |
| `ALERT_ON_PRICE_HIKE` | `CHAR(1)` | `oracleBooleanTransformer`, `DEFAULT 'Y'`, `CHECK ('Y','N')` | Price hike alert opt-in |
| `ALERT_ON_INACTIVITY` | `CHAR(1)` | `oracleBooleanTransformer`, `DEFAULT 'Y'`, `CHECK ('Y','N')` | Zombie sub alert opt-in |
| `UPDATED_AT` | `TIMESTAMP` | `DEFAULT SYSTIMESTAMP` | Updated on every `PUT` |

### 3.3 Table: `USER_DEVICE_TOKENS` (Expo Push Tokens for Android & iOS)
| Column | Oracle Type | Transformer / Constraint | Notes |
| :--- | :--- | :--- | :--- |
| `DEVICE_TOKEN_ID` | `NUMBER(10)` | `PK`, `IDENTITY` | Surrogate ID |
| `USER_ID` | `NUMBER(10)` | `NOT NULL`, `FK -> USERS(USER_ID)` | Owning mobile customer |
| `DEVICE_ID` | `VARCHAR2(100)` | `NOT NULL` | Client hardware/app installation identifier |
| `EXPO_PUSH_TOKEN` | `VARCHAR2(255)` | `UNIQUE`, `NOT NULL` | Expo Push Token (`ExponentPushToken[...]` / `ExpoPushToken[...]`) |
| `PLATFORM` | `VARCHAR2(10)` | `NOT NULL`, `CHECK (platform IN ('ANDROID', 'IOS'))` | Mobile OS platform |
| `DEVICE_NAME` | `VARCHAR2(100)` | `NULL` | Optional friendly device label |
| `IS_ACTIVE` | `CHAR(1)` | `oracleBooleanTransformer`, `DEFAULT 'Y'`, `CHECK ('Y','N')` | `'N'` on logout or auto-deactivated on Expo `DeviceNotRegistered` |
| `LAST_USED_AT` | `TIMESTAMP` | `NULL` | Last registration refresh or successful push delivery |
| `CREATED_AT` | `TIMESTAMP` | `DEFAULT SYSTIMESTAMP` | Creation timestamp |
| `UPDATED_AT` | `TIMESTAMP` | `DEFAULT SYSTIMESTAMP` | Updated on upsert or deactivation |

---

## 4. API Endpoints Specification

### 4.1 Customer Routes (`/api/v1/notifications` — `authenticate` + `requireCustomer`)
*(Canonical prefix covering Journey Map `/api/v1/users/notif-preferences` plus general customer inbox)*

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/notifications` | `CUSTOMER` | Paginated customer inbox (`?category=&isRead=&page=&limit=`) + `unreadCount` |
| `GET` | `/api/v1/notifications/:notificationId` | `CUSTOMER` | Fetch a single notification owned by the authenticated customer |
| `PATCH` | `/api/v1/notifications/:notificationId/read` | `CUSTOMER` | Mark a single owned notification as read (`isRead: true`, sets `readAt`) |
| `PATCH` | `/api/v1/notifications/read-all` | `CUSTOMER` | Mark all unread notifications for the customer as read (optional body `{ category }`) |
| `GET` | `/api/v1/notifications/preferences` | `CUSTOMER` | Fetch customer's subscription reminder & anomaly preferences (auto-provisions default `H-3` if missing) |
| `PUT` | `/api/v1/notifications/preferences` | `CUSTOMER` | Update `daysBefore`, `isEnabled`, `alertOnPriceHike`, `alertOnInactivity` (`FT-NTF-01`) |
| `GET` | `/api/v1/notifications/upcoming-preview` | `CUSTOMER` | Live preview of upcoming subscription reminders, price-hike flags, inactivity warnings, and balance sufficiency |
| `PUT` | `/api/v1/notifications/device-tokens` | `CUSTOMER` | Register or refresh an Expo Push Token (`ANDROID` \| `IOS`) for the authenticated customer |
| `GET` | `/api/v1/notifications/device-tokens` | `CUSTOMER` | List active registered Expo device push tokens for the authenticated customer |
| `DELETE` | `/api/v1/notifications/device-tokens/:deviceTokenId` | `CUSTOMER` | Soft-deactivate (`isActive = false`) an owned device push token (called on mobile logout) |

### 4.2 Admin Routes (`/api/v1/admin/notifications` — `authenticate` + `requireAdmin`)

| Method | Path | Allowed Roles | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/admin/notifications` | `ADMIN_OPS`, `ADMIN_BIZ`, `SUPER_ADMIN` | Paginated inbox for the authenticated admin (`?category=&isRead=&page=&limit=`) + `unreadCount` |
| `GET` | `/api/v1/admin/notifications/:notificationId` | `ADMIN_OPS`, `ADMIN_BIZ`, `SUPER_ADMIN` | Fetch a single notification owned by the authenticated admin |
| `PATCH` | `/api/v1/admin/notifications/:notificationId/read` | `ADMIN_OPS`, `ADMIN_BIZ`, `SUPER_ADMIN` | Mark a single owned admin notification as read |
| `PATCH` | `/api/v1/admin/notifications/read-all` | `ADMIN_OPS`, `ADMIN_BIZ`, `SUPER_ADMIN` | Mark all unread notifications for the authenticated admin as read (optional body `{ category }`) |
| `POST` | `/api/v1/admin/notifications/send` | `ADMIN_OPS`, `SUPER_ADMIN` | Dispatch a general-purpose notification to a specific customer, a specific admin, or broadcast to all active customers/admins |

> [!IMPORTANT]
> **Route Ordering in Express:** Define static paths (`/preferences`, `/upcoming-preview`, `/device-tokens`, `/read-all`, `/send`) **before** parameterized `/:notificationId` routes so Express never treats `"preferences"`, `"device-tokens"`, or `"read-all"` as a `:notificationId`.

### 4.3 Key Request & Response Contracts

#### `GET /api/v1/notifications` & `GET /api/v1/admin/notifications` (`200 OK`)
- **Query Params (Zod):**
  - `category`: optional enum (`SUBSCRIPTION | TRANSACTION | SECURITY | OPERATIONS | SYSTEM | PROMO`)
  - `isRead`: optional `'true' | 'false'`
  - `page`: optional int >= 1 (default `1`)
  - `limit`: optional int `1..50` (default `20`)
- **Response:**
  ```json
  {
    "success": true,
    "message": "Notifications retrieved",
    "data": {
      "unreadCount": 2,
      "items": [
        {
          "notificationId": 1,
          "category": "SUBSCRIPTION",
          "eventType": "MANDATE_REMINDER",
          "title": "Upcoming Auto-Debit: Netflix Standard",
          "body": "Rp 186.000 will be debited in 3 days. Warning: unused for 50 days.",
          "referenceType": "MANDATE",
          "referenceId": "2",
          "metadata": {
            "estimatedAmount": "186000.00",
            "bniFee": "2000.00",
            "totalEstimated": "188000.00",
            "actions": ["PAUSE_MANDATE", "CANCEL_MANDATE"]
          },
          "channel": "BOTH",
          "deliveryStatus": "SENT",
          "isRead": false,
          "readAt": null,
          "createdAt": "2026-12-01T05:00:01.000Z"
        }
      ]
    },
    "meta": { "page": 1, "limit": 20, "total": 5, "totalPages": 1 }
  }
  ```

#### `POST /api/v1/admin/notifications/send` (`201 Created`)
- **Request Body (Zod):**
  ```ts
  z.object({
    targetType: z.enum(['CUSTOMER', 'ADMIN', 'ALL_CUSTOMERS', 'ALL_ADMINS']),
    userId: z.number().int().positive().optional(),  // required when targetType === 'CUSTOMER'
    adminId: z.number().int().positive().optional(), // required when targetType === 'ADMIN'
    category: z.enum(['SUBSCRIPTION', 'TRANSACTION', 'SECURITY', 'OPERATIONS', 'SYSTEM', 'PROMO']),
    eventType: z.string().trim().min(2).max(50).regex(/^[A-Z0-9_]+$/),
    title: z.string().trim().min(1).max(150),
    body: z.string().trim().min(1).max(500),
    referenceType: z.string().trim().max(30).optional(),
    referenceId: z.string().trim().max(64).optional(),
    metadata: z.record(z.unknown()).optional(),
    channel: z.enum(['IN_APP', 'PUSH', 'BOTH']).default('BOTH'),
    dedupKey: z.string().trim().min(1).max(100).optional(),
  })
  ```
- **Rules:**
  - Validate recipient existence (`404 NOT_FOUND` if targeted `userId` or `adminId` does not exist).
  - For `ALL_CUSTOMERS` / `ALL_ADMINS`, query active recipients (`status = 'ACTIVE'`) and persist + dispatch in batch. (When broadcasting, append recipient ID to `dedupKey` if provided, e.g., `${dedupKey}:u${userId}` or `${dedupKey}:a${adminId}`.)
  - For admin recipients (`ADMIN` / `ALL_ADMINS`), default/clamp channel to `'IN_APP'` (web portal inbox).

#### `GET /api/v1/notifications/preferences` (`200 OK`)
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

#### `PUT /api/v1/notifications/preferences` (`200 OK`)
- **Request Body (Zod):**
  ```ts
  z.object({
    daysBefore: z.number().int().min(0).max(14),
    isEnabled: z.boolean(),
    alertOnPriceHike: z.boolean(),
    alertOnInactivity: z.boolean(),
  })
  ```
- **Flow:** Upsert `NOTIFICATION_PREFERENCES` for `req.auth.sub`, update `updatedAt`, return updated DTO. Reject `daysBefore < 0`, `daysBefore > 14`, or non-integer with `400 VALIDATION_ERROR`.

#### `PUT /api/v1/notifications/device-tokens` (`200 OK`)
- **Request Body (Zod):**
  ```ts
  z.object({
    deviceId: z.string().trim().min(3).max(100),
    expoPushToken: z
      .string()
      .trim()
      .regex(/^Expo(nent)?PushToken\[[A-Za-z0-9\-_]+\]$/, 'Invalid Expo Push Token format'),
    platform: z.enum(['ANDROID', 'IOS']),
    deviceName: z.string().trim().min(1).max(100).optional(),
  })
  ```
- **Upsert & Re-bind Rules:**
  1. First check by `expoPushToken`: if the token already exists (even if previously registered under another user on the same shared physical phone), re-bind `userId = req.auth.sub`, update `deviceId`, `platform`, `deviceName`, set `isActive = true`, and refresh `lastUsedAt` & `updatedAt`.
  2. Otherwise check by `(userId, deviceId)`: update `expoPushToken`, `platform`, `deviceName`, set `isActive = true`, refresh `lastUsedAt` & `updatedAt`.
  3. Otherwise insert a new `USER_DEVICE_TOKENS` row with `isActive = true`.
- **Success Response (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Device push token registered",
    "data": {
      "deviceTokenId": 1,
      "userId": 1,
      "deviceId": "device-ios-dimas-001",
      "expoPushToken": "ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]",
      "platform": "IOS",
      "deviceName": "iPhone 15",
      "isActive": true,
      "lastUsedAt": "2026-12-03T11:00:00.000Z"
    }
  }
  ```

---

## 5. Business Rules, Internal Producer API & Anomaly Logic

### 5.1 Generic Internal Producer (`NotificationsService.send`)
Any backend module (`auth`, `subscriptions`, `transactions`, `billers`, `scheduler`) dispatches notifications through:
```ts
send(input: SendNotificationInput): Promise<{ notification: NotificationDTO; deduplicated: boolean }>
```
Flow:
1. Validate Exclusive Arc: exactly one of `userId` or `adminId` must be provided.
2. **Idempotency (`dedupKey`):** If `dedupKey` is supplied and a matching row already exists in `NOTIFICATIONS`, return the existing notification with `deduplicated: true` without duplicating the row or re-sending push!
3. Insert row into `NOTIFICATIONS` (`isRead = false`, `metadataJson = metadata ? JSON.stringify(metadata) : null`).
4. If recipient is a customer (`userId`) and `channel` is `'PUSH'` or `'BOTH'`:
   1. Query all active `USER_DEVICE_TOKENS` where `userId = input.userId` and `isActive = true`.
   2. If **0 active device tokens** exist: keep the row in `NOTIFICATIONS` for the in-app inbox and set `deliveryStatus = 'SKIPPED'`.
   3. Compute current `unreadCount` for `userId` (used for iOS app icon `badge`) and map Android `channelId` from `category`:
      - `'SUBSCRIPTION'` -> `'subsync-alerts'`
      - `'TRANSACTION'` -> `'subsync-transactions'`
      - all other categories -> `'default'`
   4. Build Expo Push payloads (`to`, `title`, `body`, `sound: 'default'`, `priority: 'high'`, `channelId`, `badge`, and `data: { notificationId, category, eventType, referenceType, referenceId, metadata }`) and dispatch via `lib/push-notifier.ts` (`POST ${EXPO_PUSH_API_URL}`, chunked in batches of **<= 100 messages** per Expo API limit, optional `Authorization: Bearer ${EXPO_ACCESS_TOKEN}` header, and `EXPO_PUSH_ENABLED=false` mock capture mode for local/test).
   5. **Stale Token Auto-Cleanup:** If Expo returns ticket/receipt error `DeviceNotRegistered` for any token, automatically update `USER_DEVICE_TOKENS.is_active = 'N'` for that token so future sends skip it.
   6. Update `deliveryStatus` to `'SENT'` if at least one token succeeded (and refresh `lastUsedAt` on succeeded tokens), or `'FAILED'` if all attempts failed (never fail/rollback the parent financial transaction if outbound push errors — log and persist `deliveryStatus = 'FAILED'`).
5. If `channel === 'IN_APP'` (including all admin portal alerts), persist with `deliveryStatus = 'SENT'` without calling Expo Push.

### 5.2 Price Hike Anomaly Detection (`evaluatePriceHike`)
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
3. `isPriceHike = Money.gt(currentAmount, thresholdAmount)` — i.e., **strictly greater than 20%** (`120000.00` on `100000.00` -> `false`; `120000.01` -> `true`).
4. Compute `increasePercent = Money.toFixed2(Money.percentIncrease(previousAmount, currentAmount))`.

### 5.3 Subscription Reminder Construction (`buildReminderPayload` & Dispatch)
When `SchedulerService` runs the `05:00 WIB` reminder job for a matched mandate:
1. Respect `NOTIFICATION_PREFERENCES.isEnabled`: if `false`, **skip** creating/sending the reminder (Silent Auto-Debit mode; Day-H debit still executes automatically).
2. Determine upcoming amount (`fixedAmount` if `FIXED`, or `directApiClient.inquiryBill` if `DYNAMIC`).
3. Check `isPriceHike` if `alertOnPriceHike === true`.
4. Check `mandate.isInactivityFlagged` if `alertOnInactivity === true`.
5. Check balance adequacy (`Money.gte(account.balance, totalEstimated)`) to include `"balanceSufficient": true | false`.
6. Persist & dispatch via `notificationsService.send(...)` with:
   - `userId`: `mandate.userId`
   - `category`: `'SUBSCRIPTION'`
   - `eventType`: `'MANDATE_REMINDER'` *(or `'PRICE_HIKE_ALERT'` when price hike is flagged)*
   - `referenceType`: `'MANDATE'`, `referenceId`: `String(mandate.mandateId)`
   - `channel`: `'BOTH'`
   - `dedupKey`: `reminder:m${mandate.mandateId}:${businessDateWib}` *(guarantees zero duplicate reminders if `run-reminders` is triggered twice on the same day!)*
   - `metadata`:
     ```json
     {
       "flags": {
         "priceHikeDetected": false,
         "inactivityFlagged": true,
         "balanceSufficient": true
       },
       "estimatedAmount": "186000.00",
       "bniFee": "2000.00",
       "totalEstimated": "188000.00",
       "daysBefore": 3,
       "actions": ["PAUSE_MANDATE", "CANCEL_MANDATE"]
     }
     ```

### 5.4 Cross-Module Notification Producers (Examples)
| Producer Module | Recipient | Category | `eventType` | Example `dedupKey` |
| :--- | :--- | :--- | :--- | :--- |
| `scheduler` (`05:00 WIB`) | Customer | `SUBSCRIPTION` | `MANDATE_REMINDER` / `PRICE_HIKE_ALERT` | `reminder:m{mandateId}:{YYYY-MM-DD}` |
| `transactions` (Day-H / Retry) | Customer | `TRANSACTION` | `DEBIT_SUCCESS` / `DEBIT_FAILED` | `tx:{transactionId}:{status}` |
| `transactions` / `scheduler` | Admin (`ADMIN_OPS`) | `OPERATIONS` | `RETRY_QUEUE_ALERT` / `BATCH_SUMMARY` | `ops:batch:{YYYY-MM-DD}:a{adminId}` |
| `auth` (Biometrics) | Customer | `SECURITY` | `BIOMETRIC_ENROLLED` / `BIOMETRIC_REVOKED` | `null` (event-driven) |
| `admin` (`/admin/notifications/send`) | Customer / Admin | `SYSTEM` / `PROMO` / `OPERATIONS` | Custom uppercase code | Optional |

---

## 6. Frontend Connection Guide

### Mobile App (`wondr by BNI` - React Native)
- **Notification Bell & Inbox Screen:**
  - Call `GET /api/v1/notifications?page=1&limit=20` to render `unreadCount` badge and categorized notification history (subscription alerts, e-receipts, security alerts, system announcements).
  - Tapping an item calls `PATCH /api/v1/notifications/:notificationId/read` and routes using `referenceType` + `referenceId` (e.g., `MANDATE` -> Mandate Detail, `TRANSACTION` -> E-Receipt).
  - "Mark all as read" calls `PATCH /api/v1/notifications/read-all`.
- **Subscription Notification Preferences Screen (`PB-NTF-02`):**
  - Fetch `GET /api/v1/notifications/preferences` on mount; save via `PUT /api/v1/notifications/preferences` (`daysBefore` `0..14`, `isEnabled` Silent Auto-Debit toggle, `alertOnPriceHike`, `alertOnInactivity`).
- **Actionable Push Notification Handling:** When Expo Push delivers a `SUBSCRIPTION` reminder with `inactivityFlagged: true` or `priceHikeDetected: true`, tapping **Pause** or **Cancel** navigates directly to the mandate detail or calls `PATCH /api/v1/subscriptions/:mandateId/status`.
- **Expo Push Setup (`expo-notifications` + `expo-device` for Android & iOS):**
  - After login on a physical device, request OS permissions (`Notifications.requestPermissionsAsync()`) and fetch the token via `Notifications.getExpoPushTokenAsync({ projectId })`.
  - Register the token with `PUT /api/v1/notifications/device-tokens` (`deviceId`, `expoPushToken`, `platform: Platform.OS === 'ios' ? 'IOS' : 'ANDROID'`, `deviceName`). Subscribe to `Notifications.addPushTokenListener` to re-sync rotated tokens, and call `DELETE /api/v1/notifications/device-tokens/:deviceTokenId` on logout.
  - **Android:** Create Android notification channels (`subsync-alerts`, `subsync-transactions`, `default`) via `Notifications.setNotificationChannelAsync(...)` with `AndroidImportance.HIGH`, and configure FCM v1 credentials (`google-services.json`) in Expo EAS.
  - **iOS:** Configure an APNs key (`.p8`) in Expo EAS; `badge` count syncs from `unreadCount` and `sound: 'default'` plays the system alert sound.

### Web Admin Portal (`wondr SubSync Operations Portal` - React.js)
- **Topbar Admin Notification Bell:**
  - Poll or fetch `GET /api/v1/admin/notifications?page=1&limit=20` to display operational alerts (`RETRY_QUEUE_ALERT`, `BATCH_SUMMARY`, `SYSTEM_ANNOUNCEMENT`) and `unreadCount`.
  - Mark read via `PATCH /api/v1/admin/notifications/:notificationId/read` or `PATCH /api/v1/admin/notifications/read-all`.
- **Send Notification / Announcement Form (`ADMIN_OPS`, `SUPER_ADMIN`):**
  - Submit `POST /api/v1/admin/notifications/send` to notify a specific customer/admin or broadcast system maintenance / promotional messages.

---

## 7. How to Test (`Jest` + `Supertest`)

### Test Files
- `test/unit/notifications.service.test.ts` — Exact `+20%` boundary math via `decimal.js`, silent mode suppression, inactivity + price hike flag composition, `send()` Exclusive Arc validation, `dedupKey` idempotency, push failure graceful persistence (`deliveryStatus = 'FAILED'`).
- `test/integration/notifications.integration.test.ts` — Customer inbox (`GET`, `GET /:id`, `PATCH /:id/read`, `PATCH /read-all`), Admin inbox & `POST /admin/notifications/send` (targeted + broadcast), `GET`/`PUT` preferences, Zod validation, cross-user & customer/admin RBAC isolation.

### Required Test Case Matrix

| Test ID | Traces To | Scenario | Expected Outcome |
| :--- | :--- | :--- | :--- |
| `TC-NTF-01` | `FT-NTF-01` | Customer calls `GET /api/v1/notifications/preferences` | `200 OK`, returns `daysBefore`, `isEnabled`, `alertOnPriceHike`, `alertOnInactivity` |
| `TC-NTF-02` | `FT-NTF-01` | Customer updates preferences (`daysBefore: 2, isEnabled: true`) via `PUT` | `200 OK`, persisted with updated `updatedAt` |
| `TC-NTF-03` | `FT-NTF-01` | Customer sets `isEnabled: false` (Silent Auto-Debit) | `200 OK`, reminder dispatcher skips subscription reminder while Day-H debit and critical inbox alerts remain unaffected |
| `TC-NTF-04` | `FT-NTF-01` | Customer submits `daysBefore: -1` or `daysBefore: 15` | `400 VALIDATION_ERROR` |
| `TC-NTF-05` | `FT-NTF-03` | `evaluatePriceHike("100000.00", "120000.00")` (exact 20%) vs `evaluatePriceHike("100000.00", "120000.01")` (>20%) | Exact `20.00%` returns `isPriceHike: false`; `120000.01` returns `isPriceHike: true` |
| `TC-NTF-06` | `FT-NTF-03` | `buildReminderPayload` when `alertOnPriceHike = false` despite +50% bill increase | `flags.priceHikeDetected` suppressed (`false`) |
| `TC-NTF-07` | `FT-NTF-01` | Admin token calls `PUT /api/v1/notifications/preferences` | `403 FORBIDDEN` |
| `TC-NTF-08` | General Inbox | Customer calls `GET /api/v1/notifications` with `?category=&isRead=` | `200 OK`, paginated owned items + accurate `unreadCount` |
| `TC-NTF-09` | General Inbox | Customer marks notification read via `PATCH /api/v1/notifications/:id/read` and `PATCH /read-all` | `200 OK`, `isRead: true`, `readAt` populated, `unreadCount` decremented |
| `TC-NTF-10` | Isolation | Customer A accesses/reads Customer B's notification or an Admin notification ID | `404 NOT_FOUND` (strict ownership + Exclusive Arc isolation) |
| `TC-NTF-11` | Idempotency | Calling `notificationsService.send()` twice with the same `dedupKey` | Second call returns existing notification with `deduplicated: true`; no duplicate DB row or duplicate push |
| `TC-NTF-12` | Admin Inbox | Admin (`ADMIN_OPS` / `ADMIN_BIZ` / `SUPER_ADMIN`) lists and marks own `/api/v1/admin/notifications` read | `200 OK`, returns only notifications owned by that `adminId` |
| `TC-NTF-13` | Admin Send | `ADMIN_OPS` sends targeted notification (`CUSTOMER`, `ADMIN`) and broadcast (`ALL_CUSTOMERS`, `ALL_ADMINS`) via `POST /api/v1/admin/notifications/send` | `201 Created`, rows persisted in `NOTIFICATIONS` for intended recipients |
| `TC-NTF-14` | RBAC | `CUSTOMER` or `ADMIN_BIZ` calls `POST /api/v1/admin/notifications/send`; `CUSTOMER` calls `GET /api/v1/admin/notifications` | `403 FORBIDDEN` |
| `TC-NTF-15` | Expo Push | Customer registers/updates valid Expo Push Token (`IOS` & `ANDROID`) via `PUT /api/v1/notifications/device-tokens` | `200 OK`, persisted & re-binds token cleanly if another user logs in on the same physical device |
| `TC-NTF-16` | Expo Validation | Customer sends invalid Expo token format (not matching `Expo(nent)PushToken[...]`) or invalid platform | `400 VALIDATION_ERROR` |
| `TC-NTF-17` | Token Lifecycle & RBAC | Customer lists (`GET`) and deactivates (`DELETE /:deviceTokenId`) own device token; cross-customer delete -> `404`; Admin calls `/device-tokens` -> `403` | `200 OK` for owner, `404 NOT_FOUND` cross-user, `403 FORBIDDEN` for admin |
| `TC-NTF-18` | Expo Dispatch | `NotificationsService.send()` dispatches to active Expo tokens with Android `channelId` & iOS `badge`; marks `SKIPPED` if 0 active tokens; deactivates tokens returning `DeviceNotRegistered` | Correct `deliveryStatus` (`SENT` / `SKIPPED` / `FAILED`) and stale token auto-deactivated (`isActive: false`) |
