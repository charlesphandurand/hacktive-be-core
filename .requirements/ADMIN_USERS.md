# FEATURE GUIDE: ADMIN USER MANAGEMENT & SELF-PROFILE (`ADMIN_USERS`)

> **Module:** `MOD-09: Admin User Management & Self-Profile`  
> **Target Frontend:** `wondr SubSync Operations Portal` (React.js Web — Account Settings & Super Admin User Directory)

---

## 1. Feature Overview

The `admin-users` module provides internal BNI portal staff management backed directly by the `ADMIN_USERS` table (`DATABASE_SCHEMA.md §3.2`) and `REFRESH_TOKENS`:
1. **Self-Service Profile & Password Management (All Admin Roles):** Any authenticated admin (`ADMIN_OPS`, `ADMIN_BIZ`, `SUPER_ADMIN`) can update their own `fullName` / `email` and change their own password after verifying their current password.
2. **Portal Staff Directory & RBAC Administration (`SUPER_ADMIN` Only):** `SUPER_ADMIN` can list/search admins, onboard new admin accounts with BCrypt password hashing, and update another admin's `fullName`, `role`, or `status`. Suspending an admin immediately revokes all active refresh tokens for that account.

---

## 2. Module File Structure

```text
src/admin-users/
├── admin-users.route.ts     # /api/v1/admin/users routes (self-profile + SUPER_ADMIN CRUD)
├── admin-users.service.ts   # Listing, creation, updates, refresh-token revocation, password change
└── admin-users.model.ts     # Zod request schemas & safe AdminUserDTO (never exposes passwordHash)
```

---

## 3. Database Entities Involved

- `ADMIN_USERS` (`admin_id`, `username`, `email`, `password_hash`, `full_name`, `role`, `status`, `created_at`)
- `REFRESH_TOKENS` (`admin_id`, `is_revoked` — revoked when an admin is transitioned to `SUSPENDED`)

---

## 4. API Endpoints Specification

Base Prefix: `/api/v1/admin/users` (All routes require `authenticate`)

| Method | Path | Allowed Roles | Description |
| :--- | :--- | :--- | :--- |
| `PATCH` | `/api/v1/admin/users/me` | `ADMIN_OPS`, `ADMIN_BIZ`, `SUPER_ADMIN` | Update own `fullName` and/or `email` |
| `PATCH` | `/api/v1/admin/users/me/password` | `ADMIN_OPS`, `ADMIN_BIZ`, `SUPER_ADMIN` | Change own password (`currentPassword`, `newPassword`) |
| `GET` | `/api/v1/admin/users` | `SUPER_ADMIN` | Paginated admin directory (`search`, `role`, `status`, `page`, `limit`) |
| `POST` | `/api/v1/admin/users` | `SUPER_ADMIN` | Create a new active admin account (`201 Created`) |
| `PATCH` | `/api/v1/admin/users/:adminId` | `SUPER_ADMIN` | Update another admin's `fullName`, `role`, or `status` |

### 4.1 Route Ordering & Validation Rules
- `/me` and `/me/password` are declared strictly **before** `/:adminId` so `"me"` is never parsed as a numeric ID.
- `username`: lowercase `3–50` chars matching `/^[a-z0-9._-]+$/`, unique (`409 USERNAME_EXISTS`).
- `email`: lowercase valid email `<= 100` chars, unique (`409 EMAIL_EXISTS`).
- `password`: `8–128` chars; `newPassword` must differ from `currentPassword`.
- `updateAdminUserSchema` & `updateOwnProfileSchema`: require at least one field.

### 4.2 Safe Response DTO (`AdminUserDTO`)
`PASSWORD_HASH` is strictly omitted from all responses:
```json
{
  "adminId": 2,
  "username": "budi.ops",
  "email": "budi.ops@bni.co.id",
  "fullName": "Budi Hartanto",
  "role": "ADMIN_OPS",
  "status": "ACTIVE",
  "createdAt": "2026-12-01T00:00:00.000Z"
}
```

---

## 5. Business & Security Rules

1. **Self-Lockout Prevention:** A `SUPER_ADMIN` calling `PATCH /api/v1/admin/users/:adminId` on their own `adminId` cannot modify `role` or `status` (`400 CANNOT_CHANGE_OWN_ACCESS`).
2. **Immediate Session Revocation on Suspend:** Setting `status = 'SUSPENDED'` updates all non-revoked rows in `REFRESH_TOKENS` for that `adminId` to `isRevoked = true`.
3. **Current Password Verification:** `PATCH /me/password` verifies `currentPassword` via BCrypt (`comparePassword`); mismatches fail with `400 INVALID_CURRENT_PASSWORD`.
