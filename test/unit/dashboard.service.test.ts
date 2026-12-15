import path from 'path';
import {
  createMockTransactionsDataSource,
  ensureTestTransactionsEnv,
  InMemoryTransactionsStore,
} from '../helpers/transactions-test-helpers';
import { BillerHealthDTO, IncidentDTO } from '../../src/dashboard/dashboard.model';

ensureTestTransactionsEnv();

const dashStore = new InMemoryTransactionsStore();
const mockDashDataSource = createMockTransactionsDataSource(dashStore);

jest.mock('../../db/data-source', () => ({
  AppDataSource: mockDashDataSource,
  initializeDatabase: jest.fn(async () => mockDashDataSource),
  closeDatabase: jest.fn(async () => undefined),
  checkDatabaseHealth: jest.fn(async () => 'connected'),
}));

interface DashboardServiceContract {
  getBillerHealth(): Promise<BillerHealthDTO[]>;
  getIncident(billerId: number): Promise<IncidentDTO>;
}

function loadDashboardService(): DashboardServiceContract {
  const resolved = path.resolve(__dirname, '../../src/dashboard/dashboard.service');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require(resolved) as {
    DashboardService: new () => DashboardServiceContract;
  };
  return new mod.DashboardService();
}

function seedBaseCustomerAndAccount() {
  const user = dashStore.insertUser({
    cifNumber: 'CIFDASH01',
    email: 'dash.customer@gmail.com',
    passwordHash: 'hashed-secret',
    fullName: 'Dash Customer',
    phoneNumber: '08120000001',
    status: 'ACTIVE',
  });
  const account = dashStore.saveAccount({
    userId: user.userId,
    accountNumber: '1234567890',
    balance: '5000000.00',
    status: 'ACTIVE',
  });
  return { user, account };
}

