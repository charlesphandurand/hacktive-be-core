# FEATURE GUIDE: TRANSACTIONS, DIRECT DEBIT ENGINE & RETRY QUEUE (`TRANSACTIONS`)

> **Module:** `MOD-07: Operations & Retry Queue Management` + Core Direct Debit Engine (`MOD-06` charging)  
> **Feature IDs:** `FT-ACC-02`, `FT-SCH-02`, `FT-SCH-03`, `FT-OPS-01`, `FT-OPS-02`, `FT-OPS-03`  
> **Backlog IDs:** `PB-SCH-03`, `PB-OPS-01`, `PB-OPS-02`, `PB-OPS-03`  
> **Target Frontends:** `wondr by BNI` Mobile App (React Native) & `wondr SubSync Operations Portal` (React.js Web)

---

## 1. Feature Overview & Linked Requirements

The `transactions` module is the financial heart of `wondr SubSync`:
1. **Idempotency-Protected Direct Debit Execution (`FT-SCH-02`, `FT-SCH-03`):** Atomically verifies mandate eligibility, computes `total_debited = amount + bni_fee` using `decimal.js`, enforces pre-debit balance adequacy (`FT-ACC-02`), locks & debits the customer's `ACCOUNTS` row, invokes the partner Direct REST API with an `Idempotency-Key` header, and safely compensates balances if an outbound `504`/network timeout moves the transaction into `RETRY_QUEUE`.
2. **Customer Transaction History & E-Receipt (Mobile):** Customers view historical recurring debits and download/share itemized E-Receipts (`amount`, `feeAmount`, `totalDebited`, `responseCode`, `executedAt`).
3. **Real-Time Batch Execution Monitoring (`FT-OPS-01`):** `ADMIN_OPS` monitors daily counts of `PENDING`, `SUCCESS`, `FAILED`, `RETRY_QUEUE`, and SLA success rate (`%`).
4. **Failed Debits & Retry Queue Manager (`FT-OPS-02`):** `ADMIN_OPS` inspects queued/timed-out transactions and triggers manual batch or single-transaction retries (`retry_count + 1`).
5. **Customer Mandate & Dispute Audit Trail (`FT-OPS-03`):** `ADMIN_OPS` searches by `CIF_NUMBER` or `ACCOUNT_NUMBER` to inspect initial biometric verification proof (`biometric_token`, `created_at`), mandate states, and full debit logs to resolve disputes (`0%` dispute target).

---

## 2. Module File Structure

```text
src/transactions/
├── transactions.route.ts       # Customer history/receipt + Admin Ops batch/retry/audit routes
├── transactions.controller.ts  # Request extraction -> TransactionsService -> sendSuccess/sendPaginated
├── transactions.service.ts     # executeMandateDebit, retry engine, customer receipts, Ops monitoring & audit
└── transactions.model.ts       # TypeORM TransactionLogEntity, Zod schemas, Receipt/Batch/Audit DTOs
```

Dependencies:
- `AccountsService` (`debitAccountAtomic`, `creditAccountAtomic`, `checkBalanceAdequacy`)
- `BillersService` (`getBillerById`, Direct API inquiry)
- `NotificationsService` (`send` — persists customer `TRANSACTION` e-receipt/failure alerts and `OPERATIONS` retry-queue alerts for `ADMIN_OPS` in `NOTIFICATIONS`)
- `DirectApiClient` (`lib/direct-api-client.ts` with `Idempotency-Key` header & configurable timeout)
- `Money` (`decimal.js` for all arithmetic & totals)

---

## 3. Database Entities & Constraints Involved

### Table: `TRANSACTION_LOGS`
| Column | Oracle Type | Transformer / Constraint | Notes |
| :--- | :--- | :--- | :--- |
| `TRANSACTION_ID` | `NUMBER(10)` | `PK`, `IDENTITY` | Surrogate transaction ID |
| `MANDATE_ID` | `NUMBER(10)` | `FK -> SUBSCRIPTION_MANDATES(MANDATE_ID)` | Linked mandate |
| `AMOUNT` | `NUMBER(15, 2)` | `decimalTransformer`, `NOT NULL` | Principal bill amount |
| `FEE_AMOUNT` | `NUMBER(8, 2)` | `decimalTransformer`, `DEFAULT 0.00` | BNI admin fee snapshot (`bni_fee`) |
| `TOTAL_DEBITED` | `NUMBER(15, 2)` | `decimalTransformer`, `NOT NULL` | Exact `Money.add(amount, feeAmount)` |
| `STATUS` | `VARCHAR2(20)` | `CHECK (IN ('PENDING','SUCCESS','FAILED','RETRY_QUEUE'))` | Settlement state |
| `RESPONSE_CODE` | `VARCHAR2(10)` | `NULL` | Partner Direct API HTTP/status code (`200`, `400`, `504`) |
| `FAILURE_REASON` | `VARCHAR2(255)` | `NULL` | Failure message (`Insufficient Balance`, `Partner Timeout`, etc.) |
| `FAILURE_CODE` | `VARCHAR2(40)` | `NULL` | Closed enum (`INSUFFICIENT_BALANCE`, `ACCOUNT_NOT_ELIGIBLE`, `PARTNER_TIMEOUT`, `PARTNER_UNAVAILABLE`, `PARTNER_REJECTED`, `BILLER_IN_MAINTENANCE`, `MAX_RETRY_EXCEEDED`, `UNKNOWN`; `null` when `SUCCESS`/`PENDING`, `BE-10`) |
| `RETRY_COUNT` | `NUMBER(2)` | `DEFAULT 0` | Incrementing retry counter |
| `IDEMPOTENCY_KEY` | `VARCHAR2(64)` | `UNIQUE`, `NOT NULL` | Deduplication key (e.g., `subsync-m1-2026-12` or UUID) |
| `EXECUTED_AT` | `TIMESTAMP` | `DEFAULT SYSTIMESTAMP` | Execution timestamp |

