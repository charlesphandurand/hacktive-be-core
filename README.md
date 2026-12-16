# wondr SubSync — Core Backend (`core-be`)

> **Smart Recurring & Subscription Hub** for **wondr by BNI** (Mobile App) and **wondr SubSync Operations Portal** (Web Admin)

`core-be` is the TypeScript + Express + TypeORM + Oracle Database 23ai backend powering recurring utility bills and digital subscription mandates, one-time initial biometric authorization, flexible early-warning notifications (`H-X` or Silent Auto-Debit), price-hike anomaly detection, automated daily WIB batch debits, Direct API retry queues, and Fee-Based Income (FBI) analytics.

---

## Table of Contents

1. [Tech Stack & Key Architectural Guarantees](#1-tech-stack--key-architectural-guarantees)
2. [Modular Repository Structure](#2-modular-repository-structure)
3. [Prerequisites](#3-prerequisites)
4. [Quick Start & Local Installation](#4-quick-start--local-installation)
5. [Environment Variables Reference](#5-environment-variables-reference)
6. [NPM Scripts](#6-npm-scripts)
7. [Database Architecture Summary](#7-database-architecture-summary)
8. [API & Frontend Integration Contract](#8-api--frontend-integration-contract)
9. [Testing & Postman Collection Synchronization](#9-testing--postman-collection-synchronization)
10. [Agent AI & Feature Specifications Index](#10-agent-ai--feature-specifications-index)

---

## 1. Tech Stack & Key Architectural Guarantees

| Component | Technology | Notes |
| :--- | :--- | :--- |
| **Runtime & Language** | Node.js 20 LTS+, TypeScript 5 (`strict: true`) | Decorators & metadata enabled for TypeORM |
| **Web Framework** | Express.js | Modular `/api/v1` router, `helmet`, `cors`, Zod validation |
| **ORM & Database** | TypeORM 0.3 + `oracledb` 6.x (**Thin Mode**) | Targets **Oracle Database Free `23.26.4.0-lite`** (`synchronize: false`; no Instant Client needed) |
| **Strict Money Safety** | `decimal.js` (wrapped in `lib/money.ts`) | Native JS `number` math is forbidden for balances, fees, bills, thresholds, or FBI totals |
| **Auth & Cryptography** | `jsonwebtoken`, `bcryptjs`, Node `crypto` | 15m Access JWT, 7d Customer / 1d Admin Refresh Tokens, SHA-256 token hashes, RSA-2048/ECDSA-P256 biometrics |
| **Scheduler & HTTP** | `node-cron` (`Asia/Jakarta`), `axios` | Daily WIB jobs (05:00, 05:15), per-minute biller reactivation cron & Direct REST API adapter |
| **Testing & API Docs** | Jest, `ts-jest`, Supertest, Postman v2.1 | Deterministic unit/integration suites + synced Postman collection |

### Core Safety Guarantees
- **Zero Float Rounding Bugs:** All monetary columns (`NUMBER(15,2)` / `NUMBER(8,2)`) are mapped via TypeORM transformers to `decimal.js` `Decimal` instances and serialized in JSON as fixed 2-decimal strings (e.g., `"54990.00"`).
- **Domain Isolation:** Mobile customers (`USERS`) and internal BNI staff (`ADMIN_USERS`) are separated across DB tables, JWT `actorType` claims, and Exclusive Arc constraints on `REFRESH_TOKENS` (`chk_rt_owner`) and `NOTIFICATIONS` (`chk_ntf_owner`).
- **Atomic & Idempotent Debits:** Account balances are locked via `SELECT ... FOR UPDATE`, guarded by `balance >= total_debited`, and paired with unique `idempotency_key` tracking and `504` timeout compensation into `RETRY_QUEUE`.

---

## 2. Modular Repository Structure

```text
core-be/
├── .requirements/                # Authoritative Agent AI & feature specifications
├── postman/                      # Exported Postman Collection v2.1 & environment (created/updated with tests)
│   ├── wondr-subsync.postman_collection.json
│   └── wondr-subsync.postman_environment.json
├── db/                           # Global TypeORM DataSource, user init, migrations, and seeds
│   ├── data-source.ts
│   ├── init-user.ts
│   ├── migrations/
│   └── seeds/
├── lib/                          # Shared utilities, adapters, and middleware
│   ├── money.ts                  # Strict decimal.js Money wrapper
│   ├── crypto.ts                 # BCrypt, SHA-256, RSA/ECDSA biometric verification
│   ├── jwt.ts                    # Access & Refresh JWT helpers
│   ├── oracle-transformers.ts    # NUMBER <-> Decimal & CHAR(1) 'Y'/'N' <-> boolean
│   ├── direct-api-client.ts      # Outbound Direct API inquiry/charge + mock mode
│   ├── push-notifier.ts          # Expo Push Service adapter (Android FCM / iOS APNs)
│   ├── errors.ts                 # Typed AppError classes
│   ├── response.ts               # Standard JSON envelope builders
│   ├── logger.ts                 # Redacted structured logger
│   └── middleware/               # authenticate, authorize, validate, error-handler
├── src/
│   ├── app.ts                    # Express app factory (exported without .listen() for Supertest)
│   ├── server.ts                 # HTTP server, DB init, and node-cron bootstrap
│   ├── routes.ts                 # Root /api/v1 router
│   └── <feature>/                # auth, admin-users, accounts, billers, subscriptions, notifications, transactions, scheduler, analytics, dashboard
│       ├── <feature>.route.ts
│       ├── <feature>.controller.ts
│       ├── <feature>.service.ts
│       └── <feature>.model.ts
├── test/
│   ├── setup.ts                  # Jest test bootstrap (forces NODE_ENV=test & disables cron)
│   ├── helpers/
│   ├── unit/
│   └── integration/
├── .env.example
├── .gitignore
├── jest.config.js
├── tsconfig.json
├── tsconfig.build.json
└── package.json
```

---

## 3. Prerequisites

- **Node.js** `>= 20.0.0` and **npm**
- **Docker Desktop** (or Docker Engine + Compose v2) for running **Oracle Database 23ai Free** locally
- **Git**

---

## 4. Quick Start & Local Installation

1. **Start Oracle Database 23ai Free** (e.g., `docker run -d --name oracle-db -p 1521:1521 -e ORACLE_PWD=ChangeMeOracleSys123! -v oracle_data:/opt/oracle/oradata container-registry.oracle.com/database/free:23.26.4.0-lite`) and verify container status is `healthy` (`docker ps`). Note: `ORACLE_PWD` in `.env` **must match** the container's `SYS` password.
2. **Create and configure `.env`** from `.env.example`:
   ```bash
   # PowerShell
   Copy-Item .env.example .env

   # Bash / macOS / Linux
   cp .env.example .env
   ```
   Update the Oracle database values:
   - `ORACLE_PWD`: your Oracle container's `SYS` password
   - `ORACLE_USER` & `ORACLE_PASSWORD`: the application schema user and password to create/use in `FREEPDB1`
   - `ORACLE_CONNECT_STRING`: `localhost:1521/FREEPDB1`
3. **Install dependencies and initialize the database** (creates/syncs `ORACLE_USER`, runs migrations, and seeds sample data):
   ```bash
   npm install
   npm run db:setup
   ```
   *(Or run each step individually: `npm run db:init` -> `npm run db:migration` -> `npm run db:seed`.)*
4. **Run the local development server:**
   ```bash
   npm run dev
   ```

---

## 5. Environment Variables Reference

| Variable | Default / Example | Purpose |
| :--- | :--- | :--- |
| `NODE_ENV` | `development` | Runtime mode (`development` \| `test` \| `production`) |
| `PORT` | `3000` | Express HTTP port |
| `TZ` | `Asia/Jakarta` | Business timezone (WIB) for scheduler & date boundaries |
| `ORACLE_PWD` | `ChangeMeOracleSys123!` | Oracle `SYS`/`SYSTEM`/`PDBADMIN` password for `free:23.26.4.0-lite` container init |
| `ORACLE_USER` | `SUBSYNC` | Oracle application schema user (`db/data-source.ts` default: `SUBSYNC`) |
| `ORACLE_PASSWORD` | `ChangeMeSubSync123!` | Oracle application user password |
| `ORACLE_CONNECT_STRING` | `localhost:1521/FREEPDB1` | Easy Connect string (`oracle-db:1521/FREEPDB1` inside Compose) |
| `JWT_ACCESS_SECRET` | `32+ char secret` | Signing key for 15-minute Access Tokens |
| `JWT_REFRESH_SECRET` | `32+ char secret` | Signing key for Refresh Tokens |
| `JWT_ACCESS_EXPIRES_IN` | `15m` | Access Token lifetime |
| `JWT_CUSTOMER_REFRESH_DAYS` | `7` | Mobile customer Refresh Token TTL (days) |
| `JWT_ADMIN_REFRESH_DAYS` | `1` | Web admin Refresh Token TTL (days) |
| `ALLOWED_ORIGINS` | `http://localhost:5173,http://localhost:3001` | Comma-separated CORS allowlist for React.js Web Admin |
| `SCHEDULER_ENABLED` | `true` (`false` in `test`) | Enables `node-cron` background workers |
| `DIRECT_API_MOCK_MODE` | `true` | Uses deterministic mock partner responses when `true` |
| `DIRECT_API_TIMEOUT_MS` | `5000` | Outbound Direct REST API request timeout (ms) |
| `EXPO_PUSH_ENABLED` | `false` | Enables live HTTP calls to Expo Push API (`false` captures in mock mode) |
| `EXPO_PUSH_API_URL` | `https://exp.host/--/api/v2/push/send` | Expo Push Service endpoint (Android FCM & iOS APNs) |
| `EXPO_ACCESS_TOKEN` | *(empty)* | Optional Expo EAS push security token |

---

## 6. NPM Scripts

| Script | Command | Description |
| :--- | :--- | :--- |
| `npm run dev` | `nodemon ... ts-node src/server.ts` | Start hot-reloading TypeScript dev server |
| `npm run build` | `tsc -p tsconfig.build.json` | Compile production JS into `dist/` |
| `npm start` | `node dist/src/server.js` | Run compiled production build |
| `npm run typecheck` | `tsc --noEmit` | Run strict TypeScript type checking across `src`, `lib`, `db`, `test` |
| `npm test` | `jest --passWithNoTests` | Run all Jest unit & integration tests |
| `npm run test:unit` | `jest test/unit --passWithNoTests` | Run pure unit tests |
| `npm run test:integration` | `jest test/integration --runInBand --passWithNoTests` | Run Supertest HTTP integration tests serially |
| `npm run test:cov` | `jest --coverage --passWithNoTests` | Run tests with coverage reporting |
| `npm run db:init` | `ts-node db/init-user.ts` | Idempotently create/sync `ORACLE_USER` in `FREEPDB1` from `.env` |
| `npm run db:migration` | `typeorm-ts-node-commonjs migration:run -d db/data-source.ts` | Run TypeORM database migrations |
| `npm run db:init` | `ts-node db/init-user.ts` | Create/sync Oracle application schema user (`SUBSYNC`) in `FREEPDB1` |
| `npm run db:migration` | `typeorm-ts-node-commonjs migration:run -d db/data-source.ts` | Run pending TypeORM Oracle schema migrations |
| `npm run db:seed` | `ts-node db/seeds/seed.ts` | Run idempotent development seed script |
| `npm run db:setup` | `npm run db:init && npm run db:migration && npm run db:seed` | Full database bootstrap (user init + migrations + seed) |
| `npm run db:seed:bulk` | `ts-node db/seeds/seed-bulk.ts` | Populate bulk demo dataset (50 billers & 50 customers) |
| `npm run db:setup` | `npm run db:init && npm run db:migration && npm run db:seed` | Full DB bootstrap (user + migrations + seed) |

---

## 7. Database Architecture Summary

The Oracle 23ai schema consists of **12 normalized tables** (`synchronize: false` at all times):
1. `USERS` — Mobile banking customers (`wondr by BNI`)
2. `ADMIN_USERS` — Internal BNI web portal staff (`ADMIN_OPS`, `ADMIN_BIZ`, `SUPER_ADMIN`)
3. `USER_BIOMETRICS` — Device asymmetric public keys (RSA-2048 / ECDSA-P256)
4. `REFRESH_TOKENS` — JWT session hashes & revocations with `chk_rt_owner` Exclusive Arc
5. `ACCOUNTS` — Operational BNI savings accounts (`CHECK (balance >= 0)`)
6. `BILLERS` — Direct REST API partner catalog (`FIXED` / `DYNAMIC`, `bni_fee`, `merchant_fee`, `default_billing_day`, circuit breaker `status` + maintenance reason/schedule metadata)
7. `SUBSCRIPTION_MANDATES` — Initial biometric-authorized auto-debit mandates, billing cycle schedule & persisted `price_hike_*` alerts
8. `MANUAL_REMINDERS` — Customer manual pay reminders saved when a biller is unreachable or under `MAINTENANCE`
9. `NOTIFICATION_PREFERENCES` — 1:1 customer subscription early-warning (`days_before` ∈ `{1,2,3,5,7}`) & anomaly alert toggles
10. `NOTIFICATIONS` — General-purpose customer & admin notification inbox/delivery log with `chk_ntf_owner` Exclusive Arc & optional `dedup_key`
11. `USER_DEVICE_TOKENS` — Customer Expo Push Tokens (`ANDROID` / `IOS`) for lock-screen push notifications via Expo Push Service
12. `TRANSACTION_LOGS` — Immutable debit audit trail, `idempotency_key`, `failure_code`, and `RETRY_QUEUE` state

> **ERD Diagram (draw.io):** [wondr-subsync-erd.drawio](https://drive.google.com/file/d/1ZvkSrG5_bsY-cVXH64h9DO8sbt3D8j1H/view?usp=drivesdk)

---

## 8. API & Frontend Integration Contract

- **Base URL:** `/api/v1`
- **Authentication:** `Authorization: Bearer <accessToken>`
  - Customer routes enforce `actorType === 'CUSTOMER'`
  - Admin routes enforce `actorType === 'ADMIN'` + specific RBAC roles
- **Money Format:** All monetary fields return fixed 2-decimal strings (e.g., `"54990.00"`) with `"currency": "IDR"`.
- **Standard Success Envelope:**
  ```json
  {
    "success": true,
    "message": "Operation succeeded",
    "data": {},
    "meta": { "page": 1, "limit": 20, "total": 40, "totalPages": 2 }
  }
  ```
- **Standard Error Envelope:**
  ```json
  {
    "success": false,
    "error": {
      "code": "INSUFFICIENT_BALANCE",
      "message": "Account balance is insufficient for this debit",
      "details": [],
      "requestId": "req-12345"
    }
  }
  ```

---

## 9. Testing & Postman Collection Synchronization

- `test/setup.ts` automatically sets `NODE_ENV=test`, `SCHEDULER_ENABLED=false`, `DIRECT_API_MOCK_MODE=true`, and `TZ=Asia/Jakarta`.
- **Mandatory Rule:** Whenever any feature test suite (`test/unit/<feature>.*.test.ts` or `test/integration/<feature>.*.test.ts`) is created or updated, the Postman Collection ([postman/wondr-subsync.postman_collection.json](postman/wondr-subsync.postman_collection.json)) and environment template ([postman/wondr-subsync.postman_environment.json](postman/wondr-subsync.postman_environment.json)) **must** also be created/updated with matching feature folders, Zod-valid payloads, and token-capture test scripts.

---

## 10. Agent AI & Feature Specifications Index

All detailed implementation rules, SQL schemas, endpoint contracts, and Jest + Supertest test matrices live in [`.requirements/`](.requirements):

- [CODING_RULES.md](.requirements/CODING_RULES.md) — Architecture, strict `decimal.js` rules, Oracle/TypeORM conventions, Postman sync policy
- [DATABASE_SCHEMA.md](.requirements/DATABASE_SCHEMA.md) — Complete 11-table Oracle 23ai DDL, ERD, seed data, and core queries
- [wondr-subsync-erd.drawio](https://drive.google.com/file/d/1ZvkSrG5_bsY-cVXH64h9DO8sbt3D8j1H/view?usp=drivesdk) — Visual 11-table Oracle 23ai ERD diagram (draw.io)
- [AUTH.md](.requirements/AUTH.md) — `MOD-01`: Customer/Admin Auth, Refresh Rotation, RBAC & Biometric Challenge-Response
- [ACCOUNTS.md](.requirements/ACCOUNTS.md) — `MOD-02`: Account Inquiry, Balance Adequacy & Pessimistic-Locked Atomic Debit
- [BILLERS.md](.requirements/BILLERS.md) — `MOD-03`: Biller Catalog, Direct API Inquiry, Admin CRUD, Maintenance Reason & Scheduled Auto-Reactivation
- [SUBSCRIPTIONS.md](.requirements/SUBSCRIPTIONS.md) — `MOD-04`: One-Time Biometric Mandate Hub, Calendar View & Pause/Resume/Cancel
- [NOTIFICATIONS.md](.requirements/NOTIFICATIONS.md) — `MOD-05`: General Customer & Admin Notification Inbox, Expo Push Tokens (Android & iOS), Flexible H-X / Silent Subscription Preferences & >20% Price Hike Alerts
- [TRANSACTIONS.md](.requirements/TRANSACTIONS.md) — `MOD-07`: Direct Debit Engine, Idempotency, E-Receipts, Batch Monitor, Retry Queue Filtering/Summary & Audit
- [SCHEDULER.md](.requirements/SCHEDULER.md) — `MOD-06`: Daily WIB Cron Jobs (05:00 / 05:15), Per-Minute Biller Reactivation Cron & Admin Manual Triggers
- [ANALYTICS.md](.requirements/ANALYTICS.md) — `MOD-08`: Executive Fee-Based Income (FBI), Biller Rankings, KPIs & CSV Export
- [ADMIN_USERS.md](.requirements/ADMIN_USERS.md) — `MOD-09`: Admin Self-Profile, Password Change & `SUPER_ADMIN` Portal Staff Management
- [DASHBOARD.md](.requirements/DASHBOARD.md) — `MOD-10`: Shared Admin Operational Overview, Biller Health Monitor & Incident Drill-Down
