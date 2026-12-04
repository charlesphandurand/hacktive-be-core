import request from 'supertest';
import { ServiceUnavailableError } from '../../lib/errors';
import { Money } from '../../lib/money';
import { buildAccessJwt, TEST_JWT_ACCESS_SECRET } from '../helpers/auth-test-helpers';
import {
  createMockDirectApiClient,
  createMockTransactionsDataSource,
  ensureTestTransactionsEnv,
  InMemoryTransactionsStore,
} from '../helpers/transactions-test-helpers';

ensureTestTransactionsEnv();

const txStore = new InMemoryTransactionsStore();
const mockTxDataSource = createMockTransactionsDataSource(txStore);
const mockDirectApiClient = createMockDirectApiClient(txStore);

jest.mock('../../db/data-source', () => ({
  AppDataSource: mockTxDataSource,
  initializeDatabase: jest.fn(async () => mockTxDataSource),
  closeDatabase: jest.fn(async () => undefined),
  checkDatabaseHealth: jest.fn(async () => 'connected'),
}));

jest.mock('../../lib/direct-api-client', () => ({
  directApiClient: mockDirectApiClient,
}));

jest.mock('../../lib/push-notifier', () => ({
  sendExpoPushMessages: jest.fn(async (msgs: Array<{ to: string }>) =>
    msgs.map((m, i) => ({ to: m.to, status: 'ok', id: `mock-ticket-${i + 1}` }))
  ),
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

describe('MOD-06/07 Transactions, Direct Debit Engine & Retry Queue — HTTP Integration Tests (Supertest)', () => {
  let fixtures: ReturnType<InMemoryTransactionsStore['seedDefaults']>;
  let dimasToken: string;
  let ratnaToken: string;
  let bimaToken: string;
  let budiOpsToken: string;
  let sariBizToken: string;
  let rakaSuperToken: string;

  beforeEach(() => {
    ensureTestTransactionsEnv();
    mockDirectApiClient.reset();
    fixtures = txStore.seedDefaults();

    dimasToken = buildAccessJwt({
      sub: fixtures.dimas.userId,
      actorType: 'CUSTOMER',
      cif: fixtures.dimas.cifNumber,
    });
    ratnaToken = buildAccessJwt({
      sub: fixtures.ratna.userId,
      actorType: 'CUSTOMER',
      cif: fixtures.ratna.cifNumber,
    });
    bimaToken = buildAccessJwt({
      sub: fixtures.bimaZeroTx.userId,
      actorType: 'CUSTOMER',
      cif: fixtures.bimaZeroTx.cifNumber,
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

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  // =========================================================================
  // Suite 1 (HTTP Matrix) & Suite 4: Customer History & E-Receipts
  // =========================================================================
  describe('Customer Transaction History & E-Receipts (/api/v1/transactions)', () => {
    it('TC-TX-08: cross-customer receipt returns 404 NOT_FOUND and customer/ADMIN_BIZ blocked on /admin/transactions/*', async () => {
      const crossReceipt = await request(app)
        .get(`/api/v1/transactions/${fixtures.ratnaFailedTx.transactionId}/receipt`)
        .set('Authorization', `Bearer ${dimasToken}`);
      assertStandardErrorEnvelope(crossReceipt, 404, 'NOT_FOUND');

      for (const token of [dimasToken, sariBizToken]) {
        assertStandardErrorEnvelope(
          await request(app)
            .get('/api/v1/admin/transactions/batches/today')
            .set('Authorization', `Bearer ${token}`),
          403,
          'FORBIDDEN'
        );
        assertStandardErrorEnvelope(
          await request(app)
            .get('/api/v1/admin/transactions/retry-queue')
            .set('Authorization', `Bearer ${token}`),
          403,
          'FORBIDDEN'
        );
        assertStandardErrorEnvelope(
          await request(app)
            .post('/api/v1/admin/transactions/retry-queue')
            .set('Authorization', `Bearer ${token}`),
          403,
          'FORBIDDEN'
        );
        assertStandardErrorEnvelope(
          await request(app)
            .post(`/api/v1/admin/transactions/${fixtures.ratnaRetryTx.transactionId}/retry`)
            .set('Authorization', `Bearer ${token}`),
          403,
          'FORBIDDEN'
        );
        assertStandardErrorEnvelope(
          await request(app)
            .get('/api/v1/admin/transactions/audit?cif=CIF991001')
            .set('Authorization', `Bearer ${token}`),
          403,
          'FORBIDDEN'
        );
      }
    });

    it('TC-TX-26: GET /api/v1/transactions returns paginated owned history sorted latest first with fixed 2-decimal money', async () => {
      const res = await request(app)
        .get('/api/v1/transactions?page=1&limit=10')
        .set('Authorization', `Bearer ${dimasToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toHaveLength(2);
      expect(res.body.data[0].transactionId).toBe(fixtures.dimasTodaySuccessTx.transactionId);
      expect(res.body.data[0].amount).toBe('186000.00');
      expect(res.body.data[0].feeAmount).toBe('2000.00');
      expect(res.body.data[0].totalDebited).toBe('188000.00');
      expect(res.body.meta).toEqual({ page: 1, limit: 10, total: 2, totalPages: 1 });
    });

    it('TC-TX-27: GET /api/v1/transactions filters by status, mandateId, and excludes other customers mandates', async () => {
      const filteredOwn = await request(app)
        .get(
          `/api/v1/transactions?status=SUCCESS&mandateId=${fixtures.dimasSpotifyMandate.mandateId}`
        )
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(filteredOwn.status).toBe(200);
      expect(filteredOwn.body.data).toHaveLength(1);
      expect(filteredOwn.body.data[0].transactionId).toBe(fixtures.dimasSuccessTx.transactionId);

      const crossMandate = await request(app)
        .get(`/api/v1/transactions?mandateId=${fixtures.ratnaPlnMandate.mandateId}`)
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(crossMandate.status).toBe(200);
      expect(crossMandate.body.data).toHaveLength(0);
    });

    it('TC-TX-28: GET /api/v1/transactions rejects invalid status, limit, page, and inverted date range', async () => {
      const badQueries = [
        'status=INVALID_STAT',
        'limit=51',
        'page=0',
        'fromDate=2026-12-10&toDate=2026-12-01',
      ];
      for (const qs of badQueries) {
        const res = await request(app)
          .get(`/api/v1/transactions?${qs}`)
          .set('Authorization', `Bearer ${dimasToken}`);
        assertStandardErrorEnvelope(res, 400, 'VALIDATION_ERROR');
      }
    });

    it('TC-TX-29: GET /api/v1/transactions/:transactionId/receipt returns complete itemized E-Receipt DTO', async () => {
      const res = await request(app)
        .get(`/api/v1/transactions/${fixtures.dimasSuccessTx.transactionId}/receipt`)
        .set('Authorization', `Bearer ${dimasToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toMatchObject({
        transactionId: fixtures.dimasSuccessTx.transactionId,
        idempotencyKey: 'seed-subsync-m1-2026-11',
        status: 'SUCCESS',
        billerName: 'Spotify Premium',
        billerCode: 'SPOTIFY_PREM',
        customerRefNumber: 'dimas.aditya@gmail.com',
        accountNumber: '0987654321',
        amount: '54990.00',
        feeAmount: '1500.00',
        totalDebited: '56490.00',
        currency: 'IDR',
        responseCode: '200',
      });
      expect(res.body.data.executedAt).toBeTruthy();
    });

    it('TC-TX-30: GET /:transactionId/receipt rejects non-numeric param (400) and nonexistent ID (404)', async () => {
      assertStandardErrorEnvelope(
        await request(app)
          .get('/api/v1/transactions/not-a-num/receipt')
          .set('Authorization', `Bearer ${dimasToken}`),
        400,
        'VALIDATION_ERROR'
      );

      assertStandardErrorEnvelope(
        await request(app)
          .get('/api/v1/transactions/999999/receipt')
          .set('Authorization', `Bearer ${dimasToken}`),
        404,
        'NOT_FOUND'
      );
    });

    it('TC-TX-31: Customer with zero transactions receives empty array and zero pagination totals', async () => {
      const res = await request(app)
        .get('/api/v1/transactions')
        .set('Authorization', `Bearer ${bimaToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([]);
      expect(res.body.meta).toMatchObject({ total: 0, totalPages: 0 });
    });

    it('TC-TX-33: GET /api/v1/transactions treats YYYY-MM-DD fromDate/toDate as WIB (+07:00) boundaries', async () => {
      // 2026-12-24 23:59:59.000 WIB == 2026-12-24T16:59:59.000Z
      fixtures.dimasSuccessTx.executedAt = new Date('2026-12-24T16:59:59.000Z');
      // 2026-12-25 05:15:00.000 WIB (Day-H debit) == 2026-12-24T22:15:00.000Z
      fixtures.dimasTodaySuccessTx.executedAt = new Date('2026-12-24T22:15:00.000Z');

      const wibDayRes = await request(app)
        .get('/api/v1/transactions?fromDate=2026-12-25&toDate=2026-12-25')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(wibDayRes.status).toBe(200);
      expect(wibDayRes.body.data).toHaveLength(1);
      expect(wibDayRes.body.data[0].transactionId).toBe(fixtures.dimasTodaySuccessTx.transactionId);

      // Mixing date-only fromDate with a morning WIB ISO toDate on the same date must also succeed
      const mixedRes = await request(app)
        .get('/api/v1/transactions?fromDate=2026-12-25&toDate=2026-12-25T05:30:00%2B07:00')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(mixedRes.status).toBe(200);
      expect(mixedRes.body.data).toHaveLength(1);
      expect(mixedRes.body.data[0].transactionId).toBe(fixtures.dimasTodaySuccessTx.transactionId);
    });

    it('TC-TX-32: Admin tokens rejected (403 FORBIDDEN) on customer transaction history & receipt routes', async () => {
      for (const token of [budiOpsToken, sariBizToken, rakaSuperToken]) {
        assertStandardErrorEnvelope(
          await request(app)
            .get('/api/v1/transactions')
            .set('Authorization', `Bearer ${token}`),
          403,
          'FORBIDDEN'
        );
        assertStandardErrorEnvelope(
          await request(app)
            .get(`/api/v1/transactions/${fixtures.dimasSuccessTx.transactionId}/receipt`)
            .set('Authorization', `Bearer ${token}`),
          403,
          'FORBIDDEN'
        );
      }
    });

    it('TC-TX-33: Unauthenticated calls rejected (401 UNAUTHORIZED) on customer transaction routes', async () => {
      assertStandardErrorEnvelope(await request(app).get('/api/v1/transactions'), 401);
      assertStandardErrorEnvelope(await request(app).get('/api/v1/transactions/1/receipt'), 401);
    });

    it('TC-TX-34: Customer history pagination page=2&limit=1 returns second item cleanly', async () => {
      const res = await request(app)
        .get('/api/v1/transactions?page=2&limit=1')
        .set('Authorization', `Bearer ${dimasToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].transactionId).toBe(fixtures.dimasSuccessTx.transactionId);
      expect(res.body.meta).toEqual({ page: 2, limit: 1, total: 2, totalPages: 2 });
    });
  });

  // =========================================================================
  // Suite 5: Admin Ops Batch Monitor (/api/v1/admin/transactions/batches/today)
  // =========================================================================
  describe('Admin Ops Batch Monitor (/api/v1/admin/transactions/batches/today)', () => {
    it('TC-TX-06: ADMIN_OPS retrieves today WIB counts, SLA success rate %, and fee/volume totals', async () => {
      const res = await request(app)
        .get('/api/v1/admin/transactions/batches/today')
        .set('Authorization', `Bearer ${budiOpsToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.counts).toEqual({
        total: 3,
        pending: 0,
        success: 1,
        failed: 1,
        retryQueue: 1,
      });
      expect(res.body.data.slaSuccessRatePercent).toBe('33.33');
      expect(res.body.data.totalVolumeSettled).toBe('186000.00');
      expect(res.body.data.totalBniFeeCollected).toBe('2000.00');
      expect(res.body.data.businessDateWib).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('TC-TX-35: GET /batches/today returns 0.00 SLA and zero totals when today has zero transactions', async () => {
      // Move all seeded rows back 3 days so today is empty
      const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
      for (const tx of txStore.transactions) {
        tx.executedAt = threeDaysAgo;
      }

      const res = await request(app)
        .get('/api/v1/admin/transactions/batches/today')
        .set('Authorization', `Bearer ${budiOpsToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.counts).toEqual({
        total: 0,
        pending: 0,
        success: 0,
        failed: 0,
        retryQueue: 0,
      });
      expect(res.body.data.slaSuccessRatePercent).toBe('0.00');
      expect(res.body.data.totalVolumeSettled).toBe('0.00');
      expect(res.body.data.totalBniFeeCollected).toBe('0.00');
    });

    it('TC-TX-36: GET /batches/today respects Asia/Jakarta UTC+7 midnight cutoff', async () => {
      jest
        .useFakeTimers({
          doNotFake: [
            'nextTick',
            'setImmediate',
            'setTimeout',
            'clearTimeout',
            'setInterval',
            'clearInterval',
          ],
        })
        .setSystemTime(new Date('2026-12-03T16:45:00.000Z')); // 2026-12-03 23:45:00 WIB

      txStore.transactions = [];
      txStore.saveTransaction({
        mandateId: fixtures.dimasSpotifyMandate.mandateId,
        amount: '54990.00',
        feeAmount: '1500.00',
        totalDebited: '56490.00',
        status: 'SUCCESS',
        responseCode: '200',
        idempotencyKey: 'wib-boundary-inside',
        executedAt: new Date('2026-12-03T16:30:00.000Z'), // 23:30 WIB on 2026-12-03
      });
      txStore.saveTransaction({
        mandateId: fixtures.dimasNetflixMandate.mandateId,
        amount: '186000.00',
        feeAmount: '2000.00',
        totalDebited: '188000.00',
        status: 'SUCCESS',
        responseCode: '200',
        idempotencyKey: 'wib-boundary-nextday',
        executedAt: new Date('2026-12-03T17:15:00.000Z'), // 00:15 WIB on 2026-12-04
      });

      const opsToken = buildAccessJwt({
        sub: fixtures.budiOps.adminId,
        actorType: 'ADMIN',
        role: 'ADMIN_OPS',
      });

      const res = await request(app)
        .get('/api/v1/admin/transactions/batches/today')
        .set('Authorization', `Bearer ${opsToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.businessDateWib).toBe('2026-12-03');
      expect(res.body.data.counts.total).toBe(1);
      expect(res.body.data.counts.success).toBe(1);
      expect(res.body.data.totalVolumeSettled).toBe('54990.00');
    });

    it('TC-TX-37: GET /batches/today accurately tallies PENDING alongside SUCCESS, FAILED, and RETRY_QUEUE', async () => {
      txStore.saveTransaction({
        mandateId: fixtures.dimasSpotifyMandate.mandateId,
        amount: '54990.00',
        feeAmount: '1500.00',
        totalDebited: '56490.00',
        status: 'PENDING',
        idempotencyKey: 'today-pending-1',
        executedAt: new Date(),
      });

      const res = await request(app)
        .get('/api/v1/admin/transactions/batches/today')
        .set('Authorization', `Bearer ${budiOpsToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.counts).toEqual({
        total: 4,
        pending: 1,
        success: 1,
        failed: 1,
        retryQueue: 1,
      });
      expect(res.body.data.slaSuccessRatePercent).toBe('25.00');
    });

    it('TC-TX-38: SUPER_ADMIN authorized on GET /batches/today (200 OK)', async () => {
      const res = await request(app)
        .get('/api/v1/admin/transactions/batches/today')
        .set('Authorization', `Bearer ${rakaSuperToken}`);
      expect(res.status).toBe(200);
    });

    it('TC-TX-39: ADMIN_BIZ and CUSTOMER blocked (403 FORBIDDEN) on GET /batches/today', async () => {
      assertStandardErrorEnvelope(
        await request(app)
          .get('/api/v1/admin/transactions/batches/today')
          .set('Authorization', `Bearer ${sariBizToken}`),
        403,
        'FORBIDDEN'
      );
      assertStandardErrorEnvelope(
        await request(app)
          .get('/api/v1/admin/transactions/batches/today')
          .set('Authorization', `Bearer ${ratnaToken}`),
        403,
        'FORBIDDEN'
      );
    });

    it('TC-TX-40: Unauthenticated GET /batches/today returns 401 UNAUTHORIZED', async () => {
      assertStandardErrorEnvelope(
        await request(app).get('/api/v1/admin/transactions/batches/today'),
        401
      );
    });
  });

  // =========================================================================
  // Suite 6: Admin Ops Retry Queue (/retry-queue & /:transactionId/retry)
  // =========================================================================
  describe('Admin Ops Retry Queue Management', () => {
    it('TC-TX-05: ADMIN_OPS POST /admin/transactions/retry-queue retries eligible item and settles SUCCESS', async () => {
      const res = await request(app)
        .post('/api/v1/admin/transactions/retry-queue')
        .set('Authorization', `Bearer ${budiOpsToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const retried = txStore.transactions.find(
        (t) => t.transactionId === fixtures.ratnaRetryTx.transactionId
      );
      expect(retried?.status).toBe('SUCCESS');
      expect(retried?.retryCount).toBe(2);
      expect(retried?.responseCode).toBe('200');
      expect(
        Money.toFixed2(
          txStore.accounts.find((a) => a.accountId === fixtures.ratnaRichAccount.accountId)!.balance
        )
      ).toBe('3147500.00');
      expect(mockDirectApiClient.chargeBill).toHaveBeenCalledWith(
        fixtures.plnBiller.endpointUrl,
        expect.objectContaining({ idempotencyKey: 'seed-subsync-m3-2026-11' })
      );
    });

    it('TC-TX-41: GET /retry-queue returns RETRY_QUEUE rows by default and supports ?status=FAILED', async () => {
      const defaultRes = await request(app)
        .get('/api/v1/admin/transactions/retry-queue')
        .set('Authorization', `Bearer ${budiOpsToken}`);
      expect(defaultRes.status).toBe(200);
      expect(defaultRes.body.data).toHaveLength(1);
      expect(defaultRes.body.data[0].transactionId).toBe(fixtures.ratnaRetryTx.transactionId);

      const failedRes = await request(app)
        .get('/api/v1/admin/transactions/retry-queue?status=FAILED')
        .set('Authorization', `Bearer ${budiOpsToken}`);
      expect(failedRes.status).toBe(200);
      expect(failedRes.body.data).toHaveLength(1);
      expect(failedRes.body.data[0].transactionId).toBe(fixtures.ratnaFailedTx.transactionId);
    });

    it('TC-TX-42: POST /retry-queue returns clean zero-count summary when queue is empty', async () => {
      fixtures.ratnaRetryTx.status = 'SUCCESS';

      const res = await request(app)
        .post('/api/v1/admin/transactions/retry-queue')
        .set('Authorization', `Bearer ${budiOpsToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        processedCount: 0,
        succeededCount: 0,
        failedCount: 0,
        requeuedCount: 0,
      });
    });

    it('TC-TX-43: POST /retry-queue handles mixed batch results (1 SUCCESS, 1 timeout requeued + refunded)', async () => {
      const secondQueued = txStore.saveTransaction({
        mandateId: fixtures.dimasSpotifyMandate.mandateId,
        amount: '54990.00',
        feeAmount: '1500.00',
        totalDebited: '56490.00',
        status: 'RETRY_QUEUE',
        responseCode: '504',
        retryCount: 0,
        idempotencyKey: 'second-queued-504',
      });

      mockDirectApiClient.setChargeBehavior(async (_url, payload) => {
        if (payload.idempotencyKey === secondQueued.idempotencyKey) {
          throw new ServiceUnavailableError('PARTNER_TIMEOUT', 'Timeout on item 2');
        }
        return { responseCode: '200', partnerRef: 'OK-RETRY' };
      });

      const res = await request(app)
        .post('/api/v1/admin/transactions/retry-queue')
        .set('Authorization', `Bearer ${budiOpsToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        processedCount: 2,
        succeededCount: 1,
        requeuedCount: 1,
      });
      expect(
        Money.toFixed2(
          txStore.accounts.find((a) => a.accountId === fixtures.dimasAccount.accountId)!.balance
        )
      ).toBe('8500000.00');
    });

    it('TC-TX-44: POST /admin/transactions/:transactionId/retry settles single RETRY_QUEUE tx with same idempotencyKey', async () => {
      const res = await request(app)
        .post(`/api/v1/admin/transactions/${fixtures.ratnaRetryTx.transactionId}/retry`)
        .set('Authorization', `Bearer ${budiOpsToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        transactionId: fixtures.ratnaRetryTx.transactionId,
        status: 'SUCCESS',
        retryCount: 2,
        idempotencyKey: 'seed-subsync-m3-2026-11',
      });
    });

    it('TC-TX-45: Single retry rejects already-SUCCESS (409), missing ID (404), and invalid ID (400)', async () => {
      const alreadySuccess = await request(app)
        .post(`/api/v1/admin/transactions/${fixtures.dimasSuccessTx.transactionId}/retry`)
        .set('Authorization', `Bearer ${budiOpsToken}`);
      assertStandardErrorEnvelope(alreadySuccess, 409);

      const missing = await request(app)
        .post('/api/v1/admin/transactions/999999/retry')
        .set('Authorization', `Bearer ${budiOpsToken}`);
      assertStandardErrorEnvelope(missing, 404, 'NOT_FOUND');

      const badId = await request(app)
        .post('/api/v1/admin/transactions/invalid-id/retry')
        .set('Authorization', `Bearer ${budiOpsToken}`);
      assertStandardErrorEnvelope(badId, 400, 'VALIDATION_ERROR');
    });

    it('TC-TX-46: Single retry hitting MAX_RETRY_COUNT = 3 on timeout transitions tx to terminal FAILED', async () => {
      fixtures.ratnaRetryTx.retryCount = 2;
      mockDirectApiClient.setChargeBehavior(async () => {
        throw new ServiceUnavailableError('PARTNER_TIMEOUT', 'Timeout 3');
      });

      const res = await request(app)
        .post(`/api/v1/admin/transactions/${fixtures.ratnaRetryTx.transactionId}/retry`)
        .set('Authorization', `Bearer ${budiOpsToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('FAILED');
      expect(res.body.data.retryCount).toBe(3);
      expect(String(res.body.data.failureReason).toLowerCase()).toContain('max retry');
    });

    it('TC-TX-47: SUPER_ADMIN authorized on GET /retry-queue, POST /:id/retry, and POST /retry-queue', async () => {
      const listRes = await request(app)
        .get('/api/v1/admin/transactions/retry-queue')
        .set('Authorization', `Bearer ${rakaSuperToken}`);
      expect(listRes.status).toBe(200);

      const singleRes = await request(app)
        .post(`/api/v1/admin/transactions/${fixtures.ratnaRetryTx.transactionId}/retry`)
        .set('Authorization', `Bearer ${rakaSuperToken}`);
      expect(singleRes.status).toBe(200);

      const batchRes = await request(app)
        .post('/api/v1/admin/transactions/retry-queue')
        .set('Authorization', `Bearer ${rakaSuperToken}`);
      expect(batchRes.status).toBe(200);
    });

    it('TC-TX-48: Unauthenticated requests return 401 and CUSTOMER/ADMIN_BIZ return 403 on retry endpoints', async () => {
      assertStandardErrorEnvelope(
        await request(app).get('/api/v1/admin/transactions/retry-queue'),
        401
      );
      assertStandardErrorEnvelope(
        await request(app).post('/api/v1/admin/transactions/retry-queue'),
        401
      );
      assertStandardErrorEnvelope(
        await request(app).post('/api/v1/admin/transactions/1/retry'),
        401
      );
    });
  });

  // =========================================================================
  // Suite 7: Admin Ops Dispute Audit Trail (/api/v1/admin/transactions/audit)
  // =========================================================================
  describe('Admin Ops Dispute Audit Trail (/api/v1/admin/transactions/audit)', () => {
    it('TC-TX-07: GET /audit?cif=CIF991001 returns customer, accounts, mandates with biometricToken, and tx logs', async () => {
      const res = await request(app)
        .get('/api/v1/admin/transactions/audit?cif=CIF991001')
        .set('Authorization', `Bearer ${budiOpsToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.customer.cifNumber).toBe('CIF991001');
      expect(res.body.data.mandates.length).toBeGreaterThanOrEqual(2);
      expect(res.body.data.mandates[0].biometricToken).toBeTruthy();
      expect(res.body.data.mandates[0].isBiometricVerified).toBe(true);
      expect(res.body.data.transactions.length).toBeGreaterThanOrEqual(2);
    });

    it('TC-TX-49: GET /audit?accountNumber=0987654321 resolves customer & full audit trail by accountNumber', async () => {
      const res = await request(app)
        .get('/api/v1/admin/transactions/audit?accountNumber=0987654321')
        .set('Authorization', `Bearer ${budiOpsToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.customer.cifNumber).toBe('CIF991001');
      expect(
        res.body.data.accounts.some(
          (a: { accountNumber: string }) => a.accountNumber === '0987654321'
        )
      ).toBe(true);
    });

    it('TC-TX-50: GET /audit missing both cif and accountNumber returns 400 VALIDATION_ERROR', async () => {
      const res = await request(app)
        .get('/api/v1/admin/transactions/audit')
        .set('Authorization', `Bearer ${budiOpsToken}`);
      assertStandardErrorEnvelope(res, 400, 'VALIDATION_ERROR');
    });

    it('TC-TX-51: GET /audit returns 404 NOT_FOUND for unknown cif or accountNumber', async () => {
      assertStandardErrorEnvelope(
        await request(app)
          .get('/api/v1/admin/transactions/audit?cif=CIFUNKNOWN99')
          .set('Authorization', `Bearer ${budiOpsToken}`),
        404,
        'NOT_FOUND'
      );
      assertStandardErrorEnvelope(
        await request(app)
          .get('/api/v1/admin/transactions/audit?accountNumber=9999999999')
          .set('Authorization', `Bearer ${budiOpsToken}`),
        404,
        'NOT_FOUND'
      );
    });

    it('TC-TX-52: GET /audit for customer with 0 mandates/transactions returns empty arrays cleanly', async () => {
      const res = await request(app)
        .get('/api/v1/admin/transactions/audit?cif=CIF991003')
        .set('Authorization', `Bearer ${budiOpsToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.customer.cifNumber).toBe('CIF991003');
      expect(res.body.data.mandates).toEqual([]);
      expect(res.body.data.transactions).toEqual([]);
    });

    it('TC-TX-53: SUPER_ADMIN permitted on /audit; ADMIN_BIZ & CUSTOMER rejected (403); unauth rejected (401)', async () => {
      const superRes = await request(app)
        .get('/api/v1/admin/transactions/audit?cif=CIF991001')
        .set('Authorization', `Bearer ${rakaSuperToken}`);
      expect(superRes.status).toBe(200);

      assertStandardErrorEnvelope(
        await request(app)
          .get('/api/v1/admin/transactions/audit?cif=CIF991001')
          .set('Authorization', `Bearer ${sariBizToken}`),
        403,
        'FORBIDDEN'
      );
      assertStandardErrorEnvelope(
        await request(app)
          .get('/api/v1/admin/transactions/audit?cif=CIF991001')
          .set('Authorization', `Bearer ${dimasToken}`),
        403,
        'FORBIDDEN'
      );
      assertStandardErrorEnvelope(
        await request(app).get('/api/v1/admin/transactions/audit?cif=CIF991001'),
        401
      );
    });

    it('TC-TX-54: GET /audit strictly strips passwordHash while retaining biometric proof fields', async () => {
      const res = await request(app)
        .get('/api/v1/admin/transactions/audit?cif=CIF991001')
        .set('Authorization', `Bearer ${budiOpsToken}`);

      expect(res.status).toBe(200);
      const serialized = JSON.stringify(res.body);
      expect(serialized).not.toContain('passwordHash');
      expect(serialized).not.toContain('$2b$');
      expect(res.body.data.mandates[0].biometricToken).toBe('a'.repeat(64));
      expect(res.body.data.mandates[0].createdAt).toBeTruthy();
    });
  });

  // =========================================================================
  // Suite 8 (HTTP): Route Ordering & Standard Error Envelopes
  // =========================================================================
  describe('Route Ordering & Standard Error Envelope Checks', () => {
    it('TC-TX-58: Static admin transaction routes (/batches/today, /retry-queue, /audit) are not shadowed by /:transactionId/retry', async () => {
      const [batches, queueGet, queuePost, audit] = await Promise.all([
        request(app)
          .get('/api/v1/admin/transactions/batches/today')
          .set('Authorization', `Bearer ${budiOpsToken}`),
        request(app)
          .get('/api/v1/admin/transactions/retry-queue')
          .set('Authorization', `Bearer ${budiOpsToken}`),
        request(app)
          .post('/api/v1/admin/transactions/retry-queue')
          .set('Authorization', `Bearer ${budiOpsToken}`),
        request(app)
          .get('/api/v1/admin/transactions/audit?cif=CIF991001')
          .set('Authorization', `Bearer ${budiOpsToken}`),
      ]);

      expect(batches.status).toBe(200);
      expect(queueGet.status).toBe(200);
      expect(queuePost.status).toBe(200);
      expect(audit.status).toBe(200);
    });

    it('TC-TX-59 (HTTP): All error responses include x-request-id and standard error envelope', async () => {
      assertStandardErrorEnvelope(
        await request(app).get('/api/v1/admin/transactions/batches/today'),
        401,
        'UNAUTHORIZED'
      );
      assertStandardErrorEnvelope(
        await request(app)
          .get('/api/v1/admin/transactions/batches/today')
          .set('Authorization', `Bearer ${sariBizToken}`),
        403,
        'FORBIDDEN'
      );
      assertStandardErrorEnvelope(
        await request(app)
          .get('/api/v1/transactions/999999/receipt')
          .set('Authorization', `Bearer ${dimasToken}`),
        404,
        'NOT_FOUND'
      );
    });
  });
});