---

## 4. API Endpoints Specification

### 4.1 Customer Routes (`/api/v1/transactions` — `authenticate` + `requireCustomer`)

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/api/v1/transactions` | Paginated transaction history for authenticated customer (`?status=&mandateId=&fromDate=&toDate=&page=&limit=`) |
| `GET` | `/api/v1/transactions/:transactionId/receipt` | Itemized E-Receipt for a transaction belonging to the authenticated customer |

#### `GET /api/v1/transactions/:transactionId/receipt` Response (`200 OK`)
```json
{
  "success": true,
  "message": "Transaction receipt retrieved",
  "data": {
    "transactionId": 101,
    "idempotencyKey": "subsync-m1-2026-12",
    "status": "SUCCESS",
    "billerName": "Spotify Premium",
    "billerCode": "SPOTIFY_PREM",
    "customerRefNumber": "dimas.aditya@gmail.com",
    "accountNumber": "0987654321",
    "amount": "54990.00",
    "feeAmount": "1500.00",
    "totalDebited": "56490.00",
    "currency": "IDR",
    "responseCode": "200",
    "failureReason": null,
    "failureCode": null,
    "referenceNumber": "SPOTIFY-PREM-20261225-0101",
    "executedAt": "2026-12-25T05:15:02.000Z"
  }
}
```

### 4.2 Admin Ops Routes (`/api/v1/admin/transactions` — `authenticate` + `requireAdminRole('ADMIN_OPS', 'SUPER_ADMIN')`)

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/api/v1/admin/transactions/batches/today` | Real-time Batch Monitoring SLA & status counts for today (`Asia/Jakarta`) (`FT-OPS-01`) |
| `GET` | `/api/v1/admin/transactions/retry-queue` | List transactions in `RETRY_QUEUE` (or `?status=FAILED`) with optional filters `reason` (`TIMEOUT` \| `BALANCE` \| `REFERENCE` \| `OTHER`), `billerId`, and `search` (`FT-OPS-02`) |
| `GET` | `/api/v1/admin/transactions/retry-queue/summary` | Aggregate `RETRY_QUEUE` counts by failure group (`TIMEOUT`, `BALANCE`, `REFERENCE`, `OTHER`), per biller, and `topTimeout` incident banner (`FT-OPS-02`) |
| `POST` | `/api/v1/admin/transactions/retry-queue` | Trigger batch execution of eligible `RETRY_QUEUE` items (`FT-OPS-02`) |
| `POST` | `/api/v1/admin/transactions/:transactionId/retry` | Manually retry a single `RETRY_QUEUE` or `FAILED` transaction (`FT-OPS-02`) |
| `GET` | `/api/v1/admin/transactions/audit` | Search customer mandate biometric proof & transaction audit trail by `cif` or `accountNumber` (`FT-OPS-03`) |

#### `GET /api/v1/admin/transactions/batches/today` Response (`200 OK`)
```json
{
  "success": true,
  "message": "Today batch execution summary retrieved",
  "data": {
    "businessDateWib": "2026-12-02",
    "counts": {
      "total": 250,
      "pending": 0,
      "success": 247,
      "failed": 1,
      "retryQueue": 2
    },
    "slaSuccessRatePercent": "98.80",
    "totalVolumeSettled": "45250000.00",
    "totalBniFeeCollected": "494000.00",
    "recentLogs": []
  }
}
```

