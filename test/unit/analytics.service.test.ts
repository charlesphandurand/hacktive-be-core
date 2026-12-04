import fs from 'fs';
import path from 'path';
import { Request, Response } from 'express';
import { errorHandler } from '../../lib/middleware/error-handler';
import { Money } from '../../lib/money';
import {
  createMockTransactionsDataSource,
  ensureTestTransactionsEnv,
  InMemoryTransactionsStore,
  seedAnalyticsDefaults,
} from '../helpers/analytics-test-helpers';

ensureTestTransactionsEnv();

const anaStore = new InMemoryTransactionsStore();
const mockAnaDataSource = createMockTransactionsDataSource(anaStore);

jest.mock('../../db/data-source', () => ({
  AppDataSource: mockAnaDataSource,
  initializeDatabase: jest.fn(async () => mockAnaDataSource),
  closeDatabase: jest.fn(async () => undefined),
  checkDatabaseHealth: jest.fn(async () => 'connected'),
}));

interface FbiSummaryContract {
  fromDate: string;
  toDate: string;
  granularity: 'daily' | 'monthly';
  currency: string;
  summary: {
    totalTransactions: number;
    successfulDebits: number;
    failedDebits: number;
    retryQueueDebits: number;
    successRatePercent: string;
    totalVolumeRupiah: string;
    totalFeeBasedIncome: string;
  };
  series: Array<{
    period: string;
    successfulDebits: number;
    volumeRupiah: string;
    feeBasedIncome: string;
  }>;
}

interface BillerAnalyticsContract {
  currency: string;
  byBiller: Array<{
    billerId: number;
    billerCode: string;
    displayName: string;
    category: string;
    activeMandatesCount: number;
    totalTransactions: number;
    successfulDebits: number;
    failedDebits: number;
    successRatePercent: string;
    totalVolumeRupiah: string;
    bniFeeBasedIncome: string;
  }>;
  byCategory: Array<{
    category: string;
    totalTransactions: number;
    totalVolumeRupiah: string;
    bniFeeBasedIncome: string;
  }>;
}

interface MandateKpisContract {
  totalActiveCustomers: number;
  customersWithOver3Mandates: number;
  over3MandatesAdoptionPercent: string;
  mandatesByStatus: {
    active: number;
    paused: number;
    terminated: number;
  };
  biometricVerifiedPercent: string;
}

interface AnalyticsServiceContract {
  getFbiSummary(query: {
    fromDate?: string;
    toDate?: string;
    granularity?: 'daily' | 'monthly';
  }): Promise<FbiSummaryContract>;
  getBillerAnalytics(query: {
    fromDate?: string;
    toDate?: string;
    category?: string;
  }): Promise<BillerAnalyticsContract>;
  getMandateKpis(): Promise<MandateKpisContract>;
  exportFbiCsv(query: {
    fromDate?: string;
    toDate?: string;
    format?: string;
  }): Promise<{ filename: string; csvContent: string }>;
}

function loadAnalyticsServiceInstance(): AnalyticsServiceContract {
  const resolved = path.resolve(__dirname, '../../src/analytics/analytics.service');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require(resolved) as {
    AnalyticsService: new () => AnalyticsServiceContract;
  };
  return new mod.AnalyticsService();
}

