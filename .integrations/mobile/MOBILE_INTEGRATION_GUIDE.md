# wondr SubSync — Mobile Integration Guide (React Native + Expo)

> **Audience:** Mobile engineers building the `wondr by BNI` SubSync experience with **React Native + Expo**.
> **Backend:** `wondr-subsync-core-be` (Express + TypeORM + Oracle 23ai), base path `/api/v1`.
> **Source of truth:** This guide was written against the actual route/controller/service code in `src/**`, the feature specs in `.requirements/*.md`, and the Jest/Supertest suites in `test/integration/*.integration.test.ts`. Where the spec and the code differ, **the code wins** and the difference is called out.

---

## 1. Guide Map

| # | File | What it covers |
| :--- | :--- | :--- |
| 0 | `MOBILE_INTEGRATION_GUIDE.md` (this file) | Architecture, conventions, endpoint matrix, screen → endpoint map, seed data |
| 1 | [`MOBILE_01_PROJECT_SETUP_AND_API_CLIENT.md`](./MOBILE_01_PROJECT_SETUP_AND_API_CLIENT.md) | Expo project setup, `app.config.ts`, env, typed API client, error model, token storage, auto-refresh interceptor |
| 2 | [`MOBILE_02_AUTH_AND_SESSION.md`](./MOBILE_02_AUTH_AND_SESSION.md) | Register, login, `/me`, refresh rotation, logout, session bootstrap, `AuthProvider` |
| 3 | [`MOBILE_03_BIOMETRICS.md`](./MOBILE_03_BIOMETRICS.md) | **Biometric key enrollment, challenge-response signing, server verification, mandate consent, revocation, biometric app-unlock** |
| 4 | [`MOBILE_04_ACCOUNTS_AND_BILLERS.md`](./MOBILE_04_ACCOUNTS_AND_BILLERS.md) | Funding accounts & balances, biller catalog, regex pre-validation, bill inquiry |
| 5 | [`MOBILE_05_SUBSCRIPTION_MANDATES.md`](./MOBILE_05_SUBSCRIPTION_MANDATES.md) | Mandate registration wizard (with biometrics), list, calendar, detail, pause/resume/cancel |
| 6 | [`MOBILE_06_TRANSACTIONS_AND_RECEIPTS.md`](./MOBILE_06_TRANSACTIONS_AND_RECEIPTS.md) | Auto-debit history, filters, e-receipt |
| 7 | [`MOBILE_07_NOTIFICATIONS_AND_PUSH.md`](./MOBILE_07_NOTIFICATIONS_AND_PUSH.md) | Inbox, read state, reminder preferences, upcoming preview, Expo Push token registration, deep links |
| 8 | [`MOBILE_08_TESTING_AND_QA.md`](./MOBILE_08_TESTING_AND_QA.md) | Running the backend locally, seed accounts, triggering scheduler jobs, test-case traceability, QA checklist |

Recommended reading order: **0 → 1 → 2 → 3 → 5** (then 4, 6, 7, 8 as needed).

---

## 2. What the Mobile App Does (Business Summary)

wondr SubSync is a **Smart Recurring & Subscription Hub** inside the wondr by BNI app. A customer:

1. **Logs in** with email/password (`USERS` domain). Admins (`ADMIN_USERS`) use a separate web portal; their tokens are rejected by every customer route with `403 FORBIDDEN`.
2. **Enrolls a device biometric key** (RSA-2048 or ECDSA P-256 public key, private key stays in the device Secure Enclave/Keystore).
3. **Browses billers** (Spotify, Netflix, PLN Postpaid, IndiHome …), validates the customer reference (email / meter number) and sees the bill amount + BNI fee.
4. **Registers an auto-debit mandate** — picks an `ACTIVE` funding account and a billing day (1–31), then signs a server challenge with **Fingerprint / Face ID once**. Future monthly debits run with **zero** biometric prompts.
5. **Monitors** a monthly calendar of commitments, the transaction history / e-receipts, and an inbox of reminders (H-X), price-hike alerts (> 20 %), and debit success/failure notices delivered via **Expo Push**.
6. **Controls** mandates with one tap: Pause, Resume, Cancel (Terminate is irreversible).

Backend automation the app should be aware of (times are **WIB / Asia/Jakarta, UTC+7**):

