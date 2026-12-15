import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import {
  buildAccessJwt,
  buildAlgNoneJwt,
  buildRefreshJwt,
  createMockDataSource,
  ensureTestAuthEnv,
  GeneratedKeyPair,
  generateEcKeyPair,
  generateRsaKeyPair,
  InMemoryAuthStore,
  sha256Hex,
  signBiometricChallenge,
  tamperJwtSignature,
  TEST_DEFAULT_PASSWORD,
  TEST_JWT_ACCESS_SECRET,
  TEST_JWT_REFRESH_SECRET,
} from '../helpers/auth-test-helpers';

ensureTestAuthEnv();

const authStore = new InMemoryAuthStore();
const mockDataSource = createMockDataSource(authStore);

jest.mock('../../db/data-source', () => ({
  AppDataSource: mockDataSource,
  initializeDatabase: jest.fn(async () => mockDataSource),
  closeDatabase: jest.fn(async () => undefined),
  checkDatabaseHealth: jest.fn(async () => 'connected'),
}));

import { app } from '../../src/app';

// Admin login sets the refresh token as an httpOnly cookie instead of returning it in the body.
function adminRefreshCookie(res: request.Response): string {
  const raw = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('subsync_rt='));
  expect(raw).toMatch(/HttpOnly/);
  return decodeURIComponent(raw!.split(';')[0].slice('subsync_rt='.length));
}

function assertStandardErrorEnvelope(
  res: request.Response,
  expectedStatus: number,
  expectedCode?: string
): void {
  expect(res.status).toBe(expectedStatus);
  expect(res.headers['x-request-id']).toBeTruthy();
  expect(res.body.success).toBe(false);
  expect(res.body.error).toBeDefined();
  expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
  if (expectedCode) {
    expect(res.body.error.code).toBe(expectedCode);
  }
  const serialized = JSON.stringify(res.body);
  expect(serialized).not.toContain('passwordHash');
  expect(serialized).not.toContain('SELECT ');
  expect(serialized).not.toContain(TEST_JWT_ACCESS_SECRET);
  expect(serialized).not.toContain(TEST_JWT_REFRESH_SECRET);
}

