# 01 — Expo Project Setup, Token Storage & Typed API Client

> **Applies to:** React Native + Expo (SDK 51+ / Expo Router, TypeScript)  
> **Backend base:** `${API_BASE_URL}/api/v1`

---

## 1. Expo Go vs. Development Build (Read First!)

> [!IMPORTANT]
> **Biometric hardware key generation (`createKeys` / `createSignature`) requires a native module not bundled in Expo Go.**
>
> - **Expo Go** works for auth, accounts, billers, calendar, transactions, and in-app notifications, **but cannot** generate hardware-backed RSA-2048 / ECDSA P-256 keypairs in Android Keystore / iOS Secure Enclave.
> - Use an **Expo Development Build** (`npx expo prebuild` / `eas build --profile development`) to run real biometric signing and Expo Push Notifications end-to-end on physical Android & iOS devices.

---

## 2. Recommended Packages

```bash
# Networking, state, money precision
npm install axios @tanstack/react-query decimal.js

# Expo core utilities (install via npx expo install for SDK-matched versions)
npx expo install expo-secure-store expo-device expo-constants expo-crypto expo-notifications

# Hardware-backed biometric keypair & signature (requires Dev Build / Prebuild)
npm install react-native-biometrics

# Optional: local-only Face ID / Fingerprint unlock prompt (works in Expo Go too)
npx expo install expo-local-authentication
```

> **Why `decimal.js`?** The backend serializes all IDR amounts as 2-decimal strings (`"54990.00"`). Using `decimal.js` (or `BigInt` integer cents) avoids IEEE-754 float drift when summing totals or comparing `account.balance >= estimatedTotal`.

---

## 3. Environment & `app.config.ts`

Create `.env` (never commit secrets; Expo inlines `EXPO_PUBLIC_*` variables at build time):

```env
# Android Emulator -> 10.0.2.2 maps to host localhost
# iOS Simulator    -> localhost works directly
# Physical device  -> use your machine's LAN IP (e.g. http://192.168.1.25:3000) or HTTPS tunnel
EXPO_PUBLIC_API_BASE_URL=http://10.0.2.2:3000
```

Configure `app.config.ts` for Face ID usage string, Android permissions, and EAS project ID (needed by `expo-notifications`):

```ts
import { ExpoConfig, ConfigContext } from 'expo/config';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'wondr SubSync',
  slug: 'wondr-subsync',
  scheme: 'wondrsubsync',
  ios: {
    ...config.ios,
    bundleIdentifier: 'id.co.bni.wondr.subsync',
    infoPlist: {
      NSFaceIDUsageDescription:
        'wondr by BNI uses Face ID to authorize auto-debit mandates and unlock your session.',
    },
  },
  android: {
    ...config.android,
    package: 'id.co.bni.wondr.subsync',
    googleServicesFile: './google-services.json', // required for FCM v1 push in EAS builds
    permissions: ['USE_BIOMETRIC', 'USE_FINGERPRINT'],
  },
  plugins: [
    'expo-secure-store',
    [
      'expo-notifications',
      {
        sounds: [],
      },
    ],
  ],
  extra: {
    apiBaseUrl: process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:3000',
    eas: {
      projectId: process.env.EXPO_PUBLIC_EAS_PROJECT_ID ?? 'YOUR-EAS-PROJECT-ID',
    },
  },
});
```

---

## 4. Suggested Folder Layout

```text
src/
├── api/
│   ├── client.ts          # Axios instance + auth header + single-flight refresh interceptor
│   ├── errors.ts          # ApiError class + response envelope types
│   ├── auth.api.ts        # /auth/*
│   ├── biometrics.api.ts  # /auth/biometrics/*
│   ├── accounts.api.ts    # /accounts/*
│   ├── billers.api.ts     # /billers/*
│   ├── subscriptions.api.ts
│   ├── transactions.api.ts
│   └── notifications.api.ts
├── services/
│   ├── token-storage.ts   # expo-secure-store wrapper + stable deviceId
│   ├── biometric.service.ts
│   └── push.service.ts
├── utils/
│   └── money.ts           # IDR formatting & Decimal helpers
└── context/
    └── AuthContext.tsx
```

---

## 5. Secure Token & Device ID Storage (`src/services/token-storage.ts`)

Store tokens and the installation's stable `deviceId` in `expo-secure-store` (Keychain on iOS, EncryptedSharedPreferences / Keystore on Android) — **never** in plain `AsyncStorage`.

