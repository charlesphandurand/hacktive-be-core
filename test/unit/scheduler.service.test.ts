import fs from 'fs';
import path from 'path';
import { Request, Response } from 'express';
import { errorHandler } from '../../lib/middleware/error-handler';
import { Money } from '../../lib/money';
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

interface ReminderSummaryContract {
  jobName: string;
  businessDateWib: string;
  matchedMandates: number;
  notificationsSent: number;
  skippedSilentMode: number;
  priceHikeWarnings: number;
  failures: number;
}

interface DebitSummaryContract {
  jobName: string;
  businessDateWib: string;
  eligibleMandates: number;
  succeeded: number;
  failed: number;
  queuedForRetry: number;
  skippedAlreadySettled: number;
  totalVolumeSettled: string;
  totalBniFeeCollected: string;
}

interface RetryBatchSummaryContract {
  jobName: string;
  processedCount: number;
  succeededCount: number;
  requeuedCount: number;
  failedCount: number;
  executedAt: string;
}

interface SchedulerServiceContract {
  runReminderBatch(targetDate?: string): Promise<ReminderSummaryContract>;
  runDailyDebitBatch(targetDate?: string): Promise<DebitSummaryContract>;
  runRetryQueueBatch(): Promise<RetryBatchSummaryContract>;
  getStatus(): {
    cronEnabled: boolean;
    timezone: string;
    activeLocks: string[];
    lastRuns: Record<string, unknown>;
  };
}

interface SchedulerModuleContract {
  SchedulerService: new () => SchedulerServiceContract;
  isBillingDayMatch?: (billingCycleDay: number, targetDate: Date) => boolean;
  buildMonthlyIdempotencyKey?: (mandateId: number, targetDate: Date | string) => string;
}

function loadSchedulerModule(): SchedulerModuleContract {
  const resolved = path.resolve(__dirname, '../../src/scheduler/scheduler.service');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require(resolved) as SchedulerModuleContract;
}

function isolateSingleMandate(mandateId: number): void {
  schStore.mandates = schStore.mandates.filter((m) => m.mandateId === mandateId);
}

