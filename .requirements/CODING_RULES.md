# CODING RULES & ARCHITECTURE GUIDE

> **Initiative:** wondr SubSync (Smart Recurring & Subscription Hub)  
> **Service:** `core-be` (Backend REST API & Batch Scheduler)  
> **Target Consumers:** `wondr by BNI` Mobile App (React Native) & `wondr SubSync Operations Portal` (React.js Web)  
> **Audience:** AI Coding Agents & Backend Engineers

---

## 1. Purpose & Non-Negotiable Principles

This document defines the exact technology stack, modular directory architecture, 4-layer code flow, strict monetary safety rules, Oracle Database 23ai / TypeORM conventions, frontend integration contracts, and testing standards for `core-be`.

Every AI agent generating or modifying backend code MUST strictly follow these rules:
1. **Modular by Feature:** Each business domain lives in `src/<feature>/` with strictly separated `route`, `controller`, `service`, and `model` files.
2. **Strict Money Safety:** Native JavaScript `number` arithmetic (`+`, `-`, `*`, `/`, `parseFloat`, `Number()`) is **FORBIDDEN** for any monetary amount, fee, balance, threshold, or aggregation. Use `decimal.js` via `lib/money.ts` everywhere.
3. **Oracle 23ai Native Alignment:** TypeORM `synchronize` MUST ALWAYS be `false`. Schema changes go exclusively through SQL/TypeORM migrations in `/db/migrations/`. All Oracle table/column identifiers in entities must be explicit UPPERCASE.
4. **Domain Isolation:** Mobile customers (`USERS`) and internal BNI web admins (`ADMIN_USERS`) are strictly isolated at the database, JWT claim (`actorType`), and middleware levels.
5. **No Silent Financial Errors:** Balance deductions must be atomic (`QueryRunner` + `SELECT ... FOR UPDATE`), guarded (`balance >= total_debited`), and idempotent (`idempotency_key`).
6. **Postman Collection Parity:** After creating or updating any feature's test suite, the agent MUST create or update the Postman Collection (`postman/wondr-subsync.postman_collection.json`) and environment template (`postman/wondr-subsync.postman_environment.json`) so manual QA and frontend integration stay 100% synchronized.

---

## 2. Approved Tech Stack

| Layer / Concern | Technology / Package | Version | Purpose & Mandate |
| :--- | :--- | :--- | :--- |
| **Runtime** | Node.js | 20 LTS+ | JavaScript runtime |
| **Language** | TypeScript | 5.x | `strict: true`, `experimentalDecorators: true`, `emitDecoratorMetadata: true` |
| **Web Framework** | `express` | 4.x / 5.x | REST API routing and middleware pipeline |
| **ORM** | `typeorm` | 0.3.x | Entity mapping, query builder, `QueryRunner` transactions |
| **DB Driver** | `oracledb` | 6.x | **Thin Mode** (no Oracle Instant Client required) targeting **Oracle Database Free `23.26.4.0-lite`** (`23ai`) |
| **Money Safety** | `decimal.js` | 10.x | Arbitrary-precision decimal math (`precision: 20`, `ROUND_HALF_UP`) |
| **Validation** | `zod` | 3.x | Request body, query, param validation & strict money input regex |
| **Auth / Crypto** | `jsonwebtoken`, `bcryptjs`, Node `crypto` | Latest | JWT (15m access / 7d customer / 1d admin), BCrypt (cost 10-12), SHA-256, RSA-2048/ECDSA-P256 |
| **HTTP Client** | `axios` | 1.x | Direct REST API adapter to external biller endpoints + timeout handling |
| **Scheduler** | `node-cron` | 3.x | Daily WIB (`Asia/Jakarta`) cron jobs (`SCHEDULER_ENABLED=true`) |
| **Security** | `helmet`, `cors` | Latest | HTTP security headers and strict origin allowlist for React.js Web Admin |
| **Testing** | `jest`, `ts-jest`, `supertest` | Latest | Unit tests and HTTP integration tests |
| **Types** | `@types/express`, `@types/jsonwebtoken`, `@types/bcryptjs`, `@types/jest`, `@types/supertest`, `@types/cors`, `@types/node` | Latest | Strict TypeScript type checking |

---

## 3. Modular Directory Structure

