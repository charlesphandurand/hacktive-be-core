# QA Automation Test Case Specification — Authentication, Session Management & Biometrics (`AUTH`)

> **Module:** `MOD-01: Auth & Session Management`  
> **Feature IDs:** `FT-AUTH-01`, `FT-AUTH-02`, `FT-AUTH-03`, `FT-MND-01`  
> **Backlog IDs:** `PB-AUTH-01`, `PB-AUTH-02`, `PB-AUTH-03`, `PB-AUTH-04`  
> **Service:** `wondr-subsync-core-be` (`/api/v1/auth`)  
> **Target Consumers:** `wondr by BNI` Mobile App (React Native) & `wondr SubSync Operations Portal` (React.js Web)  
> **Authoritative Sources:** `.requirements/AUTH.md`, `.requirements/CODING_RULES.md`, `.requirements/DATABASE_SCHEMA.md`, cross-module RBAC specs (`ACCOUNTS.md`, `BILLERS.md`, `SUBSCRIPTIONS.md`, `NOTIFICATIONS.md`, `TRANSACTIONS.md`, `SCHEDULER.md`, `ANALYTICS.md`), `src/auth/auth.model.ts`, `src/app.ts`, `lib/errors.ts`, `lib/logger.ts`, `lib/response.ts`, `lib/middleware/error-handler.ts`, `db/migrations/1733100000000-InitialSchema.ts`, `db/seeds/seed.ts`

---

## 1. Document Control & QA Scope

### 1.1 Implementation Readiness Status (Pre-Automation Note)
As of document creation, only `src/auth/auth.model.ts` (TypeORM entities: `UserEntity`, `AdminUserEntity`, `UserBiometricEntity`, `RefreshTokenEntity`), foundation HTTP/error/logger/response utilities (`src/app.ts`, `lib/errors.ts`, `lib/logger.ts`, `lib/response.ts`, `lib/middleware/error-handler.ts`), and database schema/seed scripts (`db/migrations/1733100000000-InitialSchema.ts`, `db/seeds/seed.ts`) exist in the repository. The executable feature files (`src/auth/auth.route.ts`, `src/auth/auth.controller.ts`, `src/auth/auth.service.ts`, `lib/jwt.ts`, `lib/crypto.ts`, `lib/middleware/authenticate.ts`, `lib/middleware/authorize.ts`, `lib/middleware/validate.ts`) are not yet implemented. This specification serves as the strict QA contract for TDD/implementation and subsequent Jest + Supertest + Postman automation.

### 1.2 Endpoints in Scope (`/api/v1/auth`)

| # | Method | Path | Auth / Actor | Feature / Requirement |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `POST` | `/api/v1/auth/customer/register` | Public | `FT-AUTH-01` (dev/sandbox helper + default `NOTIFICATION_PREFERENCES`) |
| 2 | `POST` | `/api/v1/auth/customer/login` | Public | `FT-AUTH-01` (Mobile customer login, 15m Access / 7d Refresh) |
| 3 | `POST` | `/api/v1/auth/admin/login` | Public | `FT-AUTH-02` (Web admin login, 15m Access / 1d Refresh + RBAC role) |
| 4 | `POST` | `/api/v1/auth/refresh` | Public (Refresh Token) | `FT-AUTH-01` / `FT-AUTH-02` (Strict rotation + `chk_rt_owner`) |
| 5 | `POST` | `/api/v1/auth/logout` | Authenticated or Refresh Token | `FT-AUTH-03` (Immediate `IS_REVOKED = 'Y'` revocation) |
| 6 | `GET` | `/api/v1/auth/me` | Authenticated (`CUSTOMER` or `ADMIN`) | `FT-AUTH-01` / `FT-AUTH-02` (Safe profile DTO, no `passwordHash`) |
| 7 | `POST` | `/api/v1/auth/biometrics/enroll` | `CUSTOMER` | `FT-MND-01` (RSA-2048 / ECDSA P-256 SPKI key upsert) |
| 8 | `POST` | `/api/v1/auth/biometrics/challenge` | `CUSTOMER` | `FT-MND-01` (32-byte hex nonce, 120s TTL) |
| 9 | `POST` | `/api/v1/auth/biometrics/verify` | `CUSTOMER` | `FT-MND-01` (RSA-SHA256 / ECDSA-SHA256 verify + `biometricAssertionToken`) |
| 10 | `DELETE` | `/api/v1/auth/biometrics/:deviceId` | `CUSTOMER` | `FT-MND-01` (Device biometric revocation `IS_ACTIVE = 'N'`) |

### 1.3 Standard Test Environment & Quality Gates
- **Environment Guards (`test/setup.ts`):** `NODE_ENV=test`, `SCHEDULER_ENABLED=false`, `DIRECT_API_MOCK_MODE=true`, `TZ=Asia/Jakarta`.
- **Coverage Gate (`CODING_RULES.md` §10):** `>= 85%` branch and line coverage across `src/auth/auth.service.ts`, `lib/crypto.ts`, `lib/jwt.ts`, and auth middlewares; `100%` coverage of `AUTH.md` Gherkin/acceptance matrix items (`TC-AUTH-01` through `TC-AUTH-09`).
- **Postman Collection Parity (`CODING_RULES.md` §10.1):** Upon creating `test/unit/auth.service.test.ts` and `test/integration/auth.integration.test.ts`, `postman/wondr-subsync.postman_collection.json` (folder `Auth`) and `postman/wondr-subsync.postman_environment.json` must be populated and validated as parseable JSON without hardcoded secrets.

### 1.4 Standard Seed & Synthetic Test Fixtures

| Fixture ID | Domain / Table | Identifier / Key Attributes | Password / Secret | Status / Role | Source |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `FIX-CUST-01` | `USERS` | `userId: 1`, `cifNumber: "CIF991001"`, `email: "dimas.aditya@gmail.com"`, `fullName: "Dimas Aditya"`, `phoneNumber: "081298765432"` | `"Password123!"` (BCrypt cost 10) | `STATUS = 'ACTIVE'` | `db/seeds/seed.ts` |
| `FIX-CUST-02` | `USERS` | `userId: 2`, `cifNumber: "CIF991002"`, `email: "ratna.sari@gmail.com"`, `fullName: "Ratna Sari"`, `phoneNumber: "081387654321"` | `"Password123!"` (BCrypt cost 10) | `STATUS = 'ACTIVE'` | `db/seeds/seed.ts` |
| `FIX-CUST-SUSP` | `USERS` | `cifNumber: "CIF991099"`, `email: "suspended.user@gmail.com"`, `fullName: "Suspended Customer"`, `phoneNumber: "081200000099"` | `"Password123!"` (BCrypt cost 10) | `STATUS = 'SUSPENDED'` | Synthetic test fixture |
| `FIX-ADM-OPS` | `ADMIN_USERS` | `adminId: 1`, `username: "budi.ops"`, `email: "budi.ops@bni.co.id"`, `fullName: "Budi Hartanto"` | `"Password123!"` (BCrypt cost 10) | `ROLE = 'ADMIN_OPS'`, `STATUS = 'ACTIVE'` | `db/seeds/seed.ts` |
| `FIX-ADM-BIZ` | `ADMIN_USERS` | `adminId: 2`, `username: "sari.biz"`, `email: "sari.biz@bni.co.id"`, `fullName: "Sari Kusuma"` | `"Password123!"` (BCrypt cost 10) | `ROLE = 'ADMIN_BIZ'`, `STATUS = 'ACTIVE'` | `db/seeds/seed.ts` |
| `FIX-ADM-SUPER` | `ADMIN_USERS` | `username: "super.admin"`, `email: "super.admin@bni.co.id"`, `fullName: "Super Admin"` | `"Password123!"` (BCrypt cost 10) | `ROLE = 'SUPER_ADMIN'`, `STATUS = 'ACTIVE'` | Synthetic test fixture |
| `FIX-ADM-SUSP` | `ADMIN_USERS` | `username: "suspended.ops"`, `email: "suspended.ops@bni.co.id"`, `fullName: "Suspended Ops"` | `"Password123!"` (BCrypt cost 10) | `ROLE = 'ADMIN_OPS'`, `STATUS = 'SUSPENDED'` | Synthetic test fixture |
| `FIX-KEY-RSA` | Crypto Fixture | Fresh keypair via `crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })` exported as Base64 DER SPKI (or PEM SPKI `<= 1000` chars) | Private key kept in test memory only | Valid RSA-2048 | Dynamic test helper |
| `FIX-KEY-EC` | Crypto Fixture | Fresh keypair via `crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })` exported as Base64 DER SPKI (or PEM SPKI) | Private key kept in test memory only | Valid ECDSA P-256 | Dynamic test helper |

> **Critical Fixture Warning:** `db/seeds/seed.ts` inserts placeholder string `'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA_MOCK_PUBKEY_DIMAS'` for `device-ios-dimas-001`. That string is **not** a valid ASN.1 DER/SPKI key and will fail Node `crypto.createPublicKey()`. All biometric verification tests MUST generate real ephemeral RSA-2048 and ECDSA P-256 keypairs at test setup time.

### 1.5 Standard Response Envelope & Header Assertion Checklist
Every HTTP integration test case MUST assert the standard envelope from `lib/response.ts` and `src/app.ts`:
- **Success (`2xx`):**
  - Response header `x-request-id` is a non-empty string (echoes caller `x-request-id` if provided, else UUID).
  - Body matches `{ success: true, message: expect.any(String), data: ... }`.
  - Sensitive fields (`password`, `passwordHash`, `tokenHash`) are strictly absent from body.
- **Error (`4xx` / `5xx`):**
  - Response header `x-request-id` is present and equals `body.error.requestId`.
  - Body matches `{ success: false, error: { code: "<EXACT_CODE>", message: expect.any(String), requestId: expect.any(String) } }` (plus `details: [{ field, reason }]` for `400 VALIDATION_ERROR`).
  - No SQL statements, Oracle table/constraint internals, or stack traces leak in `error.message` or `error.details`.

---

## 2. Requirements Audit — Strict QA Spec Gaps, Ambiguities & Risk Register

Before automated tests are locked in, the following 11 gaps/ambiguities identified across `.requirements/` and existing repository files must be resolved or explicitly enforced during implementation:

| Gap ID | Severity | Area / File | Finding & Ambiguity | QA Recommended Resolution / Contract |
| :--- | :--- | :--- | :--- | :--- |
| `GAP-AUTH-01` | **High** | `POST /customer/register` (`AUTH.md` §4) | Listed in the endpoint table as a dev/sandbox helper that provisions `NOTIFICATION_PREFERENCES`, but has no explicit Zod schema, field rules (`cifNumber` caller-supplied vs auto-generated, `phoneNumber` regex), or `201` response DTO. | Define strict Zod schema: `cifNumber` (trimmed, 6–15 chars), `email` (`.email().max(100)`), `password` (min 8, max 128), `fullName` (min 2, max 100), `phoneNumber` (`/^(\+62|08)[0-9]{7,13}$/`, max 20); return `201 Created` with safe `user` DTO (omitting `passwordHash`) and auto-created `notificationPreferences` inside a single `QueryRunner` transaction. |
| `GAP-AUTH-02` | **Medium** | `GET /auth/me` (`AUTH.md` §4) | Listed in endpoint table for both `CUSTOMER` and `ADMIN`, but lacks explicit JSON DTO spec and does not clarify whether it re-queries DB for `STATUS` or trusts JWT claims. | Re-query `USERS` or `ADMIN_USERS` by `req.auth.sub` so a newly `SUSPENDED` account is rejected with `403 ACCOUNT_SUSPENDED` immediately, and return `{ actorType, user }` or `{ actorType, admin }` without `passwordHash`. |
| `GAP-AUTH-03` | **High** | `POST /auth/logout` (`AUTH.md` §4.4) | Marked "Authenticated or Refresh Token" in table, and text says "if token belongs to caller (or valid hash)... return 200 OK". Unclear if an authenticated User A submitting User B's refresh token should return `403` / `200` without revoking User B's token. | Enforce ownership check when `req.auth` is present (reject `403 FORBIDDEN` or do not mutate another user's `REFRESH_TOKENS` row); when called unauthenticated with only `{ refreshToken }`, verify JWT/hash and revoke only that matching token row. |
| `GAP-AUTH-04` | **High** | Refresh Token Reuse (`CODING_RULES.md` §7.2 vs `AUTH.md` §4.3) | `CODING_RULES.md` says "If a revoked token is reused, return `401 TOKEN_REVOKED` and optionally revoke active family tokens." `AUTH.md` specifies `401 TOKEN_REVOKED` only. | Assert `401 TOKEN_REVOKED` as mandatory; document whether session-family revocation is enabled so tests do not break unexpectedly on multi-device sessions (`TC-AUTH-43`). |
| `GAP-AUTH-05` | **Medium** | `POST /biometrics/enroll` (`AUTH.md` §4.5 & `DATABASE_SCHEMA.md`) | Spec writes `201 Created / 200 OK` for upsert and `publicKey` max `1000` chars (`VARCHAR2(1000)`). Base64 SPKI RSA-2048 key is ~392 chars, while PEM with headers is ~451 chars (RSA-4096 would exceed 1000 chars). | Standardize `201 Created` on initial enrollment and `200 OK` on existing `(userId, deviceId)` update (or `200 OK` consistently — must be fixed in implementation); validate both Base64 DER SPKI and PEM SPKI via `crypto.createPublicKey()`. |
| `GAP-AUTH-06` | **High** | `/biometrics/verify` vs `POST /subscriptions` (`AUTH.md` §4.7 vs `SUBSCRIPTIONS.md` §4.1) | `AUTH.md` says `/biometrics/verify` consumes the single-use `challenge` and returns `biometricAssertionToken`, whereas `SUBSCRIPTIONS.md` §4.1 has `POST /subscriptions` accepting `{ deviceId, challenge, signature }` directly and calling `AuthService.verifyBiometricChallengeAndSignature`. | If a client calls `/biometrics/verify` first, the challenge is consumed and cannot be reused in `POST /subscriptions` unless `POST /subscriptions` also accepts `biometricAssertionToken` (or mobile sends signature directly to `/subscriptions` without calling `/verify` first). Must support clean separation without breaking single-use guarantee. |
| `GAP-AUTH-07` | **Medium** | `DELETE /biometrics/:deviceId` (`AUTH.md` §7 `TC-AUTH-09`) | Matrix expects `subsequent /challenge returns 404 / 403` without picking a single status code/error code. | Standardize on `404 BIOMETRIC_DEVICE_NOT_FOUND` (when querying active record `WHERE user_id = :sub AND device_id = :id AND is_active = 'Y'`) or `403 BIOMETRIC_DEVICE_REVOKED` (if checking revoked flag explicitly). Tests must verify the chosen exact code. |
| `GAP-AUTH-08` | **High** | Log Redaction (`lib/logger.ts` L1-L10) | `REDACTED_KEYS` in `lib/logger.ts` currently includes `password`, `passwordhash`, `accesstoken`, `refreshtoken`, `biometricsignature`, `publickey`, `authorization`, `tokenhash`, but **omits** `signature`, `biometricassertiontoken`, and `challenge`. | Add `signature`, `biometricassertiontoken`, and `challenge` to `REDACTED_KEYS` in `lib/logger.ts` so raw biometric signatures, assertion tokens, and challenges are never logged in plain text. |
| `GAP-AUTH-09` | **Medium** | Email Case Sensitivity (`USERS.EMAIL`, `ADMIN_USERS.USERNAME`) | Oracle `VARCHAR2` equality comparisons are case-sensitive by default unless normalized. `Dimas.Aditya@gmail.com` vs `dimas.aditya@gmail.com` could fail login or bypass `UNIQUE` email constraint on register. | Normalize `email` (`trim().toLowerCase()`) in register, login, and uniqueness checks. |
| `GAP-AUTH-10` | **Medium** | Seed Hash Discrepancy (`DATABASE_SCHEMA.md` §6 vs `db/seeds/seed.ts`) | `DATABASE_SCHEMA.md` §6 SQL uses dummy hashes (`$2a$10$e8mockHashPassword...`) that cannot match any password via `bcryptjs.compare()`, whereas `db/seeds/seed.ts` hashes `'Password123!'`. | Integration suites must seed via `db/seeds/seed.ts` (never raw SQL dummy hashes) for login tests. |
| `GAP-AUTH-11` | **High** | Token Expiry Error Code (`AUTH.md` §6 & `lib/errors.ts`) | Mobile auto-refresh interceptor specifically checks `401` with `error.code === 'TOKEN_EXPIRED'` (`AUTH.md` §6). Generic `UNAUTHORIZED` on expired JWT will break client silent refresh. | `lib/jwt.ts` / `authenticate.ts` must distinguish `TokenExpiredError` -> `401 TOKEN_EXPIRED` from `JsonWebTokenError` / `NotBeforeError` -> `401 INVALID_TOKEN`. |

---

## 3. Master Traceability Matrix

| Requirement / Matrix ID | Description | Covered Test Case IDs | Automation Layer |
| :--- | :--- | :--- | :--- |
| `TC-AUTH-01` (`FT-AUTH-01`) | Customer valid login, JWT claims/TTLs, `REFRESH_TOKENS` exclusive arc | `TC-AUTH-01`, `TC-AUTH-18`, `TC-AUTH-19`, `TC-AUTH-21`, `TC-AUTH-29` | Unit + Integration |
| `TC-AUTH-02` (`FT-AUTH-01`) | Customer invalid credentials (wrong password / unknown email) | `TC-AUTH-02`, `TC-AUTH-17`, `TC-AUTH-20`, `TC-AUTH-22` | Unit + Integration |
| `TC-AUTH-03` (`FT-AUTH-01`) | Suspended customer login rejection (`403 ACCOUNT_SUSPENDED`) | `TC-AUTH-03`, `TC-AUTH-17` | Unit + Integration |
| `TC-AUTH-04` (`FT-AUTH-02`) | Admin login (`ADMIN_OPS`, `ADMIN_BIZ`, `SUPER_ADMIN`), `ADMIN_ID` exclusive arc | `TC-AUTH-04`, `TC-AUTH-23`, `TC-AUTH-24`, `TC-AUTH-25`, `TC-AUTH-26`, `TC-AUTH-27`, `TC-AUTH-28`, `TC-AUTH-29` | Unit + Integration |
| `TC-AUTH-05` (`FT-AUTH-01/02`) | Cross-domain isolation & RBAC (`CUSTOMER` vs `ADMIN_*`) | `TC-AUTH-05`, `TC-AUTH-51`..`TC-AUTH-58` | Unit + Integration |
| `TC-AUTH-06` (`FT-AUTH-01/02`) | Refresh token rotation (`IS_REVOKED = 'Y'`, fresh pair, TX atomicity) | `TC-AUTH-06`, `TC-AUTH-30`..`TC-AUTH-38` | Unit + Integration |
| `TC-AUTH-07` (`FT-AUTH-03`) | Logout revocation & subsequent refresh rejection (`401 TOKEN_REVOKED`) | `TC-AUTH-07`, `TC-AUTH-39`..`TC-AUTH-43` | Unit + Integration |
| `TC-AUTH-08` (`FT-MND-01`) | Biometric enroll -> challenge -> RSA/ECDSA verify (valid & tampered) | `TC-AUTH-08`, `TC-AUTH-59`..`TC-AUTH-72` | Unit + Integration |
| `TC-AUTH-09` (`FT-MND-01`) | Biometric device revocation (`DELETE /biometrics/:deviceId`) & post-revoke denial | `TC-AUTH-09`, `TC-AUTH-73` | Unit + Integration |
| `FT-AUTH-01` (Register & `/me`) | Customer registration + default notif prefs, `/me`, `authenticate` middleware | `TC-AUTH-10`..`TC-AUTH-16`, `TC-AUTH-44`..`TC-AUTH-50` | Unit + Integration |
| Non-Functional & Security | Oracle constraints, BCrypt, PII/secret redaction, CORS, Helmet, Postman parity | `TC-AUTH-74`..`TC-AUTH-82` | Unit + Integration + Contract |

**Total Test Cases:** **82** (`TC-AUTH-01` through `TC-AUTH-82`).

---

## 4. RBAC & Cross-Domain Isolation Matrix

| Endpoint / Route Pattern | Unauthenticated | `CUSTOMER` | `ADMIN_OPS` | `ADMIN_BIZ` | `SUPER_ADMIN` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `POST /api/v1/auth/customer/register` | `201` (Public) | `201` (Public) | `201` (Public) | `201` (Public) | `201` (Public) |
| `POST /api/v1/auth/customer/login` | `200` (Public) | `200` (Public) | `200` (Public) | `200` (Public) | `200` (Public) |
| `POST /api/v1/auth/admin/login` | `200` (Public) | `200` (Public) | `200` (Public) | `200` (Public) | `200` (Public) |
| `POST /api/v1/auth/refresh` | `200` (with valid RT) | `200` (with valid RT) | `200` (with valid RT) | `200` (with valid RT) | `200` (with valid RT) |
| `POST /api/v1/auth/logout` | `200` (with valid RT) | `200` (own RT) | `200` (own RT) | `200` (own RT) | `200` (own RT) |
| `GET /api/v1/auth/me` | `401` | `200` (`CUSTOMER`) | `200` (`ADMIN`) | `200` (`ADMIN`) | `200` (`ADMIN`) |
| `POST /api/v1/auth/biometrics/enroll` | `401` | `201` / `200` | `403 FORBIDDEN` | `403 FORBIDDEN` | `403 FORBIDDEN` |
| `POST /api/v1/auth/biometrics/challenge` | `401` | `200` | `403 FORBIDDEN` | `403 FORBIDDEN` | `403 FORBIDDEN` |
| `POST /api/v1/auth/biometrics/verify` | `401` | `200` | `403 FORBIDDEN` | `403 FORBIDDEN` | `403 FORBIDDEN` |
| `DELETE /api/v1/auth/biometrics/:deviceId` | `401` | `200` | `403 FORBIDDEN` | `403 FORBIDDEN` | `403 FORBIDDEN` |
| `GET /api/v1/accounts/me`, `/billers`, `/subscriptions`, `/notifications/preferences`, `/transactions` | `401` | `200` | `403 FORBIDDEN` | `403 FORBIDDEN` | `403 FORBIDDEN` |
| `PATCH /api/v1/admin/billers/:id/status` | `401` | `403 FORBIDDEN` | `200` | `200` | `200` |
| `POST /api/v1/admin/billers`, `PUT /api/v1/admin/billers/:id` | `401` | `403 FORBIDDEN` | `403 FORBIDDEN` | `201` / `200` | `201` / `200` |
| `GET /api/v1/admin/transactions/*`, `POST /api/v1/admin/transactions/*` | `401` | `403 FORBIDDEN` | `200` | `403 FORBIDDEN` | `200` |
| `GET /api/v1/admin/scheduler/status` | `401` | `403 FORBIDDEN` | `200` | `200` | `200` |
| `POST /api/v1/admin/scheduler/run-*` | `401` | `403 FORBIDDEN` | `200` | `403 FORBIDDEN` | `200` |
| `GET /api/v1/admin/analytics/*` | `401` | `403 FORBIDDEN` | `403 FORBIDDEN` | `200` | `200` |

---

## 5. Detailed Test Case Suites

---

### Suite 1: Customer Registration (`POST /api/v1/auth/customer/register`)

#### `TC-AUTH-10` — Register new customer with valid payload and provision default `NOTIFICATION_PREFERENCES`
- **Priority:** `P0` | **Type:** Functional / Transactional | **Traces To:** `FT-AUTH-01`, `AUTH.md` §4 & §5.3 | **Layer:** Integration (`auth.integration.test.ts`) + Unit (`auth.service.test.ts`)
- **Preconditions:** No row exists in `USERS` for `email = "new.customer@gmail.com"` or `cifNumber = "CIF991050"`.
- **Test Steps:**
  1. Send `POST /api/v1/auth/customer/register` with `Content-Type: application/json` and body:
     ```json
     {
       "cifNumber": "CIF991050",
       "email": "new.customer@gmail.com",
       "password": "StrongPassword123!",
       "fullName": "Andi Pratama",
       "phoneNumber": "081234567890"
     }
     ```
  2. Query `USERS` and `NOTIFICATION_PREFERENCES` for the created `userId`.
- **Expected Results:**
  - HTTP `201 Created`, header `x-request-id` present.
  - Body: `success === true`, `data.user` contains `userId`, `cifNumber: "CIF991050"`, `email: "new.customer@gmail.com"`, `fullName: "Andi Pratama"`, `phoneNumber: "081234567890"`, `status: "ACTIVE"`.
  - `data.user.passwordHash` and `data.user.password` are `undefined`.
  - `USERS` row persisted with `STATUS = 'ACTIVE'` and `PASSWORD_HASH` starting with `$2a$` or `$2b$` (BCrypt cost `>= 10`, matching `"StrongPassword123!"` via `bcrypt.compare`).
  - `NOTIFICATION_PREFERENCES` row created in the same transaction for `USER_ID`: `DAYS_BEFORE = 3`, `IS_ENABLED = 'Y'`, `ALERT_ON_PRICE_HIKE = 'Y'`, `ALERT_ON_INACTIVITY = 'Y'`.

#### `TC-AUTH-11` — Reject duplicate email on customer registration
- **Priority:** `P0` | **Type:** Negative / Uniqueness | **Traces To:** `FT-AUTH-01`, `DATABASE_SCHEMA.md` §3.1 | **Layer:** Integration
- **Preconditions:** Seeded customer `FIX-CUST-01` (`dimas.aditya@gmail.com`, `CIF991001`) exists.
- **Test Steps:**
  1. Send `POST /api/v1/auth/customer/register` with `cifNumber: "CIF991051"`, `email: "dimas.aditya@gmail.com"`, `password: "Password123!"`, `fullName: "Duplicate Email"`, `phoneNumber: "081234567891"`.
- **Expected Results:**
  - HTTP `409 Conflict`.
  - Body: `success === false`, `error.code === "EMAIL_ALREADY_EXISTS"` (or mapped `CONFLICT`), `error.requestId` matches `x-request-id`.
  - No second `USERS` row or orphaned `NOTIFICATION_PREFERENCES` row is created.

#### `TC-AUTH-12` — Reject duplicate `cifNumber` on customer registration
- **Priority:** `P1` | **Type:** Negative / Uniqueness | **Traces To:** `FT-AUTH-01`, `DATABASE_SCHEMA.md` §3.1 | **Layer:** Integration
- **Preconditions:** Seeded customer `FIX-CUST-01` (`CIF991001`) exists.
- **Test Steps:**
  1. Send `POST /api/v1/auth/customer/register` with `cifNumber: "CIF991001"`, `email: "unique.ciftest@gmail.com"`, `password: "Password123!"`, `fullName: "Duplicate CIF"`, `phoneNumber: "081234567892"`.
- **Expected Results:**
  - HTTP `409 Conflict`.
  - Body: `success === false`, `error.code === "CIF_ALREADY_EXISTS"` (or mapped `CONFLICT`).
  - Database `USERS` count remains unchanged.

#### `TC-AUTH-13` — Customer registration Zod validation & boundary testing
- **Priority:** `P1` | **Type:** Boundary Value Analysis | **Traces To:** `CODING_RULES.md` §2, `DATABASE_SCHEMA.md` §3.1 | **Layer:** Integration
- **Preconditions:** App initialized.
- **Test Steps:**
  1. Submit empty body `{}`.
  2. Submit invalid email `"not-an-email"`.
  3. Submit email length `101` chars (`"a".repeat(91) + "@gmail.com"`).
  4. Submit password length `7` chars (`"Abc123!"`) and length `129` chars (`"A".repeat(129)`).
  5. Submit `cifNumber` length `16` chars (exceeds `VARCHAR2(15)`).
  6. Submit `fullName` empty/whitespace `"   "` and length `101` chars (exceeds `VARCHAR2(100)`).
  7. Submit `phoneNumber` invalid format `"abc123"` and length `21` chars (exceeds `VARCHAR2(20)`).
- **Expected Results:**
  - Every invalid boundary case returns HTTP `400 Bad Request` with `error.code === "VALIDATION_ERROR"` and non-empty `error.details` array specifying `field` and `reason`.
  - Valid boundary case (email `100` chars, password `8` chars, `cifNumber` `15` chars, `fullName` `100` chars, `phoneNumber` `20` chars) succeeds with `201 Created`.

#### `TC-AUTH-14` — Transaction rollback atomicity when default `NOTIFICATION_PREFERENCES` insert fails
- **Priority:** `P1` | **Type:** Unit / Fault Injection | **Traces To:** `AUTH.md` §5.3 | **Layer:** Unit (`auth.service.test.ts`)
- **Preconditions:** Mock `QueryRunner` where `manager.save(UserEntity, ...)` succeeds and `manager.save(NotificationPreferenceEntity, ...)` throws an Oracle error.
- **Test Steps:**
  1. Call `authService.registerCustomer(validDto)`.
- **Expected Results:**
  - `queryRunner.startTransaction()` was called once.
  - `queryRunner.rollbackTransaction()` was called once; `queryRunner.commitTransaction()` was NOT called.
  - `queryRunner.release()` was called in `finally`.
  - Error propagates cleanly without committing a `USERS` row lacking `NOTIFICATION_PREFERENCES`.

#### `TC-AUTH-15` — Mass-assignment / privilege-escalation prevention on customer registration
- **Priority:** `P1` | **Type:** Security | **Traces To:** `AUTH.md` §5.2 | **Layer:** Integration
- **Preconditions:** None.
- **Test Steps:**
  1. Send `POST /api/v1/auth/customer/register` with extra fields `{ userId: 999, status: "SUSPENDED", role: "SUPER_ADMIN", actorType: "ADMIN", passwordHash: "fake" }` alongside valid registration fields.
- **Expected Results:**
  - Extra privileged fields are stripped/ignored by Zod & service mapping.
  - Created user has DB-generated identity `userId` (not `999`), `status: "ACTIVE"`, no `role` property, and BCrypt hash of the submitted `password` (not `"fake"`).

#### `TC-AUTH-16` — Email normalization (case-insensitivity & surrounding whitespace) across register and login
- **Priority:** `P2` | **Type:** Functional / Edge Case | **Traces To:** `GAP-AUTH-09`, `FT-AUTH-01` | **Layer:** Unit + Integration
- **Preconditions:** Clean email `"case.test@gmail.com"`.
- **Test Steps:**
  1. Register with `email: "  Case.Test@Gmail.COM  "`.
  2. Attempt duplicate registration with `email: "case.test@gmail.com"`.
  3. Attempt login with `email: "CASE.TEST@gmail.com"` and valid password.
- **Expected Results:**
  - Step 1 normalizes and stores `"case.test@gmail.com"`.
  - Step 2 rejects with `409` duplicate email.
  - Step 3 succeeds with `200 OK`.

---

### Suite 2: Customer Login (`POST /api/v1/auth/customer/login`)

#### `TC-AUTH-01` — Customer login with valid email & password (`AUTH.md` Matrix `TC-AUTH-01`)
- **Priority:** `P0` | **Type:** Functional / Security | **Traces To:** `FT-AUTH-01`, `TC-AUTH-01` | **Layer:** Unit + Integration
- **Preconditions:** Active seeded customer `FIX-CUST-01` (`dimas.aditya@gmail.com`, `CIF991001`, password `"Password123!"`).
- **Test Steps:**
  1. Send `POST /api/v1/auth/customer/login` with:
     ```json
     {
       "email": "dimas.aditya@gmail.com",
       "password": "Password123!",
       "deviceInfo": "wondr-iOS/17.4 (iPhone 15)"
     }
     ```
  2. Decode `accessToken` and `refreshToken` using `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`.
  3. Query `REFRESH_TOKENS` by `TOKEN_HASH = sha256(refreshToken)`.
- **Expected Results:**
  - HTTP `200 OK`, `success: true`, `message: "Customer login successful"`.
  - `data.expiresInSeconds === 900`, `data.actorType === "CUSTOMER"`.
  - `data.user` equals `{ userId: 1, cifNumber: "CIF991001", email: "dimas.aditya@gmail.com", fullName: "Dimas Aditya", phoneNumber: "081298765432", status: "ACTIVE" }`; `passwordHash` is strictly omitted.
  - `accessToken` JWT verified with `JWT_ACCESS_SECRET` contains `{ sub: 1, actorType: "CUSTOMER", cif: "CIF991001", jti: <uuid>, iat, exp }` with `(exp - iat) === 900` (15 minutes) and NO `role` claim.
  - `refreshToken` JWT verified with `JWT_REFRESH_SECRET` has `(exp - iat) === 604800` (7 days).
  - `REFRESH_TOKENS` row exists with `USER_ID = 1`, `ADMIN_ID = NULL`, `TOKEN_HASH = sha256(refreshToken)` (64-char hex, raw token NOT stored), `DEVICE_INFO = "wondr-iOS/17.4 (iPhone 15)"`, `IS_REVOKED = 'N'`, `EXPIRES_AT ≈ now + 7 days`.

#### `TC-AUTH-02` — Customer login with wrong password or unknown email (`AUTH.md` Matrix `TC-AUTH-02`)
- **Priority:** `P0` | **Type:** Negative / Security | **Traces To:** `FT-AUTH-01`, `TC-AUTH-02` | **Layer:** Unit + Integration
- **Preconditions:** `FIX-CUST-01` exists.
- **Test Steps:**
  1. Send `POST /api/v1/auth/customer/login` with valid email `"dimas.aditya@gmail.com"` and wrong password `"WrongPass999!"`.
  2. Send `POST /api/v1/auth/customer/login` with unknown email `"nobody@gmail.com"` and password `"Password123!"`.
- **Expected Results:**
  - Both requests return HTTP `401 Unauthorized`.
  - Both return identical `error.code === "INVALID_CREDENTIALS"` and generic non-enumerating `error.message` (must NOT reveal whether email exists or password failed).
  - Zero rows inserted into `REFRESH_TOKENS`.

#### `TC-AUTH-03` — Suspended customer attempts login (`AUTH.md` Matrix `TC-AUTH-03`)
- **Priority:** `P0` | **Type:** Negative / Security | **Traces To:** `FT-AUTH-01`, `TC-AUTH-03` | **Layer:** Unit + Integration
- **Preconditions:** `FIX-CUST-SUSP` (`suspended.user@gmail.com`, `STATUS = 'SUSPENDED'`, valid password `"Password123!"`) exists.
- **Test Steps:**
  1. Send `POST /api/v1/auth/customer/login` with `{ "email": "suspended.user@gmail.com", "password": "Password123!" }`.
- **Expected Results:**
  - HTTP `403 Forbidden`.
  - Body: `success === false`, `error.code === "ACCOUNT_SUSPENDED"`.
  - No `accessToken`, no `refreshToken`, and no `REFRESH_TOKENS` row created.

#### `TC-AUTH-17` — Suspended customer login with wrong password returns `401 INVALID_CREDENTIALS` (Anti-Enumeration)
- **Priority:** `P2` | **Type:** Security | **Traces To:** `FT-AUTH-01` | **Layer:** Unit (`auth.service.test.ts`)
- **Preconditions:** `FIX-CUST-SUSP` (`STATUS = 'SUSPENDED'`).
- **Test Steps:**
  1. Send `POST /api/v1/auth/customer/login` with `{ "email": "suspended.user@gmail.com", "password": "WrongPassword!" }`.
- **Expected Results:**
  - Password check executes before status error disclosure (or returns `401 INVALID_CREDENTIALS`), ensuring an unauthenticated attacker without the correct password cannot probe account suspension status.

#### `TC-AUTH-18` — Customer login optional `deviceInfo` boundaries (omitted, 150 chars, 151 chars)
- **Priority:** `P2` | **Type:** Boundary Value Analysis | **Traces To:** `AUTH.md` §4.1 | **Layer:** Integration
- **Preconditions:** `FIX-CUST-01` exists.
- **Test Steps:**
  1. Login without `deviceInfo` key.
  2. Login with `deviceInfo: "x".repeat(150)`.
  3. Login with `deviceInfo: "x".repeat(151)`.
- **Expected Results:**
  - Steps 1 & 2 return `200 OK`; `REFRESH_TOKENS.DEVICE_INFO` is `NULL` (Step 1) and 150-char string (Step 2).
  - Step 3 returns `400 Bad Request` with `error.code === "VALIDATION_ERROR"` on field `deviceInfo`.

#### `TC-AUTH-19` — Customer login Zod validation boundaries (`email` & `password`)
- **Priority:** `P1` | **Type:** Boundary Value Analysis | **Traces To:** `AUTH.md` §4.1 | **Layer:** Integration
- **Preconditions:** `FIX-CUST-01` exists.
- **Test Steps:**
  1. Submit missing `email` or invalid format `"dimas@"`.
  2. Submit `email` length `101` chars (`"a".repeat(91) + "@gmail.com"`).
  3. Submit `password` length `7` chars (`"1234567"`).
  4. Submit `password` length `129` chars (`"a".repeat(129)`).
  5. Submit `password` non-string type (`12345678` number).
- **Expected Results:**
  - All 5 requests return `400 Bad Request`, `error.code === "VALIDATION_ERROR"`, with `error.details` pointing to `email` or `password`.

#### `TC-AUTH-20` — Admin user credentials rejected on Customer login endpoint
- **Priority:** `P0` | **Type:** Security / Domain Isolation | **Traces To:** `CODING_RULES.md` §1.4 & §7.1 | **Layer:** Integration
- **Preconditions:** `FIX-ADM-OPS` (`budi.ops@bni.co.id`, password `"Password123!"`) exists in `ADMIN_USERS` only, NOT in `USERS`.
- **Test Steps:**
  1. Send `POST /api/v1/auth/customer/login` with `{ "email": "budi.ops@bni.co.id", "password": "Password123!" }`.
- **Expected Results:**
  - HTTP `401 Unauthorized`, `error.code === "INVALID_CREDENTIALS"`.
  - Customer login queries `USERS` exclusively and never authenticates `ADMIN_USERS`.

#### `TC-AUTH-21` — Multi-device concurrent customer logins generate distinct tokens and `REFRESH_TOKENS` rows
- **Priority:** `P1` | **Type:** Functional / Session Isolation | **Traces To:** `FT-AUTH-01`, `DATABASE_SCHEMA.md` §3.4 | **Layer:** Integration
- **Preconditions:** `FIX-CUST-01` exists.
- **Test Steps:**
  1. Login as `dimas.aditya@gmail.com` with `deviceInfo: "Device-A"`.
  2. Immediately (within same second) login again as `dimas.aditya@gmail.com` with `deviceInfo: "Device-B"`.
- **Expected Results:**
  - Both return `200 OK`.
  - Both `accessToken` `jti` values are distinct UUIDs.
  - Both `refreshToken` strings and `TOKEN_HASH` rows in `REFRESH_TOKENS` are distinct (never colliding on `TOKEN_HASH` unique constraint even within the same second).
  - Both sessions remain `IS_REVOKED = 'N'`.

#### `TC-AUTH-22` — SQL injection & malformed JSON payload handling on customer login
- **Priority:** `P2` | **Type:** Security | **Traces To:** `CODING_RULES.md` §6, `error-handler.ts` | **Layer:** Integration
- **Preconditions:** App running.
- **Test Steps:**
  1. Send `POST /api/v1/auth/customer/login` with `{ "email": "' OR '1'='1", "password": "Password123!" }`.
  2. Send `POST /api/v1/auth/customer/login` with `email: "dimas.aditya@gmail.com' --"` (invalid email caught by Zod) and `{ "email": "dimas.aditya+test@gmail.com", "password": "' OR 1=1 --" }`.
  3. Send malformed JSON body `"{ bad json"` with `Content-Type: application/json`.
- **Expected Results:**
  - Step 1 returns `400 VALIDATION_ERROR`.
  - Step 2 uses parameterized TypeORM queries and returns `401 INVALID_CREDENTIALS`.
  - Step 3 returns `400` / JSON parse error envelope without exposing stack trace or file paths.

---

### Suite 3: Admin Login (`POST /api/v1/auth/admin/login`)

#### `TC-AUTH-04` — Admin login for `ADMIN_OPS`, `ADMIN_BIZ`, and `SUPER_ADMIN` (`AUTH.md` Matrix `TC-AUTH-04`)
- **Priority:** `P0` | **Type:** Functional / Security | **Traces To:** `FT-AUTH-02`, `TC-AUTH-04` | **Layer:** Unit + Integration
- **Preconditions:** Active admins `FIX-ADM-OPS` (`budi.ops`), `FIX-ADM-BIZ` (`sari.biz`), and `FIX-ADM-SUPER` (`super.admin`), all with `"Password123!"`.
- **Test Steps:**
  1. Send `POST /api/v1/auth/admin/login` for each of the 3 admins (`username`, `"Password123!"`, `deviceInfo: "Chrome/130.0 (BNI Ops Portal)"`).
  2. Decode each `accessToken` and inspect `REFRESH_TOKENS` by `sha256(refreshToken)`.
- **Expected Results:**
  - HTTP `200 OK`, `message: "Admin login successful"`, `expiresInSeconds: 900`, `actorType: "ADMIN"`.
  - `data.admin` contains `{ adminId, username, email, fullName, role, status: "ACTIVE" }` matching exact role (`ADMIN_OPS` / `ADMIN_BIZ` / `SUPER_ADMIN`) and omits `passwordHash`.
  - `accessToken` JWT carries `{ sub: adminId, actorType: "ADMIN", role: <exactRole>, jti: <uuid>, iat, exp }` with 15m TTL (`900s`).
  - `REFRESH_TOKENS` row has `ADMIN_ID = adminId`, `USER_ID = NULL` (`chk_rt_owner`), `IS_REVOKED = 'N'`.

#### `TC-AUTH-23` — Admin login with wrong password or unknown username
- **Priority:** `P0` | **Type:** Negative / Security | **Traces To:** `FT-AUTH-02` | **Layer:** Unit + Integration
- **Preconditions:** `FIX-ADM-OPS` exists.
- **Test Steps:**
  1. Send `POST /api/v1/auth/admin/login` with `{ "username": "budi.ops", "password": "WrongPassword!" }`.
  2. Send `POST /api/v1/auth/admin/login` with `{ "username": "unknown.admin", "password": "Password123!" }`.
- **Expected Results:**
  - Both return HTTP `401 Unauthorized` with identical `error.code === "INVALID_CREDENTIALS"`.
  - No `REFRESH_TOKENS` row inserted.

#### `TC-AUTH-24` — Suspended admin attempts login
- **Priority:** `P0` | **Type:** Negative / Security | **Traces To:** `FT-AUTH-02`, `AUTH.md` §4.2 | **Layer:** Unit + Integration
- **Preconditions:** `FIX-ADM-SUSP` (`suspended.ops`, `STATUS = 'SUSPENDED'`, password `"Password123!"`).
- **Test Steps:**
  1. Send `POST /api/v1/auth/admin/login` with `{ "username": "suspended.ops", "password": "Password123!" }`.
- **Expected Results:**
  - HTTP `403 Forbidden`, `error.code === "ACCOUNT_SUSPENDED"`.
  - No tokens issued or persisted.

#### `TC-AUTH-25` — Admin login Zod validation boundaries (`username`, `password`, `deviceInfo`)
- **Priority:** `P1` | **Type:** Boundary Value Analysis | **Traces To:** `AUTH.md` §4.2 | **Layer:** Integration
- **Preconditions:** App running.
- **Test Steps:**
  1. Submit `username` length `2` chars (`"ab"`) -> invalid.
  2. Submit `username` length `51` chars (`"a".repeat(51)`) -> invalid.
  3. Submit `password` length `7` chars (`"1234567"`) -> invalid.
  4. Submit `password` length `129` chars (`"a".repeat(129)`) -> invalid.
  5. Submit `deviceInfo` length `151` chars -> invalid.
  6. Submit `username` length `3` chars and `50` chars with `password` length `8` chars (for an existing test admin or valid syntax).
- **Expected Results:**
  - Cases 1–5 return `400 Bad Request`, `error.code === "VALIDATION_ERROR"`, with accurate `error.details`.
  - Case 6 passes Zod validation (reaches service layer: `200` if found, `401` if not found — never `400`).

#### `TC-AUTH-26` — Customer credentials rejected on Admin login endpoint
- **Priority:** `P0` | **Type:** Security / Domain Isolation | **Traces To:** `CODING_RULES.md` §7.1 | **Layer:** Integration
- **Preconditions:** `FIX-CUST-01` (`dimas.aditya@gmail.com`) exists in `USERS` only.
- **Test Steps:**
  1. Send `POST /api/v1/auth/admin/login` with `{ "username": "dimas.aditya@gmail.com", "password": "Password123!" }`.
- **Expected Results:**
  - HTTP `401 Unauthorized`, `error.code === "INVALID_CREDENTIALS"`.

#### `TC-AUTH-27` — Admin login requires `username` (corporate email rejected in `username` field)
- **Priority:** `P2` | **Type:** Functional / Contract | **Traces To:** `AUTH.md` §4.2 | **Layer:** Integration
- **Preconditions:** `FIX-ADM-OPS` (`username: "budi.ops"`, `email: "budi.ops@bni.co.id"`).
- **Test Steps:**
  1. Send `POST /api/v1/auth/admin/login` with `{ "username": "budi.ops@bni.co.id", "password": "Password123!" }`.
- **Expected Results:**
  - HTTP `401 Unauthorized`, `error.code === "INVALID_CREDENTIALS"` (lookup matches `ADMIN_USERS.USERNAME`, not `EMAIL`).

#### `TC-AUTH-28` — Admin refresh token TTL is strictly 1 day (`1d`) vs Customer `7d`
- **Priority:** `P1` | **Type:** Security / Token Lifecycle | **Traces To:** `AUTH.md` §4, `CODING_RULES.md` §7.2 | **Layer:** Unit + Integration
- **Preconditions:** `FIX-ADM-OPS` and `FIX-CUST-01` exist.
- **Test Steps:**
  1. Login as `budi.ops`; decode `refreshToken` and inspect `REFRESH_TOKENS.EXPIRES_AT`.
  2. Login as `dimas.aditya@gmail.com`; decode `refreshToken` and inspect `REFRESH_TOKENS.EXPIRES_AT`.
- **Expected Results:**
  - Admin refresh JWT `(exp - iat) === 86400` seconds (1 day) and DB `EXPIRES_AT` is ~24 hours from `CREATED_AT`.
  - Customer refresh JWT `(exp - iat) === 604800` seconds (7 days) and DB `EXPIRES_AT` is ~7 days from `CREATED_AT`.

#### `TC-AUTH-29` — Strict JWT claim separation between `CUSTOMER` and `ADMIN`
- **Priority:** `P1` | **Type:** Security / Contract | **Traces To:** `AUTH.md` §5.1 | **Layer:** Unit (`auth.service.test.ts`)
- **Preconditions:** `FIX-CUST-01` and `FIX-ADM-OPS`.
- **Test Steps:**
  1. Inspect decoded Customer access token claims.
  2. Inspect decoded Admin access token claims.
- **Expected Results:**
  - Customer token has `{ sub, actorType: "CUSTOMER", cif, jti }` and does NOT have `role`.
  - Admin token has `{ sub, actorType: "ADMIN", role, jti }` and does NOT have `cif`.

---

### Suite 4: Refresh Token Rotation (`POST /api/v1/auth/refresh`)

#### `TC-AUTH-06` — Customer refresh token rotation marks old token revoked and issues working new pair (`AUTH.md` Matrix `TC-AUTH-06`)
- **Priority:** `P0` | **Type:** Functional / Security | **Traces To:** `FT-AUTH-01`, `TC-AUTH-06` | **Layer:** Unit + Integration
- **Preconditions:** Customer logged in via `POST /auth/customer/login` obtaining `refreshToken1`.
- **Test Steps:**
  1. Wait 1s (or ensure distinct `jti`), then send `POST /api/v1/auth/refresh` with `{ "refreshToken": refreshToken1 }`.
  2. Query `REFRESH_TOKENS` for `sha256(refreshToken1)` and `sha256(refreshToken2)`.
  3. Call `GET /api/v1/auth/me` with the new `accessToken2`.
  4. Rotate again using `refreshToken2` via `POST /api/v1/auth/refresh`.
- **Expected Results:**
  - Step 1 returns `200 OK` with `{ accessToken: accessToken2, refreshToken: refreshToken2, expiresInSeconds: 900, actorType: "CUSTOMER" }`.
  - `refreshToken2 !== refreshToken1` and `accessToken2 !== accessToken1`.
  - Step 2: old row (`sha256(refreshToken1)`) has `IS_REVOKED = 'Y'`; new row (`sha256(refreshToken2)`) has `USER_ID = 1`, `ADMIN_ID = NULL`, `IS_REVOKED = 'N'`, `EXPIRES_AT ≈ now + 7d`.
  - Step 3 returns `200 OK` with customer profile.
  - Step 4 returns `200 OK` with a 3rd valid pair.

#### `TC-AUTH-30` — Admin refresh token rotation preserves `actorType: "ADMIN"`, `role`, and `1d` TTL
- **Priority:** `P0` | **Type:** Functional / Security | **Traces To:** `FT-AUTH-02`, `AUTH.md` §4.3 | **Layer:** Unit + Integration
- **Preconditions:** `FIX-ADM-BIZ` (`sari.biz`) logged in obtaining `adminRefreshToken1`.
- **Test Steps:**
  1. Send `POST /api/v1/auth/refresh` with `{ "refreshToken": adminRefreshToken1 }`.
  2. Decode new `accessToken` and `refreshToken`, and inspect `REFRESH_TOKENS`.
- **Expected Results:**
  - HTTP `200 OK` with `actorType: "ADMIN"`, `expiresInSeconds: 900`.
  - New `accessToken` preserves `sub`, `actorType: "ADMIN"`, `role: "ADMIN_BIZ"`.
  - New `refreshToken` has `1d` TTL (`86400s`).
  - Old row marked `IS_REVOKED = 'Y'`; new row has `USER_ID = NULL`, `ADMIN_ID = sari.adminId`, `IS_REVOKED = 'N'`.

#### `TC-AUTH-31` — Reuse of already-rotated / revoked refresh token returns `401 TOKEN_REVOKED`
- **Priority:** `P0` | **Type:** Security / Replay Detection | **Traces To:** `FT-AUTH-03`, `AUTH.md` §4.3, `CODING_RULES.md` §7.2 | **Layer:** Unit + Integration
- **Preconditions:** Customer logged in obtaining `refreshToken1`, then rotated once to obtain `refreshToken2` (`refreshToken1` now has `IS_REVOKED = 'Y'`).
- **Test Steps:**
  1. Replay `refreshToken1` via `POST /api/v1/auth/refresh`.
- **Expected Results:**
  - HTTP `401 Unauthorized`, `error.code === "TOKEN_REVOKED"`.
  - No new tokens are returned or inserted into `REFRESH_TOKENS`.

#### `TC-AUTH-32` — Expired refresh token rejected (`401 TOKEN_EXPIRED`)
- **Priority:** `P0` | **Type:** Negative / Token Lifecycle | **Traces To:** `AUTH.md` §4.3 | **Layer:** Unit + Integration
- **Preconditions:**
  - Case A: Refresh JWT signed with `JWT_REFRESH_SECRET` whose `exp` is in the past (`-10s`), with matching DB record.
  - Case B: Refresh JWT whose JWT `exp` is valid in the future, but `REFRESH_TOKENS.EXPIRES_AT` in DB is in the past (`now - 1 minute`).
- **Test Steps:**
  1. Submit Case A token to `POST /api/v1/auth/refresh`.
  2. Submit Case B token to `POST /api/v1/auth/refresh`.
- **Expected Results:**
  - Both Case A and Case B return HTTP `401 Unauthorized` with `error.code === "TOKEN_EXPIRED"`.
  - No new refresh token is issued.

#### `TC-AUTH-33` — Cryptographically valid refresh JWT missing from `REFRESH_TOKENS` returns `401 TOKEN_NOT_FOUND`
- **Priority:** `P1` | **Type:** Negative / Session Integrity | **Traces To:** `AUTH.md` §4.3 | **Layer:** Unit + Integration
- **Preconditions:** Sign a syntactically valid refresh JWT using `JWT_REFRESH_SECRET` for `sub: 1, actorType: 'CUSTOMER'` that was never inserted into `REFRESH_TOKENS` (or whose row was deleted).
- **Test Steps:**
  1. Send `POST /api/v1/auth/refresh` with `{ "refreshToken": orphanRefreshJwt }`.
- **Expected Results:**
  - HTTP `401 Unauthorized`, `error.code === "TOKEN_NOT_FOUND"`.

#### `TC-AUTH-34` — Tampered signature, wrong secret, or Access Token submitted to `/refresh`
- **Priority:** `P0` | **Type:** Security | **Traces To:** `AUTH.md` §4.3, `GAP-AUTH-11` | **Layer:** Unit + Integration
- **Preconditions:** Valid `accessToken` and valid `refreshToken` from `TC-AUTH-01`.
- **Test Steps:**
  1. Modify 1 character in the signature segment of `refreshToken` and submit to `POST /api/v1/auth/refresh`.
  2. Sign a JWT with a wrong secret (`"wrong-secret-key-32-chars-minimum"`) and submit.
  3. Submit the customer's `accessToken` (signed with `JWT_ACCESS_SECRET`) inside `{ "refreshToken": accessToken }`.
- **Expected Results:**
  - All 3 requests return HTTP `401 Unauthorized` (e.g., `INVALID_TOKEN` / `TOKEN_NOT_FOUND`).
  - When `JWT_ACCESS_SECRET !== JWT_REFRESH_SECRET`, an Access JWT cannot pass `JWT_REFRESH_SECRET` verification.

#### `TC-AUTH-35` — User or Admin suspended after login is blocked on `/refresh`
- **Priority:** `P0` | **Type:** Security / Lifecycle | **Traces To:** `AUTH.md` §4.3 step 5 | **Layer:** Unit + Integration
- **Preconditions:** Customer `FIX-CUST-01` (or Admin `FIX-ADM-OPS`) logs in while `ACTIVE` and obtains `refreshToken1`. Thereafter, DB updates `USERS.STATUS = 'SUSPENDED'` (or `ADMIN_USERS.STATUS = 'SUSPENDED'`).
- **Test Steps:**
  1. Send `POST /api/v1/auth/refresh` with `{ "refreshToken": refreshToken1 }`.
- **Expected Results:**
  - HTTP `403 Forbidden`, `error.code === "ACCOUNT_SUSPENDED"`.
  - No new `REFRESH_TOKENS` row is inserted (transaction rolled back or aborted prior to issuing new pair).

#### `TC-AUTH-36` — `/refresh` Zod validation boundaries (missing / empty / `< 20` chars)
- **Priority:** `P2` | **Type:** Boundary Value Analysis | **Traces To:** `AUTH.md` §4.3 | **Layer:** Integration
- **Preconditions:** App running.
- **Test Steps:**
  1. Send `{}`.
  2. Send `{ "refreshToken": "" }`.
  3. Send `{ "refreshToken": "1234567890123456789" }` (19 chars).
  4. Send `{ "refreshToken": 12345678901234567890 }` (number).
- **Expected Results:**
  - All 4 return `400 Bad Request`, `error.code === "VALIDATION_ERROR"`, `error.details` referencing `refreshToken`.

#### `TC-AUTH-37` — `/refresh` transaction rollback atomicity if new token insert fails
- **Priority:** `P1` | **Type:** Unit / Fault Injection | **Traces To:** `AUTH.md` §4.3 step 5 | **Layer:** Unit (`auth.service.test.ts`)
- **Preconditions:** Mock `QueryRunner` where updating old token `isRevoked = true` succeeds, then `save` of new `RefreshTokenEntity` throws an error.
- **Test Steps:**
  1. Invoke `authService.refreshTokens(validRefreshToken)`.
- **Expected Results:**
  - `queryRunner.rollbackTransaction()` is called; `commitTransaction()` is NOT called; `release()` is called.
  - Old token is NOT left permanently revoked in the aborted transaction.

#### `TC-AUTH-38` — Concurrent double-refresh race condition prevents issuing two valid child tokens
- **Priority:** `P2` | **Type:** Concurrency / Security | **Traces To:** `AUTH.md` §4.3 | **Layer:** Unit (`auth.service.test.ts`) / Integration
- **Preconditions:** Valid `refreshToken1` in DB.
- **Test Steps:**
  1. Fire two simultaneous `POST /api/v1/auth/refresh` requests with the exact same `refreshToken1` (`Promise.all`).
- **Expected Results:**
  - Under pessimistic locking / conditional atomic update (`UPDATE REFRESH_TOKENS SET IS_REVOKED = 'Y' WHERE TOKEN_ID = :id AND IS_REVOKED = 'N'`), exactly **one** request succeeds (`200 OK`) and the second fails (`401 TOKEN_REVOKED`). Never both `200 OK`.

---

### Suite 5: Logout & Session Revocation (`POST /api/v1/auth/logout`)

#### `TC-AUTH-07` — Logout revokes refresh token and blocks subsequent `/refresh` (`AUTH.md` Matrix `TC-AUTH-07`)
- **Priority:** `P0` | **Type:** Functional / Security | **Traces To:** `FT-AUTH-03`, `TC-AUTH-07` | **Layer:** Unit + Integration
- **Preconditions:** Both a customer (`FIX-CUST-01`) and an admin (`FIX-ADM-OPS`) have active refresh tokens (`custRT`, `adminRT`).
- **Test Steps:**
  1. Send `POST /api/v1/auth/logout` with `{ "refreshToken": custRT }` (and Bearer `custAT`).
  2. Query `REFRESH_TOKENS` where `TOKEN_HASH = sha256(custRT)`.
  3. Attempt `POST /api/v1/auth/refresh` with `{ "refreshToken": custRT }`.
  4. Repeat Steps 1–3 for `adminRT`.
- **Expected Results:**
  - Logout returns `200 OK`, `success: true`.
  - DB `IS_REVOKED` is `'Y'` for `sha256(custRT)` and `sha256(adminRT)`.
  - Subsequent `POST /api/v1/auth/refresh` returns `401 Unauthorized`, `error.code === "TOKEN_REVOKED"`.

#### `TC-AUTH-39` — Idempotent double logout returns `200 OK` cleanly
- **Priority:** `P1` | **Type:** Functional / Idempotency | **Traces To:** `AUTH.md` §4.4 | **Layer:** Integration
- **Preconditions:** `custRT` already revoked via `TC-AUTH-07`.
- **Test Steps:**
  1. Send `POST /api/v1/auth/logout` a second time with `{ "refreshToken": custRT }`.
- **Expected Results:**
  - HTTP `200 OK`, `success: true`.
  - `REFRESH_TOKENS.IS_REVOKED` remains `'Y'`; subsequent `/refresh` still returns `401 TOKEN_REVOKED`.

#### `TC-AUTH-40` — Logout with valid-format unknown refresh token (no Bearer header)
- **Priority:** `P2` | **Type:** Functional / Edge Case | **Traces To:** `AUTH.md` §4.4 | **Layer:** Integration
- **Preconditions:** No `Authorization` header. Random 40-char token string `"unknown_refresh_token_0123456789abcdefghij"` not in DB.
- **Test Steps:**
  1. Send `POST /api/v1/auth/logout` with `{ "refreshToken": "unknown_refresh_token_0123456789abcdefghij" }`.
- **Expected Results:**
  - HTTP `200 OK` (client logout completes cleanly without leaking token existence) and zero existing `REFRESH_TOKENS` rows are modified.

#### `TC-AUTH-41` — Cross-user logout protection (User A cannot revoke User B's refresh token)
- **Priority:** `P1` | **Type:** Security / Authorization | **Traces To:** `AUTH.md` §4.4, `GAP-AUTH-03` | **Layer:** Unit + Integration
- **Preconditions:** `FIX-CUST-01` (Dimas) has `accessTokenA`; `FIX-CUST-02` (Ratna) has `refreshTokenB`.
- **Test Steps:**
  1. Send `POST /api/v1/auth/logout` with `Authorization: Bearer <accessTokenA>` and body `{ "refreshToken": refreshTokenB }`.
  2. Verify Ratna's `REFRESH_TOKENS` row in DB and call `POST /auth/refresh` with `refreshTokenB`.
- **Expected Results:**
  - Request is rejected (`403 FORBIDDEN`) OR refuses to mutate Ratna's token row.
  - Ratna's `REFRESH_TOKENS.IS_REVOKED` remains `'N'`, and `refreshTokenB` still rotates cleanly (`200 OK`).

#### `TC-AUTH-42` — Logout Zod validation (missing / invalid length `< 20` chars)
- **Priority:** `P2` | **Type:** Boundary Value Analysis | **Traces To:** `AUTH.md` §4.4 | **Layer:** Integration
- **Preconditions:** App running.
- **Test Steps:**
  1. Send `POST /api/v1/auth/logout` with `{}`.
  2. Send `POST /api/v1/auth/logout` with `{ "refreshToken": "short-token-19chars" }`.
- **Expected Results:**
  - Both return HTTP `400 Bad Request` with `error.code === "VALIDATION_ERROR"` on `refreshToken`.

#### `TC-AUTH-43` — Multi-device session isolation on logout
- **Priority:** `P1` | **Type:** Functional / Session Isolation | **Traces To:** `FT-AUTH-03` | **Layer:** Integration
- **Preconditions:** `FIX-CUST-01` logged in on Device 1 (`rtDevice1`) and Device 2 (`rtDevice2`).
- **Test Steps:**
  1. Logout Device 1 using `{ "refreshToken": rtDevice1 }`.
  2. Attempt `POST /api/v1/auth/refresh` with `rtDevice1`.
  3. Attempt `POST /api/v1/auth/refresh` with `rtDevice2`.
- **Expected Results:**
  - `rtDevice1` refresh fails with `401 TOKEN_REVOKED`.
  - `rtDevice2` refresh succeeds with `200 OK` (logging out one device does not invalidate other active devices).

---

### Suite 6: Current Profile & Bearer JWT Middleware (`GET /api/v1/auth/me`, `authenticate`)

#### `TC-AUTH-44` — `GET /api/v1/auth/me` with valid Customer Bearer JWT returns safe customer profile
- **Priority:** `P0` | **Type:** Functional | **Traces To:** `FT-AUTH-01`, `AUTH.md` §4 & §5.4 | **Layer:** Integration
- **Preconditions:** Valid `accessToken` for `FIX-CUST-01`.
- **Test Steps:**
  1. Send `GET /api/v1/auth/me` with `Authorization: Bearer <customerAccessToken>`.
- **Expected Results:**
  - HTTP `200 OK`, `success: true`.
  - `data.actorType === "CUSTOMER"`, `data.user` contains `userId: 1`, `cifNumber: "CIF991001"`, `email: "dimas.aditya@gmail.com"`, `fullName: "Dimas Aditya"`, `phoneNumber: "081298765432"`, `status: "ACTIVE"`.
  - `passwordHash` is strictly omitted.

#### `TC-AUTH-45` — `GET /api/v1/auth/me` with valid Admin Bearer JWT returns safe admin profile + `role`
- **Priority:** `P0` | **Type:** Functional | **Traces To:** `FT-AUTH-02`, `AUTH.md` §4 & §5.4 | **Layer:** Integration
- **Preconditions:** Valid `accessToken` for `FIX-ADM-OPS` (`budi.ops`).
- **Test Steps:**
  1. Send `GET /api/v1/auth/me` with `Authorization: Bearer <adminAccessToken>`.
- **Expected Results:**
  - HTTP `200 OK`, `success: true`.
  - `data.actorType === "ADMIN"`, `data.admin` contains `adminId: 1`, `username: "budi.ops"`, `email: "budi.ops@bni.co.id"`, `fullName: "Budi Hartanto"`, `role: "ADMIN_OPS"`, `status: "ACTIVE"`.
  - `passwordHash` is strictly omitted.

#### `TC-AUTH-46` — Protected route rejects missing, empty, or malformed `Authorization` header
- **Priority:** `P0` | **Type:** Security / Negative | **Traces To:** `CODING_RULES.md` §3 (`authenticate.ts`) | **Layer:** Unit + Integration
- **Preconditions:** App running.
- **Test Steps:**
  1. Call `GET /api/v1/auth/me` with no `Authorization` header.
  2. Call with `Authorization: ""`.
  3. Call with `Authorization: Basic dXNlcjpwYXNz`.
  4. Call with `Authorization: Bearer ` (empty token).
  5. Call with `Authorization: Bearer not.a.jwt`.
- **Expected Results:**
  - All 5 requests return HTTP `401 Unauthorized` with standard error envelope (`error.code` in `UNAUTHORIZED` / `INVALID_TOKEN`).

#### `TC-AUTH-47` — Expired Access JWT returns `401` with exact `error.code === "TOKEN_EXPIRED"`
- **Priority:** `P0` | **Type:** Security / Mobile Auto-Refresh Contract | **Traces To:** `AUTH.md` §6, `GAP-AUTH-11` | **Layer:** Unit + Integration
- **Preconditions:** Sign an Access JWT with `JWT_ACCESS_SECRET` and `exp = now - 10` seconds (or advance Jest fake timers past `15m`).
- **Test Steps:**
  1. Call `GET /api/v1/auth/me` with `Authorization: Bearer <expiredAccessToken>`.
- **Expected Results:**
  - HTTP `401 Unauthorized`.
  - Body: `success === false`, `error.code === "TOKEN_EXPIRED"` (exact string required by Mobile auto-refresh interceptor).

#### `TC-AUTH-48` — Tampered JWT, `alg: none` forged JWT, and Refresh Token used as Bearer Access Token
- **Priority:** `P0` | **Type:** Security | **Traces To:** `CODING_RULES.md` §7.2 | **Layer:** Unit + Integration
- **Preconditions:** Valid `accessToken` and `refreshToken` from `FIX-CUST-01`.
- **Test Steps:**
  1. Modify payload claim (`sub: 2`) in `accessToken` without re-signing.
  2. Forge unsigned JWT with header `{"alg":"none","typ":"JWT"}` and empty signature.
  3. Send valid `refreshToken` (signed with `JWT_REFRESH_SECRET`) as `Authorization: Bearer <refreshToken>` to `GET /api/v1/auth/me`.
- **Expected Results:**
  - All 3 requests return HTTP `401 Unauthorized` (`INVALID_TOKEN`).

#### `TC-AUTH-49` — Suspended user/admin calling `GET /api/v1/auth/me` with unexpired Access JWT is rejected (`403`)
- **Priority:** `P1` | **Type:** Security / Live Status Check | **Traces To:** `GAP-AUTH-02` | **Layer:** Unit + Integration
- **Preconditions:** Customer `FIX-CUST-01` obtains valid `accessToken`, then DB updates `USERS.STATUS = 'SUSPENDED'`.
- **Test Steps:**
  1. Call `GET /api/v1/auth/me` with `Authorization: Bearer <accessToken>`.
- **Expected Results:**
  - HTTP `403 Forbidden`, `error.code === "ACCOUNT_SUSPENDED"`.

#### `TC-AUTH-50` — Request correlation header `x-request-id` preserved in Auth success and error envelopes
- **Priority:** `P2` | **Type:** Observability / Contract | **Traces To:** `src/app.ts` L43-L49, `lib/middleware/error-handler.ts` | **Layer:** Integration
- **Preconditions:** App running.
- **Test Steps:**
  1. Call `POST /api/v1/auth/customer/login` (valid) with header `x-request-id: qa-trace-auth-001`.
  2. Call `POST /api/v1/auth/customer/login` (invalid password) with header `x-request-id: qa-trace-auth-002`.
- **Expected Results:**
  - Step 1 echoes `res.headers['x-request-id'] === "qa-trace-auth-001"`.
  - Step 2 echoes `res.headers['x-request-id'] === "qa-trace-auth-002"` and `res.body.error.requestId === "qa-trace-auth-002"`.

---

### Suite 7: Domain Isolation & RBAC Authorization (`requireCustomer`, `requireAdminRole`)

#### `TC-AUTH-05` — Bidirectional cross-domain rejection (`AUTH.md` Matrix `TC-AUTH-05`)
- **Priority:** `P0` | **Type:** Security / Domain Isolation | **Traces To:** `FT-AUTH-01/02`, `TC-AUTH-05` | **Layer:** Unit + Integration
- **Preconditions:** Valid Customer JWT (`FIX-CUST-01`) and valid Admin JWTs (`FIX-ADM-OPS`, `FIX-ADM-BIZ`, `FIX-ADM-SUPER`).
- **Test Steps:**
  1. Call Admin endpoints (`/api/v1/admin/billers`, `/api/v1/admin/transactions/batches/today`, `/api/v1/admin/scheduler/status`, `/api/v1/admin/analytics/fbi-summary`) using the **Customer** JWT.
  2. Call Customer endpoints (`/api/v1/accounts/me`, `/api/v1/subscriptions`, `/api/v1/notifications/preferences`, `/api/v1/auth/biometrics/enroll`) using **Admin** JWT (`ADMIN_OPS` and `SUPER_ADMIN`).
- **Expected Results:**
  - Every cross-domain call returns HTTP `403 Forbidden` with `error.code === "FORBIDDEN"`.
  - Zero business handlers are invoked.

#### `TC-AUTH-51` — `ADMIN_OPS` allowed on Operations, Retry Queue, Scheduler & Biller Circuit-Breaker routes
- **Priority:** `P0` | **Type:** Authorization / RBAC | **Traces To:** `FT-AUTH-02`, `BILLERS.md`, `TRANSACTIONS.md`, `SCHEDULER.md` | **Layer:** Unit (`authorize.middleware.test.ts`) + Integration
- **Preconditions:** Valid `ADMIN_OPS` JWT (`FIX-ADM-OPS`).
- **Test Steps:**
  1. Verify `requireAdminRole('ADMIN_OPS', 'SUPER_ADMIN')` and `requireAdminRole('ADMIN_OPS', 'ADMIN_BIZ', 'SUPER_ADMIN')` allow `ADMIN_OPS` on:
     - `PATCH /api/v1/admin/billers/:id/status`
     - `GET /api/v1/admin/transactions/batches/today`, `GET/POST /retry-queue`, `POST /:id/retry`, `GET /audit`
     - `GET /api/v1/admin/scheduler/status`, `POST /run-inactivity-scan`, `POST /run-reminders`, `POST /run-debits`
- **Expected Results:**
  - Auth/RBAC middleware passes `next()` without `403` (endpoint proceeds to controller/service).

#### `TC-AUTH-52` — `ADMIN_OPS` denied on `ADMIN_BIZ`-exclusive routes (Biller CRUD & Analytics)
- **Priority:** `P0` | **Type:** Authorization / RBAC | **Traces To:** `FT-AUTH-02`, `BILLERS.md`, `ANALYTICS.md` | **Layer:** Unit + Integration
- **Preconditions:** Valid `ADMIN_OPS` JWT (`FIX-ADM-OPS`).
- **Test Steps:**
  1. Invoke `POST /api/v1/admin/billers`, `PUT /api/v1/admin/billers/:id`.
  2. Invoke `GET /api/v1/admin/analytics/fbi-summary`, `/billers`, `/mandates`, `/export`.
- **Expected Results:**
  - Every request returns HTTP `403 Forbidden`, `error.code === "FORBIDDEN"`.

#### `TC-AUTH-53` — `ADMIN_BIZ` allowed on Biller CRUD, Biller Status, Scheduler Status & Executive Analytics
- **Priority:** `P0` | **Type:** Authorization / RBAC | **Traces To:** `FT-AUTH-02`, `BILLERS.md`, `ANALYTICS.md`, `SCHEDULER.md` | **Layer:** Unit + Integration
- **Preconditions:** Valid `ADMIN_BIZ` JWT (`FIX-ADM-BIZ`).
- **Test Steps:**
  1. Invoke `POST /api/v1/admin/billers`, `PUT /api/v1/admin/billers/:id`, `PATCH /api/v1/admin/billers/:id/status`.
  2. Invoke `GET /api/v1/admin/scheduler/status`.
  3. Invoke `GET /api/v1/admin/analytics/fbi-summary`, `/billers`, `/mandates`, `/export`.
- **Expected Results:**
  - Auth/RBAC middleware passes `next()` without `403`.

#### `TC-AUTH-54` — `ADMIN_BIZ` denied on `ADMIN_OPS`-exclusive routes (Transactions Ops & Manual Scheduler Runs)
- **Priority:** `P0` | **Type:** Authorization / RBAC | **Traces To:** `FT-AUTH-02`, `TRANSACTIONS.md`, `SCHEDULER.md` | **Layer:** Unit + Integration
- **Preconditions:** Valid `ADMIN_BIZ` JWT (`FIX-ADM-BIZ`).
- **Test Steps:**
  1. Invoke `GET /api/v1/admin/transactions/batches/today`, `POST /api/v1/admin/transactions/retry-queue`, `GET /api/v1/admin/transactions/audit`.
  2. Invoke `POST /api/v1/admin/scheduler/run-inactivity-scan`, `/run-reminders`, `/run-debits`.
- **Expected Results:**
  - Every request returns HTTP `403 Forbidden`, `error.code === "FORBIDDEN"`.

#### `TC-AUTH-55` — `SUPER_ADMIN` allowed across all `/api/v1/admin/*` routes
- **Priority:** `P0` | **Type:** Authorization / RBAC | **Traces To:** `FT-AUTH-02`, `AUTH.md` §1 & §6 | **Layer:** Unit + Integration
- **Preconditions:** Valid `SUPER_ADMIN` JWT (`FIX-ADM-SUPER`).
- **Test Steps:**
  1. Invoke routes guarded by `ADMIN_OPS`, routes guarded by `ADMIN_BIZ`, and shared admin routes.
- **Expected Results:**
  - RBAC middleware allows `SUPER_ADMIN` on all `/api/v1/admin/*` routes without `403`.

#### `TC-AUTH-56` — `SUPER_ADMIN` denied on Customer-only routes (including Biometrics)
- **Priority:** `P0` | **Type:** Security / Domain Isolation | **Traces To:** `CODING_RULES.md` §7.1 | **Layer:** Unit + Integration
- **Preconditions:** Valid `SUPER_ADMIN` JWT (`FIX-ADM-SUPER`).
- **Test Steps:**
  1. Call `POST /api/v1/auth/biometrics/enroll` and `GET /api/v1/accounts/me` with `SUPER_ADMIN` Bearer token.
- **Expected Results:**
  - HTTP `403 Forbidden`, `error.code === "FORBIDDEN"` (`SUPER_ADMIN` does NOT bypass `requireCustomer`).

#### `TC-AUTH-57` — Admin JWT with unknown/tampered or missing `role` claim rejected (`403`)
- **Priority:** `P1` | **Type:** Security / Edge Case | **Traces To:** `AUTH.md` §5.2 | **Layer:** Unit (`authorize.middleware.test.ts`)
- **Preconditions:** Construct `req.auth` (or sign a test JWT) with `{ sub: 1, actorType: 'ADMIN', role: 'ROOT' as any }` and `{ sub: 1, actorType: 'ADMIN', role: undefined }`.
- **Test Steps:**
  1. Pass both requests through `requireAdminRole('ADMIN_OPS', 'ADMIN_BIZ', 'SUPER_ADMIN')`.
- **Expected Results:**
  - Both fail with `ForbiddenError` (`403 FORBIDDEN`).

#### `TC-AUTH-58` — Authorization middlewares fail closed when `req.auth` is undefined
- **Priority:** `P1` | **Type:** Unit / Defense-in-Depth | **Traces To:** `CODING_RULES.md` §3 | **Layer:** Unit (`authorize.middleware.test.ts`)
- **Preconditions:** Express mock `req = {}` (`req.auth === undefined`), `res`, `next`.
- **Test Steps:**
  1. Call `requireCustomer(req, res, next)`.
  2. Call `requireAdminRole('ADMIN_OPS')(req, res, next)`.
- **Expected Results:**
  - Both invoke `next(err)` with `UnauthorizedError` (`401`) or `ForbiddenError` (`403`), NEVER allowing `next()` without error.

---

### Suite 8: Device Biometrics — Enroll, Challenge, Verify & Revoke (`FT-MND-01`)

#### `TC-AUTH-59` — Enroll valid RSA-2048 SPKI public key (`POST /api/v1/auth/biometrics/enroll`)
- **Priority:** `P0` | **Type:** Functional / Crypto | **Traces To:** `FT-MND-01`, `AUTH.md` §4.5 | **Layer:** Unit + Integration
- **Preconditions:** Logged-in customer `FIX-CUST-01`, fresh RSA-2048 keypair (`FIX-KEY-RSA`) exported as Base64 SPKI DER.
- **Test Steps:**
  1. Send `POST /api/v1/auth/biometrics/enroll` with `Authorization: Bearer <custAT>` and body:
     ```json
     {
       "deviceId": "device-rsa-qa-001",
       "publicKey": "<base64-spki-rsa-2048>"
     }
     ```
  2. Inspect `USER_BIOMETRICS` row for `(1, "device-rsa-qa-001")`.
- **Expected Results:**
  - HTTP `201 Created` (or `200 OK` per `GAP-AUTH-05` resolution), `success: true`, `data: { biometricId: expect.any(Number), deviceId: "device-rsa-qa-001", isActive: true }`.
  - DB row exists with `USER_ID = 1`, `DEVICE_ID = "device-rsa-qa-001"`, `IS_ACTIVE = 'Y'`, `LAST_USED_AT = NULL`.

#### `TC-AUTH-60` — Enroll valid ECDSA P-256 SPKI public key
- **Priority:** `P0` | **Type:** Functional / Crypto | **Traces To:** `FT-MND-01`, `AUTH.md` §4.5 | **Layer:** Unit + Integration
- **Preconditions:** Logged-in customer `FIX-CUST-02`, fresh ECDSA P-256 keypair (`FIX-KEY-EC`) exported as Base64 SPKI DER.
- **Test Steps:**
  1. Send `POST /api/v1/auth/biometrics/enroll` with `deviceId: "device-ec-qa-001"` and `publicKey: "<base64-spki-ec-p256>"`.
- **Expected Results:**
  - HTTP `201`/`200`, `data: { biometricId, deviceId: "device-ec-qa-001", isActive: true }`.
  - DB row persisted with `IS_ACTIVE = 'Y'`.

#### `TC-AUTH-61` — Upsert `(userId, deviceId)` rotates key and re-activates previously revoked device
- **Priority:** `P1` | **Type:** Functional / Idempotency | **Traces To:** `AUTH.md` §4.5, `DATABASE_SCHEMA.md` §3.3 (`uq_user_device`) | **Layer:** Unit + Integration
- **Preconditions:** Customer `FIX-CUST-01` enrolled `device-rsa-qa-001` with `RSA_Key_1`, then revoked it via `DELETE /biometrics/device-rsa-qa-001` (`IS_ACTIVE = 'N'`).
- **Test Steps:**
  1. Call `POST /api/v1/auth/biometrics/enroll` for the same `deviceId: "device-rsa-qa-001"` with a new key `RSA_Key_2`.
  2. Query `USER_BIOMETRICS` count for `(userId: 1, deviceId: "device-rsa-qa-001")`.
- **Expected Results:**
  - Succeeds without `ORA-00001` unique constraint crash (`uq_user_device`).
  - Only **1** row exists for `(1, "device-rsa-qa-001")`, with `PUBLIC_KEY = RSA_Key_2` and `IS_ACTIVE = 'Y'`.

#### `TC-AUTH-62` — Same `deviceId` enrolled by two different customers remains isolated by `userId`
- **Priority:** `P2` | **Type:** Functional / Multi-Tenant Isolation | **Traces To:** `DATABASE_SCHEMA.md` §3.3 (`uq_user_device`) | **Layer:** Integration
- **Preconditions:** Customer 1 (`FIX-CUST-01`) and Customer 2 (`FIX-CUST-02`) share a physical/emulator device string `"shared-emulator-01"`.
- **Test Steps:**
  1. Customer 1 enrolls `"shared-emulator-01"` with `Key_1`.
  2. Customer 2 enrolls `"shared-emulator-01"` with `Key_2`.
- **Expected Results:**
  - Both enrollments succeed (`uq_user_device` is composite `(user_id, device_id)`).
  - Two distinct rows exist; Customer 1's key is untouched by Customer 2's enrollment.

#### `TC-AUTH-63` — Reject malformed, non-key, or private key passed to `/biometrics/enroll` (`400 INVALID_PUBLIC_KEY`)
- **Priority:** `P0` | **Type:** Negative / Crypto Security | **Traces To:** `AUTH.md` §4.5 | **Layer:** Unit + Integration
- **Preconditions:** Logged-in customer `FIX-CUST-01`.
- **Test Steps:**
  1. Submit random base64 string of length 48 (`"AAAA...=="`).
  2. Submit valid PEM/DER **private** key instead of public key.
  3. Submit truncated/corrupted RSA SPKI Base64 string.
- **Expected Results:**
  - All 3 return HTTP `400 Bad Request` with `error.code === "INVALID_PUBLIC_KEY"`.
  - No row inserted in `USER_BIOMETRICS`.

#### `TC-AUTH-64` — Enroll Zod field length boundaries (`deviceId` & `publicKey`)
- **Priority:** `P2` | **Type:** Boundary Value Analysis | **Traces To:** `AUTH.md` §4.5 | **Layer:** Integration
- **Preconditions:** Logged-in customer `FIX-CUST-01`.
- **Test Steps:**
  1. `deviceId: "ab"` (2 chars < min 3).
  2. `deviceId: "d".repeat(101)` (101 chars > max 100).
  3. `publicKey: "k".repeat(31)` (31 chars < min 32).
  4. `publicKey: "k".repeat(1001)` (1001 chars > max 1000).
- **Expected Results:**
  - All 4 return HTTP `400 Bad Request`, `error.code === "VALIDATION_ERROR"`.

#### `TC-AUTH-65` — Unauthenticated and Admin callers blocked from all `/biometrics/*` endpoints
- **Priority:** `P0` | **Type:** Security / Domain Isolation | **Traces To:** `AUTH.md` §4 | **Layer:** Integration
- **Preconditions:** Admin JWT (`FIX-ADM-OPS`).
- **Test Steps:**
  1. Call `POST /enroll`, `POST /challenge`, `POST /verify`, `DELETE /:deviceId` without `Authorization` header.
  2. Call all 4 endpoints with `Authorization: Bearer <adminAccessToken>`.
- **Expected Results:**
  - Unauthenticated calls return `401 Unauthorized`.
  - Admin calls return `403 Forbidden`, `error.code === "FORBIDDEN"`.

#### `TC-AUTH-66` — Biometric challenge generation (`POST /api/v1/auth/biometrics/challenge`)
- **Priority:** `P0` | **Type:** Functional / Crypto | **Traces To:** `FT-MND-01`, `AUTH.md` §4.6 | **Layer:** Unit + Integration
- **Preconditions:** Customer `FIX-CUST-01` has active enrolled device `device-rsa-qa-001`.
- **Test Steps:**
  1. Call `POST /api/v1/auth/biometrics/challenge` twice with `{ "deviceId": "device-rsa-qa-001" }`.
- **Expected Results:**
  - Both return `200 OK`, `data: { challenge: <64-char hex (32 random bytes)>, expiresInSeconds: 120 }`.
  - Both `challenge` values are cryptographically distinct (CSPRNG, non-repeating).

#### `TC-AUTH-67` — Challenge fails for unregistered device or device owned by another customer
- **Priority:** `P0` | **Type:** Negative / Authorization | **Traces To:** `AUTH.md` §4.6 | **Layer:** Integration
- **Preconditions:** `device-ec-qa-001` is enrolled under Customer 2 (`FIX-CUST-02`) only; `"unknown-device-999"` is not enrolled anywhere.
- **Test Steps:**
  1. Customer 1 (`FIX-CUST-01`) requests `POST /api/v1/auth/biometrics/challenge` for `{ "deviceId": "unknown-device-999" }`.
  2. Customer 1 requests `POST /api/v1/auth/biometrics/challenge` for `{ "deviceId": "device-ec-qa-001" }`.
- **Expected Results:**
  - Both return `404 Not Found` (`BIOMETRIC_DEVICE_NOT_FOUND`).

#### `TC-AUTH-68` — Challenge Zod validation boundaries (`deviceId` <3 or >100 chars)
- **Priority:** `P2` | **Type:** Boundary Value Analysis | **Traces To:** `AUTH.md` §4.6 | **Layer:** Integration
- **Preconditions:** Logged-in customer `FIX-CUST-01`.
- **Test Steps:**
  1. Send `{ "deviceId": "ab" }` and `{ "deviceId": "d".repeat(101) }`.
- **Expected Results:**
  - Both return `400 Bad Request`, `error.code === "VALIDATION_ERROR"`.

#### `TC-AUTH-08` — Full biometric flow: enroll -> challenge -> verify RSA-SHA256 & ECDSA-SHA256 (valid & tampered) (`AUTH.md` Matrix `TC-AUTH-08`)
- **Priority:** `P0` | **Type:** Functional / E2E Crypto | **Traces To:** `FT-MND-01`, `TC-AUTH-08` | **Layer:** Unit + Integration
- **Preconditions:**
  - Flow A: `FIX-CUST-01` enrolled with RSA-2048 SPKI key (`FIX-KEY-RSA`).
  - Flow B: `FIX-CUST-02` enrolled with ECDSA P-256 SPKI key (`FIX-KEY-EC`).
- **Test Steps:**
  1. **Valid RSA-2048:** Request challenge `C1` for `FIX-CUST-01`; sign `C1` with RSA private key (`SHA256`, Base64); call `POST /api/v1/auth/biometrics/verify` with `{ deviceId, challenge: C1, signature }`. Check `USER_BIOMETRICS.LAST_USED_AT`.
  2. **Valid ECDSA P-256:** Request challenge `C2` for `FIX-CUST-02`; sign `C2` with ECDSA private key (`SHA256`, Base64); call `POST /api/v1/auth/biometrics/verify`. Check `USER_BIOMETRICS.LAST_USED_AT`.
  3. **Tampered Signature:** Request challenge `C3` for `FIX-CUST-01`; flip 2 chars in valid Base64 signature; call `POST /api/v1/auth/biometrics/verify`.
  4. **Wrong Private Key:** Request challenge `C4` for `FIX-CUST-01`; sign `C4` with a different RSA private key; call `POST /api/v1/auth/biometrics/verify`.
- **Expected Results:**
  - Steps 1 & 2 return `200 OK`, `success: true`, `data.verified === true` (and `data.biometricAssertionToken` present as non-empty signed token); `USER_BIOMETRICS.LAST_USED_AT` updated to non-null recent timestamp.
  - Steps 3 & 4 return `401 Unauthorized`, `error.code === "INVALID_BIOMETRIC_SIGNATURE"`; `LAST_USED_AT` is NOT updated for the failed attempt.

#### `TC-AUTH-69` — Single-use biometric challenge replay rejected
- **Priority:** `P0` | **Type:** Security / Replay Prevention | **Traces To:** `AUTH.md` §4.7 | **Layer:** Unit + Integration
- **Preconditions:** Customer `FIX-CUST-01` obtained challenge `C1`, signed it, and verified it once (`200 OK`).
- **Test Steps:**
  1. Immediately resend the exact same `{ deviceId, challenge: C1, signature }` payload to `POST /api/v1/auth/biometrics/verify`.
- **Expected Results:**
  - HTTP `401 Unauthorized` (`INVALID_BIOMETRIC_SIGNATURE` or `CHALLENGE_NOT_FOUND` / `CHALLENGE_EXPIRED`).
  - No `biometricAssertionToken` issued on replay.

#### `TC-AUTH-70` — Expired biometric challenge (`> 120s` TTL) rejected
- **Priority:** `P0` | **Type:** Boundary Value / Security | **Traces To:** `AUTH.md` §4.6 & §4.7 | **Layer:** Unit (`auth.service.test.ts` / `crypto.test.ts`)
- **Preconditions:** `jest.useFakeTimers()` enabled; customer obtains challenge `C_exp` at `t = 0`.
- **Test Steps:**
  1. Advance system time by `119,000 ms` -> verify boundary (`t = 119s`) succeeds with `200 OK` (on a fresh challenge `C_boundary`).
  2. Obtain new challenge `C_exp` at `t = 0`; advance system time by `121,000 ms` (`> 120s`); sign `C_exp` with valid private key and call `verify`.
- **Expected Results:**
  - At `119s`, verification succeeds (`200 OK`).
  - At `121s`, verification fails with `401` (`INVALID_BIOMETRIC_SIGNATURE` / `CHALLENGE_EXPIRED`), even though cryptographic signature is mathematically valid.

#### `TC-AUTH-71` — Cross-user and cross-device challenge binding rejection
- **Priority:** `P0` | **Type:** Security / Binding Integrity | **Traces To:** `AUTH.md` §4.6 & §4.7 | **Layer:** Unit + Integration
- **Preconditions:**
  - Customer 1 enrolls `device-1A` (`Key_1A`) and `device-1B` (`Key_1B`).
  - Customer 2 enrolls `device-2A` (`Key_2A`).
- **Test Steps:**
  1. **Cross-device:** Customer 1 requests challenge `C_1A` for `device-1A`, signs with `Key_1B`, and submits `{ deviceId: "device-1B", challenge: C_1A, signature }`.
  2. **Cross-user:** Customer 1 requests challenge `C_1A` for `device-1A`; Customer 2 submits `{ deviceId: "device-2A", challenge: C_1A, signature: signedWithKey2A }`.
- **Expected Results:**
  - Both return `401 Unauthorized` (challenge is strictly bound to `{ userId, deviceId }`).

#### `TC-AUTH-72` — Biometric verify Zod validation & malformed Base64 signature handling
- **Priority:** `P2` | **Type:** Boundary Value Analysis | **Traces To:** `AUTH.md` §4.7 | **Layer:** Integration
- **Preconditions:** Logged-in customer `FIX-CUST-01`.
- **Test Steps:**
  1. Submit `challenge` with length `15` (< 16) and `signature` with length `15` (< 16).
  2. Submit `challenge` length `64` and `signature: "not!valid!base64!!"` (>= 16 chars) on an active challenge.
- **Expected Results:**
  - Step 1 returns `400 Bad Request`, `error.code === "VALIDATION_ERROR"`.
  - Step 2 returns `401 INVALID_BIOMETRIC_SIGNATURE` cleanly without unhandled `500` crypto exception.

#### `TC-AUTH-09` — Biometric device revocation (`DELETE /biometrics/:deviceId`) blocks future challenges and pending verifications (`AUTH.md` Matrix `TC-AUTH-09`)
- **Priority:** `P0` | **Type:** Functional / Security | **Traces To:** `FT-MND-01`, `TC-AUTH-09` | **Layer:** Unit + Integration
- **Preconditions:** `FIX-CUST-01` has active enrolled device `device-rsa-qa-001` and obtains a pending challenge `C_pending` prior to revocation.
- **Test Steps:**
  1. Send `DELETE /api/v1/auth/biometrics/device-rsa-qa-001` with Customer 1 Bearer token.
  2. Query `USER_BIOMETRICS` for `(1, "device-rsa-qa-001")`.
  3. Attempt `POST /api/v1/auth/biometrics/challenge` for `{ "deviceId": "device-rsa-qa-001" }`.
  4. Attempt `POST /api/v1/auth/biometrics/verify` using `C_pending` and valid RSA signature.
- **Expected Results:**
  - Step 1 returns `200 OK`, `success: true`.
  - Step 2: row exists with `IS_ACTIVE = 'N'` (soft revocation preserved for audit trail).
  - Step 3 returns `404` / `403` (`BIOMETRIC_DEVICE_NOT_FOUND` or `BIOMETRIC_DEVICE_REVOKED`, per `GAP-AUTH-07`).
  - Step 4 returns `401 INVALID_BIOMETRIC_SIGNATURE` (or `403` / `404`) — a revoked device cannot verify even a pre-issued challenge.

#### `TC-AUTH-73` — Revoking non-existent or another customer's `deviceId` returns `404`
- **Priority:** `P1` | **Type:** Negative / Authorization | **Traces To:** `AUTH.md` §4 | **Layer:** Integration
- **Preconditions:** `device-ec-qa-001` belongs to Customer 2 (`FIX-CUST-02`).
- **Test Steps:**
  1. Customer 1 sends `DELETE /api/v1/auth/biometrics/non-existent-device`.
  2. Customer 1 sends `DELETE /api/v1/auth/biometrics/device-ec-qa-001`.
- **Expected Results:**
  - Both return `404 Not Found` (`BIOMETRIC_DEVICE_NOT_FOUND`).
  - Customer 2's `device-ec-qa-001` remains `IS_ACTIVE = 'Y'`.

---

### Suite 9: Database Constraints, Security Hardening, CORS, Logging & Automation Parity

#### `TC-AUTH-74` — Exclusive Arc (`chk_rt_owner`) enforcement on `REFRESH_TOKENS`
- **Priority:** `P0` | **Type:** Data Integrity / Constraint | **Traces To:** `AUTH.md` §3 & §7, `DATABASE_SCHEMA.md` §3.4 | **Layer:** Unit + DB Integration
- **Preconditions:** `RefreshTokenEntity` repository / Oracle DB connection.
- **Test Steps:**
  1. Attempt to persist a `RefreshTokenEntity` with **both** `userId: 1` and `adminId: 1`.
  2. Attempt to persist a `RefreshTokenEntity` with **both** `userId: null` and `adminId: null`.
- **Expected Results:**
  - Service/helper guard rejects invalid Exclusive Arc payloads prior to or at DB boundary.
  - At the Oracle DB layer, `chk_rt_owner` raises `ORA-02290`, which `errorHandler` maps to HTTP `400 CONSTRAINT_VIOLATION` without leaking SQL.

#### `TC-AUTH-75` — Oracle Schema Check & Unique Constraints alignment (`InitialSchema` vs `auth.model.ts`)
- **Priority:** `P1` | **Type:** Data Integrity | **Traces To:** `db/migrations/1733100000000-InitialSchema.ts`, `src/auth/auth.model.ts` | **Layer:** DB Integration / Unit
- **Preconditions:** Oracle test schema initialized.
- **Test Steps:**
  1. Verify `oracleBooleanTransformer` maps `true <-> 'Y'` and `false <-> 'N'` on `UserBiometricEntity.isActive` and `RefreshTokenEntity.isRevoked`.
  2. Verify `chk_users_status`, `chk_admin_role`, `chk_admin_status`, `chk_bio_active`, `chk_rt_revoked`, `uq_user_device`, and `TOKEN_HASH` unique constraints reject invalid literals (mapped cleanly by `errorHandler` `ORA-02290` -> `400`, `ORA-00001` -> `409`).
- **Expected Results:**
  - All entity mappings and Oracle constraints align 1:1 with zero `synchronize: true` usage.

#### `TC-AUTH-76` — BCrypt password hashing & verification strength (`lib/crypto.ts`)
- **Priority:** `P1` | **Type:** Unit / Security | **Traces To:** `CODING_RULES.md` §7.4 | **Layer:** Unit (`crypto.test.ts`)
- **Preconditions:** `lib/crypto.ts` loaded.
- **Test Steps:**
  1. Hash `"Password123!"` twice with `hashPassword`.
  2. Parse BCrypt cost factor from the generated hash (`$2a$XX$` or `$2b$XX$`).
  3. Verify `comparePassword("Password123!", hash1)` is `true` and `comparePassword("Password123?", hash1)` is `false`.
- **Expected Results:**
  - `hash1 !== hash2` (unique per-hash random salt).
  - Extracted BCrypt cost factor `>= 10`.
  - Exact password matches `true`; 1-char mismatch returns `false`.

#### `TC-AUTH-77` — Zero secret, SQL, or stack-trace leakage in Auth responses & `errorHandler`
- **Priority:** `P0` | **Type:** Security | **Traces To:** `AUTH.md` §5.4, `lib/middleware/error-handler.ts` | **Layer:** Unit + Integration
- **Preconditions:** Trigger `200`/`201` on register, login, refresh, `/me`, and `400`/`401`/`403`/`500` error paths (including a mocked unhandled DB error containing SQL text).
- **Test Steps:**
  1. Inspect all JSON response bodies across Auth endpoints.
  2. Inspect HTTP `500 INTERNAL_SERVER_ERROR` body when a service throws `new Error("ORA-12345: SELECT password_hash FROM USERS")`.
- **Expected Results:**
  - No response body contains `"password"`, `"passwordHash"`, `"tokenHash"`, `"JWT_ACCESS_SECRET"`, `"SELECT "`, or file stack traces.
  - Unhandled error returns generic `"An unexpected internal error occurred"` with `requestId`.

#### `TC-AUTH-78` — Structured logger redaction verification (`lib/logger.ts`) & sensitive-field audit
- **Priority:** `P1` | **Type:** Security / Logging | **Traces To:** `CODING_RULES.md` §7.5, `lib/logger.ts`, `GAP-AUTH-08` | **Layer:** Unit (`logger.test.ts`)
- **Preconditions:** Spy on `console.error` (since `lib/logger.ts` suppresses `INFO`/`WARN` when `NODE_ENV=test` and logs `ERROR`).
- **Test Steps:**
  1. Call `logger.error('Auth failure', { password: 'p', passwordHash: 'h', accessToken: 'a', refreshToken: 'r', biometricSignature: 'bs', publicKey: 'pk', Authorization: 'Bearer x', tokenHash: 'th', signature: 'sig', biometricAssertionToken: 'bat', challenge: 'ch' })`.
- **Expected Results:**
  - `password`, `passwordHash`, `accessToken`, `refreshToken`, `biometricSignature`, `publicKey`, `Authorization`, `tokenHash` MUST print `"[REDACTED]"`.
  - **Regression Gate (`GAP-AUTH-08`):** `signature`, `biometricAssertionToken`, and `challenge` MUST also be added to `REDACTED_KEYS` in `lib/logger.ts` so they print `"[REDACTED]"` instead of raw values.

#### `TC-AUTH-79` — CORS origin allowlist for Web Admin Portal vs Mobile non-origin clients (`src/app.ts`)
- **Priority:** `P1` | **Type:** Security / Integration | **Traces To:** `AUTH.md` §6, `CODING_RULES.md` §7.6, `src/app.ts` L11-L40 | **Layer:** Integration
- **Preconditions:** `ALLOWED_ORIGINS="http://localhost:5173,http://localhost:3001"`.
- **Test Steps:**
  1. Send `OPTIONS /api/v1/auth/admin/login` (or `POST`) with `Origin: http://localhost:5173`.
  2. Send request with `Origin: https://evil-phishing.example.com`.
  3. Send request with no `Origin` header (simulating React Native mobile client).
- **Expected Results:**
  - Step 1 includes `Access-Control-Allow-Origin: http://localhost:5173` and `Access-Control-Allow-Credentials: true`.
  - Step 2 is blocked by CORS middleware (no `Access-Control-Allow-Origin` header, error returned).
  - Step 3 succeeds (`200`/`401` normal API handling, not blocked by CORS).

#### `TC-AUTH-80` — Helmet security headers & 1 MB JSON body limit enforcement (`src/app.ts`)
- **Priority:** `P2` | **Type:** Security | **Traces To:** `CODING_RULES.md` §2 & §7.6, `src/app.ts` L27-L41 | **Layer:** Integration
- **Preconditions:** App running.
- **Test Steps:**
  1. Inspect response headers from `POST /api/v1/auth/customer/login`.
  2. Send `POST /api/v1/auth/customer/login` with a >1.1 MB JSON payload.
- **Expected Results:**
  - Step 1: `x-powered-by` header is removed; Helmet headers (`x-content-type-options: nosniff`, `x-frame-options` / `content-security-policy`) are present.
  - Step 2: Express rejects oversized payload with `413 Payload Too Large` (handled gracefully without crashing process).

#### `TC-AUTH-81` — `test/setup.ts` deterministic environment safety check
- **Priority:** `P2` | **Type:** Test Harness Integrity | **Traces To:** `CODING_RULES.md` §10.3, `test/setup.ts` | **Layer:** Unit
- **Preconditions:** Jest test run initialized.
- **Test Steps:**
  1. Assert `process.env.NODE_ENV`, `process.env.SCHEDULER_ENABLED`, `process.env.DIRECT_API_MOCK_MODE`, `process.env.TZ`.
- **Expected Results:**
  - `NODE_ENV === 'test'`, `SCHEDULER_ENABLED === 'false'`, `DIRECT_API_MOCK_MODE === 'true'`, `TZ === 'Asia/Jakarta'`.

#### `TC-AUTH-82` — Postman Collection v2.1 & Environment Synchronization Contract (`Auth` folder)
- **Priority:** `P1` | **Type:** Contract / Post-Test Gate | **Traces To:** `CODING_RULES.md` §10.1, `postman/wondr-subsync.postman_collection.json` | **Layer:** Contract Check
- **Preconditions:** Auth integration tests implemented.
- **Test Steps:**
  1. Parse `postman/wondr-subsync.postman_collection.json` and `postman/wondr-subsync.postman_environment.json` via `JSON.parse()`.
  2. Inspect `Auth` folder items, URLs, Zod-valid sample bodies, `{{...}}` variables, and `test` event scripts.
- **Expected Results:**
  - Valid JSON in both files; collection schema is Postman v2.1.0.
  - `Auth` folder contains all 10 endpoints under `{{baseUrl}}/api/v1/auth/...`.
  - `/customer/login`, `/admin/login`, and `/refresh` include `pm.test` scripts asserting `json.success === true` and saving `customerAccessToken`, `customerRefreshToken`, `adminAccessToken`, `adminRefreshToken`.
  - Zero hardcoded real passwords, JWT secrets, or live DB credentials committed in either file.

---

## 6. Automation Implementation Blueprint

Once `src/auth/*`, `lib/jwt.ts`, `lib/crypto.ts`, and `lib/middleware/{authenticate,authorize,validate}.ts` are implemented, map the 82 test cases across the repository test suite as follows:

1. **`test/unit/auth.service.test.ts` (and `test/unit/auth.crypto-rbac.test.ts`):**
   - Pure unit coverage with mocked TypeORM repositories & `QueryRunner`:
     - `TC-AUTH-01`..`TC-AUTH-09` (core service behaviors)
     - `TC-AUTH-14`, `TC-AUTH-16`, `TC-AUTH-17`, `TC-AUTH-28`, `TC-AUTH-29`, `TC-AUTH-30`..`TC-AUTH-35`, `TC-AUTH-37`, `TC-AUTH-38`, `TC-AUTH-41`, `TC-AUTH-47`, `TC-AUTH-48`, `TC-AUTH-49`, `TC-AUTH-51`..`TC-AUTH-61`, `TC-AUTH-63`, `TC-AUTH-66`, `TC-AUTH-69`, `TC-AUTH-70`, `TC-AUTH-71`, `TC-AUTH-74`, `TC-AUTH-76`, `TC-AUTH-78`, `TC-AUTH-81`.
   - Uses `jest.useFakeTimers()` for `15m` Access JWT expiration (`TC-AUTH-47`) and `119s` vs `121s` biometric challenge TTL boundary (`TC-AUTH-70`).

2. **`test/integration/auth.integration.test.ts`:**
   - Full HTTP pipeline via `supertest(app)` against `src/app.ts`:
     - `TC-AUTH-01`..`TC-AUTH-13`, `TC-AUTH-15`, `TC-AUTH-16`, `TC-AUTH-18`..`TC-AUTH-28`, `TC-AUTH-30`..`TC-AUTH-36`, `TC-AUTH-38`..`TC-AUTH-56`, `TC-AUTH-59`..`TC-AUTH-69`, `TC-AUTH-71`..`TC-AUTH-75`, `TC-AUTH-77`, `TC-AUTH-79`, `TC-AUTH-80`.
   - Generates ephemeral RSA-2048 & ECDSA P-256 keypairs in `beforeAll` rather than relying on mock seed `PUBLIC_KEY` placeholders.

3. **Postman Parity (`postman/wondr-subsync.postman_collection.json` & `postman/wondr-subsync.postman_environment.json`):**
   - Verified by `TC-AUTH-82` immediately after adding the Auth Jest suites, per `CODING_RULES.md` §10.1.
