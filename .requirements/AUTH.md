# FEATURE GUIDE: AUTHENTICATION, SESSION MANAGEMENT & BIOMETRICS (`AUTH`)

> **Module:** `MOD-01: Auth & Session Management`  
> **Feature IDs:** `FT-AUTH-01`, `FT-AUTH-02`, `FT-AUTH-03`  
> **Backlog IDs:** `PB-AUTH-01`, `PB-AUTH-02`, `PB-AUTH-03`, `PB-AUTH-04`  
> **Target Frontends:** `wondr by BNI` Mobile App (React Native) & `wondr SubSync Operations Portal` (React.js Web)

---

## 1. Feature Overview & Linked Requirements

The `auth` module manages two strictly isolated identity domains:
1. **Mobile Bank Customers (`USERS`):** Authenticate via email/password on the `wondr by BNI` mobile app, enroll hardware-backed biometric public keys (`USER_BIOMETRICS`), and perform Challenge-Response cryptographic verification for one-time initial mandate binding (`FT-MND-01`).
2. **Internal BNI Staff (`ADMIN_USERS`):** Authenticate via username/password on the `wondr SubSync Operations Portal` with Role-Based Access Control (`ADMIN_OPS`, `ADMIN_BIZ`, `SUPER_ADMIN`).

Both domains share persistent session management via `REFRESH_TOKENS` using the database **Exclusive Arc** (`chk_rt_owner`), strict refresh token rotation, and immediate logout revocation (`FT-AUTH-03`).

---

## 2. Module File Structure

```text
src/auth/
├── auth.route.ts       # /api/v1/auth routes, authenticate & requireCustomer guards, Zod validation
├── auth.controller.ts  # HTTP request extraction -> AuthService -> sendSuccess()
├── auth.service.ts     # Login, register, JWT/refresh rotation, logout, biometric challenge & RSA/EC verify
└── auth.model.ts       # TypeORM entities (UserEntity, AdminUserEntity, UserBiometricEntity, RefreshTokenEntity) + Zod schemas + DTOs
```

Shared utilities used:
- `lib/jwt.ts` (sign/verify 15m Access JWT & 7d/1d Refresh JWT)
- `lib/crypto.ts` (BCrypt hash/compare, SHA-256 hex digest, RSA-2048/ECDSA-P256 verify, short-lived challenge nonce store)
- `lib/middleware/authenticate.ts` & `lib/middleware/authorize.ts`

---

## 3. Database Entities & Constraints Involved

| Table | Role in `AUTH` | Key Columns & Constraints |
| :--- | :--- | :--- |
| `USERS` | Mobile customer accounts | `USER_ID` (PK), `CIF_NUMBER` (UK), `EMAIL` (UK), `PASSWORD_HASH`, `STATUS` (`ACTIVE` \| `SUSPENDED`) |
| `ADMIN_USERS` | Internal BNI portal staff | `ADMIN_ID` (PK), `USERNAME` (UK), `EMAIL` (UK), `ROLE` (`ADMIN_OPS` \| `ADMIN_BIZ` \| `SUPER_ADMIN`), `STATUS` |
| `USER_BIOMETRICS` | Device public keys | `BIOMETRIC_ID` (PK), `USER_ID` (FK), `DEVICE_ID`, `PUBLIC_KEY`, `IS_ACTIVE` (`'Y'`/`'N'`), `uq_user_device` |
| `REFRESH_TOKENS` | Session persistence & revocation | `TOKEN_ID` (PK), `USER_ID` (FK), `ADMIN_ID` (FK), `TOKEN_HASH` (UK), `EXPIRES_AT`, `IS_REVOKED`, `chk_rt_owner` |

### Critical Exclusive Arc Rule (`chk_rt_owner`)
When inserting into `REFRESH_TOKENS`:
- Customer session: `userId = user.userId`, `adminId = null`.
- Admin session: `userId = null`, `adminId = admin.adminId`.
- Never populate both or leave both null (`ORA-02290`).

---

## 4. API Endpoints Specification

Base Prefix: `/api/v1/auth`