```text
core-be/
├── .requirements/                # Agent AI guide Markdown files (this directory)
├── postman/                      # Exported Postman Collection v2.1 & environment template
│   ├── wondr-subsync.postman_collection.json
│   └── wondr-subsync.postman_environment.json
├── db/                           # Global database configuration, migrations, seeds
│   ├── data-source.ts            # TypeORM DataSource (Oracle 23ai Thin Mode)
│   ├── migrations/               # Ordered Oracle 23 DDL TypeORM migrations
│   └── seeds/                    # Idempotent seed script (Dimas, Ratna, Budi, Sari, Billers, etc.)
├── lib/                          # Shared utilities, adapters, and cross-cutting middleware
│   ├── money.ts                  # Strict decimal.js Money wrapper (ONLY allowed place to import decimal.js directly if preferred, or re-exported)
│   ├── crypto.ts                 # BCrypt, SHA-256, RSA/ECDSA biometric signature verifier, challenge nonce store
│   ├── jwt.ts                    # Access & Refresh JWT sign/verify utilities
│   ├── oracle-transformers.ts    # TypeORM ValueTransformers: NUMBER(p,s) <-> Decimal, CHAR(1) 'Y'/'N' <-> boolean
│   ├── direct-api-client.ts      # Direct REST API HTTP client (inquiry & charge + Idempotency-Key + mock mode)
│   ├── push-notifier.ts          # Expo Push Service adapter (Android FCM / iOS APNs) + mock logger
│   ├── errors.ts                 # Typed AppError classes & standardized error codes
│   ├── response.ts               # Standard API JSON envelope helpers (sendSuccess, sendPaginated)
│   ├── logger.ts                 # Structured JSON logger with PII/secret redaction
│   └── middleware/
│       ├── authenticate.ts       # Verifies Bearer JWT and sets req.auth ({ sub, actorType, role, jti })
│       ├── authorize.ts          # Enforces actorType ('CUSTOMER' vs 'ADMIN') & Admin RBAC roles
│       ├── validate.ts           # Validates req.body / req.query / req.params via Zod schemas
│       └── error-handler.ts      # Global Express error middleware (maps AppError, ZodError, Oracle ORA-*)
├── src/
│   ├── app.ts                    # Express app factory (exported WITHOUT .listen() for Supertest)
│   ├── server.ts                 # Entry point: init DataSource, start HTTP server, start cron if enabled
│   ├── routes.ts                 # Root /api/v1 router mounting all 8 feature routers
│   ├── auth/
│   │   ├── auth.route.ts
│   │   ├── auth.controller.ts
│   │   ├── auth.service.ts
│   │   └── auth.model.ts
│   ├── accounts/
│   │   ├── accounts.route.ts
│   │   ├── accounts.controller.ts
│   │   ├── accounts.service.ts
│   │   └── accounts.model.ts
│   ├── billers/
│   │   ├── billers.route.ts
│   │   ├── billers.controller.ts
│   │   ├── billers.service.ts
│   │   └── billers.model.ts
│   ├── subscriptions/
│   │   ├── subscriptions.route.ts
│   │   ├── subscriptions.controller.ts
│   │   ├── subscriptions.service.ts
│   │   └── subscriptions.model.ts
│   ├── notifications/
│   │   ├── notifications.route.ts
│   │   ├── notifications.controller.ts
│   │   ├── notifications.service.ts
│   │   └── notifications.model.ts
│   ├── transactions/
│   │   ├── transactions.route.ts
│   │   ├── transactions.controller.ts
│   │   ├── transactions.service.ts
│   │   └── transactions.model.ts
│   ├── scheduler/
│   │   ├── scheduler.route.ts
│   │   ├── scheduler.controller.ts
│   │   ├── scheduler.service.ts
│   │   └── scheduler.model.ts
│   └── analytics/
│       ├── analytics.route.ts
│       ├── analytics.controller.ts
│       ├── analytics.service.ts
│       └── analytics.model.ts
└── test/
    ├── setup.ts                  # Jest global/per-test setup, disables cron, configures test env
    ├── helpers/                  # Test data factories, JWT token builders, Direct API mocks
    ├── unit/                     # Pure unit tests (money, crypto, service logic with mocked repos)
    └── integration/              # Supertest HTTP integration tests per feature
```

---

## 4. Strict 4-Layer Code Flow (`Route -> Controller -> Service -> Model`)