| Time (WIB) | Job | Effect visible in the app |
| :--- | :--- | :--- |
| 05:00 | H-X reminder dispatcher | `SUBSCRIPTION` notification (`MANDATE_REMINDER` or `PRICE_HIKE_ALERT`) + push, unless the user enabled *Silent Auto-Debit* (`isEnabled=false`) |
| 05:15 | Day-H auto-debit runner | `TRANSACTION_LOGS` row + `TRANSACTION` notification (`DEBIT_SUCCESS` / `DEBIT_FAILED`) + push |

Billing days 29/30/31 are **clamped** to the last day of shorter months (e.g. day 31 → Feb 28, or Feb 29 in leap years).

---

## 3. High-Level Architecture

```mermaid
flowchart LR
  subgraph Device["Mobile Device (Expo app)"]
    UI["Screens (expo-router)"]
    API["API client (axios + interceptors)"]
    SS["expo-secure-store (tokens, deviceId)"]
    BIO["Biometric key provider (Keystore / Secure Enclave)"]
    PUSH["expo-notifications"]
  end

  subgraph BE["core-be /api/v1"]
    AUTH["/auth"]
    ACC["/accounts"]
    BIL["/billers"]
    SUB["/subscriptions"]
    TX["/transactions"]
    NTF["/notifications"]
  end

  EXPO["Expo Push Service (FCM v1 / APNs)"]

  UI --> API
  API --> SS
  UI --> BIO
  API --> AUTH
  API --> ACC
  API --> BIL
  API --> SUB
  API --> TX
  API --> NTF
  NTF -. "push via scheduler and transactions" .-> EXPO
  EXPO -.-> PUSH
```

---

## 4. Global API Conventions (applies to every endpoint)

### 4.1 Base URL & headers

| Item | Value |
| :--- | :--- |
| Base URL | `${API_BASE_URL}/api/v1` (e.g. `http://10.0.2.2:3000/api/v1` on Android emulator) |
| Health | `GET ${API_BASE_URL}/health` (no `/api/v1` prefix) → `{ status, database, uptimeSeconds, … }` |
| Content type | `Content-Type: application/json` (body limit **1 MB**, larger → `413 PAYLOAD_TOO_LARGE`) |
| Auth | `Authorization: Bearer <accessToken>` (exactly `Bearer` + one space + token; anything else → `401 UNAUTHORIZED`) |
| Tracing | Optional `x-request-id: <uuid>`. The server echoes it (or generates one) in the `x-request-id` response header **and** in `error.requestId`. Log it for support tickets. |
| CORS | Not relevant for native apps (requests without `Origin` are always allowed). Only Expo **web** builds need their origin in `ALLOWED_ORIGINS`. |

### 4.2 Response envelopes

**Success (single object or array):**
```json
{ "success": true, "message": "Customer accounts retrieved", "data": { } }
```

**Success (paginated):** — used by billers, transactions, notifications
```json
{
  "success": true,
  "message": "Transactions retrieved",
  "data": [ ],
  "meta": { "page": 1, "limit": 20, "total": 42, "totalPages": 3 }
}
```
> ⚠️ For `GET /notifications`, `data` is an **object** `{ unreadCount, items: [] }`, not an array. `meta` is still at the top level.

**Error:**
```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": [{ "field": "billingCycleDay", "reason": "Number must be less than or equal to 31" }],
    "requestId": "4f6c1c2e-…"
  }
}
```
`details` only appears for validation errors. **Always branch on `error.code`, never on `message`.**

### 4.3 Global error codes

| HTTP | `error.code` | Meaning / client action |
| :--- | :--- | :--- |
| 400 | `VALIDATION_ERROR` | Zod validation failed. Show `details[].field/reason` inline. |
| 400 | `INVALID_JSON` | Malformed JSON body (client bug). |
| 401 | `UNAUTHORIZED` | Missing/malformed `Authorization` header. → go to Login. |
| 401 | `TOKEN_EXPIRED` | Access token expired (15 min). → **refresh + retry once** (see guide 1). |
| 401 | `INVALID_TOKEN` | Tampered/foreign token. → clear session, go to Login. |
| 403 | `FORBIDDEN` | Wrong actor (admin token on customer route) or not the owner. |
| 403 | `ACCOUNT_SUSPENDED` | User suspended. → clear session, show blocking message. |
| 404 | `ROUTE_NOT_FOUND` | Wrong path/method (client bug). |
| 409 | `CONFLICT` / `RESOURCE_BUSY` | DB unique violation / row lock contention. `RESOURCE_BUSY` → retry after a short delay. |
| 413 | `PAYLOAD_TOO_LARGE` | Body > 1 MB. |
| 500 | `INTERNAL_SERVER_ERROR` | Show generic error + `requestId`. |
| 503 | `SERVICE_UNAVAILABLE` family | See module-specific codes (`BILLER_IN_MAINTENANCE`, `PARTNER_TIMEOUT`, `PARTNER_UNAVAILABLE`). |