```ts
import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import { Platform } from 'react-native';

const KEYS = {
  ACCESS_TOKEN: 'subsync_access_token',
  REFRESH_TOKEN: 'subsync_refresh_token',
  DEVICE_ID: 'subsync_device_id',
  DEVICE_TOKEN_ID: 'subsync_push_device_token_id',
  BIOMETRIC_ENROLLED_USER: 'subsync_bio_enrolled_user_id',
} as const;

const SECURE_OPTS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export const tokenStorage = {
  async getAccessToken(): Promise<string | null> {
    return SecureStore.getItemAsync(KEYS.ACCESS_TOKEN);
  },

  async getRefreshToken(): Promise<string | null> {
    return SecureStore.getItemAsync(KEYS.REFRESH_TOKEN);
  },

  async setTokens(accessToken: string, refreshToken: string): Promise<void> {
    await Promise.all([
      SecureStore.setItemAsync(KEYS.ACCESS_TOKEN, accessToken, SECURE_OPTS),
      SecureStore.setItemAsync(KEYS.REFRESH_TOKEN, refreshToken, SECURE_OPTS),
    ]);
  },

  async clearSession(): Promise<void> {
    await Promise.all([
      SecureStore.deleteItemAsync(KEYS.ACCESS_TOKEN),
      SecureStore.deleteItemAsync(KEYS.REFRESH_TOKEN),
      SecureStore.deleteItemAsync(KEYS.DEVICE_TOKEN_ID),
    ]);
    // Note: Keep DEVICE_ID stable across logins so biometric keys & push tokens map cleanly.
  },

  /**
   * Returns a persistent per-install deviceId (3..100 chars) required by
   * /auth/biometrics/* and /notifications/device-tokens.
   */
  async getOrCreateDeviceId(): Promise<string> {
    const existing = await SecureStore.getItemAsync(KEYS.DEVICE_ID);
    if (existing) return existing;

    const prefix = Platform.OS === 'ios' ? 'ios' : 'android';
    const id = `wondr-${prefix}-${Crypto.randomUUID()}`; // <= 50 chars
    await SecureStore.setItemAsync(KEYS.DEVICE_ID, id, SECURE_OPTS);
    return id;
  },

  getDeviceInfoLabel(): string {
    const model = Device.modelName ?? Device.deviceName ?? 'Unknown Device';
    const os = `${Platform.OS === 'ios' ? 'iOS' : 'Android'} ${Device.osVersion ?? ''}`.trim();
    return `${model} (${os})`.slice(0, 150); // matches backend max(150)
  },

  async getDeviceTokenId(): Promise<number | null> {
    const raw = await SecureStore.getItemAsync(KEYS.DEVICE_TOKEN_ID);
    return raw ? Number(raw) : null;
  },

  async setDeviceTokenId(id: number): Promise<void> {
    await SecureStore.setItemAsync(KEYS.DEVICE_TOKEN_ID, String(id), SECURE_OPTS);
  },
};
```

---

## 6. Envelope Types & `ApiError` (`src/api/errors.ts`)

Matches `lib/response.ts` and `lib/middleware/error-handler.ts` exactly:

```ts
export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface ApiSuccessResponse<T> {
  success: true;
  message: string;
  data: T;
}

export interface ApiPaginatedResponse<T> {
  success: true;
  message: string;
  data: T;
  meta: PaginationMeta;
}

export interface ApiErrorDetail {
  field?: string;
  reason: string;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: ApiErrorDetail[];
    requestId?: string;
  };
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: ApiErrorDetail[];
  public readonly requestId?: string;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: ApiErrorDetail[],
    requestId?: string
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }

  /** Helper to read the first Zod validation error for a specific form field. */
  getFieldError(field: string): string | undefined {
    return this.details?.find((d) => d.field === field)?.reason;
  }
}
```

---

## 7. Axios Client with Single-Flight Token Refresh (`src/api/client.ts`)

Why **single-flight** matters: the backend performs **atomic refresh token rotation** (`src/auth/auth.service.ts:283`). If two parallel API requests fail with `401 TOKEN_EXPIRED` and both call `POST /auth/refresh` with the same refresh token, the second call is rejected with `401 TOKEN_REVOKED` (`TC-AUTH-38`). Queuing concurrent refreshes behind a single promise prevents spurious logouts.

