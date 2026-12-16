# FEATURE GUIDE: BILLER CATALOG & PARTNER DIRECT API CONFIG (`BILLERS`)

> **Module:** `MOD-03: Biller Catalog & Partner Config`  
> **Feature IDs:** `FT-BIL-01`, `FT-BIL-02`, `FT-BIL-03`  
> **Backlog IDs:** `PB-BIL-01`, `PB-BIL-02`, `PB-BIL-03`, `PB-BIL-04`  
> **Target Frontends:** `wondr by BNI` Mobile App (React Native) & `wondr SubSync Operations Portal` (React.js Web)

---

## 1. Feature Overview & Linked Requirements

The `billers` module serves as the dynamic partner registry connecting `wondr SubSync` to external digital subscriptions and utility providers via Direct REST APIs without requiring backend redeployments:
1. **Mobile Biller Catalog Browsing (`FT-BIL-01`):** Customers browse active billers filtered by category (`STREAMING`, `UTILITIES`, `SAAS`, `TELCO`), inspect fee breakdowns, and validate customer reference IDs client-side and server-side via `regexValidator`.
2. **Dynamic Bill Inquiry:** Supports Direct API inquiry for `DYNAMIC` billers (e.g., `PLN_POST`, `TELKOM_INDI`) so customers see exact monthly bills prior to Day-H debit.
3. **Web Admin CRUD & Fee Matrix (`FT-BIL-02`):** `ADMIN_BIZ` / `SUPER_ADMIN` staff register, update, and configure `endpointUrl`, `regexValidator`, `bniFee`, and `merchantFee`.
4. **Emergency Maintenance Circuit Breaker (`FT-BIL-03`):** `ADMIN_OPS` (as well as `ADMIN_BIZ` / `SUPER_ADMIN`) can toggle any biller's status to `MAINTENANCE`, immediately blocking new mandate registrations on mobile and pausing scheduled auto-debits for that biller.

---

## 2. Module File Structure

```text
src/billers/
├── billers.route.ts       # Customer catalog/inquiry routes + Admin CRUD/status routes
├── billers.controller.ts  # Request extraction -> BillersService -> sendSuccess/sendPaginated
├── billers.service.ts     # Catalog filtering, regex validation, Direct API inquiry, Admin CRUD & status toggle
└── billers.model.ts       # TypeORM BillerEntity, Zod schemas (create/update/status/inquiry), BillerDTOs
```

Shared utilities used:
- `lib/money.ts` (`decimal.js` for `fixedAmount`, `bniFee`, `merchantFee`, and `totalEstimatedAmount`)
- `lib/direct-api-client.ts` (outbound REST inquiry call with timeout & mock simulator)

---

## 3. Database Entities & Constraints Involved

### Table: `BILLERS`
| Column | Oracle Type | Transformer / Constraint | Notes |
| :--- | :--- | :--- | :--- |
| `BILLER_ID` | `NUMBER(10)` | `PK`, `IDENTITY` | Surrogate ID |
| `BILLER_CODE` | `VARCHAR2(30)` | `UNIQUE`, `NOT NULL` | Uppercase partner code (e.g., `SPOTIFY_PREM`, `PLN_POST`) |
| `DISPLAY_NAME` | `VARCHAR2(100)` | `NOT NULL` | Public display name |
| `CATEGORY` | `VARCHAR2(30)` | `CHECK (IN ('STREAMING', 'UTILITIES', 'SAAS', 'TELCO'))` | Category filter |
| `BILLING_NATURE` | `VARCHAR2(10)` | `CHECK (IN ('FIXED', 'DYNAMIC'))` | Fixed vs Inquiry-based amount |
| `FIXED_AMOUNT` | `NUMBER(15, 2)` | `decimalTransformer`, `DEFAULT 0.00` | Required `> 0` when `FIXED`; `0.00` when `DYNAMIC` |
| `BNI_FEE` | `NUMBER(8, 2)` | `decimalTransformer`, `DEFAULT 0.00` | BNI Fee-Based Income per transaction |
| `MERCHANT_FEE` | `NUMBER(8, 2)` | `decimalTransformer`, `DEFAULT 0.00` | Partner operational fee |
| `REGEX_VALIDATOR` | `VARCHAR2(150)` | `NULL` | Regex pattern for `customerRefNumber` (e.g., `^[0-9]{11,12}$`) |
| `ENDPOINT_URL` | `VARCHAR2(255)` | `NOT NULL` | Direct API base/action URL |
| `LOGO_URL` | `VARCHAR2(255)` | `NULL` | Asset URL for UI |
| `STATUS` | `VARCHAR2(15)` | `CHECK (IN ('ACTIVE', 'MAINTENANCE', 'INACTIVE'))` | Circuit-breaker state |
| `MAINTENANCE_REASON` | `VARCHAR2(150)` | `NULL` | Short reason recorded while `STATUS = 'MAINTENANCE'` (cleared on reactivation) |
| `MAINTENANCE_NOTE` | `VARCHAR2(500)` | `NULL` | Optional operational note while in `MAINTENANCE` |
| `MAINTENANCE_AT` | `TIMESTAMP` | `NULL` | Timestamp when biller entered `MAINTENANCE` |
| `REACTIVATE_AT` | `TIMESTAMP` | `NULL` | Optional scheduled reactivation timestamp (`* * * * *` cron flips back to `ACTIVE`) |
| `DEFAULT_BILLING_DAY` | `NUMBER(2)` | `NULL`, `CHECK (1..31)` | Suggested default billing cycle day for `FIXED` billers (`BE-12`) |
| `CREATED_AT` | `TIMESTAMP` | `DEFAULT SYSTIMESTAMP` | Creation timestamp |

