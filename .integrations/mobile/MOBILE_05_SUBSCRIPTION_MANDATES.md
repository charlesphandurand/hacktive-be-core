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
      "mandateNumber": "MDT-20261202-0004",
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
      "priceHike": null,
      "createdAt": "2026-12-02T02:15:00.000Z"
    }
  }
  ```
  > Note: For `DYNAMIC` billers, `registerMandate` invokes an initial Direct API inquiry to populate `lastDetectedAmount` (default `"0.00"` only if inquiry fails). It also auto-cancels any matching `ACTIVE` manual reminder.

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
  - Includes **`ACTIVE` and `PAUSED`** mandates (excludes `TERMINATED`), deriving `paymentStatus` (`PAID`, `UPCOMING`, `FAILED`, `RETRY_QUEUE`, `PAUSED`) and `transactionId` from `TRANSACTION_LOGS` in the target WIB month.
  - Clamps `billingCycleDay` to the last day of the month (e.g. `31` → `2026-02-28`, `2028-02-29` in leap years, `2026-04-30`).
  - Returns monthly summary (`totalPaid`, `totalUpcoming`, integer `paidPercent` 0–100, `previousMonthTotal`, `deltaFromPreviousMonth`) and primary `fundingSummary` (`accountNumber`, `accountType`, `balance`, `isSufficient`, `shortfall`).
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
      "totalPaid": "56490.00",
      "totalUpcoming": "188000.00",
      "paidPercent": 23,
      "previousMonthTotal": "56490.00",
      "deltaFromPreviousMonth": "188000.00",
      "fundingSummary": {
        "accountId": 1,
        "accountNumber": "0987654321",
        "accountType": "BNI TAPLUS MUDA",
        "balance": "8500000.00",
        "isSufficient": true,
        "shortfall": "0.00"
      },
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
          "status": "ACTIVE",
          "paymentStatus": "PAID",
          "transactionId": 101,
          "priceHike": null
        }
      ]
    }
  }
  ```

---

### 1.4 `GET /api/v1/subscriptions/:mandateId` — Mandate Detail
- Returns `MandateDTO` **plus** embedded `account`, `biller`, `recentTransactions` (up to 10 most recent with `referenceNumber` & `failureCode`), and `amountHistory` (6-month `SUCCESS` principal history, `YYYY-MM` ascending).

### 1.6 `POST /api/v1/subscriptions/:mandateId/price-hike/acknowledge` — Acknowledge Price Hike (`BE-06`)
- Customer confirms price hike ("Tetap Lanjutkan", no body); promotes `priceHikeAmount` to `lastDetectedAmount` and clears `priceHike` (`409 PRICE_HIKE_NOT_ACTIVE` if none).

### 1.7 Manual Reminders (`BE-13`)
- `POST /api/v1/subscriptions/manual-reminders` `{ billerId, customerRefNumber, dueDay }` → `201` (permits `MAINTENANCE` billers; `409 MANDATE_ALREADY_EXISTS` / `409 MANUAL_REMINDER_ALREADY_EXISTS`).
- `GET /api/v1/subscriptions/manual-reminders` → `200` (`ACTIVE` list ordered by `dueDay ASC`).
- `DELETE /api/v1/subscriptions/manual-reminders/:reminderId` → `200` (soft delete returning `status: 'CANCELLED'`).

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
