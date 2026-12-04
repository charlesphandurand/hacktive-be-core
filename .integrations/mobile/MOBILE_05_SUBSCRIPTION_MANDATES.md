# 05 — Subscription Mandates & Calendar Hub

> **Backend module:** `src/subscriptions/` (`/api/v1/subscriptions`)  
> **Requirements:** `.requirements/SUBSCRIPTIONS.md` (`FT-MND-01`, `FT-MND-02`, `FT-MND-03`)  
> **Integration tests:** `test/integration/subscriptions.integration.test.ts` (`TC-MND-01`..`TC-MND-45`)

All endpoints require `Authorization: Bearer <customer accessToken>`.

---

## 1. Endpoints

### 1.1 `POST /api/v1/subscriptions` — Register Mandate with Biometric Consent

- **Request Body:**
  ```json
  {
    "accountId": 1,
    "billerId": 1,
    "customerRefNumber": "dimas.aditya@gmail.com",
    "billingCycleDay": 25,
    "biometricAuth": {
      "deviceId": "wondr-ios-...",
      "challenge": "9f86d081884c7d65...",
      "signature": "MEUCIQ..."
    }
  }
  ```
- **Validation & Business Rules (`src/subscriptions/subscriptions.service.ts`):**
  1. Account ownership & `status === 'ACTIVE'` are verified **first** (`404 ACCOUNT_NOT_FOUND` / `422 ACCOUNT_NOT_ACTIVE`).
  2. Biller eligibility & `regexValidator` are verified **second** (`404 BILLER_NOT_FOUND`, `503 BILLER_IN_MAINTENANCE`, `400 BILLER_INACTIVE`, `400 INVALID_CUSTOMER_REF`).
  3. Duplicate check runs **third**: if an `ACTIVE` or `PAUSED` mandate exists for `(userId, billerId, customerRefNumber)`, returns `409 MANDATE_ALREADY_EXISTS`. *(If a previously `TERMINATED` mandate exists for the same tuple, it is cleanly reactivated with fresh biometric consent! — `TC-MND-10`)*
  4. **Biometric signature verification runs last** so failed prechecks never burn the single-use challenge.
- **Success (`201 Created`):**
  ```json
  {
    "success": true,
    "message": "Subscription mandate registered with biometric consent",
    "data": {
      "mandateId": 4,
      "accountId": 1,
      "billerId": 1,
      "billerCode": "SPOTIFY_PREM",
      "billerName": "Spotify Premium",
      "category": "STREAMING",
      "billingNature": "FIXED",
      "customerRefNumber": "dimas.aditya@gmail.com",
      "billingCycleDay": 25,
      "isBiometricVerified": true,
      "status": "ACTIVE",
      "lastDetectedAmount": "54990.00",
      "bniFee": "1500.00",
      "estimatedTotal": "56490.00",
      "createdAt": "2026-12-02T02:15:00.000Z"
    }
  }
  ```
  > Note: For `DYNAMIC` billers, `lastDetectedAmount` starts at `"0.00"` until the first Day-H debit succeeds.

---

### 1.2 `GET /api/v1/subscriptions` — List Own Mandates
- **Query Params:**
  - `status?: 'ACTIVE' | 'PAUSED' | 'TERMINATED'`
  - `category?: 'STREAMING' | 'UTILITIES' | 'SAAS' | 'TELCO'`
- **Response (`200 OK`):** Array of `MandateDTO` (ordered by `mandateId ASC`). Never contains `biometricToken`.

---

### 1.3 `GET /api/v1/subscriptions/calendar` — Monthly Commitment Calendar
- **Query Params:** `month?: 'YYYY-MM'` (optional; defaults to current `Asia/Jakarta` month).
- **Behavior:**
  - Returns **only `ACTIVE` mandates** (excludes `PAUSED` and `TERMINATED` — `TC-MND-31`).
  - Clamps `billingCycleDay` to the last day of the month (e.g. `31` → `2026-02-28`, `2028-02-29` in leap years, `2026-04-30`).
  - Items are sorted by `effectiveDueDate ASC`, then `mandateId ASC`.
- **Response (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Subscription calendar retrieved",
    "data": {
      "month": "2026-02",
      "currency": "IDR",
      "totalEstimatedCommitment": "240990.00",
      "totalEstimatedFees": "3500.00",
      "totalEstimatedWithFees": "244490.00",
      "activeCount": 2,
      "items": [
        {
          "mandateId": 1,
          "billerId": 1,
          "billerCode": "SPOTIFY_PREM",
          "displayName": "Spotify Premium",
          "category": "STREAMING",
          "billingNature": "FIXED",
          "billingCycleDay": 25,
          "effectiveDueDate": "2026-02-25",
          "estimatedAmount": "54990.00",
          "bniFee": "1500.00",
          "estimatedTotal": "56490.00",
          "status": "ACTIVE"
        }
      ]
    }
  }
  ```

---

### 1.4 `GET /api/v1/subscriptions/:mandateId` — Mandate Detail
- Returns `MandateDTO` **plus** embedded `account`, `biller`, and `recentTransactions` (up to the 10 most recent `TRANSACTION_LOGS`, newest first).
- **Errors:** `404 MANDATE_NOT_FOUND` (missing or owned by another customer).

---

### 1.5 `PATCH /api/v1/subscriptions/:mandateId/status` — Pause / Resume / Terminate
- **Request Body:** `{ "status": "ACTIVE" | "PAUSED" | "TERMINATED", "reason": "Optional note (<=200 chars)" }`
- **State Machine:**

```mermaid
stateDiagram-v2
  [*] --> ACTIVE : POST /subscriptions (biometric consent)
  ACTIVE --> PAUSED : PATCH status=PAUSED
  PAUSED --> ACTIVE : PATCH status=ACTIVE (if biller != INACTIVE)
  ACTIVE --> TERMINATED : PATCH status=TERMINATED
  PAUSED --> TERMINATED : PATCH status=TERMINATED
  TERMINATED --> [*] : Irreversible (409 MANDATE_TERMINATED_IRREVERSIBLE)