> ⚠️ **Not every 401 is a session problem.** `INVALID_CREDENTIALS`, `INVALID_BIOMETRIC_CHALLENGE` and `INVALID_BIOMETRIC_SIGNATURE` are also `401`. Only `TOKEN_EXPIRED` should trigger an automatic refresh.

### 4.4 Data type rules

| Kind | Format | Mobile handling |
| :--- | :--- | :--- |
| Money | **String with exactly 2 decimals** (`"54990.00"`), currency always `IDR` | Never use JS floats for arithmetic/comparison. Use integer cents (`BigInt`) or `decimal.js`. Format with `Intl.NumberFormat('id-ID')` → `Rp 54.990`. |
| IDs | Positive integers (`accountId`, `billerId`, `mandateId`, …) | Send as **numbers** in JSON bodies (`accountId: 1`, not `"1"`). |
| Timestamps | ISO-8601 UTC (`"2026-12-25T05:15:02.000Z"`) | Convert to WIB for display. |
| Dates | `YYYY-MM-DD` (`effectiveDueDate`), months `YYYY-MM` | Treat as calendar dates (no timezone conversion). |
| Booleans | JSON `true/false` (DB `'Y'/'N'` is hidden) | — |
| Query booleans | String `'true'` / `'false'` (e.g. `?isRead=false`) | — |

---

## 5. Customer Endpoint Matrix (everything the mobile app calls)

All routes are prefixed with `/api/v1`. "Auth" = requires `Authorization: Bearer <customer accessToken>`; admin tokens get `403 FORBIDDEN`.

| Module | Method & Path | Auth | Purpose | Guide |
| :--- | :--- | :---: | :--- | :---: |
| Auth | `POST /auth/customer/register` | — | Sandbox self-registration (creates default reminder prefs) | 2 |
| Auth | `POST /auth/customer/login` | — | Email/password login → access (15 m) + refresh (7 d) | 2 |
| Auth | `POST /auth/refresh` | — | Rotate refresh token, new token pair | 1, 2 |
| Auth | `POST /auth/logout` | optional | Revoke a refresh token | 2 |
| Auth | `GET /auth/me` | ✅ | Current customer profile | 2 |
| Biometric | `POST /auth/biometrics/enroll` | ✅ | Upsert device public key | 3 |
| Biometric | `POST /auth/biometrics/challenge` | ✅ | Issue single-use 120 s challenge | 3 |
| Biometric | `POST /auth/biometrics/verify` | ✅ | Verify signature → 5-min `biometricAssertionToken` | 3 |
| Biometric | `DELETE /auth/biometrics/:deviceId` | ✅ | Revoke device key | 3 |
| Accounts | `GET /accounts/me?status=` | ✅ | List own accounts & balances | 4 |
| Accounts | `GET /accounts/:accountId` | ✅ | Single own account | 4 |
| Billers | `GET /billers?category=&search=&status=&page=&limit=` | ✅ | Catalog (default `ACTIVE`) | 4 |
| Billers | `GET /billers/:billerId` | ✅ | Biller detail (incl. `regexValidator`) | 4 |
| Billers | `POST /billers/:billerId/inquiry` | ✅ | Validate ref + get amount/fee | 4 |
| Subscriptions | `POST /subscriptions` | ✅ | Register mandate **with biometric signature** | 3, 5 |
| Subscriptions | `GET /subscriptions?status=&category=` | ✅ | List own mandates | 5 |
| Subscriptions | `GET /subscriptions/calendar?month=YYYY-MM` | ✅ | Monthly commitment calendar | 5 |
| Subscriptions | `GET /subscriptions/:mandateId` | ✅ | Mandate detail + last 10 transactions | 5 |
| Subscriptions | `PATCH /subscriptions/:mandateId/status` | ✅ | Pause / Resume / Terminate | 5 |
| Transactions | `GET /transactions?page=&limit=&status=&mandateId=&fromDate=&toDate=` | ✅ | Debit history | 6 |
| Transactions | `GET /transactions/:transactionId/receipt` | ✅ | E-receipt | 6 |
| Notifications | `GET /notifications?category=&isRead=&page=&limit=` | ✅ | Inbox + `unreadCount` | 7 |
| Notifications | `GET /notifications/:notificationId` | ✅ | Single notification | 7 |
| Notifications | `PATCH /notifications/:notificationId/read` | ✅ | Mark one read | 7 |
| Notifications | `PATCH /notifications/read-all` | ✅ | Mark all (or one category) read | 7 |
| Notifications | `GET /notifications/preferences` | ✅ | Reminder prefs (auto-provisions H-3) | 7 |
| Notifications | `PUT /notifications/preferences` | ✅ | Update `daysBefore` / `isEnabled` / `alertOnPriceHike` | 7 |
| Notifications | `GET /notifications/upcoming-preview` | ✅ | Live preview of upcoming debits | 7 |
| Push | `PUT /notifications/device-tokens` | ✅ | Register/refresh Expo push token | 7 |
| Push | `GET /notifications/device-tokens` | ✅ | List active push tokens | 7 |
| Push | `DELETE /notifications/device-tokens/:deviceTokenId` | ✅ | Deactivate push token (logout) | 7 |

