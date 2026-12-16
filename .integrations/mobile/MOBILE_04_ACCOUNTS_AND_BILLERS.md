# 04 — Accounts & Biller Catalog Integration

> **Backend modules:** `src/accounts/` (`/api/v1/accounts`), `src/billers/` (`/api/v1/billers`)  
> **Requirements:** `.requirements/ACCOUNTS.md` (`FT-ACC-01`), `.requirements/BILLERS.md` (`FT-BIL-01`, `FT-BIL-03`)  
> **Integration tests:** `test/integration/accounts.integration.test.ts`, `test/integration/billers.integration.test.ts`

---

## 1. Accounts Endpoints (`/api/v1/accounts`)

All routes require `Authorization: Bearer <customer accessToken>`.

### 1.1 `GET /api/v1/accounts/me`
- **Query Params:** `status?: 'ACTIVE' | 'DORMANT' | 'BLOCKED'`
  - On the mandate registration wizard, always pass `?status=ACTIVE` so customers only pick eligible funding accounts (`DORMANT` and `BLOCKED` accounts are rejected with `422 ACCOUNT_NOT_ACTIVE` on `POST /subscriptions`).
- **Response (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Customer accounts retrieved",
    "data": [
      {
        "accountId": 1,
        "accountNumber": "0987654321",
        "accountType": "BNI TAPLUS MUDA",
        "balance": "8500000.00",
        "currency": "IDR",
        "status": "ACTIVE",
        "createdAt": "2026-12-01T00:00:00.000Z"
      }
    ]
  }
  ```

### 1.2 `GET /api/v1/accounts/:accountId`
- **Response (`200 OK`):** Single `AccountResponseDTO`.
- **Errors:** `400 VALIDATION_ERROR` (non-positive integer), `404 ACCOUNT_NOT_FOUND` (missing or belongs to another customer).

---

## 2. Biller Catalog & Inquiry Endpoints (`/api/v1/billers`)

### 2.1 `GET /api/v1/billers`
- **Query Params:**
  - `category?: 'STREAMING' | 'UTILITIES' | 'SAAS' | 'TELCO'`
  - `search?: string` (max `60` chars, case-insensitive match on `displayName` or `billerCode`)
  - `status?: 'ACTIVE' | 'MAINTENANCE'` (defaults to `'ACTIVE'`; `'INACTIVE'` billers are never exposed to customers)
  - `page?: number` (default `1`, min `1`)
  - `limit?: number` (default `20`, `1..100`)
- **Response (`200 OK`, paginated):**
  ```json
  {
    "success": true,
    "message": "Biller catalog retrieved",
    "data": [
      {
        "billerId": 1,
        "billerCode": "SPOTIFY_PREM",
        "displayName": "Spotify Premium",
        "category": "STREAMING",
        "billingNature": "FIXED",
        "fixedAmount": "54990.00",
        "bniFee": "1500.00",
        "merchantFee": "0.00",
        "totalEstimated": "56490.00",
        "regexValidator": "^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$",
        "logoUrl": null,
        "status": "ACTIVE",
        "maintenanceUntil": null
      }
    ],
    "meta": { "page": 1, "limit": 20, "total": 4, "totalPages": 1 }
  }
  ```
- **Maintenance Circuit Breaker UX:** If you want to show disabled billers with a "Temporarily Under Maintenance" badge, run a second call with `?status=MAINTENANCE` (or merge both lists in the UI).

### 2.2 `GET /api/v1/billers/:billerId`
- Returns `CustomerBillerDTO` for `ACTIVE` or `MAINTENANCE` billers. Returns `404 BILLER_NOT_FOUND` if missing or `INACTIVE`.

### 2.3 `POST /api/v1/billers/:billerId/inquiry`
Validates `customerRefNumber` against `regexValidator` and returns the live payable breakdown:
- For `FIXED` billers: returns `fixedAmount + bniFee` locally without an outbound partner call.
- For `DYNAMIC` billers (e.g., `PLN_POST`, `TELKOM_INDI`): calls the partner Direct API (or mock simulator in dev) and returns the current bill `amount`, `bniFee`, `totalPayable`, and optional `customerName`.

- **Request Body:** `{ "customerRefNumber": "512345678901" }` (`1..100` chars)
- **Response (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Bill inquiry succeeded",
    "data": {
      "billerId": 3,
      "billerCode": "PLN_POST",
      "customerRefNumber": "512345678901",
      "billingNature": "DYNAMIC",
      "amount": "1850000.00",
      "bniFee": "2500.00",
      "totalPayable": "1852500.00",
      "currency": "IDR",
      "customerName": "RATNA SARI",
      "billingCycleDay": 20
    }
  }
  ```
