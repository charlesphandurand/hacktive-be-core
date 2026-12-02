import request from 'supertest';
import {
  createMockAccountsDataSource,
  InMemoryAccountsStore,
} from '../helpers/accounts-test-helpers';
import {
  buildAccessJwt,
  ensureTestAuthEnv,
  TEST_JWT_ACCESS_SECRET,
} from '../helpers/auth-test-helpers';

ensureTestAuthEnv();

const accountsStore = new InMemoryAccountsStore();
const mockAccountsBundle = createMockAccountsDataSource(accountsStore);

jest.mock('../../db/data-source', () => ({
  AppDataSource: mockAccountsBundle.dataSource,
  initializeDatabase: jest.fn(async () => mockAccountsBundle.dataSource),
  closeDatabase: jest.fn(async () => undefined),
  checkDatabaseHealth: jest.fn(async () => 'connected'),
}));

import { app } from '../../src/app';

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
}

describe('MOD-02 Accounts & Balance Inquiry — HTTP Integration Tests (Supertest)', () => {
  let fixtures: ReturnType<InMemoryAccountsStore['seedDefaults']>;
  let dimasToken: string;
  let ratnaToken: string;
  let noAccountsToken: string;

  beforeEach(() => {
    ensureTestAuthEnv();
    fixtures = accountsStore.seedDefaults();
    dimasToken = buildAccessJwt({
      sub: 1,
      actorType: 'CUSTOMER',
      cif: 'CIF991001',
    });
    ratnaToken = buildAccessJwt({
      sub: 2,
      actorType: 'CUSTOMER',
      cif: 'CIF991002',
    });
    noAccountsToken = buildAccessJwt({
      sub: 99,
      actorType: 'CUSTOMER',
      cif: 'CIF991099',
    });
  });

  // =========================================================================
  // Suite 1: List Customer Accounts (GET /api/v1/accounts/me)
  // =========================================================================
  describe('Suite 1: List Customer Accounts (GET /api/v1/accounts/me)', () => {
    it('TC-ACC-01: returns authenticated customer accounts with fixed 2-decimal string balance and currency IDR', async () => {
      const res = await request(app)
        .get('/api/v1/accounts/me')
        .set('Authorization', `Bearer ${dimasToken}`);

      expect(res.status).toBe(200);
      expect(res.headers['x-request-id']).toBeTruthy();
      expect(res.body.success).toBe(true);
      expect(res.body.message).toBe('Customer accounts retrieved');
      expect(Array.isArray(res.body.data)).toBe(true);

      const primary = res.body.data.find(
        (acc: { accountNumber: string }) => acc.accountNumber === '0987654321'
      );
      expect(primary).toBeDefined();
      expect(primary).toMatchObject({
        accountId: fixtures.dimasActive.accountId,
        accountNumber: '0987654321',
        accountType: 'BNI TAPLUS MUDA',
        balance: '8500000.00',
        currency: 'IDR',
        status: 'ACTIVE',
      });
      expect(typeof primary.balance).toBe('string');
      expect(primary.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

      // Must not leak Ratna's account
      expect(
        res.body.data.some(
          (acc: { accountNumber: string }) => acc.accountNumber === '0123456789'
        )
      ).toBe(false);
    });

    it('TC-ACC-02: blocks unauthenticated (401), expired JWT (401 TOKEN_EXPIRED), and Admin roles (403 FORBIDDEN)', async () => {
      const unauthRes = await request(app).get('/api/v1/accounts/me');
      assertStandardErrorEnvelope(unauthRes, 401, 'UNAUTHORIZED');

      const expiredToken = buildAccessJwt(
        { sub: 1, actorType: 'CUSTOMER', cif: 'CIF991001' },
        { expiresIn: -10 }
      );
      const expiredRes = await request(app)
        .get('/api/v1/accounts/me')
        .set('Authorization', `Bearer ${expiredToken}`);
      assertStandardErrorEnvelope(expiredRes, 401, 'TOKEN_EXPIRED');

      for (const role of ['ADMIN_OPS', 'ADMIN_BIZ', 'SUPER_ADMIN'] as const) {
        const adminToken = buildAccessJwt({ sub: 1, actorType: 'ADMIN', role });
        const adminRes = await request(app)
          .get('/api/v1/accounts/me')
          .set('Authorization', `Bearer ${adminToken}`);
        assertStandardErrorEnvelope(adminRes, 403, 'FORBIDDEN');
      }
    });

    it('TC-ACC-08: filters customer accounts by ?status=ACTIVE', async () => {
      const res = await request(app)
        .get('/api/v1/accounts/me?status=ACTIVE')
        .set('Authorization', `Bearer ${dimasToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.length).toBeGreaterThanOrEqual(1);
      for (const item of res.body.data) {
        expect(item.status).toBe('ACTIVE');
      }
      expect(
        res.body.data.some((acc: { accountNumber: string }) => acc.accountNumber === '0987654322')
      ).toBe(false);
      expect(
        res.body.data.some((acc: { accountNumber: string }) => acc.accountNumber === '0987654323')
      ).toBe(false);
    });

    it('TC-ACC-09: filters customer accounts by ?status=DORMANT and ?status=BLOCKED', async () => {
      const dormantRes = await request(app)
        .get('/api/v1/accounts/me?status=DORMANT')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(dormantRes.status).toBe(200);
      expect(dormantRes.body.data).toHaveLength(1);
      expect(dormantRes.body.data[0]).toMatchObject({
        accountNumber: '0987654322',
        status: 'DORMANT',
        balance: '500000.00',
      });

      const blockedRes = await request(app)
        .get('/api/v1/accounts/me?status=BLOCKED')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(blockedRes.status).toBe(200);
      expect(blockedRes.body.data).toHaveLength(1);
      expect(blockedRes.body.data[0]).toMatchObject({
        accountNumber: '0987654323',
        status: 'BLOCKED',
        balance: '250000.00',
      });
    });

    it('TC-ACC-10: returns 200 OK with empty array for zero-account customer or unmatched status filter', async () => {
      const zeroRes = await request(app)
        .get('/api/v1/accounts/me')
        .set('Authorization', `Bearer ${noAccountsToken}`);
      expect(zeroRes.status).toBe(200);
      expect(zeroRes.body.success).toBe(true);
      expect(zeroRes.body.data).toEqual([]);

      const ratnaBlockedRes = await request(app)
        .get('/api/v1/accounts/me?status=BLOCKED')
        .set('Authorization', `Bearer ${ratnaToken}`);
      expect(ratnaBlockedRes.status).toBe(200);
      expect(ratnaBlockedRes.body.success).toBe(true);
      expect(ratnaBlockedRes.body.data).toEqual([]);
    });

    it('TC-ACC-11: rejects invalid ?status query parameter with 400 VALIDATION_ERROR', async () => {
      for (const invalidStatus of ['CLOSED', 'active']) {
        const res = await request(app)
          .get(`/api/v1/accounts/me?status=${invalidStatus}`)
          .set('Authorization', `Bearer ${dimasToken}`);

        assertStandardErrorEnvelope(res, 400, 'VALIDATION_ERROR');
        expect(Array.isArray(res.body.error.details)).toBe(true);
      }
    });

    it('TC-ACC-12: returns multiple accounts in deterministic ascending order without leaking user relation or raw Decimal', async () => {
      const res1 = await request(app)
        .get('/api/v1/accounts/me')
        .set('Authorization', `Bearer ${dimasToken}`);
      const res2 = await request(app)
        .get('/api/v1/accounts/me')
        .set('Authorization', `Bearer ${dimasToken}`);

      expect(res1.status).toBe(200);
      expect(res2.status).toBe(200);
      const ids1 = res1.body.data.map((a: { accountId: number }) => a.accountId);
      const ids2 = res2.body.data.map((a: { accountId: number }) => a.accountId);
      expect(ids1).toEqual(ids2);
      expect(ids1).toEqual([...ids1].sort((a, b) => a - b));

      for (const item of res1.body.data) {
        expect(item.user).toBeUndefined();
        expect(typeof item.balance).toBe('string');
      }
    });

    it('TC-ACC-13: serializes edge balances ("0.00", "54990.50", "9999999999999.99") strictly as 2-decimal strings', async () => {
      accountsStore.insertAccount({
        userId: 1,
        accountNumber: '0987654327',
        accountType: 'BNI TAPLUS',
        balance: '54990.50',
        status: 'ACTIVE',
      });

      const res = await request(app)
        .get('/api/v1/accounts/me')
        .set('Authorization', `Bearer ${dimasToken}`);

      expect(res.status).toBe(200);
      for (const item of res.body.data) {
        expect(typeof item.balance).toBe('string');
        expect(item.balance).toMatch(/^\d+\.\d{2}$/);
      }

      const byNumber = new Map<string, string>(
        res.body.data.map((a: { accountNumber: string; balance: string }) => [
          a.accountNumber,
          a.balance,
        ])
      );
      expect(byNumber.get('0987654325')).toBe('0.00');
      expect(byNumber.get('0987654327')).toBe('54990.50');
      expect(byNumber.get('0987654326')).toBe('9999999999999.99');
    });

    it('TC-ACC-14: echoes x-request-id on /api/v1/accounts success and error responses', async () => {
      const okRes = await request(app)
        .get('/api/v1/accounts/me')
        .set('Authorization', `Bearer ${dimasToken}`)
        .set('x-request-id', 'qa-acc-001');
      expect(okRes.status).toBe(200);
      expect(okRes.headers['x-request-id']).toBe('qa-acc-001');

      const errRes = await request(app)
        .get('/api/v1/accounts/me?status=INVALID')
        .set('Authorization', `Bearer ${dimasToken}`)
        .set('x-request-id', 'qa-acc-002');
      assertStandardErrorEnvelope(errRes, 400, 'VALIDATION_ERROR');
      expect(errRes.headers['x-request-id']).toBe('qa-acc-002');
      expect(errRes.body.error.requestId).toBe('qa-acc-002');
    });
  });

  // =========================================================================
  // Suite 2: Single Account Detail & Ownership Isolation (GET /:accountId)
  // =========================================================================
  describe('Suite 2: Single Account Detail & Ownership Isolation (GET /api/v1/accounts/:accountId)', () => {
    it('TC-ACC-15: returns single ACTIVE account DTO for owner', async () => {
      const res = await request(app)
        .get(`/api/v1/accounts/${fixtures.dimasActive.accountId}`)
        .set('Authorization', `Bearer ${dimasToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toMatchObject({
        accountId: fixtures.dimasActive.accountId,
        accountNumber: '0987654321',
        accountType: 'BNI TAPLUS MUDA',
        balance: '8500000.00',
        currency: 'IDR',
        status: 'ACTIVE',
      });
      expect(typeof res.body.data.balance).toBe('string');
    });

    it('TC-ACC-16: allows owner to view own DORMANT and BLOCKED account details', async () => {
      const dormantRes = await request(app)
        .get(`/api/v1/accounts/${fixtures.dimasDormant.accountId}`)
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(dormantRes.status).toBe(200);
      expect(dormantRes.body.data).toMatchObject({
        accountNumber: '0987654322',
        balance: '500000.00',
        status: 'DORMANT',
      });

      const blockedRes = await request(app)
        .get(`/api/v1/accounts/${fixtures.dimasBlocked.accountId}`)
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(blockedRes.status).toBe(200);
      expect(blockedRes.body.data).toMatchObject({
        accountNumber: '0987654323',
        balance: '250000.00',
        status: 'BLOCKED',
      });
    });

    it('TC-ACC-03: enforces cross-customer isolation (Dimas requesting Ratna account returns 404 ACCOUNT_NOT_FOUND)', async () => {
      const res = await request(app)
        .get(`/api/v1/accounts/${fixtures.ratnaActive.accountId}`)
        .set('Authorization', `Bearer ${dimasToken}`);

      assertStandardErrorEnvelope(res, 404, 'ACCOUNT_NOT_FOUND');
      expect(JSON.stringify(res.body)).not.toContain('0123456789');
      expect(JSON.stringify(res.body)).not.toContain('18250000.00');
    });

    it('TC-ACC-17: returns 404 ACCOUNT_NOT_FOUND for non-existent accountId', async () => {
      const res = await request(app)
        .get('/api/v1/accounts/999999')
        .set('Authorization', `Bearer ${dimasToken}`);

      assertStandardErrorEnvelope(res, 404, 'ACCOUNT_NOT_FOUND');
    });

    it('TC-ACC-18: rejects invalid :accountId path params (0, -1, 1.5, abc) with 400 VALIDATION_ERROR', async () => {
      for (const invalidId of ['0', '-1', '1.5', 'abc']) {
        const res = await request(app)
          .get(`/api/v1/accounts/${invalidId}`)
          .set('Authorization', `Bearer ${dimasToken}`);
        assertStandardErrorEnvelope(res, 400, 'VALIDATION_ERROR');
      }
    });

    it('TC-ACC-19: blocks unauthenticated (401) and Admin (403) callers on GET /api/v1/accounts/:accountId', async () => {
      const unauthRes = await request(app).get(
        `/api/v1/accounts/${fixtures.dimasActive.accountId}`
      );
      assertStandardErrorEnvelope(unauthRes, 401, 'UNAUTHORIZED');

      const adminToken = buildAccessJwt({
        sub: 1,
        actorType: 'ADMIN',
        role: 'ADMIN_OPS',
      });
      const adminRes = await request(app)
        .get(`/api/v1/accounts/${fixtures.dimasActive.accountId}`)
        .set('Authorization', `Bearer ${adminToken}`);
      assertStandardErrorEnvelope(adminRes, 403, 'FORBIDDEN');
    });

    it('TC-ACC-20: ensures /me route takes precedence over /:accountId (never returns 400 VALIDATION_ERROR)', async () => {
      const res = await request(app)
        .get('/api/v1/accounts/me')
        .set('Authorization', `Bearer ${dimasToken}`);

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.data)).toBe(true);
    });
  });

  // =========================================================================
  // Suite 7: Security Headers & CORS on Accounts Routes
  // =========================================================================
  describe('Suite 7: Security Headers & CORS on Accounts Routes', () => {
    it('TC-ACC-44: applies Helmet headers and enforces CORS allowlist on /api/v1/accounts/me', async () => {
      const allowedRes = await request(app)
        .get('/api/v1/accounts/me')
        .set('Origin', 'http://localhost:5173')
        .set('Authorization', `Bearer ${dimasToken}`);

      expect(allowedRes.headers['x-powered-by']).toBeUndefined();
      expect(allowedRes.headers['x-content-type-options']).toBe('nosniff');
      expect(allowedRes.headers['access-control-allow-origin']).toBe('http://localhost:5173');

      const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      const blockedRes = await request(app)
        .get('/api/v1/accounts/me')
        .set('Origin', 'https://evil.example.com')
        .set('Authorization', `Bearer ${dimasToken}`);
      errSpy.mockRestore();

      expect(blockedRes.headers['access-control-allow-origin']).toBeUndefined();
      expect(blockedRes.status).toBeGreaterThanOrEqual(400);
    });
  });
});