```

- Same-status updates are idempotent (`200 OK`).
- Attempting `TERMINATED -> ACTIVE` or `TERMINATED -> PAUSED` returns `409 MANDATE_TERMINATED_IRREVERSIBLE` — prompt the customer to register a new mandate with fresh biometric consent instead.
- Attempting `PAUSED -> ACTIVE` while the biller is `INACTIVE` returns `400 BILLER_INACTIVE`.

---

## 2. Typed Subscriptions API (`src/api/subscriptions.api.ts`)

```ts
import { apiClient } from './client';
import { ApiSuccessResponse } from './errors';
import { AccountStatus } from './accounts.api';
import { BiometricAuthPayload } from './biometrics.api';
import { BillerCategory, BillerStatus, BillingNature } from './billers.api';

export type MandateStatus = 'ACTIVE' | 'PAUSED' | 'TERMINATED';

export interface MandateDTO {
  mandateId: number;
  accountId: number;
  billerId: number;
  billerCode: string;
  billerName: string;
  category: BillerCategory;
  billingNature: BillingNature;
  customerRefNumber: string;
  billingCycleDay: number;
  isBiometricVerified: boolean;
  status: MandateStatus;
  lastDetectedAmount: string;
  bniFee: string;
  estimatedTotal: string;
  createdAt: string;
}

export interface MandateDetailDTO extends MandateDTO {
  account: {
    accountId: number;
    accountNumber: string;
    accountType: string;
    currency: string;
    status: AccountStatus;
  };
  biller: {
    billerId: number;
    billerCode: string;
    displayName: string;
    category: BillerCategory;
    billingNature: BillingNature;
    fixedAmount: string;
    bniFee: string;
    status: BillerStatus;
  };
  recentTransactions: Array<{
    transactionId: number;
    amount: string;
    feeAmount: string;
    totalDebited: string;
    status: 'PENDING' | 'SUCCESS' | 'FAILED' | 'RETRY_QUEUE';
    responseCode: string | null;
    failureReason: string | null;
    retryCount: number;
    idempotencyKey: string;
    executedAt: string;
  }>;
}

export interface SubscriptionCalendarDTO {
  month: string;
  currency: 'IDR';
  totalEstimatedCommitment: string;
  totalEstimatedFees: string;
  totalEstimatedWithFees: string;
  activeCount: number;
  items: Array<{
    mandateId: number;
    billerId: number;
    billerCode: string;
    displayName: string;
    category: BillerCategory;
    billingNature: BillingNature;
    billingCycleDay: number;
    effectiveDueDate: string;
    estimatedAmount: string;
    bniFee: string;
    estimatedTotal: string;
    status: MandateStatus;
  }>;
}

export interface RegisterMandateRequest {
  accountId: number;
  billerId: number;
  customerRefNumber: string;
  billingCycleDay: number;
  biometricAuth: BiometricAuthPayload;
}

export const subscriptionsApi = {
  async register(body: RegisterMandateRequest): Promise<MandateDTO> {
    const res = await apiClient.post<ApiSuccessResponse<MandateDTO>>('/subscriptions', body);
    return res.data.data;
  },

  async list(params?: { status?: MandateStatus; category?: BillerCategory }): Promise<MandateDTO[]> {
    const res = await apiClient.get<ApiSuccessResponse<MandateDTO[]>>('/subscriptions', { params });
    return res.data.data;
  },

  async getCalendar(month?: string): Promise<SubscriptionCalendarDTO> {
    const res = await apiClient.get<ApiSuccessResponse<SubscriptionCalendarDTO>>(
      '/subscriptions/calendar',
      { params: month ? { month } : undefined }
    );
    return res.data.data;
  },

  async getDetail(mandateId: number): Promise<MandateDetailDTO> {
    const res = await apiClient.get<ApiSuccessResponse<MandateDetailDTO>>(
      `/subscriptions/${mandateId}`
    );
    return res.data.data;
  },

  async updateStatus(
    mandateId: number,
    status: MandateStatus,
    reason?: string
  ): Promise<MandateDTO> {
    const res = await apiClient.patch<ApiSuccessResponse<MandateDTO>>(
      `/subscriptions/${mandateId}/status`,
      { status, ...(reason ? { reason } : {}) }
    );
    return res.data.data;
  },
};
```

---

## 3. Putting It Together — Mandate Confirmation Submit Handler

```ts
import { biometricService } from '../services/biometric.service';
import { subscriptionsApi, MandateDTO } from '../api/subscriptions.api';

export async function confirmAndRegisterMandate(params: {
  accountId: number;
  billerId: number;
  billerName: string;
  customerRefNumber: string;
  billingCycleDay: number;
  formattedTotal: string;
}): Promise<MandateDTO> {
  // 1. Request challenge + sign with Fingerprint / Face ID (DO NOT call /biometrics/verify)
  const biometricAuth = await biometricService.signChallengeForMandate(
    `Authorize auto-debit for ${params.billerName} (${params.formattedTotal}/mo)`
  );

  // 2. Submit mandate with the signed challenge
  return subscriptionsApi.register({
    accountId: params.accountId,
    billerId: params.billerId,
    customerRefNumber: params.customerRefNumber.trim(),
    billingCycleDay: params.billingCycleDay,
    biometricAuth,
  });
}
```

---

**Next:** [`MOBILE_06_TRANSACTIONS_AND_RECEIPTS.md`](./MOBILE_06_TRANSACTIONS_AND_RECEIPTS.md)