Admin-only prefixes (`/admin/billers`, `/admin/transactions`, `/admin/notifications`, `/admin/scheduler`, `/admin/analytics`) are **not** used by the mobile app (see guide 8 for using them during QA).

---

## 6. Screen → Endpoint Map

| Screen | Calls (in order) |
| :--- | :--- |
| Splash / Session bootstrap | read tokens from SecureStore → `GET /auth/me` (auto-refresh on `TOKEN_EXPIRED`) |
| Login | `POST /auth/customer/login` → `PUT /notifications/device-tokens` → (optional) biometric enrollment prompt |
| Biometric setup (Settings) | `POST /auth/biometrics/enroll` · disable: `DELETE /auth/biometrics/:deviceId` |
| Home / Dashboard | `GET /subscriptions/calendar` · `GET /notifications?limit=1` (badge) · `GET /notifications/upcoming-preview` |
| Biller catalog | `GET /billers?category=…&search=…` |
| Biller detail / Ref entry | `GET /billers/:id` → client regex check → `POST /billers/:id/inquiry` |
| Mandate wizard – funding | `GET /accounts/me?status=ACTIVE` |
| Mandate wizard – confirm | `POST /auth/biometrics/challenge` → OS biometric prompt (sign) → `POST /subscriptions` |
| My subscriptions | `GET /subscriptions?status=…&category=…` |
| Mandate detail | `GET /subscriptions/:id` · actions: `PATCH /subscriptions/:id/status` |
| Calendar | `GET /subscriptions/calendar?month=YYYY-MM` |
| History | `GET /transactions?page=…` |
| E-receipt | `GET /transactions/:id/receipt` |
| Inbox | `GET /notifications` · `PATCH /notifications/:id/read` · `PATCH /notifications/read-all` |
| Reminder settings | `GET /notifications/preferences` · `PUT /notifications/preferences` |
| Logout | `DELETE /notifications/device-tokens/:id` → `POST /auth/logout` → wipe SecureStore |

---

## 7. End-to-End Happy Path

```mermaid
sequenceDiagram
  autonumber
  participant U as User
  participant App as Expo App
  participant BE as core-be
  participant OS as Keystore / Secure Enclave

  U->>App: email + password
  App->>BE: POST /auth/customer/login
  BE-->>App: accessToken, refreshToken, user
  App->>BE: PUT /notifications/device-tokens
  App->>OS: createKeys()
  OS-->>App: publicKey (Base64 SPKI)
  App->>BE: POST /auth/biometrics/enroll
  U->>App: choose Spotify, ref, account, day 25
  App->>BE: POST /billers/1/inquiry
  BE-->>App: amount, bniFee, totalPayable
  App->>BE: POST /auth/biometrics/challenge
  BE-->>App: challenge (TTL 120 s)
  App->>OS: sign(challenge) with biometric prompt
  U->>OS: Fingerprint / Face ID
  OS-->>App: signature (Base64)
  App->>BE: POST /subscriptions with biometricAuth
  BE-->>App: 201 mandate ACTIVE, isBiometricVerified true
  Note over BE: Day-H 05:15 WIB auto-debit, no prompt
  BE-->>App: Expo push DEBIT_SUCCESS
```

