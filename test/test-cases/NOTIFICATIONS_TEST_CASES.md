# QA Automation Test Case Specification — General Notifications Hub & Smart Subscription Alerts (`NOTIFICATIONS`)

> **Module:** `MOD-05: General Notifications Hub & Smart Anomaly Alerts`  
> **Feature IDs:** `FT-NTF-01`, `FT-NTF-03` *(plus Multi-Domain Customer & Admin Notification Inbox & Expo Push Delivery)*  
> **Backlog IDs:** `PB-NTF-01`, `PB-NTF-02`  
> **Service:** `wondr-subsync-core-be` (`/api/v1/notifications`, `/api/v1/admin/notifications`)  
> **Target Consumers:** `wondr by BNI` Mobile App (React Native + Expo Push) & `wondr SubSync Operations Portal` (React.js Web)  
> **Authoritative Sources:** `.requirements/NOTIFICATIONS.md`, `.requirements/CODING_RULES.md`, `src/notifications/notifications.model.ts`, `db/migrations/1733200000000-NotificationsAndDeviceTokens.ts`, `db/migrations/1733300000000-RemoveZombieInactivityTracking.ts`, `db/seeds/seed.ts`, `src/routes.ts`, `lib/money.ts`, `lib/middleware/error-handler.ts`, `test/setup.ts`

---

## 1. Document Control & QA Scope

### 1.1 Implementation Readiness & Schema Alignment Note
As of specification authoring, `src/notifications/notifications.model.ts` (`NotificationPreferenceEntity`, `NotificationEntity`, `UserDeviceTokenEntity`, plus `NOTIFICATION_CATEGORIES`, `NOTIFICATION_CHANNELS`, `NOTIFICATION_DELIVERY_STATUSES`, `DEVICE_PLATFORMS`), migrations `1733200000000` and `1733300000000`, and seed records exist in the repository. `src/notifications/notifications.route.ts`, `src/notifications/notifications.controller.ts`, `src/notifications/notifications.service.ts`, and `lib/push-notifier.ts` do not yet exist:
- `src/routes.ts` mounts a placeholder guard for customer notifications: `apiV1Router.use('/notifications', authenticate, requireCustomer, notImplementedHandler);` (returning `401` if unauthenticated, `403 FORBIDDEN` for Admin tokens, and `501 NOT_IMPLEMENTED` for authenticated customers).
- `/api/v1/admin/notifications` is not yet mounted (`404 NOT_FOUND` until implemented).
- Tests written from this specification follow strict TDD: `test/unit/notifications.service.test.ts` and `test/integration/notifications.integration.test.ts` validate the full target contract while `npm run typecheck` stays `0` errors.

> **Zombie Inactivity Scope Alignment:** Per migration `1733300000000-RemoveZombieInactivityTracking.ts`, `src/notifications/notifications.model.ts`, and `.requirements/NOTIFICATIONS.md`, legacy `alertOnInactivity` / `ALERT_ON_INACTIVITY` fields and Zombie Subscription alerts have been permanently **removed** from scope.

### 1.2 Endpoints & Internal Service Contracts in Scope

#### Customer Endpoints (`/api/v1/notifications` — `authenticate` + `requireCustomer`)
| # | Method | Path | Feature / Contract |
| :--- | :--- | :--- | :--- |
| 1 | `GET` | `/api/v1/notifications` | Paginated customer inbox (`?category=&isRead=&page=&limit=`) + `unreadCount` |
| 2 | `GET` | `/api/v1/notifications/preferences` | Fetch customer subscription reminder preferences (auto-provisions `H-3` defaults if missing) |
| 3 | `PUT` | `/api/v1/notifications/preferences` | Update `daysBefore` (`0..14`), `isEnabled`, `alertOnPriceHike` (`FT-NTF-01`) |
| 4 | `GET` | `/api/v1/notifications/upcoming-preview` | Live preview of upcoming reminders, price-hike flags, and balance sufficiency |
| 5 | `PUT` | `/api/v1/notifications/device-tokens` | Register, refresh, or cross-user re-bind an Expo Push Token (`ANDROID` \| `IOS`) |
| 6 | `GET` | `/api/v1/notifications/device-tokens` | List active (`isActive: true`) registered device push tokens for authenticated customer |
| 7 | `DELETE` | `/api/v1/notifications/device-tokens/:deviceTokenId` | Soft-deactivate (`isActive = false`) an owned device push token |
| 8 | `PATCH` | `/api/v1/notifications/read-all` | Mark all unread customer notifications as read (optional body `{ category }`) |
| 9 | `GET` | `/api/v1/notifications/:notificationId` | Fetch single owned customer notification (`404` if other customer or admin row) |
| 10 | `PATCH` | `/api/v1/notifications/:notificationId/read` | Mark single owned customer notification as read (`isRead: true`, sets `readAt`) |

#### Admin Endpoints (`/api/v1/admin/notifications` — `authenticate` + `requireAdmin`)
| # | Method | Path | Allowed Roles | Feature / Contract |
| :--- | :--- | :--- | :--- | :--- |
| 11 | `GET` | `/api/v1/admin/notifications` | `ADMIN_OPS`, `ADMIN_BIZ`, `SUPER_ADMIN` | Paginated admin inbox (`?category=&isRead=&page=&limit=`) + `unreadCount` |
| 12 | `PATCH` | `/api/v1/admin/notifications/read-all` | `ADMIN_OPS`, `ADMIN_BIZ`, `SUPER_ADMIN` | Mark all unread notifications for authenticated admin as read (optional `{ category }`) |
| 13 | `POST` | `/api/v1/admin/notifications/send` | `ADMIN_OPS`, `SUPER_ADMIN` | Targeted (`CUSTOMER` / `ADMIN`) or broadcast (`ALL_CUSTOMERS` / `ALL_ADMINS`) dispatch |
| 14 | `GET` | `/api/v1/admin/notifications/:notificationId` | `ADMIN_OPS`, `ADMIN_BIZ`, `SUPER_ADMIN` | Fetch single notification owned by authenticated admin |
| 15 | `PATCH` | `/api/v1/admin/notifications/:notificationId/read` | `ADMIN_OPS`, `ADMIN_BIZ`, `SUPER_ADMIN` | Mark single notification owned by authenticated admin as read |

#### Internal Service & Utility Contracts
- `NotificationsService.send(input)` & `NotificationsService.sendBulk(inputs)`
- `NotificationsService.evaluatePriceHike(previousAmount, currentAmount)` (`decimal.js` strictly `> 20.00%`)
- `NotificationsService.buildReminderPayload(...)` (`FT-NTF-01` / `FT-NTF-03`)
- `lib/push-notifier.ts` (`Expo` batching `<= 100`, `EXPO_PUSH_ENABLED=false` mock capture, `EXPO_ACCESS_TOKEN`, `DeviceNotRegistered` stale token detection)

### 1.3 Standard Test Environment & Quality Gates
- **Environment Guards:** `NODE_ENV=test`, `SCHEDULER_ENABLED=false`, `DIRECT_API_MOCK_MODE=true`, `EXPO_PUSH_ENABLED=false`, `TZ=Asia/Jakarta`.
- **Money Precision (`CODING_RULES.md` §5 & §10.4):** Price hike threshold (`Money.mul(prev, '1.20')`), percent increase (`Money.percentIncrease`), and `upcoming-preview` totals (`estimatedAmount`, `bniFee`, `totalEstimated`) use `decimal.js` via `lib/money.ts` and serialize as fixed 2-decimal strings (`"120000.01"`). Never use floating-point `toBeCloseTo`.
- **Coverage Gate:** `>= 85%` branch/line coverage target on `src/notifications/` and `lib/push-notifier.ts`, with 100% trace coverage of `TC-NTF-01`..`TC-NTF-18`.
- **Postman Collection Parity (`CODING_RULES.md` §10.1):** Synchronize `Notifications` folder (15 requests: 10 Customer + 5 Admin) in `postman/wondr-subsync.postman_collection.json` and placeholder variables in `postman/wondr-subsync.postman_environment.json`.

### 1.4 Seed & Synthetic Test Fixtures
| Fixture ID | Owner / Entity | Key Attributes | Purpose |
| :--- | :--- | :--- | :--- |
| `FIX-NTF-DIMAS` | User `1` (`Dimas`, `ACTIVE`) | `prefId: 1` (`daysBefore: 3`, `isEnabled: true`, `alertOnPriceHike: true`), device `device-ios-dimas-001` (`ExponentPushToken[mockDimasIosToken0001]`, `IOS`) | Primary customer inbox, preferences, preview, iOS push dispatch |
| `FIX-NTF-RATNA` | User `2` (`Ratna`, `ACTIVE`) | Account balance `"150000.00"`, device `device-and-ratna-001` (`ExponentPushToken[mockRatnaAndroidToken0002]`, `ANDROID`), seeded notifications | Cross-customer isolation, Android `channelId`, shared-device token re-bind |
| `FIX-NTF-USER-NO-TOK` | User `3` (`Bima`, `ACTIVE`) | `0` rows in `USER_DEVICE_TOKENS`, `0` rows in `NOTIFICATION_PREFERENCES` | `SKIPPED` push status & auto-provisioned default `H-3` preferences |
| `FIX-NTF-USER-SUSP` | User `4` (`Siti`, `SUSPENDED`) | Status `SUSPENDED` | Excluded from `ALL_CUSTOMERS` broadcast |
| `FIX-NTF-BUDI` | Admin `1` (`Budi`, `ADMIN_OPS`, `ACTIVE`) | Seeded admin alert `RETRY_QUEUE_ALERT` (`seed-ntf-admin-tx2-2026-11`) | Admin inbox + `POST /admin/notifications/send` authorized actor |
| `FIX-NTF-SARI-BIZ` | Admin `2` (`Sari`, `ADMIN_BIZ`, `ACTIVE`) | Admin inbox item owned by `adminId: 2` | Allowed on admin inbox, blocked (`403`) on `/admin/notifications/send` |
| `FIX-NTF-SUPER` | Admin `3` (`Raka`, `SUPER_ADMIN`, `ACTIVE`) | Admin role `SUPER_ADMIN` | Authorized on all admin inbox & dispatch routes |
| `FIX-NTF-INACT-ADM` | Admin `4` (`InactiveOps`, `ADMIN_OPS`, `INACTIVE`) | Status `INACTIVE` | Excluded from `ALL_ADMINS` broadcast |

---

## 2. Requirements Audit — Strict QA Spec Gaps, Ambiguities & Risk Register