| Method | Path | Auth / Actor | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/customer/register` | Public | Register a mobile customer (dev/sandbox helper; also provisions default `NOTIFICATION_PREFERENCES`) |
| `POST` | `/customer/login` | Public | Mobile customer login (`USERS`) -> returns Access (15m) & Refresh (7d) tokens |
| `POST` | `/admin/login` | Public | Web Admin login (`ADMIN_USERS`) -> returns Access (15m) & Refresh (1d) tokens with `role` |
| `POST` | `/refresh` | Public (Refresh Token) | Rotate refresh token and issue fresh Access + Refresh pair |
| `POST` | `/logout` | Authenticated or Refresh Token | Revoke refresh token (`IS_REVOKED = 'Y'`) |
| `GET` | `/me` | Authenticated (`CUSTOMER` or `ADMIN`) | Return current authenticated profile |
| `POST` | `/biometrics/enroll` | `CUSTOMER` | Register/update device RSA/EC public key in `USER_BIOMETRICS` |
| `POST` | `/biometrics/challenge` | `CUSTOMER` | Issue cryptographic challenge nonce (TTL 120s) for biometric signing |
| `POST` | `/biometrics/verify` | `CUSTOMER` | Verify signed challenge against stored `PUBLIC_KEY` and issue short-lived `biometricAssertionToken` |
| `DELETE` | `/biometrics/:deviceId` | `CUSTOMER` | Revoke device biometric key (`IS_ACTIVE = 'N'`) |

### 4.1 `POST /api/v1/auth/customer/login`
- **Request Body (Zod):**
  ```ts
  z.object({
    email: z.string().email().max(100),
    password: z.string().min(8).max(128),
    deviceInfo: z.string().max(150).optional(),
  })
  ```
- **Success Response (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Customer login successful",
    "data": {
      "accessToken": "eyJhbGciOi...",
      "refreshToken": "eyJhbGciOi...",
      "expiresInSeconds": 900,
      "actorType": "CUSTOMER",
      "user": {
        "userId": 1,
        "cifNumber": "CIF991001",
        "email": "dimas.aditya@gmail.com",
        "fullName": "Dimas Aditya",
        "phoneNumber": "081298765432",
        "status": "ACTIVE"
      }
    }
  }
  ```
- **Errors:**
  - `401 INVALID_CREDENTIALS`: Email not found or BCrypt mismatch.
  - `403 ACCOUNT_SUSPENDED`: `user.status === 'SUSPENDED'`.

### 4.2 `POST /api/v1/auth/admin/login`
- **Request Body (Zod):**
  ```ts
  z.object({
    username: z.string().min(3).max(50),
    password: z.string().min(8).max(128),
    deviceInfo: z.string().max(150).optional(),
  })
  ```
