# 02 — Authentication & Session Lifecycle

> **Backend module:** `src/auth/` (`/api/v1/auth`)  
> **Requirements:** `.requirements/AUTH.md` (`FT-AUTH-01`, `FT-AUTH-03`)  
> **Integration tests:** `test/integration/auth.integration.test.ts` (`TC-AUTH-01` .. `TC-AUTH-80`)

---

## 1. Identity & Token Rules

| Property | Customer Mobile Value |
| :--- | :--- |
| Domain table | `USERS` (`actorType: "CUSTOMER"`) |
| Access Token TTL | **15 minutes** (`expiresInSeconds: 900`, HS256 JWT) |
| Refresh Token TTL | **7 days** (configurable via `JWT_CUSTOMER_REFRESH_DAYS`), stored as SHA-256 hash in `REFRESH_TOKENS` |
| Refresh rotation | **Single-use.** Calling `/auth/refresh` revokes the old refresh token and returns a new pair. Reusing the old token returns `401 TOKEN_REVOKED`. |
| Multi-device sessions | Supported. Logging out on Device 1 revokes only Device 1's refresh token; Device 2 stays logged in (`TC-AUTH-43`). |
| Email normalization | Trimmed & lowercased automatically on both `/customer/register` and `/customer/login` (`TC-AUTH-16`). |

---

## 2. Endpoints

### 2.1 `POST /api/v1/auth/customer/register` (Sandbox / Dev Helper)

Creates a new `ACTIVE` customer and automatically provisions default `NOTIFICATION_PREFERENCES` (`daysBefore: 3`, `isEnabled: true`, `alertOnPriceHike: true`) in the same DB transaction.

- **Auth:** Public
- **Request Body:**
  ```json
  {
    "cifNumber": "CIF991099",
    "email": "budi.santoso@gmail.com",
    "password": "Password123!",
    "fullName": "Budi Santoso",
    "phoneNumber": "081234567890"
  }
  ```
- **Validation rules (`src/auth/auth.model.ts`):**
  - `cifNumber`: trimmed string, `1..15` chars
  - `email`: valid email, max `100` chars
  - `password`: `8..128` chars
  - `fullName`: trimmed string, `1..100` chars
  - `phoneNumber`: `7..20` chars, must match `/^(\+62|08)[0-9]{5,18}$/`
- **Success (`201 Created`):**
  ```json
  {
    "success": true,
    "message": "Customer registered successfully",
    "data": {
      "user": {
        "userId": 10,
        "cifNumber": "CIF991099",
        "email": "budi.santoso@gmail.com",
        "fullName": "Budi Santoso",
        "phoneNumber": "081234567890",
        "status": "ACTIVE"
      }
    }
  }
  ```
- **Errors:** `400 VALIDATION_ERROR`, `409 EMAIL_ALREADY_EXISTS`, `409 CIF_ALREADY_EXISTS`.

> **Note:** Registration does **not** return tokens; follow it with `POST /auth/customer/login`. Also note that newly self-registered users have **0 BNI accounts** in `ACCOUNTS` until provisioned in DB (for testing mandates, use the seeded accounts `dimas.aditya@gmail.com` or `ratna.sari@gmail.com`).

---

### 2.2 `POST /api/v1/auth/customer/login`

- **Auth:** Public
- **Request Body:**
  ```json
  {
    "email": "dimas.aditya@gmail.com",
    "password": "Password123!",
    "deviceInfo": "iPhone 15 (iOS 18.1)"
  }
  ```
  - `deviceInfo` is optional (max `150` chars) and persisted on `REFRESH_TOKENS` for session auditing.
- **Success (`200 OK`):**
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
  - `400 VALIDATION_ERROR` — malformed email or password `< 8` chars
  - `401 INVALID_CREDENTIALS` — unknown email or wrong password (intentionally identical message)
  - `403 ACCOUNT_SUSPENDED` — customer account is suspended

---

### 2.3 `GET /api/v1/auth/me`

Used on app launch to validate the stored session and hydrate the user profile.

