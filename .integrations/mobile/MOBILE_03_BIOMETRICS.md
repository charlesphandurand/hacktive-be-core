# 03 — Biometric Integration Guide (React Native Expo ↔ Backend)

> **Backend modules:** `src/auth/` (`/api/v1/auth/biometrics/*`), `lib/crypto.ts`, `src/subscriptions/subscriptions.service.ts`  
> **Requirements:** `.requirements/AUTH.md` (`FT-MND-01`), `.requirements/SUBSCRIPTIONS.md`  
> **Integration tests:** `test/integration/auth.integration.test.ts` (`TC-AUTH-08`, `TC-AUTH-09`, `TC-AUTH-59`..`73`), `test/integration/subscriptions.integration.test.ts` (`TC-MND-01`, `TC-MND-02`, `TC-MND-13`, `TC-MND-14`)

---

## 1. Two Biometric Flows — Don't Mix Them Up

| Flow | Purpose | Library | Expo Go? | Calls Backend? |
| :--- | :--- | :--- | :---: | :---: |
| **A. Cryptographic Biometric Mandate Consent** | Hardware-backed RSA-2048 / ECDSA P-256 keypair in Android Keystore / iOS Secure Enclave signs a server challenge to authorize auto-debit mandates (`FT-MND-01`). | `react-native-biometrics` | **No** (requires Expo Dev Build / Prebuild) | **Yes** (`/auth/biometrics/*` & `POST /subscriptions`) |
| **B. Local Biometric App Unlock** *(optional UX)* | Prompts Face ID / Fingerprint on app reopen before releasing the stored `refreshToken` from SecureStore. | `expo-local-authentication` | Yes | **No** (backend has no biometric login endpoint) |

This guide covers **Flow A** in full detail (§2–§8) and **Flow B** in §9.

---

## 2. How Backend Biometric Verification Works (`lib/crypto.ts`)

Understanding the exact server-side crypto rules prevents 99% of mobile integration bugs:

1. **Public Key Format (`parsePublicKey` & `normalizePublicKeyToSpkiBase64`):**
   - Accepts **RSA-2048** or **ECDSA P-256** public keys in **SPKI** or **PKCS#1** format:
     - Raw **Base64 DER** (SPKI or PKCS#1 RSA; Base64 whitespace/newlines are stripped server-side), **or**
     - Standard **PEM** (`-----BEGIN PUBLIC KEY-----` SPKI or `-----BEGIN RSA PUBLIC KEY-----` PKCS#1).
   - Server normalizes accepted keys to canonical whitespace-free Base64 SPKI DER before storing in `USER_BIOMETRICS`.
   - Zod length limit: `32..1000` chars (RSA-2048 SPKI Base64 is `392` chars; PEM is `~451` chars; ECDSA P-256 SPKI Base64 is `~124` chars).
   - Anything containing `PRIVATE KEY` or malformed Base64/ASN.1 is rejected with `400 INVALID_PUBLIC_KEY`.
2. **Challenge (`issueBiometricChallenge`):**
   - 32-byte CSPRNG hex string (`64` hex chars), valid for **120 seconds**, **single-use**, bound to `(userId, deviceId)`.
   - Stored **in-memory** on the backend process (restarting the server clears pending challenges).
3. **Signature Verification (`verifyBiometricSignature`):**
   - Expects **Base64** (whitespace/newlines are stripped server-side) with decoded length `> 0` and valid Base64 padding (`length % 4 === 0`).
   - Verifies `crypto.verify('sha256', Buffer.from(challenge, 'utf8'), keyObj, sigBuffer)` — i.e., **SHA256withRSA** (PKCS#1 v1.5) or **SHA256withECDSA** (ASN.1 DER) over the raw UTF-8 challenge string.
   - This matches `react-native-biometrics`'s `createSignature({ payload: challenge })` on both Android and iOS.
4. **Device Isolation:**
   - Uniqueness in Oracle is `(USER_ID, DEVICE_ID)` (`uq_user_device`).
   - Re-enrolling the same `(userId, deviceId)` **upserts** the `publicKey` and sets `isActive = true` (even if previously revoked) (`TC-AUTH-61`).
   - Two different customers can use the same `deviceId` (e.g., shared physical phone) without colliding (`TC-AUTH-62`).

---

## 3. Backend Biometric Endpoints

All 4 endpoints require `Authorization: Bearer <customer accessToken>`. Admin tokens receive `403 FORBIDDEN`.

### 3.1 `POST /api/v1/auth/biometrics/enroll`
- **Body:** `{ "deviceId": "wondr-ios-...", "publicKey": "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A..." }`
- **Success:** `201 Created` (first time) or `200 OK` (re-enrollment / key rotation)
  ```json
  {
    "success": true,
    "message": "Biometric device enrolled",
    "data": {
      "biometricId": 1,
      "deviceId": "wondr-ios-...",
      "isActive": true
    }
  }
  ```
- **Errors:** `400 VALIDATION_ERROR`, `400 INVALID_PUBLIC_KEY`.

### 3.2 `POST /api/v1/auth/biometrics/challenge`
- **Body:** `{ "deviceId": "wondr-ios-..." }`
- **Success (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Biometric challenge issued",
    "data": {
      "challenge": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
      "expiresInSeconds": 120
    }
  }
  ```
- **Errors:** `400 VALIDATION_ERROR`, `404 BIOMETRIC_DEVICE_NOT_FOUND` (device not enrolled or revoked).

### 3.3 `POST /api/v1/auth/biometrics/verify`
- **Body:** `{ "deviceId": "...", "challenge": "...", "signature": "..." }`
- **Success (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Biometric signature verified",
    "data": {
      "verified": true,
      "biometricAssertionToken": "eyJhbGciOi..."
    }
  }
  ```
- **Errors:** `404 BIOMETRIC_DEVICE_NOT_FOUND`, `401 INVALID_BIOMETRIC_CHALLENGE` (expired / wrong device / already consumed), `401 INVALID_BIOMETRIC_SIGNATURE`.

> [!WARNING]
> **CRITICAL — Do NOT call `/biometrics/verify` before `POST /api/v1/subscriptions`!**
> `POST /api/v1/subscriptions` takes `{ deviceId, challenge, signature }` inside `biometricAuth` and verifies + consumes the challenge itself. If you call `/biometrics/verify` first with the same challenge, `/subscriptions` will fail with `401 INVALID_BIOMETRIC_CHALLENGE` (`TC-MND-13`). Use `/biometrics/verify` **only** for standalone verification (e.g., a "Test Biometrics" button in Settings).

### 3.4 `DELETE /api/v1/auth/biometrics/:deviceId`
- **Success (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Biometric device revoked",
    "data": { "deviceId": "wondr-ios-...", "isActive": false }
  }
  ```
- **Side effects:** Sets `IS_ACTIVE = 'N'` and immediately invalidates all pending challenges for `(userId, deviceId)` (`TC-AUTH-09`).
- **Errors:** `404 BIOMETRIC_DEVICE_NOT_FOUND`.

---

## 4. End-to-End Sequence Diagrams

### 4.1 Enrollment (One-Time Setup per Device)

```mermaid
sequenceDiagram
  autonumber
  participant U as User
  participant App as Expo App
  participant HW as Keystore / Secure Enclave
  participant BE as core-be

  U->>App: Enable Biometric Authorization
  App->>HW: isSensorAvailable()
  HW-->>App: FaceID / TouchID / Biometrics
  App->>HW: createKeys()
  HW-->>App: publicKey (Base64)
  App->>App: normalizePublicKeyToSpkiBase64(publicKey)
  App->>BE: POST /auth/biometrics/enroll { deviceId, publicKey }
  BE-->>App: 201 { biometricId, deviceId, isActive: true }
```

### 4.2 Mandate Registration Signing (`FT-MND-01`)

```mermaid
sequenceDiagram
  autonumber
  participant U as User
  participant App as Expo App
  participant HW as Keystore / Secure Enclave
  participant BE as core-be

  U->>App: Tap "Confirm with Biometrics"
  App->>BE: POST /auth/biometrics/challenge { deviceId }
  BE-->>App: 200 { challenge (64-hex), expiresInSeconds: 120 }
  App->>HW: createSignature({ promptMessage, payload: challenge })
  U->>HW: Scan Fingerprint / Face ID
  HW-->>App: { success: true, signature (Base64) }
  App->>App: stripWhitespace(signature)
  App->>BE: POST /subscriptions { accountId, billerId, customerRefNumber, billingCycleDay, biometricAuth: { deviceId, challenge, signature } }
  BE-->>App: 201 { mandateId, isBiometricVerified: true, status: "ACTIVE", ... }
```

---

## 5. Handling Android & iOS Public Key / Signature Quirks

`react-native-biometrics` has two well-known platform quirks. The backend (`lib/crypto.ts`) now strips Base64 whitespace and accepts PKCS#1 RSA keys directly, while keeping this client-side normalizer remains good defensive practice:

1. **Line breaks in Base64:** Android's `Base64.DEFAULT` and some iOS bridges insert `\n` every 64 or 76 chars. Stripping `\s+` on the client keeps payloads compact before hitting Zod's `max(1000)` limit.
2. **iOS PKCS#1 vs. SPKI header:** Some versions of `react-native-biometrics` on iOS return raw **PKCS#1** RSA-2048 Base64 (`MIIBCgKCAQEA...`) instead of X.509 **SPKI** (`MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA...`). The backend now accepts both and normalizes to SPKI; normalizing on mobile as well guarantees clean payloads across older environments.

Use this battle-tested normalizer (verified directly against `lib/crypto.ts`):

```ts
// Exact 24-byte ASN.1 SPKI header for RSA-2048 (32 Base64 chars, exact multiple of 3 bytes)
const RSA_2048_SPKI_PREFIX_B64 = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A';

export function normalizePublicKeyToSpkiBase64(rawPublicKey: string): string {
  const trimmed = rawPublicKey.trim();

  // If the native module already returned PEM SPKI, pass it cleanly
  if (trimmed.includes('-----BEGIN PUBLIC KEY-----')) {
    return trimmed;
  }

  // Strip any line breaks / whitespace injected by Android/iOS Base64 encoders
  const cleanB64 = trimmed.replace(/\s+/g, '');

  // Already SPKI (RSA-2048 starts with MIIBIjAN...; ECDSA P-256 starts with MFkwEwYH...)
  if (cleanB64.startsWith(RSA_2048_SPKI_PREFIX_B64) || cleanB64.startsWith('MFkwEwYH')) {
    return cleanB64;
  }

  // Raw PKCS#1 RSA-2048 from iOS Keychain -> prepend SPKI ASN.1 header
  if (cleanB64.startsWith('MIIBCgKCAQEA')) {
    return `${RSA_2048_SPKI_PREFIX_B64}${cleanB64}`;
  }

  return cleanB64;
}

export function normalizeSignatureBase64(rawSignature: string): string {
  return rawSignature.replace(/\s+/g, '');
}
```

---

## 6. Typed Biometrics API (`src/api/biometrics.api.ts`)

```ts
import { apiClient } from './client';
import { ApiSuccessResponse } from './errors';

export interface BiometricAuthPayload {
  deviceId: string;
  challenge: string;
  signature: string;
}

export const biometricsApi = {
  async enroll(deviceId: string, publicKey: string) {
    const res = await apiClient.post<
      ApiSuccessResponse<{ biometricId: number; deviceId: string; isActive: boolean }>
    >('/auth/biometrics/enroll', { deviceId, publicKey });
    return res.data.data;
  },

  async requestChallenge(deviceId: string) {
    const res = await apiClient.post<
      ApiSuccessResponse<{ challenge: string; expiresInSeconds: number }>
    >('/auth/biometrics/challenge', { deviceId });
    return res.data.data;
  },

  /** Standalone verification only — DO NOT call before POST /subscriptions! */
  async verify(payload: BiometricAuthPayload) {
    const res = await apiClient.post<
      ApiSuccessResponse<{ verified: boolean; biometricAssertionToken: string }>
    >('/auth/biometrics/verify', payload);
    return res.data.data;
  },

  async revoke(deviceId: string) {
    const res = await apiClient.delete<
      ApiSuccessResponse<{ deviceId: string; isActive: boolean }>
    >(`/auth/biometrics/${encodeURIComponent(deviceId)}`);
    return res.data.data;
  },
};
```

---

## 7. Complete Biometric Service (`src/services/biometric.service.ts`)

```ts
import ReactNativeBiometrics, { BiometryType } from 'react-native-biometrics';
import { biometricsApi, BiometricAuthPayload } from '../api/biometrics.api';
import { ApiError } from '../api/errors';
import { tokenStorage } from './token-storage';

const rnBiometrics = new ReactNativeBiometrics({ allowDeviceCredentials: false });

const RSA_2048_SPKI_PREFIX_B64 = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A';

function normalizePublicKeyToSpkiBase64(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (trimmed.includes('-----BEGIN PUBLIC KEY-----')) return trimmed;
  const clean = trimmed.replace(/\s+/g, '');
  if (clean.startsWith(RSA_2048_SPKI_PREFIX_B64) || clean.startsWith('MFkwEwYH')) {
    return clean;
  }
  if (clean.startsWith('MIIBCgKCAQEA')) {
    return `${RSA_2048_SPKI_PREFIX_B64}${clean}`;
  }
  return clean;
}

export interface BiometricCapability {
  available: boolean;
  biometryType?: BiometryType;
  error?: string;
}

export const biometricService = {
  async checkHardware(): Promise<BiometricCapability> {
    const res = await rnBiometrics.isSensorAvailable();
    return {
      available: res.available,
      biometryType: res.biometryType,
      error: res.error,
    };
  },

  /**
   * Generates a hardware-backed RSA-2048 keypair and enrolls the public key with core-be.
   * Safe to re-run (backend upserts on (userId, deviceId)).
   */
  async enrollDevice(): Promise<{ biometricId: number; deviceId: string }> {
    const hw = await this.checkHardware();
    if (!hw.available) {
      throw new Error(hw.error ?? 'Biometric sensor is not available on this device');
    }

    const deviceId = await tokenStorage.getOrCreateDeviceId();

    // Always generate a fresh keypair so the private key is guaranteed to exist in hardware
    const { publicKey } = await rnBiometrics.createKeys();
    const spkiPublicKey = normalizePublicKeyToSpkiBase64(publicKey);

    const enrolled = await biometricsApi.enroll(deviceId, spkiPublicKey);
    return { biometricId: enrolled.biometricId, deviceId: enrolled.deviceId };
  },

  /**
   * Requests a single-use challenge and prompts OS Face ID / Fingerprint to sign it.
   * Returns the exact `biometricAuth` object required by `POST /api/v1/subscriptions`.
   *
   * Self-heals if hardware keys exist or were wiped, or if server says BIOMETRIC_DEVICE_NOT_FOUND.
   */
  async signChallengeForMandate(promptMessage: string): Promise<BiometricAuthPayload> {
    const deviceId = await tokenStorage.getOrCreateDeviceId();

    // Ensure local private key exists; if missing, re-enroll first
    const { keysExist } = await rnBiometrics.biometricKeysExist();
    if (!keysExist) {
      await this.enrollDevice();
    }

    let challenge: string;
    try {
      const res = await biometricsApi.requestChallenge(deviceId);
      challenge = res.challenge;
    } catch (err) {
      // Backend has no active key for this (userId, deviceId) -> re-enroll once and retry
      if (err instanceof ApiError && err.code === 'BIOMETRIC_DEVICE_NOT_FOUND') {
        await this.enrollDevice();
        const res = await biometricsApi.requestChallenge(deviceId);
        challenge = res.challenge;
      } else {
        throw err;
      }
    }

    const signResult = await rnBiometrics.createSignature({
      promptMessage,
      cancelButtonText: 'Cancel',
      payload: challenge,
    });

    if (!signResult.success || !signResult.signature) {
      throw new Error(signResult.error ?? 'Biometric authentication was cancelled');
    }

    return {
      deviceId,
      challenge,
      signature: signResult.signature.replace(/\s+/g, ''),
    };
  },

  /**
   * Revokes the device key on the backend AND deletes the private key from hardware.
   */
  async disableBiometrics(): Promise<void> {
    const deviceId = await tokenStorage.getOrCreateDeviceId();
    try {
      await biometricsApi.revoke(deviceId);
    } catch (err) {
      // Ignore 404 if already revoked on server
      if (!(err instanceof ApiError && err.code === 'BIOMETRIC_DEVICE_NOT_FOUND')) {
        throw err;
      }
    }
    await rnBiometrics.deleteKeys();
  },
};
```

---

## 8. Error Handling & Edge Cases Matrix

| Scenario | Backend Error | Recommended Mobile UX |
| :--- | :--- | :--- |
| User cancels OS Face ID / Fingerprint sheet | *(client-side: `signResult.success === false`)* | Keep user on confirmation screen; allow tapping "Confirm" again (next attempt requests a fresh challenge). |
| User waited > 120 seconds on prompt, or backend restarted | `401 INVALID_BIOMETRIC_CHALLENGE` | Automatically re-request a new challenge and re-prompt once, or show "Session timed out, please verify again". |
| Device key revoked on server or new user on same phone | `404 BIOMETRIC_DEVICE_NOT_FOUND` | Handled automatically by `signChallengeForMandate()` re-enrollment (or prompt user to re-enable biometrics in Settings). |
| OS biometric enrollment changed (new fingerprint added on Android/iOS) | Hardware throws key invalidated error or `401 INVALID_BIOMETRIC_SIGNATURE` | Call `biometricService.enrollDevice()` after asking for account password, then retry. |
| Malformed key (e.g. missing SPKI header or newlines) | `400 INVALID_PUBLIC_KEY` | Verify `normalizePublicKeyToSpkiBase64()` is applied. |
| Running in Expo Go | Native module `ReactNativeBiometrics` is `null` | Build an Expo Dev Client (`npx expo run:android` / `npx expo run:ios` / `eas build --profile development`). |

---

## 9. Optional: Local Biometric App Unlock (`expo-local-authentication`)

Because the backend does **not** have a passwordless biometric login endpoint, "Sign in with Face ID / Fingerprint" is implemented **client-side** by guarding the stored `refreshToken`:

```ts
import * as LocalAuthentication from 'expo-local-authentication';
import { authApi } from '../api/auth.api';
import { tokenStorage } from './token-storage';

export async function unlockSessionWithBiometrics(): Promise<boolean> {
  const refreshToken = await tokenStorage.getRefreshToken();
  if (!refreshToken) return false;

  const hasHardware = await LocalAuthentication.hasHardwareAsync();
  const isEnrolled = await LocalAuthentication.isEnrolledAsync();
  if (!hasHardware || !isEnrolled) return false;

  const result = await LocalAuthentication.authenticateAsync({
    promptMessage: 'Unlock wondr SubSync',
    cancelLabel: 'Use Password',
    disableDeviceFallback: false,
  });

  if (!result.success) return false;

  // Validate (and auto-refresh if needed) the stored session
  await authApi.getMe();
  return true;
}
```

> **Note:** Local unlock works for up to **7 days** (the customer `refreshToken` TTL). Once the refresh token expires or is revoked, fall back to email + password login.

---

**Next:** [`MOBILE_04_ACCOUNTS_AND_BILLERS.md`](./MOBILE_04_ACCOUNTS_AND_BILLERS.md)