| Gap ID | Severity | Area / File | Finding & Ambiguity | QA Recommended Resolution / Contract |
| :--- | :--- | :--- | :--- | :--- |
| `GAP-NTF-01` | **High** | Express Route Ordering (`NOTIFICATIONS.md` §4) | Both `/api/v1/notifications/:notificationId` and `/api/v1/admin/notifications/:notificationId` sit alongside static paths (`/preferences`, `/upcoming-preview`, `/device-tokens`, `/read-all`, `/send`). Wrong registration order causes `:notificationId` to swallow static paths as `400 VALIDATION_ERROR`. | Mount all static paths strictly **before** parameterized `/:notificationId` routes in both customer and admin routers; add integration regression verification. |
| `GAP-NTF-02` | **High** | `GET /notifications/upcoming-preview` (`NOTIFICATIONS.md` §4.1 & §5.3) | `NOTIFICATIONS.md` §4.1 defines the endpoint summary without printing a full response JSON contract or specifying how `DYNAMIC` biller inquiry errors / `PAUSED` mandates behave. | Return active upcoming mandates for authenticated customer sorted by urgency/date, excluding `PAUSED`/`TERMINATED`, falling back to `lastDetectedAmount` when `DYNAMIC` inquiry is disabled or errors, and returning `preferencesEnabled` + items containing `estimatedAmount`, `bniFee`, `totalEstimated`, `priceHikeDetected`, `increasePercent`, `balanceSufficient`, and `scheduledReminderDate`. |
| `GAP-NTF-03` | **High** | `NOTIFICATIONS.DEDUP_KEY` Multiple `NULL`s (`1733200000000` DDL) | `DEDUP_KEY` is `UNIQUE NULL`. Event-driven alerts (`BIOMETRIC_ENROLLED`, admin ad-hoc sends without `dedupKey`) insert `dedupKey = null`. Naive JS uniqueness checks often reject a second `null`. | Only enforce uniqueness for non-null `dedupKey` values (matching Oracle `UNIQUE` index semantics); repeated calls with `dedupKey: null` or `undefined` must create distinct rows (`deduplicated: false`). |
| `GAP-NTF-04` | **Medium** | `POST /admin/notifications/send` Validation & Channel Clamping (§4.3) | Zod schema marks `userId` and `adminId` `.optional()` at field level; cross-field conditional requirements (`CUSTOMER` -> `userId`, `ADMIN` -> `adminId`) require `.superRefine()`. | Reject `targetType: 'CUSTOMER'` missing `userId` or `targetType: 'ADMIN'` missing `adminId` with `400 VALIDATION_ERROR`; clamp `channel` to `'IN_APP'` whenever `targetType` is `'ADMIN'` or `'ALL_ADMINS'`; restrict `/send` to `ADMIN_OPS` and `SUPER_ADMIN` (`ADMIN_BIZ` gets `403 FORBIDDEN`). |
| `GAP-NTF-05` | **Medium** | `PATCH /read-all` Request Body & Idempotency (§4.1 & §4.2) | Document lists optional body `{ category }`, meaning callers may send `{}` (empty body), `{ category: 'TRANSACTION' }`, or no body at all. | Validate optional `{ category }` cleanly when body is omitted (`undefined`) or `{}`; update only rows where `isRead = false` (and matching `category` if given), return `{ updatedCount, unreadCount }`, and preserve existing `readAt` on already-read items. |
| `GAP-NTF-06` | **Medium** | Shared Physical Device Token Re-Bind Priority (§4.3) | Two lookup keys exist on `PUT /device-tokens`: unique `EXPO_PUSH_TOKEN` and logical `(USER_ID, DEVICE_ID)`. Checking `(userId, deviceId)` first or inserting blindly triggers `ORA-00001` when User B logs in on User A's physical phone. | Strictly look up by `expoPushToken` **first** to re-bind `userId`, then by `(userId, deviceId)` for token rotation on same user's device, then insert; verify both sequences in integration tests. |
| `GAP-NTF-07` | **Medium** | Push Ticket Failure Semantics & `DeviceNotRegistered` Cleanup (§5.1) | Outbound push may encounter mixed ticket responses across multiple devices for one customer (e.g., old Android token returns `DeviceNotRegistered` while iPhone succeeds, or network throws). | Mark `deliveryStatus = 'SENT'` if `>= 1` token succeeds (updating `lastUsedAt` only on succeeded tokens) and `deliveryStatus = 'FAILED'` only when `0` tokens succeed or transport throws; deactivate any token returning `DeviceNotRegistered` (`isActive = false`) and never throw/rollback the persisted `NOTIFICATIONS` row. |
| `GAP-NTF-08` | **Low** | `METADATA_JSON` Parsing Resilience (`notifications.model.ts`) | `METADATA_JSON` is stored as `CLOB` (`string \| null`). If legacy/corrupt non-JSON text exists in `CLOB`, `JSON.parse()` on inbox read would crash `GET /notifications` with `500`. | Parse valid JSON strings to objects, return `null` when `metadataJson` is `null`, and safely fallback (`null` or safe wrapper) if malformed JSON is encountered in DB without crashing `200 OK` inbox responses. |
| `GAP-NTF-09` | **Low** | `test/setup.ts` Missing `EXPO_PUSH_ENABLED` Guard | `test/setup.ts` sets `NODE_ENV`, `SCHEDULER_ENABLED`, `DIRECT_API_MOCK_MODE`, and `TZ`, but does not yet default `EXPO_PUSH_ENABLED='false'`. | Set `process.env.EXPO_PUSH_ENABLED = 'false'` explicitly in notification unit/integration helpers so outbound Expo HTTP calls never touch live `exp.host` during test execution. |

---

## 3. Master Traceability Matrix

| Requirement / Matrix ID | Description | Covered Test Case IDs | Automation Layer |
| :--- | :--- | :--- | :--- |
| `TC-NTF-01` (`FT-NTF-01`) | Customer fetches `GET /api/v1/notifications/preferences` (`200 OK`) | `TC-NTF-01`, `TC-NTF-19` | Integration |
| `TC-NTF-02` (`FT-NTF-01`) | Customer updates preferences via `PUT` (`daysBefore`, `isEnabled`, `alertOnPriceHike`) | `TC-NTF-02`, `TC-NTF-20`, `TC-NTF-21` | Integration |
| `TC-NTF-03` (`FT-NTF-01`) | Silent Auto-Debit (`isEnabled: false`) suppresses reminders only; inbox/Day-H unaffected | `TC-NTF-03`, `TC-NTF-35` | Unit + Integration |
| `TC-NTF-04` (`FT-NTF-01`) | Invalid preference bounds (`daysBefore: -1`, `15`, float, bad types) rejected (`400`) | `TC-NTF-04`, `TC-NTF-22` | Integration |
| `TC-NTF-05` (`FT-NTF-03`) | `evaluatePriceHike` exact `+20.00%` (`false`) vs `+20.01%` (`true`) & edge math | `TC-NTF-05`, `TC-NTF-24`, `TC-NTF-25` | Unit |
| `TC-NTF-06` (`FT-NTF-03`) | `buildReminderPayload` suppresses `priceHikeDetected` when `alertOnPriceHike = false` | `TC-NTF-06`, `TC-NTF-26`, `TC-NTF-27`, `TC-NTF-28` | Unit |
| `TC-NTF-07` (`FT-NTF-01`) | Admin token rejected (`403 FORBIDDEN`) on customer `/preferences` & customer routes | `TC-NTF-07`, `TC-NTF-23` | Integration |
| `TC-NTF-08` (General Inbox) | Customer `GET /notifications` filtered by `category`, `isRead`, pagination + `unreadCount` | `TC-NTF-08`, `TC-NTF-29`, `TC-NTF-30`, `TC-NTF-31` | Integration |
| `TC-NTF-09` (General Inbox) | Customer marks single (`PATCH /:id/read`) and bulk (`PATCH /read-all`) read | `TC-NTF-09`, `TC-NTF-32`, `TC-NTF-33`, `TC-NTF-34` | Integration |
| `TC-NTF-10` (Isolation) | Cross-customer & Exclusive Arc isolation returns `404 NOT_FOUND` | `TC-NTF-10`, `TC-NTF-23` | Integration |
| `TC-NTF-11` (Idempotency) | `NotificationsService.send()` deduplicates by non-null `dedupKey`; allows multi-`null` | `TC-NTF-11`, `TC-NTF-40`, `TC-NTF-41` | Unit |
| `TC-NTF-12` (Admin Inbox) | Admin lists (`GET`) and reads (`PATCH`) own `/api/v1/admin/notifications` | `TC-NTF-12`, `TC-NTF-48`, `TC-NTF-49`, `TC-NTF-50`, `TC-NTF-51` | Integration |
| `TC-NTF-13` (Admin Send) | `ADMIN_OPS`/`SUPER_ADMIN` targeted (`CUSTOMER`, `ADMIN`) & broadcast (`ALL_*`) dispatch | `TC-NTF-13`, `TC-NTF-52`..`TC-NTF-57` | Integration |
| `TC-NTF-14` (RBAC) | `CUSTOMER` / `ADMIN_BIZ` blocked (`403`) on `/admin/notifications/send`; `CUSTOMER` blocked on `/admin/notifications*` | `TC-NTF-14`, `TC-NTF-58` | Integration |
| `TC-NTF-15` (Expo Push) | `PUT /device-tokens` registers `IOS`/`ANDROID` & re-binds across users on shared device | `TC-NTF-15`, `TC-NTF-36`, `TC-NTF-37` | Integration |
| `TC-NTF-16` (Expo Validation) | `PUT /device-tokens` rejects invalid Expo token syntax, platform, short `deviceId` | `TC-NTF-16` | Integration |
| `TC-NTF-17` (Token Lifecycle) | Customer lists (`GET`) & soft-deactivates (`DELETE /:id`), cross-user `404`, Admin `403` | `TC-NTF-17`, `TC-NTF-38`, `TC-NTF-39` | Integration |
| `TC-NTF-18` (Expo Dispatch) | `send()` sends `channelId` & `badge`, sets `SKIPPED`/`FAILED`/`SENT`, deactivates `DeviceNotRegistered`, `sendBulk`, `lib/push-notifier.ts` | `TC-NTF-18`, `TC-NTF-42`..`TC-NTF-47` | Unit |
| Integrity, Constraints & Parity | Oracle `ORA-00001`/`ORA-02290`, route order, corrupt JSON fallback, `EXPO_PUSH_ENABLED`, Postman sync | `TC-NTF-59`..`TC-NTF-64` | Unit + Integration + Spec |