describe('MOD-06 Batch Scheduler & Auto-Debit Runner — Unit Tests (Jest)', () => {
  let fixtures: ReturnType<typeof seedSchedulerDefaults>;

  beforeEach(() => {
    ensureTestTransactionsEnv();
    mockDirectApiClient.reset();
    fixtures = seedSchedulerDefaults(schStore);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // =========================================================================
  // Suite 2: Month-End Clamping & Deterministic Idempotency Keys
  // =========================================================================
  describe('Month-End Clamping & Monthly Idempotency Keys', () => {
    it('TC-SCH-09: isBillingDayMatch clamps 29, 30, 31 on non-leap Feb 28 (2026-02-28)', () => {
      const mod = loadSchedulerModule();
      const matcher = mod.isBillingDayMatch!;
      expect(typeof matcher).toBe('function');

      const feb28 = new Date('2026-02-28T05:00:00+07:00');
      expect(matcher(28, feb28)).toBe(true);
      expect(matcher(29, feb28)).toBe(true);
      expect(matcher(30, feb28)).toBe(true);
      expect(matcher(31, feb28)).toBe(true);
      expect(matcher(27, feb28)).toBe(false);
    });

    it('TC-SCH-10: isBillingDayMatch handles leap year Feb (2028-02-28 does NOT clamp 29..31; 2028-02-29 DOES)', () => {
      const mod = loadSchedulerModule();
      const matcher = mod.isBillingDayMatch!;

      const leapFeb28 = new Date('2028-02-28T05:00:00+07:00');
      const leapFeb29 = new Date('2028-02-29T05:00:00+07:00');

      expect(matcher(28, leapFeb28)).toBe(true);
      expect(matcher(29, leapFeb28)).toBe(false);
      expect(matcher(30, leapFeb28)).toBe(false);
      expect(matcher(31, leapFeb28)).toBe(false);

      expect(matcher(29, leapFeb29)).toBe(true);
      expect(matcher(30, leapFeb29)).toBe(true);
      expect(matcher(31, leapFeb29)).toBe(true);
    });

    it('TC-SCH-11: isBillingDayMatch clamps day 31 on 30-day April 30 (not April 29)', () => {
      const mod = loadSchedulerModule();
      const matcher = mod.isBillingDayMatch!;

      const apr29 = new Date('2026-04-29T05:00:00+07:00');
      const apr30 = new Date('2026-04-30T05:00:00+07:00');

      expect(matcher(31, apr29)).toBe(false);
      expect(matcher(30, apr30)).toBe(true);
      expect(matcher(31, apr30)).toBe(true);
    });

    it('TC-SCH-12: isBillingDayMatch does not clamp day 31 on non-last day of 31-day month', () => {
      const mod = loadSchedulerModule();
      expect(mod.isBillingDayMatch!(31, new Date('2026-12-25T05:00:00+07:00'))).toBe(false);
    });

    it('TC-SCH-16: buildMonthlyIdempotencyKey produces subsync-m{id}-{YYYY-MM} <= 64 chars', () => {
      const mod = loadSchedulerModule();
      const builder = mod.buildMonthlyIdempotencyKey!;
      expect(typeof builder).toBe('function');

      const febKey = builder(7, '2026-02-28');
      const decKey = builder(7, '2026-12-25');
      expect(febKey).toBe('subsync-m7-2026-02');
      expect(decKey).toBe('subsync-m7-2026-12');
      expect(decKey.length).toBeLessThanOrEqual(64);
    });
  });

  // =========================================================================
  // Suite 1 & 3: 05:00 WIB Reminder Dispatcher (runReminderBatch)
  // =========================================================================
  describe('05:00 WIB Flexible Early-Warning Reminder Dispatcher (runReminderBatch)', () => {
    it('TC-SCH-01: dispatches H-3 reminder for Dimas and skips SilentUser (isEnabled=false)', async () => {
      const mod = loadSchedulerModule();
      const service = new mod.SchedulerService();
      schStore.mandates = schStore.mandates.filter(
        (m) =>
          m.mandateId === fixtures.dimasSpotifyMandate.mandateId ||
          m.mandateId === fixtures.silentMandate.mandateId
      );

      const summary = await service.runReminderBatch('2026-12-22');

      expect(summary.businessDateWib).toBe('2026-12-22');
      expect(summary.matchedMandates).toBe(2);
      expect(summary.notificationsSent).toBe(1);
      expect(summary.skippedSilentMode).toBe(1);

      expect(
        schStore.notifications.some(
          (n) =>
            n.userId === fixtures.dimas.userId &&
            n.dedupKey === `reminder:m${fixtures.dimasSpotifyMandate.mandateId}:2026-12-22`
        )
      ).toBe(true);
      expect(
        schStore.notifications.some((n) => n.userId === fixtures.silentUser.userId)
      ).toBe(false);
    });

    it('TC-SCH-02: DYNAMIC biller inquiry +30% above lastDetectedAmount triggers priceHikeDetected=true', async () => {
      const mod = loadSchedulerModule();
      const service = new mod.SchedulerService();
      isolateSingleMandate(fixtures.ratnaDynMandate.mandateId);

      mockDirectApiClient.setInquiryBehavior(async () => ({
        amount: '1300000.00',
        customerName: 'RATNA SARI',
        responseCode: '200',
      }));

      const summary = await service.runReminderBatch('2026-12-22');

      expect(summary.priceHikeWarnings).toBe(1);
      const alert = schStore.notifications.find((n) => n.userId === fixtures.ratna.userId);
      expect(alert).toBeDefined();
      expect(alert!.eventType).toBe('PRICE_HIKE_ALERT');
      const meta = JSON.parse(alert!.metadataJson || '{}') as {
        flags?: { priceHikeDetected?: boolean };
      };
      expect(meta.flags?.priceHikeDetected).toBe(true);
    });

    it('TC-SCH-13: Reminder H-3 crosses month end (2026-02-25 + 3d = 2026-02-28) and clamps billingCycleDay=31', async () => {
      const mod = loadSchedulerModule();
      const service = new mod.SchedulerService();
      isolateSingleMandate(fixtures.dimasNetflix31Mandate.mandateId);

      const summary = await service.runReminderBatch('2026-02-25');

      expect(summary.matchedMandates).toBe(1);
      expect(summary.notificationsSent).toBe(1);
    });

    it('TC-SCH-14: Reminder H-3 rolls over year boundary (2026-12-29 + 3d = 2027-01-01)', async () => {
      const mod = loadSchedulerModule();
      const service = new mod.SchedulerService();
      const jan1Mandate = schStore.saveMandate({
        userId: fixtures.dimas.userId,
        accountId: fixtures.dimasAccount.accountId,
        billerId: fixtures.spotifyBiller.billerId,
        customerRefNumber: 'jan1@gmail.com',
        billingCycleDay: 1,
        status: 'ACTIVE',
      });
      isolateSingleMandate(jan1Mandate.mandateId);

      const summary = await service.runReminderBatch('2026-12-29');

      expect(summary.matchedMandates).toBe(1);
      expect(summary.notificationsSent).toBe(1);
      expect(
        schStore.notifications.some(
          (n) => n.dedupKey === `reminder:m${jan1Mandate.mandateId}:2026-12-29`
        )
      ).toBe(true);
    });

    it('TC-SCH-15: daysBefore = 0 dispatches reminder on exact Day-H due date', async () => {
      const mod = loadSchedulerModule();
      const service = new mod.SchedulerService();
      isolateSingleMandate(fixtures.dimasSpotifyMandate.mandateId);
      const dimasPref = schStore.preferences.find((p) => p.userId === fixtures.dimas.userId)!;
      dimasPref.daysBefore = 0;

      const summary = await service.runReminderBatch('2026-12-25');

      expect(summary.matchedMandates).toBe(1);
      expect(summary.notificationsSent).toBe(1);
    });

    it('TC-SCH-17: customer without NOTIFICATION_PREFERENCES row defaults to H-3 safely', async () => {
      const mod = loadSchedulerModule();
      const service = new mod.SchedulerService();
      isolateSingleMandate(fixtures.noPrefMandate.mandateId);
      expect(
        schStore.preferences.some((p) => p.userId === fixtures.noPrefUser.userId)
      ).toBe(false);

      const summary = await service.runReminderBatch('2026-12-22');

      expect(summary.matchedMandates).toBe(1);
      expect(summary.notificationsSent).toBe(1);
    });

    it('TC-SCH-18: alertOnPriceHike=false suppresses priceHikeWarnings despite +30% bill jump', async () => {
      const mod = loadSchedulerModule();
      const service = new mod.SchedulerService();
      isolateSingleMandate(fixtures.ratnaDynMandate.mandateId);
      const ratnaPref = schStore.preferences.find((p) => p.userId === fixtures.ratna.userId)!;
      ratnaPref.alertOnPriceHike = false;

      mockDirectApiClient.setInquiryBehavior(async () => ({
        amount: '1300000.00',
        customerName: 'RATNA SARI',
        responseCode: '200',
      }));

      const summary = await service.runReminderBatch('2026-12-22');

      expect(summary.priceHikeWarnings).toBe(0);
      expect(summary.notificationsSent).toBe(1);
    });

    it('TC-SCH-19: flags balanceSufficient=false when customer balance is below estimated total', async () => {
      const mod = loadSchedulerModule();
      const service = new mod.SchedulerService();
      isolateSingleMandate(fixtures.lowBalMandate.mandateId);

      const summary = await service.runReminderBatch('2026-12-22');

      expect(summary.notificationsSent).toBe(1);
      const ntf = schStore.notifications.find((n) => n.userId === fixtures.lowBalUser.userId)!;
      const meta = JSON.parse(ntf.metadataJson || '{}') as {
        flags?: { balanceSufficient?: boolean };
      };
      expect(meta.flags?.balanceSufficient).toBe(false);
    });

    it('TC-SCH-20: re-running runReminderBatch on same date deduplicates without duplicate rows or failures', async () => {
      const mod = loadSchedulerModule();
      const service = new mod.SchedulerService();
      isolateSingleMandate(fixtures.dimasSpotifyMandate.mandateId);

      await service.runReminderBatch('2026-12-22');
      const countAfterFirst = schStore.notifications.length;

      const second = await service.runReminderBatch('2026-12-22');
      expect(schStore.notifications).toHaveLength(countAfterFirst);
      expect(second.failures).toBe(0);
    });

    it('TC-SCH-21: reminder batch skips PAUSED mandates and MAINTENANCE billers', async () => {
      const mod = loadSchedulerModule();
      const service = new mod.SchedulerService();
      schStore.mandates = schStore.mandates.filter(
        (m) =>
          m.mandateId === fixtures.pausedMandate.mandateId ||
          m.mandateId === fixtures.maintMandate.mandateId
      );

      const summary = await service.runReminderBatch('2026-12-22');

      expect(summary.notificationsSent).toBe(0);
      expect(schStore.notifications).toHaveLength(0);
    });

    it('TC-SCH-22: DYNAMIC inquiry timeout on one mandate increments failures without aborting remaining mandates', async () => {
      const mod = loadSchedulerModule();
      const service = new mod.SchedulerService();
      schStore.mandates = schStore.mandates.filter(
        (m) =>
          m.mandateId === fixtures.ratnaDynMandate.mandateId ||
          m.mandateId === fixtures.dimasSpotifyMandate.mandateId
      );

      mockDirectApiClient.setInquiryBehavior(async () => {
        throw new Error('Inquiry 504 timeout');
      });

      const summary = await service.runReminderBatch('2026-12-22');

      expect(summary.failures).toBe(1);
      expect(summary.notificationsSent).toBe(1);
    });

    it('TC-SCH-23: reminder batch on non-matching date returns zeroed counts cleanly', async () => {
      const mod = loadSchedulerModule();
      const service = new mod.SchedulerService();

      const summary = await service.runReminderBatch('2026-12-03');

      expect(summary).toMatchObject({
        businessDateWib: '2026-12-03',
        matchedMandates: 0,
        notificationsSent: 0,
        skippedSilentMode: 0,
        priceHikeWarnings: 0,
        failures: 0,
      });
    });
  });

  // =========================================================================
  // Suite 1 & 4: 05:15 WIB Day-H Auto-Debit Runner (runDailyDebitBatch)
  // =========================================================================
  describe('05:15 WIB Day-H Automated Direct Debit Runner (runDailyDebitBatch)', () => {
    it('TC-SCH-03: debits active Spotify mandate on 2026-12-25 -> 54990.00 volume, 1500.00 fee, 8443510.00 balance', async () => {
      const mod = loadSchedulerModule();
      const service = new mod.SchedulerService();
      isolateSingleMandate(fixtures.dimasSpotifyMandate.mandateId);

      const summary = await service.runDailyDebitBatch('2026-12-25');

      expect(summary).toMatchObject({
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

    it('TC-SCH-04: re-running Day-H debit batch for same targetDate skips settled row without double-debit', async () => {
      const mod = loadSchedulerModule();
      const service = new mod.SchedulerService();
      isolateSingleMandate(fixtures.dimasSpotifyMandate.mandateId);

      await service.runDailyDebitBatch('2026-12-25');
      const chargeCountBefore = mockDirectApiClient.chargeBill.mock.calls.length;

      const second = await service.runDailyDebitBatch('2026-12-25');
      expect(second.skippedAlreadySettled).toBe(1);
      expect(second.succeeded).toBe(0);
      expect(mockDirectApiClient.chargeBill.mock.calls.length).toBe(chargeCountBefore);
      expect(
        Money.toFixed2(
          schStore.accounts.find((a) => a.accountId === fixtures.dimasAccount.accountId)!.balance
        )
      ).toBe('8443510.00');
    });

    it('TC-SCH-05: circuit breaker skips MAINTENANCE biller without creating TRANSACTION_LOGS', async () => {
      const mod = loadSchedulerModule();
      const service = new mod.SchedulerService();
      isolateSingleMandate(fixtures.maintMandate.mandateId);

      const summary = await service.runDailyDebitBatch('2026-12-25');

      expect(summary.eligibleMandates).toBe(0);
      expect(schStore.transactions).toHaveLength(0);
      expect(mockDirectApiClient.chargeBill).not.toHaveBeenCalled();
    });

    it('TC-SCH-06: month-end clamping executes billingCycleDay=31 mandate on 2026-02-28', async () => {
      const mod = loadSchedulerModule();
      const service = new mod.SchedulerService();
      isolateSingleMandate(fixtures.dimasNetflix31Mandate.mandateId);

      const summary = await service.runDailyDebitBatch('2026-02-28');

      expect(summary.eligibleMandates).toBe(1);
      expect(summary.succeeded).toBe(1);
      expect(summary.totalVolumeSettled).toBe('186000.00');
      expect(summary.totalBniFeeCollected).toBe('2000.00');
      expect(
        schStore.transactions[0].idempotencyKey
      ).toBe(`subsync-m${fixtures.dimasNetflix31Mandate.mandateId}-2026-02`);
    });

    it('TC-SCH-24: skips INACTIVE biller cleanly', async () => {
      const mod = loadSchedulerModule();
      const service = new mod.SchedulerService();
      isolateSingleMandate(fixtures.inactiveMandate.mandateId);

      const summary = await service.runDailyDebitBatch('2026-12-25');
      expect(summary.eligibleMandates).toBe(0);
      expect(schStore.transactions).toHaveLength(0);
    });

    it('TC-SCH-25: filters out PAUSED and unverified biometric mandates', async () => {
      const mod = loadSchedulerModule();
      const service = new mod.SchedulerService();
      schStore.mandates = schStore.mandates.filter(
        (m) =>
          m.mandateId === fixtures.pausedMandate.mandateId ||
          m.mandateId === fixtures.unverifiedMandate.mandateId
      );

      const summary = await service.runDailyDebitBatch('2026-12-25');
      expect(summary.eligibleMandates).toBe(0);
      expect(schStore.transactions).toHaveLength(0);
    });

    it('TC-SCH-26: skips DORMANT customer accounts safely', async () => {
      const mod = loadSchedulerModule();
      const service = new mod.SchedulerService();
      isolateSingleMandate(fixtures.dormantMandate.mandateId);

      const summary = await service.runDailyDebitBatch('2026-12-25');
      expect(summary.eligibleMandates).toBe(0);
      expect(
        Money.toFixed2(
          schStore.accounts.find((a) => a.accountId === fixtures.dimasDormantAccount.accountId)!
            .balance
        )
      ).toBe('1000000.00');
    });

    it('TC-SCH-27: mixed batch tallies succeeded=1, failed=1, queuedForRetry=1 and sums SUCCESS volume/fees only', async () => {
      const mod = loadSchedulerModule();
      const service = new mod.SchedulerService();
      schStore.mandates = schStore.mandates.filter(
        (m) =>
          m.mandateId === fixtures.dimasSpotifyMandate.mandateId ||
          m.mandateId === fixtures.lowBalMandate.mandateId ||
          m.mandateId === fixtures.ratnaDynMandate.mandateId
      );

      mockDirectApiClient.setChargeBehavior(async (_url, payload) => {
        if (payload.customerRefNumber === '512345678901') {
          const err = new Error('Gateway Timeout') as Error & { statusCode: number; code: string };
          err.statusCode = 503;
          err.code = 'PARTNER_TIMEOUT';
          throw err;
        }
        return { responseCode: '200', partnerRef: 'OK' };
      });

      const summary = await service.runDailyDebitBatch('2026-12-25');

      expect(summary.eligibleMandates).toBe(3);
      expect(summary.succeeded).toBe(1);
      expect(summary.failed).toBe(1);
      expect(summary.queuedForRetry).toBe(1);
      expect(summary.totalVolumeSettled).toBe('54990.00');
      expect(summary.totalBniFeeCollected).toBe('1500.00');
    });

    it('TC-SCH-28: Day-H debit executes DYNAMIC biller via inquiryBill & updates lastDetectedAmount', async () => {
      const mod = loadSchedulerModule();
      const service = new mod.SchedulerService();
      isolateSingleMandate(fixtures.ratnaDynMandate.mandateId);
      mockDirectApiClient.setInquiryBehavior(async () => ({
        amount: '1850000.00',
        customerName: 'RATNA SARI',
        responseCode: '200',
      }));

      const summary = await service.runDailyDebitBatch('2026-12-25');

      expect(summary.succeeded).toBe(1);
      expect(summary.totalVolumeSettled).toBe('1850000.00');
      expect(summary.totalBniFeeCollected).toBe('2500.00');
      expect(
        Money.toFixed2(
          schStore.accounts.find((a) => a.accountId === fixtures.ratnaAccount.accountId)!.balance
        )
      ).toBe('3147500.00');
    });

    it('TC-SCH-29: Day-H batch with zero eligible mandates returns 0.00 totals', async () => {
      const mod = loadSchedulerModule();
      const service = new mod.SchedulerService();

      const summary = await service.runDailyDebitBatch('2026-12-03');
      expect(summary).toMatchObject({
        eligibleMandates: 0,
        succeeded: 0,
        failed: 0,
        queuedForRetry: 0,
        skippedAlreadySettled: 0,
        totalVolumeSettled: '0.00',
        totalBniFeeCollected: '0.00',
      });
    });

    it('TC-SCH-30: batch alerts active ADMIN_OPS (and excludes SUSPENDED admin) when retry/failure occurs', async () => {
      const mod = loadSchedulerModule();
      const service = new mod.SchedulerService();
      isolateSingleMandate(fixtures.lowBalMandate.mandateId);

      await service.runDailyDebitBatch('2026-12-25');

      expect(
        schStore.notifications.some(
          (n) => n.adminId === fixtures.budiOps.adminId && n.category === 'OPERATIONS'
        )
      ).toBe(true);
      expect(
        schStore.notifications.some((n) => n.adminId === fixtures.suspendedOps.adminId)
      ).toBe(false);
    });

    it('TC-SCH-31: in-process lock blocks overlapping same job (409 JOB_ALREADY_RUNNING), isolates other job, and unlocks in finally', async () => {
      const mod = loadSchedulerModule();
      const service = new mod.SchedulerService();
      schStore.mandates = schStore.mandates.filter(
        (m) =>
          m.mandateId === fixtures.dimasSpotifyMandate.mandateId ||
          m.mandateId === fixtures.ratnaDynMandate.mandateId
      );

      let releaseCharge!: () => void;
      const slowChargeGate = new Promise<void>((resolve) => {
        releaseCharge = resolve;
      });
      mockDirectApiClient.setChargeBehavior(async () => {
        await slowChargeGate;
        return { responseCode: '200', partnerRef: 'OK' };
      });

      const firstRun = service.runDailyDebitBatch('2026-12-25');
      // Wait microtask tick so lock is acquired
      await new Promise((r) => setTimeout(r, 20));

      await expect(service.runDailyDebitBatch('2026-12-25')).rejects.toMatchObject({
        statusCode: 409,
        code: 'JOB_ALREADY_RUNNING',
      });

      // Independent job DAILY_REMINDERS still runs while DAILY_AUTO_DEBIT is locked
      const remRes = await service.runReminderBatch('2026-12-22');
      expect(remRes.jobName).toBe('DAILY_REMINDERS');

      releaseCharge();
      await firstRun;

      // Subsequent run works after lock release
      expect(service.getStatus().activeLocks).toEqual([]);
      const rerun = await service.runDailyDebitBatch('2026-12-25');
      expect(rerun.jobName).toBe('DAILY_AUTO_DEBIT');
    });
  });

  // =========================================================================
  // Suite 6: Cron Guard, Error Envelope Security & Postman Parity
  // =========================================================================
  describe('Cron Environment Safety, Error Envelope & Postman Parity', () => {
    it('TC-SCH-38: NODE_ENV=test and SCHEDULER_ENABLED=false guarantees zero cron timers in test setup', () => {
      expect(process.env.NODE_ENV).toBe('test');
      expect(process.env.SCHEDULER_ENABLED).toBe('false');
      expect(process.env.TZ).toBe('Asia/Jakarta');
    });

    it('TC-SCH-39 (unit): errorHandler returns structured error without SQL or secret leakage', () => {
      const dbErr = Object.assign(new Error('ORA-00942 SELECT passwordHash FROM USERS'), {
        errorNum: 942,
      });
      const jsonMock = jest.fn();
      const statusMock = jest.fn(() => ({ json: jsonMock }));
      errorHandler(
        dbErr,
        { requestId: 'req-sch-39', method: 'POST', originalUrl: '/test' } as unknown as Request,
        { status: statusMock } as unknown as Response,
        jest.fn()
      );
      expect(statusMock).toHaveBeenCalledWith(500);
      expect(JSON.stringify(jsonMock.mock.calls[0][0])).not.toContain('passwordHash');
    });

    it('TC-SCH-40: Postman Scheduler folder contains all 3 requests with test scripts and zero secrets', () => {
      const colPath = path.resolve(__dirname, '../../postman/wondr-subsync.postman_collection.json');
      const envPath = path.resolve(__dirname, '../../postman/wondr-subsync.postman_environment.json');

      const col = JSON.parse(fs.readFileSync(colPath, 'utf8')) as {
        item: Array<{
          name: string;
          item?: Array<{ name: string; event?: unknown[] }>;
        }>;
      };
      const env = JSON.parse(fs.readFileSync(envPath, 'utf8')) as {
        values: Array<{ key: string; value: string }>;
      };

      const folder = col.item.find((f) => f.name.toLowerCase() === 'scheduler');
      expect(folder).toBeDefined();
      expect(folder!.item).toBeDefined();
      expect(folder!.item!.length).toBeGreaterThanOrEqual(3);
      expect(JSON.stringify(folder)).not.toContain('Bearer eyJ');
      for (const reqItem of folder!.item!) {
        expect(reqItem.event && reqItem.event.length).toBeGreaterThan(0);
      }

      const envKeys = new Set(env.values.map((v) => v.key));
      expect(envKeys.has('targetDate')).toBe(true);
    });

    it('BE-06, BE-13 & KI #3 (unit): persists priceHike even when alertOnPriceHike=false, dispatches MANUAL_REMINDER, and skips already-settled WIB month', async () => {
      const mod = loadSchedulerModule();
      const service = new mod.SchedulerService();

      // BE-06: alertOnPriceHike=false still persists priceHikeAmount + priceHikeDetectedAt
      isolateSingleMandate(fixtures.ratnaDynMandate.mandateId);
      const ratnaPref = schStore.preferences.find((p) => p.userId === fixtures.ratna.userId)!;
      ratnaPref.alertOnPriceHike = false;
      mockDirectApiClient.setInquiryBehavior(async () => ({
        amount: '1300000.00',
        customerName: 'RATNA SARI',
        responseCode: '200',
      }));

      // BE-13: active manual reminder on MAINTENANCE biller due 2026-12-25 (H-3 = 2026-12-22)
      schStore.saveManualReminder({
        userId: fixtures.dimas.userId,
        billerId: fixtures.maintBiller.billerId,
        customerRefNumber: '081299998888',
        dueDay: 25,
        status: 'ACTIVE',
      });

      const summary = await service.runReminderBatch('2026-12-22');
      const savedMandate = schStore.mandates.find(
        (m) => m.mandateId === fixtures.ratnaDynMandate.mandateId
      )!;
      expect(Money.toFixed2(savedMandate.priceHikeAmount!)).toBe('1300000.00');
      expect(savedMandate.priceHikeDetectedAt).toBeInstanceOf(Date);

      const manualNtf = schStore.notifications.filter((n) => n.eventType === 'MANUAL_REMINDER');
      expect(manualNtf).toHaveLength(1);
      expect(manualNtf[0].dedupKey).toMatch(/^manual-reminder:r\d+:2026-12-22$/);
      expect(summary.notificationsSent).toBe(2);

      // Re-run on same day -> deduplicated
      const second = await service.runReminderBatch('2026-12-22');
      expect(second.notificationsSent).toBe(0);

      // KI #3: If a mandate already has a SUCCESS tx with non-scheduler idempotencyKey in same WIB month, skip debit
      schStore.saveTransaction({
        mandateId: fixtures.ratnaDynMandate.mandateId,
        amount: '1300000.00',
        feeAmount: '2500.00',
        status: 'SUCCESS',
        responseCode: '200',
        idempotencyKey: `seed-hist-m${fixtures.ratnaDynMandate.mandateId}-2026-12`,
        executedAt: new Date('2026-12-05T05:15:00.000+07:00'),
      });
      const debitSummary = await service.runDailyDebitBatch('2026-12-25');
      expect(debitSummary.skippedAlreadySettled).toBe(1);
      expect(debitSummary.succeeded).toBe(0);
    });

    it('KI #18 & Item 6A (unit): emits Indonesian reminders with billerName/dueDate and runs DAILY_RETRY_QUEUE with overlap lock', async () => {
      const mod = loadSchedulerModule();
      const service = new mod.SchedulerService();

      isolateSingleMandate(fixtures.dimasSpotifyMandate.mandateId);
      await service.runReminderBatch('2026-12-22');

      const reminderNotif = schStore.notifications.find(
        (n) => n.eventType === 'MANDATE_REMINDER' && n.userId === fixtures.dimas.userId
      );
      expect(reminderNotif).toBeDefined();
      expect(reminderNotif!.title).toBe('Pengingat debet: Spotify Premium');
      expect(reminderNotif!.body).toBe(
        'Autodebet Spotify Premium dijalankan 3 hari lagi. Pastikan saldo cukup, ya.'
      );
      expect(JSON.parse(reminderNotif!.metadataJson || '{}')).toMatchObject({
        billerName: 'Spotify Premium',
        dueDate: '2026-12-25',
      });

      schStore.saveTransaction({
        mandateId: fixtures.dimasSpotifyMandate.mandateId,
        amount: '54990.00',
        feeAmount: '1500.00',
        status: 'RETRY_QUEUE',
        responseCode: '504',
        failureReason: 'Timeout',
        failureCode: 'PARTNER_TIMEOUT',
        retryCount: 1,
        idempotencyKey: 'unit-retry-cron-spotify',
      });

      let releaseRetry!: () => void;
      const retryBarrier = new Promise<void>((resolve) => {
        releaseRetry = resolve;
      });
      mockDirectApiClient.setChargeBehavior(async () => {
        await retryBarrier;
        return { responseCode: '200', partnerRef: 'DIRECT-RETRY-OK' };
      });

      const firstRetryRun = service.runRetryQueueBatch();
      await Promise.resolve();
      await Promise.resolve();

      await expect(service.runRetryQueueBatch()).rejects.toMatchObject({
        statusCode: 409,
        code: 'JOB_ALREADY_RUNNING',
      });

      releaseRetry();
      const retrySummary = await firstRetryRun;
      expect(retrySummary.jobName).toBe('DAILY_RETRY_QUEUE');
      expect(retrySummary.processedCount).toBe(1);
      expect(retrySummary.succeededCount).toBe(1);
      expect(service.getStatus().activeLocks).toEqual([]);
      expect(service.getStatus().lastRuns.DAILY_RETRY_QUEUE).toMatchObject({
        jobName: 'DAILY_RETRY_QUEUE',
        processedCount: 1,
        succeededCount: 1,
      });
    });

    it('KI #26 & Step 4 (unit): prevents double-debit across Day-H batch + 05:30 retry sweep for same-key RETRY_QUEUE and blocks different-key RETRY_QUEUE / PENDING in same WIB month', async () => {
      const mod = loadSchedulerModule();
      const service = new mod.SchedulerService();

      // Part 1: Same-key RETRY_QUEUE (Scenario A: runDailyDebitBatch at 05:15 -> runRetryQueueBatch at 05:30)
      isolateSingleMandate(fixtures.ratnaDynMandate.mandateId);
      const ratnaStartBalance = schStore.accounts.find(
        (a) => a.accountId === fixtures.ratnaAccount.accountId
      )!.balance;
      expect(Money.toFixed2(ratnaStartBalance)).toBe('5000000.00');

      mockDirectApiClient.setInquiryBehavior(async () => ({
        amount: '1850000.00',
        customerName: 'RATNA SARI',
        responseCode: '200',
      }));

      schStore.saveTransaction({
        mandateId: fixtures.ratnaDynMandate.mandateId,
        amount: '1850000.00',
        feeAmount: '2500.00',
        totalDebited: '1852500.00',
        status: 'RETRY_QUEUE',
        responseCode: '504',
        failureReason: 'Partner Direct API Gateway Timeout',
        failureCode: 'PARTNER_TIMEOUT',
        retryCount: 1,
        idempotencyKey: `subsync-m${fixtures.ratnaDynMandate.mandateId}-2026-12`,
        executedAt: new Date('2026-12-25T05:15:00.000+07:00'),
      });

      const debitSummary = await service.runDailyDebitBatch('2026-12-25');
      expect(debitSummary.succeeded).toBe(1);
      expect(debitSummary.queuedForRetry).toBe(0);

      const retrySummary = await service.runRetryQueueBatch();
      expect(retrySummary.processedCount).toBe(0);

      const ratnaDecTxs = schStore.transactions.filter(
        (t) => t.mandateId === fixtures.ratnaDynMandate.mandateId
      );
      expect(ratnaDecTxs).toHaveLength(1);
      expect(ratnaDecTxs[0].status).toBe('SUCCESS');

      const ratnaEndBalance = schStore.accounts.find(
        (a) => a.accountId === fixtures.ratnaAccount.accountId
      )!.balance;
      expect(Money.toFixed2(ratnaEndBalance)).toBe('3147500.00');

      const ratnaSuccessNotifs = schStore.notifications.filter(
        (n) => n.userId === fixtures.ratna.userId && n.eventType === 'DEBIT_SUCCESS'
      );
      expect(ratnaSuccessNotifs).toHaveLength(1);

      // Part 2: General safeguard (Step 4) - different-key RETRY_QUEUE in same WIB month is skipped
      schStore.transactions = [];
      schStore.notifications = [];
      schStore.saveTransaction({
        mandateId: fixtures.ratnaDynMandate.mandateId,
        amount: '1850000.00',
        feeAmount: '2500.00',
        totalDebited: '1852500.00',
        status: 'RETRY_QUEUE',
        responseCode: '504',
        failureCode: 'PARTNER_TIMEOUT',
        retryCount: 1,
        idempotencyKey: `legacy-retry-m${fixtures.ratnaDynMandate.mandateId}-2026-12`,
        executedAt: new Date('2026-12-16T05:15:00.000+07:00'),
      });
      const skipDiffKeySummary = await service.runDailyDebitBatch('2026-12-25');
      expect(skipDiffKeySummary.skippedAlreadySettled).toBe(1);
      expect(skipDiffKeySummary.succeeded).toBe(0);
      expect(schStore.transactions).toHaveLength(1);

      // Part 3: General safeguard (Step 4) - PENDING transaction in same WIB month is skipped
      schStore.transactions = [];
      schStore.saveTransaction({
        mandateId: fixtures.ratnaDynMandate.mandateId,
        amount: '1850000.00',
        feeAmount: '2500.00',
        totalDebited: '1852500.00',
        status: 'PENDING',
        retryCount: 0,
        idempotencyKey: `subsync-m${fixtures.ratnaDynMandate.mandateId}-2026-12`,
        executedAt: new Date('2026-12-25T05:15:00.000+07:00'),
      });
      const skipPendingSummary = await service.runDailyDebitBatch('2026-12-25');
      expect(skipPendingSummary.skippedAlreadySettled).toBe(1);
      expect(skipPendingSummary.failed).toBe(0);
      expect(skipPendingSummary.succeeded).toBe(0);
    });
  });
});