- **Errors to handle in UI:**
  - `400 INVALID_CUSTOMER_REF` — highlight the Customer Reference input.
  - `400 BILLER_INACTIVE` / `404 BILLER_NOT_FOUND` — biller no longer available.
  - `400 PARTNER_INQUIRY_REJECTED` — subscriber ID rejected by partner.
  - `503 BILLER_IN_MAINTENANCE` — show maintenance banner and disable "Continue".
  - `503 PARTNER_TIMEOUT` / `503 PARTNER_UNAVAILABLE` — show retry button.

---

## 3. Typed API Clients (`src/api/accounts.api.ts` & `src/api/billers.api.ts`)

```ts
// src/api/accounts.api.ts
import { apiClient } from './client';
import { ApiSuccessResponse } from './errors';

export type AccountStatus = 'ACTIVE' | 'DORMANT' | 'BLOCKED';

export interface CustomerAccount {
  accountId: number;
  accountNumber: string;
  accountType: string;
  balance: string;
  currency: string;
  status: AccountStatus;
  createdAt: string;
}

export const accountsApi = {
  async getMyAccounts(status?: AccountStatus): Promise<CustomerAccount[]> {
    const res = await apiClient.get<ApiSuccessResponse<CustomerAccount[]>>('/accounts/me', {
      params: status ? { status } : undefined,
    });
    return res.data.data;
  },

  async getById(accountId: number): Promise<CustomerAccount> {
    const res = await apiClient.get<ApiSuccessResponse<CustomerAccount>>(
      `/accounts/${accountId}`
    );
    return res.data.data;
  },
};
```

```ts
// src/api/billers.api.ts
import { apiClient } from './client';
import { ApiPaginatedResponse, ApiSuccessResponse, PaginationMeta } from './errors';

export type BillerCategory = 'STREAMING' | 'UTILITIES' | 'SAAS' | 'TELCO';
export type BillingNature = 'FIXED' | 'DYNAMIC';
export type BillerStatus = 'ACTIVE' | 'MAINTENANCE' | 'INACTIVE';

export interface CustomerBiller {
  billerId: number;
  billerCode: string;
  displayName: string;
  category: BillerCategory;
  billingNature: BillingNature;
  fixedAmount: string;
  bniFee: string;
  merchantFee: string;
  totalEstimated: string;
  regexValidator: string | null;
  logoUrl: string | null;
  status: BillerStatus;
  maintenanceUntil: string | null;
}

export interface BillInquiryResult {
  billerId: number;
  billerCode: string;
  customerRefNumber: string;
  billingNature: BillingNature;
  amount: string;
  bniFee: string;
  totalPayable: string;
  currency: 'IDR';
  customerName?: string;
  billingCycleDay: number | null;
}

export const billersApi = {
  async list(params?: {
    category?: BillerCategory;
    search?: string;
    status?: 'ACTIVE' | 'MAINTENANCE';
    page?: number;
    limit?: number;
  }): Promise<{ items: CustomerBiller[]; meta: PaginationMeta }> {
    const res = await apiClient.get<ApiPaginatedResponse<CustomerBiller[]>>('/billers', {
      params,
    });
    return { items: res.data.data, meta: res.data.meta };
  },

  async getById(billerId: number): Promise<CustomerBiller> {
    const res = await apiClient.get<ApiSuccessResponse<CustomerBiller>>(`/billers/${billerId}`);
    return res.data.data;
  },

  async inquiry(billerId: number, customerRefNumber: string): Promise<BillInquiryResult> {
    const res = await apiClient.post<ApiSuccessResponse<BillInquiryResult>>(
      `/billers/${billerId}/inquiry`,
      { customerRefNumber: customerRefNumber.trim() }
    );
    return res.data.data;
  },
};
```

---

## 4. Client-Side Reference Pre-Validation Helper

Give instant inline feedback before hitting `/inquiry`:

```ts
export function validateCustomerRef(value: string, regexValidator: string | null): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 100) return false;
  if (!regexValidator) return true;
  try {
    return new RegExp(regexValidator).test(trimmed);
  } catch {
    // Fallback to server-side validation if regex cannot be compiled
    return true;
  }
}
```

---

**Next:** [`MOBILE_05_SUBSCRIPTION_MANDATES.md`](./MOBILE_05_SUBSCRIPTION_MANDATES.md)