---

## 4. API Endpoints Specification

### 4.1 Customer-Facing Routes (`/api/v1/billers` — `authenticate` + `requireCustomer`)

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/api/v1/billers` | List billers for Mobile catalog (defaults to `ACTIVE`; optional `includeMaintenance=true` to show disabled maintenance banner) |
| `GET` | `/api/v1/billers/:billerId` | Get single biller details (including `regexValidator` and fee transparency) |
| `POST` | `/api/v1/billers/:billerId/inquiry` | Validate `customerRefNumber` and query current bill amount via Direct API (or return `fixedAmount` if `FIXED`) |

#### `GET /api/v1/billers`
- **Query Params (Zod):**
  ```ts
  z.object({
    category: z.enum(['STREAMING', 'UTILITIES', 'SAAS', 'TELCO']).optional(),
    search: z.string().max(60).optional(),
    status: z.enum(['ACTIVE', 'MAINTENANCE']).optional(), // defaults to 'ACTIVE'; never exposes 'INACTIVE' to customers
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  ```
- **Success Response (`200 OK`):**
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
  *(Note: Omit `endpointUrl` from customer-facing responses to avoid exposing internal partner gateway URLs unnecessarily, or return only non-sensitive metadata.)*

#### `POST /api/v1/billers/:billerId/inquiry`
*(Also maps cleanly to Journey Map `GET /api/v1/direct/inquiry-bill` by passing `billerId` + `customerRefNumber`)*
- **Request Body (Zod):** `{ customerRefNumber: z.string().min(1).max(100) }`
- **Flow:**
  1. Fetch biller; reject `404` if missing, `503 BILLER_IN_MAINTENANCE` if `status === 'MAINTENANCE'`, `400 BILLER_INACTIVE` if `status === 'INACTIVE'`.
  2. Validate `customerRefNumber` against `biller.regexValidator` (if present); throw `400 INVALID_CUSTOMER_REF` on mismatch.
  3. If `billingNature === 'FIXED'`, return `amount = fixedAmount` without outbound call.
  4. If `billingNature === 'DYNAMIC'`, invoke `directApiClient.inquiryBill(biller.endpointUrl, { billerCode, customerRefNumber })`.
  5. Compute `totalPayable = Money.add(amount, biller.bniFee)`.
- **Success Response (`200 OK`):**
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

### 4.2 Admin Routes (`/api/v1/admin/billers` — `authenticate` + Admin RBAC)

| Method | Path | Allowed Roles | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/admin/billers` | `ADMIN_OPS`, `ADMIN_BIZ`, `SUPER_ADMIN` | List all billers (including `MAINTENANCE` & `INACTIVE`) + `endpointUrl` |
| `POST` | `/api/v1/admin/billers` | `ADMIN_BIZ`, `SUPER_ADMIN` | Register new Direct API biller partner (`FT-BIL-02`) |
| `PUT` | `/api/v1/admin/billers/:billerId` | `ADMIN_BIZ`, `SUPER_ADMIN` | Update biller config, fees, regex, endpoint URL (`FT-BIL-02`) |
| `PATCH` | `/api/v1/admin/billers/:billerId/status` | `ADMIN_OPS`, `ADMIN_BIZ`, `SUPER_ADMIN` | Toggle `ACTIVE` / `MAINTENANCE` / `INACTIVE` with optional maintenance `reason`, `note`, and scheduled `reactivateAt` (`FT-BIL-03`) |
| `DELETE` | `/api/v1/admin/billers/:billerId` | `ADMIN_BIZ`, `SUPER_ADMIN` | Soft-deactivate (`STATUS = 'INACTIVE'`; preserves FK integrity with existing mandates/logs) |

#### `POST /api/v1/admin/billers` Body (Zod)
```ts
const moneyInputSchema = z.union([
  z.string().regex(/^\d+(\.\d{1,2})?$/, 'Must be a non-negative decimal with up to 2 places'),
  z.number().nonnegative().finite(),
]);

const createBillerSchema = z.object({
  billerCode: z.string().trim().min(3).max(30).regex(/^[A-Z0-9_]+$/),
  displayName: z.string().trim().min(2).max(100),
  category: z.enum(['STREAMING', 'UTILITIES', 'SAAS', 'TELCO']),
  billingNature: z.enum(['FIXED', 'DYNAMIC']),
  fixedAmount: moneyInputSchema.default('0.00'),
  bniFee: moneyInputSchema.default('0.00'),
  merchantFee: moneyInputSchema.default('0.00'),
  regexValidator: z.string().max(150).nullable().optional(),
  endpointUrl: z.string().url().max(255),
  logoUrl: z.string().url().max(255).nullable().optional(),
  defaultBillingDay: z.number().int().min(1).max(31).nullable().optional(),
});
```

#### `PATCH /api/v1/admin/billers/:billerId/status` Body (Zod)
```ts
const updateBillerStatusSchema = z
  .object({
    status: z.enum(['ACTIVE', 'MAINTENANCE', 'INACTIVE']),
    reason: z.string().trim().min(3).max(150).optional(),
    note: z.string().trim().max(500).optional(),
    /** ISO datetime with offset; must be in the future and only allowed when status is MAINTENANCE. */
    reactivateAt: z
      .string()
      .datetime({ offset: true })
      .refine((v) => Date.parse(v) > Date.now(), 'reactivateAt must be in the future')
      .optional(),
  })
  .refine((v) => v.status === 'MAINTENANCE' || v.reactivateAt === undefined, {
    message: 'reactivateAt is only allowed when status is MAINTENANCE',
    path: ['reactivateAt'],
  });
```
- `AdminBillerDTO` includes `maintenanceReason`, `maintenanceNote`, `maintenanceAt`, and `reactivateAt` (all `string | null`, automatically cleared to `null` when status transitions out of `MAINTENANCE`). `CustomerBillerDTO` does not expose these internal ops fields.

---

## 5. Business Rules & Validation Logic

1. **Regex Safety Validation:** Before saving `regexValidator` in `POST` or `PUT`, execute `new RegExp(regexValidator)` inside a `try/catch`; if invalid (e.g., `^{12}$`), reject with `400 INVALID_REGEX_PATTERN`. Also reject catastrophically nested quantifiers if length/syntax fails.
2. **Fixed vs Dynamic Amount Rule:**
   - If `billingNature === 'FIXED'`, `Money.gt(fixedAmount, 0)` MUST be true (`400 FIXED_AMOUNT_REQUIRED`).
   - If `billingNature === 'DYNAMIC'`, normalize `fixedAmount` to `"0.00"`.
3. **Fee Non-Negativity:** `bniFee` and `merchantFee` MUST satisfy `Money.isNonNegative(...)`.
4. **Unique `billerCode`:** Handle `ORA-00001` or pre-check existence and return `409 BILLER_CODE_EXISTS`.
5. **Maintenance Circuit Breaker & Scheduled Reactivation (`FT-BIL-03`):**
   - Setting `status = 'MAINTENANCE'` immediately causes:
     - Customer catalog `GET /api/v1/billers` (default `status=ACTIVE`) to hide or mark biller unavailable for new mandates.
     - `POST /api/v1/subscriptions` to reject new mandate registration with `503 BILLER_IN_MAINTENANCE`.
     - `SchedulerService` Day-H debit runner to skip mandates for this biller (`WHERE b.status = 'ACTIVE'`).
   - Ops can optionally supply `reason`, `note`, and a future `reactivateAt` timestamp. A per-minute cron job in `src/scheduler/scheduler.route.ts` calls `BillersService.reactivateDueBillers()` to flip due `MAINTENANCE` billers back to `ACTIVE` and clear all maintenance metadata automatically.
6. **Soft Delete Only:** Never hard `DELETE FROM BILLERS` if referenced by `SUBSCRIPTION_MANDATES`; set `STATUS = 'INACTIVE'`.

---

## 6. Frontend Connection Guide

### Mobile App (`wondr by BNI` - React Native)
- **Catalog Screen (`PB-BIL-03`):** Fetch `GET /api/v1/billers?category=STREAMING` (tabs: All, Streaming, Utilities, SaaS, Telco).
- **Client-Side ID Pre-Validation:** Compile `biller.regexValidator` safely (`new RegExp(biller.regexValidator)`) to give instant inline feedback on customer email / PLN meter number before calling `POST /api/v1/billers/:billerId/inquiry` or `POST /api/v1/subscriptions`.
- **Dynamic Inquiry Preview:** For `DYNAMIC` billers (`PLN_POST`, `TELKOM_INDI`), call `POST /api/v1/billers/:billerId/inquiry` after user enters `customerRefNumber` so they see their verified customer name & current bill amount before biometric confirmation.

### Web Admin Portal (`wondr SubSync Operations Portal` - React.js)
- **Biller Management Table (`PB-BIL-02`):** `ADMIN_BIZ` views `GET /api/v1/admin/billers`, creates/edits billers via modal form (`POST` / `PUT`), and configures `bniFee` + `merchantFee`.
- **One-Click Maintenance Switch (`PB-BIL-04`):** `ADMIN_OPS` clicks a toggle button sending `PATCH /api/v1/admin/billers/:billerId/status` with `{ "status": "MAINTENANCE" }` during partner outages.

---

## 7. How to Test (`Jest` + `Supertest`)

### Test Files
- `test/unit/billers.service.test.ts` — Regex validation, `FIXED` vs `DYNAMIC` rules, `decimal.js` fee computation, maintenance circuit breaker checks.
- `test/integration/billers.integration.test.ts` — Customer catalog, dynamic inquiry, Admin RBAC (`ADMIN_OPS` blocked from `POST` create, allowed on `PATCH /status`; `ADMIN_BIZ` allowed on `POST`/`PUT`).

### Required Test Case Matrix

| Test ID | Traces To | Scenario | Expected Outcome |
| :--- | :--- | :--- | :--- |
| `TC-BIL-01` | `FT-BIL-01` | Customer calls `GET /api/v1/billers?category=STREAMING` | `200 OK`, returns only `ACTIVE` streaming billers with `"fixedAmount": "54990.00"` & `"totalEstimated": "56490.00"` |
| `TC-BIL-02` | `FT-BIL-01` | Customer runs `POST /api/v1/billers/3/inquiry` (`PLN_POST`) with valid 12-digit ID `'512345678901'` | `200 OK`, calls Direct API mock, returns exact `"amount"`, `"bniFee": "2500.00"`, `"totalPayable"` |
| `TC-BIL-03` | `FT-BIL-01` | Customer runs inquiry with invalid PLN meter `'abc'` | `400 BAD_REQUEST`, `code: 'INVALID_CUSTOMER_REF'` |
| `TC-BIL-04` | `FT-BIL-02` | `ADMIN_BIZ` creates new biller (`POST /api/v1/admin/billers`) with valid payload | `201 Created`, biller immediately visible in `GET /api/v1/billers` |
| `TC-BIL-05` | `FT-BIL-02` | `ADMIN_BIZ` submits duplicate `billerCode` or invalid `regexValidator` (`"^{12}$"`) | `409 BILLER_CODE_EXISTS` / `400 INVALID_REGEX_PATTERN` |
| `TC-BIL-06` | `FT-BIL-02` | `ADMIN_OPS` attempts `POST /api/v1/admin/billers` (RBAC boundary) | `403 FORBIDDEN` |
| `TC-BIL-07` | `FT-BIL-03` | `ADMIN_OPS` sets PLN biller to `MAINTENANCE`; customer attempts inquiry or mandate registration | Status update `200 OK`; subsequent customer inquiry/mandate returns `503 BILLER_IN_MAINTENANCE` |