- **Auth:** `Authorization: Bearer <accessToken>`
- **Success (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Authenticated profile retrieved",
    "data": {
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
- **Errors:** `401 UNAUTHORIZED`, `401 TOKEN_EXPIRED` (auto-refreshed by interceptor), `401 INVALID_TOKEN`, `403 ACCOUNT_SUSPENDED`.

---

### 2.4 `POST /api/v1/auth/refresh`

Handled automatically by `src/api/client.ts` (Guide 01 §7).

- **Auth:** Public (pass refresh token in body)
- **Request Body:** `{ "refreshToken": "eyJhbGciOi..." }` (min `20` chars)
- **Success (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Token refreshed successfully",
    "data": {
      "accessToken": "eyJhbGciOi...",
      "refreshToken": "eyJhbGciOi...",
      "expiresInSeconds": 900,
      "actorType": "CUSTOMER"
    }
  }
  ```
- **Errors:** `401 TOKEN_NOT_FOUND`, `401 TOKEN_REVOKED`, `401 TOKEN_EXPIRED`, `401 INVALID_TOKEN`, `403 ACCOUNT_SUSPENDED`.

---

### 2.5 `POST /api/v1/auth/logout`

Revokes the refresh token in Oracle (`IS_REVOKED = 'Y'`). Idempotent — calling it twice with the same token still returns `200 OK` (`TC-AUTH-39`).

- **Auth:** Optional (`Bearer` header if available; if sent, the server verifies the caller owns that refresh token or returns `403 FORBIDDEN`)
- **Request Body:** `{ "refreshToken": "eyJhbGciOi..." }`
- **Success (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Logout successful",
    "data": { "revoked": true }
  }
  ```

---

## 3. Typed Auth API Module (`src/api/auth.api.ts`)

```ts
import { apiClient } from './client';
import { ApiSuccessResponse } from './errors';

export type UserStatus = 'ACTIVE' | 'SUSPENDED';

export interface CustomerProfile {
  userId: number;
  cifNumber: string;
  email: string;
  fullName: string;
  phoneNumber: string;
  status: UserStatus;
}

export interface LoginRequest {
  email: string;
  password: string;
  deviceInfo?: string;
}

export interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
  actorType: 'CUSTOMER';
  user: CustomerProfile;
}

export interface RegisterRequest {
  cifNumber: string;
  email: string;
  password: string;
  fullName: string;
  phoneNumber: string;
}

export const authApi = {
  async register(body: RegisterRequest): Promise<{ user: CustomerProfile }> {
    const res = await apiClient.post<ApiSuccessResponse<{ user: CustomerProfile }>>(
      '/auth/customer/register',
      body
    );
    return res.data.data;
  },

  async login(body: LoginRequest): Promise<LoginResponse> {
    const res = await apiClient.post<ApiSuccessResponse<LoginResponse>>(
      '/auth/customer/login',
      body
    );
    return res.data.data;
  },

  async getMe(): Promise<{ actorType: 'CUSTOMER'; user: CustomerProfile }> {
    const res = await apiClient.get<
      ApiSuccessResponse<{ actorType: 'CUSTOMER'; user: CustomerProfile }>
    >('/auth/me');
    return res.data.data;
  },

  async logout(refreshToken: string): Promise<{ revoked: boolean }> {
    const res = await apiClient.post<ApiSuccessResponse<{ revoked: boolean }>>(
      '/auth/logout',
      { refreshToken }
    );
    return res.data.data;
  },
};
```

---

## 4. Session Bootstrap, Login & Logout Flow (`AuthContext.tsx`)

```mermaid
flowchart TD
  Start["App Launch"] --> HasToken{"Refresh token in SecureStore?"}
  HasToken -- No --> Login["Show Login Screen"]
  HasToken -- Yes --> Me["GET /auth/me (interceptor auto-refreshes if 401 TOKEN_EXPIRED)"]
  Me -- 200 OK --> Ready["Authenticated -> Home + Sync Push Token"]
  Me -- 401 / 403 --> Clear["Clear SecureStore"] --> Login
```

```tsx
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { authApi, CustomerProfile } from '../api/auth.api';
import { setOnSessionExpiredHandler } from '../api/client';
import { notificationsApi } from '../api/notifications.api';
import { tokenStorage } from '../services/token-storage';
import { syncExpoPushToken } from '../services/push.service';

interface AuthContextValue {
  user: CustomerProfile | null;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<CustomerProfile | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const handleSessionExpired = useCallback(() => {
    setUser(null);
  }, []);

  useEffect(() => {
    setOnSessionExpiredHandler(handleSessionExpired);
  }, [handleSessionExpired]);

  // Bootstrap session on mount
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const refreshToken = await tokenStorage.getRefreshToken();
        if (!refreshToken) return;
        const me = await authApi.getMe();
        if (active) {
          setUser(me.user);
          // Best-effort push token sync (non-blocking)
          void syncExpoPushToken().catch(() => {});
        }
      } catch {
        await tokenStorage.clearSession();
        if (active) setUser(null);
      } finally {
        if (active) setIsLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const res = await authApi.login({
      email: email.trim().toLowerCase(),
      password,
      deviceInfo: tokenStorage.getDeviceInfoLabel(),
    });
    await tokenStorage.setTokens(res.accessToken, res.refreshToken);
    setUser(res.user);

    // Register Expo Push Token for this physical device (non-blocking)
    void syncExpoPushToken().catch(() => {});
  }, []);

  const logout = useCallback(async () => {
    try {
      // 1. Deactivate push token so this device stops receiving alerts for this user
      const deviceTokenId = await tokenStorage.getDeviceTokenId();
      if (deviceTokenId) {
        await notificationsApi.deactivateDeviceToken(deviceTokenId).catch(() => {});
      }

      // 2. Revoke refresh token on backend
      const refreshToken = await tokenStorage.getRefreshToken();
      if (refreshToken) {
        await authApi.logout(refreshToken).catch(() => {});
      }
    } finally {
      // 3. Always clear local session even if offline
      await tokenStorage.clearSession();
      setUser(null);
    }
  }, []);

  return (
    <AuthContext.Provider value={{ user, isLoading, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
```

---

## 5. Security Checklist

- Never store `password` in SecureStore or state after login.
- Always deactivate the Expo push token **before** calling `/auth/logout` and clearing tokens, because `DELETE /notifications/device-tokens/:id` requires the customer `accessToken`.
- Keep the biometric hardware private key intact on normal logout if the user intends to log back in on the same device — only revoke the biometric key (`DELETE /auth/biometrics/:deviceId` + `deleteKeys()`) when the user disables biometrics in Settings or switches to a different user on a shared phone.

---

**Next:** [`MOBILE_03_BIOMETRICS.md`](./MOBILE_03_BIOMETRICS.md)
