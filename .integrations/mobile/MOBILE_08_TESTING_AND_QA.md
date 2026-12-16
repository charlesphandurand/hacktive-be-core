# 08 — Local Backend Setup, QA Recipes & Test Traceability

> **Backend test suites:** `test/integration/*.integration.test.ts` & `test/test-cases/*_TEST_CASES.md`  
> **Postman collection:** `postman/wondr-subsync.postman_collection.json`

---

## 1. Running `core-be` Locally for Mobile Development

```bash
# Inside core-be/
cp .env.example .env           # verify ORACLE_PWD, ORACLE_USER=SUBSYNC, ORACLE_PASSWORD, JWT_*, EXPO_PUSH_ENABLED
# Ensure Oracle Database 23ai Free container is running and healthy (`docker ps`), matching ORACLE_PWD
npm run db:setup               # runs db:init (create/sync user) + migrations + demo seed
npm run dev                    # starts Express on http://localhost:3000
```

Verify health: `GET http://localhost:3000/health` → `{ "status": "ok", "database": "connected" }`.

### Connecting from Devices

| Client Target | `EXPO_PUBLIC_API_BASE_URL` | Notes |
| :--- | :--- | :--- |
| Android Emulator | `http://10.0.2.2:3000` | `10.0.2.2` routes to host `localhost` |
| iOS Simulator | `http://localhost:3000` | Direct host loopback |
| Physical Phone (LAN) | `http://<HOST_LAN_IP>:3000` | Phone & laptop on same Wi-Fi; allow TCP `3000` in OS firewall. On Android 9+, enable `usesCleartextTraffic: true` in dev builds for HTTP. |
| Physical Phone (Remote) | `https://<ngrok-or-tunnel>` | Works without cleartext config; ideal for testing real Face ID / Fingerprint + Expo Push. |

---

## 2. QA Recipes Using Admin Ops Endpoints

Some mobile experiences (H-3 reminders, Day-H auto-debits, biller maintenance banners, push notifications) are triggered by the backend scheduler or BNI Ops. You can trigger them on demand during mobile QA by logging in as `budi.ops` (`ADMIN_OPS`).

### 2.1 Get an Admin Ops Token
```bash
curl -s -X POST http://localhost:3000/api/v1/auth/admin/login \
  -H "Content-Type: application/json" \
  -d '{"username":"budi.ops","password":"Password123!"}'
```
Copy `data.accessToken` as `$ADMIN_TOKEN`.

### 2.2 Trigger H-3 Reminder + Push Notification
Dimas has `Spotify Premium` on `billingCycleDay: 25` with default `daysBefore: 3` → trigger `2026-12-22`:
```bash
curl -X POST http://localhost:3000/api/v1/admin/scheduler/run-reminders \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"targetDate":"2026-12-22"}'
```
Check the mobile app's **Inbox** (`GET /notifications`) and lock screen (if `EXPO_PUSH_ENABLED=true`).

### 2.3 Trigger Day-H Auto-Debit (Zero Biometric Prompt)
```bash
curl -X POST http://localhost:3000/api/v1/admin/scheduler/run-debits \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"targetDate":"2026-12-25"}'
```
Check the mobile app's **Account Balance**, **Transactions** (`GET /transactions`), **E-Receipt**, and `DEBIT_SUCCESS` notification. Re-running the same `targetDate` confirms idempotency (`skippedAlreadySettled` increments, balance unchanged).

### 2.4 Test Maintenance Circuit Breaker (`503 BILLER_IN_MAINTENANCE`)
```bash
# Put PLN Postpaid (billerId=3) into MAINTENANCE
curl -X PATCH http://localhost:3000/api/v1/admin/billers/3/status \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"status":"MAINTENANCE"}'

# Restore to ACTIVE when done
curl -X PATCH http://localhost:3000/api/v1/admin/billers/3/status \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"status":"ACTIVE"}'
```