Every feature module inside `src/<feature>/` MUST follow this unidirectional dependency flow:

```text
HTTP Request
   │
   ▼
[1] <feature>.route.ts        (URL path, authenticate, authorize, validate(zodSchema), async wrapper)
   │
   ▼
[2] <feature>.controller.ts   (Extract req params/query/body/auth -> call Service -> sendSuccess())
   │
   ▼
[3] <feature>.service.ts      (Business rules, Money/Decimal math, QueryRunner TX, cross-service & adapter calls)
   │
   ▼
[4] <feature>.model.ts        (TypeORM @Entity classes, Zod validation schemas, TypeScript DTO interfaces)
```

### Layer Responsibilities & Anti-Patterns

#### 4.1 `<feature>.route.ts`
- **DO:** Define Express `Router()`, attach `authenticate`, `authorize(...)`, and `validate(...)` middlewares, and bind controller methods.
- **DO NOT:** Write inline business logic, database queries, or try/catch boilerplate that swallows errors (use an `asyncHandler` wrapper or Express 5 native async rejection forwarding).

```ts
// Example: src/accounts/accounts.route.ts
import { Router } from 'express';
import { authenticate } from '../../lib/middleware/authenticate';
import { requireCustomer } from '../../lib/middleware/authorize';
import { validate } from '../../lib/middleware/validate';
import { AccountsController } from './accounts.controller';
import { accountIdParamSchema } from './accounts.model';

const router = Router();
const controller = new AccountsController();

router.use(authenticate, requireCustomer);
router.get('/me', controller.getMyAccounts);
router.get('/:accountId', validate({ params: accountIdParamSchema }), controller.getAccountById);

export default router;
```

#### 4.2 `<feature>.controller.ts`
- **DO:** Extract validated inputs and `req.auth`, invoke the service method, and return formatted output via `sendSuccess` / `sendPaginated`.
- **DO NOT:** Access `AppDataSource` or TypeORM repositories directly. Do NOT perform `decimal.js` arithmetic or business validation inside controllers.

```ts
// Example: src/accounts/accounts.controller.ts
import { Request, Response } from 'express';
import { sendSuccess } from '../../lib/response';
import { AccountsService } from './accounts.service';

export class AccountsController {
  constructor(private readonly accountsService = new AccountsService()) {}

  getMyAccounts = async (req: Request, res: Response): Promise<void> => {
    const accounts = await this.accountsService.listCustomerAccounts(req.auth!.sub);
    sendSuccess(res, 200, 'Customer accounts retrieved', accounts);
  };
}
```

#### 4.3 `<feature>.service.ts`
- **DO:** Contain all business rules, authorization ownership checks (`entity.userId === userId`), `Money` (`decimal.js`) math, TypeORM repository queries, `QueryRunner` transaction boundaries, and external adapter calls (`direct-api-client`, `push-notifier`).
- **DO NOT:** Read Express `Request` or write to Express `Response`. Services accept plain TypeScript parameters/DTOs and return plain DTOs or throw typed `AppError` subclasses.
- **Cross-Feature Communication:** Services MAY import other feature services (e.g., `TransactionsService` calls `AccountsService.debitAccountAtomic(...)` and `BillersService.getBillerById(...)`) rather than duplicating queries across features. Avoid circular dependencies by keeping lower-level services (`AuthService`, `AccountsService`, `BillersService`) independent of `TransactionsService` and `SchedulerService`.

#### 4.4 `<feature>.model.ts`
- **DO:** Define TypeORM `@Entity('TABLE_NAME')` models matching Oracle DDL exactly, Zod request schemas, and request/response DTO interfaces.
- **DO NOT:** Put Express handlers or side-effecting service logic in `.model.ts`.

---

## 5. Strict Money Processing Rules (`decimal.js`)

Financial accuracy is mandatory. JavaScript IEEE-754 `number` suffers from binary floating-point rounding bugs (e.g., `0.1 + 0.2 === 0.30000000000000004`).

