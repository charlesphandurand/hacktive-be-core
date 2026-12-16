# 07 — Notifications Inbox, Preferences & Expo Push Setup

> **Backend module:** `src/notifications/` (`/api/v1/notifications`), `lib/push-notifier.ts`  
> **Requirements:** `.requirements/NOTIFICATIONS.md` (`FT-NTF-01`, `FT-NTF-03`, Expo Push)  
> **Integration tests:** `test/integration/notifications.integration.test.ts` (`TC-NTF-01`..`TC-NTF-63`)

All endpoints require `Authorization: Bearer <customer accessToken>`.

---

## 1. Customer Endpoints (`/api/v1/notifications`)

### 1.1 Inbox
- **`GET /api/v1/notifications`**
  - Query: `category?: 'SUBSCRIPTION' | 'TRANSACTION' | 'SECURITY' | 'OPERATIONS' | 'SYSTEM' | 'PROMO'`, `isRead?: 'true' | 'false'`, `page` (default `1`), `limit` (`1..50`, default `20`).
  - **Response (`200 OK`):** Note `data` is an object `{ unreadCount, items }`, with `meta` at top level:
    ```json
    {
      "success": true,
      "message": "Notifications retrieved",
      "data": {
        "unreadCount": 2,
        "items": [
          {
            "notificationId": 1,
            "userId": 1,
            "adminId": null,
            "category": "SUBSCRIPTION",
            "eventType": "MANDATE_REMINDER",
            "title": "Upcoming Auto-Debit: Netflix Standard",
            "body": "Rp 188000.00 will be debited in 3 days for Netflix Standard.",
            "referenceType": "MANDATE",
            "referenceId": "2",
            "metadata": {
              "flags": { "priceHikeDetected": false, "balanceSufficient": true },
              "estimatedAmount": "186000.00",
              "bniFee": "2000.00",
              "totalEstimated": "188000.00",
              "daysBefore": 3,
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
- **`GET /api/v1/notifications/:notificationId`** → single `NotificationDTO` (`404 NOT_FOUND` if foreign/missing).
- **`PATCH /api/v1/notifications/:notificationId/read`** → marks read idempotently (preserves original `readAt`).
- **`PATCH /api/v1/notifications/read-all`** → body optional `{ category?: NotificationCategory }` → `{ updatedCount, unreadCount }`.

### 1.2 Subscription Reminder Preferences & Upcoming Preview
- **`GET /api/v1/notifications/preferences`** → auto-provisions default (`daysBefore: 3, isEnabled: true, alertOnPriceHike: true`) if missing.
- **`PUT /api/v1/notifications/preferences`** → body `{ daysBefore: 1 | 2 | 3 | 5 | 7, isEnabled: boolean, alertOnPriceHike: boolean }`.
  - Valid `daysBefore` values follow PRD (`1`, `2`, `3`, `5`, `7`); values outside this set return `400 VALIDATION_ERROR` with reason `'daysBefore must be one of 1, 2, 3, 5, 7'`. (`BE-09`)
  - Scheduler also dispatches `MANUAL_REMINDER` events (`referenceType: 'MANUAL_REMINDER'`) for saved manual reminders when enabled (`BE-13`).
  - `isEnabled: false` = **Silent Auto-Debit** (mutes `SUBSCRIPTION` reminders only; Day-H debits and `TRANSACTION`/`SECURITY` inbox alerts still run).
  - `alertOnPriceHike: true` = flags `DYNAMIC` bills whose upcoming amount is **strictly > 20.00%** above `lastDetectedAmount`.
- **`GET /api/v1/notifications/upcoming-preview`** → returns `{ preferences, items }` with live `estimatedAmount`, `bniFee`, `totalEstimated`, `priceHikeDetected`, `increasePercent`, and `balanceSufficient` for all `ACTIVE` mandates.

### 1.3 Expo Push Device Tokens
- **`PUT /api/v1/notifications/device-tokens`**
  - Body:
    ```json
    {
      "deviceId": "wondr-ios-...",
      "expoPushToken": "ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]",
      "platform": "IOS",
      "deviceName": "iPhone 15"
    }
    ```
  - `expoPushToken` must match `/^Expo(nent)?PushToken\[[A-Za-z0-9\-_]+\]$/`.
  - `platform` must be `'ANDROID'` or `'IOS'`.
  - **Shared phone behavior:** If User B logs in on the same physical phone, sending the same `expoPushToken` automatically re-binds it to User B (`TC-NTF-15`).
  - Store the returned `deviceTokenId` in SecureStore so you can deactivate it on logout.
- **`GET /api/v1/notifications/device-tokens`** → lists active tokens for the current user.
- **`DELETE /api/v1/notifications/device-tokens/:deviceTokenId`** → soft-deactivates (`isActive: false`, idempotent). Call on logout before clearing tokens.

---

## 2. Android Notification Channels & Push Data Contract

When `core-be` dispatches an Expo Push (`src/notifications/notifications.service.ts:261`), it sends:
- `sound: 'default'`, `priority: 'high'`, `badge: <unreadCount>` (iOS icon badge)
- **`channelId` (Android):**
  - `SUBSCRIPTION` → `'subsync-alerts'`
  - `TRANSACTION` → `'subsync-transactions'`
  - all other categories → `'default'`
- **`data` payload:**
  ```json
  {
    "notificationId": 1,
    "category": "SUBSCRIPTION",
    "eventType": "PRICE_HIKE_ALERT",
    "referenceType": "MANDATE",
    "referenceId": "2",
    "metadata": { "...": "..." }
  }
  ```

Create those exact Android channels at app startup so Android 8+ displays heads-up notifications with sound!

---

## 3. Typed Notifications API (`src/api/notifications.api.ts`)

```ts
import { apiClient } from './client';
import { ApiPaginatedResponse, ApiSuccessResponse, PaginationMeta } from './errors';