---

## 4. Role-Based Access Control (RBAC) & Actor Matrix

| Endpoint | Unauth (`No JWT`) | `CUSTOMER` (Owner) | `CUSTOMER` (Other) | `ADMIN_BIZ` | `ADMIN_OPS` | `SUPER_ADMIN` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `GET /api/v1/notifications` | `401` | `200` (own rows) | `200` (own rows) | `403` | `403` | `403` |
| `GET /api/v1/notifications/:notificationId` | `401` | `200` | `404` | `403` | `403` | `403` |
| `PATCH /api/v1/notifications/:notificationId/read` | `401` | `200` | `404` | `403` | `403` | `403` |
| `PATCH /api/v1/notifications/read-all` | `401` | `200` | `200` (own rows) | `403` | `403` | `403` |
| `GET /api/v1/notifications/preferences` | `401` | `200` | `200` (own row) | `403` | `403` | `403` |
| `PUT /api/v1/notifications/preferences` | `401` | `200` | `200` (own row) | `403` | `403` | `403` |
| `GET /api/v1/notifications/upcoming-preview` | `401` | `200` | `200` (own data) | `403` | `403` | `403` |
| `PUT /api/v1/notifications/device-tokens` | `401` | `200` | `200` (own/re-bind) | `403` | `403` | `403` |
| `GET /api/v1/notifications/device-tokens` | `401` | `200` | `200` (own tokens) | `403` | `403` | `403` |
| `DELETE /api/v1/notifications/device-tokens/:deviceTokenId` | `401` | `200` | `404` | `403` | `403` | `403` |
| `GET /api/v1/admin/notifications` | `401` | `403` | `403` | `200` | `200` | `200` |
| `GET /api/v1/admin/notifications/:notificationId` | `401` | `403` | `403` | `200` (own) / `404` (other) | `200` (own) / `404` (other) | `200` (own) / `404` (other) |
| `PATCH /api/v1/admin/notifications/:notificationId/read` | `401` | `403` | `403` | `200` (own) / `404` (other) | `200` (own) / `404` (other) | `200` (own) / `404` (other) |
| `PATCH /api/v1/admin/notifications/read-all` | `401` | `403` | `403` | `200` | `200` | `200` |
| `POST /api/v1/admin/notifications/send` | `401` | `403` | `403` | `403` | `201` | `201` |

---

## 5. Detailed Test Cases

### Suite 1 — Core Specification Matrix (`TC-NTF-01` to `TC-NTF-18`)

#### `TC-NTF-01`: Customer Fetches Existing Notification Preferences
- **Traces To:** `FT-NTF-01`, `PB-NTF-02`, `.requirements/NOTIFICATIONS.md` `TC-NTF-01`
- **Priority / Type:** P0 / Integration (`GET /api/v1/notifications/preferences`)
- **Preconditions:** Customer User `1` (`Dimas`) authenticated with valid JWT; `NOTIFICATION_PREFERENCES` row exists (`daysBefore: 3`, `isEnabled: true`, `alertOnPriceHike: true`).
- **Steps:**
  1. Send `GET /api/v1/notifications/preferences` with `Authorization: Bearer <dimasToken>`.
- **Expected Result:**
  - HTTP `200 OK`, `body.success === true`, `body.message === 'Notification preferences retrieved'`.
  - `body.data` equals `{ prefId: 1, userId: 1, daysBefore: 3, isEnabled: true, alertOnPriceHike: true, updatedAt: <ISO8601> }`.
  - Removed legacy field `alertOnInactivity` is strictly `undefined`.

#### `TC-NTF-02`: Customer Updates Early-Warning Preferences (`PUT`)
- **Traces To:** `FT-NTF-01`, `.requirements/NOTIFICATIONS.md` `TC-NTF-02`
- **Priority / Type:** P0 / Integration (`PUT /api/v1/notifications/preferences`)
- **Preconditions:** Customer User `1` (`Dimas`) authenticated; initial `updatedAt` recorded.
- **Steps:**
  1. Send `PUT /api/v1/notifications/preferences` with JSON body `{ "daysBefore": 2, "isEnabled": true, "alertOnPriceHike": false }`.
  2. Query `NOTIFICATION_PREFERENCES` in store and re-call `GET /api/v1/notifications/preferences`.
- **Expected Result:**
  - HTTP `200 OK`, `body.success === true`.
  - `body.data` reflects `{ userId: 1, daysBefore: 2, isEnabled: true, alertOnPriceHike: false }`.
  - `updatedAt` timestamp is refreshed (`>=` previous `updatedAt`), and stored entity matches response.

#### `TC-NTF-03`: Silent Auto-Debit Mode (`isEnabled: false`) Suppresses Subscription Reminder Only
- **Traces To:** `FT-NTF-01`, `.requirements/NOTIFICATIONS.md` `TC-NTF-03`
- **Priority / Type:** P0 / Integration + Unit (`PUT /api/v1/notifications/preferences`, `buildReminderPayload`)
- **Preconditions:** Customer User `1` (`Dimas`) has an `ACTIVE` mandate (`Spotify Premium`).
- **Steps:**
  1. Send `PUT /api/v1/notifications/preferences` with `{ "daysBefore": 3, "isEnabled": false, "alertOnPriceHike": true }`.
  2. Call `notificationsService.buildReminderPayload(...)` (or reminder dispatch helper) for User `1`'s `ACTIVE` mandate with `preferences.isEnabled === false`.
  3. Dispatch a critical `SECURITY` alert via `notificationsService.send({ userId: 1, category: 'SECURITY', ... })`.
- **Expected Result:**
  - Step 1 returns `200 OK` with `data.isEnabled === false`.
  - Step 2 suppresses subscription reminder (`null` / `{ skipped: true, reason: 'SILENT_MODE' }`), creating zero `SUBSCRIPTION` `MANDATE_REMINDER` rows.
  - Step 3 succeeds (`deduplicated: false`) and persists the `SECURITY` notification (`NOTIFICATIONS` count increases by 1).

#### `TC-NTF-04`: Invalid `daysBefore` Boundary Values Rejected (`-1` and `15`)
- **Traces To:** `FT-NTF-01`, `.requirements/NOTIFICATIONS.md` `TC-NTF-04`
- **Priority / Type:** P0 / Integration (`PUT /api/v1/notifications/preferences`)
- **Preconditions:** Customer User `1` authenticated.
- **Steps:**
  1. Send `PUT /api/v1/notifications/preferences` with `{ "daysBefore": -1, "isEnabled": true, "alertOnPriceHike": true }`.
  2. Send `PUT /api/v1/notifications/preferences` with `{ "daysBefore": 15, "isEnabled": true, "alertOnPriceHike": true }`.
- **Expected Result:**
  - Both requests return HTTP `400 Bad Request` with `error.code === 'VALIDATION_ERROR'`, `error.requestId === headers['x-request-id']`, and DB row remains unchanged.

#### `TC-NTF-05`: `evaluatePriceHike` Exact `> 20.00%` Threshold Boundary (`120000.00` vs `120000.01`)
- **Traces To:** `FT-NTF-03`, `.requirements/NOTIFICATIONS.md` `TC-NTF-05`
- **Priority / Type:** P0 / Unit (`NotificationsService.evaluatePriceHike`)
- **Preconditions:** `NotificationsService` instantiated with in-memory store.
- **Steps:**
  1. Call `service.evaluatePriceHike(Money.from('100000.00'), Money.from('120000.00'))`.
  2. Call `service.evaluatePriceHike(Money.from('100000.00'), Money.from('120000.01'))`.
- **Expected Result:**
  - Exact `+20.00%`: returns `{ isPriceHike: false, increasePercent: '20.00', thresholdAmount: '120000.00' }`.
  - Exceeds `+20.00%` by 1 sen (`120000.01`): returns `{ isPriceHike: true, increasePercent: '20.00' | '20.01' (exact rounded string via Money.toFixed2(Money.percentIncrease('100000.00','120000.01')) === '20.00'), thresholdAmount: '120000.00' }` with `isPriceHike === true`.
  *(Note: `Money.percentIncrease('100000.00', '120000.01')` = `20.00001`, which `.toFixed(2)` rounds to `'20.00'` while `isPriceHike` is strictly `true` because comparison uses unrounded `Decimal` `Money.gt(currentAmount, thresholdAmount)`! Verified directly with `Money.from('100000.00')`.)*

#### `TC-NTF-06`: `buildReminderPayload` Suppresses `priceHikeDetected` When `alertOnPriceHike = false`
- **Traces To:** `FT-NTF-03`, `.requirements/NOTIFICATIONS.md` `TC-NTF-06`
- **Priority / Type:** P0 / Unit (`NotificationsService.buildReminderPayload`)
- **Preconditions:** Customer preference has `isEnabled: true`, `alertOnPriceHike: false`, `daysBefore: 3`; `DYNAMIC` mandate `lastDetectedAmount = "100000.00"` vs upcoming bill `"150000.00"` (`+50%`).
- **Steps:**
  1. Call `service.buildReminderPayload(...)` with `alertOnPriceHike: false`.
- **Expected Result:**
  - Returned payload `metadata.flags.priceHikeDetected === false`.
  - Returned `eventType === 'MANDATE_REMINDER'` (NOT `'PRICE_HIKE_ALERT'`).

#### `TC-NTF-07`: Admin Token Rejected (`403 FORBIDDEN`) on Customer Preference & Customer Routes
- **Traces To:** `FT-NTF-01`, `.requirements/NOTIFICATIONS.md` `TC-NTF-07`
- **Priority / Type:** P0 / Integration (`requireCustomer`)
- **Preconditions:** Valid JWT for Admin `1` (`ADMIN_OPS`), plus checks with `ADMIN_BIZ` and `SUPER_ADMIN`.
- **Steps:**
  1. Send `PUT /api/v1/notifications/preferences` with `{ "daysBefore": 2, "isEnabled": true, "alertOnPriceHike": true }` using Admin token.
  2. Send `GET /api/v1/notifications/preferences` and `GET /api/v1/notifications/upcoming-preview` using Admin token.
- **Expected Result:**
  - All requests return HTTP `403 Forbidden` with `error.code === 'FORBIDDEN'`.