### 5.1 Mandatory `/lib/money.ts` Wrapper Specification
Configure `Decimal` once in `lib/money.ts`:
```ts
import Decimal from 'decimal.js';

Decimal.set({
  precision: 20,
  rounding: Decimal.ROUND_HALF_UP,
  toExpNeg: -9,
  toExpPos: 20,
});
```
Required helper API in `lib/money.ts`:
- `Money.from(value: Decimal.Value): Decimal` — Validates non-null, finite number/numeric string; throws `AppError('INVALID_MONEY_VALUE', 400)` on `NaN`, `Infinity`, or malformed string.
- `Money.add(a, b): Decimal`
- `Money.sub(a, b): Decimal`
- `Money.mul(a, b): Decimal`
- `Money.div(a, b): Decimal`
- `Money.gte(a, b): boolean`, `Money.gt(a, b): boolean`, `Money.lt(a, b): boolean`, `Money.eq(a, b): boolean`
- `Money.isPositive(a): boolean` (`> 0`), `Money.isNonNegative(a): boolean` (`>= 0`)
- `Money.toFixed2(value): string` — Returns `"54990.00"` (2 decimal places, `ROUND_HALF_UP`) for JSON responses and Oracle bind strings.
- `Money.sum(values: Decimal.Value[]): Decimal` — Reduces a list safely starting from `new Decimal(0)`.
- `Money.percentIncrease(previous, current): Decimal` — Computes `((current - previous) / previous) * 100` when `previous > 0`.

### 5.2 Absolute Money Rules
1. **NO native JS math on money:** Never write `balance - totalDebited`, `amount + bniFee`, `amount * 1.2`, `parseFloat(row.balance)`, or `Number(fee)`.
2. **Database Mapping:** All `NUMBER(15, 2)` and `NUMBER(8, 2)` columns (`balance`, `fixed_amount`, `bni_fee`, `merchant_fee`, `last_detected_amount`, `amount`, `fee_amount`, `total_debited`) MUST use `decimalTransformer` in TypeORM so they materialize as `Decimal` instances in TypeScript (never JS `number`).
3. **API JSON Serialization:** Always serialize monetary values in JSON responses as fixed 2-decimal strings (`"54990.00"`, `"1500.00"`, `"8500000.00"`), paired with `"currency": "IDR"` where appropriate. Both React Native and React.js frontends receive exact strings and format them for display (`Intl.NumberFormat('id-ID')` / `Decimal`).
4. **Input Validation:** Zod schemas accepting monetary inputs (`fixedAmount`, `bniFee`, `merchantFee`, `amount`) MUST accept either a canonical numeric string matching `/^\d+(\.\d{1,2})?$/` or a finite safe non-negative number, immediately parse via `Money.from()`, and reject negative numbers or >2 decimal places with `400 Bad Request`.

---

## 6. Oracle Database 23ai & TypeORM Rules

### 6.1 Connection & Thin Mode (`/db/data-source.ts`)
- Use `oracledb` 6.x **Thin Mode** (default in `oracledb` v6 — do NOT call `oracledb.initOracleClient()` unless explicitly configured via `ORACLE_CLIENT_LIB_DIR` for Thick Mode).
- Set `oracledb.fetchAsString = [oracledb.NUMBER]` OR rely on TypeORM column transformers reading string/numeric representations safely so large `NUMBER(15,2)` values never lose precision.
- **NEVER** set `synchronize: true`. Always `synchronize: false`.
- **NEVER** enable `dropSchema: true` outside an isolated test teardown explicitly gated by `NODE_ENV === 'test'`.

### 6.2 Entity & Identifier Conventions
1. **Explicit UPPERCASE names:** Oracle stores unquoted identifiers in UPPERCASE. Always specify `@Entity('SUBSCRIPTION_MANDATES')` and `@Column({ name: 'BILLING_CYCLE_DAY', ... })`.
2. **Identity Primary Keys:** Oracle 23ai uses `NUMBER(10) GENERATED ALWAYS AS IDENTITY PRIMARY KEY`. In TypeORM:
   ```ts
   @PrimaryGeneratedColumn({ name: 'USER_ID', type: 'number' })
   userId!: number;
   ```
3. **Boolean Flags (`CHAR(1)`):** Oracle has no native boolean column in the SRD; it uses `CHAR(1)` `'Y'`/`'N'` with `CHECK (col IN ('Y', 'N'))`. Use `oracleBooleanTransformer`:
   ```ts
   export const oracleBooleanTransformer: ValueTransformer = {
     to: (value?: boolean | null): 'Y' | 'N' | null =>
       value === undefined || value === null ? null : value ? 'Y' : 'N',
     from: (value?: string | null): boolean => value === 'Y',
   };
   ```
