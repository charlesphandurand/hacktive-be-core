# 06 — Transaction History & E-Receipts

> **Backend module:** `src/transactions/` (`/api/v1/transactions`)  
> **Requirements:** `.requirements/TRANSACTIONS.md`  
> **Integration tests:** `test/integration/transactions.integration.test.ts` (`TC-TX-08` and customer history/receipt suites)

All endpoints require `Authorization: Bearer <customer accessToken>` and are strictly scoped to mandates owned by the authenticated customer.

---

## 1. Endpoints

### 1.1 `GET /api/v1/transactions`
Paginated auto-debit history sorted newest-first (`executedAt DESC, transactionId DESC`).

- **Query Params:**
  - `page?: number` (default `1`, min `1`)
  - `limit?: number` (default `20`, `1..50`)
  - `status?: 'PENDING' | 'SUCCESS' | 'FAILED' | 'RETRY_QUEUE'`
  - `mandateId?: number` (filter to one subscription)
  - `fromDate?: string` (ISO date or datetime, e.g. `2026-12-01` or `2026-12-01T00:00:00+07:00`)
  - `toDate?: string` (ISO date or datetime; must satisfy `fromDate <= toDate`, otherwise `400 VALIDATION_ERROR`)
  > **Timezone tip:** Date-only strings (`YYYY-MM-DD`) are parsed as **WIB (`+07:00`)** boundaries (`00:00:00.000+07:00` to `23:59:59.999+07:00`), matching the `05:15 WIB` Day-H batch window. Pass explicit ISO offsets if you need a custom window.
- **Response (`200 OK`, paginated):**
  ```json
  {
    "success": true,
    "message": "Transactions retrieved",
    "data": [
      {
        "transactionId": 101,
        "mandateId": 1,
        "accountId": 1,
        "accountNumber": "0987654321",
        "billerId": 1,
        "billerCode": "SPOTIFY_PREM",
        "billerName": "Spotify Premium",
        "category": "STREAMING",
        "customerRefNumber": "dimas.aditya@gmail.com",
        "amount": "54990.00",
        "feeAmount": "1500.00",
        "totalDebited": "56490.00",
        "status": "SUCCESS",
        "responseCode": "200",
        "failureReason": null,
        "failureCode": null,
        "referenceNumber": "SPOTIFY-PREM-20261225-0101",
        "retryCount": 0,
        "idempotencyKey": "subsync-m1-2026-12",
        "executedAt": "2026-12-25T05:15:02.000Z"
      }
    ],
    "meta": { "page": 1, "limit": 20, "total": 1, "totalPages": 1 }
  }
  ```

### 1.2 `GET /api/v1/transactions/:transactionId/receipt`
Itemized e-receipt for a single transaction owned by the customer.

- **Response (`200 OK`):** Same fields as `TransactionDTO` **plus**:
  - `accountType: string | null` (e.g. `"BNI TAPLUS MUDA"`)
  - `currency: string | null` (`"IDR"`)
  - `billingCycleDay: number | null` (e.g. `25`)
- **Errors:** `400 VALIDATION_ERROR`, `404 NOT_FOUND` (missing or belongs to another customer).

---

## 2. Status Badges & Copy Guidelines

| `status` | Meaning to customer | Suggested UI badge |
| :--- | :--- | :--- |
| `SUCCESS` | Paid & settled. Show `amount` + `feeAmount` = `totalDebited`. | Green — *Paid* |
| `PENDING` | Debit in progress. | Blue — *Processing* |
| `RETRY_QUEUE` | Partner gateway timed out; customer's reserved funds were **automatically refunded** and BNI Ops will retry. | Amber — *Retrying (No double charge)* |
| `FAILED` | Debit failed (show `failureReason`, e.g. `"Insufficient Balance"`). | Red — *Failed* |

---

## 3. Typed Transactions API (`src/api/transactions.api.ts`)

```ts
import { apiClient } from './client';
import { ApiPaginatedResponse, ApiSuccessResponse, PaginationMeta } from './errors';
import { BillerCategory } from './billers.api';

export type TransactionStatus = 'PENDING' | 'SUCCESS' | 'FAILED' | 'RETRY_QUEUE';

export interface TransactionDTO {
  transactionId: number;
  mandateId: number;
  accountId: number | null;
  accountNumber: string | null;
  billerId: number | null;
  billerCode: string | null;
  billerName: string | null;
  category: BillerCategory | null;
  customerRefNumber: string | null;
  amount: string;
  feeAmount: string;
  totalDebited: string;
  status: TransactionStatus;
  responseCode: string | null;
  failureReason: string | null;
  failureCode:
    | 'INSUFFICIENT_BALANCE'
    | 'ACCOUNT_NOT_ELIGIBLE'
    | 'PARTNER_TIMEOUT'
    | 'PARTNER_UNAVAILABLE'
    | 'PARTNER_REJECTED'
    | 'BILLER_IN_MAINTENANCE'
    | 'MAX_RETRY_EXCEEDED'
    | 'UNKNOWN'
    | null;
  referenceNumber: string;
  retryCount: number;
  idempotencyKey: string;
  executedAt: string;
}

export interface TransactionReceiptDTO extends TransactionDTO {
  accountType: string | null;
  currency: string | null;
  billingCycleDay: number | null;
}

export const transactionsApi = {
  async list(params?: {
    page?: number;
    limit?: number;
    status?: TransactionStatus;
    mandateId?: number;
    fromDate?: string;
    toDate?: string;
  }): Promise<{ items: TransactionDTO[]; meta: PaginationMeta }> {
    const res = await apiClient.get<ApiPaginatedResponse<TransactionDTO[]>>('/transactions', {
      params,
    });
    return { items: res.data.data, meta: res.data.meta };
  },

  async getReceipt(transactionId: number): Promise<TransactionReceiptDTO> {
    const res = await apiClient.get<ApiSuccessResponse<TransactionReceiptDTO>>(
      `/transactions/${transactionId}/receipt`
    );
    return res.data.data;
  },
};
```

---

**Next:** [`MOBILE_07_NOTIFICATIONS_AND_PUSH.md`](./MOBILE_07_NOTIFICATIONS_AND_PUSH.md)