#### `TC-NTF-08`: Customer Inbox Filtering (`category`, `isRead`) & Accurate `unreadCount`
- **Traces To:** `General Inbox`, `.requirements/NOTIFICATIONS.md` `TC-NTF-08`
- **Priority / Type:** P0 / Integration (`GET /api/v1/notifications`)
- **Preconditions:** Customer User `1` owns 4 notifications: 2 unread (`SUBSCRIPTION`, `TRANSACTION`), 1 read (`SUBSCRIPTION`), 1 unread (`SECURITY`); Customer User `2` owns 2 unread notifications; Admin `1` owns 1 unread notification.
- **Steps:**
  1. Send `GET /api/v1/notifications?category=SUBSCRIPTION&isRead=false&page=1&limit=10` as User `1`.
  2. Assert pagination metadata and `unreadCount`.
- **Expected Result:**
  - HTTP `200 OK`, `body.success === true`.
  - `body.data.items` contains ONLY User `1`'s `SUBSCRIPTION` unread item (`length === 1`), ordered `createdAt DESC`.
  - `body.data.unreadCount` accurately reports User `1`'s total unread count (`3`), excluding Customer `2` and Admin `1`.
  - `body.meta` matches `{ page: 1, limit: 10, total: 1, totalPages: 1 }`.

#### `TC-NTF-09`: Customer Marks Single Notification Read & Bulk Marks All Read
- **Traces To:** `General Inbox`, `.requirements/NOTIFICATIONS.md` `TC-NTF-09`
- **Priority / Type:** P0 / Integration (`PATCH /:notificationId/read`, `PATCH /read-all`)
- **Preconditions:** Customer User `1` has 3 unread notifications (`id: 1, 2, 3`); Customer User `2` has 1 unread (`id: 4`).
- **Steps:**
  1. Send `PATCH /api/v1/notifications/1/read` as User `1`.
  2. Send `GET /api/v1/notifications` as User `1` to verify `unreadCount` decremented to `2`.
  3. Send `PATCH /api/v1/notifications/read-all` with `{}` as User `1`.
  4. Send `GET /api/v1/notifications` as User `1` and check User `2`'s notification `4`.
- **Expected Result:**
  - Step 1 returns `200 OK` with `data.notificationId === 1`, `data.isRead === true`, `data.readAt !== null`.
  - Step 2 reports `unreadCount === 2`.
  - Step 3 returns `200 OK` with `{ updatedCount: 2, unreadCount: 0 }`.
  - Step 4 reports `unreadCount === 0` for User `1`, while User `2`'s notification `4` remains `isRead === false`.

#### `TC-NTF-10`: Cross-Customer & Exclusive Arc Isolation (`404 NOT_FOUND`)
- **Traces To:** `Isolation`, `.requirements/NOTIFICATIONS.md` `TC-NTF-10`
- **Priority / Type:** P0 / Integration (`GET /:notificationId`, `PATCH /:notificationId/read`)
- **Preconditions:** Notification `20` belongs to User `2` (`Ratna`); Notification `30` belongs to Admin `1` (`Budi`, `userId: null, adminId: 1`).
- **Steps:**
  1. As User `1` (`Dimas`), call `GET /api/v1/notifications/20` and `PATCH /api/v1/notifications/20/read`.
  2. As User `1` (`Dimas`), call `GET /api/v1/notifications/30` and `PATCH /api/v1/notifications/30/read`.
- **Expected Result:**
  - All 4 calls return HTTP `404 Not Found` with `error.code === 'NOT_FOUND'`, revealing nothing about other users' or admins' rows; `isRead` remains unchanged in DB.

#### `TC-NTF-11`: `NotificationsService.send()` Idempotency via `dedupKey`
- **Traces To:** `Idempotency`, `.requirements/NOTIFICATIONS.md` `TC-NTF-11`
- **Priority / Type:** P0 / Unit (`NotificationsService.send`)
- **Preconditions:** Customer User `1` has 1 active Expo push token; mock push notifier cleared.
- **Steps:**
  1. Call `service.send({ userId: 1, category: 'SUBSCRIPTION', eventType: 'MANDATE_REMINDER', title: 'T', body: 'B', channel: 'BOTH', dedupKey: 'reminder:m1:2026-12-01' })`.
  2. Call `service.send(...)` a second time with the exact same `dedupKey`.
- **Expected Result:**
  - First call: `deduplicated: false`, 1 row inserted in `NOTIFICATIONS`, push notifier called once.
  - Second call: `deduplicated: true`, returns the exact existing `notificationId`, `NOTIFICATIONS` count remains `1`, push notifier call count remains `1`.

#### `TC-NTF-12`: Admin Lists & Marks Own Admin Inbox Notifications Read
- **Traces To:** `Admin Inbox`, `.requirements/NOTIFICATIONS.md` `TC-NTF-12`
- **Priority / Type:** P0 / Integration (`GET /api/v1/admin/notifications`, `PATCH /read`, `PATCH /read-all`)
- **Preconditions:** Admin `1` (`ADMIN_OPS`) owns 2 unread notifications; Admin `2` (`ADMIN_BIZ`) owns 1 unread notification; Customer `1` owns 2 unread notifications.
- **Steps:**
  1. As Admin `1`, call `GET /api/v1/admin/notifications`.
  2. As Admin `1`, call `PATCH /api/v1/admin/notifications/<admin1Id>/read`.
  3. As Admin `2`, call `GET /api/v1/admin/notifications`.
- **Expected Result:**
  - Admin `1` receives only Admin `1`'s 2 notifications (`unreadCount: 2`), never Customer or Admin `2` rows.
  - Step 2 returns `200 OK` with `isRead: true`, `readAt !== null`.
  - Admin `2` receives only Admin `2`'s 1 notification (`unreadCount: 1`).

#### `TC-NTF-13`: `ADMIN_OPS` Dispatches Targeted & Broadcast Notifications (`POST /admin/notifications/send`)
- **Traces To:** `Admin Send`, `.requirements/NOTIFICATIONS.md` `TC-NTF-13`
- **Priority / Type:** P0 / Integration (`POST /api/v1/admin/notifications/send`)
- **Preconditions:** Active customers (`User 1, 2, 3`) + `SUSPENDED` customer (`User 4`); active admins (`Admin 1, 2, 3`) + `INACTIVE` admin (`Admin 4`).
- **Steps:**
  1. `ADMIN_OPS` sends `{ targetType: 'CUSTOMER', userId: 1, category: 'SYSTEM', eventType: 'ACCOUNT_NOTICE', title: 'Hello', body: 'World', channel: 'BOTH' }`.
  2. `ADMIN_OPS` sends `{ targetType: 'ADMIN', adminId: 2, category: 'OPERATIONS', eventType: 'SHIFT_HANDOFF', title: 'Handoff', body: 'Check queue' }`.
  3. `ADMIN_OPS` sends `{ targetType: 'ALL_CUSTOMERS', category: 'PROMO', eventType: 'YEAR_END_PROMO', title: 'Promo', body: 'Cashback', channel: 'IN_APP', dedupKey: 'promo:ye26' }`.
  4. `ADMIN_OPS` sends `{ targetType: 'ALL_ADMINS', category: 'SYSTEM', eventType: 'PORTAL_MAINT', title: 'Maint', body: 'Sunday 01:00', dedupKey: 'maint:sun' }`.
- **Expected Result:**
  - All 4 calls return HTTP `201 Created` (`body.success === true`).
  - Targeted `CUSTOMER` inserts 1 row (`userId: 1, adminId: null`); targeted `ADMIN` inserts 1 row (`adminId: 2, userId: null, channel: 'IN_APP'`).
  - `ALL_CUSTOMERS` creates rows only for `ACTIVE` customers (`User 1, 2, 3`), excluding `User 4 (SUSPENDED)`, with `dedupKey = promo:ye26:u{userId}`.
  - `ALL_ADMINS` creates rows only for `ACTIVE` admins (`Admin 1, 2, 3`), excluding `Admin 4 (INACTIVE)`, with `channel: 'IN_APP'` and `dedupKey = maint:sun:a{adminId}`.

#### `TC-NTF-14`: RBAC Enforcement Between Customer, `ADMIN_BIZ`, and `ADMIN_OPS`/`SUPER_ADMIN`
- **Traces To:** `RBAC`, `.requirements/NOTIFICATIONS.md` `TC-NTF-14`
- **Priority / Type:** P0 / Integration (`requireAdmin`, `requireRole('ADMIN_OPS', 'SUPER_ADMIN')`)
- **Preconditions:** Tokens for `CUSTOMER` (`User 1`), `ADMIN_BIZ` (`Admin 2`), and `ADMIN_OPS` (`Admin 1`).
- **Steps:**
  1. `CUSTOMER` sends `POST /api/v1/admin/notifications/send` and `GET /api/v1/admin/notifications`.
  2. `ADMIN_BIZ` sends `POST /api/v1/admin/notifications/send`.
- **Expected Result:**
  - All requests return HTTP `403 Forbidden` with `error.code === 'FORBIDDEN'`; zero notifications created.

#### `TC-NTF-15`: Device Token Registration (`IOS` & `ANDROID`) & Shared-Device Cross-User Re-Bind
- **Traces To:** `Expo Push`, `.requirements/NOTIFICATIONS.md` `TC-NTF-15`
- **Priority / Type:** P0 / Integration (`PUT /api/v1/notifications/device-tokens`)
- **Preconditions:** Customer `1` (`Dimas`) and Customer `2` (`Ratna`) authenticated.
- **Steps:**
  1. Dimas sends `PUT /api/v1/notifications/device-tokens` with `{ deviceId: 'shared-phone-01', expoPushToken: 'ExponentPushToken[SharedPhysicalToken01]', platform: 'IOS', deviceName: 'iPhone 15 Pro' }`.
  2. Ratna logs in on the same physical device and sends `PUT /api/v1/notifications/device-tokens` with `{ deviceId: 'ratna-app-inst-01', expoPushToken: 'ExponentPushToken[SharedPhysicalToken01]', platform: 'IOS', deviceName: 'iPhone 15 Pro' }`.
  3. Dimas and Ratna each call `GET /api/v1/notifications/device-tokens`.
- **Expected Result:**
  - Step 1 returns `200 OK`, persisting 1 active token row owned by `userId: 1`.
  - Step 2 returns `200 OK` with **same `deviceTokenId`**, re-bound to `userId: 2`, updated `deviceId: 'ratna-app-inst-01'`, `isActive: true`, and refreshed `lastUsedAt`/`updatedAt` (no `ORA-00001` unique conflict).
  - Step 3 shows the token under Ratna's active list and no longer under Dimas's active list.