4. **Timestamps:** Use `TIMESTAMP` in Oracle (`created_at TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL`). Return ISO-8601 UTC strings (`2026-12-02T05:00:00.000Z`) in API JSON responses, while evaluating business dates (`billing_cycle_day`, `SYSDATE`) in `Asia/Jakarta` (WIB, UTC+7).

### 6.3 Transactions & Pessimistic Locking
Any operation modifying balances or recording debits MUST use TypeORM `QueryRunner`:
```ts
const queryRunner = AppDataSource.createQueryRunner();
await queryRunner.connect();
await queryRunner.startTransaction();
try {
  // 1. Acquire row lock on ACCOUNTS:
  // queryRunner.manager.createQueryBuilder(AccountEntity, 'a')
  //   .setLock('pessimistic_write')
  //   .where('a.accountId = :accountId', { accountId })
  //   .getOne()
  // 2. Validate balance >= totalDebited with Money.gte()
  // 3. Persist updated balance & transaction log
  await queryRunner.commitTransaction();
} catch (err) {
  await queryRunner.rollbackTransaction();
  throw err;
} finally {
  await queryRunner.release();
}
```

### 6.4 Oracle Error Code Mapping (`lib/middleware/error-handler.ts`)
Map Oracle driver errors cleanly to HTTP status codes without leaking SQL statements or internal schema details:
- `ORA-00001` (Unique constraint violated, e.g. `uq_user_biller_ref`, `email`, `biller_code`, `idempotency_key`) → `409 Conflict`
- `ORA-02291` (Parent key not found / FK error) → `404 Not Found` or `400 Bad Request`
- `ORA-02292` (Child record found on delete) → `409 Conflict`
- `ORA-02290` (Check constraint violated, e.g. `chk_accounts_balance`, `chk_notif_days`) → `400 Bad Request`
- `ORA-00054` (Resource busy / lock wait timeout) → `409 Conflict` / `503 Service Unavailable`

---

## 7. Security & Authentication Rules

1. **Strict Customer vs Admin Isolation:**
   - `USERS` authenticate only via `/api/v1/auth/customer/*` and receive JWTs with `actorType: 'CUSTOMER'`.
   - `ADMIN_USERS` authenticate only via `/api/v1/auth/admin/*` and receive JWTs with `actorType: 'ADMIN'` and `role: 'ADMIN_OPS' | 'ADMIN_BIZ' | 'SUPER_ADMIN'`.
   - Customer routes MUST apply `requireCustomer` (rejects `ADMIN` tokens with `403 FORBIDDEN`).
   - Admin routes MUST apply `requireAdminRole(...)` (rejects `CUSTOMER` tokens and unauthorized admin roles with `403 FORBIDDEN`).
2. **Token Lifetimes & Storage:**
   - Access Token: JWT signed with `JWT_ACCESS_SECRET`, TTL `15m`.
   - Refresh Token: JWT/opaque secret signed with `JWT_REFRESH_SECRET`, TTL `7d` (Customer) / `1d` (Admin). Store **only** its SHA-256 hash in `REFRESH_TOKENS.TOKEN_HASH`.
   - Enforce rotation on `/api/v1/auth/refresh`: revoke old token (`IS_REVOKED = 'Y'`), issue new pair. If a revoked token is reused, return `401 TOKEN_REVOKED` and optionally revoke active family tokens.
3. **Biometric Verification:**
   - **Never** store raw fingerprint/FaceID data. Store only the device's asymmetric public key (RSA-2048 or ECDSA P-256 SPKI PEM/Base64) in `USER_BIOMETRICS`.
   - Mandate registration requires a signed cryptographic challenge or verified biometric assertion, producing a SHA-256 `biometric_token` persisted on `SUBSCRIPTION_MANDATES`.
4. **Password Hashing:** `bcryptjs` with cost factor `>= 10` (`12` recommended in production, `10` acceptable for fast test fixtures). Never return `passwordHash` in any DTO or error log.
5. **Log Redaction:** `lib/logger.ts` MUST redact `password`, `passwordHash`, `accessToken`, `refreshToken`, `biometricSignature`, `publicKey`, and `Authorization` headers.
6. **CORS & Headers:** Enable `helmet()`. Configure `cors({ origin: allowedOrigins, credentials: true })` driven by `ALLOWED_ORIGINS` env var so the React.js Web Admin portal works seamlessly across origins.