---

## 8. Seed Data (local / sandbox)

Created by `npm run db:seed`. Default password for **all** seeded identities: `Password123!`

| Role | Login | Notes |
| :--- | :--- | :--- |
| Customer | `dimas.aditya@gmail.com` | CIF `CIF991001`, account `0987654321` (BNI TAPLUS MUDA, `8500000.00`), mandates: Spotify (day 25), Netflix (day 28) |
| Customer | `ratna.sari@gmail.com` | CIF `CIF991002`, account `0123456789` (BNI TAPLUS BISNIS, `18250000.00`), mandate: PLN Postpaid `512345678901` (day 20) |
| Admin (Ops) | `budi.ops` | `ADMIN_OPS` — can trigger scheduler / retry queue (QA only) |
| Admin (Biz) | `sari.biz` | `ADMIN_BIZ` — biller CRUD / analytics (QA only) |

| Biller | Code | Nature | Amount | BNI fee | Ref regex |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Spotify Premium | `SPOTIFY_PREM` | FIXED | 54990.00 | 1500.00 | email |
| Netflix Standard | `NETFLIX_STD` | FIXED | 186000.00 | 2000.00 | email |
| PLN Postpaid | `PLN_POST` | DYNAMIC | inquiry (mock `1850000.00`) | 2500.00 | `^[0-9]{11,12}$` |
| IndiHome | `TELKOM_INDI` | DYNAMIC | inquiry (mock `425000.00`) | 2500.00 | `^[0-9]{12}$` |

> ⚠️ The seeded `USER_BIOMETRICS` rows (`device-ios-dimas-001`, `device-android-ratna-001`) contain public keys whose private keys **do not exist on any phone**. Your app must enroll its **own** `deviceId` + key (see guide 3).

---

## 9. Known Spec-vs-Code Differences & Backend Gaps (read before building)

| Topic | What the code actually does | Mobile impact |
| :--- | :--- | :--- |
| Mandate biometric payload | `POST /subscriptions` takes `biometricAuth: { deviceId, challenge, signature }` and verifies it itself. It does **not** accept `biometricAssertionToken`. | Do **not** call `/biometrics/verify` before `/subscriptions` with the same challenge — the challenge is single-use and would be burnt. |
| `biometricAssertionToken` | Issued by `/biometrics/verify` (5 min JWT, `purpose: BIOMETRIC_ASSERTION`) but **not consumed by any endpoint** today. | Use `/verify` only for "test my biometrics" or server-side audited step-up flows. |
| Biometric login | No endpoint logs a user in with a biometric signature (challenge requires a valid access token). | "Login with Face ID" must be implemented as a **local unlock of the stored refresh token** (guide 3 §9). |
| List my biometric devices | No endpoint. | Track enrollment state locally; self-heal on `404 BIOMETRIC_DEVICE_NOT_FOUND`. |
| Challenge store | In-memory, per process, lost on restart. | `401 INVALID_BIOMETRIC_CHALLENGE` after a server restart → just request a new challenge. Multi-instance deployments need sticky sessions or a shared store. |
| Biller catalog filter | Spec mentions `includeMaintenance=true`; code uses `?status=ACTIVE|MAINTENANCE` (default `ACTIVE`). | Use `status=MAINTENANCE` to show "under maintenance" billers. |
| Security notifications | Spec lists `BIOMETRIC_ENROLLED/REVOKED` notifications; auth service does not emit them yet. | Don't wait for them. |
| Transaction date filters | `fromDate/toDate` as `YYYY-MM-DD` are interpreted as **WIB (`+07:00`)** day boundaries (`00:00:00.000+07:00` to `23:59:59.999+07:00`). | Pass `YYYY-MM-DD` directly for WIB calendar days, or pass explicit ISO timestamps with offset. |
| Enrollment step-up | `/biometrics/enroll` only requires an access token. | Recommended UX: ask for the password again (client-side) before enabling biometrics. |