#### `TC-NTF-16`: Device Token Format & Platform Validation (`400 VALIDATION_ERROR`)
- **Traces To:** `Expo Validation`, `.requirements/NOTIFICATIONS.md` `TC-NTF-16`
- **Priority / Type:** P0 / Integration (`PUT /api/v1/notifications/device-tokens`)
- **Preconditions:** Customer `1` authenticated.
- **Steps:**
  1. Send invalid `expoPushToken`: `"fcm-raw-token-123"` and `"ExponentPushToken[invalid!chars]"`.
  2. Send invalid `platform`: `"WEB"`.
  3. Send too-short `deviceId`: `"ab"`.
- **Expected Result:**
  - Each request returns HTTP `400 Bad Request` with `error.code === 'VALIDATION_ERROR'` and `0` rows persisted.

#### `TC-NTF-17`: Device Token List, Soft-Deactivate (`DELETE`), Cross-User Isolation & Admin Block
- **Traces To:** `Token Lifecycle & RBAC`, `.requirements/NOTIFICATIONS.md` `TC-NTF-17`
- **Priority / Type:** P0 / Integration (`GET /device-tokens`, `DELETE /device-tokens/:deviceTokenId`)
- **Preconditions:** Dimas owns active token `deviceTokenId: 1`; Ratna owns active token `deviceTokenId: 2`.
- **Steps:**
  1. Dimas calls `GET /api/v1/notifications/device-tokens`.
  2. Dimas calls `DELETE /api/v1/notifications/device-tokens/2` (Ratna's token).
  3. Admin calls `GET /api/v1/notifications/device-tokens` and `DELETE /api/v1/notifications/device-tokens/1`.
  4. Dimas calls `DELETE /api/v1/notifications/device-tokens/1`, then calls `GET /api/v1/notifications/device-tokens`.
- **Expected Result:**
  - Step 1 returns `200 OK` listing Dimas's active token only.
  - Step 2 returns `404 NOT_FOUND` (Ratna's token stays `isActive: true`).
  - Step 3 returns `403 FORBIDDEN`.
  - Step 4 returns `200 OK`, marks token `1` `isActive = false` (soft delete preserved in DB), and subsequent `GET` excludes token `1`.

#### `TC-NTF-18`: Expo Push Dispatch Channels, `badge`, `SKIPPED`, `FAILED`, and `DeviceNotRegistered` Cleanup
- **Traces To:** `Expo Dispatch`, `.requirements/NOTIFICATIONS.md` `TC-NTF-18`
- **Priority / Type:** P0 / Unit (`NotificationsService.send`)
- **Preconditions:** Mock `lib/push-notifier.ts` controllable for success / `DeviceNotRegistered` / total failure / transport throw.
- **Steps:**
  1. Send `SUBSCRIPTION` alert (`channel: 'BOTH'`) to User `1` (1 active token, `unreadCount` becomes `2`): inspect Expo payload -> verify `channelId: 'subsync-alerts'`, `badge: 2`, `sound: 'default'`, `priority: 'high'`, and `deliveryStatus: 'SENT'`.
  2. Send `PUSH` alert to User `3` (`0` active tokens): verify DB row saved and `deliveryStatus === 'SKIPPED'` without calling push notifier.
  3. Mock push notifier returning `{ status: 'error', details: { error: 'DeviceNotRegistered' } }` for User `1`'s token: verify `deliveryStatus === 'FAILED'` AND User `1`'s token in `USER_DEVICE_TOKENS` is auto-updated to `isActive = false`.
- **Expected Result:**
  - All three assertions succeed cleanly with zero uncaught errors.

---

### Suite 2 — Subscription Preferences Extended (`TC-NTF-19` to `TC-NTF-23`)

#### `TC-NTF-19`: `GET /notifications/preferences` Auto-Provisions Default `H-3` Preferences When Missing
- **Traces To:** `FT-NTF-01`, `.requirements/NOTIFICATIONS.md` §4.1
- **Priority / Type:** P1 / Integration
- **Preconditions:** Customer User `3` (`Bima`) has `0` rows in `NOTIFICATION_PREFERENCES`.
- **Steps:**
  1. Call `GET /api/v1/notifications/preferences` as User `3`.
  2. Call `GET /api/v1/notifications/preferences` again to confirm idempotency.
- **Expected Result:**
  - Both return `200 OK` with `{ userId: 3, daysBefore: 3, isEnabled: true, alertOnPriceHike: true }` and exactly 1 row persisted in `NOTIFICATION_PREFERENCES`.

#### `TC-NTF-20`: Boundary Minimum (`daysBefore: 0` = Day-H) and Maximum (`daysBefore: 14`) Accepted
- **Traces To:** `FT-NTF-01`
- **Priority / Type:** P1 / Integration
- **Preconditions:** Customer User `1` authenticated.
- **Steps:**
  1. Send `PUT /api/v1/notifications/preferences` with `{ daysBefore: 0, isEnabled: true, alertOnPriceHike: true }`.
  2. Send `PUT /api/v1/notifications/preferences` with `{ daysBefore: 14, isEnabled: true, alertOnPriceHike: true }`.
- **Expected Result:**
  - Both return `200 OK` with exact `daysBefore` (`0` then `14`) persisted.

#### `TC-NTF-21`: `PUT /notifications/preferences` Creates Row When User Had No Prior Preference Row
- **Traces To:** `FT-NTF-01`
- **Priority / Type:** P2 / Integration
- **Preconditions:** Customer User `3` has no row in `NOTIFICATION_PREFERENCES`.
- **Steps:**
  1. Send `PUT /api/v1/notifications/preferences` with `{ daysBefore: 7, isEnabled: true, alertOnPriceHike: false }`.
- **Expected Result:**
  - `200 OK`, single row inserted for `userId: 3` with `daysBefore: 7, alertOnPriceHike: false`.

#### `TC-NTF-22`: Reject Non-Integer `daysBefore` (`3.5`), Non-Boolean Flags, & Missing Fields
- **Traces To:** `FT-NTF-01`
- **Priority / Type:** P1 / Integration
- **Preconditions:** Customer User `1` authenticated.
- **Steps:**
  1. Send `{ daysBefore: 3.5, isEnabled: true, alertOnPriceHike: true }`.
  2. Send `{ daysBefore: 3, isEnabled: "yes", alertOnPriceHike: true }`.
  3. Send `{ daysBefore: 3 }` (missing booleans).
- **Expected Result:**
  - All 3 return `400 VALIDATION_ERROR`.

#### `TC-NTF-23`: Customer Preference Isolation & Unauthenticated Access (`401 UNAUTHORIZED`)
- **Traces To:** `Auth / Isolation`
- **Priority / Type:** P0 / Integration
- **Preconditions:** User `1` and User `2` authenticated.
- **Steps:**
  1. Call `GET /api/v1/notifications/preferences`, `PUT /api/v1/notifications/preferences`, `GET /api/v1/notifications`, `PUT /api/v1/notifications/device-tokens` without `Authorization` header.
  2. User `2` updates preferences (`daysBefore: 10`), then inspect User `1`'s preferences.
- **Expected Result:**
  - Step 1 calls return `401 UNAUTHORIZED`.
  - Step 2 leaves User `1`'s `daysBefore` untouched (`3`).

---

### Suite 3 — Price Hike & Reminder Payload Unit Edge Cases (`TC-NTF-24` to `TC-NTF-28`)

#### `TC-NTF-24`: `evaluatePriceHike` When `previousAmount <= 0` Returns Safe Non-Hike Baseline
- **Traces To:** `FT-NTF-03`, `.requirements/NOTIFICATIONS.md` §5.2
- **Priority / Type:** P0 / Unit
- **Preconditions:** `NotificationsService` unit instance.
- **Steps:**
  1. Call `evaluatePriceHike(Money.from('0.00'), Money.from('186000.00'))`.
  2. Call `evaluatePriceHike(Money.from('-1000.00'), Money.from('50000.00'))`.
- **Expected Result:**
  - Both return `{ isPriceHike: false, increasePercent: '0.00', thresholdAmount: '0.00' }` without division-by-zero errors.

#### `TC-NTF-25`: `evaluatePriceHike` Decimal Precision (`33333.33` -> `40000.00` strictly `> 20%`) & Zero Increase
- **Traces To:** `FT-NTF-03`, `CODING_RULES.md` §5
- **Priority / Type:** P1 / Unit
- **Preconditions:** `NotificationsService` unit instance.
- **Steps:**
  1. Call `evaluatePriceHike(Money.from('33333.33'), Money.from('40000.00'))` (`thresholdAmount = '39999.996'`, `current > threshold`).
  2. Call `evaluatePriceHike(Money.from('100000.00'), Money.from('90000.00'))` (price decrease `-10.00%`).
- **Expected Result:**
  - Step 1: `isPriceHike === true`, `thresholdAmount === '40000.00'` (formatted fixed-2 via `Money.toFixed2`), `increasePercent === '20.00'`.
  - Step 2: `isPriceHike === false`, `increasePercent === '-10.00'`, `thresholdAmount === '120000.00'`.

#### `TC-NTF-26`: `buildReminderPayload` Sets `eventType = 'PRICE_HIKE_ALERT'` When Hike Flagged & Opted-In
- **Traces To:** `FT-NTF-03`, `.requirements/NOTIFICATIONS.md` §5.3
- **Priority / Type:** P0 / Unit
- **Preconditions:** `alertOnPriceHike: true`, `isEnabled: true`, `previousAmount: "100000.00"`, `upcomingAmount: "125000.00"`, `bniFee: "2000.00"`, `accountBalance: "200000.00"`.
- **Steps:**
  1. Call `buildReminderPayload(...)`.
- **Expected Result:**
  - `eventType === 'PRICE_HIKE_ALERT'`, `category === 'SUBSCRIPTION'`, `referenceType === 'MANDATE'`, `channel === 'BOTH'`.
  - `metadata.flags` = `{ priceHikeDetected: true, balanceSufficient: true }`.
  - `metadata.estimatedAmount === '125000.00'`, `metadata.bniFee === '2000.00'`, `metadata.totalEstimated === '127000.00'`.
  - `metadata.actions` contains `'PAUSE_MANDATE'` and `'CANCEL_MANDATE'`.

#### `TC-NTF-27`: `buildReminderPayload` Computes `balanceSufficient` Boundary Including `bniFee`
- **Traces To:** `.requirements/NOTIFICATIONS.md` §5.3
- **Priority / Type:** P0 / Unit
- **Preconditions:** `upcomingAmount: "186000.00"`, `bniFee: "2000.00"` (`totalEstimated = "188000.00"`), `isEnabled: true`.
- **Steps:**
  1. Call with `accountBalance: Money.from('188000.00')` (exact match).
  2. Call with `accountBalance: Money.from('187999.99')` (`0.01` short after fee).
- **Expected Result:**
  - Step 1: `metadata.flags.balanceSufficient === true`.
  - Step 2: `metadata.flags.balanceSufficient === false`.

#### `TC-NTF-28`: `buildReminderPayload` Formats Deterministic `dedupKey` & Metadata `daysBefore`
- **Traces To:** `.requirements/NOTIFICATIONS.md` §5.3
- **Priority / Type:** P1 / Unit
- **Preconditions:** Mandate `42`, `daysBefore: 5`, `businessDateWib: '2026-12-03'`.
- **Steps:**
  1. Call `buildReminderPayload(...)`.
- **Expected Result:**
  - `dedupKey === 'reminder:m42:2026-12-03'`, `referenceId === '42'`, `metadata.daysBefore === 5`.

---

### Suite 4 — Customer Inbox, Pagination, Read State & Upcoming Preview (`TC-NTF-29` to `TC-NTF-35`)

#### `TC-NTF-29`: Customer Inbox Pagination & Default Sorting (`createdAt DESC, notificationId DESC`)
- **Traces To:** `General Inbox`, `.requirements/NOTIFICATIONS.md` §4.3
- **Priority / Type:** P1 / Integration (`GET /api/v1/notifications`)
- **Preconditions:** Customer `1` owns 5 notifications created at distinct timestamps.
- **Steps:**
  1. Call `GET /api/v1/notifications?page=1&limit=2` and `page=3&limit=2`.
- **Expected Result:**
  - Page 1 returns 2 newest items; `meta` = `{ page: 1, limit: 2, total: 5, totalPages: 3 }`.
  - Page 3 returns 1 oldest item.

#### `TC-NTF-30`: Invalid Query Parameters on Customer Inbox Rejected (`400 VALIDATION_ERROR`)
- **Traces To:** `Validation`, `.requirements/NOTIFICATIONS.md` §4.3
- **Priority / Type:** P1 / Integration (`GET /api/v1/notifications`)
- **Preconditions:** Customer `1` authenticated.
- **Steps:**
  1. Send `?category=INVALID_CAT`.
  2. Send `?limit=51`, `?limit=0`, `?page=0`, and `?isRead=maybe`.
- **Expected Result:**
  - All return HTTP `400 Bad Request` with `error.code === 'VALIDATION_ERROR'`.

#### `TC-NTF-31`: `GET /notifications/:notificationId` Parses `metadataJson` & Validates Param ID
- **Traces To:** `General Inbox`, `GAP-NTF-01`
- **Priority / Type:** P1 / Integration
- **Preconditions:** Customer `1` owns notification `1` with `metadataJson` string.
- **Steps:**
  1. Call `GET /api/v1/notifications/1`.
  2. Call `GET /api/v1/notifications/not-a-number` and `GET /api/v1/notifications/999999`.
- **Expected Result:**
  - Step 1 returns `200 OK` with `data.metadata` parsed as an object (`estimatedAmount`, `actions`) and raw `metadataJson` omitted or clean.
  - Invalid ID param returns `400 VALIDATION_ERROR`; nonexistent ID returns `404 NOT_FOUND`.

#### `TC-NTF-32`: `PATCH /notifications/:notificationId/read` Is Idempotent (Preserves Original `readAt`)
- **Traces To:** `General Inbox`
- **Priority / Type:** P2 / Integration
- **Preconditions:** Notification `1` for User `1` already has `isRead: true` and historical `readAt`.
- **Steps:**
  1. Call `PATCH /api/v1/notifications/1/read`.
- **Expected Result:**
  - Returns `200 OK`, `data.isRead === true`, original `readAt` timestamp preserved (`toISOString()` unchanged).

#### `TC-NTF-33`: `PATCH /notifications/read-all` With `{ category }` Updates Only Specified Category
- **Traces To:** `General Inbox`, `GAP-NTF-05`
- **Priority / Type:** P1 / Integration
- **Preconditions:** Customer `1` has 2 unread `TRANSACTION` alerts and 2 unread `SUBSCRIPTION` alerts.
- **Steps:**
  1. Call `PATCH /api/v1/notifications/read-all` with `{ category: 'TRANSACTION' }`.
  2. Query `GET /api/v1/notifications`.
- **Expected Result:**
  - Step 1 returns `200 OK` with `updatedCount === 2` and `unreadCount === 2`.
  - Step 2 confirms only `SUBSCRIPTION` rows remain unread (`2`), while both `TRANSACTION` rows are `isRead === true`.

#### `TC-NTF-34`: `PATCH /notifications/read-all` Succeeds Cleanly When Already `0` Unread (`updatedCount: 0`)
- **Traces To:** `General Inbox`, `GAP-NTF-05`
- **Priority / Type:** P2 / Integration
- **Preconditions:** All notifications for Customer `1` are already read.
- **Steps:**
  1. Call `PATCH /api/v1/notifications/read-all`.
- **Expected Result:**
  - `200 OK`, `{ updatedCount: 0, unreadCount: 0 }`.

#### `TC-NTF-35`: `GET /notifications/upcoming-preview` Returns Active Mandate Preview With Price-Hike & Balance Flags
- **Traces To:** `FT-NTF-01`, `FT-NTF-03`, `GAP-NTF-02`
- **Priority / Type:** P1 / Integration
- **Preconditions:** User `1` has `ACTIVE` Fixed mandate (`Netflix`, `186000.00`, fee `2000.00`), `PAUSED` mandate (`Notion`), and `ACTIVE` Dynamic mandate (`Telkom`, `lastDetectedAmount: 100000.00`). Static route ordering allows `/upcoming-preview` before `/:notificationId`.
- **Steps:**
  1. Call `GET /api/v1/notifications/upcoming-preview` as User `1`.
- **Expected Result:**
  - `200 OK`, `body.success === true`.
  - Does NOT treat `"upcoming-preview"` as `notificationId`.
  - Lists only `ACTIVE` mandates (excludes `PAUSED`/`TERMINATED`) with exact 2-decimal `estimatedAmount`, `bniFee`, `totalEstimated`, boolean `priceHikeDetected`, and boolean `balanceSufficient`.

---

### Suite 5 — Expo Device Token Registry Lifecycle (`TC-NTF-36` to `TC-NTF-39`)

#### `TC-NTF-36`: Same Customer Rotates Token on Existing `(userId, deviceId)` In-Place
- **Traces To:** `.requirements/NOTIFICATIONS.md` §4.3
- **Priority / Type:** P1 / Integration (`PUT /api/v1/notifications/device-tokens`)
- **Preconditions:** Dimas (`userId: 1`) has `deviceId: 'device-ios-dimas-001'` with `ExponentPushToken[mockDimasIosToken0001]`.
- **Steps:**
  1. Dimas calls `PUT /api/v1/notifications/device-tokens` with `{ deviceId: 'device-ios-dimas-001', expoPushToken: 'ExponentPushToken[RotatedIosToken9999]', platform: 'IOS', deviceName: 'iPhone 16' }`.
- **Expected Result:**
  - `200 OK`, reuses the same `deviceTokenId`, updates `expoPushToken`, `deviceName`, sets `isActive: true`, total rows for `(1, 'device-ios-dimas-001')` stays `1`.

#### `TC-NTF-37`: Accepts `ExpoPushToken[...]` Variant & Re-Activates Previously Deactivated Device
- **Traces To:** `.requirements/NOTIFICATIONS.md` §4.3
- **Priority / Type:** P1 / Integration (`PUT /api/v1/notifications/device-tokens`)
- **Preconditions:** Dimas's token `deviceTokenId: 1` was deactivated (`isActive: false`); optional `deviceName` omitted.
- **Steps:**
  1. Dimas calls `PUT /api/v1/notifications/device-tokens` with `{ deviceId: 'device-ios-dimas-001', expoPushToken: 'ExpoPushToken[ValidShortPrefix_01-AB]', platform: 'ANDROID' }`.
- **Expected Result:**
  - `200 OK`, `isActive === true`, `expoPushToken === 'ExpoPushToken[ValidShortPrefix_01-AB]'`, `platform === 'ANDROID'`, `deviceName === null`.

#### `TC-NTF-38`: `GET /device-tokens` Excludes Inactive (`isActive: false`) Tokens
- **Traces To:** `.requirements/NOTIFICATIONS.md` §4.1
- **Priority / Type:** P1 / Integration (`GET /api/v1/notifications/device-tokens`)
- **Preconditions:** User `1` has 1 active token and 1 deactivated token.
- **Steps:**
  1. Call `GET /api/v1/notifications/device-tokens` as User `1`.
- **Expected Result:**
  - `200 OK`, returns array of length `1` containing only the `isActive: true` row.

#### `TC-NTF-39`: `DELETE /device-tokens/:deviceTokenId` Validation (`NaN`, Not Found, Already Deactivated)
- **Traces To:** `.requirements/NOTIFICATIONS.md` §4.1
- **Priority / Type:** P2 / Integration (`DELETE /api/v1/notifications/device-tokens/:deviceTokenId`)
- **Preconditions:** User `1` authenticated.
- **Steps:**
  1. Call `DELETE /api/v1/notifications/device-tokens/abc`.
  2. Call `DELETE /api/v1/notifications/device-tokens/999999`.
  3. Deactivate token `1`, then call `DELETE /api/v1/notifications/device-tokens/1` again.
- **Expected Result:**
  - Step 1: `400 VALIDATION_ERROR`.
  - Step 2: `404 NOT_FOUND`.
  - Step 3: `200 OK` (idempotent soft deactivation) with `isActive: false`.

---

### Suite 6 — Internal Producer `send()`, `sendBulk()` & `lib/push-notifier.ts` Unit Suite (`TC-NTF-40` to `TC-NTF-47`)

#### `TC-NTF-40`: Exclusive Arc Guard Rejects Both-Set and Neither-Set Recipients
- **Traces To:** `NOTIFICATIONS` Exclusive Arc (`chk_ntf_owner`), `.requirements/NOTIFICATIONS.md` §5.1
- **Priority / Type:** P0 / Unit (`NotificationsService.send`)
- **Preconditions:** `NotificationsService` unit instance.
- **Steps:**
  1. Call `send({ userId: 1, adminId: 1, ... })` (both set).
  2. Call `send({ ... })` (neither `userId` nor `adminId` set).
- **Expected Result:**
  - Both calls reject with `AppError` (`400`, code `'VALIDATION_ERROR'` or `'INVALID_NOTIFICATION_OWNER'`), inserting `0` rows.

#### `TC-NTF-41`: Multiple Notifications With `dedupKey: null` or `undefined` Create Distinct Rows
- **Traces To:** `GAP-NTF-03`, `.requirements/NOTIFICATIONS.md` §3.1
- **Priority / Type:** P0 / Unit (`NotificationsService.send`)
- **Preconditions:** User `1` active.
- **Steps:**
  1. Call `send({ userId: 1, category: 'SECURITY', eventType: 'BIOMETRIC_ENROLLED', ... })` without `dedupKey`.
  2. Call `send(...)` again without `dedupKey`, and a third time with `dedupKey: null`.
- **Expected Result:**
  - All 3 succeed with `deduplicated: false`, generating 3 distinct `notificationId`s (`NOTIFICATIONS` count increases by `3`).

#### `TC-NTF-42`: `IN_APP` Channel (and Admin Recipients) Persist `SENT` Without Invoking Expo Push
- **Traces To:** `.requirements/NOTIFICATIONS.md` §5.1
- **Priority / Type:** P0 / Unit (`NotificationsService.send`)
- **Preconditions:** User `1` has active push tokens; Admin `1` exists.
- **Steps:**
  1. Call `send({ userId: 1, category: 'SYSTEM', eventType: 'WELCOME', ..., channel: 'IN_APP' })`.
  2. Call `send({ adminId: 1, category: 'OPERATIONS', eventType: 'BATCH_SUMMARY', ..., channel: 'BOTH' })`.
- **Expected Result:**
  - Both return `deliveryStatus === 'SENT'` (Admin channel clamped to `'IN_APP'`).
  - Mock push notifier was called `0` times.

#### `TC-NTF-43`: Android `channelId` Mapping (`SUBSCRIPTION` / `TRANSACTION` / Others) & iOS `badge`
- **Traces To:** `.requirements/NOTIFICATIONS.md` §5.1 & §6
- **Priority / Type:** P0 / Unit (`NotificationsService.send`)
- **Preconditions:** User `1` has 1 active token and 1 existing unread notification.
- **Steps:**
  1. Send `SUBSCRIPTION` notification (`channel: 'BOTH'`).
  2. Send `TRANSACTION` notification (`channel: 'PUSH'`).
  3. Send `SECURITY` notification (`channel: 'BOTH'`).
- **Expected Result:**
  - Dispatched Expo payloads contain:
    - `SUBSCRIPTION`: `channelId: 'subsync-alerts'`, `badge: 2`
    - `TRANSACTION`: `channelId: 'subsync-transactions'`, `badge: 3`
    - `SECURITY`: `channelId: 'default'`, `badge: 4`
  - Every payload includes `sound: 'default'`, `priority: 'high'`, and `data: { notificationId, category, eventType, referenceType, referenceId, metadata }`.

#### `TC-NTF-44`: Multi-Device Partial Failure Sets `SENT`, Refreshes Good Token, Deactivates Bad Token
- **Traces To:** `GAP-NTF-07`, `.requirements/NOTIFICATIONS.md` §5.1
- **Priority / Type:** P0 / Unit (`NotificationsService.send`)
- **Preconditions:** User `1` has 2 active tokens: Token A (succeeds) and Token B (Expo returns `DeviceNotRegistered`).
- **Steps:**
  1. Call `send({ userId: 1, category: 'TRANSACTION', eventType: 'DEBIT_SUCCESS', ..., channel: 'BOTH' })`.
- **Expected Result:**
  - Notification saved with `deliveryStatus === 'SENT'`.
  - Token A remains `isActive === true` with refreshed `lastUsedAt`.
  - Token B is automatically updated to `isActive === false`.

#### `TC-NTF-45`: Push Transport Exception Never Rolls Back Persisted Row (`deliveryStatus = 'FAILED'`)
- **Traces To:** `.requirements/NOTIFICATIONS.md` §5.1
- **Priority / Type:** P0 / Unit (`NotificationsService.send`)
- **Preconditions:** User `1` has 1 active token; mock push notifier rejects with `Error('Network timeout')`.
- **Steps:**
  1. Call `send({ userId: 1, category: 'TRANSACTION', eventType: 'DEBIT_SUCCESS', ..., channel: 'BOTH' })`.
- **Expected Result:**
  - `send()` resolves cleanly (does not reject).
  - Row exists in `NOTIFICATIONS` with `deliveryStatus === 'FAILED'`.

#### `TC-NTF-46`: `sendBulk()` Dispatches Batch Without Aborting on Single Item `dedupKey` Collision/Error
- **Traces To:** `.requirements/NOTIFICATIONS.md` §1 & §5.1
- **Priority / Type:** P1 / Unit (`NotificationsService.sendBulk`)
- **Preconditions:** Users `1` and `2` exist; one item already exists with same `dedupKey`.
- **Steps:**
  1. Call `service.sendBulk([itemForUser1New, itemForUser1DuplicateDedup, itemForUser2New])`.
- **Expected Result:**
  - All valid items are processed; duplicate `dedupKey` item returns `deduplicated: true` cleanly while new items for User `1` and User `2` persist with `deduplicated: false`.

#### `TC-NTF-47`: `lib/push-notifier.ts` `EXPO_PUSH_ENABLED=false` Mock Capture, `<= 100` Chunking & Auth Header
- **Traces To:** `GAP-NTF-09`, `.requirements/NOTIFICATIONS.md` §5.1
- **Priority / Type:** P0 / Unit (`lib/push-notifier.ts`)
- **Preconditions:** Actual `lib/push-notifier.ts` module tested with mocked `fetch` + controlled `process.env`.
- **Steps:**
  1. With `EXPO_PUSH_ENABLED=false`, call `sendExpoPushMessages(messages)` -> verify capture queue records payload and zero external HTTP requests occur.
  2. With `EXPO_PUSH_ENABLED=true` and `EXPO_ACCESS_TOKEN='expo-secret-xyz'`, send `205` messages -> inspect `fetch` calls.
- **Expected Result:**
  - Step 1 does not call `fetch`; mock captured messages store matches input.
  - Step 2 issues `3` `fetch` calls (`100`, `100`, `5` messages) to `EXPO_PUSH_API_URL` with `Authorization: Bearer expo-secret-xyz`.

---

### Suite 7 — Admin Inbox & Operational Dispatch (`TC-NTF-48` to `TC-NTF-58`)

#### `TC-NTF-48`: `ADMIN_BIZ` and `SUPER_ADMIN` Can Access Own `/api/v1/admin/notifications` Inbox
- **Traces To:** `.requirements/NOTIFICATIONS.md` §4.2
- **Priority / Type:** P0 / Integration (`GET /api/v1/admin/notifications`)
- **Preconditions:** `ADMIN_BIZ` (`Admin 2`) and `SUPER_ADMIN` (`Admin 3`) each have notifications in `NOTIFICATIONS`.
- **Steps:**
  1. Call `GET /api/v1/admin/notifications?category=OPERATIONS&isRead=false` as `ADMIN_BIZ`.
  2. Call `GET /api/v1/admin/notifications` as `SUPER_ADMIN`.
- **Expected Result:**
  - Both return `200 OK` scoped strictly to their respective `adminId` + accurate `unreadCount`.

#### `TC-NTF-49`: Admin Cross-Admin & Customer Notification Access Blocked (`404 NOT_FOUND`)
- **Traces To:** `Isolation`
- **Priority / Type:** P0 / Integration (`GET /api/v1/admin/notifications/:notificationId`, `PATCH /:id/read`)
- **Preconditions:** Notification `31` owned by `Admin 2`; Notification `1` owned by `Customer 1`.
- **Steps:**
  1. As `Admin 1`, call `GET /api/v1/admin/notifications/31` and `PATCH /api/v1/admin/notifications/31/read`.
  2. As `Admin 1`, call `GET /api/v1/admin/notifications/1` and `PATCH /api/v1/admin/notifications/1/read`.
- **Expected Result:**
  - All 4 return `404 NOT_FOUND` without modifying target rows.

#### `TC-NTF-50`: Admin `PATCH /admin/notifications/:notificationId/read` & Invalid Param Validation
- **Traces To:** `.requirements/NOTIFICATIONS.md` §4.2
- **Priority / Type:** P1 / Integration
- **Preconditions:** Admin `1` owns unread notification `30`.
- **Steps:**
  1. Call `PATCH /api/v1/admin/notifications/30/read` as Admin `1`.
  2. Call `PATCH /api/v1/admin/notifications/not-an-int/read` as Admin `1`.
- **Expected Result:**
  - Step 1: `200 OK`, `isRead: true`, `readAt !== null`.
  - Step 2: `400 VALIDATION_ERROR`.

#### `TC-NTF-51`: Admin `PATCH /admin/notifications/read-all` Optional Category Filter
- **Traces To:** `GAP-NTF-05`, `.requirements/NOTIFICATIONS.md` §4.2
- **Priority / Type:** P1 / Integration
- **Preconditions:** Admin `1` owns 1 unread `OPERATIONS` and 1 unread `SYSTEM` notification; Admin `2` owns 1 unread `OPERATIONS` notification.
- **Steps:**
  1. Admin `1` calls `PATCH /api/v1/admin/notifications/read-all` with `{ category: 'OPERATIONS' }`.
  2. Check Admin `1` and Admin `2` unread counts.
- **Expected Result:**
  - Admin `1` sees `updatedCount: 1, unreadCount: 1` (`SYSTEM` stays unread); Admin `2` remains untouched (`unreadCount: 1`).

#### `TC-NTF-52`: `POST /admin/notifications/send` Rejects Missing `userId` (`CUSTOMER`) or `adminId` (`ADMIN`)
- **Traces To:** `GAP-NTF-04`, `.requirements/NOTIFICATIONS.md` §4.3
- **Priority / Type:** P0 / Integration (`POST /api/v1/admin/notifications/send`)
- **Preconditions:** `ADMIN_OPS` authenticated.
- **Steps:**
  1. Send `{ targetType: 'CUSTOMER', category: 'SYSTEM', eventType: 'NOTICE', title: 'T', body: 'B' }` without `userId`.
  2. Send `{ targetType: 'ADMIN', category: 'OPERATIONS', eventType: 'OPS_NOTE', title: 'T', body: 'B' }` without `adminId`.
- **Expected Result:**
  - Both return `400 VALIDATION_ERROR`.

#### `TC-NTF-53`: `POST /admin/notifications/send` Validates `eventType` Regex, Lengths & Enum Values
- **Traces To:** `.requirements/NOTIFICATIONS.md` §4.3
- **Priority / Type:** P1 / Integration
- **Preconditions:** `ADMIN_OPS` authenticated.
- **Steps:**
  1. Send lowercase `eventType: 'lower_case_event'`.
  2. Send empty `title: '   '` or `body` > 500 chars.
  3. Send invalid `targetType: 'GROUP'` or `category: 'FINANCE'`.
- **Expected Result:**
  - All return `400 VALIDATION_ERROR`.

#### `TC-NTF-54`: `POST /admin/notifications/send` Returns `404 NOT_FOUND` For Missing `userId` or `adminId`
- **Traces To:** `.requirements/NOTIFICATIONS.md` §4.3
- **Priority / Type:** P0 / Integration
- **Preconditions:** `ADMIN_OPS` authenticated.
- **Steps:**
  1. Send `targetType: 'CUSTOMER', userId: 999999`.
  2. Send `targetType: 'ADMIN', adminId: 999999`.
- **Expected Result:**
  - Both return `404 NOT_FOUND`.

#### `TC-NTF-55`: `POST /admin/notifications/send` Forces `channel: 'IN_APP'` for `ADMIN` / `ALL_ADMINS`
- **Traces To:** `GAP-NTF-04`, `.requirements/NOTIFICATIONS.md` §4.3
- **Priority / Type:** P1 / Integration
- **Preconditions:** `ADMIN_OPS` sends `{ targetType: 'ADMIN', adminId: 1, category: 'OPERATIONS', eventType: 'QUEUE_SPIKE', title: 'Spike', body: 'Check', channel: 'PUSH' }`.
- **Steps:**
  1. Call endpoint and inspect persisted row in store + mock push call count.
- **Expected Result:**
  - HTTP `201 Created`; persisted notification has `channel === 'IN_APP'`, `deliveryStatus === 'SENT'`, and push notifier was not invoked.

#### `TC-NTF-56`: `SUPER_ADMIN` Authorized to Dispatch via `POST /admin/notifications/send`
- **Traces To:** `.requirements/NOTIFICATIONS.md` §4.2
- **Priority / Type:** P1 / Integration
- **Preconditions:** `SUPER_ADMIN` (`Admin 3`) authenticated.
- **Steps:**
  1. Send targeted `CUSTOMER` announcement via `POST /api/v1/admin/notifications/send`.
- **Expected Result:**
  - HTTP `201 Created`, notification persisted for target customer.

#### `TC-NTF-57`: Broadcast `ALL_CUSTOMERS` With `dedupKey` Is Idempotent on Repeat Send
- **Traces To:** `.requirements/NOTIFICATIONS.md` §4.3
- **Priority / Type:** P1 / Integration
- **Preconditions:** `ADMIN_OPS` authenticated; 3 `ACTIVE` customers exist.
- **Steps:**
  1. Send `{ targetType: 'ALL_CUSTOMERS', ..., dedupKey: 'sys:bcast:dec' }` twice.
- **Expected Result:**
  - First call inserts 3 rows (`sys:bcast:dec:u1`, `u2`, `u3`).
  - Second call deduplicates all 3 without creating duplicate rows or throwing `500`/`409`.

#### `TC-NTF-58`: Unauthenticated Requests (`401 UNAUTHORIZED`) on All Admin Notification Routes
- **Traces To:** `RBAC`
- **Priority / Type:** P0 / Integration
- **Preconditions:** No `Authorization` header.
- **Steps:**
  1. Call `GET /api/v1/admin/notifications`, `GET /api/v1/admin/notifications/1`, `PATCH /api/v1/admin/notifications/1/read`, `PATCH /api/v1/admin/notifications/read-all`, `POST /api/v1/admin/notifications/send`.
- **Expected Result:**
  - All 5 return `401 UNAUTHORIZED`.

---

### Suite 8 — Security, Oracle Constraints, Edge Resilience & Postman Parity (`TC-NTF-59` to `TC-NTF-64`)

#### `TC-NTF-59`: Oracle `ORA-00001` Duplicate `DEDUP_KEY` Mapped to `409 CONFLICT` by Error Handler
- **Traces To:** `CODING_RULES.md`, `db/migrations/1733200000000`
- **Priority / Type:** P1 / Unit (`InMemoryNotificationsStore` + `errorHandler`)
- **Preconditions:** Row with non-null `dedupKey: 'direct:dup:key'` exists in `NOTIFICATIONS` store.
- **Steps:**
  1. Bypass service dedup lookup and directly save a second entity with the same `dedupKey: 'direct:dup:key'`.
  2. Pass thrown error through Express `errorHandler`.
- **Expected Result:**
  - Store throws `ORA-00001`; `errorHandler` maps it to HTTP `409 CONFLICT` without leaking SQL text.

#### `TC-NTF-60`: Oracle `chk_notif_days` (`ORA-02290`) & `chk_ntf_category` / `chk_dev_tokens_platform` Guards
- **Traces To:** `db/migrations/1733200000000`, `lib/middleware/error-handler.ts`
- **Priority / Type:** P1 / Unit
- **Preconditions:** `InMemoryNotificationsStore` + `errorHandler`.
- **Steps:**
  1. Save `NotificationPreferenceEntity` with `daysBefore: 99`.
  2. Save `NotificationEntity` with invalid category `'INVALID'`.
  3. Save `UserDeviceTokenEntity` with invalid platform `'WINDOWS'`.
- **Expected Result:**
  - Store rejects with `ORA-02290`; `errorHandler` maps to `400 CONSTRAINT_VIOLATION`.

#### `TC-NTF-61`: Static Express Routes Never Shadowed by `/:notificationId` Parameterized Route
- **Traces To:** `GAP-NTF-01`, `.requirements/NOTIFICATIONS.md` §4.2
- **Priority / Type:** P0 / Integration
- **Preconditions:** Customer `1` and `ADMIN_OPS` authenticated.
- **Steps:**
  1. Call `GET /api/v1/notifications/preferences`, `GET /api/v1/notifications/upcoming-preview`, `GET /api/v1/notifications/device-tokens`, `PATCH /api/v1/notifications/read-all`.
  2. Call `PATCH /api/v1/admin/notifications/read-all`, `POST /api/v1/admin/notifications/send`.
- **Expected Result:**
  - Zero `400 VALIDATION_ERROR` "notificationId must be a number" responses; every route resolves to its dedicated handler.

#### `TC-NTF-62`: Corrupt / Malformed `METADATA_JSON` in DB Handled Safely Without `500` Crash
- **Traces To:** `GAP-NTF-08`
- **Priority / Type:** P2 / Integration (`GET /api/v1/notifications`)
- **Preconditions:** Customer `1` owns a notification row where `metadataJson` is `"{corrupt-json"`.
- **Steps:**
  1. Call `GET /api/v1/notifications` and `GET /api/v1/notifications/:id` as Customer `1`.
- **Expected Result:**
  - Both return `200 OK` (with `metadata: null` or safe fallback), never `500 INTERNAL_SERVER_ERROR`, and never expose internal stack traces.

#### `TC-NTF-63`: Standard Error Envelope & Zero Secret/Stack Leakage Across Notification Failures
- **Traces To:** `CODING_RULES.md` §6, §9
- **Priority / Type:** P0 / Unit + Integration
- **Preconditions:** Forced errors across customer/admin notification endpoints (`400`, `401`, `403`, `404`).
- **Steps:**
  1. Inspect all error responses headers & bodies.
- **Expected Result:**
  - Every error includes `x-request-id` header, `{ success: false, error: { code, message, requestId } }`, and never exposes `passwordHash`, JWT secrets, `EXPO_ACCESS_TOKEN`, or raw SQL.

#### `TC-NTF-64`: Environment Guard (`EXPO_PUSH_ENABLED=false`) & Postman Collection Parity (15 Requests)
- **Traces To:** `GAP-NTF-09`, `CODING_RULES.md` §10.1
- **Priority / Type:** P0 / Unit + Spec Parity
- **Preconditions:** `postman/wondr-subsync.postman_collection.json` and `postman/wondr-subsync.postman_environment.json`.
- **Steps:**
  1. Verify `EXPO_PUSH_ENABLED === 'false'` in test execution guard.
  2. Verify Postman `Notifications` folder contains all 15 endpoints (10 Customer + 5 Admin), uses `{{baseUrl}}`, `{{customerAccessToken}}`, `{{adminAccessToken}}`, `{{notificationId}}`, `{{deviceTokenId}}`, `{{expoPushToken}}`, includes status test scripts, and contains valid JSON with zero secrets.
- **Expected Result:**
  - `EXPO_PUSH_ENABLED === 'false'` active; Postman files parse validly and cover 100% of Notification endpoints.

---

## 6. Automation Blueprint

| File | Purpose |
| :--- | :--- |
| [notifications-test-helpers.ts](file:///c:/hacktiv8/alp/sc/core-be/test/helpers/notifications-test-helpers.ts) | In-memory TypeORM `DataSource` covering Users, Admins, Accounts, Billers, Mandates, NotificationPreferences, Notifications, and UserDeviceTokens, Oracle constraints, `QueryBuilder` (`update().set().where().execute()`), `seedDefaults()`, and `createMockPushNotifier()` |
| [notifications.service.test.ts](file:///c:/hacktiv8/alp/sc/core-be/test/unit/notifications.service.test.ts) | Jest unit suite for `NotificationsService` (`evaluatePriceHike`, `buildReminderPayload`, `send`, `sendBulk`, `dedupKey`, Exclusive Arc, Expo channelId/badge/cleanup) + `lib/push-notifier.ts` + Oracle error mapping |
| [notifications.integration.test.ts](file:///c:/hacktiv8/alp/sc/core-be/test/integration/notifications.integration.test.ts) | Supertest suite against `src/app.ts` covering all 15 Customer + Admin HTTP routes, RBAC, isolation, route precedence, Zod validations, and error envelope checks |
| [wondr-subsync.postman_collection.json](file:///c:/hacktiv8/alp/sc/core-be/postman/wondr-subsync.postman_collection.json) | `Notifications` folder (15 requests with assertions & variables) |
| [wondr-subsync.postman_environment.json](file:///c:/hacktiv8/alp/sc/core-be/postman/wondr-subsync.postman_environment.json) | Placeholder variables (`notificationId`, `deviceTokenId`, `expoPushToken`) |