export type NotificationCategory =
  | 'SUBSCRIPTION'
  | 'TRANSACTION'
  | 'SECURITY'
  | 'OPERATIONS'
  | 'SYSTEM'
  | 'PROMO';

export interface NotificationDTO {
  notificationId: number;
  userId: number | null;
  adminId: number | null;
  category: NotificationCategory;
  eventType: string;
  title: string;
  body: string;
  referenceType: string | null;
  referenceId: string | null;
  metadata: Record<string, unknown> | null;
  channel: 'IN_APP' | 'PUSH' | 'BOTH';
  deliveryStatus: 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED';
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationPreferencesDTO {
  prefId: number;
  userId: number;
  daysBefore: number;
  isEnabled: boolean;
  alertOnPriceHike: boolean;
  updatedAt: string;
}

export interface UpcomingPreviewDTO {
  preferences: NotificationPreferencesDTO;
  items: Array<{
    mandateId: number;
    billerId: number;
    billerCode: string;
    billerName: string;
    billingCycleDay: number;
    estimatedAmount: string;
    bniFee: string;
    totalEstimated: string;
    priceHikeDetected: boolean;
    increasePercent: string;
    balanceSufficient: boolean;
  }>;
}

export interface DeviceTokenDTO {
  deviceTokenId: number;
  userId: number;
  deviceId: string;
  expoPushToken: string;
  platform: 'ANDROID' | 'IOS';
  deviceName: string | null;
  isActive: boolean;
  lastUsedAt: string | null;
}

export const notificationsApi = {
  async list(params?: {
    category?: NotificationCategory;
    isRead?: boolean;
    page?: number;
    limit?: number;
  }): Promise<{ unreadCount: number; items: NotificationDTO[]; meta: PaginationMeta }> {
    const res = await apiClient.get<
      ApiPaginatedResponse<{ unreadCount: number; items: NotificationDTO[] }>
    >('/notifications', {
      params: {
        ...params,
        ...(params?.isRead !== undefined ? { isRead: String(params.isRead) } : {}),
      },
    });
    return { ...res.data.data, meta: res.data.meta };
  },

  async markRead(notificationId: number): Promise<NotificationDTO> {
    const res = await apiClient.patch<ApiSuccessResponse<NotificationDTO>>(
      `/notifications/${notificationId}/read`
    );
    return res.data.data;
  },

  async markAllRead(category?: NotificationCategory): Promise<{ updatedCount: number; unreadCount: number }> {
    const res = await apiClient.patch<
      ApiSuccessResponse<{ updatedCount: number; unreadCount: number }>
    >('/notifications/read-all', category ? { category } : {});
    return res.data.data;
  },

  async getPreferences(): Promise<NotificationPreferencesDTO> {
    const res = await apiClient.get<ApiSuccessResponse<NotificationPreferencesDTO>>(
      '/notifications/preferences'
    );
    return res.data.data;
  },

  async updatePreferences(body: {
    daysBefore: number;
    isEnabled: boolean;
    alertOnPriceHike: boolean;
  }): Promise<NotificationPreferencesDTO> {
    const res = await apiClient.put<ApiSuccessResponse<NotificationPreferencesDTO>>(
      '/notifications/preferences',
      body
    );
    return res.data.data;
  },

  async getUpcomingPreview(): Promise<UpcomingPreviewDTO> {
    const res = await apiClient.get<ApiSuccessResponse<UpcomingPreviewDTO>>(
      '/notifications/upcoming-preview'
    );
    return res.data.data;
  },

  async registerDeviceToken(body: {
    deviceId: string;
    expoPushToken: string;
    platform: 'ANDROID' | 'IOS';
    deviceName?: string;
  }): Promise<DeviceTokenDTO> {
    const res = await apiClient.put<ApiSuccessResponse<DeviceTokenDTO>>(
      '/notifications/device-tokens',
      body
    );
    return res.data.data;
  },

  async deactivateDeviceToken(deviceTokenId: number): Promise<DeviceTokenDTO> {
    const res = await apiClient.delete<ApiSuccessResponse<DeviceTokenDTO>>(
      `/notifications/device-tokens/${deviceTokenId}`
    );
    return res.data.data;
  },
};
```

---

## 4. Expo Push Registration & Deep-Link Service (`src/services/push.service.ts`)

```ts
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { notificationsApi } from '../api/notifications.api';
import { tokenStorage } from './token-storage';

// Foreground presentation behavior
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

export async function setupAndroidNotificationChannels(): Promise<void> {
  if (Platform.OS !== 'android') return;

  await Promise.all([
    Notifications.setNotificationChannelAsync('subsync-alerts', {
      name: 'Subscription Reminders & Price Alerts',
      importance: Notifications.AndroidImportance.HIGH,
      sound: 'default',
    }),
    Notifications.setNotificationChannelAsync('subsync-transactions', {
      name: 'Auto-Debit Receipts & Status',
      importance: Notifications.AndroidImportance.HIGH,
      sound: 'default',
    }),
    Notifications.setNotificationChannelAsync('default', {
      name: 'General Notifications',
      importance: Notifications.AndroidImportance.DEFAULT,
      sound: 'default',
    }),
  ]);
}

export async function syncExpoPushToken(): Promise<void> {
  if (!Device.isDevice) return; // Simulators cannot obtain real Expo Push Tokens

  await setupAndroidNotificationChannels();

  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let finalStatus = existingStatus;
  if (existingStatus !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }
  if (finalStatus !== 'granted') return;

  const projectId =
    Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) return;