### 2.5 Send an Instant Test Push Notification to Dimas (`userId: 1`)
```bash
curl -X POST http://localhost:3000/api/v1/admin/notifications/send \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "targetType": "CUSTOMER",
    "userId": 1,
    "category": "SYSTEM",
    "eventType": "QA_PUSH_TEST",
    "title": "Test Push from SubSync",
    "body": "Tap to verify deep-link handling.",
    "referenceType": "MANDATE",
    "referenceId": "1",
    "channel": "BOTH"
  }'
```

---

## 3. Backend Integration Test Traceability Matrix

Every mobile flow corresponds directly to automated Supertest cases in `test/integration/`:

| Mobile Flow | Key Backend Test IDs | Test File |
| :--- | :--- | :--- |
| Customer Register & Login | `TC-AUTH-01..03`, `TC-AUTH-10..16` | `test/integration/auth.integration.test.ts` |
| Access Token Expiry & Single-Flight Refresh | `TC-AUTH-06`, `TC-AUTH-34..38`, `TC-AUTH-47` | `test/integration/auth.integration.test.ts` |
| Logout & Multi-Device Isolation | `TC-AUTH-07`, `TC-AUTH-39..43` | `test/integration/auth.integration.test.ts` |
| Biometric Enroll, Challenge, Verify, Revoke | `TC-AUTH-08`, `TC-AUTH-09`, `TC-AUTH-59..73` | `test/integration/auth.integration.test.ts` |
| Accounts & Balance Precision | `TC-ACC-01..03` | `test/integration/accounts.integration.test.ts` |
| Biller Catalog, Regex & Dynamic Inquiry | `TC-BIL-01..03`, `TC-BIL-07` | `test/integration/billers.integration.test.ts` |
| Biometric Mandate Binding & Prechecks | `TC-MND-01..05`, `TC-MND-08..18` | `test/integration/subscriptions.integration.test.ts` |
| Calendar Month-End Clamping & Decimal Totals | `TC-MND-06`, `TC-MND-26..34` | `test/integration/subscriptions.integration.test.ts` |
| Pause / Resume / Irreversible Terminate | `TC-MND-07`, `TC-MND-40..43` | `test/integration/subscriptions.integration.test.ts` |
| Customer History & E-Receipt Isolation | `TC-TX-08` | `test/integration/transactions.integration.test.ts` |
| Inbox, Read State, Prefs, Price Hike, Expo Push | `TC-NTF-01..10`, `TC-NTF-15..23`, `TC-NTF-29..39` | `test/integration/notifications.integration.test.ts` |

Run the backend test suite anytime to verify contract behavior:
```bash
npm run test:unit
npm run test:integration
```

---

## 4. Mobile Pre-Release QA Checklist

- [ ] **Session & Refresh:** Force-expire access token (or wait 15 min) and fire 2 parallel screens — single-flight refresh succeeds without logging the user out.
- [ ] **Biometric Enrollment (Android & iOS Dev Build):** `POST /auth/biometrics/enroll` returns `201` on first enroll and `200` on re-enroll without `400 INVALID_PUBLIC_KEY`.
- [ ] **Biometric Mandate Registration:** End-to-end `challenge -> Face ID/Fingerprint sign -> POST /subscriptions` succeeds with `201` (and does **not** call `/biometrics/verify` first).
- [ ] **Biometric Cancel & Timeout:** Cancelling the OS biometric sheet keeps form state intact; waiting > 120 s recovers gracefully with a fresh challenge.
- [ ] **Biometric Revocation:** Disabling biometrics in Settings calls `DELETE /auth/biometrics/:deviceId` and deletes local hardware keys.
- [ ] **Maintenance Circuit Breaker:** Toggling a biller to `MAINTENANCE` disables inquiry/registration cleanly with a user-friendly banner.
- [ ] **Mandate State Machine:** Pause → Resume works; Cancel (`TERMINATED`) disables Pause/Resume buttons and offers "Subscribe Again".
- [ ] **Month-End Calendar:** Switching calendar to `2026-02` clamps day `31` mandates to `2026-02-28` and displays exact IDR totals.
- [ ] **Expo Push & Logout:** Physical device receives push on `subsync-alerts` / `subsync-transactions`, tapping deep-links to the right screen, and logout deactivates `deviceTokenId` before revoking the refresh token.
