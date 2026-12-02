# FEATURE GUIDE: ACCOUNTS & BALANCE INQUIRY (`ACCOUNTS`)

> **Module:** `MOD-02: Account & Balance Inquiry`  
> **Feature IDs:** `FT-ACC-01`, `FT-ACC-02`  
> **Backlog IDs:** `PB-ACC-01`, `PB-ACC-02`, `PB-ACC-03`  
> **Target Frontends:** `wondr by BNI` Mobile App (React Native) & Internal Backend Services (`TransactionsService`, `SchedulerService`)

---

## 1. Feature Overview & Linked Requirements

The `accounts` module provides:
1. **Customer Account & Real-Time Balance Inquiry (`FT-ACC-01`):** Allows logged-in mobile customers to view their operational BNI savings accounts (`BNI TAPLUS`, `BNI TAPLUS MUDA`, `BNI TAPLUS BISNIS`) and live balances when selecting a funding source for auto-debit mandates.
2. **Pre-Debit Balance Adequacy Check & Atomic Debit (`FT-ACC-02`):** Exposes strict `decimal.js`-backed service methods used by `TransactionsService` and `SchedulerService` to verify `balance >= total_debited` and execute pessimistic-locked atomic balance deductions without ever producing negative balances (`chk_accounts_balance`).

---

## 2. Module File Structure

```text
src/accounts/
├── accounts.route.ts       # /api/v1/accounts routes (CUSTOMER only)
├── accounts.controller.ts  # HTTP handler -> AccountsService -> sendSuccess()
├── accounts.service.ts     # Account listing, ownership verification, balance check, atomic debit/refund
└── accounts.model.ts       # TypeORM AccountEntity, Zod schemas, AccountResponseDTO
```

---

## 3. Database Entities & Constraints Involved

### Table: `ACCOUNTS`
| Column | Oracle Type | Transformer / Constraint | Notes |
| :--- | :--- | :--- | :--- |
| `ACCOUNT_ID` | `NUMBER(10)` | `PK`, `IDENTITY` | Internal surrogate ID |
| `USER_ID` | `NUMBER(10)` | `FK -> USERS(USER_ID)` | Owner customer ID |
| `ACCOUNT_NUMBER` | `VARCHAR2(20)` | `UNIQUE`, `NOT NULL` | 10-digit BNI account number |
| `ACCOUNT_TYPE` | `VARCHAR2(30)` | `DEFAULT 'TAPLUS'` | Product label |
| `BALANCE` | `NUMBER(15, 2)` | `decimalTransformer`, `CHECK (balance >= 0)` | Current real balance in IDR |
| `CURRENCY` | `VARCHAR2(3)` | `DEFAULT 'IDR'` | Currency code |
| `STATUS` | `VARCHAR2(15)` | `CHECK (status IN ('ACTIVE', 'DORMANT', 'BLOCKED'))` | Only `ACTIVE` accounts can fund mandates/debits |
| `CREATED_AT` | `TIMESTAMP` | `DEFAULT SYSTIMESTAMP` | Creation timestamp |

---

## 4. API Endpoints Specification