#### `GET /api/v1/admin/transactions/retry-queue/summary` Response (`200 OK`)
- Failure groups are derived from `responseCode`: `TIMEOUT` (`504`, `503`), `BALANCE` (`422`), `REFERENCE` (`400`, `404`), and `OTHER` (everything else).
- Each item returned by `GET /api/v1/admin/transactions/retry-queue` also includes `customerName` and `failureGroup`.
```json
{
  "success": true,
  "message": "Retry queue summary retrieved",
  "data": {
    "total": 12,
    "byGroup": { "TIMEOUT": 8, "BALANCE": 2, "REFERENCE": 1, "OTHER": 1 },
    "billers": [{ "billerId": 3, "billerName": "PLN Pascabayar", "count": 8 }],
    "topTimeout": {
      "billerId": 3,
      "billerName": "PLN Pascabayar",
      "count": 8,
      "since": "2026-12-11T05:15:00.000Z"
    }
  }
}
```

#### `GET /api/v1/admin/transactions/audit?cif=CIF991001` Response (`200 OK`)
- **Query Params (Zod):** At least one of `cif` or `accountNumber` MUST be provided (`400 VALIDATION_ERROR` if both omitted).
- **Returns:** Customer profile (without `passwordHash`), linked accounts, all `SUBSCRIPTION_MANDATES` (including `biometricToken`, `isBiometricVerified`, `createdAt`), and chronological `TRANSACTION_LOGS` (`responseCode`, `failureReason`, `retryCount`, `idempotencyKey`, `executedAt`).

---

## 5. Core Direct Debit Engine (`executeMandateDebit`) — Atomic & Idempotent Flow

This service method is called by `SchedulerService` on Day-H and by the Retry Queue engine:

```text
[1] Idempotency Check
    ├─ Look up TRANSACTION_LOGS by idempotencyKey
    ├─ If status === 'SUCCESS': return existing record immediately (NO double-debit)
    └─ If status === 'PENDING': throw 409 TRANSACTION_IN_PROGRESS
        │
[2] Validate Mandate & Biller Eligibility
    ├─ Mandate must be 'ACTIVE' and isBiometricVerified === true
    ├─ Biller must be 'ACTIVE' (if 'MAINTENANCE', abort/skip without debit)
    └─ Determine amount: FIXED -> biller.fixedAmount; DYNAMIC -> directApiClient.inquiryBill()
        │
[3] Strict Money Calculation (decimal.js)
    ├─ feeAmount = biller.bniFee
    └─ totalDebited = Money.add(amount, feeAmount)
        │
[4] Phase A — Oracle Transaction: Lock, Adequacy Check, Reserve Debit & Insert PENDING
    ├─ QueryRunner.startTransaction()
    ├─ AccountsService.debitAccountAtomic(queryRunner, mandate.accountId, totalDebited)
    │     └─ If INSUFFICIENT_BALANCE: rollback lock, insert/commit TRANSACTION_LOGS with
    │        status='FAILED', failureReason='Insufficient Balance', responseCode='422'; return FAILED
    ├─ Insert (or update retry) TRANSACTION_LOGS with status='PENDING'
    └─ QueryRunner.commitTransaction()
        │
[5] Phase B — Outbound Direct API Charge (Outside DB Lock!)
    ├─ Call directApiClient.chargeBill(biller.endpointUrl, { idempotencyKey, customerRefNumber, amount })
    └─ Inspect result:
        ├─ 200 OK:
        │     Update TRANSACTION_LOGS -> status='SUCCESS', responseCode='200'
        │     Update SUBSCRIPTION_MANDATES -> lastDetectedAmount = amount
        │     Notify customer via NotificationsService.send (category='TRANSACTION', eventType='DEBIT_SUCCESS', dedupKey='tx:{id}:SUCCESS')
        ├─ 504 / Network Timeout / 5xx:
        │     Inside QueryRunner TX:
        │       AccountsService.creditAccountAtomic(queryRunner, mandate.accountId, totalDebited) // Refund reservation
        │       Update TRANSACTION_LOGS -> status='RETRY_QUEUE', responseCode='504', failureReason=...
        │     Notify active ADMIN_OPS via NotificationsService.send (category='OPERATIONS', eventType='RETRY_QUEUE_ALERT')
        └─ 4xx Business Rejection (e.g. 400 Invalid Subscriber):
              Inside QueryRunner TX:
                AccountsService.creditAccountAtomic(queryRunner, mandate.accountId, totalDebited) // Refund reservation
                Update TRANSACTION_LOGS -> status='FAILED', responseCode='400', failureReason=...
              Notify customer via NotificationsService.send (category='TRANSACTION', eventType='DEBIT_FAILED', dedupKey='tx:{id}:FAILED')
```

> [!IMPORTANT]
> **Why Phase A + Phase B?** Holding an Oracle `SELECT ... FOR UPDATE` row lock across a slow external HTTP call causes lock contention (`ORA-00054`). Separating Phase A (fast DB debit + `PENDING` log) from Phase B (outbound HTTP + compensation refund on failure/timeout) guarantees: (a) `BALANCE >= 0` is strictly enforced, (b) customers are never charged for `504` timeouts while sitting in `RETRY_QUEUE`, and (c) retry cleanly re-checks & re-debits with the **same** `idempotencyKey`!

