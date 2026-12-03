import request from 'supertest';
import { Money } from '../../lib/money';
import { buildAccessJwt, TEST_JWT_ACCESS_SECRET } from '../helpers/auth-test-helpers';
import {
  createMockDirectApiClient,
  createMockTransactionsDataSource,
  ensureTestTransactionsEnv,
  InMemoryTransactionsStore,
  seedSchedulerDefaults,
} from '../helpers/scheduler-test-helpers';

ensureTestTransactionsEnv();

const schStore = new InMemoryTransactionsStore();
const mockSchDataSource = createMockTransactionsDataSource(schStore);
const mockDirectApiClient = createMockDirectApiClient(schStore);

jest.mock('../../db/data-source', () => ({
  AppDataSource: mockSchDataSource,
  initializeDatabase: jest.fn(async () => mockSchDataSource),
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

describe('MOD-06 Batch Scheduler & Auto-Debit Runner — HTTP Integration Tests (Supertest)', () => {
  let fixtures: ReturnType<typeof seedSchedulerDefaults>;
  let dimasToken: string;
  let budiOpsToken: string;
  let sariBizToken: string;
  let rakaSuperToken: string;

  beforeEach(() => {
    ensureTestTransactionsEnv();
    mockDirectApiClient.reset();
    fixtures = seedSchedulerDefaults(schStore);

    dimasToken = buildAccessJwt({
      sub: fixtures.dimas.userId,
      actorType: 'CUSTOMER',
      cif: fixtures.dimas.cifNumber,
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
  // Suite 1 & 5: Scheduler Endpoints, Date Clamping & RBAC
  // =========================================================================
  describe('POST /api/v1/admin/scheduler/run-reminders & /run-debits & GET /status', () => {
    it('TC-SCH-01 (HTTP): POST /run-reminders dispatches H-3 reminder and skips Silent Mode user', async () => {
      schStore.mandates = schStore.mandates.filter(
        (m) =>
          m.mandateId === fixtures.dimasSpotifyMandate.mandateId ||
          m.mandateId === fixtures.silentMandate.mandateId
      );

      const res = await request(app)
        .post('/api/v1/admin/scheduler/run-reminders')
        .set('Authorization', `Bearer ${budiOpsToken}`)
        .send({ targetDate: '2026-12-22' });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toMatchObject({
        jobName: 'DAILY_REMINDERS',
        businessDateWib: '2026-12-22',
        matchedMandates: 2,
        notificationsSent: 1,
        skippedSilentMode: 1,
      });
    });

    it('TC-SCH-02 (HTTP): POST /run-reminders detects +30% DYNAMIC bill hike', async () => {
      schStore.mandates = [fixtures.ratnaDynMandate];
      mockDirectApiClient.setInquiryBehavior(async () => ({
        amount: '1300000.00',
        customerName: 'RATNA SARI',
        responseCode: '200',
      }));

      const res = await request(app)
        .post('/api/v1/admin/scheduler/run-reminders')
        .set('Authorization', `Bearer ${budiOpsToken}`)
        .send({ targetDate: '2026-12-22' });

      expect(res.status).toBe(200);
      expect(res.body.data.priceHikeWarnings).toBe(1);
    });

    it('TC-SCH-03 (HTTP): POST /run-debits executes Day-H debit cleanly (54990.00 volume, 1500.00 fee)', async () => {
      schStore.mandates = [fixtures.dimasSpotifyMandate];

      const res = await request(app)
        .post('/api/v1/admin/scheduler/run-debits')
        .set('Authorization', `Bearer ${budiOpsToken}`)
        .send({ targetDate: '2026-12-25' });

      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        jobName: 'DAILY_AUTO_DEBIT',
        businessDateWib: '2026-12-25',
        eligibleMandates: 1,
        succeeded: 1,
        failed: 0,
        queuedForRetry: 0,
        skippedAlreadySettled: 0,
        totalVolumeSettled: '54990.00',
        totalBniFeeCollected: '1500.00',
      });
      expect(
        Money.toFixed2(
          schStore.accounts.find((a) => a.accountId === fixtures.dimasAccount.accountId)!.balance
        )
      ).toBe('8443510.00');
    });

    it('TC-SCH-04 (HTTP): repeating POST /run-debits increments skippedAlreadySettled without double-debit', async () => {
      schStore.mandates = [fixtures.dimasSpotifyMandate];

      await request(app)
        .post('/api/v1/admin/scheduler/run-debits')
        .set('Authorization', `Bearer ${budiOpsToken}`)
        .send({ targetDate: '2026-12-25' });

      const second = await request(app)
        .post('/api/v1/admin/scheduler/run-debits')
        .set('Authorization', `Bearer ${budiOpsToken}`)
        .send({ targetDate: '2026-12-25' });

      expect(second.status).toBe(200);
      expect(second.body.data.skippedAlreadySettled).toBe(1);
      expect(second.body.data.succeeded).toBe(0);
    });

    it('TC-SCH-06 (HTTP): POST /run-debits for 2026-02-28 clamps billingCycleDay=31', async () => {
      schStore.mandates = [fixtures.dimasNetflix31Mandate];

      const res = await request(app)
        .post('/api/v1/admin/scheduler/run-debits')
        .set('Authorization', `Bearer ${budiOpsToken}`)
        .send({ targetDate: '2026-02-28' });

      expect(res.status).toBe(200);
      expect(res.body.data.eligibleMandates).toBe(1);
      expect(res.body.data.succeeded).toBe(1);
      expect(res.body.data.totalVolumeSettled).toBe('186000.00');
    });

    it('TC-SCH-07: GET /api/v1/admin/scheduler/status returns TZ Asia/Jakarta, cronEnabled=false & activeLocks', async () => {
      const opsRes = await request(app)
        .get('/api/v1/admin/scheduler/status')
        .set('Authorization', `Bearer ${budiOpsToken}`);
      expect(opsRes.status).toBe(200);
      expect(opsRes.body.data).toMatchObject({
        cronEnabled: false,
        timezone: 'Asia/Jakarta',
        activeLocks: [],
      });

      const bizRes = await request(app)
        .get('/api/v1/admin/scheduler/status')
        .set('Authorization', `Bearer ${sariBizToken}`);
      expect(bizRes.status).toBe(200);
    });

    it('TC-SCH-08: CUSTOMER and ADMIN_BIZ blocked (403 FORBIDDEN) on POST /run-debits', async () => {
      assertStandardErrorEnvelope(
        await request(app)
          .post('/api/v1/admin/scheduler/run-debits')
          .set('Authorization', `Bearer ${dimasToken}`)
          .send({ targetDate: '2026-12-25' }),
        403,
        'FORBIDDEN'
      );

      assertStandardErrorEnvelope(
        await request(app)
          .post('/api/v1/admin/scheduler/run-debits')
          .set('Authorization', `Bearer ${sariBizToken}`)
          .send({ targetDate: '2026-12-25' }),
        403,
        'FORBIDDEN'
      );
    });

    it('TC-SCH-32: POST /run-reminders & POST /run-debits work with empty body defaulting to today WIB', async () => {
      const remRes = await request(app)
        .post('/api/v1/admin/scheduler/run-reminders')
        .set('Authorization', `Bearer ${budiOpsToken}`)
        .send();
      expect(remRes.status).toBe(200);
      expect(remRes.body.data.businessDateWib).toMatch(/^\d{4}-\d{2}-\d{2}$/);

      const debRes = await request(app)
        .post('/api/v1/admin/scheduler/run-debits')
        .set('Authorization', `Bearer ${budiOpsToken}`)
        .send({});
      expect(debRes.status).toBe(200);
      expect(debRes.body.data.businessDateWib).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('TC-SCH-33: rejects malformed or impossible calendar targetDate (2026-02-30) with 400 VALIDATION_ERROR', async () => {
      for (const badDate of ['25-12-2026', '2026-02-30', '2026-13-01']) {
        assertStandardErrorEnvelope(
          await request(app)
            .post('/api/v1/admin/scheduler/run-reminders')
            .set('Authorization', `Bearer ${budiOpsToken}`)
            .send({ targetDate: badDate }),
          400,
          'VALIDATION_ERROR'
        );

        assertStandardErrorEnvelope(
          await request(app)
            .post('/api/v1/admin/scheduler/run-debits')
            .set('Authorization', `Bearer ${budiOpsToken}`)
            .send({ targetDate: badDate }),
          400,
          'VALIDATION_ERROR'
        );
      }
    });

    it('TC-SCH-34: SUPER_ADMIN authorized on /status, /run-reminders, and /run-debits (200 OK)', async () => {
      expect(
        (
          await request(app)
            .get('/api/v1/admin/scheduler/status')
            .set('Authorization', `Bearer ${rakaSuperToken}`)
        ).status
      ).toBe(200);

      expect(
        (
          await request(app)
            .post('/api/v1/admin/scheduler/run-reminders')
            .set('Authorization', `Bearer ${rakaSuperToken}`)
            .send({ targetDate: '2026-12-22' })
        ).status
      ).toBe(200);

      expect(
        (
          await request(app)
            .post('/api/v1/admin/scheduler/run-debits')
            .set('Authorization', `Bearer ${rakaSuperToken}`)
            .send({ targetDate: '2026-12-25' })
        ).status
      ).toBe(200);
    });

    it('TC-SCH-35: CUSTOMER blocked (403) on /status & /run-reminders; ADMIN_BIZ blocked (403) on /run-reminders', async () => {
      assertStandardErrorEnvelope(
        await request(app)
          .get('/api/v1/admin/scheduler/status')
          .set('Authorization', `Bearer ${dimasToken}`),
        403,
        'FORBIDDEN'
      );
      assertStandardErrorEnvelope(
        await request(app)
          .post('/api/v1/admin/scheduler/run-reminders')
          .set('Authorization', `Bearer ${dimasToken}`)
          .send({ targetDate: '2026-12-22' }),
        403,
        'FORBIDDEN'
      );
      assertStandardErrorEnvelope(
        await request(app)
          .post('/api/v1/admin/scheduler/run-reminders')
          .set('Authorization', `Bearer ${sariBizToken}`)
          .send({ targetDate: '2026-12-22' }),
        403,
        'FORBIDDEN'
      );
    });

    it('TC-SCH-36: GET /status reflects updated lastRuns summaries after triggers', async () => {
      schStore.mandates = [fixtures.dimasSpotifyMandate];

      await request(app)
        .post('/api/v1/admin/scheduler/run-reminders')
        .set('Authorization', `Bearer ${budiOpsToken}`)
        .send({ targetDate: '2026-12-22' });

      await request(app)
        .post('/api/v1/admin/scheduler/run-debits')
        .set('Authorization', `Bearer ${budiOpsToken}`)
        .send({ targetDate: '2026-12-25' });

      const statusRes = await request(app)
        .get('/api/v1/admin/scheduler/status')
        .set('Authorization', `Bearer ${budiOpsToken}`);
      expect(statusRes.status).toBe(200);
      expect(statusRes.body.data.lastRuns).toBeDefined();
      expect(JSON.stringify(statusRes.body.data.lastRuns)).toContain('2026-12-22');
      expect(JSON.stringify(statusRes.body.data.lastRuns)).toContain('2026-12-25');
    });

    it('TC-SCH-37: Unauthenticated calls return 401 UNAUTHORIZED across all 3 scheduler routes', async () => {
      assertStandardErrorEnvelope(
        await request(app).get('/api/v1/admin/scheduler/status'),
        401,
        'UNAUTHORIZED'
      );
      assertStandardErrorEnvelope(
        await request(app).post('/api/v1/admin/scheduler/run-reminders').send({}),
        401,
        'UNAUTHORIZED'
      );
      assertStandardErrorEnvelope(
        await request(app).post('/api/v1/admin/scheduler/run-debits').send({}),
        401,
        'UNAUTHORIZED'
      );
    });

    it('TC-SCH-39 (HTTP): Error responses include x-request-id and standard error envelope without leaks', async () => {
      const errRes = await request(app)
        .post('/api/v1/admin/scheduler/run-debits')
        .set('Authorization', `Bearer ${sariBizToken}`)
        .send({});
      assertStandardErrorEnvelope(errRes, 403, 'FORBIDDEN');
    });
  });
});