Base Prefix: `/api/v1/accounts` (All endpoints require `authenticate` + `requireCustomer`)

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/me` | `CUSTOMER` | List all operational BNI accounts owned by the authenticated customer |
| `GET` | `/:accountId` | `CUSTOMER` | Get single account detail (verifies ownership `account.userId === req.auth.sub`) |

### 4.1 `GET /api/v1/accounts/me`
- **Optional Query Params (Zod):**
  ```ts
  z.object({
    status: z.enum(['ACTIVE', 'DORMANT', 'BLOCKED']).optional(),
  })
  ```
- **Success Response (`200 OK`):**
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
- **Money Format Rule:** `balance` MUST be serialized via `Money.toFixed2(account.balance)` as a 2-decimal string.

### 4.2 `GET /api/v1/accounts/:accountId`
- **Params (Zod):** `{ accountId: z.coerce.number().int().positive() }`
- **Success Response (`200 OK`):** Single `AccountResponseDTO` object.
- **Errors:**
  - `404 ACCOUNT_NOT_FOUND`: Account ID does not exist OR belongs to a different `userId` (do not leak another customer's existence; or return `403` / `404` consistently — recommended `404` for non-owned IDs).

---

## 5. Business Rules & Internal Service Contracts

### 5.1 Pre-Debit Balance Adequacy Check (`FT-ACC-02`)
Signature exposed by `AccountsService`:
```ts
async checkBalanceAdequacy(
  accountId: number,
  requiredAmount: Decimal
): Promise<{ adequate: boolean; currentBalance: Decimal; accountStatus: string }>
```
Rules:
1. Validate `Money.isPositive(requiredAmount)` (throw `400 INVALID_MONEY_VALUE` if `<= 0`).
2. Fetch account by `accountId`. If missing, throw `404 ACCOUNT_NOT_FOUND`.
3. If `account.status !== 'ACTIVE'`, return `{ adequate: false, currentBalance, accountStatus }` (or throw `ACCOUNT_NOT_ACTIVE` depending on caller context; scheduler records `FAILED` with reason `Account status is DORMANT/BLOCKED`).
4. Compare strictly using `Money.gte(account.balance, requiredAmount)`.

### 5.2 Atomic Pessimistic-Locked Debit (`debitAccountAtomic`)
Signature exposed by `AccountsService`:
```ts
async debitAccountAtomic(
  queryRunner: QueryRunner,
  accountId: number,
  totalDebited: Decimal
): Promise<{ previousBalance: Decimal; newBalance: Decimal }>
```
Execution steps inside caller's active `QueryRunner` transaction:
1. Lock row in Oracle 23ai:
   ```ts
   const account = await queryRunner.manager
     .createQueryBuilder(AccountEntity, 'a')
     .setLock('pessimistic_write')
     .where('a.accountId = :accountId', { accountId })
     .getOne();
   ```
   *(Compiles to `SELECT ... FROM ACCOUNTS a WHERE a.ACCOUNT_ID = :accountId FOR UPDATE`.)*
2. Verify `account` exists and `account.status === 'ACTIVE'`; otherwise throw `AppError('ACCOUNT_NOT_ELIGIBLE', 409)`.
3. Verify `Money.gte(account.balance, totalDebited)`. If false, throw `AppError('INSUFFICIENT_BALANCE', 422)` (caller records `FAILED` with `failureReason = 'Insufficient Balance'`).
4. Compute `newBalance = Money.sub(account.balance, totalDebited)` via `decimal.js`.
5. Persist `account.balance = newBalance` via `queryRunner.manager.save(account)` (or parameterized `UPDATE` setting fixed 2-decimal string).
6. Return `{ previousBalance, newBalance }`.

### 5.3 Atomic Compensation / Refund (`creditAccountAtomic`)
Used strictly if a Direct API call times out (`504`) after reservation/debit and the transaction moves to `RETRY_QUEUE` (see `TRANSACTIONS.md`):
1. Lock row with `pessimistic_write`.
2. Compute `newBalance = Money.add(account.balance, refundAmount)`.
3. Save inside `QueryRunner` transaction.

### 5.4 Mandate Funding Source Eligibility
When `SubscriptionsService` creates a mandate:
- Verify `account.userId === userId` and `account.status === 'ACTIVE'`. Reject `DORMANT` or `BLOCKED` accounts with `422 ACCOUNT_NOT_ACTIVE`.

---

## 6. Frontend Connection Guide

### Mobile App (`wondr by BNI` - React Native)
- **Account Selection Dropdown (`PB-ACC-02`):** On the SubSync mandate registration screen, call `GET /api/v1/accounts/me?status=ACTIVE`.
- **Display Formatting:** Parse `"8500000.00"` with a safe decimal formatter (`Rp 8.500.000`) and compare against `estimatedTotal = fixedAmount + bniFee` cleanly on the UI to warn users early if balance is low.
- **Masking:** Optionally mask account number in UI summary cards (`•••• 4321`) while sending numeric `accountId` in `POST /api/v1/subscriptions`.

---

## 7. How to Test (`Jest` + `Supertest`)

### Test Files
- `test/unit/accounts.service.test.ts` — Decimal adequacy checks, boundary equality (`balance === totalDebited`), DORMANT/BLOCKED rejection, atomic debit/credit math.
- `test/integration/accounts.integration.test.ts` — HTTP endpoints, ownership isolation, precision serialization.

### Required Test Case Matrix

| Test ID | Traces To | Scenario | Expected Outcome |
| :--- | :--- | :--- | :--- |
| `TC-ACC-01` | `FT-ACC-01` | Authenticated customer (`Dimas`) calls `GET /api/v1/accounts/me` | `200 OK`, returns array containing account `0987654321` with `balance: "8500000.00"` (string) and `currency: "IDR"` |
| `TC-ACC-02` | `FT-ACC-01` | Unauthenticated request or Admin token calls `GET /api/v1/accounts/me` | `401 UNAUTHORIZED` (no token) / `403 FORBIDDEN` (admin token) |
| `TC-ACC-03` | `FT-ACC-01` | Customer (`Dimas`) requests `GET /api/v1/accounts/:id` belonging to `Ratna` | `404 ACCOUNT_NOT_FOUND` (cross-customer isolation enforced) |
| `TC-ACC-04` | `FT-ACC-02` | `checkBalanceAdequacy` when `balance = "56490.00"` and `required = "56490.00"` (exact match) | Returns `adequate: true` |
| `TC-ACC-05` | `FT-ACC-02` | `checkBalanceAdequacy` when `balance = "56489.99"` and `required = "56490.00"` (0.01 short) | Returns `adequate: false` (verifies `decimal.js` precision) |
| `TC-ACC-06` | `FT-ACC-02` | `debitAccountAtomic` on `DORMANT` or `BLOCKED` account | Throws `ACCOUNT_NOT_ELIGIBLE`, balance unchanged |
| `TC-ACC-07` | `FT-ACC-02` | Concurrent `debitAccountAtomic` calls exceeding total balance | Only one succeeds; second fails with `INSUFFICIENT_BALANCE`, `BALANCE >= 0` preserved |