describe('MOD-08 Executive Analytics & FBI Reporting — Unit Tests (Jest)', () => {
  let fixtures: ReturnType<typeof seedAnalyticsDefaults>;

  beforeEach(() => {
    ensureTestTransactionsEnv();
    fixtures = seedAnalyticsDefaults(anaStore);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  // =========================================================================
  // Suite 1 & 2: Executive FBI Summary (getFbiSummary)
  // =========================================================================
  describe('Executive FBI Summary (getFbiSummary)', () => {
    it('TC-ANA-01 & TC-ANA-12 & TC-ANA-13: computes exact SUCCESS volume/FBI via Money.sum and counts failures in totalTransactions only', async () => {
      const service = loadAnalyticsServiceInstance();

      const res = await service.getFbiSummary({
        fromDate: '2026-12-01',
        toDate: '2026-12-31',
        granularity: 'daily',
      });

      // Dec 2026 rows:
      // 1) Dec 01 Spotify SUCCESS: amount 54990.33, fee 1500.67
      // 2) Dec 02 Netflix SUCCESS: amount 186000.00, fee 2000.00
      // 3) Dec 10 PLN SUCCESS: amount 1850000.00, fee 2500.00
      // 4) Dec 10 Spotify FAILED: excluded from volume/FBI
      // 5) Dec 10 Notion RETRY_QUEUE: excluded from volume/FBI
      expect(res.currency).toBe('IDR');
      expect(res.summary.totalTransactions).toBe(5);
      expect(res.summary.successfulDebits).toBe(3);
      expect(res.summary.failedDebits).toBe(1);
      expect(res.summary.retryQueueDebits).toBe(1);
      expect(res.summary.successRatePercent).toBe('60.00');
      expect(res.summary.totalVolumeRupiah).toBe('2090990.33');
      expect(res.summary.totalFeeBasedIncome).toBe('6000.67');
    });

    it('TC-ANA-02: date range with zero transactions returns "0.00" totals and empty series cleanly', async () => {
      const service = loadAnalyticsServiceInstance();

      const res = await service.getFbiSummary({
        fromDate: '2025-01-01',
        toDate: '2025-01-31',
        granularity: 'daily',
      });

      expect(res.summary).toEqual({
        totalTransactions: 0,
        successfulDebits: 0,
        failedDebits: 0,
        retryQueueDebits: 0,
        successRatePercent: '0.00',
        totalVolumeRupiah: '0.00',
        totalFeeBasedIncome: '0.00',
      });
      expect(res.series).toEqual([]);
    });

    it('TC-ANA-03: inverted date range (fromDate > toDate) throws 400 INVALID_DATE_RANGE', async () => {
      const service = loadAnalyticsServiceInstance();

      await expect(
        service.getFbiSummary({ fromDate: '2026-12-31', toDate: '2026-12-01' })
      ).rejects.toMatchObject({
        statusCode: 400,
        code: 'INVALID_DATE_RANGE',
      });
    });

    it('TC-ANA-08 & TC-ANA-10: daily granularity buckets by Asia/Jakarta WIB day boundaries sorted ascending', async () => {
      const service = loadAnalyticsServiceInstance();

      // Single day Dec 01 WIB: 23:30 WIB is included; Dec 02 00:15 WIB is excluded
      const dec01Only = await service.getFbiSummary({
        fromDate: '2026-12-01',
        toDate: '2026-12-01',
        granularity: 'daily',
      });
      expect(dec01Only.summary.successfulDebits).toBe(1);
      expect(dec01Only.summary.totalVolumeRupiah).toBe('54990.33');
      expect(dec01Only.series).toEqual([
        {
          period: '2026-12-01',
          successfulDebits: 1,
          volumeRupiah: '54990.33',
          feeBasedIncome: '1500.67',
        },
      ]);

      const fullMonth = await service.getFbiSummary({
        fromDate: '2026-12-01',
        toDate: '2026-12-31',
        granularity: 'daily',
      });
      expect(fullMonth.series.map((s) => s.period)).toEqual([
        '2026-12-01',
        '2026-12-02',
        '2026-12-10',
      ]);
    });

    it('TC-ANA-09: monthly granularity groups cross-month transactions into YYYY-MM buckets', async () => {
      const service = loadAnalyticsServiceInstance();

      const res = await service.getFbiSummary({
        fromDate: '2026-11-01',
        toDate: '2026-12-31',
        granularity: 'monthly',
      });

      expect(res.series).toEqual([
        {
          period: '2026-11',
          successfulDebits: 1,
          volumeRupiah: '54990.00',
          feeBasedIncome: '1500.00',
        },
        {
          period: '2026-12',
          successfulDebits: 3,
          volumeRupiah: '2090990.33',
          feeBasedIncome: '6000.67',
        },
      ]);
    });

    it('TC-ANA-11: omitted dates default to 1st of current WIB month through today WIB', async () => {
      jest
        .useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] })
        .setSystemTime(new Date('2026-12-15T10:00:00.000Z')); // 17:00 WIB

      const service = loadAnalyticsServiceInstance();
      const res = await service.getFbiSummary({});

      expect(res.fromDate).toBe('2026-12-01');
      expect(res.toDate).toBe('2026-12-15');
      expect(res.granularity).toBe('daily');
    });

    it('TC-ANA-15: single-day range fromDate === toDate executes cleanly', async () => {
      const service = loadAnalyticsServiceInstance();

      const res = await service.getFbiSummary({
        fromDate: '2026-12-10',
        toDate: '2026-12-10',
      });
      expect(res.summary.totalTransactions).toBe(3);
      expect(res.summary.successfulDebits).toBe(1);
      expect(res.summary.totalVolumeRupiah).toBe('1850000.00');
    });
  });

  // =========================================================================
  // Suite 1 & 3: Biller & Category Analytics (getBillerAnalytics)
  // =========================================================================
  describe('Biller & Category Performance Ranking (getBillerAnalytics)', () => {
    it('TC-ANA-04 & TC-ANA-18: category=STREAMING orders by bniFeeBasedIncome DESC and category sum matches Money.sum', async () => {
      const service = loadAnalyticsServiceInstance();

      const res = await service.getBillerAnalytics({
        fromDate: '2026-12-01',
        toDate: '2026-12-31',
        category: 'STREAMING',
      });

      expect(res.byBiller.every((b) => b.category === 'STREAMING')).toBe(true);
      expect(res.byBiller[0].billerCode).toBe('NETFLIX_STD');
      expect(res.byBiller[0].bniFeeBasedIncome).toBe('2000.00');
      expect(res.byBiller[1].billerCode).toBe('SPOTIFY_PREM');
      expect(res.byBiller[1].bniFeeBasedIncome).toBe('1500.67');

      const sumCatVol = Money.toFixed2(
        Money.sum(res.byBiller.map((b) => Money.from(b.totalVolumeRupiah)))
      );
      const sumCatFbi = Money.toFixed2(
        Money.sum(res.byBiller.map((b) => Money.from(b.bniFeeBasedIncome)))
      );
      expect(res.byCategory).toHaveLength(1);
      expect(res.byCategory[0].totalVolumeRupiah).toBe(sumCatVol);
      expect(res.byCategory[0].bniFeeBasedIncome).toBe(sumCatFbi);
    });

    it('TC-ANA-16 & TC-ANA-19 & TC-ANA-20: unfiltered ranking orders PLN_POST first, counts ACTIVE mandates only, handles zero-tx biller', async () => {
      const service = loadAnalyticsServiceInstance();

      const res = await service.getBillerAnalytics({
        fromDate: '2026-12-01',
        toDate: '2026-12-31',
      });

      expect(res.byBiller[0].billerCode).toBe('PLN_POST');
      expect(res.byBiller[0].bniFeeBasedIncome).toBe('2500.00');

      const telkomRow = res.byBiller.find((b) => b.billerCode === 'TELKOM_INDI');
      expect(telkomRow).toBeDefined();
      expect(telkomRow!.totalTransactions).toBe(0);
      expect(telkomRow!.successRatePercent).toBe('0.00');
      expect(telkomRow!.bniFeeBasedIncome).toBe('0.00');

      // Notion has u1(ACTIVE) + u3(PAUSED) + u5Suspended(ACTIVE), or active mandates only check:
      const spotifyRow = res.byBiller.find((b) => b.billerCode === 'SPOTIFY_PREM');
      expect(spotifyRow!.activeMandatesCount).toBeGreaterThanOrEqual(2);
    });

    it('TC-ANA-21: getBillerAnalytics rejects inverted dates with 400 INVALID_DATE_RANGE', async () => {
      const service = loadAnalyticsServiceInstance();

      await expect(
        service.getBillerAnalytics({ fromDate: '2026-12-31', toDate: '2026-12-01' })
      ).rejects.toMatchObject({
        statusCode: 400,
        code: 'INVALID_DATE_RANGE',
      });
    });
  });

  // =========================================================================
  // Suite 1 & 4: Mandate Adoption KPIs (getMandateKpis)
  // =========================================================================
  describe('Mandate Adoption & Risk KPIs (getMandateKpis)', () => {
    it('TC-ANA-05 & TC-ANA-23 & TC-ANA-24 & TC-ANA-25 & TC-ANA-26: strict >3 active mandates, SUSPENDED users excluded, accurate status counts', async () => {
      const service = loadAnalyticsServiceInstance();

      const kpis = await service.getMandateKpis();

      // Active users: u1 (4 active), u2 (3 active -> NOT >3), u3 (1 active), u4 (0 active) => 4 total, 1 >3 = 25.00%
      expect(kpis.totalActiveCustomers).toBe(4);
      expect(kpis.customersWithOver3Mandates).toBe(1);
      expect(kpis.over3MandatesAdoptionPercent).toBe('25.00');
      expect(kpis.biometricVerifiedPercent).toBe('100.00');
      expect(kpis.mandatesByStatus.paused).toBe(2);
      expect(kpis.mandatesByStatus.terminated).toBe(1);
    });

    it('TC-ANA-27: biometricVerifiedPercent reflects unverified mandates accurately', async () => {
      const service = loadAnalyticsServiceInstance();
      anaStore.saveMandate({
        userId: fixtures.u4Zero.userId,
        accountId: 1,
        billerId: fixtures.spotify.billerId,
        customerRefNumber: 'u4-unverified',
        isBiometricVerified: false,
        status: 'ACTIVE',
      });

      const kpis = await service.getMandateKpis();
      expect(Number(kpis.biometricVerifiedPercent)).toBeLessThan(100);
    });

    it('TC-ANA-28: empty database returns clean zeroed KPIs ("0.00", no NaN)', async () => {
      const service = loadAnalyticsServiceInstance();
      anaStore.users = [];
      anaStore.mandates = [];

      const kpis = await service.getMandateKpis();
      expect(kpis).toEqual({
        totalActiveCustomers: 0,
        customersWithOver3Mandates: 0,
        over3MandatesAdoptionPercent: '0.00',
        mandatesByStatus: { active: 0, paused: 0, terminated: 0 },
        biometricVerifiedPercent: '0.00',
      });
    });
  });

  // =========================================================================
  // Suite 1 & 5: CSV Audit Export (exportFbiCsv)
  // =========================================================================
  describe('CSV Audit Export & Formula Neutralization (exportFbiCsv)', () => {
    it('TC-ANA-06 & TC-ANA-32: generates RFC-4180 CSV with 10 required columns & exact 2-decimal money strings', async () => {
      const service = loadAnalyticsServiceInstance();

      const { filename, csvContent } = await service.exportFbiCsv({
        fromDate: '2026-12-01',
        toDate: '2026-12-31',
        format: 'csv',
      });

      expect(filename).toMatch(/^subsync-fbi-report-2026-12-01_2026-12-31\.csv$/);
      const lines = csvContent.trim().split(/\r?\n/);
      expect(lines[0]).toBe(
        'transaction_id,executed_at,biller_code,biller_name,category,status,amount_idr,fee_amount_idr,total_debited_idr,idempotency_key'
      );
      expect(lines.length).toBeGreaterThanOrEqual(6); // header + 5 Dec rows
      expect(csvContent).toContain('54990.33,1500.67,56491.00');
    });

    it('TC-ANA-30 & TC-ANA-31: neutralizes leading =, +, -, @ formula cells and escapes commas & quotes', async () => {
      const service = loadAnalyticsServiceInstance();
      const maliciousBiller = anaStore.insertBiller({
        billerCode: '=FORMULA',
        displayName: '=CMD("calc"), "Pro" Partner',
        category: 'SAAS',
        billingNature: 'FIXED',
        fixedAmount: '10000.00',
        bniFee: '500.00',
        endpointUrl: 'https://mock.bni.internal/bad',
        status: 'ACTIVE',
      });
      const mBad = anaStore.saveMandate({
        userId: fixtures.u1Over3.userId,
        accountId: 1,
        billerId: maliciousBiller.billerId,
        customerRefNumber: '+SUM(1,2)',
        status: 'ACTIVE',
      });
      anaStore.saveTransaction({
        mandateId: mBad.mandateId,
        amount: '10000.00',
        feeAmount: '500.00',
        totalDebited: '10500.00',
        status: 'SUCCESS',
        idempotencyKey: '@IMPORTXML',
        executedAt: new Date('2026-12-11T05:00:00.000+07:00'),
      });

      const { csvContent } = await service.exportFbiCsv({
        fromDate: '2026-12-11',
        toDate: '2026-12-11',
      });

      expect(csvContent).toContain("'=FORMULA");
      expect(csvContent).toContain('"\'=CMD(""calc""), ""Pro"" Partner"');
      expect(csvContent).toContain("'@IMPORTXML");
    });

    it('TC-ANA-33: empty date range produces header-only CSV', async () => {
      const service = loadAnalyticsServiceInstance();

      const { csvContent } = await service.exportFbiCsv({
        fromDate: '2025-01-01',
        toDate: '2025-01-31',
      });
      const lines = csvContent.trim().split(/\r?\n/);
      expect(lines).toHaveLength(1);
    });

    it('TC-ANA-34: inverted dates in exportFbiCsv reject 400 INVALID_DATE_RANGE', async () => {
      const service = loadAnalyticsServiceInstance();

      await expect(
        service.exportFbiCsv({ fromDate: '2026-12-31', toDate: '2026-12-01' })
      ).rejects.toMatchObject({
        statusCode: 400,
        code: 'INVALID_DATE_RANGE',
      });
    });
  });

  // =========================================================================
  // Suite 6: Error Envelope Security & Postman Parity
  // =========================================================================
  describe('Error Envelope Security & Postman Parity', () => {
    it('TC-ANA-41 (unit): errorHandler omits SQL / passwordHash details cleanly', () => {
      const dbErr = Object.assign(new Error('ORA-00942 SELECT passwordHash FROM USERS'), {
        errorNum: 942,
      });
      const jsonMock = jest.fn();
      const statusMock = jest.fn(() => ({ json: jsonMock }));
      errorHandler(
        dbErr,
        { requestId: 'req-ana-41', method: 'GET', originalUrl: '/test' } as unknown as Request,
        { status: statusMock } as unknown as Response,
        jest.fn()
      );
      expect(statusMock).toHaveBeenCalledWith(500);
      expect(JSON.stringify(jsonMock.mock.calls[0][0])).not.toContain('passwordHash');
    });

    it('TC-ANA-42: Postman Analytics folder has all 4 requests with test scripts and date env vars', () => {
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

      const folder = col.item.find((f) => f.name.toLowerCase() === 'analytics');
      expect(folder).toBeDefined();
      expect(folder!.item).toBeDefined();
      expect(folder!.item!.length).toBeGreaterThanOrEqual(4);
      expect(JSON.stringify(folder)).not.toContain('Bearer eyJ');
      for (const reqItem of folder!.item!) {
        expect(reqItem.event && reqItem.event.length).toBeGreaterThan(0);
      }

      const envKeys = new Set(env.values.map((v) => v.key));
      expect(envKeys.has('fromDate')).toBe(true);
      expect(envKeys.has('toDate')).toBe(true);
    });
  });
});