- **Success Response (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Admin login successful",
    "data": {
      "accessToken": "eyJhbGciOi...",
      "refreshToken": "eyJhbGciOi...",
      "expiresInSeconds": 900,
      "actorType": "ADMIN",
      "admin": {
        "adminId": 1,
        "username": "budi.ops",
        "email": "budi.ops@bni.co.id",
        "fullName": "Budi Hartanto",
        "role": "ADMIN_OPS",
        "status": "ACTIVE"
      }
    }
  }
  ```
- **Errors:** `401 INVALID_CREDENTIALS`, `403 ACCOUNT_SUSPENDED`.

### 4.3 `POST /api/v1/auth/refresh`
- **Request Body (Zod):** `{ refreshToken: z.string().min(20) }`
- **Flow:**
  1. Verify JWT signature of `refreshToken` using `JWT_REFRESH_SECRET`.
  2. Compute `tokenHash = sha256(refreshToken)`.
  3. Find record in `REFRESH_TOKENS` by `TOKEN_HASH`.
  4. Reject `401 TOKEN_NOT_FOUND` if missing, `401 TOKEN_REVOKED` if `isRevoked === true`, `401 TOKEN_EXPIRED` if `expiresAt < now`.
  5. Inside a `QueryRunner` transaction: mark old record `isRevoked = true`, verify owner (`USERS` or `ADMIN_USERS`) is still `ACTIVE`, issue new Access + Refresh tokens, and insert new `REFRESH_TOKENS` row respecting `chk_rt_owner`.
- **Success Response (`200 OK`):** Returns `{ accessToken, refreshToken, expiresInSeconds: 900, actorType }`.

### 4.4 `POST /api/v1/auth/logout`
- **Request Body (Zod):** `{ refreshToken: z.string().min(20) }`
- **Flow:** Compute `sha256(refreshToken)`, update `REFRESH_TOKENS SET IS_REVOKED = 'Y' WHERE TOKEN_HASH = :hash`. Always return `200 OK` if token belongs to caller (or valid hash) so client logout succeeds cleanly; if invalid/missing format return `400`.

### 4.5 `POST /api/v1/auth/biometrics/enroll` (`CUSTOMER` only)
- **Request Body (Zod):**
  ```ts
  z.object({
    deviceId: z.string().min(3).max(100),
    publicKey: z.string().min(32).max(1000), // Base64 SPKI RSA-2048 or ECDSA P-256 key
  })
  ```
- **Flow:**
  - Validate that `publicKey` parses as a valid RSA or EC public key via Node `crypto.createPublicKey(...)` (throw `400 INVALID_PUBLIC_KEY` if malformed).
  - Upsert `(user_id, device_id)` in `USER_BIOMETRICS` with `isActive = true`.
- **Success Response (`201 Created` / `200 OK`):** `{ biometricId, deviceId, isActive: true }`.

### 4.6 `POST /api/v1/auth/biometrics/challenge` (`CUSTOMER` only)
- **Request Body (Zod):** `{ deviceId: z.string().min(3).max(100) }`
- **Flow:**
  - Confirm active `USER_BIOMETRICS` record exists for `(req.auth.sub, deviceId)`.
  - Generate random 32-byte hex `challengeNonce` bound to `{ userId, deviceId }`, expires in `120` seconds.
- **Success Response (`200 OK`):** `{ challenge: "...", expiresInSeconds: 120 }`.

### 4.7 `POST /api/v1/auth/biometrics/verify` (`CUSTOMER` only)
- **Request Body (Zod):**
  ```ts
  z.object({
    deviceId: z.string().min(3).max(100),
    challenge: z.string().min(16),
    signature: z.string().min(16), // Base64 signature over challenge
  })
  ```
- **Flow:**
  - Validate and consume single-use `challenge` for `(userId, deviceId)`.
  - Verify `signature` against `USER_BIOMETRICS.publicKey` (`RSA-SHA256` or `ECDSA-SHA256`).
  - Update `USER_BIOMETRICS.lastUsedAt = new Date()`.
  - Return a signed short-lived `biometricAssertionToken` (or verified proof payload) usable by `POST /api/v1/subscriptions` to compute `biometric_token = sha256(...)`.

---

## 5. Business Rules & Security Constraints

1. **JWT Payload Contract:**
   - Customer: `{ sub: userId, actorType: 'CUSTOMER', cif: cifNumber, jti: uuid }`
   - Admin: `{ sub: adminId, actorType: 'ADMIN', role: 'ADMIN_OPS' | 'ADMIN_BIZ' | 'SUPER_ADMIN', jti: uuid }`
2. **Actor Boundary Enforcement:**
   - `requireCustomer` returns `403 FORBIDDEN` if `req.auth.actorType !== 'CUSTOMER'`.
   - `requireAdminRole(...roles)` returns `403 FORBIDDEN` if `req.auth.actorType !== 'ADMIN'` or `!roles.includes(req.auth.role)`.
3. **Default Customer Notification Profile:** When registering a new customer via `/customer/register`, create their default `NOTIFICATION_PREFERENCES` row (`daysBefore = 3`, `isEnabled = true`, `alertOnPriceHike = true`, `alertOnInactivity = true`) inside the same transaction.
4. **No Password Leakage:** All queries returning user/admin DTOs MUST explicitly project safe fields and omit `passwordHash`.

---

## 6. Frontend Connection Guide

### Mobile App (`wondr by BNI` - React Native)
- **Login:** Call `POST /api/v1/auth/customer/login`; store `accessToken` and `refreshToken` in Encrypted/SecureStorage (`react-native-keychain` / `expo-secure-store`).
- **Auto-Refresh Interceptor:** On `401` with `error.code === 'TOKEN_EXPIRED'`, queue concurrent requests, call `POST /api/v1/auth/refresh`, update stored tokens, and retry once. If refresh fails (`401 TOKEN_REVOKED`), clear storage and navigate to Login.
- **Biometric Enrollment:** After login, generate keypair using `react-native-biometrics` (`createKeys()`), send `publicKey` + hardware `deviceId` to `POST /api/v1/auth/biometrics/enroll`.
- **Mandate Consent Signing:** Before `POST /api/v1/subscriptions`, fetch `challenge` from `/biometrics/challenge`, prompt OS Fingerprint/FaceID via `createSignature({ payload: challenge })`, verify at `/biometrics/verify` (or pass assertion directly to `/subscriptions` per flow).

### Web Admin Portal (`wondr SubSync Operations Portal` - React.js)
- **Login:** Call `POST /api/v1/auth/admin/login`; render navigation menus conditionally by `admin.role` (`ADMIN_OPS` sees Batch Monitor, Retry Queue, Biller Status Toggle, Customer Audit; `ADMIN_BIZ` sees Biller CRUD & Executive FBI Analytics; `SUPER_ADMIN` sees all).
- **CORS:** Web portal origin must be listed in `ALLOWED_ORIGINS`.

---

## 7. How to Test (`Jest` + `Supertest`)

### Test Files
- `test/unit/auth.service.test.ts` — Crypto verification, refresh rotation, exclusive arc validation, suspended user rejection.
- `test/integration/auth.integration.test.ts` — Full HTTP route tests against Express `app`.

### Required Test Case Matrix

| Test ID | Traces To | Scenario | Expected Outcome |
| :--- | :--- | :--- | :--- |
| `TC-AUTH-01` | `FT-AUTH-01` | Customer login with valid email & password (`dimas.aditya@gmail.com`) | `200 OK`, returns 15m `accessToken`, 7d `refreshToken`, `actorType: 'CUSTOMER'`; `REFRESH_TOKENS` row has `USER_ID` set & `ADMIN_ID = NULL` |
| `TC-AUTH-02` | `FT-AUTH-01` | Customer login with wrong password or unknown email | `401 UNAUTHORIZED`, `code: 'INVALID_CREDENTIALS'` |
| `TC-AUTH-03` | `FT-AUTH-01` | Suspended customer attempts login | `403 FORBIDDEN`, `code: 'ACCOUNT_SUSPENDED'` |
| `TC-AUTH-04` | `FT-AUTH-02` | Admin login (`budi.ops` / `sari.biz`) | `200 OK`, JWT carries `actorType: 'ADMIN'` and exact `role`; `REFRESH_TOKENS` row has `ADMIN_ID` set & `USER_ID = NULL` |
| `TC-AUTH-05` | `FT-AUTH-01/02` | Customer token calls `/api/v1/admin/*`; Admin token calls `/api/v1/accounts/me` | `403 FORBIDDEN` on both cross-domain calls |
| `TC-AUTH-06` | `FT-AUTH-01` | Refresh token rotation (`POST /auth/refresh`) | `200 OK`, old token marked `IS_REVOKED = 'Y'`, new token pair works |
| `TC-AUTH-07` | `FT-AUTH-03` | Logout revokes refresh token; subsequent `/auth/refresh` with revoked token | Logout returns `200 OK`; subsequent refresh returns `401 TOKEN_REVOKED` |
| `TC-AUTH-08` | `FT-MND-01` | Biometric enroll -> challenge -> RSA/ECDSA signature verify (valid & tampered signature) | Valid signature returns `200 OK` & updates `LAST_USED_AT`; tampered signature returns `401 INVALID_BIOMETRIC_SIGNATURE` |
| `TC-AUTH-09` | `FT-MND-01` | Biometric device revocation (`DELETE /auth/biometrics/:deviceId`) | `200 OK`, `IS_ACTIVE = 'N'`, subsequent `/challenge` returns `404` / `403` |