```ts
import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import { tokenStorage } from '../services/token-storage';
import { ApiError, ApiErrorResponse, ApiSuccessResponse } from './errors';

const RAW_BASE_URL: string =
  (Constants.expoConfig?.extra?.apiBaseUrl as string | undefined) ??
  process.env.EXPO_PUBLIC_API_BASE_URL ??
  'http://localhost:3000';

export const API_V1_BASE_URL = `${RAW_BASE_URL.replace(/\/+$/, '')}/api/v1`;

// Callback registered by AuthContext to navigate back to Login when session is dead
let onSessionExpired: (() => void) | null = null;
export function setOnSessionExpiredHandler(fn: () => void): void {
  onSessionExpired = fn;
}

export const apiClient = axios.create({
  baseURL: API_V1_BASE_URL,
  timeout: 15_000,
  headers: {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  },
});

// Separate bare client for /auth/refresh to avoid interceptor recursion
const refreshClient = axios.create({
  baseURL: API_V1_BASE_URL,
  timeout: 15_000,
  headers: { 'Content-Type': 'application/json' },
});

interface RetryableConfig extends InternalAxiosRequestConfig {
  _retried?: boolean;
  _skipAuthRefresh?: boolean;
}

let inFlightRefresh: Promise<string> | null = null;

async function rotateRefreshToken(): Promise<string> {
  if (inFlightRefresh) {
    return inFlightRefresh;
  }

  inFlightRefresh = (async () => {
    const refreshToken = await tokenStorage.getRefreshToken();
    if (!refreshToken) {
      throw new ApiError(401, 'TOKEN_NOT_FOUND', 'No refresh token stored');
    }

    const res = await refreshClient.post<
      ApiSuccessResponse<{
        accessToken: string;
        refreshToken: string;
        expiresInSeconds: number;
        actorType: 'CUSTOMER';
      }>
    >('/auth/refresh', { refreshToken });

    const { accessToken, refreshToken: nextRefreshToken } = res.data.data;
    await tokenStorage.setTokens(accessToken, nextRefreshToken);
    return accessToken;
  })();

  try {
    return await inFlightRefresh;
  } finally {
    inFlightRefresh = null;
  }
}

// 1. Request interceptor: attach Bearer token + x-request-id
apiClient.interceptors.request.use(async (config) => {
  const token = await tokenStorage.getAccessToken();
  if (token && !config.headers.Authorization) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  if (!config.headers['x-request-id']) {
    config.headers['x-request-id'] = Crypto.randomUUID();
  }
  return config;
});

// 2. Response interceptor: refresh ONLY on 401 TOKEN_EXPIRED, normalize all errors to ApiError
apiClient.interceptors.response.use(
  (response) => response,
  async (err: AxiosError<ApiErrorResponse>) => {
    const originalConfig = err.config as RetryableConfig | undefined;
    const status = err.response?.status ?? 0;
    const payload = err.response?.data?.error;
    const requestId =
      payload?.requestId ?? (err.response?.headers?.['x-request-id'] as string | undefined);

    // Network / timeout error (no HTTP response)
    if (!err.response) {
      throw new ApiError(
        0,
        err.code === 'ECONNABORTED' ? 'NETWORK_TIMEOUT' : 'NETWORK_ERROR',
        'Unable to reach wondr SubSync server. Please check your connection.'
      );
    }

    // Attempt single-flight refresh ONLY when Access JWT expired
    if (
      status === 401 &&
      payload?.code === 'TOKEN_EXPIRED' &&
      originalConfig &&
      !originalConfig._retried &&
      !originalConfig._skipAuthRefresh
    ) {
      originalConfig._retried = true;
      try {
        const newAccessToken = await rotateRefreshToken();
        originalConfig.headers.Authorization = `Bearer ${newAccessToken}`;
        return apiClient(originalConfig);
      } catch (refreshErr) {
        await tokenStorage.clearSession();
        onSessionExpired?.();
        throw toApiError(refreshErr);
      }
    }

    // Account suspended or revoked/invalid auth token -> clear session
    if (
      (status === 403 && payload?.code === 'ACCOUNT_SUSPENDED') ||
      (status === 401 && (payload?.code === 'INVALID_TOKEN' || payload?.code === 'UNAUTHORIZED'))
    ) {
      await tokenStorage.clearSession();
      onSessionExpired?.();
    }

    throw new ApiError(
      status,
      payload?.code ?? 'UNKNOWN_ERROR',
      payload?.message ?? err.message ?? 'Request failed',
      payload?.details,
      requestId
    );
  }
);

function toApiError(err: unknown): ApiError {
  if (err instanceof ApiError) return err;
  if (axios.isAxiosError<ApiErrorResponse>(err)) {
    const status = err.response?.status ?? 0;
    const payload = err.response?.data?.error;
    return new ApiError(
      status,
      payload?.code ?? 'REFRESH_FAILED',
      payload?.message ?? err.message,
      payload?.details,
      payload?.requestId
    );
  }
  return new ApiError(0, 'UNKNOWN_ERROR', err instanceof Error ? err.message : String(err));
}
```

> **Note:** `401 INVALID_CREDENTIALS`, `401 INVALID_BIOMETRIC_CHALLENGE`, and `401 INVALID_BIOMETRIC_SIGNATURE` do **not** match `TOKEN_EXPIRED`, `INVALID_TOKEN`, or `UNAUTHORIZED`, so they pass straight through as `ApiError` without clearing the user's session.

---

## 8. Money Formatting Helpers (`src/utils/money.ts`)

```ts
import Decimal from 'decimal.js';

export function formatIdr(amount: string | Decimal, showDecimals = false): string {
  const dec = amount instanceof Decimal ? amount : new Decimal(amount || '0');
  const num = dec.toNumber();
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  }).format(num);
}

export function isBalanceSufficient(balance: string, requiredTotal: string): boolean {
  return new Decimal(balance).gte(new Decimal(requiredTotal));
}

export function addMoney(a: string, b: string): string {
  return new Decimal(a).plus(new Decimal(b)).toFixed(2);
}
```

---

**Next:** [`MOBILE_02_AUTH_AND_SESSION.md`](./MOBILE_02_AUTH_AND_SESSION.md)
