import request from 'supertest';
import {
  buildAccessJwt,
  ensureTestAuthEnv,
  TEST_JWT_ACCESS_SECRET,
} from '../helpers/auth-test-helpers';
import {
  createMockBillersDataSource,
  createMockDirectApiClient,
  InMemoryBillersStore,
} from '../helpers/billers-test-helpers';

ensureTestAuthEnv();

const billersStore = new InMemoryBillersStore();
const mockBillersDataSource = createMockBillersDataSource(billersStore);
const mockDirectApiClient = createMockDirectApiClient();

jest.mock('../../db/data-source', () => ({
  AppDataSource: mockBillersDataSource,
  initializeDatabase: jest.fn(async () => mockBillersDataSource),
  closeDatabase: jest.fn(async () => undefined),
  checkDatabaseHealth: jest.fn(async () => 'connected'),
}));

jest.mock('../../lib/direct-api-client', () => ({
  directApiClient: mockDirectApiClient,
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

describe('MOD-03 Biller Catalog & Partner Config — HTTP Integration Tests (Supertest)', () => {
  let fixtures: ReturnType<InMemoryBillersStore['seedDefaults']>;
  let customerToken: string;
  let adminOpsToken: string;
  let adminBizToken: string;
  let superAdminToken: string;

  beforeEach(() => {
    ensureTestAuthEnv();
    fixtures = billersStore.seedDefaults();
    mockDirectApiClient.resetDefaults();

    customerToken = buildAccessJwt({
      sub: 1,
      actorType: 'CUSTOMER',
      cif: 'CIF991001',
    });
    adminOpsToken = buildAccessJwt({
      sub: 1,
      actorType: 'ADMIN',
      role: 'ADMIN_OPS',
    });
    adminBizToken = buildAccessJwt({
      sub: 2,
      actorType: 'ADMIN',
      role: 'ADMIN_BIZ',
    });
    superAdminToken = buildAccessJwt({
      sub: 3,
      actorType: 'ADMIN',
      role: 'SUPER_ADMIN',
    });
  });

  // =========================================================================
  // Suite 1: Customer Biller Catalog (GET /api/v1/billers & /:billerId)
  // =========================================================================
  describe('Suite 1: Customer Biller Catalog (GET /api/v1/billers & /:billerId)', () => {
    it('TC-BIL-01: filters active STREAMING billers with fixed 2-decimal strings and totalEstimated', async () => {
      const res = await request(app)
        .get('/api/v1/billers?category=STREAMING')
        .set('Authorization', `Bearer ${customerToken}`);

      expect(res.status).toBe(200);
      expect(res.headers['x-request-id']).toBeTruthy();
      expect(res.body.success).toBe(true);
      expect(res.body.message).toBe('Biller catalog retrieved');
      expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 2, totalPages: 1 });

      const codes = res.body.data.map((b: { billerCode: string }) => b.billerCode);
      expect(codes).toEqual(['SPOTIFY_PREM', 'NETFLIX_STD']);

      const spotify = res.body.data[0];
      expect(spotify).toMatchObject({
        billerId: fixtures.spotify.billerId,
        billerCode: 'SPOTIFY_PREM',
        displayName: 'Spotify Premium',
        category: 'STREAMING',
        billingNature: 'FIXED',
        fixedAmount: '54990.00',
        bniFee: '1500.00',
        merchantFee: '0.00',
        totalEstimated: '56490.00',
        status: 'ACTIVE',
      });
      expect(spotify.endpointUrl).toBeUndefined();
    });

    it('TC-BIL-08: defaults to ACTIVE billers only, hiding MAINTENANCE and INACTIVE', async () => {
      const res = await request(app)
        .get('/api/v1/billers')
        .set('Authorization', `Bearer ${customerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(5);
      for (const item of res.body.data) {
        expect(item.status).toBe('ACTIVE');
      }
      const codes = res.body.data.map((b: { billerCode: string }) => b.billerCode);
      expect(codes).not.toContain('VIDIO_PREM');
      expect(codes).not.toContain('LEGACY_TV');
    });

    it('TC-BIL-09: exposes MAINTENANCE when requested via ?status=MAINTENANCE but rejects ?status=INACTIVE', async () => {
      const maintRes = await request(app)
        .get('/api/v1/billers?status=MAINTENANCE')
        .set('Authorization', `Bearer ${customerToken}`);
      expect(maintRes.status).toBe(200);
      expect(maintRes.body.data).toHaveLength(1);
      expect(maintRes.body.data[0]).toMatchObject({
        billerCode: 'VIDIO_PREM',
        status: 'MAINTENANCE',
      });

      const inactiveRes = await request(app)
        .get('/api/v1/billers?status=INACTIVE')
        .set('Authorization', `Bearer ${customerToken}`);
      assertStandardErrorEnvelope(inactiveRes, 400, 'VALIDATION_ERROR');
    });

    it('TC-BIL-10: searches billers case-insensitively by displayName or billerCode', async () => {
      const byName = await request(app)
        .get('/api/v1/billers?search=spot')
        .set('Authorization', `Bearer ${customerToken}`);
      expect(byName.status).toBe(200);
      expect(byName.body.data.map((b: { billerCode: string }) => b.billerCode)).toEqual([
        'SPOTIFY_PREM',
      ]);

      const byCode = await request(app)
        .get('/api/v1/billers?search=PLN_POST')
        .set('Authorization', `Bearer ${customerToken}`);
      expect(byCode.status).toBe(200);
      expect(byCode.body.data.map((b: { billerCode: string }) => b.billerCode)).toEqual([
        'PLN_POST',
      ]);
    });

    it('TC-BIL-11: paginates customer catalog deterministically with meta', async () => {
      const p1 = await request(app)
        .get('/api/v1/billers?page=1&limit=2')
        .set('Authorization', `Bearer ${customerToken}`);
      const p2 = await request(app)
        .get('/api/v1/billers?page=2&limit=2')
        .set('Authorization', `Bearer ${customerToken}`);
      const p3 = await request(app)
        .get('/api/v1/billers?page=3&limit=2')
        .set('Authorization', `Bearer ${customerToken}`);

      expect(p1.status).toBe(200);
      expect(p1.body.data).toHaveLength(2);
      expect(p1.body.meta).toEqual({ page: 1, limit: 2, total: 5, totalPages: 3 });

      expect(p2.status).toBe(200);
      expect(p2.body.data).toHaveLength(2);
      expect(p2.body.meta).toEqual({ page: 2, limit: 2, total: 5, totalPages: 3 });

      expect(p3.status).toBe(200);
      expect(p3.body.data).toHaveLength(1);

      const ids1 = p1.body.data.map((b: { billerId: number }) => b.billerId);
      const ids2 = p2.body.data.map((b: { billerId: number }) => b.billerId);
      expect(ids1.some((id: number) => ids2.includes(id))).toBe(false);
    });

    it('TC-BIL-12: rejects invalid customer catalog query params with 400 VALIDATION_ERROR', async () => {
      const badQueries = [
        'category=CRYPTO',
        `search=${'a'.repeat(61)}`,
        'page=0',
        'limit=101',
        'limit=0',
      ];
      for (const qs of badQueries) {
        const res = await request(app)
          .get(`/api/v1/billers?${qs}`)
          .set('Authorization', `Bearer ${customerToken}`);
        assertStandardErrorEnvelope(res, 400, 'VALIDATION_ERROR');
      }
    });

    it('TC-BIL-13: blocks unauthenticated (401) and Admin roles (403) on customer biller routes', async () => {
      const unauth1 = await request(app).get('/api/v1/billers');
      const unauth2 = await request(app).get('/api/v1/billers/1');
      const unauth3 = await request(app)
        .post('/api/v1/billers/1/inquiry')
        .send({ customerRefNumber: 'dimas.aditya@gmail.com' });
      for (const res of [unauth1, unauth2, unauth3]) {
        assertStandardErrorEnvelope(res, 401, 'UNAUTHORIZED');
      }

      for (const token of [adminOpsToken, adminBizToken, superAdminToken]) {
        const res = await request(app)
          .get('/api/v1/billers')
          .set('Authorization', `Bearer ${token}`);
        assertStandardErrorEnvelope(res, 403, 'FORBIDDEN');
      }
    });

    it('TC-BIL-14: GET /api/v1/billers/:billerId returns single ACTIVE biller with regexValidator & fees', async () => {
      const res = await request(app)
        .get(`/api/v1/billers/${fixtures.pln.billerId}`)
        .set('Authorization', `Bearer ${customerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        billerId: fixtures.pln.billerId,
        billerCode: 'PLN_POST',
        regexValidator: '^[0-9]{11,12}$',
        fixedAmount: '0.00',
        bniFee: '2500.00',
        merchantFee: '1000.00',
        status: 'ACTIVE',
      });
      expect(res.body.data.endpointUrl).toBeUndefined();
    });

    it('TC-BIL-15: GET /api/v1/billers/:billerId allows MAINTENANCE detail and hides INACTIVE (404)', async () => {
      const maintRes = await request(app)
        .get(`/api/v1/billers/${fixtures.maintBiller.billerId}`)
        .set('Authorization', `Bearer ${customerToken}`);
      expect(maintRes.status).toBe(200);
      expect(maintRes.body.data.status).toBe('MAINTENANCE');

      const inactiveRes = await request(app)
        .get(`/api/v1/billers/${fixtures.inactiveBiller.billerId}`)
        .set('Authorization', `Bearer ${customerToken}`);
      assertStandardErrorEnvelope(inactiveRes, 404, 'BILLER_NOT_FOUND');
    });

    it('TC-BIL-16: GET /api/v1/billers/:billerId returns 404 for missing ID and 400 for invalid ID', async () => {
      const missingRes = await request(app)
        .get('/api/v1/billers/999999')
        .set('Authorization', `Bearer ${customerToken}`);
      assertStandardErrorEnvelope(missingRes, 404, 'BILLER_NOT_FOUND');

      for (const invalidId of ['0', '-1', 'abc']) {
        const res = await request(app)
          .get(`/api/v1/billers/${invalidId}`)
          .set('Authorization', `Bearer ${customerToken}`);
        assertStandardErrorEnvelope(res, 400, 'VALIDATION_ERROR');
      }
    });

    it('TC-BIL-17: omits endpointUrl from all customer catalog and detail payloads', async () => {
      const listRes = await request(app)
        .get('/api/v1/billers')
        .set('Authorization', `Bearer ${customerToken}`);
      expect(listRes.status).toBe(200);
      expect(JSON.stringify(listRes.body)).not.toContain('endpointUrl');
      expect(JSON.stringify(listRes.body)).not.toContain('api.partner.mock');

      const detailRes = await request(app)
        .get(`/api/v1/billers/${fixtures.spotify.billerId}`)
        .set('Authorization', `Bearer ${customerToken}`);
      expect(detailRes.status).toBe(200);
      expect(detailRes.body.data.endpointUrl).toBeUndefined();
    });

    it('TC-BIL-18: returns 200 OK with empty data array when search matches nothing', async () => {
      const res = await request(app)
        .get('/api/v1/billers?search=NoSuchPartnerXYZ')
        .set('Authorization', `Bearer ${customerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([]);
      expect(res.body.meta).toMatchObject({ total: 0, totalPages: 0 });
    });
  });

  // =========================================================================
  // Suite 2: Customer Bill Inquiry (POST /api/v1/billers/:billerId/inquiry)
  // =========================================================================
  describe('Suite 2: Customer Bill Inquiry (POST /api/v1/billers/:billerId/inquiry)', () => {
    it('TC-BIL-02: PLN_POST inquiry calls Direct API and returns amount, bniFee, and totalPayable', async () => {
      const res = await request(app)
        .post(`/api/v1/billers/${fixtures.pln.billerId}/inquiry`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ customerRefNumber: '512345678901' });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.message).toBe('Bill inquiry succeeded');
      expect(res.body.data).toEqual({
        billerId: fixtures.pln.billerId,
        billerCode: 'PLN_POST',
        customerRefNumber: '512345678901',
        billingNature: 'DYNAMIC',
        amount: '1850000.00',
        bniFee: '2500.00',
        totalPayable: '1852500.00',
        currency: 'IDR',
        customerName: 'RATNA SARI',
        billingCycleDay: 20,
      });
      expect(mockDirectApiClient.inquiryBill).toHaveBeenCalledTimes(1);
    });

    it('TC-BIL-03: rejects invalid PLN meter "abc" with 400 INVALID_CUSTOMER_REF', async () => {
      const res = await request(app)
        .post(`/api/v1/billers/${fixtures.pln.billerId}/inquiry`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ customerRefNumber: 'abc' });

      assertStandardErrorEnvelope(res, 400, 'INVALID_CUSTOMER_REF');
      expect(mockDirectApiClient.inquiryBill).not.toHaveBeenCalled();
    });

    it('TC-BIL-19: FIXED biller inquiry (SPOTIFY_PREM) skips Direct API and computes totalPayable', async () => {
      const res = await request(app)
        .post(`/api/v1/billers/${fixtures.spotify.billerId}/inquiry`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ customerRefNumber: 'dimas.aditya@gmail.com' });

      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        billerId: fixtures.spotify.billerId,
        billerCode: 'SPOTIFY_PREM',
        billingNature: 'FIXED',
        amount: '54990.00',
        bniFee: '1500.00',
        totalPayable: '56490.00',
        currency: 'IDR',
      });
      expect(mockDirectApiClient.inquiryBill).not.toHaveBeenCalled();
    });

    it('TC-BIL-20: enforces PLN (11-12 digits) & Indihome (12 digits) regex boundaries over HTTP', async () => {
      const badPln = await request(app)
        .post(`/api/v1/billers/${fixtures.pln.billerId}/inquiry`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ customerRefNumber: '5123456789' });
      assertStandardErrorEnvelope(badPln, 400, 'INVALID_CUSTOMER_REF');

      const okPln11 = await request(app)
        .post(`/api/v1/billers/${fixtures.pln.billerId}/inquiry`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ customerRefNumber: '51234567890' });
      expect(okPln11.status).toBe(200);

      const badIndi = await request(app)
        .post(`/api/v1/billers/${fixtures.indihome.billerId}/inquiry`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ customerRefNumber: '12345678901' });
      assertStandardErrorEnvelope(badIndi, 400, 'INVALID_CUSTOMER_REF');

      const okIndi = await request(app)
        .post(`/api/v1/billers/${fixtures.indihome.billerId}/inquiry`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ customerRefNumber: '123456789012' });
      expect(okIndi.status).toBe(200);
      expect(okIndi.body.data.totalPayable).toBe('427500.00');
    });

    it('TC-BIL-21: allows arbitrary valid customerRefNumber when regexValidator is null', async () => {
      const res = await request(app)
        .post(`/api/v1/billers/${fixtures.notionSaas.billerId}/inquiry`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ customerRefNumber: 'workspace-dimas-01' });

      expect(res.status).toBe(200);
      expect(res.body.data.totalPayable).toBe('151500.00');
    });

    it('TC-BIL-22: rejects inquiry on MAINTENANCE biller with 503 BILLER_IN_MAINTENANCE', async () => {
      const res = await request(app)
        .post(`/api/v1/billers/${fixtures.maintBiller.billerId}/inquiry`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ customerRefNumber: 'dimas.aditya@gmail.com' });

      assertStandardErrorEnvelope(res, 503, 'BILLER_IN_MAINTENANCE');
      expect(mockDirectApiClient.inquiryBill).not.toHaveBeenCalled();
    });

    it('TC-BIL-23: rejects inquiry on INACTIVE biller with 400 BILLER_INACTIVE', async () => {
      const res = await request(app)
        .post(`/api/v1/billers/${fixtures.inactiveBiller.billerId}/inquiry`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ customerRefNumber: '12345678' });

      assertStandardErrorEnvelope(res, 400, 'BILLER_INACTIVE');
      expect(mockDirectApiClient.inquiryBill).not.toHaveBeenCalled();
    });

    it('TC-BIL-24: returns 404 BILLER_NOT_FOUND for unknown billerId', async () => {
      const res = await request(app)
        .post('/api/v1/billers/999999/inquiry')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ customerRefNumber: '512345678901' });

      assertStandardErrorEnvelope(res, 404, 'BILLER_NOT_FOUND');
    });

    it('TC-BIL-25: handles Direct API 504 timeout and 400 rejection without unhandled 500 or URL leakage', async () => {
      mockDirectApiClient.inquiryBill.mockRejectedValueOnce(
        Object.assign(new Error('Gateway Timeout'), { statusCode: 504, responseCode: '504' })
      );
      const timeoutRes = await request(app)
        .post(`/api/v1/billers/${fixtures.pln.billerId}/inquiry`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ customerRefNumber: '512345678901' });

      expect([503, 504]).toContain(timeoutRes.status);
      expect(timeoutRes.body.success).toBe(false);
      expect(JSON.stringify(timeoutRes.body)).not.toContain('api.partner.mock');

      mockDirectApiClient.inquiryBill.mockRejectedValueOnce(
        Object.assign(new Error('Invalid subscriber'), { statusCode: 400, responseCode: '400' })
      );
      const badRes = await request(app)
        .post(`/api/v1/billers/${fixtures.pln.billerId}/inquiry`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ customerRefNumber: '512345678901' });

      expect([400, 422]).toContain(badRes.status);
      expect(badRes.body.success).toBe(false);
    });

    it('TC-BIL-26: rejects invalid inquiry body ({}, empty string, >100 chars) with 400 VALIDATION_ERROR', async () => {
      for (const body of [{}, { customerRefNumber: '' }, { customerRefNumber: 'x'.repeat(101) }]) {
        const res = await request(app)
          .post(`/api/v1/billers/${fixtures.pln.billerId}/inquiry`)
          .set('Authorization', `Bearer ${customerToken}`)
          .send(body);
        assertStandardErrorEnvelope(res, 400, 'VALIDATION_ERROR');
      }
    });
  });

  // =========================================================================
  // Suite 3: Admin Biller Listing (GET /api/v1/admin/billers)
  // =========================================================================
  describe('Suite 3: Admin Biller Listing (GET /api/v1/admin/billers)', () => {
    it('TC-BIL-27: allows ADMIN_OPS, ADMIN_BIZ, and SUPER_ADMIN to list all billers including endpointUrl', async () => {
      for (const token of [adminOpsToken, adminBizToken, superAdminToken]) {
        const res = await request(app)
          .get('/api/v1/admin/billers')
          .set('Authorization', `Bearer ${token}`);

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.data).toHaveLength(7);
        for (const item of res.body.data) {
          expect(typeof item.endpointUrl).toBe('string');
          expect(item.endpointUrl).toMatch(/^https?:\/\//);
        }
      }
    });

    it('TC-BIL-28: blocks unauthenticated (401) and CUSTOMER (403) on GET /api/v1/admin/billers', async () => {
      const unauth = await request(app).get('/api/v1/admin/billers');
      assertStandardErrorEnvelope(unauth, 401, 'UNAUTHORIZED');

      const cust = await request(app)
        .get('/api/v1/admin/billers')
        .set('Authorization', `Bearer ${customerToken}`);
      assertStandardErrorEnvelope(cust, 403, 'FORBIDDEN');
    });

    it('TC-BIL-29: filters admin listing by status=INACTIVE, status=MAINTENANCE, and category', async () => {
      const inactiveRes = await request(app)
        .get('/api/v1/admin/billers?status=INACTIVE')
        .set('Authorization', `Bearer ${adminBizToken}`);
      expect(inactiveRes.status).toBe(200);
      expect(inactiveRes.body.data).toHaveLength(1);
      expect(inactiveRes.body.data[0].billerCode).toBe('LEGACY_TV');

      const maintRes = await request(app)
        .get('/api/v1/admin/billers?status=MAINTENANCE&category=STREAMING')
        .set('Authorization', `Bearer ${adminOpsToken}`);
      expect(maintRes.status).toBe(200);
      expect(maintRes.body.data).toHaveLength(1);
      expect(maintRes.body.data[0].billerCode).toBe('VIDIO_PREM');
    });

    it('TC-BIL-30: paginates admin biller listing with meta', async () => {
      const res = await request(app)
        .get('/api/v1/admin/billers?page=2&limit=3')
        .set('Authorization', `Bearer ${adminBizToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(3);
      expect(res.body.meta).toEqual({ page: 2, limit: 3, total: 7, totalPages: 3 });
    });

    it('TC-BIL-31: rejects invalid admin listing filter params with 400 VALIDATION_ERROR', async () => {
      const badStatus = await request(app)
        .get('/api/v1/admin/billers?status=DELETED')
        .set('Authorization', `Bearer ${adminBizToken}`);
      assertStandardErrorEnvelope(badStatus, 400, 'VALIDATION_ERROR');

      const badLimit = await request(app)
        .get('/api/v1/admin/billers?limit=101')
        .set('Authorization', `Bearer ${adminBizToken}`);
      assertStandardErrorEnvelope(badLimit, 400, 'VALIDATION_ERROR');
    });
  });

  // =========================================================================
  // Suite 4: Admin Biller Creation (POST /api/v1/admin/billers)
  // =========================================================================
  describe('Suite 4: Admin Biller Creation (POST /api/v1/admin/billers)', () => {
    it('TC-BIL-04: ADMIN_BIZ creates FIXED biller (201) and biller appears on mobile catalog', async () => {
      const createRes = await request(app)
        .post('/api/v1/admin/billers')
        .set('Authorization', `Bearer ${adminBizToken}`)
        .send({
          billerCode: 'CHATGPT_PLUS',
          displayName: 'ChatGPT Plus',
          category: 'SAAS',
          billingNature: 'FIXED',
          fixedAmount: '320000.00',
          bniFee: '2000.00',
          merchantFee: '500.00',
          regexValidator: '^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$',
          endpointUrl: 'https://api.partner.mock/v1/openai/charge',
        });

      expect(createRes.status).toBe(201);
      expect(createRes.body.success).toBe(true);
      expect(createRes.body.data).toMatchObject({
        billerCode: 'CHATGPT_PLUS',
        displayName: 'ChatGPT Plus',
        category: 'SAAS',
        billingNature: 'FIXED',
        fixedAmount: '320000.00',
        bniFee: '2000.00',
        merchantFee: '500.00',
        status: 'ACTIVE',
      });

      const mobileRes = await request(app)
        .get('/api/v1/billers?category=SAAS')
        .set('Authorization', `Bearer ${customerToken}`);
      expect(mobileRes.status).toBe(200);
      const createdInCatalog = mobileRes.body.data.find(
        (b: { billerCode: string }) => b.billerCode === 'CHATGPT_PLUS'
      );
      expect(createdInCatalog).toBeDefined();
      expect(createdInCatalog.totalEstimated).toBe('322000.00');
      expect(createdInCatalog.endpointUrl).toBeUndefined();
    });

    it('TC-BIL-32: SUPER_ADMIN creates DYNAMIC biller and normalizes fixedAmount to "0.00"', async () => {
      const res = await request(app)
        .post('/api/v1/admin/billers')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          billerCode: 'PDAM_JKT',
          displayName: 'PDAM Jakarta',
          category: 'UTILITIES',
          billingNature: 'DYNAMIC',
          fixedAmount: '99999.00',
          bniFee: '2500.00',
          merchantFee: '500.00',
          regexValidator: '^[0-9]{10}$',
          endpointUrl: 'https://api.partner.mock/v1/pdam/inquiry',
        });

      expect(res.status).toBe(201);
      expect(res.body.data.fixedAmount).toBe('0.00');
      expect(res.body.data.billingNature).toBe('DYNAMIC');
    });

    it('TC-BIL-33: rejects FIXED biller with fixedAmount "0.00" (400 FIXED_AMOUNT_REQUIRED)', async () => {
      const res = await request(app)
        .post('/api/v1/admin/billers')
        .set('Authorization', `Bearer ${adminBizToken}`)
        .send({
          billerCode: 'ZERO_FIXED',
          displayName: 'Zero Fixed',
          category: 'STREAMING',
          billingNature: 'FIXED',
          fixedAmount: '0.00',
          bniFee: '1500.00',
          endpointUrl: 'https://api.partner.mock/v1/zero/charge',
        });

      assertStandardErrorEnvelope(res, 400, 'FIXED_AMOUNT_REQUIRED');
    });

    it('TC-BIL-05: rejects duplicate billerCode (409 BILLER_CODE_EXISTS) and invalid regex (400 INVALID_REGEX_PATTERN)', async () => {
      const dupRes = await request(app)
        .post('/api/v1/admin/billers')
        .set('Authorization', `Bearer ${adminBizToken}`)
        .send({
          billerCode: 'SPOTIFY_PREM',
          displayName: 'Dup Spotify',
          category: 'STREAMING',
          billingNature: 'FIXED',
          fixedAmount: '54990.00',
          bniFee: '1500.00',
          endpointUrl: 'https://api.partner.mock/v1/dup/charge',
        });
      assertStandardErrorEnvelope(dupRes, 409, 'BILLER_CODE_EXISTS');

      for (const badRegex of ['^{12}$', '[unclosed(']) {
        const badReRes = await request(app)
          .post('/api/v1/admin/billers')
          .set('Authorization', `Bearer ${adminBizToken}`)
          .send({
            billerCode: `BAD_REGEX_${badRegex.length}`,
            displayName: 'Bad Regex',
            category: 'UTILITIES',
            billingNature: 'DYNAMIC',
            fixedAmount: '0.00',
            bniFee: '2500.00',
            regexValidator: badRegex,
            endpointUrl: 'https://api.partner.mock/v1/bad/inquiry',
          });
        assertStandardErrorEnvelope(badReRes, 400, 'INVALID_REGEX_PATTERN');
      }
    });

    it('TC-BIL-06: blocks ADMIN_OPS and CUSTOMER from POST /api/v1/admin/billers (403 FORBIDDEN)', async () => {
      const validBody = {
        billerCode: 'BLOCKED_CREATE',
        displayName: 'Blocked Create',
        category: 'SAAS',
        billingNature: 'FIXED',
        fixedAmount: '50000.00',
        bniFee: '1500.00',
        endpointUrl: 'https://api.partner.mock/v1/blocked/charge',
      };

      const opsRes = await request(app)
        .post('/api/v1/admin/billers')
        .set('Authorization', `Bearer ${adminOpsToken}`)
        .send(validBody);
      assertStandardErrorEnvelope(opsRes, 403, 'FORBIDDEN');

      const custRes = await request(app)
        .post('/api/v1/admin/billers')
        .set('Authorization', `Bearer ${customerToken}`)
        .send(validBody);
      assertStandardErrorEnvelope(custRes, 403, 'FORBIDDEN');
    });

    it('TC-BIL-34: rejects negative fees, >2 decimals, and invalid money strings on create', async () => {
      const base = {
        billerCode: 'MONEY_TEST_01',
        displayName: 'Money Test',
        category: 'SAAS',
        billingNature: 'FIXED',
        fixedAmount: '50000.00',
        bniFee: '1500.00',
        merchantFee: '0.00',
        endpointUrl: 'https://api.partner.mock/v1/money/charge',
      };

      const badVariants = [
        { ...base, bniFee: '-100.00' },
        { ...base, merchantFee: '-1.00' },
        { ...base, fixedAmount: '100.123' },
        { ...base, bniFee: '15.999' },
        { ...base, bniFee: 15.999 },
        { ...base, fixedAmount: 'abc' },
      ];

      for (const body of badVariants) {
        const res = await request(app)
          .post('/api/v1/admin/billers')
          .set('Authorization', `Bearer ${adminBizToken}`)
          .send(body);
        assertStandardErrorEnvelope(res, 400);
      }
    });

    it('TC-BIL-35: enforces billerCode regex ^[A-Z0-9_]+$ and length boundaries (3..30)', async () => {
      const base = {
        displayName: 'Code Boundary',
        category: 'SAAS',
        billingNature: 'FIXED',
        fixedAmount: '50000.00',
        bniFee: '1500.00',
        endpointUrl: 'https://api.partner.mock/v1/code/charge',
      };

      for (const badCode of ['AB', 'A'.repeat(31), 'spotify-prem']) {
        const res = await request(app)
          .post('/api/v1/admin/billers')
          .set('Authorization', `Bearer ${adminBizToken}`)
          .send({ ...base, billerCode: badCode });
        assertStandardErrorEnvelope(res, 400, 'VALIDATION_ERROR');
      }

      const minRes = await request(app)
        .post('/api/v1/admin/billers')
        .set('Authorization', `Bearer ${adminBizToken}`)
        .send({ ...base, billerCode: 'A_1' });
      expect(minRes.status).toBe(201);

      const maxRes = await request(app)
        .post('/api/v1/admin/billers')
        .set('Authorization', `Bearer ${adminBizToken}`)
        .send({ ...base, billerCode: 'B'.repeat(30) });
      expect(maxRes.status).toBe(201);
    });

    it('TC-BIL-36: enforces Zod boundaries for displayName, category, billingNature, regexValidator, endpointUrl, and logoUrl', async () => {
      const base = {
        billerCode: 'BOUNDARY_01',
        displayName: 'Boundary Biller',
        category: 'SAAS',
        billingNature: 'FIXED',
        fixedAmount: '50000.00',
        bniFee: '1500.00',
        endpointUrl: 'https://api.partner.mock/v1/boundary/charge',
      };

      const invalidBodies = [
        { ...base, displayName: 'A' },
        { ...base, category: 'FOOD' },
        { ...base, billingNature: 'HYBRID' },
        { ...base, regexValidator: 'a'.repeat(151) },
        { ...base, endpointUrl: 'not-a-url' },
        { ...base, endpointUrl: 'javascript:alert(1)' },
        { ...base, logoUrl: 'ftp://example.com/logo.png' },
      ];

      for (const body of invalidBodies) {
        const res = await request(app)
          .post('/api/v1/admin/billers')
          .set('Authorization', `Bearer ${adminBizToken}`)
          .send(body);
        assertStandardErrorEnvelope(res, 400, 'VALIDATION_ERROR');
      }
    });

    it('TC-BIL-37: accepts valid numeric moneyInputSchema inputs and serializes as 2-decimal strings', async () => {
      const res = await request(app)
        .post('/api/v1/admin/billers')
        .set('Authorization', `Bearer ${adminBizToken}`)
        .send({
          billerCode: 'NUM_MONEY_01',
          displayName: 'Numeric Money Biller',
          category: 'SAAS',
          billingNature: 'FIXED',
          fixedAmount: 54990,
          bniFee: 1500.5,
          merchantFee: 0,
          endpointUrl: 'https://api.partner.mock/v1/num/charge',
        });

      expect(res.status).toBe(201);
      expect(res.body.data.fixedAmount).toBe('54990.00');
      expect(res.body.data.bniFee).toBe('1500.50');
      expect(res.body.data.merchantFee).toBe('0.00');
    });

    it('TC-BIL-38: rejects ReDoS nested quantifier regexValidator "(a+)+$" with 400 INVALID_REGEX_PATTERN', async () => {
      const res = await request(app)
        .post('/api/v1/admin/billers')
        .set('Authorization', `Bearer ${adminBizToken}`)
        .send({
          billerCode: 'REDOS_HTTP',
          displayName: 'ReDoS HTTP',
          category: 'SAAS',
          billingNature: 'FIXED',
          fixedAmount: '50000.00',
          bniFee: '1500.00',
          regexValidator: '(a+)+$',
          endpointUrl: 'https://api.partner.mock/v1/redos/charge',
        });

      assertStandardErrorEnvelope(res, 400, 'INVALID_REGEX_PATTERN');
    });
  });

  // =========================================================================
  // Suite 5: Admin Biller Update (PUT /api/v1/admin/billers/:billerId)
  // =========================================================================
  describe('Suite 5: Admin Biller Update (PUT /api/v1/admin/billers/:billerId)', () => {
    it('TC-BIL-39: ADMIN_BIZ and SUPER_ADMIN update biller fees, displayName, and endpointUrl', async () => {
      const res = await request(app)
        .put(`/api/v1/admin/billers/${fixtures.spotify.billerId}`)
        .set('Authorization', `Bearer ${adminBizToken}`)
        .send({
          displayName: 'Spotify Premium Duo',
          fixedAmount: '71400.00',
          bniFee: '2000.00',
          endpointUrl: 'https://api.partner.mock/v2/spotify/charge',
        });

      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        billerId: fixtures.spotify.billerId,
        displayName: 'Spotify Premium Duo',
        fixedAmount: '71400.00',
        bniFee: '2000.00',
        endpointUrl: 'https://api.partner.mock/v2/spotify/charge',
      });
    });

    it('TC-BIL-40: validates FIXED <-> DYNAMIC transitions on PUT', async () => {
      const toFixedZero = await request(app)
        .put(`/api/v1/admin/billers/${fixtures.pln.billerId}`)
        .set('Authorization', `Bearer ${adminBizToken}`)
        .send({ billingNature: 'FIXED', fixedAmount: '0.00' });
      assertStandardErrorEnvelope(toFixedZero, 400, 'FIXED_AMOUNT_REQUIRED');

      const toDynamic = await request(app)
        .put(`/api/v1/admin/billers/${fixtures.spotify.billerId}`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({ billingNature: 'DYNAMIC', fixedAmount: '54990.00' });
      expect(toDynamic.status).toBe(200);
      expect(toDynamic.body.data.billingNature).toBe('DYNAMIC');
      expect(toDynamic.body.data.fixedAmount).toBe('0.00');
    });

    it('TC-BIL-41: rejects invalid regexValidator on PUT with 400 INVALID_REGEX_PATTERN', async () => {
      const res = await request(app)
        .put(`/api/v1/admin/billers/${fixtures.pln.billerId}`)
        .set('Authorization', `Bearer ${adminBizToken}`)
        .send({ regexValidator: '^{12}$' });

      assertStandardErrorEnvelope(res, 400, 'INVALID_REGEX_PATTERN');
    });

    it('TC-BIL-42: allows self-update keeping same billerCode and rejects colliding billerCode (409)', async () => {
      const selfRes = await request(app)
        .put(`/api/v1/admin/billers/${fixtures.spotify.billerId}`)
        .set('Authorization', `Bearer ${adminBizToken}`)
        .send({ billerCode: 'SPOTIFY_PREM', displayName: 'Spotify Self Update' });
      expect(selfRes.status).toBe(200);

      const dupRes = await request(app)
        .put(`/api/v1/admin/billers/${fixtures.spotify.billerId}`)
        .set('Authorization', `Bearer ${adminBizToken}`)
        .send({ billerCode: 'NETFLIX_STD' });
      assertStandardErrorEnvelope(dupRes, 409, 'BILLER_CODE_EXISTS');
    });

    it('TC-BIL-43: blocks ADMIN_OPS and CUSTOMER from PUT /api/v1/admin/billers/:billerId (403)', async () => {
      const opsRes = await request(app)
        .put(`/api/v1/admin/billers/${fixtures.spotify.billerId}`)
        .set('Authorization', `Bearer ${adminOpsToken}`)
        .send({ displayName: 'Blocked' });
      assertStandardErrorEnvelope(opsRes, 403, 'FORBIDDEN');

      const custRes = await request(app)
        .put(`/api/v1/admin/billers/${fixtures.spotify.billerId}`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ displayName: 'Blocked' });
      assertStandardErrorEnvelope(custRes, 403, 'FORBIDDEN');
    });

    it('TC-BIL-44: returns 404 BILLER_NOT_FOUND when updating non-existent billerId', async () => {
      const res = await request(app)
        .put('/api/v1/admin/billers/999999')
        .set('Authorization', `Bearer ${adminBizToken}`)
        .send({ displayName: 'Missing Biller' });

      assertStandardErrorEnvelope(res, 404, 'BILLER_NOT_FOUND');
    });

    it('TC-BIL-45: rejects invalid :billerId path param on Admin PUT/PATCH/DELETE with 400 VALIDATION_ERROR', async () => {
      const badPut = await request(app)
        .put('/api/v1/admin/billers/abc')
        .set('Authorization', `Bearer ${adminBizToken}`)
        .send({ displayName: 'Bad ID' });
      const badPatch = await request(app)
        .patch('/api/v1/admin/billers/0/status')
        .set('Authorization', `Bearer ${adminOpsToken}`)
        .send({ status: 'MAINTENANCE' });
      const badDelete = await request(app)
        .delete('/api/v1/admin/billers/-5')
        .set('Authorization', `Bearer ${adminBizToken}`);

      assertStandardErrorEnvelope(badPut, 400, 'VALIDATION_ERROR');
      assertStandardErrorEnvelope(badPatch, 400, 'VALIDATION_ERROR');
      assertStandardErrorEnvelope(badDelete, 400, 'VALIDATION_ERROR');
    });
  });

  // =========================================================================
  // Suite 6: Maintenance Circuit Breaker & Soft Delete
  // =========================================================================
  describe('Suite 6: Maintenance Circuit Breaker & Soft Delete', () => {
    it('TC-BIL-07: ADMIN_OPS sets PLN_POST to MAINTENANCE (200) and blocks customer inquiry (503 BILLER_IN_MAINTENANCE)', async () => {
      const toggleRes = await request(app)
        .patch(`/api/v1/admin/billers/${fixtures.pln.billerId}/status`)
        .set('Authorization', `Bearer ${adminOpsToken}`)
        .send({ status: 'MAINTENANCE' });

      expect(toggleRes.status).toBe(200);
      expect(toggleRes.body.data.status).toBe('MAINTENANCE');

      const listRes = await request(app)
        .get('/api/v1/billers')
        .set('Authorization', `Bearer ${customerToken}`);
      expect(listRes.status).toBe(200);
      expect(listRes.body.data.some((b: { billerCode: string }) => b.billerCode === 'PLN_POST')).toBe(
        false
      );

      const inquiryRes = await request(app)
        .post(`/api/v1/billers/${fixtures.pln.billerId}/inquiry`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ customerRefNumber: '512345678901' });
      assertStandardErrorEnvelope(inquiryRes, 503, 'BILLER_IN_MAINTENANCE');
    });

    it('TC-BIL-46: ADMIN_BIZ recovers MAINTENANCE biller back to ACTIVE and restores inquiry', async () => {
      const recoverRes = await request(app)
        .patch(`/api/v1/admin/billers/${fixtures.maintBiller.billerId}/status`)
        .set('Authorization', `Bearer ${adminBizToken}`)
        .send({ status: 'ACTIVE' });
      expect(recoverRes.status).toBe(200);
      expect(recoverRes.body.data.status).toBe('ACTIVE');

      const inquiryRes = await request(app)
        .post(`/api/v1/billers/${fixtures.maintBiller.billerId}/inquiry`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ customerRefNumber: 'dimas.aditya@gmail.com' });
      expect(inquiryRes.status).toBe(200);
      expect(inquiryRes.body.data.totalPayable).toBe('40000.00');
    });

    it('TC-BIL-47: rejects invalid status enum on PATCH /status with 400 VALIDATION_ERROR', async () => {
      const res1 = await request(app)
        .patch(`/api/v1/admin/billers/${fixtures.pln.billerId}/status`)
        .set('Authorization', `Bearer ${adminOpsToken}`)
        .send({ status: 'PAUSED' });
      const res2 = await request(app)
        .patch(`/api/v1/admin/billers/${fixtures.pln.billerId}/status`)
        .set('Authorization', `Bearer ${adminOpsToken}`)
        .send({});

      assertStandardErrorEnvelope(res1, 400, 'VALIDATION_ERROR');
      assertStandardErrorEnvelope(res2, 400, 'VALIDATION_ERROR');
    });

    it('TC-BIL-48: PATCH /status returns 404 for unknown biller and 403 for CUSTOMER', async () => {
      const missingRes = await request(app)
        .patch('/api/v1/admin/billers/999999/status')
        .set('Authorization', `Bearer ${adminOpsToken}`)
        .send({ status: 'MAINTENANCE' });
      assertStandardErrorEnvelope(missingRes, 404, 'BILLER_NOT_FOUND');

      const custRes = await request(app)
        .patch(`/api/v1/admin/billers/${fixtures.pln.billerId}/status`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ status: 'MAINTENANCE' });
      assertStandardErrorEnvelope(custRes, 403, 'FORBIDDEN');
    });

    it('TC-BIL-49: DELETE soft-deactivates biller (STATUS = INACTIVE) without hard deleting row', async () => {
      const countBefore = billersStore.billers.length;
      const delRes = await request(app)
        .delete(`/api/v1/admin/billers/${fixtures.spotify.billerId}`)
        .set('Authorization', `Bearer ${adminBizToken}`);

      expect(delRes.status).toBe(200);
      expect(delRes.body.data.status).toBe('INACTIVE');
      expect(billersStore.billers).toHaveLength(countBefore);

      const custDetail = await request(app)
        .get(`/api/v1/billers/${fixtures.spotify.billerId}`)
        .set('Authorization', `Bearer ${customerToken}`);
      assertStandardErrorEnvelope(custDetail, 404, 'BILLER_NOT_FOUND');

      const adminInactive = await request(app)
        .get('/api/v1/admin/billers?status=INACTIVE')
        .set('Authorization', `Bearer ${adminBizToken}`);
      expect(adminInactive.status).toBe(200);
      expect(
        adminInactive.body.data.some(
          (b: { billerCode: string }) => b.billerCode === 'SPOTIFY_PREM'
        )
      ).toBe(true);
    });

    it('TC-BIL-50: blocks ADMIN_OPS and CUSTOMER from DELETE /api/v1/admin/billers/:billerId (403)', async () => {
      const opsRes = await request(app)
        .delete(`/api/v1/admin/billers/${fixtures.spotify.billerId}`)
        .set('Authorization', `Bearer ${adminOpsToken}`);
      assertStandardErrorEnvelope(opsRes, 403, 'FORBIDDEN');

      const custRes = await request(app)
        .delete(`/api/v1/admin/billers/${fixtures.spotify.billerId}`)
        .set('Authorization', `Bearer ${customerToken}`);
      assertStandardErrorEnvelope(custRes, 403, 'FORBIDDEN');

      expect(
        billersStore.billers.find((b) => b.billerId === fixtures.spotify.billerId)?.status
      ).toBe('ACTIVE');
    });

    it('TC-BIL-51: DELETE returns 404 for unknown biller and 200 idempotently for already INACTIVE biller', async () => {
      const missingRes = await request(app)
        .delete('/api/v1/admin/billers/999999')
        .set('Authorization', `Bearer ${adminBizToken}`);
      assertStandardErrorEnvelope(missingRes, 404, 'BILLER_NOT_FOUND');

      const idemRes = await request(app)
        .delete(`/api/v1/admin/billers/${fixtures.inactiveBiller.billerId}`)
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(idemRes.status).toBe(200);
      expect(idemRes.body.data.status).toBe('INACTIVE');
    });
  });

  // =========================================================================
  // Suite 7: Security Headers, CORS & Error Non-Leakage
  // =========================================================================
  describe('Suite 7: Security Headers, CORS & Error Non-Leakage', () => {
    it('TC-BIL-57: applies Helmet headers, CORS allowlist, and x-request-id on /api/v1/admin/billers', async () => {
      const allowedRes = await request(app)
        .get('/api/v1/admin/billers')
        .set('Origin', 'http://localhost:5173')
        .set('x-request-id', 'qa-bil-001')
        .set('Authorization', `Bearer ${adminOpsToken}`);

      expect(allowedRes.headers['x-request-id']).toBe('qa-bil-001');
      expect(allowedRes.headers['x-powered-by']).toBeUndefined();
      expect(allowedRes.headers['x-content-type-options']).toBe('nosniff');
      expect(allowedRes.headers['access-control-allow-origin']).toBe('http://localhost:5173');

      const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      const blockedRes = await request(app)
        .get('/api/v1/admin/billers')
        .set('Origin', 'https://evil.example.com')
        .set('Authorization', `Bearer ${adminOpsToken}`);
      errSpy.mockRestore();

      expect(blockedRes.headers['access-control-allow-origin']).toBeUndefined();
      expect(blockedRes.status).toBeGreaterThanOrEqual(400);
    });

    it('TC-BIL-58: error envelopes omit SQL statements, stack traces, and secrets', async () => {
      const errRes = await request(app)
        .post('/api/v1/admin/billers')
        .set('Authorization', `Bearer ${adminOpsToken}`)
        .send({});
      assertStandardErrorEnvelope(errRes, 403, 'FORBIDDEN');
    });
  });

  // =========================================================================
  // Suite 8: BE-12 billingCycleDay & BE-14 Customer maintenanceUntil
  // =========================================================================
  describe('Suite 8: Gap Spec BE-12 & BE-14', () => {
    it('BE-12: returns billingCycleDay on inquiry (PLN 20, Spotify 25, unset FIXED null) and validates admin defaultBillingDay', async () => {
      const spotifyRes = await request(app)
        .post(`/api/v1/billers/${fixtures.spotify.billerId}/inquiry`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ customerRefNumber: 'dimas.aditya@gmail.com' });
      expect(spotifyRes.status).toBe(200);
      expect(spotifyRes.body.data.billingCycleDay).toBe(25);

      const notionRes = await request(app)
        .post(`/api/v1/billers/${fixtures.notionSaas.billerId}/inquiry`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ customerRefNumber: 'ws-001' });
      expect(notionRes.status).toBe(200);
      expect('billingCycleDay' in notionRes.body.data).toBe(true);
      expect(notionRes.body.data.billingCycleDay).toBeNull();

      const badCreate = await request(app)
        .post('/api/v1/admin/billers')
        .set('Authorization', `Bearer ${adminBizToken}`)
        .send({
          billerCode: 'BAD_DAY_SAAS',
          displayName: 'Bad Day',
          category: 'SAAS',
          billingNature: 'FIXED',
          fixedAmount: '50000.00',
          endpointUrl: 'https://api.partner.mock/v1/badday',
          defaultBillingDay: 32,
        });
      assertStandardErrorEnvelope(badCreate, 400, 'VALIDATION_ERROR');

      const goodUpdate = await request(app)
        .put(`/api/v1/admin/billers/${fixtures.notionSaas.billerId}`)
        .set('Authorization', `Bearer ${adminBizToken}`)
        .send({ defaultBillingDay: 10 });
      expect(goodUpdate.status).toBe(200);
      expect(goodUpdate.body.data.defaultBillingDay).toBe(10);

      const notionAfter = await request(app)
        .post(`/api/v1/billers/${fixtures.notionSaas.billerId}/inquiry`)
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ customerRefNumber: 'ws-001' });
      expect(notionAfter.body.data.billingCycleDay).toBe(10);
    });

    it('BE-14: exposes maintenanceUntil on customer billers without leaking maintenanceReason/maintenanceNote', async () => {
      const reactivateAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
      const patchRes = await request(app)
        .patch(`/api/v1/admin/billers/${fixtures.spotify.billerId}/status`)
        .set('Authorization', `Bearer ${adminOpsToken}`)
        .send({
          status: 'MAINTENANCE',
          reason: 'Partner gateway upgrade',
          note: 'Internal ops note only',
          reactivateAt,
        });
      expect(patchRes.status).toBe(200);

      const maintList = await request(app)
        .get('/api/v1/billers?status=MAINTENANCE')
        .set('Authorization', `Bearer ${customerToken}`);
      expect(maintList.status).toBe(200);
      const spotifyMaint = maintList.body.data.find(
        (b: { billerCode: string }) => b.billerCode === 'SPOTIFY_PREM'
      );
      const existingMaint = maintList.body.data.find(
        (b: { billerCode: string }) => b.billerCode === 'VIDIO_PREM'
      );
      expect(spotifyMaint.maintenanceUntil).toBe(reactivateAt);
      expect(spotifyMaint.maintenanceReason).toBeUndefined();
      expect(spotifyMaint.maintenanceNote).toBeUndefined();
      expect(existingMaint.maintenanceUntil).toBeNull();

      const activeList = await request(app)
        .get('/api/v1/billers')
        .set('Authorization', `Bearer ${customerToken}`);
      for (const b of activeList.body.data) {
        expect('maintenanceUntil' in b).toBe(true);
        expect(b.maintenanceUntil).toBeNull();
      }
    });
  });
});