---

## 8. Frontend Integration Standards (Mobile & Web)

`core-be` serves two distinct frontends over `/api/v1`:
- **Mobile (`wondr by BNI` - React Native):** Connects via HTTPS REST, stores tokens in OS SecureStore/Keychain, uses `react-native-biometrics` Hardware Keystore keys, attaches `Authorization: Bearer <accessToken>` on every protected call, and sends `Idempotency-Key` on manual/retry debit triggers.
- **Web Admin (`wondr SubSync Operations Portal` - React.js):** Connects via HTTPS REST with CORS, enforces role-based UI menus based on `admin.role` (`ADMIN_OPS`, `ADMIN_BIZ`, `SUPER_ADMIN`), and refreshes expired `15m` access tokens silently via `POST /api/v1/auth/refresh`.

### 8.1 Unified Success Response Envelope
Every `2xx` JSON response MUST follow:
```json
{
  "success": true,
  "message": "Human-readable status summary",
  "data": {},
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 45,
    "totalPages": 3
  }
}
```
(`meta` is omitted for non-paginated single-resource responses.)

### 8.2 Unified Error Response Envelope
Every `4xx` / `5xx` JSON response MUST follow:
```json
{
  "success": false,
  "error": {
    "code": "INSUFFICIENT_BALANCE",
    "message": "Account balance is insufficient for this debit",
    "details": [
      {
        "field": "accountId",
        "reason": "Available balance 50000.00 is less than required 56490.00"
      }
    ],
    "requestId": "req-8c31a2f0"
  }
}
```

### 8.3 Pagination & Filtering Standard
- Query params: `page` (default `1`, min `1`), `limit` (default `20`, max `100`).
- Sort defaults must be deterministic (e.g., `executed_at DESC, transaction_id DESC`) so Oracle pagination (`OFFSET ... ROWS FETCH NEXT ... ROWS ONLY`) never skips/duplicates rows.

---

## 9. Environment Variables Contract (`.env.example`)

| Variable | Required | Example / Default | Description |
| :--- | :--- | :--- | :--- |
| `NODE_ENV` | Yes | `development` / `test` / `production` | Runtime mode |
| `PORT` | Yes | `3000` | HTTP server port |
| `ORACLE_PWD` | Yes (DB Init / Docker) | `ChangeMeOracleSys123!` | Oracle `SYS`/`SYSTEM`/`PDBADMIN` password required by `npm run db:init` & container |
| `ORACLE_USER` | Yes | `SUBSYNC` | Oracle application DB username (default `SUBSYNC`) |
| `ORACLE_PASSWORD` | Yes | `***` | Oracle DB password |
| `ORACLE_CONNECT_STRING` | Yes | `localhost:1521/FREEPDB1` | Oracle `23.26.4.0-lite` Easy Connect string |
| `JWT_ACCESS_SECRET` | Yes | `32+ char secret` | Secret for 15m Access Tokens |
| `JWT_REFRESH_SECRET` | Yes | `32+ char secret` | Secret for Refresh Tokens |
| `JWT_ACCESS_EXPIRES_IN` | No | `15m` | Access token TTL |
| `JWT_CUSTOMER_REFRESH_DAYS` | No | `7` | Customer refresh token TTL (days) |
| `JWT_ADMIN_REFRESH_DAYS` | No | `1` | Admin refresh token TTL (days) |
| `ALLOWED_ORIGINS` | Yes | `http://localhost:5173,http://localhost:3001` | Comma-separated CORS origins for Web Admin |
| `SCHEDULER_ENABLED` | No | `true` (`false` in `test`) | Enables `node-cron` background jobs |
| `DIRECT_API_MOCK_MODE` | No | `true` | Uses deterministic mock Direct API adapter when `true` |
| `DIRECT_API_TIMEOUT_MS` | No | `5000` | Timeout in ms for outbound Direct API calls |
| `EXPO_PUSH_ENABLED` | No | `false` | Sends live HTTP requests to Expo Push API when `true` (captures in mock queue when `false`) |
| `EXPO_PUSH_API_URL` | No | `https://exp.host/--/api/v2/push/send` | Expo Push Service endpoint (routes to Android FCM v1 & iOS APNs) |
| `EXPO_ACCESS_TOKEN` | No | *(empty)* | Optional Expo EAS push access token for enhanced Expo Push API security |
| `TZ` | No | `Asia/Jakarta` | Business timezone (WIB) |

