import request from 'supertest';
import { Money } from '../../lib/money';
import { buildAccessJwt, TEST_JWT_ACCESS_SECRET } from '../helpers/auth-test-helpers';
import {
  createMockDirectApiClient,
  createMockTransactionsDataSource,
  ensureTestTransactionsEnv,
  InMemoryTransactionsStore,
  seedAnalyticsDefaults,
} from '../helpers/analytics-test-helpers';

ensureTestTransactionsEnv();

const anaStore = new InMemoryTransactionsStore();
const mockAnaDataSource = createMockTransactionsDataSource(anaStore);
const mockDirectApiClient = createMockDirectApiClient(anaStore);

jest.mock('../../db/data-source', () => ({
  AppDataSource: mockAnaDataSource,
  initializeDatabase: jest.fn(async () => mockAnaDataSource),
  closeDatabase: jest.fn(async () => undefined),
  checkDatabaseHealth: jest.fn(async () => 'connected'),
}));

jest.mock('../../lib/direct-api-client', () => ({
  directApiClient: mockDirectApiClient,
}));

jest.mock('../../lib/push-notifier', () => ({
  sendExpoPushMessages: jest.fn(async () => []),
  getMockPushQueue: jest.fn(() => []),
  clearMockPushQueue: jest.fn(),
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

describe('MOD-08 Executive Analytics & FBI Reporting — HTTP Integration Tests (Supertest)', () => {
  let fixtures: ReturnType<typeof seedAnalyticsDefaults>;
  let customerToken: string;
  let budiOpsToken: string;
  let sariBizToken: string;
  let rakaSuperToken: string;

  beforeEach(() => {
    ensureTestTransactionsEnv();
    fixtures = seedAnalyticsDefaults(anaStore);

    customerToken = buildAccessJwt({
      sub: fixtures.u1Over3.userId,
      actorType: 'CUSTOMER',
      cif: fixtures.u1Over3.cifNumber,
    });
    budiOpsToken = buildAccessJwt({
      sub: fixtures.budiOps.adminId,
      actorType: 'ADMIN',
      role: 'ADMIN_OPS',
    });
    sariBizToken = buildAccessJwt({
      sub: fixtures.sariBiz.adminId,
      actorType: 'ADMIN',
      role: 'ADMIN_BIZ',
    });
    rakaSuperToken = buildAccessJwt({
      sub: fixtures.rakaSuper.adminId,
      actorType: 'ADMIN',
      role: 'SUPER_ADMIN',
    });
  });

  // =========================================================================
  // Suite 1–5: Executive Analytics HTTP Endpoints
  // =========================================================================
  describe('Executive Analytics & FBI Endpoints (/api/v1/admin/analytics)', () => {
    it('TC-ANA-01 (HTTP) & TC-ANA-08: ADMIN_BIZ GET /fbi-summary returns exact SUCCESS FBI/volume strings and daily series', async () => {
      const res = await request(app)
        .get('/api/v1/admin/analytics/fbi-summary?fromDate=2026-12-01&toDate=2026-12-31&granularity=daily')
        .set('Authorization', `Bearer ${sariBizToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toMatchObject({
        fromDate: '2026-12-01',
        toDate: '2026-12-31',
        granularity: 'daily',
        currency: 'IDR',
        summary: {
          totalTransactions: 5,
          successfulDebits: 3,
          failedDebits: 1,
          retryQueueDebits: 1,
          successRatePercent: '60.00',
          totalVolumeRupiah: '2090990.33',
          totalFeeBasedIncome: '6000.67',
        },
      });
      expect(res.body.data.series.map((s: { period: string }) => s.period)).toEqual([
        '2026-12-01',
        '2026-12-02',
        '2026-12-10',
      ]);
    });

    it('TC-ANA-02 (HTTP): GET /fbi-summary on empty range returns "0.00" without NaN', async () => {
      const res = await request(app)
        .get('/api/v1/admin/analytics/fbi-summary?fromDate=2025-01-01&toDate=2025-01-31')
        .set('Authorization', `Bearer ${sariBizToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.summary).toMatchObject({
        totalTransactions: 0,
        successRatePercent: '0.00',
        totalVolumeRupiah: '0.00',
        totalFeeBasedIncome: '0.00',
      });
      expect(res.body.data.series).toEqual([]);
    });

    it('TC-ANA-03 (HTTP): GET /fbi-summary rejects fromDate > toDate with 400 INVALID_DATE_RANGE', async () => {
      const res = await request(app)
        .get('/api/v1/admin/analytics/fbi-summary?fromDate=2026-12-31&toDate=2026-12-01')
        .set('Authorization', `Bearer ${sariBizToken}`);
      assertStandardErrorEnvelope(res, 400, 'INVALID_DATE_RANGE');
    });

    it('TC-ANA-10 (HTTP): GET /fbi-summary enforces Asia/Jakarta UTC+7 day boundary cleanly', async () => {
      const res = await request(app)
        .get('/api/v1/admin/analytics/fbi-summary?fromDate=2026-12-01&toDate=2026-12-01')
        .set('Authorization', `Bearer ${sariBizToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.summary.successfulDebits).toBe(1);
      expect(res.body.data.summary.totalVolumeRupiah).toBe('54990.33');
    });

    it('TC-ANA-14 (HTTP): GET /fbi-summary rejects invalid granularity and impossible date 2026-02-30', async () => {
      assertStandardErrorEnvelope(
        await request(app)
          .get('/api/v1/admin/analytics/fbi-summary?granularity=weekly')
          .set('Authorization', `Bearer ${sariBizToken}`),
        400,
        'VALIDATION_ERROR'
      );
      assertStandardErrorEnvelope(
        await request(app)
          .get('/api/v1/admin/analytics/fbi-summary?fromDate=2026-02-01&toDate=2026-02-30')
          .set('Authorization', `Bearer ${sariBizToken}`),
        400,
        'VALIDATION_ERROR'
      );
    });

    it('TC-ANA-04 (HTTP) & TC-ANA-16 & TC-ANA-17: GET /billers ranks DESC by FBI and filters cleanly by category', async () => {
      const res = await request(app)
        .get('/api/v1/admin/analytics/billers?category=STREAMING&fromDate=2026-12-01&toDate=2026-12-31')
        .set('Authorization', `Bearer ${sariBizToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.byBiller).toHaveLength(2);
      expect(res.body.data.byBiller[0].billerCode).toBe('NETFLIX_STD');
      expect(res.body.data.byBiller[1].billerCode).toBe('SPOTIFY_PREM');
      expect(res.body.data.byCategory).toHaveLength(1);
      expect(res.body.data.byCategory[0].category).toBe('STREAMING');
      expect(res.body.data.byCategory[0].bniFeeBasedIncome).toBe(
        Money.toFixed2(
          Money.sum([
            Money.from(res.body.data.byBiller[0].bniFeeBasedIncome),
            Money.from(res.body.data.byBiller[1].bniFeeBasedIncome),
          ])
        )
      );

      const allRes = await request(app)
        .get('/api/v1/admin/analytics/billers?fromDate=2026-12-01&toDate=2026-12-31')
        .set('Authorization', `Bearer ${sariBizToken}`);
      expect(allRes.status).toBe(200);
      expect(allRes.body.data.byBiller[0].billerCode).toBe('PLN_POST');
    });

    it('TC-ANA-21 (HTTP): GET /billers rejects inverted dates with 400 INVALID_DATE_RANGE', async () => {
      const res = await request(app)
        .get('/api/v1/admin/analytics/billers?fromDate=2026-12-31&toDate=2026-12-01')
        .set('Authorization', `Bearer ${sariBizToken}`);
      assertStandardErrorEnvelope(res, 400, 'INVALID_DATE_RANGE');
    });

    it('TC-ANA-05 (HTTP) & TC-ANA-23: GET /mandates returns strict >3 adoption KPIs & biometric coverage', async () => {
      const res = await request(app)
        .get('/api/v1/admin/analytics/mandates')
        .set('Authorization', `Bearer ${sariBizToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        totalActiveCustomers: 4,
        customersWithOver3Mandates: 1,
        over3MandatesAdoptionPercent: '25.00',
        biometricVerifiedPercent: '100.00',
      });
    });

    it('TC-ANA-06 (HTTP) & TC-ANA-29..TC-ANA-31: GET /export streams text/csv with formula neutralization & RFC-4180 quoting', async () => {
      const formulaBiller = anaStore.insertBiller({
        billerCode: '=BAD_CODE',
        displayName: '=CMD(), "Comma" Co',
        category: 'SAAS',
        billingNature: 'FIXED',
        fixedAmount: '10000.00',
        bniFee: '500.00',
        endpointUrl: 'https://mock.bni.internal/formula',
        status: 'ACTIVE',
      });
      const fmMandate = anaStore.saveMandate({
        userId: fixtures.u1Over3.userId,
        accountId: 1,
        billerId: formulaBiller.billerId,
        customerRefNumber: 'fm-ref',
        status: 'ACTIVE',
      });
      anaStore.saveTransaction({
        mandateId: fmMandate.mandateId,
        amount: '10000.00',
        feeAmount: '500.00',
        totalDebited: '10500.00',
        status: 'SUCCESS',
        idempotencyKey: 'fm-tx-1',
        executedAt: new Date('2026-12-12T05:00:00.000+07:00'),
      });

      const res = await request(app)
        .get('/api/v1/admin/analytics/export?fromDate=2026-12-01&toDate=2026-12-31&format=csv')
        .set('Authorization', `Bearer ${sariBizToken}`);

      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/csv/i);
      expect(res.headers['content-disposition']).toMatch(/attachment;\s*filename="subsync-fbi-report-.*\.csv"/);
      const lines = res.text.trim().split(/\r?\n/);
      expect(lines[0]).toBe(
        'transaction_id,executed_at,biller_code,biller_name,category,status,amount_idr,fee_amount_idr,total_debited_idr,idempotency_key'
      );
      expect(res.text).toContain("'=BAD_CODE");
      expect(res.text).toContain('"\'=CMD(), ""Comma"" Co"');
    });

    it('TC-ANA-34 & TC-ANA-35 (HTTP): GET /export validates date range and format parameter', async () => {
      assertStandardErrorEnvelope(
        await request(app)
          .get('/api/v1/admin/analytics/export?fromDate=2026-12-31&toDate=2026-12-01&format=csv')
          .set('Authorization', `Bearer ${sariBizToken}`),
        400,
        'INVALID_DATE_RANGE'
      );

      assertStandardErrorEnvelope(
        await request(app)
          .get('/api/v1/admin/analytics/export?fromDate=2026-12-01&toDate=2026-12-31&format=xlsx')
          .set('Authorization', `Bearer ${sariBizToken}`),
        400,
        'VALIDATION_ERROR'
      );

      const defaultFmt = await request(app)
        .get('/api/v1/admin/analytics/export?fromDate=2026-12-01&toDate=2026-12-31')
        .set('Authorization', `Bearer ${sariBizToken}`);
      expect(defaultFmt.status).toBe(200);
      expect(defaultFmt.headers['content-type']).toMatch(/text\/csv/i);
    });
  });

  // =========================================================================
  // Suite 6: RBAC, PII Omission & Error Envelope Security
  // =========================================================================
  describe('Analytics RBAC, PII Omission & Error Envelope Security', () => {
    it('TC-ANA-07 (HTTP) & TC-ANA-37 & TC-ANA-38: CUSTOMER and ADMIN_OPS blocked (403 FORBIDDEN) across all 4 endpoints', async () => {
      const paths = [
        '/api/v1/admin/analytics/fbi-summary',
        '/api/v1/admin/analytics/billers',
        '/api/v1/admin/analytics/mandates',
        '/api/v1/admin/analytics/export',
      ];
      for (const token of [customerToken, budiOpsToken]) {
        for (const p of paths) {
          assertStandardErrorEnvelope(
            await request(app).get(p).set('Authorization', `Bearer ${token}`),
            403,
            'FORBIDDEN'
          );
        }
      }
    });

    it('TC-ANA-36: SUPER_ADMIN authorized (200 OK) across all 4 analytics endpoints', async () => {
      expect(
        (
          await request(app)
            .get('/api/v1/admin/analytics/fbi-summary')
            .set('Authorization', `Bearer ${rakaSuperToken}`)
        ).status
      ).toBe(200);
      expect(
        (
          await request(app)
            .get('/api/v1/admin/analytics/billers')
            .set('Authorization', `Bearer ${rakaSuperToken}`)
        ).status
      ).toBe(200);
      expect(
        (
          await request(app)
            .get('/api/v1/admin/analytics/mandates')
            .set('Authorization', `Bearer ${rakaSuperToken}`)
        ).status
      ).toBe(200);
      expect(
        (
          await request(app)
            .get('/api/v1/admin/analytics/export')
            .set('Authorization', `Bearer ${rakaSuperToken}`)
        ).status
      ).toBe(200);
    });

    it('TC-ANA-39: Unauthenticated requests return 401 UNAUTHORIZED across all 4 analytics endpoints', async () => {
      for (const p of [
        '/api/v1/admin/analytics/fbi-summary',
        '/api/v1/admin/analytics/billers',
        '/api/v1/admin/analytics/mandates',
        '/api/v1/admin/analytics/export',
      ]) {
        assertStandardErrorEnvelope(await request(app).get(p), 401, 'UNAUTHORIZED');
      }
    });

    it('TC-ANA-40: Analytics responses and CSV omit customer PII/secrets (passwordHash, biometricToken, accountNumber)', async () => {
      const fbi = await request(app)
        .get('/api/v1/admin/analytics/fbi-summary?fromDate=2026-12-01&toDate=2026-12-31')
        .set('Authorization', `Bearer ${sariBizToken}`);
      const billers = await request(app)
        .get('/api/v1/admin/analytics/billers?fromDate=2026-12-01&toDate=2026-12-31')
        .set('Authorization', `Bearer ${sariBizToken}`);
      const mandates = await request(app)
        .get('/api/v1/admin/analytics/mandates')
        .set('Authorization', `Bearer ${sariBizToken}`);
      const csv = await request(app)
        .get('/api/v1/admin/analytics/export?fromDate=2026-12-01&toDate=2026-12-31')
        .set('Authorization', `Bearer ${sariBizToken}`);

      for (const bodyText of [
        JSON.stringify(fbi.body),
        JSON.stringify(billers.body),
        JSON.stringify(mandates.body),
        csv.text,
      ]) {
        expect(bodyText).not.toContain('passwordHash');
        expect(bodyText).not.toContain('biometricToken');
        expect(bodyText).not.toContain('1100000001');
        expect(bodyText).not.toContain('$2b$');
      }
    });

    it('TC-ANA-41 (HTTP): Failure envelopes include x-request-id and standard error payload', async () => {
      assertStandardErrorEnvelope(
        await request(app)
          .get('/api/v1/admin/analytics/fbi-summary')
          .set('Authorization', `Bearer ${budiOpsToken}`),
        403,
        'FORBIDDEN'
      );
    });
  });
});
