# wondr SubSync — Biometric Verification Flow (Tokens, Keys & Asymmetric Challenge-Response)

![wondr SubSync Biometric Verification Flow](./BIOMETRIC_VERIFICATION_FLOW.png)

> **Backend implementation:** `src/auth/` (`/api/v1/auth/biometrics/*`), `lib/crypto.ts`, `src/subscriptions/subscriptions.service.ts`  
> **Mobile implementation:** `mobile-mvp/src/services/biometric.service.ts`, `mobile-mvp/src/services/token-storage.ts`

---

## 1. Tokens, Keys & Artifacts Reference

| Artifact | Format | Created By | Stored Where | TTL / Lifetime | Crosses Network? |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`deviceId`** | String `3..100` chars (e.g., `wondr-android-<uuid>`) | Mobile App (`expo-crypto`) once per install | Device `SecureStore` & Oracle `USER_BIOMETRICS.DEVICE_ID` | Persistent across logins | **Yes** (enroll, challenge, verify, revoke, subscriptions) |
| **`accessToken`** | HS256 JWT (`actorType: "CUSTOMER"`) | `core-be` (`POST /auth/customer/login` or `/refresh`) | Device `SecureStore` | **15 minutes** | **Yes** (`Authorization: Bearer <token>`) |
| **`refreshToken`** | JWT (hashed with SHA-256 in DB) | `core-be` (`POST /auth/customer/login` or `/refresh`) | Device `SecureStore` & Oracle `REFRESH_TOKENS` | **7 days** (single-use rotation) | **Yes** (only on `/auth/refresh` & `/auth/logout`) |
| **Hardware Private Key** | RSA-2048 (or ECDSA P-256) | Device Secure Hardware (`createKeys()`) | **Android Keystore / iOS Secure Enclave only** | Until revoked (`deleteKeys()`) or key invalidated | **NEVER** |
| **SPKI Public Key** | Normalized Base64 SPKI DER (`32..1000` chars) | Device Secure Hardware → normalized by client & `lib/crypto.ts` | Oracle `USER_BIOMETRICS.PUBLIC_KEY` | Until revoked (`IS_ACTIVE = 'N'`) | **Yes** (once during `POST /auth/biometrics/enroll`) |
| **Challenge** | 32-byte CSPRNG hex (`64` hex chars) | `core-be` (`issueBiometricChallenge`) | Backend **in-memory `Map`** bound to `(userId, deviceId)` | **120 seconds**, **single-use** | **Yes** (returned by `/challenge`, echoed in `/verify` or `/subscriptions`) |
| **Signature** | Base64 SHA-256 RSA (PKCS#1 v1.5) / ECDSA | Device Secure Hardware (`createSignature`) | Ephemeral (in-memory during request) | Single-use | **Yes** (sent to `/subscriptions` or `/auth/biometrics/verify`) |
| **`biometricAssertionToken`** | HS256 JWT (`purpose: "BIOMETRIC_ASSERTION"`) | `core-be` (`POST /auth/biometrics/verify`) | Returned to client (not persisted in DB) | **5 minutes** | **Yes** (response of `/verify` only; **not** accepted by `/subscriptions`) |

---

## 2. Step-by-Step Lifecycle

### Phase 1 — Enrollment (Explicit One-Time Device Setup)
1. **Generate Hardware Keypair:** Mobile App calls `react-native-biometrics` `createKeys()`. Android Keystore / iOS Secure Enclave creates an RSA-2048 keypair, locks the **Private Key** inside secure hardware, and returns the **Public Key**.
2. **Send Public Key + Auth:** Client strips Base64 whitespace / ensures X.509 SPKI header (`normalizePublicKeyToSpkiBase64`), then calls `POST /api/v1/auth/biometrics/enroll` with `Authorization: Bearer <accessToken>` and `{ deviceId, publicKey }`.
3. **Persist in Oracle:** `core-be` validates and canonicalizes the key (`lib/crypto.ts`) and upserts `(USER_ID, DEVICE_ID, PUBLIC_KEY, IS_ACTIVE='Y')` in `USER_BIOMETRICS`.

### Phase 2A — Mandate Registration (`POST /api/v1/subscriptions`)
4. **Request Challenge:** App calls `POST /api/v1/auth/biometrics/challenge` with `{ deviceId }` and Bearer `accessToken`. `core-be` verifies `(userId, deviceId)` has `IS_ACTIVE='Y'` and issues a 64-hex nonce valid for **120 seconds**.
5. **Receive Nonce:** Backend returns `{ challenge, expiresInSeconds: 120 }`.
6. **OS Biometric Sign:** App invokes `createSignature({ payload: challenge })`. The OS prompts Fingerprint / Face ID; only on biometric match does the Secure Hardware sign the UTF-8 `challenge` string using the **Private Key** (`SHA256withRSA`).
7. **Submit Mandate with Signature:** App sends `{ accountId, billerId, customerRefNumber, billingCycleDay, biometricAuth: { deviceId, challenge, signature } }` directly to `POST /api/v1/subscriptions`.
8. **Server Verification & Mandate Creation:** After account, biller, and duplicate-mandate prechecks pass, `core-be` atomically consumes `challenge` from the in-memory store, loads `PUBLIC_KEY` from `USER_BIOMETRICS`, runs `crypto.verify('sha256', Buffer.from(challenge, 'utf8'), keyObj, sigBuffer)`, and creates the `ACTIVE` mandate (`IS_BIOMETRIC_VERIFIED = 'Y'`). Future monthly auto-debits run automatically with zero biometric prompts.

> [!IMPORTANT]
> **Never call `POST /api/v1/auth/biometrics/verify` before `POST /api/v1/subscriptions` with the same challenge.** Challenges are single-use: `/verify` consumes the challenge immediately, causing `/subscriptions` to fail with `401 INVALID_BIOMETRIC_CHALLENGE`.

### Phase 2B — Standalone Verification Test (`POST /api/v1/auth/biometrics/verify`)
- Used only for testing biometrics in Settings (`Biometrics` tab).
- Follows steps 4–6, then sends `{ deviceId, challenge, signature }` to `POST /api/v1/auth/biometrics/verify`.
- `core-be` consumes the challenge, verifies the signature against `USER_BIOMETRICS.PUBLIC_KEY`, and returns `{ verified: true, biometricAssertionToken }`.

### Phase 3 — Revocation (`DELETE /api/v1/auth/biometrics/:deviceId`)
9. **Server & Hardware Wipe:**
   - App calls `DELETE /api/v1/auth/biometrics/:deviceId`. `core-be` sets `IS_ACTIVE = 'N'` in `USER_BIOMETRICS` and deletes all pending challenges for `(userId, deviceId)`.
   - App calls `deleteKeys()` to wipe the Private Key from Android Keystore / iOS Secure Enclave.
   - Any subsequent `/challenge`, `/verify`, or `/subscriptions` attempt fails locally (no enrolled key) or with `404 BIOMETRIC_DEVICE_NOT_FOUND` until the user explicitly re-enrolls.

---

## 3. Why Biometrics ≠ Passwordless Login (Flow A vs. Flow B)

| Flow | Mechanism | Requires `accessToken`? | Talks to `core-be`? |
| :--- | :--- | :---: | :---: |
| **Flow A — Cryptographic Mandate Consent** (`react-native-biometrics`) | Hardware Private Key signs server-issued 120s challenge; server verifies via stored Public Key | **Yes** | **Yes** (`/auth/biometrics/*`, `/subscriptions`) |
| **Flow B — Local App Unlock** (`expo-local-authentication`) | OS Face ID / Fingerprint gates access to the stored 7-day `refreshToken` in `SecureStore` | No (runs before `GET /auth/me`) | **No** (local device UX only) |

Because `core-be` requires an authenticated customer JWT for `/auth/biometrics/challenge`, Flow A proves **device-bound cryptographic consent for an already-logged-in customer**, while Flow B provides convenient **app-reopen unlock** without storing the user's password.