---

## 10. Jest & Supertest Testing Standards

1. **App Factory Separation:** `src/app.ts` builds and exports the configured `express()` instance **without** calling `app.listen()` and **without** starting cron jobs. Supertest imports `app` directly.
2. **Test Directory Layout:**
   - `test/unit/*.test.ts`: Unit tests for `lib/money.ts`, `lib/crypto.ts`, price-hike threshold calculations, month-end clamping, and isolated service logic with mocked repositories/adapters.
   - `test/integration/*.test.ts`: End-to-end HTTP tests via `supertest(app)` covering routes, middleware validation, auth/RBAC isolation, Oracle transactions/idempotency, and error envelopes.
3. **Environment Safety:** `test/setup.ts` MUST force `NODE_ENV=test` and `SCHEDULER_ENABLED=false` so cron jobs never fire unexpectedly during test runs.
4. **Money Assertions:** Always assert exact string values (`"54990.00"`, `"56490.00"`) rather than `toBeCloseTo(...)` floats.
5. **External Dependency Mocking:** Mock `direct-api-client` (simulate `200`, `400`, `504` timeout) and `push-notifier` cleanly via Jest mocks or mock adapter flags so tests are 100% deterministic.
6. **Coverage Gate:** Target `>= 85%` branch/line coverage on `lib/money.ts` and all `*.service.ts` modules, and `100%` of Gherkin Acceptance Criteria (`FT-*`) covered by at least one Supertest or unit test case.

### 10.1 Postman Collection Synchronization (Mandatory Post-Test Step)

Whenever an AI agent **creates or updates** any feature test file (`test/unit/<feature>.*.test.ts` or `test/integration/<feature>.*.test.ts`), it MUST immediately create (if missing) or update the repository's Postman artifacts before marking the task complete:

- **Collection File:** `postman/wondr-subsync.postman_collection.json` (valid **Postman Collection v2.1.0** schema)
- **Environment File:** `postman/wondr-subsync.postman_environment.json`

#### Required Rules for Postman Updates
1. **Folder Structure by Feature:** Organize requests into top-level folders matching `src/<feature>/`:
   - `Auth`, `Accounts`, `Billers`, `Subscriptions`, `Notifications`, `Transactions`, `Scheduler`, `Analytics`
2. **Endpoint & Schema Parity:** Every endpoint added, modified, or covered in the feature tests MUST have a corresponding request item containing:
   - Exact HTTP method and URL using `{{baseUrl}}/api/v1/...` (with path variables `:id` and query parameters pre-populated with realistic sample values).
   - Required headers: `Content-Type: application/json`, `Authorization: Bearer {{customerAccessToken}}` (for customer routes) or `Authorization: Bearer {{adminAccessToken}}` (for admin routes), and `Idempotency-Key` where applicable.
   - Sample JSON request bodies that pass the feature's Zod schemas and use fixed 2-decimal string values for monetary fields (e.g., `"54990.00"`, `"1500.00"`).
3. **Postman Test & Token Scripts:**
   - Include `event` (`"listen": "test"`) scripts asserting HTTP status codes and standard envelope fields (`pm.expect(json.success).to.eql(true)`).
   - On `/auth/customer/login`, `/auth/admin/login`, and `/auth/refresh` requests, include test scripts that save returned tokens into `customerAccessToken`, `customerRefreshToken`, `adminAccessToken`, or `adminRefreshToken` collection/environment variables automatically.
4. **No Hardcoded Secrets:** Never commit real passwords, JWT secrets, or live DB credentials inside Postman files. Use `{{...}}` placeholders in `wondr-subsync.postman_environment.json` (`baseUrl`, `customerAccessToken`, `customerRefreshToken`, `adminAccessToken`, `adminRefreshToken`, `deviceId`, `mandateId`, `billerId`, `transactionId`).
5. **JSON Validity Check:** Validate that `postman/wondr-subsync.postman_collection.json` and `postman/wondr-subsync.postman_environment.json` parse as valid JSON after every edit.