describe('MOD-10 Dashboard Biller Health & Recovery — Unit Tests (Jest)', () => {
  beforeEach(() => {
    ensureTestTransactionsEnv();
    dashStore.reset();
    jest
      .useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] })
      .setSystemTime(new Date('2026-12-15T04:00:00.000Z')); // 2026-12-15 11:00:00 WIB
    jest.spyOn(Math, 'random').mockReturnValue(0.5); // deterministic jitter = 1.0
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('marks active biller DEGRADED / TERTUNDA with recency fields when latest transactions are 504 timeouts', async () => {
    const { user, account } = seedBaseCustomerAndAccount();
    const biller = dashStore.insertBiller({
      billerCode: 'PLN_POST',
      displayName: 'PLN Pascabayar',
      category: 'UTILITIES',
      billingNature: 'DYNAMIC',
      fixedAmount: '0.00',
      bniFee: '2500.00',
      endpointUrl: 'https://mock.bni.internal/pln',
      status: 'ACTIVE',
    });
    const mandate = dashStore.saveMandate({
      userId: user.userId,
      accountId: account.accountId,
      billerId: biller.billerId,
      customerRefNumber: '512345678901',
      status: 'ACTIVE',
    });

    const timeoutTimes = [
      '2026-12-14T22:15:00.000Z', // 05:15 WIB
      '2026-12-14T22:16:00.000Z', // 05:16 WIB
      '2026-12-14T22:17:00.000Z', // 05:17 WIB
    ];
    timeoutTimes.forEach((iso, idx) => {
      dashStore.saveTransaction({
        mandateId: mandate.mandateId,
        amount: '100000.00',
        feeAmount: '2500.00',
        totalDebited: '102500.00',
        status: 'RETRY_QUEUE',
        responseCode: '504',
        failureReason: 'Gateway Timeout',
        idempotencyKey: `outage-timeout-${idx}`,
        executedAt: new Date(iso),
      });
    });

    const service = loadDashboardService();
    const healthList = await service.getBillerHealth();
    expect(healthList).toHaveLength(1);

    expect(healthList[0]).toMatchObject({
      billerId: biller.billerId,
      health: 'DEGRADED',
      settlement: 'TERTUNDA',
      todayTotal: 3,
      todaySuccess: 0,
      todayRetry: 3,
      retryQueue: 3,
      errorRatePercent: '100.00',
      isRecovering: false,
      consecutiveSuccesses: 0,
      lastTransactionStatus: 'RETRY_QUEUE',
      lastTransactionAt: '2026-12-14T22:17:00.000Z',
      lastSuccessAt: null,
      lastPartnerErrorAt: '2026-12-14T22:17:00.000Z',
      incidentSince: '2026-12-14T22:15:00.000Z',
    });
  });

  it('transitions recovered partner with remaining RETRY_QUEUE to WASPADA, sets isRecovering=true, and adds success timeline event', async () => {
    const { user, account } = seedBaseCustomerAndAccount();
    const biller = dashStore.insertBiller({
      billerCode: 'PLN_POST',
      displayName: 'PLN Pascabayar',
      category: 'UTILITIES',
      billingNature: 'DYNAMIC',
      fixedAmount: '0.00',
      bniFee: '2500.00',
      endpointUrl: 'https://mock.bni.internal/pln',
      status: 'ACTIVE',
    });
    const mandate = dashStore.saveMandate({
      userId: user.userId,
      accountId: account.accountId,
      billerId: biller.billerId,
      customerRefNumber: '512345678902',
      status: 'ACTIVE',
    });

    // 3 earlier 504 timeouts remaining in RETRY_QUEUE
    for (let i = 0; i < 3; i++) {
      dashStore.saveTransaction({
        mandateId: mandate.mandateId,
        amount: '100000.00',
        feeAmount: '2500.00',
        totalDebited: '102500.00',
        status: 'RETRY_QUEUE',
        responseCode: '504',
        failureReason: 'Gateway Timeout',
        idempotencyKey: `rec-timeout-${i}`,
        executedAt: new Date(`2026-12-14T22:${15 + i}:00.000Z`),
      });
    }
    // 1 newer SUCCESS at 10:30 WIB
    dashStore.saveTransaction({
      mandateId: mandate.mandateId,
      amount: '100000.00',
      feeAmount: '2500.00',
      totalDebited: '102500.00',
      status: 'SUCCESS',
      responseCode: '200',
      idempotencyKey: 'rec-success-1',
      executedAt: new Date('2026-12-15T03:30:00.000Z'),
    });

    const service = loadDashboardService();
    const [health] = await service.getBillerHealth();

    expect(health).toMatchObject({
      health: 'WASPADA',
      settlement: 'TERTUNDA',
      todayTotal: 4,
      todaySuccess: 1,
      todayRetry: 3,
      retryQueue: 3,
      isRecovering: true,
      consecutiveSuccesses: 1,
      lastTransactionStatus: 'SUCCESS',
      lastTransactionAt: '2026-12-15T03:30:00.000Z',
      lastSuccessAt: '2026-12-15T03:30:00.000Z',
      lastPartnerErrorAt: '2026-12-14T22:17:00.000Z',
      incidentSince: '2026-12-14T22:15:00.000Z',
    });

    const incident = await service.getIncident(biller.billerId);
    expect(incident.biller.isRecovering).toBe(true);
    expect(incident.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          at: '2026-12-15T03:30:00.000Z',
          title: 'Transaksi terbaru berhasil',
          tone: 'success',
        }),
      ])
    );
  });

  it('returns to NORMAL / settlement=NORMAL / incidentSince=null after 3 consecutive SUCCESS calls and zero backlog', async () => {
    const { user, account } = seedBaseCustomerAndAccount();
    const biller = dashStore.insertBiller({
      billerCode: 'SPOTIFY_PREM',
      displayName: 'Spotify Premium',
      category: 'STREAMING',
      billingNature: 'FIXED',
      fixedAmount: '54990.00',
      bniFee: '1500.00',
      endpointUrl: 'https://mock.bni.internal/spotify',
      status: 'ACTIVE',
    });
    const mandate = dashStore.saveMandate({
      userId: user.userId,
      accountId: account.accountId,
      billerId: biller.billerId,
      customerRefNumber: 'dash@spotify.com',
      status: 'ACTIVE',
    });

    // 3 earlier terminal FAILED timeouts (already left RETRY_QUEUE)
    for (let i = 0; i < 3; i++) {
      dashStore.saveTransaction({
        mandateId: mandate.mandateId,
        amount: '54990.00',
        feeAmount: '1500.00',
        totalDebited: '56490.00',
        status: 'FAILED',
        responseCode: '504',
        failureReason: 'Max retry attempts exceeded',
        retryCount: 3,
        idempotencyKey: `fullrec-fail-${i}`,
        executedAt: new Date(`2026-12-14T22:${10 + i}:00.000Z`),
      });
    }
    // 3 consecutive newer SUCCESS calls
    for (let i = 0; i < 3; i++) {
      dashStore.saveTransaction({
        mandateId: mandate.mandateId,
        amount: '54990.00',
        feeAmount: '1500.00',
        totalDebited: '56490.00',
        status: 'SUCCESS',
        responseCode: '200',
        idempotencyKey: `fullrec-ok-${i}`,
        executedAt: new Date(`2026-12-15T03:0${i}:00.000Z`),
      });
    }

    const service = loadDashboardService();
    const [health] = await service.getBillerHealth();

    expect(health.health).not.toBe('DEGRADED');
    expect(health).toMatchObject({
      settlement: 'NORMAL',
      retryQueue: 0,
      incidentSince: null,
      isRecovering: true,
      consecutiveSuccesses: 3,
      lastTransactionStatus: 'SUCCESS',
      lastSuccessAt: '2026-12-15T03:02:00.000Z',
    });
  });

  it('excludes customer-side 422 Insufficient Balance failures from partner errorRatePercent and DEGRADED status', async () => {
    const { user, account } = seedBaseCustomerAndAccount();
    const biller = dashStore.insertBiller({
      billerCode: 'SPOTIFY_PREM',
      displayName: 'Spotify Premium',
      category: 'STREAMING',
      billingNature: 'FIXED',
      fixedAmount: '54990.00',
      bniFee: '1500.00',
      endpointUrl: 'https://mock.bni.internal/spotify',
      status: 'ACTIVE',
    });
    const mandate = dashStore.saveMandate({
      userId: user.userId,
      accountId: account.accountId,
      billerId: biller.billerId,
      customerRefNumber: 'lowbal@spotify.com',
      status: 'ACTIVE',
    });

    dashStore.saveTransaction({
      mandateId: mandate.mandateId,
      amount: '54990.00',
      feeAmount: '1500.00',
      totalDebited: '56490.00',
      status: 'SUCCESS',
      responseCode: '200',
      idempotencyKey: 'bal-ok-1',
      executedAt: new Date('2026-12-15T01:00:00.000Z'),
    });
    dashStore.saveTransaction({
      mandateId: mandate.mandateId,
      amount: '54990.00',
      feeAmount: '1500.00',
      totalDebited: '56490.00',
      status: 'SUCCESS',
      responseCode: '200',
      idempotencyKey: 'bal-ok-2',
      executedAt: new Date('2026-12-15T01:01:00.000Z'),
    });
    dashStore.saveTransaction({
      mandateId: mandate.mandateId,
      amount: '54990.00',
      feeAmount: '1500.00',
      totalDebited: '56490.00',
      status: 'FAILED',
      responseCode: '422',
      failureReason: 'Insufficient Balance',
      idempotencyKey: 'bal-fail-422',
      executedAt: new Date('2026-12-15T01:02:00.000Z'),
    });

    const service = loadDashboardService();
    const [health] = await service.getBillerHealth();

    expect(health).toMatchObject({
      todayTotal: 3,
      todaySuccess: 2,
      todayFailed: 1,
      successRatePercent: '66.67',
      errorRatePercent: '0.00',
      isRecovering: false,
      consecutiveSuccesses: 2,
      lastTransactionStatus: 'FAILED',
      lastSuccessAt: '2026-12-15T01:01:00.000Z',
      lastPartnerErrorAt: null,
    });
    expect(health.health).not.toBe('DEGRADED');
  });

  it('preserves MAINTENANCE and INACTIVE biller states with null latency and DITUNDA settlement', async () => {
    dashStore.insertBiller({
      billerCode: 'MAINT_BILLER',
      displayName: 'Maintenance Biller',
      category: 'TELCO',
      billingNature: 'FIXED',
      fixedAmount: '50000.00',
      endpointUrl: 'https://mock.bni.internal/maint',
      status: 'MAINTENANCE',
    });
    dashStore.insertBiller({
      billerCode: 'INACTIVE_BILLER',
      displayName: 'Inactive Biller',
      category: 'SAAS',
      billingNature: 'FIXED',
      fixedAmount: '50000.00',
      endpointUrl: 'https://mock.bni.internal/inactive',
      status: 'INACTIVE',
    });

    const service = loadDashboardService();
    const list = await service.getBillerHealth();
    const maint = list.find((b) => b.billerCode === 'MAINT_BILLER')!;
    const inactive = list.find((b) => b.billerCode === 'INACTIVE_BILLER')!;

    expect(maint).toMatchObject({
      health: 'MAINTENANCE',
      settlement: 'DITUNDA',
      latencyP95Ms: null,
      isRecovering: false,
      consecutiveSuccesses: 0,
    });
    expect(inactive).toMatchObject({
      health: 'INACTIVE',
      settlement: 'DITUNDA',
      latencyP95Ms: null,
      isRecovering: false,
      consecutiveSuccesses: 0,
    });
  });

  it('returns null recency timestamps and 0.00 errorRatePercent when today has zero transactions', async () => {
    dashStore.insertBiller({
      billerCode: 'SPOTIFY_PREM',
      displayName: 'Spotify Premium',
      category: 'STREAMING',
      billingNature: 'FIXED',
      fixedAmount: '54990.00',
      endpointUrl: 'https://mock.bni.internal/spotify',
      status: 'ACTIVE',
    });

    const service = loadDashboardService();
    const [health] = await service.getBillerHealth();

    expect(health).toMatchObject({
      todayTotal: 0,
      todaySuccess: 0,
      todayFailed: 0,
      todayRetry: 0,
      successRatePercent: null,
      errorRatePercent: '0.00',
      lastTransactionStatus: null,
      lastTransactionAt: null,
      lastSuccessAt: null,
      lastPartnerErrorAt: null,
      consecutiveSuccesses: 0,
      isRecovering: false,
      incidentSince: null,
    });
  });
});