describe('MOD-01 Auth & Session Management — HTTP Integration Tests (Supertest)', () => {
  let rsaKeyPair: GeneratedKeyPair;
  let rsaWrongKeyPair: GeneratedKeyPair;
  let ecKeyPair: GeneratedKeyPair;
  let fixtures: ReturnType<InMemoryAuthStore['seedDefaults']>;

  beforeAll(() => {
    rsaKeyPair = generateRsaKeyPair();
    rsaWrongKeyPair = generateRsaKeyPair();
    ecKeyPair = generateEcKeyPair();
  });

  beforeEach(() => {
    ensureTestAuthEnv();
    fixtures = authStore.seedDefaults();
  });

  // =========================================================================
  // Suite 1: Customer Registration (POST /api/v1/auth/customer/register)
  // =========================================================================
  describe('Suite 1: Customer Registration (POST /api/v1/auth/customer/register)', () => {
    it('TC-AUTH-10: registers a new customer, hashes password with BCrypt >=10, and provisions default NOTIFICATION_PREFERENCES', async () => {
      const res = await request(app).post('/api/v1/auth/customer/register').send({
        cifNumber: 'CIF991050',
        email: 'new.customer@gmail.com',
        password: 'StrongPassword123!',
        fullName: 'Andi Pratama',
        phoneNumber: '081234567890',
      });

      expect(res.status).toBe(201);
      expect(res.headers['x-request-id']).toBeTruthy();
      expect(res.body.success).toBe(true);
      expect(res.body.data.user).toMatchObject({
        cifNumber: 'CIF991050',
        email: 'new.customer@gmail.com',
        fullName: 'Andi Pratama',
        phoneNumber: '081234567890',
        status: 'ACTIVE',
      });
      expect(res.body.data.user.userId).toEqual(expect.any(Number));
      expect(res.body.data.user.passwordHash).toBeUndefined();
      expect(res.body.data.user.password).toBeUndefined();

      const savedUser = authStore.users.find((u) => u.email === 'new.customer@gmail.com');
      expect(savedUser).toBeDefined();
      expect(savedUser!.status).toBe('ACTIVE');
      expect(savedUser!.passwordHash).toMatch(/^\$2[ab]\$1[0-9]\$/);
      expect(await bcrypt.compare('StrongPassword123!', savedUser!.passwordHash)).toBe(true);

      const pref = authStore.notificationPreferences.find(
        (p) => p.userId === savedUser!.userId
      );
      expect(pref).toBeDefined();
      expect(pref!.daysBefore).toBe(3);
      expect(pref!.isEnabled).toBe(true);
      expect(pref!.alertOnPriceHike).toBe(true);
    });

    it('TC-AUTH-11: rejects duplicate email with 409 Conflict without creating orphaned preferences', async () => {
      const usersBefore = authStore.users.length;
      const prefsBefore = authStore.notificationPreferences.length;

      const res = await request(app).post('/api/v1/auth/customer/register').send({
        cifNumber: 'CIF991051',
        email: 'dimas.aditya@gmail.com',
        password: TEST_DEFAULT_PASSWORD,
        fullName: 'Duplicate Email',
        phoneNumber: '081234567891',
      });

      assertStandardErrorEnvelope(res, 409);
      expect(['EMAIL_ALREADY_EXISTS', 'CONFLICT']).toContain(res.body.error.code);
      expect(authStore.users.length).toBe(usersBefore);
      expect(authStore.notificationPreferences.length).toBe(prefsBefore);
    });

    it('TC-AUTH-12: rejects duplicate cifNumber with 409 Conflict', async () => {
      const usersBefore = authStore.users.length;

      const res = await request(app).post('/api/v1/auth/customer/register').send({
        cifNumber: 'CIF991001',
        email: 'unique.ciftest@gmail.com',
        password: TEST_DEFAULT_PASSWORD,
        fullName: 'Duplicate CIF',
        phoneNumber: '081234567892',
      });

      assertStandardErrorEnvelope(res, 409);
      expect(['CIF_ALREADY_EXISTS', 'CONFLICT']).toContain(res.body.error.code);
      expect(authStore.users.length).toBe(usersBefore);
    });

    it('TC-AUTH-13: enforces Zod field and length boundaries on customer registration', async () => {
      const invalidPayloads = [
        {},
        {
          cifNumber: 'CIF991060',
          email: 'not-an-email',
          password: TEST_DEFAULT_PASSWORD,
          fullName: 'Bad Email',
          phoneNumber: '081234567890',
        },
        {
          cifNumber: 'CIF991061',
          email: `${'a'.repeat(91)}@gmail.com`, // 101 chars
          password: TEST_DEFAULT_PASSWORD,
          fullName: 'Long Email',
          phoneNumber: '081234567890',
        },
        {
          cifNumber: 'CIF991062',
          email: 'short.pw@gmail.com',
          password: 'Abc123!', // 7 chars
          fullName: 'Short Password',
          phoneNumber: '081234567890',
        },
        {
          cifNumber: 'CIF991063',
          email: 'long.pw@gmail.com',
          password: 'A'.repeat(129), // 129 chars
          fullName: 'Long Password',
          phoneNumber: '081234567890',
        },
        {
          cifNumber: 'C'.repeat(16), // > 15 chars
          email: 'long.cif@gmail.com',
          password: TEST_DEFAULT_PASSWORD,
          fullName: 'Long CIF',
          phoneNumber: '081234567890',
        },
        {
          cifNumber: 'CIF991064',
          email: 'blank.name@gmail.com',
          password: TEST_DEFAULT_PASSWORD,
          fullName: '   ',
          phoneNumber: '081234567890',
        },
        {
          cifNumber: 'CIF991065',
          email: 'long.name@gmail.com',
          password: TEST_DEFAULT_PASSWORD,
          fullName: 'N'.repeat(101),
          phoneNumber: '081234567890',
        },
        {
          cifNumber: 'CIF991066',
          email: 'bad.phone@gmail.com',
          password: TEST_DEFAULT_PASSWORD,
          fullName: 'Bad Phone',
          phoneNumber: 'abc123',
        },
        {
          cifNumber: 'CIF991067',
          email: 'long.phone@gmail.com',
          password: TEST_DEFAULT_PASSWORD,
          fullName: 'Long Phone',
          phoneNumber: '081234567890123456789', // 21 chars
        },
      ];

      for (const payload of invalidPayloads) {
        const res = await request(app).post('/api/v1/auth/customer/register').send(payload);
        assertStandardErrorEnvelope(res, 400, 'VALIDATION_ERROR');
        expect(Array.isArray(res.body.error.details)).toBe(true);
        expect(res.body.error.details.length).toBeGreaterThan(0);
      }

      // Valid boundary lengths
      const validBoundaryRes = await request(app)
        .post('/api/v1/auth/customer/register')
        .send({
          cifNumber: 'CIF123456789012', // 15 chars
          email: `${'b'.repeat(90)}@gmail.com`, // 100 chars
          password: 'Abcdef1!', // 8 chars
          fullName: 'F'.repeat(100), // 100 chars
          phoneNumber: '081234567890123', // valid phone <= 20 chars
        });
      expect(validBoundaryRes.status).toBe(201);
    });

    it('TC-AUTH-15: prevents mass-assignment / privilege escalation fields on registration', async () => {
      const res = await request(app).post('/api/v1/auth/customer/register').send({
        cifNumber: 'CIF991070',
        email: 'mass.assign@gmail.com',
        password: TEST_DEFAULT_PASSWORD,
        fullName: 'Mass Assign Test',
        phoneNumber: '081234567899',
        userId: 999,
        status: 'SUSPENDED',
        role: 'SUPER_ADMIN',
        actorType: 'ADMIN',
        passwordHash: 'forged_hash',
      });

      expect(res.status).toBe(201);
      expect(res.body.data.user.userId).not.toBe(999);
      expect(res.body.data.user.status).toBe('ACTIVE');
      expect(res.body.data.user.role).toBeUndefined();

      const saved = authStore.users.find((u) => u.email === 'mass.assign@gmail.com');
      expect(saved).toBeDefined();
      expect(saved!.passwordHash).not.toBe('forged_hash');
      expect(await bcrypt.compare(TEST_DEFAULT_PASSWORD, saved!.passwordHash)).toBe(true);
    });

    it('TC-AUTH-16: normalizes email casing and whitespace across register, duplicate check, and login', async () => {
      const regRes = await request(app).post('/api/v1/auth/customer/register').send({
        cifNumber: 'CIF991071',
        email: '  Case.Test@Gmail.COM  ',
        password: TEST_DEFAULT_PASSWORD,
        fullName: 'Case Normalizer',
        phoneNumber: '081234567898',
      });
      expect(regRes.status).toBe(201);
      expect(regRes.body.data.user.email).toBe('case.test@gmail.com');

      const dupRes = await request(app).post('/api/v1/auth/customer/register').send({
        cifNumber: 'CIF991072',
        email: 'case.test@gmail.com',
        password: TEST_DEFAULT_PASSWORD,
        fullName: 'Dup Case',
        phoneNumber: '081234567897',
      });
      assertStandardErrorEnvelope(dupRes, 409);

      const loginRes = await request(app).post('/api/v1/auth/customer/login').send({
        email: 'CASE.TEST@gmail.com',
        password: TEST_DEFAULT_PASSWORD,
      });
      expect(loginRes.status).toBe(200);
      expect(loginRes.body.data.user.email).toBe('case.test@gmail.com');
    });
  });

  // =========================================================================
  // Suite 2: Customer Login (POST /api/v1/auth/customer/login)
  // =========================================================================
  describe('Suite 2: Customer Login (POST /api/v1/auth/customer/login)', () => {
    it('TC-AUTH-01: authenticates active customer, returns 15m access & 7d refresh tokens, and persists exclusive-arc REFRESH_TOKENS row', async () => {
      const res = await request(app).post('/api/v1/auth/customer/login').send({
        email: 'dimas.aditya@gmail.com',
        password: TEST_DEFAULT_PASSWORD,
        deviceInfo: 'wondr-iOS/17.4 (iPhone 15)',
      });

      expect(res.status).toBe(200);
      expect(res.headers['x-request-id']).toBeTruthy();
      expect(res.body.success).toBe(true);
      expect(res.body.message).toBe('Customer login successful');
      expect(res.body.data.expiresInSeconds).toBe(900);
      expect(res.body.data.actorType).toBe('CUSTOMER');
      expect(res.body.data.user).toEqual({
        userId: fixtures.dimas.userId,
        cifNumber: 'CIF991001',
        email: 'dimas.aditya@gmail.com',
        fullName: 'Dimas Aditya',
        phoneNumber: '081298765432',
        status: 'ACTIVE',
      });
      expect(res.body.data.user.passwordHash).toBeUndefined();

      const accessPayload = jwt.verify(
        res.body.data.accessToken,
        TEST_JWT_ACCESS_SECRET
      ) as jwt.JwtPayload;
      expect(accessPayload.sub).toBe(fixtures.dimas.userId);
      expect(accessPayload.actorType).toBe('CUSTOMER');
      expect(accessPayload.cif).toBe('CIF991001');
      expect(accessPayload.jti).toBeTruthy();
      expect(accessPayload.role).toBeUndefined();
      expect(accessPayload.exp! - accessPayload.iat!).toBe(900);

      const refreshPayload = jwt.verify(
        res.body.data.refreshToken,
        TEST_JWT_REFRESH_SECRET
      ) as jwt.JwtPayload;
      expect(refreshPayload.exp! - refreshPayload.iat!).toBe(7 * 24 * 60 * 60);

      const expectedHash = sha256Hex(res.body.data.refreshToken);
      const rtRow = authStore.refreshTokens.find((t) => t.tokenHash === expectedHash);
      expect(rtRow).toBeDefined();
      expect(rtRow!.userId).toBe(fixtures.dimas.userId);
      expect(rtRow!.adminId).toBeNull();
      expect(rtRow!.deviceInfo).toBe('wondr-iOS/17.4 (iPhone 15)');
      expect(rtRow!.isRevoked).toBe(false);
    });

    it('TC-AUTH-02: rejects wrong password and unknown email with identical 401 INVALID_CREDENTIALS', async () => {
      const wrongPwRes = await request(app).post('/api/v1/auth/customer/login').send({
        email: 'dimas.aditya@gmail.com',
        password: 'WrongPassword999!',
      });
      const unknownEmailRes = await request(app).post('/api/v1/auth/customer/login').send({
        email: 'nobody@gmail.com',
        password: TEST_DEFAULT_PASSWORD,
      });

      assertStandardErrorEnvelope(wrongPwRes, 401, 'INVALID_CREDENTIALS');
      assertStandardErrorEnvelope(unknownEmailRes, 401, 'INVALID_CREDENTIALS');
      expect(wrongPwRes.body.error.message).toBe(unknownEmailRes.body.error.message);
      expect(authStore.refreshTokens).toHaveLength(0);
    });

    it('TC-AUTH-03: rejects suspended customer login with 403 ACCOUNT_SUSPENDED', async () => {
      const res = await request(app).post('/api/v1/auth/customer/login').send({
        email: 'suspended.user@gmail.com',
        password: TEST_DEFAULT_PASSWORD,
      });

      assertStandardErrorEnvelope(res, 403, 'ACCOUNT_SUSPENDED');
      expect(authStore.refreshTokens).toHaveLength(0);
    });

    it('TC-AUTH-18: handles optional deviceInfo boundaries (omitted, 150 chars, 151 chars)', async () => {
      const omittedRes = await request(app).post('/api/v1/auth/customer/login').send({
        email: 'dimas.aditya@gmail.com',
        password: TEST_DEFAULT_PASSWORD,
      });
      expect(omittedRes.status).toBe(200);
      const rowOmitted = authStore.refreshTokens.find(
        (t) => t.tokenHash === sha256Hex(omittedRes.body.data.refreshToken)
      );
      expect(rowOmitted?.deviceInfo).toBeNull();

      const maxLenRes = await request(app)
        .post('/api/v1/auth/customer/login')
        .send({
          email: 'dimas.aditya@gmail.com',
          password: TEST_DEFAULT_PASSWORD,
          deviceInfo: 'x'.repeat(150),
        });
      expect(maxLenRes.status).toBe(200);
      const rowMax = authStore.refreshTokens.find(
        (t) => t.tokenHash === sha256Hex(maxLenRes.body.data.refreshToken)
      );
      expect(rowMax?.deviceInfo).toBe('x'.repeat(150));

      const overLenRes = await request(app)
        .post('/api/v1/auth/customer/login')
        .send({
          email: 'dimas.aditya@gmail.com',
          password: TEST_DEFAULT_PASSWORD,
          deviceInfo: 'x'.repeat(151),
        });
      assertStandardErrorEnvelope(overLenRes, 400, 'VALIDATION_ERROR');
    });

    it('TC-AUTH-19: rejects invalid email & password length boundaries with 400 VALIDATION_ERROR', async () => {
      const invalidCases = [
        { password: TEST_DEFAULT_PASSWORD },
        { email: 'dimas@', password: TEST_DEFAULT_PASSWORD },
        { email: `${'a'.repeat(91)}@gmail.com`, password: TEST_DEFAULT_PASSWORD },
        { email: 'dimas.aditya@gmail.com', password: '1234567' },
        { email: 'dimas.aditya@gmail.com', password: 'a'.repeat(129) },
        { email: 'dimas.aditya@gmail.com', password: 12345678 },
      ];

      for (const body of invalidCases) {
        const res = await request(app).post('/api/v1/auth/customer/login').send(body);
        assertStandardErrorEnvelope(res, 400, 'VALIDATION_ERROR');
      }
    });

    it('TC-AUTH-20: rejects ADMIN_USERS credentials on customer login endpoint', async () => {
      const res = await request(app).post('/api/v1/auth/customer/login').send({
        email: 'budi.ops@bni.co.id',
        password: TEST_DEFAULT_PASSWORD,
      });

      assertStandardErrorEnvelope(res, 401, 'INVALID_CREDENTIALS');
    });

    it('TC-AUTH-21: supports concurrent multi-device customer logins with unique tokens and DB rows', async () => {
      const [resA, resB] = await Promise.all([
        request(app).post('/api/v1/auth/customer/login').send({
          email: 'dimas.aditya@gmail.com',
          password: TEST_DEFAULT_PASSWORD,
          deviceInfo: 'Device-A',
        }),
        request(app).post('/api/v1/auth/customer/login').send({
          email: 'dimas.aditya@gmail.com',
          password: TEST_DEFAULT_PASSWORD,
          deviceInfo: 'Device-B',
        }),
      ]);

      expect(resA.status).toBe(200);
      expect(resB.status).toBe(200);
      expect(resA.body.data.refreshToken).not.toBe(resB.body.data.refreshToken);

      const decA = jwt.decode(resA.body.data.accessToken) as jwt.JwtPayload;
      const decB = jwt.decode(resB.body.data.accessToken) as jwt.JwtPayload;
      expect(decA.jti).not.toBe(decB.jti);
      expect(authStore.refreshTokens).toHaveLength(2);
    });

    it('TC-AUTH-22: handles SQL injection strings and malformed JSON payloads safely', async () => {
      const sqliEmailRes = await request(app).post('/api/v1/auth/customer/login').send({
        email: "' OR '1'='1",
        password: TEST_DEFAULT_PASSWORD,
      });
      assertStandardErrorEnvelope(sqliEmailRes, 400, 'VALIDATION_ERROR');

      const sqliPassRes = await request(app).post('/api/v1/auth/customer/login').send({
        email: 'dimas.aditya+sqli@gmail.com',
        password: "' OR 1=1 --",
      });
      assertStandardErrorEnvelope(sqliPassRes, 401, 'INVALID_CREDENTIALS');

      const malformedJsonRes = await request(app)
        .post('/api/v1/auth/customer/login')
        .set('Content-Type', 'application/json')
        .send('{ bad json');
      expect(malformedJsonRes.status).toBe(400);
      expect(JSON.stringify(malformedJsonRes.body)).not.toContain('SyntaxError:');
    });
  });

  // =========================================================================
  // Suite 3: Admin Login (POST /api/v1/auth/admin/login)
  // =========================================================================
  describe('Suite 3: Admin Login (POST /api/v1/auth/admin/login)', () => {
    it('TC-AUTH-04: authenticates ADMIN_OPS, ADMIN_BIZ, and SUPER_ADMIN with exact roles and ADMIN_ID exclusive arc', async () => {
      const cases = [
        { username: 'budi.ops', expectedRole: 'ADMIN_OPS', adminId: fixtures.budi.adminId },
        { username: 'sari.biz', expectedRole: 'ADMIN_BIZ', adminId: fixtures.sari.adminId },
        { username: 'super.admin', expectedRole: 'SUPER_ADMIN', adminId: fixtures.superAdmin.adminId },
      ] as const;

      for (const c of cases) {
        const res = await request(app).post('/api/v1/auth/admin/login').send({
          username: c.username,
          password: TEST_DEFAULT_PASSWORD,
          deviceInfo: 'Chrome/130.0 (BNI Ops Portal)',
        });

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.message).toBe('Admin login successful');
        expect(res.body.data.expiresInSeconds).toBe(900);
        expect(res.body.data.actorType).toBe('ADMIN');
        expect(res.body.data.admin).toMatchObject({
          adminId: c.adminId,
          username: c.username,
          role: c.expectedRole,
          status: 'ACTIVE',
        });
        expect(res.body.data.admin.passwordHash).toBeUndefined();

        const accessPayload = jwt.verify(
          res.body.data.accessToken,
          TEST_JWT_ACCESS_SECRET
        ) as jwt.JwtPayload;
        expect(accessPayload.sub).toBe(c.adminId);
        expect(accessPayload.actorType).toBe('ADMIN');
        expect(accessPayload.role).toBe(c.expectedRole);
        expect(accessPayload.cif).toBeUndefined();
        expect(accessPayload.exp! - accessPayload.iat!).toBe(900);

        const rtRow = authStore.refreshTokens.find(
          (t) => t.tokenHash === sha256Hex(adminRefreshCookie(res))
        );
        expect(rtRow).toBeDefined();
        expect(rtRow!.adminId).toBe(c.adminId);
        expect(rtRow!.userId).toBeNull();
        expect(rtRow!.isRevoked).toBe(false);
      }
    });

    it('TC-AUTH-23: rejects wrong password or unknown admin username with 401 INVALID_CREDENTIALS', async () => {
      const wrongPw = await request(app).post('/api/v1/auth/admin/login').send({
        username: 'budi.ops',
        password: 'WrongPassword!',
      });
      const unknownUser = await request(app).post('/api/v1/auth/admin/login').send({
        username: 'unknown.admin',
        password: TEST_DEFAULT_PASSWORD,
      });

      assertStandardErrorEnvelope(wrongPw, 401, 'INVALID_CREDENTIALS');
      assertStandardErrorEnvelope(unknownUser, 401, 'INVALID_CREDENTIALS');
    });

    it('TC-AUTH-24: rejects suspended admin login with 403 ACCOUNT_SUSPENDED', async () => {
      const res = await request(app).post('/api/v1/auth/admin/login').send({
        username: 'suspended.ops',
        password: TEST_DEFAULT_PASSWORD,
      });

      assertStandardErrorEnvelope(res, 403, 'ACCOUNT_SUSPENDED');
      expect(authStore.refreshTokens).toHaveLength(0);
    });

    it('TC-AUTH-25: enforces Zod boundaries for admin username, password, and deviceInfo', async () => {
      const invalidBodies = [
        { username: 'ab', password: TEST_DEFAULT_PASSWORD },
        { username: 'a'.repeat(51), password: TEST_DEFAULT_PASSWORD },
        { username: 'budi.ops', password: '1234567' },
        { username: 'budi.ops', password: 'a'.repeat(129) },
        { username: 'budi.ops', password: TEST_DEFAULT_PASSWORD, deviceInfo: 'd'.repeat(151) },
      ];

      for (const body of invalidBodies) {
        const res = await request(app).post('/api/v1/auth/admin/login').send(body);
        assertStandardErrorEnvelope(res, 400, 'VALIDATION_ERROR');
      }

      // Valid syntax boundaries (3 chars, 50 chars) should reach auth lookup (401 not 400)
      const minSyntax = await request(app).post('/api/v1/auth/admin/login').send({
        username: 'abc',
        password: 'Abcdef1!',
      });
      expect(minSyntax.status).toBe(401);

      const maxSyntax = await request(app).post('/api/v1/auth/admin/login').send({
        username: 'u'.repeat(50),
        password: 'Abcdef1!',
      });
      expect(maxSyntax.status).toBe(401);
    });

    it('TC-AUTH-26: rejects customer credentials on admin login endpoint', async () => {
      const res = await request(app).post('/api/v1/auth/admin/login').send({
        username: 'dimas.aditya@gmail.com',
        password: TEST_DEFAULT_PASSWORD,
      });

      assertStandardErrorEnvelope(res, 401, 'INVALID_CREDENTIALS');
    });

    it('TC-AUTH-27: rejects corporate email submitted in admin username field', async () => {
      const res = await request(app).post('/api/v1/auth/admin/login').send({
        username: 'budi.ops@bni.co.id',
        password: TEST_DEFAULT_PASSWORD,
      });

      assertStandardErrorEnvelope(res, 401, 'INVALID_CREDENTIALS');
    });

    it('TC-AUTH-28: verifies Admin refresh token TTL is 1 day (86400s) vs Customer 7 days (604800s)', async () => {
      const adminRes = await request(app).post('/api/v1/auth/admin/login').send({
        username: 'budi.ops',
        password: TEST_DEFAULT_PASSWORD,
      });
      const custRes = await request(app).post('/api/v1/auth/customer/login').send({
        email: 'dimas.aditya@gmail.com',
        password: TEST_DEFAULT_PASSWORD,
      });

      expect(adminRes.status).toBe(200);
      expect(custRes.status).toBe(200);

      const adminRt = jwt.verify(
        adminRefreshCookie(adminRes),
        TEST_JWT_REFRESH_SECRET
      ) as jwt.JwtPayload;
      const custRt = jwt.verify(
        custRes.body.data.refreshToken,
        TEST_JWT_REFRESH_SECRET
      ) as jwt.JwtPayload;

      expect(adminRt.exp! - adminRt.iat!).toBe(86400);
      expect(custRt.exp! - custRt.iat!).toBe(604800);
    });
  });

  // =========================================================================
  // Suite 4: Refresh Token Rotation (POST /api/v1/auth/refresh)
  // =========================================================================
  describe('Suite 4: Refresh Token Rotation (POST /api/v1/auth/refresh)', () => {
    it('TC-AUTH-06: rotates customer refresh token, revokes old token, and issues working new token pair', async () => {
      const loginRes = await request(app).post('/api/v1/auth/customer/login').send({
        email: 'dimas.aditya@gmail.com',
        password: TEST_DEFAULT_PASSWORD,
      });
      expect(loginRes.status).toBe(200);
      const rt1 = loginRes.body.data.refreshToken as string;

      const refreshRes = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: rt1 });

      expect(refreshRes.status).toBe(200);
      expect(refreshRes.body.success).toBe(true);
      expect(refreshRes.body.data.expiresInSeconds).toBe(900);
      expect(refreshRes.body.data.actorType).toBe('CUSTOMER');
      const at2 = refreshRes.body.data.accessToken as string;
      const rt2 = refreshRes.body.data.refreshToken as string;
      expect(rt2).not.toBe(rt1);

      const oldRow = authStore.refreshTokens.find((t) => t.tokenHash === sha256Hex(rt1));
      const newRow = authStore.refreshTokens.find((t) => t.tokenHash === sha256Hex(rt2));
      expect(oldRow?.isRevoked).toBe(true);
      expect(newRow?.isRevoked).toBe(false);
      expect(newRow?.userId).toBe(fixtures.dimas.userId);
      expect(newRow?.adminId).toBeNull();

      const meRes = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${at2}`);
      expect(meRes.status).toBe(200);

      const secondRefresh = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: rt2 });
      expect(secondRefresh.status).toBe(200);
    });

    it('TC-AUTH-30: rotates admin refresh token preserving actorType, role, 1d TTL, and ADMIN_ID exclusive arc', async () => {
      const loginRes = await request(app).post('/api/v1/auth/admin/login').send({
        username: 'sari.biz',
        password: TEST_DEFAULT_PASSWORD,
      });
      expect(loginRes.status).toBe(200);
      const rt1 = adminRefreshCookie(loginRes);

      const refreshRes = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: rt1 });

      expect(refreshRes.status).toBe(200);
      expect(refreshRes.body.data.actorType).toBe('ADMIN');
      expect(refreshRes.body.data.expiresInSeconds).toBe(900);

      const newAccess = jwt.verify(
        refreshRes.body.data.accessToken,
        TEST_JWT_ACCESS_SECRET
      ) as jwt.JwtPayload;
      expect(newAccess.sub).toBe(fixtures.sari.adminId);
      expect(newAccess.actorType).toBe('ADMIN');
      expect(newAccess.role).toBe('ADMIN_BIZ');

      const newRefresh = jwt.verify(
        refreshRes.body.data.refreshToken,
        TEST_JWT_REFRESH_SECRET
      ) as jwt.JwtPayload;
      expect(newRefresh.exp! - newRefresh.iat!).toBe(86400);

      const oldRow = authStore.refreshTokens.find((t) => t.tokenHash === sha256Hex(rt1));
      const newRow = authStore.refreshTokens.find(
        (t) => t.tokenHash === sha256Hex(refreshRes.body.data.refreshToken)
      );
      expect(oldRow?.isRevoked).toBe(true);
      expect(newRow?.userId).toBeNull();
      expect(newRow?.adminId).toBe(fixtures.sari.adminId);
    });

    it('TC-AUTH-31: rejects replay of already-rotated refresh token with 401 TOKEN_REVOKED', async () => {
      const loginRes = await request(app).post('/api/v1/auth/customer/login').send({
        email: 'dimas.aditya@gmail.com',
        password: TEST_DEFAULT_PASSWORD,
      });
      expect(loginRes.status).toBe(200);
      const rt1 = loginRes.body.data.refreshToken as string;

      const firstRotate = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: rt1 });
      expect(firstRotate.status).toBe(200);

      const replayRes = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: rt1 });
      assertStandardErrorEnvelope(replayRes, 401, 'TOKEN_REVOKED');

      // Reuse detection: the replay also revokes the rotated successor (same token family).
      const successorRes = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: firstRotate.body.data.refreshToken });
      assertStandardErrorEnvelope(successorRes, 401, 'TOKEN_REVOKED');
    });

    it('TC-AUTH-32: rejects expired refresh token (both expired JWT and expired DB EXPIRES_AT) with 401 TOKEN_EXPIRED', async () => {
      // Case A: Expired JWT exp
      const expiredJwt = buildRefreshJwt(
        { sub: fixtures.dimas.userId, actorType: 'CUSTOMER', cif: 'CIF991001' },
        { expiresIn: -10 }
      );
      authStore.saveRefreshToken({
        userId: fixtures.dimas.userId,
        adminId: null,
        tokenHash: sha256Hex(expiredJwt),
        expiresAt: new Date(Date.now() + 86400_000),
        isRevoked: false,
      });
      const resA = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: expiredJwt });
      assertStandardErrorEnvelope(resA, 401, 'TOKEN_EXPIRED');

      // Case B: Unexpired JWT but DB EXPIRES_AT in the past
      const dbExpiredJwt = buildRefreshJwt({
        sub: fixtures.dimas.userId,
        actorType: 'CUSTOMER',
        cif: 'CIF991001',
      });
      authStore.saveRefreshToken({
        userId: fixtures.dimas.userId,
        adminId: null,
        tokenHash: sha256Hex(dbExpiredJwt),
        expiresAt: new Date(Date.now() - 60_000),
        isRevoked: false,
      });
      const resB = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: dbExpiredJwt });
      assertStandardErrorEnvelope(resB, 401, 'TOKEN_EXPIRED');
    });

    it('TC-AUTH-33: rejects valid refresh JWT not persisted in REFRESH_TOKENS with 401 TOKEN_NOT_FOUND', async () => {
      const orphanRt = buildRefreshJwt({
        sub: fixtures.dimas.userId,
        actorType: 'CUSTOMER',
        cif: 'CIF991001',
      });

      const res = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: orphanRt });
      assertStandardErrorEnvelope(res, 401, 'TOKEN_NOT_FOUND');
    });

    it('TC-AUTH-34: rejects tampered signature, wrong secret, and Access Token submitted to /refresh', async () => {
      const loginRes = await request(app).post('/api/v1/auth/customer/login').send({
        email: 'dimas.aditya@gmail.com',
        password: TEST_DEFAULT_PASSWORD,
      });
      expect(loginRes.status).toBe(200);

      const tampered = tamperJwtSignature(loginRes.body.data.refreshToken);
      const wrongSecret = buildRefreshJwt(
        { sub: fixtures.dimas.userId, actorType: 'CUSTOMER' },
        { secret: 'different-secret-key-min-32-chars!!' }
      );
      const accessAsRefresh = loginRes.body.data.accessToken as string;

      for (const candidate of [tampered, wrongSecret, accessAsRefresh]) {
        const res = await request(app)
          .post('/api/v1/auth/refresh')
          .send({ refreshToken: candidate });
        assertStandardErrorEnvelope(res, 401);
      }
    });

    it('TC-AUTH-35: rejects refresh when customer or admin becomes SUSPENDED after login', async () => {
      const loginRes = await request(app).post('/api/v1/auth/customer/login').send({
        email: 'dimas.aditya@gmail.com',
        password: TEST_DEFAULT_PASSWORD,
      });
      expect(loginRes.status).toBe(200);
      const rt = loginRes.body.data.refreshToken as string;

      fixtures.dimas.status = 'SUSPENDED';

      const res = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: rt });
      assertStandardErrorEnvelope(res, 403, 'ACCOUNT_SUSPENDED');
    });

    it('TC-AUTH-36: enforces Zod validation on /refresh (missing, empty, 19 chars, non-string)', async () => {
      // No body token and no cookie: nothing to rotate.
      const missing = await request(app).post('/api/v1/auth/refresh').send({});
      assertStandardErrorEnvelope(missing, 401, 'TOKEN_NOT_FOUND');

      const invalidBodies = [
        { refreshToken: '' },
        { refreshToken: '1234567890123456789' },
        { refreshToken: 12345678901234567890 },
      ];
      for (const body of invalidBodies) {
        const res = await request(app).post('/api/v1/auth/refresh').send(body);
        assertStandardErrorEnvelope(res, 400, 'VALIDATION_ERROR');
      }
    });

    it('TC-AUTH-38: concurrent double-refresh race allows at most one success and rejects the second', async () => {
      const loginRes = await request(app).post('/api/v1/auth/customer/login').send({
        email: 'dimas.aditya@gmail.com',
        password: TEST_DEFAULT_PASSWORD,
      });
      expect(loginRes.status).toBe(200);
      const rt = loginRes.body.data.refreshToken as string;

      const [r1, r2] = await Promise.all([
        request(app).post('/api/v1/auth/refresh').send({ refreshToken: rt }),
        request(app).post('/api/v1/auth/refresh').send({ refreshToken: rt }),
      ]);

      const statuses = [r1.status, r2.status].sort();
      expect(statuses).toEqual([200, 401]);
    });
  });

  // =========================================================================
  // Suite 5: Logout & Session Revocation (POST /api/v1/auth/logout)
  // =========================================================================
  describe('Suite 5: Logout & Session Revocation (POST /api/v1/auth/logout)', () => {
    it('TC-AUTH-07: revokes customer & admin refresh tokens and blocks subsequent /refresh with 401 TOKEN_REVOKED', async () => {
      const custLogin = await request(app).post('/api/v1/auth/customer/login').send({
        email: 'dimas.aditya@gmail.com',
        password: TEST_DEFAULT_PASSWORD,
      });
      expect(custLogin.status).toBe(200);
      const custRt = custLogin.body.data.refreshToken as string;

      const custLogout = await request(app)
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${custLogin.body.data.accessToken}`)
        .send({ refreshToken: custRt });
      expect(custLogout.status).toBe(200);
      expect(custLogout.body.success).toBe(true);
      expect(
        authStore.refreshTokens.find((t) => t.tokenHash === sha256Hex(custRt))?.isRevoked
      ).toBe(true);

      const custRetry = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: custRt });
      assertStandardErrorEnvelope(custRetry, 401, 'TOKEN_REVOKED');

      const admLogin = await request(app).post('/api/v1/auth/admin/login').send({
        username: 'budi.ops',
        password: TEST_DEFAULT_PASSWORD,
      });
      expect(admLogin.status).toBe(200);
      const admRt = adminRefreshCookie(admLogin);

      const admLogout = await request(app)
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${admLogin.body.data.accessToken}`)
        .send({ refreshToken: admRt });
      expect(admLogout.status).toBe(200);

      const admRetry = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: admRt });
      assertStandardErrorEnvelope(admRetry, 401, 'TOKEN_REVOKED');
    });

    it('TC-AUTH-39: idempotent double logout returns 200 OK', async () => {
      const loginRes = await request(app).post('/api/v1/auth/customer/login').send({
        email: 'dimas.aditya@gmail.com',
        password: TEST_DEFAULT_PASSWORD,
      });
      expect(loginRes.status).toBe(200);
      const rt = loginRes.body.data.refreshToken as string;

      const first = await request(app).post('/api/v1/auth/logout').send({ refreshToken: rt });
      const second = await request(app).post('/api/v1/auth/logout').send({ refreshToken: rt });
      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
    });

    it('TC-AUTH-40: unauthenticated logout with unknown valid-format token returns 200 OK without modifying active tokens', async () => {
      const loginRes = await request(app).post('/api/v1/auth/customer/login').send({
        email: 'dimas.aditya@gmail.com',
        password: TEST_DEFAULT_PASSWORD,
      });
      expect(loginRes.status).toBe(200);
      const activeRt = loginRes.body.data.refreshToken as string;

      const res = await request(app)
        .post('/api/v1/auth/logout')
        .send({ refreshToken: 'unknown_refresh_token_0123456789abcdefghij' });
      expect(res.status).toBe(200);

      expect(
        authStore.refreshTokens.find((t) => t.tokenHash === sha256Hex(activeRt))?.isRevoked
      ).toBe(false);
    });

    it('TC-AUTH-41: prevents authenticated User A from revoking User B refresh token', async () => {
      const loginA = await request(app).post('/api/v1/auth/customer/login').send({
        email: 'dimas.aditya@gmail.com',
        password: TEST_DEFAULT_PASSWORD,
      });
      const loginB = await request(app).post('/api/v1/auth/customer/login').send({
        email: 'ratna.sari@gmail.com',
        password: TEST_DEFAULT_PASSWORD,
      });
      expect(loginA.status).toBe(200);
      expect(loginB.status).toBe(200);

      const rtB = loginB.body.data.refreshToken as string;
      const crossLogout = await request(app)
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${loginA.body.data.accessToken}`)
        .send({ refreshToken: rtB });

      expect([403, 404]).toContain(crossLogout.status);
      expect(
        authStore.refreshTokens.find((t) => t.tokenHash === sha256Hex(rtB))?.isRevoked
      ).toBe(false);

      const refreshB = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: rtB });
      expect(refreshB.status).toBe(200);
    });

    it('TC-AUTH-42: rejects missing or <20 char refreshToken on /logout with 400 VALIDATION_ERROR', async () => {
      const missingRes = await request(app).post('/api/v1/auth/logout').send({});
      const shortRes = await request(app)
        .post('/api/v1/auth/logout')
        .send({ refreshToken: 'short-token-19chars' });

      // No body token and no cookie: logout just clears the cookie (idempotent).
      expect(missingRes.status).toBe(200);
      expect(missingRes.body.data.revoked).toBe(false);
      assertStandardErrorEnvelope(shortRes, 400, 'VALIDATION_ERROR');
    });

    it('admin web session: refresh and logout via httpOnly cookie, token never in body', async () => {
      const login = await request(app).post('/api/v1/auth/admin/login').send({
        username: 'budi.ops',
        password: TEST_DEFAULT_PASSWORD,
      });
      expect(login.status).toBe(200);
      expect(login.body.data.refreshToken).toBeUndefined();
      const rt1 = adminRefreshCookie(login);

      const refreshed = await request(app).post('/api/v1/auth/refresh').set('Cookie', `subsync_rt=${rt1}`).send({});
      expect(refreshed.status).toBe(200);
      expect(refreshed.body.data.refreshToken).toBeUndefined();
      const rt2 = adminRefreshCookie(refreshed);
      expect(rt2).not.toBe(rt1);
      expect(authStore.refreshTokens.find((t) => t.tokenHash === sha256Hex(rt1))?.isRevoked).toBe(true);

      const out = await request(app).post('/api/v1/auth/logout').set('Cookie', `subsync_rt=${rt2}`).send({});
      expect(out.status).toBe(200);
      expect(out.body.data.revoked).toBe(true);
      expect(String(out.headers['set-cookie'])).toMatch(/subsync_rt=;/);
    });

    it('TC-AUTH-43: revoking Device 1 leaves Device 2 refresh session active', async () => {
      const dev1 = await request(app).post('/api/v1/auth/customer/login').send({
        email: 'dimas.aditya@gmail.com',
        password: TEST_DEFAULT_PASSWORD,
        deviceInfo: 'Device-1',
      });
      const dev2 = await request(app).post('/api/v1/auth/customer/login').send({
        email: 'dimas.aditya@gmail.com',
        password: TEST_DEFAULT_PASSWORD,
        deviceInfo: 'Device-2',
      });
      expect(dev1.status).toBe(200);
      expect(dev2.status).toBe(200);

      const logout1 = await request(app)
        .post('/api/v1/auth/logout')
        .send({ refreshToken: dev1.body.data.refreshToken });
      expect(logout1.status).toBe(200);

      const refresh1 = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: dev1.body.data.refreshToken });
      assertStandardErrorEnvelope(refresh1, 401, 'TOKEN_REVOKED');

      const refresh2 = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: dev2.body.data.refreshToken });
      expect(refresh2.status).toBe(200);
    });
  });

  // =========================================================================
  // Suite 6: Current Profile & Bearer JWT Middleware (GET /api/v1/auth/me)
  // =========================================================================
  describe('Suite 6: Current Profile & Bearer JWT Middleware (GET /api/v1/auth/me)', () => {
    it('TC-AUTH-44: returns safe customer profile without passwordHash', async () => {
      const token = buildAccessJwt({
        sub: fixtures.dimas.userId,
        actorType: 'CUSTOMER',
        cif: 'CIF991001',
      });

      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.actorType).toBe('CUSTOMER');
      expect(res.body.data.user).toMatchObject({
        userId: fixtures.dimas.userId,
        cifNumber: 'CIF991001',
        email: 'dimas.aditya@gmail.com',
        fullName: 'Dimas Aditya',
        phoneNumber: '081298765432',
        status: 'ACTIVE',
      });
      expect(res.body.data.user.passwordHash).toBeUndefined();
    });

    it('TC-AUTH-45: returns safe admin profile including role without passwordHash', async () => {
      const token = buildAccessJwt({
        sub: fixtures.budi.adminId,
        actorType: 'ADMIN',
        role: 'ADMIN_OPS',
      });

      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.actorType).toBe('ADMIN');
      expect(res.body.data.admin).toMatchObject({
        adminId: fixtures.budi.adminId,
        username: 'budi.ops',
        email: 'budi.ops@bni.co.id',
        fullName: 'Budi Hartanto',
        role: 'ADMIN_OPS',
        status: 'ACTIVE',
      });
      expect(res.body.data.admin.passwordHash).toBeUndefined();
    });

    it('TC-AUTH-46: rejects missing, empty, or malformed Authorization headers with 401', async () => {
      const resNoHeader = await request(app).get('/api/v1/auth/me');
      const resEmpty = await request(app).get('/api/v1/auth/me').set('Authorization', '');
      const resBasic = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', 'Basic dXNlcjpwYXNz');
      const resEmptyBearer = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', 'Bearer ');
      const resGarbage = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', 'Bearer not.a.jwt');

      for (const res of [resNoHeader, resEmpty, resBasic, resEmptyBearer, resGarbage]) {
        assertStandardErrorEnvelope(res, 401);
      }
    });

    it('TC-AUTH-47: returns 401 with exact error.code TOKEN_EXPIRED for expired Access JWT', async () => {
      const expiredToken = buildAccessJwt(
        { sub: fixtures.dimas.userId, actorType: 'CUSTOMER', cif: 'CIF991001' },
        { expiresIn: -10 }
      );

      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${expiredToken}`);

      assertStandardErrorEnvelope(res, 401, 'TOKEN_EXPIRED');
    });

    it('TC-AUTH-48: rejects tampered JWT, alg:none forged JWT, and Refresh Token used as Bearer', async () => {
      const validAccess = buildAccessJwt({
        sub: fixtures.dimas.userId,
        actorType: 'CUSTOMER',
        cif: 'CIF991001',
      });
      const tampered = tamperJwtSignature(validAccess);
      const algNone = buildAlgNoneJwt({
        sub: fixtures.dimas.userId,
        actorType: 'CUSTOMER',
        cif: 'CIF991001',
      });
      const refreshAsBearer = buildRefreshJwt({
        sub: fixtures.dimas.userId,
        actorType: 'CUSTOMER',
        cif: 'CIF991001',
      });

      for (const token of [tampered, algNone, refreshAsBearer]) {
        const res = await request(app)
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${token}`);
        assertStandardErrorEnvelope(res, 401);
      }
    });

    it('TC-AUTH-49: rejects suspended customer calling /me with unexpired Access JWT (403 ACCOUNT_SUSPENDED)', async () => {
      const token = buildAccessJwt({
        sub: fixtures.dimas.userId,
        actorType: 'CUSTOMER',
        cif: 'CIF991001',
      });
      fixtures.dimas.status = 'SUSPENDED';

      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${token}`);

      assertStandardErrorEnvelope(res, 403, 'ACCOUNT_SUSPENDED');
    });

    it('TC-AUTH-50: echoes x-request-id across auth success and error responses', async () => {
      const okRes = await request(app)
        .post('/api/v1/auth/customer/login')
        .set('x-request-id', 'qa-trace-auth-001')
        .send({ email: 'dimas.aditya@gmail.com', password: TEST_DEFAULT_PASSWORD });
      expect(okRes.status).toBe(200);
      expect(okRes.headers['x-request-id']).toBe('qa-trace-auth-001');

      const errRes = await request(app)
        .post('/api/v1/auth/customer/login')
        .set('x-request-id', 'qa-trace-auth-002')
        .send({ email: 'dimas.aditya@gmail.com', password: 'WrongPassword!' });
      assertStandardErrorEnvelope(errRes, 401, 'INVALID_CREDENTIALS');
      expect(errRes.headers['x-request-id']).toBe('qa-trace-auth-002');
      expect(errRes.body.error.requestId).toBe('qa-trace-auth-002');
    });
  });

  // =========================================================================
  // Suite 7: Domain Isolation & RBAC Authorization
  // =========================================================================
  describe('Suite 7: Domain Isolation & RBAC Authorization', () => {
    it('TC-AUTH-05: rejects bidirectional cross-domain calls with 403 FORBIDDEN', async () => {
      const custToken = buildAccessJwt({
        sub: fixtures.dimas.userId,
        actorType: 'CUSTOMER',
        cif: 'CIF991001',
      });
      const opsToken = buildAccessJwt({
        sub: fixtures.budi.adminId,
        actorType: 'ADMIN',
        role: 'ADMIN_OPS',
      });
      const superToken = buildAccessJwt({
        sub: fixtures.superAdmin.adminId,
        actorType: 'ADMIN',
        role: 'SUPER_ADMIN',
      });

      const customerCallingAdmin = await Promise.all([
        request(app).get('/api/v1/admin/billers').set('Authorization', `Bearer ${custToken}`),
        request(app)
          .get('/api/v1/admin/transactions/batches/today')
          .set('Authorization', `Bearer ${custToken}`),
        request(app)
          .get('/api/v1/admin/scheduler/status')
          .set('Authorization', `Bearer ${custToken}`),
        request(app)
          .get('/api/v1/admin/analytics/fbi-summary')
          .set('Authorization', `Bearer ${custToken}`),
      ]);
      for (const res of customerCallingAdmin) {
        assertStandardErrorEnvelope(res, 403, 'FORBIDDEN');
      }

      const adminCallingCustomer = await Promise.all([
        request(app).get('/api/v1/accounts/me').set('Authorization', `Bearer ${opsToken}`),
        request(app).get('/api/v1/subscriptions').set('Authorization', `Bearer ${opsToken}`),
        request(app)
          .get('/api/v1/notifications/preferences')
          .set('Authorization', `Bearer ${opsToken}`),
        request(app)
          .post('/api/v1/auth/biometrics/enroll')
          .set('Authorization', `Bearer ${superToken}`)
          .send({ deviceId: 'dev-01', publicKey: rsaKeyPair.publicKeyBase64 }),
      ]);
      for (const res of adminCallingCustomer) {
        assertStandardErrorEnvelope(res, 403, 'FORBIDDEN');
      }
    });

    it('TC-AUTH-52: denies ADMIN_OPS access to ADMIN_BIZ-exclusive Biller CRUD & Analytics routes (403)', async () => {
      const opsToken = buildAccessJwt({
        sub: fixtures.budi.adminId,
        actorType: 'ADMIN',
        role: 'ADMIN_OPS',
      });

      const responses = await Promise.all([
        request(app)
          .post('/api/v1/admin/billers')
          .set('Authorization', `Bearer ${opsToken}`)
          .send({}),
        request(app)
          .put('/api/v1/admin/billers/1')
          .set('Authorization', `Bearer ${opsToken}`)
          .send({}),
        request(app)
          .get('/api/v1/admin/analytics/fbi-summary')
          .set('Authorization', `Bearer ${opsToken}`),
        request(app)
          .get('/api/v1/admin/analytics/billers')
          .set('Authorization', `Bearer ${opsToken}`),
        request(app)
          .get('/api/v1/admin/analytics/mandates')
          .set('Authorization', `Bearer ${opsToken}`),
        request(app)
          .get('/api/v1/admin/analytics/export')
          .set('Authorization', `Bearer ${opsToken}`),
      ]);

      for (const res of responses) {
        assertStandardErrorEnvelope(res, 403, 'FORBIDDEN');
      }
    });

    it('TC-AUTH-54: denies ADMIN_BIZ access to ADMIN_OPS-exclusive Transactions Ops & Scheduler Run routes (403)', async () => {
      const bizToken = buildAccessJwt({
        sub: fixtures.sari.adminId,
        actorType: 'ADMIN',
        role: 'ADMIN_BIZ',
      });

      const responses = await Promise.all([
        request(app)
          .get('/api/v1/admin/transactions/batches/today')
          .set('Authorization', `Bearer ${bizToken}`),
        request(app)
          .post('/api/v1/admin/transactions/retry-queue')
          .set('Authorization', `Bearer ${bizToken}`),
        request(app)
          .get('/api/v1/admin/transactions/audit')
          .set('Authorization', `Bearer ${bizToken}`),
        request(app)
          .post('/api/v1/admin/scheduler/run-reminders')
          .set('Authorization', `Bearer ${bizToken}`),
        request(app)
          .post('/api/v1/admin/scheduler/run-debits')
          .set('Authorization', `Bearer ${bizToken}`),
      ]);

      for (const res of responses) {
        assertStandardErrorEnvelope(res, 403, 'FORBIDDEN');
      }
    });

    it('TC-AUTH-56: denies SUPER_ADMIN access to Customer-only routes including biometrics (403)', async () => {
      const superToken = buildAccessJwt({
        sub: fixtures.superAdmin.adminId,
        actorType: 'ADMIN',
        role: 'SUPER_ADMIN',
      });

      const bioRes = await request(app)
        .post('/api/v1/auth/biometrics/enroll')
        .set('Authorization', `Bearer ${superToken}`)
        .send({ deviceId: 'dev-super-01', publicKey: rsaKeyPair.publicKeyBase64 });
      assertStandardErrorEnvelope(bioRes, 403, 'FORBIDDEN');

      const accRes = await request(app)
        .get('/api/v1/accounts/me')
        .set('Authorization', `Bearer ${superToken}`);
      assertStandardErrorEnvelope(accRes, 403, 'FORBIDDEN');
    });
  });

  // =========================================================================
  // Suite 8: Device Biometrics (Enroll, Challenge, Verify, Revoke)
  // =========================================================================
  describe('Suite 8: Device Biometrics (FT-MND-01)', () => {
    let dimasToken: string;
    let ratnaToken: string;

    beforeEach(() => {
      dimasToken = buildAccessJwt({
        sub: fixtures.dimas.userId,
        actorType: 'CUSTOMER',
        cif: 'CIF991001',
      });
      ratnaToken = buildAccessJwt({
        sub: fixtures.ratna.userId,
        actorType: 'CUSTOMER',
        cif: 'CIF991002',
      });
    });

    it('TC-AUTH-59: enrolls valid RSA-2048 SPKI public key', async () => {
      const res = await request(app)
        .post('/api/v1/auth/biometrics/enroll')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          deviceId: 'device-rsa-qa-001',
          publicKey: rsaKeyPair.publicKeyBase64,
        });

      expect([200, 201]).toContain(res.status);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toMatchObject({
        biometricId: expect.any(Number),
        deviceId: 'device-rsa-qa-001',
        isActive: true,
      });

      const dbRow = authStore.biometrics.find(
        (b) => b.userId === fixtures.dimas.userId && b.deviceId === 'device-rsa-qa-001'
      );
      expect(dbRow).toBeDefined();
      expect(dbRow!.isActive).toBe(true);
      expect(dbRow!.lastUsedAt).toBeNull();
    });

    it('TC-AUTH-60: enrolls valid ECDSA P-256 SPKI public key', async () => {
      const res = await request(app)
        .post('/api/v1/auth/biometrics/enroll')
        .set('Authorization', `Bearer ${ratnaToken}`)
        .send({
          deviceId: 'device-ec-qa-001',
          publicKey: ecKeyPair.publicKeyBase64,
        });

      expect([200, 201]).toContain(res.status);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toMatchObject({
        biometricId: expect.any(Number),
        deviceId: 'device-ec-qa-001',
        isActive: true,
      });
    });

    it('TC-AUTH-61: upserts (userId, deviceId) on re-enrollment and reactivates revoked device without uq_user_device error', async () => {
      const firstEnroll = await request(app)
        .post('/api/v1/auth/biometrics/enroll')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'device-upsert-001', publicKey: rsaKeyPair.publicKeyBase64 });
      expect([200, 201]).toContain(firstEnroll.status);

      const revokeRes = await request(app)
        .delete('/api/v1/auth/biometrics/device-upsert-001')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(revokeRes.status).toBe(200);

      const reEnroll = await request(app)
        .post('/api/v1/auth/biometrics/enroll')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'device-upsert-001', publicKey: rsaWrongKeyPair.publicKeyBase64 });
      expect([200, 201]).toContain(reEnroll.status);

      const matchingRows = authStore.biometrics.filter(
        (b) => b.userId === fixtures.dimas.userId && b.deviceId === 'device-upsert-001'
      );
      expect(matchingRows).toHaveLength(1);
      expect(matchingRows[0].isActive).toBe(true);
      expect(matchingRows[0].publicKey).toBe(rsaWrongKeyPair.publicKeyBase64);
    });

    it('TC-AUTH-62: isolates identical deviceId across two different customers', async () => {
      const res1 = await request(app)
        .post('/api/v1/auth/biometrics/enroll')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'shared-emulator-01', publicKey: rsaKeyPair.publicKeyBase64 });
      const res2 = await request(app)
        .post('/api/v1/auth/biometrics/enroll')
        .set('Authorization', `Bearer ${ratnaToken}`)
        .send({ deviceId: 'shared-emulator-01', publicKey: ecKeyPair.publicKeyBase64 });

      expect([200, 201]).toContain(res1.status);
      expect([200, 201]).toContain(res2.status);
      expect(authStore.biometrics.filter((b) => b.deviceId === 'shared-emulator-01')).toHaveLength(2);
    });

    it('TC-AUTH-63: rejects malformed, non-key, and private keys with 400 INVALID_PUBLIC_KEY', async () => {
      const invalidKeys = [
        'A'.repeat(46) + '==',
        rsaKeyPair.privateKeyPem.slice(0, 900),
        rsaKeyPair.publicKeyBase64.slice(0, 80),
      ];

      for (const publicKey of invalidKeys) {
        const res = await request(app)
          .post('/api/v1/auth/biometrics/enroll')
          .set('Authorization', `Bearer ${dimasToken}`)
          .send({ deviceId: 'device-bad-key', publicKey });
        assertStandardErrorEnvelope(res, 400, 'INVALID_PUBLIC_KEY');
      }
      expect(authStore.biometrics).toHaveLength(0);
    });

    it('TC-AUTH-64: enforces Zod field length boundaries on /biometrics/enroll', async () => {
      const invalidPayloads = [
        { deviceId: 'ab', publicKey: rsaKeyPair.publicKeyBase64 },
        { deviceId: 'd'.repeat(101), publicKey: rsaKeyPair.publicKeyBase64 },
        { deviceId: 'device-ok-01', publicKey: 'k'.repeat(31) },
        { deviceId: 'device-ok-01', publicKey: 'k'.repeat(1001) },
      ];
      for (const body of invalidPayloads) {
        const res = await request(app)
          .post('/api/v1/auth/biometrics/enroll')
          .set('Authorization', `Bearer ${dimasToken}`)
          .send(body);
        assertStandardErrorEnvelope(res, 400, 'VALIDATION_ERROR');
      }
    });

    it('TC-AUTH-65: blocks unauthenticated (401) and Admin (403) callers on all /biometrics/* endpoints', async () => {
      const adminToken = buildAccessJwt({
        sub: fixtures.budi.adminId,
        actorType: 'ADMIN',
        role: 'ADMIN_OPS',
      });

      const unauthCalls = [
        request(app)
          .post('/api/v1/auth/biometrics/enroll')
          .send({ deviceId: 'dev-1', publicKey: rsaKeyPair.publicKeyBase64 }),
        request(app).post('/api/v1/auth/biometrics/challenge').send({ deviceId: 'dev-1' }),
        request(app)
          .post('/api/v1/auth/biometrics/verify')
          .send({ deviceId: 'dev-1', challenge: 'c'.repeat(32), signature: 's'.repeat(32) }),
        request(app).delete('/api/v1/auth/biometrics/dev-1'),
      ];
      for (const res of await Promise.all(unauthCalls)) {
        assertStandardErrorEnvelope(res, 401);
      }

      const adminCalls = [
        request(app)
          .post('/api/v1/auth/biometrics/enroll')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ deviceId: 'dev-1', publicKey: rsaKeyPair.publicKeyBase64 }),
        request(app)
          .post('/api/v1/auth/biometrics/challenge')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ deviceId: 'dev-1' }),
        request(app)
          .post('/api/v1/auth/biometrics/verify')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ deviceId: 'dev-1', challenge: 'c'.repeat(32), signature: 's'.repeat(32) }),
        request(app)
          .delete('/api/v1/auth/biometrics/dev-1')
          .set('Authorization', `Bearer ${adminToken}`),
      ];
      for (const res of await Promise.all(adminCalls)) {
        assertStandardErrorEnvelope(res, 403, 'FORBIDDEN');
      }
    });

    it('TC-AUTH-66: generates distinct CSPRNG 32-byte hex challenges with 120s TTL', async () => {
      const enrollRes = await request(app)
        .post('/api/v1/auth/biometrics/enroll')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'device-rsa-qa-001', publicKey: rsaKeyPair.publicKeyBase64 });
      expect([200, 201]).toContain(enrollRes.status);

      const ch1 = await request(app)
        .post('/api/v1/auth/biometrics/challenge')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'device-rsa-qa-001' });
      const ch2 = await request(app)
        .post('/api/v1/auth/biometrics/challenge')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'device-rsa-qa-001' });

      expect(ch1.status).toBe(200);
      expect(ch2.status).toBe(200);
      expect(ch1.body.data.expiresInSeconds).toBe(120);
      expect(ch1.body.data.challenge).toMatch(/^[0-9a-f]{64}$/i);
      expect(ch2.body.data.challenge).toMatch(/^[0-9a-f]{64}$/i);
      expect(ch1.body.data.challenge).not.toBe(ch2.body.data.challenge);
    });

    it('TC-AUTH-67: rejects challenge request for unregistered device or another customer device (404)', async () => {
      await request(app)
        .post('/api/v1/auth/biometrics/enroll')
        .set('Authorization', `Bearer ${ratnaToken}`)
        .send({ deviceId: 'device-ec-ratna', publicKey: ecKeyPair.publicKeyBase64 });

      const unknownRes = await request(app)
        .post('/api/v1/auth/biometrics/challenge')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'unknown-device-999' });
      const crossUserRes = await request(app)
        .post('/api/v1/auth/biometrics/challenge')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'device-ec-ratna' });

      assertStandardErrorEnvelope(unknownRes, 404);
      assertStandardErrorEnvelope(crossUserRes, 404);
    });

    it('TC-AUTH-68: enforces Zod boundaries on /biometrics/challenge', async () => {
      const shortRes = await request(app)
        .post('/api/v1/auth/biometrics/challenge')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'ab' });
      const longRes = await request(app)
        .post('/api/v1/auth/biometrics/challenge')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'd'.repeat(101) });

      assertStandardErrorEnvelope(shortRes, 400, 'VALIDATION_ERROR');
      assertStandardErrorEnvelope(longRes, 400, 'VALIDATION_ERROR');
    });

    it('TC-AUTH-08: verifies RSA-SHA256 & ECDSA-SHA256 signatures (updates LAST_USED_AT) and rejects tampered/wrong-key signatures', async () => {
      // RSA-2048 valid flow
      const enrollRsa = await request(app)
        .post('/api/v1/auth/biometrics/enroll')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'device-rsa-001', publicKey: rsaKeyPair.publicKeyBase64 });
      expect([200, 201]).toContain(enrollRsa.status);

      const chRsa = await request(app)
        .post('/api/v1/auth/biometrics/challenge')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'device-rsa-001' });
      expect(chRsa.status).toBe(200);

      const sigRsa = signBiometricChallenge(chRsa.body.data.challenge, rsaKeyPair.privateKeyPem);
      const verifyRsa = await request(app)
        .post('/api/v1/auth/biometrics/verify')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          deviceId: 'device-rsa-001',
          challenge: chRsa.body.data.challenge,
          signature: sigRsa,
        });
      expect(verifyRsa.status).toBe(200);
      expect(verifyRsa.body.success).toBe(true);
      expect(verifyRsa.body.data.biometricAssertionToken).toBeTruthy();

      const rsaRow = authStore.biometrics.find(
        (b) => b.userId === fixtures.dimas.userId && b.deviceId === 'device-rsa-001'
      );
      expect(rsaRow?.lastUsedAt).toBeInstanceOf(Date);
      const recordedLastUsed = rsaRow!.lastUsedAt!;

      // ECDSA P-256 valid flow
      const enrollEc = await request(app)
        .post('/api/v1/auth/biometrics/enroll')
        .set('Authorization', `Bearer ${ratnaToken}`)
        .send({ deviceId: 'device-ec-001', publicKey: ecKeyPair.publicKeyBase64 });
      expect([200, 201]).toContain(enrollEc.status);

      const chEc = await request(app)
        .post('/api/v1/auth/biometrics/challenge')
        .set('Authorization', `Bearer ${ratnaToken}`)
        .send({ deviceId: 'device-ec-001' });
      expect(chEc.status).toBe(200);

      const sigEc = signBiometricChallenge(chEc.body.data.challenge, ecKeyPair.privateKeyPem);
      const verifyEc = await request(app)
        .post('/api/v1/auth/biometrics/verify')
        .set('Authorization', `Bearer ${ratnaToken}`)
        .send({
          deviceId: 'device-ec-001',
          challenge: chEc.body.data.challenge,
          signature: sigEc,
        });
      expect(verifyEc.status).toBe(200);
      expect(verifyEc.body.data.biometricAssertionToken).toBeTruthy();

      // Tampered signature
      const chTamper = await request(app)
        .post('/api/v1/auth/biometrics/challenge')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'device-rsa-001' });
      expect(chTamper.status).toBe(200);
      const validSig = signBiometricChallenge(chTamper.body.data.challenge, rsaKeyPair.privateKeyPem);
      const tamperedSig =
        (validSig[0] === 'A' ? 'B' : 'A') + (validSig[1] === 'C' ? 'D' : 'C') + validSig.slice(2);

      const verifyTampered = await request(app)
        .post('/api/v1/auth/biometrics/verify')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          deviceId: 'device-rsa-001',
          challenge: chTamper.body.data.challenge,
          signature: tamperedSig,
        });
      assertStandardErrorEnvelope(verifyTampered, 401, 'INVALID_BIOMETRIC_SIGNATURE');
      expect(rsaRow!.lastUsedAt).toEqual(recordedLastUsed);

      // Wrong private key
      const chWrongKey = await request(app)
        .post('/api/v1/auth/biometrics/challenge')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'device-rsa-001' });
      expect(chWrongKey.status).toBe(200);
      const wrongSig = signBiometricChallenge(
        chWrongKey.body.data.challenge,
        rsaWrongKeyPair.privateKeyPem
      );

      const verifyWrongKey = await request(app)
        .post('/api/v1/auth/biometrics/verify')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          deviceId: 'device-rsa-001',
          challenge: chWrongKey.body.data.challenge,
          signature: wrongSig,
        });
      assertStandardErrorEnvelope(verifyWrongKey, 401, 'INVALID_BIOMETRIC_SIGNATURE');
    });

    it('TC-AUTH-69: rejects replay of single-use biometric challenge', async () => {
      await request(app)
        .post('/api/v1/auth/biometrics/enroll')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'device-replay-001', publicKey: rsaKeyPair.publicKeyBase64 });

      const ch = await request(app)
        .post('/api/v1/auth/biometrics/challenge')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'device-replay-001' });
      expect(ch.status).toBe(200);

      const sig = signBiometricChallenge(ch.body.data.challenge, rsaKeyPair.privateKeyPem);
      const firstVerify = await request(app)
        .post('/api/v1/auth/biometrics/verify')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'device-replay-001', challenge: ch.body.data.challenge, signature: sig });
      expect(firstVerify.status).toBe(200);

      const replayVerify = await request(app)
        .post('/api/v1/auth/biometrics/verify')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'device-replay-001', challenge: ch.body.data.challenge, signature: sig });
      assertStandardErrorEnvelope(replayVerify, 401);
    });

    it('TC-AUTH-71: rejects cross-device and cross-user biometric challenge verification', async () => {
      await request(app)
        .post('/api/v1/auth/biometrics/enroll')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'device-1A', publicKey: rsaKeyPair.publicKeyBase64 });
      await request(app)
        .post('/api/v1/auth/biometrics/enroll')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'device-1B', publicKey: rsaWrongKeyPair.publicKeyBase64 });
      await request(app)
        .post('/api/v1/auth/biometrics/enroll')
        .set('Authorization', `Bearer ${ratnaToken}`)
        .send({ deviceId: 'device-2A', publicKey: ecKeyPair.publicKeyBase64 });

      const ch1A = await request(app)
        .post('/api/v1/auth/biometrics/challenge')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'device-1A' });
      expect(ch1A.status).toBe(200);

      // Cross-device
      const sig1B = signBiometricChallenge(
        ch1A.body.data.challenge,
        rsaWrongKeyPair.privateKeyPem
      );
      const crossDeviceRes = await request(app)
        .post('/api/v1/auth/biometrics/verify')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'device-1B', challenge: ch1A.body.data.challenge, signature: sig1B });
      assertStandardErrorEnvelope(crossDeviceRes, 401);

      // Cross-user
      const sig2A = signBiometricChallenge(ch1A.body.data.challenge, ecKeyPair.privateKeyPem);
      const crossUserRes = await request(app)
        .post('/api/v1/auth/biometrics/verify')
        .set('Authorization', `Bearer ${ratnaToken}`)
        .send({ deviceId: 'device-2A', challenge: ch1A.body.data.challenge, signature: sig2A });
      assertStandardErrorEnvelope(crossUserRes, 401);
    });

    it('TC-AUTH-72: validates /biometrics/verify Zod lengths and rejects malformed Base64 without 500 error', async () => {
      await request(app)
        .post('/api/v1/auth/biometrics/enroll')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'device-bad-b64', publicKey: rsaKeyPair.publicKeyBase64 });

      const shortZod = await request(app)
        .post('/api/v1/auth/biometrics/verify')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'device-bad-b64', challenge: 'short', signature: 'short' });
      assertStandardErrorEnvelope(shortZod, 400, 'VALIDATION_ERROR');

      const ch = await request(app)
        .post('/api/v1/auth/biometrics/challenge')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'device-bad-b64' });
      expect(ch.status).toBe(200);

      const badB64 = await request(app)
        .post('/api/v1/auth/biometrics/verify')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          deviceId: 'device-bad-b64',
          challenge: ch.body.data.challenge,
          signature: 'not!valid!base64!!',
        });
      assertStandardErrorEnvelope(badB64, 401, 'INVALID_BIOMETRIC_SIGNATURE');
    });

    it('TC-AUTH-81: accepts whitespace-wrapped Base64 and PKCS#1 RSA keys and normalizes stored key to SPKI', async () => {
      const pubKeyObj = crypto.createPublicKey(rsaKeyPair.publicKeyPem);
      const pkcs1DerB64 = pubKeyObj.export({ type: 'pkcs1', format: 'der' }).toString('base64');
      const wrappedPkcs1 = pkcs1DerB64.match(/.{1,64}/g)!.join('\n');

      const enrollPkcs1 = await request(app)
        .post('/api/v1/auth/biometrics/enroll')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'device-ios-pkcs1', publicKey: wrappedPkcs1 });
      expect(enrollPkcs1.status).toBe(201);

      const stored = authStore.biometrics.find(
        (b) => b.userId === fixtures.dimas.userId && b.deviceId === 'device-ios-pkcs1'
      );
      expect(stored?.publicKey).toBe(rsaKeyPair.publicKeyBase64);

      const ch = await request(app)
        .post('/api/v1/auth/biometrics/challenge')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'device-ios-pkcs1' });
      expect(ch.status).toBe(200);

      const rawSig = signBiometricChallenge(ch.body.data.challenge, rsaKeyPair.privateKeyPem);
      const wrappedSig = rawSig.match(/.{1,64}/g)!.join('\r\n');

      const verifyRes = await request(app)
        .post('/api/v1/auth/biometrics/verify')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          deviceId: 'device-ios-pkcs1',
          challenge: ch.body.data.challenge,
          signature: wrappedSig,
        });
      expect(verifyRes.status).toBe(200);
      expect(verifyRes.body.data.verified).toBe(true);

      const pkcs1Pem = pubKeyObj.export({ type: 'pkcs1', format: 'pem' }).toString();
      const enrollPkcs1Pem = await request(app)
        .post('/api/v1/auth/biometrics/enroll')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'device-ios-pkcs1-pem', publicKey: pkcs1Pem });
      expect(enrollPkcs1Pem.status).toBe(201);
    });

    it('TC-AUTH-09: revokes device biometric key (IS_ACTIVE = N) and blocks future challenges & pending verifies', async () => {
      await request(app)
        .post('/api/v1/auth/biometrics/enroll')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'device-revoke-001', publicKey: rsaKeyPair.publicKeyBase64 });

      const pendingCh = await request(app)
        .post('/api/v1/auth/biometrics/challenge')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'device-revoke-001' });
      expect(pendingCh.status).toBe(200);
      const pendingSig = signBiometricChallenge(
        pendingCh.body.data.challenge,
        rsaKeyPair.privateKeyPem
      );

      const revokeRes = await request(app)
        .delete('/api/v1/auth/biometrics/device-revoke-001')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(revokeRes.status).toBe(200);
      expect(revokeRes.body.success).toBe(true);

      const bioRow = authStore.biometrics.find(
        (b) => b.userId === fixtures.dimas.userId && b.deviceId === 'device-revoke-001'
      );
      expect(bioRow?.isActive).toBe(false);

      const postChallenge = await request(app)
        .post('/api/v1/auth/biometrics/challenge')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ deviceId: 'device-revoke-001' });
      expect([403, 404]).toContain(postChallenge.status);

      const postVerify = await request(app)
        .post('/api/v1/auth/biometrics/verify')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          deviceId: 'device-revoke-001',
          challenge: pendingCh.body.data.challenge,
          signature: pendingSig,
        });
      expect([401, 403, 404]).toContain(postVerify.status);
    });

    it('TC-AUTH-73: returns 404 when revoking non-existent or another customer deviceId', async () => {
      await request(app)
        .post('/api/v1/auth/biometrics/enroll')
        .set('Authorization', `Bearer ${ratnaToken}`)
        .send({ deviceId: 'ratna-only-device', publicKey: ecKeyPair.publicKeyBase64 });

      const missingRes = await request(app)
        .delete('/api/v1/auth/biometrics/does-not-exist')
        .set('Authorization', `Bearer ${dimasToken}`);
      const crossOwnerRes = await request(app)
        .delete('/api/v1/auth/biometrics/ratna-only-device')
        .set('Authorization', `Bearer ${dimasToken}`);

      assertStandardErrorEnvelope(missingRes, 404);
      assertStandardErrorEnvelope(crossOwnerRes, 404);

      const ratnaRow = authStore.biometrics.find(
        (b) => b.userId === fixtures.ratna.userId && b.deviceId === 'ratna-only-device'
      );
      expect(ratnaRow?.isActive).toBe(true);
    });
  });

  // =========================================================================
  // Suite 9: Security Hardening (CORS, Helmet, Body Limit, No Secret Leakage)
  // =========================================================================
  describe('Suite 9: Security Hardening (CORS, Helmet, Body Limit, Secret Leakage)', () => {
    it('TC-AUTH-77: never leaks passwordHash, tokenHash, JWT secrets, or SQL in any auth response', async () => {
      const loginRes = await request(app).post('/api/v1/auth/customer/login').send({
        email: 'dimas.aditya@gmail.com',
        password: TEST_DEFAULT_PASSWORD,
      });
      const bodyStr = JSON.stringify(loginRes.body);
      expect(bodyStr).not.toContain('passwordHash');
      expect(bodyStr).not.toContain('tokenHash');
      expect(bodyStr).not.toContain(TEST_JWT_ACCESS_SECRET);
      expect(bodyStr).not.toContain(TEST_JWT_REFRESH_SECRET);
    });

    it('TC-AUTH-79: enforces CORS allowlist for Web Admin Portal while allowing mobile no-Origin requests', async () => {
      const allowedRes = await request(app)
        .options('/api/v1/auth/admin/login')
        .set('Origin', 'http://localhost:5173')
        .set('Access-Control-Request-Method', 'POST');
      expect(allowedRes.headers['access-control-allow-origin']).toBe('http://localhost:5173');
      expect(allowedRes.headers['access-control-allow-credentials']).toBe('true');

      const blockedRes = await request(app)
        .post('/api/v1/auth/admin/login')
        .set('Origin', 'https://evil-phishing.example.com')
        .send({ username: 'budi.ops', password: TEST_DEFAULT_PASSWORD });
      expect(blockedRes.headers['access-control-allow-origin']).toBeUndefined();
      expect(blockedRes.status).toBeGreaterThanOrEqual(400);

      const mobileRes = await request(app)
        .post('/api/v1/auth/customer/login')
        .send({ email: 'dimas.aditya@gmail.com', password: TEST_DEFAULT_PASSWORD });
      expect(mobileRes.status).toBe(200);
    });

    it('TC-AUTH-80: applies Helmet security headers and rejects >1MB JSON payload with 413', async () => {
      const normalRes = await request(app)
        .post('/api/v1/auth/customer/login')
        .send({ email: 'dimas.aditya@gmail.com', password: TEST_DEFAULT_PASSWORD });
      expect(normalRes.headers['x-powered-by']).toBeUndefined();
      expect(normalRes.headers['x-content-type-options']).toBe('nosniff');

      const oversizedPayload = {
        email: 'dimas.aditya@gmail.com',
        password: TEST_DEFAULT_PASSWORD,
        deviceInfo: 'x'.repeat(1_150_000),
      };
      const largeRes = await request(app)
        .post('/api/v1/auth/customer/login')
        .send(oversizedPayload);
      expect(largeRes.status).toBe(413);
    });
  });
});