### Retry Guardrails
- `MAX_RETRY_COUNT = 3`: If a `RETRY_QUEUE` transaction reaches `retryCount >= 3` and still fails, transition it to `FAILED` (`failureReason: 'Max retry attempts exceeded'`).
- On manual retry (`POST /retry-queue` or `POST /:transactionId/retry`), increment `retryCount = retryCount + 1`, re-acquire `debitAccountAtomic`, call Direct API with the **same** `idempotencyKey` (ensuring partner deduplication), and settle or refund accordingly.

---

## 6. Frontend Connection Guide

### Mobile App (`wondr by BNI` - React Native)
- **Transaction History & E-Receipt:** Call `GET /api/v1/transactions?page=1&limit=20`. Tapping an item fetches `GET /api/v1/transactions/:id/receipt` to render a shareable receipt card (`amount`, `feeAmount`, `totalDebited`).

### Web Admin Portal (`wondr SubSync Operations Portal` - React.js)
- **Batch Monitor Screen (`PB-OPS-01`):** Poll `GET /api/v1/admin/transactions/batches/today` (e.g., every 10–15 seconds during batch window) to render live progress bars (`success`, `failed`, `retryQueue`, `slaSuccessRatePercent`).
- **Retry Queue Screen (`PB-OPS-02`):** Display `GET /api/v1/admin/transactions/retry-queue` and provide a **"Trigger Retry Queue"** button (`POST /api/v1/admin/transactions/retry-queue`) plus per-row retry action.
- **Dispute Audit Search (`PB-OPS-03`):** Search bar sending `GET /api/v1/admin/transactions/audit?cif=...` or `?accountNumber=...` displaying initial biometric verification timestamp & token hash alongside transaction response codes.

---

## 7. How to Test (`Jest` + `Supertest`)

### Test Files
- `test/unit/transactions.service.test.ts` — `decimal.js` `totalDebited`, idempotency short-circuit, insufficient balance `FAILED`, `504` timeout -> refund + `RETRY_QUEUE`, max retry cap.
- `test/integration/transactions.integration.test.ts` — Customer history/receipts, Ops batch monitor, Retry Queue trigger, CIF audit trail, RBAC (`ADMIN_BIZ` blocked from `ADMIN_OPS` retry/audit if restricted).

### Required Test Case Matrix

| Test ID | Traces To | Scenario | Expected Outcome |
| :--- | :--- | :--- | :--- |
| `TC-TX-01` | `FT-SCH-02`, `FT-ACC-02` | Execute debit for `Spotify` (`54990.00` + `1500.00`) with sufficient balance (`8500000.00`) | `SUCCESS`, balance becomes `"8443510.00"`, `totalDebited: "56490.00"`, `responseCode: "200"` |
| `TC-TX-02` | `FT-ACC-02` | Execute debit when `balance = "50000.00"` < `totalDebited = "56490.00"` | `FAILED`, `failureReason: "Insufficient Balance"`, balance remains `"50000.00"` |
| `TC-TX-03` | `FT-SCH-03` | Re-run `executeMandateDebit` with an `idempotencyKey` that already has `SUCCESS` | Returns existing `SUCCESS` log without calling Direct API or deducting balance a second time |
| `TC-TX-04` | `FT-SCH-03`, `FT-OPS-02` | Direct API returns `504` timeout on initial debit | Account balance refunded to original amount; `TRANSACTION_LOGS.status = 'RETRY_QUEUE'`, `responseCode = '504'` |
| `TC-TX-05` | `FT-OPS-02` | `ADMIN_OPS` triggers `POST /api/v1/admin/transactions/retry-queue` after partner recovers (`200`) | `RETRY_QUEUE` item re-debits account, `retryCount` becomes `1`, `status` becomes `SUCCESS` |
| `TC-TX-06` | `FT-OPS-01` | `ADMIN_OPS` calls `GET /api/v1/admin/transactions/batches/today` | `200 OK`, accurate `counts`, `slaSuccessRatePercent`, and `totalBniFeeCollected` string |
| `TC-TX-07` | `FT-OPS-03` | `ADMIN_OPS` searches `GET /api/v1/admin/transactions/audit?cif=CIF991001` | `200 OK`, returns Dimas's mandates with `biometricToken` proof and transaction logs |
| `TC-TX-08` | Security | Customer A requests Customer B's `GET /api/v1/transactions/:id/receipt`; Customer calls `/admin/transactions/*` | `404` for cross-customer receipt; `403 FORBIDDEN` for admin routes |