  const { data: expoPushToken } = await Notifications.getExpoPushTokenAsync({ projectId });
  const deviceId = await tokenStorage.getOrCreateDeviceId();

  const saved = await notificationsApi.registerDeviceToken({
    deviceId,
    expoPushToken,
    platform: Platform.OS === 'ios' ? 'IOS' : 'ANDROID',
    deviceName: Device.modelName ?? undefined,
  });

  await tokenStorage.setDeviceTokenId(saved.deviceTokenId);
}

/**
 * Maps push notification `data` to an Expo Router destination.
 * Call inside `Notifications.addNotificationResponseReceivedListener(...)`.
 */
export function resolveNotificationRoute(data: Record<string, unknown>): string {
  const refType = data.referenceType;
  const refId = data.referenceId;

  if (refType === 'MANDATE' && refId) {
    return `/subscriptions/${refId}`;
  }
  if (refType === 'TRANSACTION' && refId) {
    return `/transactions/${refId}/receipt`;
  }
  return '/notifications';
}
```

> **Backend env note:** Local dev defaults to `EXPO_PUSH_ENABLED=false` (mock capture). To receive real lock-screen push notifications on a physical phone, set `EXPO_PUSH_ENABLED=true` in `core-be/.env` (and optionally `EXPO_ACCESS_TOKEN` if your EAS project has Push Security enabled).

---

**Next:** [`MOBILE_08_TESTING_AND_QA.md`](./MOBILE_08_TESTING_AND_QA.md)
