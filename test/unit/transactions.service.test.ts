import fs from 'fs';
import path from 'path';
import axios from 'axios';
import { Request, Response } from 'express';
import { AppError, ServiceUnavailableError } from '../../lib/errors';
import { formatReferenceNumber } from '../../lib/formatters';
import { errorHandler } from '../../lib/middleware/error-handler';
import { Money } from '../../lib/money';
import { TransactionStatus } from '../../src/transactions/transactions.model';
import {
  createMockDirectApiClient,
  createMockTransactionsDataSource,
  ensureTestTransactionsEnv,
  InMemoryTransactionsStore,
  makeOracleError,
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

// Loaded dynamically after jest.mock so NotificationsService binds to mockTxDataSource.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { NotificationsService } = require('../../src/notifications/notifications.service') as typeof import('../../src/notifications/notifications.service');

interface TransactionResultContract {
  transactionId: number;
  mandateId: number;
  amount: string | number;
  feeAmount: string | number;
  totalDebited: string | number;
  status: TransactionStatus;
  responseCode: string | null;
  failureReason: string | null;
  retryCount: number;
  idempotencyKey: string;
  executedAt: string | Date;
}

interface TransactionsServiceContract {
  executeMandateDebit(input: {
    mandateId: number;
    idempotencyKey: string;
  }): Promise<TransactionResultContract>;
  retryTransaction(transactionId: number): Promise<TransactionResultContract>;
  processRetryQueue(): Promise<{
    processedCount: number;
    succeededCount: number;
    failedCount: number;
    requeuedCount: number;
  }>;
}

function loadTransactionsServiceInstance(): TransactionsServiceContract {
  const resolved = path.resolve(__dirname, '../../src/transactions/transactions.service');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require(resolved) as {
    TransactionsService: new () => TransactionsServiceContract;
  };
  return new mod.TransactionsService();
}

describe('MOD-06/07 Transactions, Direct Debit Engine & Retry Queue — Unit Tests (Jest)', () => {
  let fixtures: ReturnType<InMemoryTransactionsStore['seedDefaults']>;

  beforeEach(() => {
    ensureTestTransactionsEnv();
    mockDirectApiClient.reset();
    fixtures = txStore.seedDefaults();
    txStore.events = [];
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // =========================================================================
  // Suite 1 & 2: Core Direct Debit Engine (executeMandateDebit)
  // =========================================================================
  describe('Core Direct Debit Engine (executeMandateDebit)', () => {
    it('TC-TX-01: executes debit for Spotify (54990.00 + 1500.00) with sufficient balance -> SUCCESS & 8443510.00 balance', async () => {
      const service = loadTransactionsServiceInstance();

      const res = await service.executeMandateDebit({
        mandateId: fixtures.dimasSpotifyMandate.mandateId,
        idempotencyKey: 'subsync-m1-2026-12',
      });

      expect(res.status).toBe('SUCCESS');
      expect(Money.toFixed2(res.amount)).toBe('54990.00');
      expect(Money.toFixed2(res.feeAmount)).toBe('1500.00');
      expect(Money.toFixed2(res.totalDebited)).toBe('56490.00');
      expect(res.responseCode).toBe('200');
      expect(res.retryCount).toBe(0);

      const updatedAcc = txStore.accounts.find(
        (a) => a.accountId === fixtures.dimasAccount.accountId
      );
      expect(Money.toFixed2(updatedAcc!.balance)).toBe('8443510.00');

      expect(mockDirectApiClient.chargeBill).toHaveBeenCalledTimes(1);
      expect(mockDirectApiClient.chargeBill).toHaveBeenCalledWith(
        fixtures.spotifyBiller.endpointUrl,
        expect.objectContaining({
          idempotencyKey: 'subsync-m1-2026-12',
          customerRefNumber: 'dimas.aditya@gmail.com',
          amount: '54990.00',
        })
      );
    });

    it('TC-TX-02: insufficient balance (50000.00 < 56490.00) marks FAILED without calling Direct API or deducting balance', async () => {
      const service = loadTransactionsServiceInstance();

      const res = await service.executeMandateDebit({
        mandateId: fixtures.ratnaLowBalMandate.mandateId,
        idempotencyKey: 'subsync-lowbal-2026-12',
      });

      expect(res.status).toBe('FAILED');
      expect(res.failureReason?.toLowerCase()).toContain('insufficient');
      expect(mockDirectApiClient.chargeBill).not.toHaveBeenCalled();

      const acc = txStore.accounts.find(
        (a) => a.accountId === fixtures.ratnaLowBalAccount.accountId
      );
      expect(Money.toFixed2(acc!.balance)).toBe('50000.00');
    });

    it('TC-TX-03: re-running executeMandateDebit with existing SUCCESS idempotencyKey short-circuits without double-debit', async () => {
      const service = loadTransactionsServiceInstance();
      const txCountBefore = txStore.transactions.length;

      const res = await service.executeMandateDebit({
        mandateId: fixtures.dimasSpotifyMandate.mandateId,
        idempotencyKey: fixtures.dimasSuccessTx.idempotencyKey,
      });

      expect(res.transactionId).toBe(fixtures.dimasSuccessTx.transactionId);
      expect(res.status).toBe('SUCCESS');
      expect(mockDirectApiClient.chargeBill).not.toHaveBeenCalled();
      expect(txStore.transactions).toHaveLength(txCountBefore);

      const acc = txStore.accounts.find(
        (a) => a.accountId === fixtures.dimasAccount.accountId
      );
      expect(Money.toFixed2(acc!.balance)).toBe('8500000.00');
    });

    it('TC-TX-04: Direct API 504 timeout refunds reserved balance and transitions row to RETRY_QUEUE (responseCode=504)', async () => {
      const service = loadTransactionsServiceInstance();
      mockDirectApiClient.setChargeBehavior(async () => {
        throw new ServiceUnavailableError('PARTNER_TIMEOUT', 'Partner Direct API timed out');
      });

      const res = await service.executeMandateDebit({
        mandateId: fixtures.dimasSpotifyMandate.mandateId,
        idempotencyKey: 'subsync-timeout-504',
      });

      expect(res.status).toBe('RETRY_QUEUE');
      expect(res.responseCode).toBe('504');
      expect(res.failureReason).toBeTruthy();

      const acc = txStore.accounts.find(
        (a) => a.accountId === fixtures.dimasAccount.accountId
      );
      expect(Money.toFixed2(acc!.balance)).toBe('8500000.00');

      expect(
        txStore.notifications.some(
          (n) =>
            n.adminId === fixtures.budiOps.adminId &&
            n.category === 'OPERATIONS' &&
            n.eventType === 'RETRY_QUEUE_ALERT'
        )
      ).toBe(true);
    });

    it('TC-TX-09: existing PENDING idempotencyKey rejects with 409 TRANSACTION_IN_PROGRESS', async () => {
      const service = loadTransactionsServiceInstance();
      txStore.saveTransaction({
        mandateId: fixtures.dimasSpotifyMandate.mandateId,
        amount: '54990.00',
        feeAmount: '1500.00',
        totalDebited: '56490.00',
        status: 'PENDING',
        idempotencyKey: 'subsync-inflight-1',
      });

      await expect(
        service.executeMandateDebit({
          mandateId: fixtures.dimasSpotifyMandate.mandateId,
          idempotencyKey: 'subsync-inflight-1',
        })
      ).rejects.toMatchObject({
        statusCode: 409,
        code: 'TRANSACTION_IN_PROGRESS',
      });

      expect(mockDirectApiClient.chargeBill).not.toHaveBeenCalled();
    });

    it('TC-TX-10: DYNAMIC biller invokes inquiryBill before charging and updates mandate.lastDetectedAmount', async () => {
      const service = loadTransactionsServiceInstance();
      mockDirectApiClient.setInquiryBehavior(async () => ({
        amount: '1950000.00',
        customerName: 'RATNA SARI',
        responseCode: '200',
      }));

      const res = await service.executeMandateDebit({
        mandateId: fixtures.ratnaPlnMandate.mandateId,
        idempotencyKey: 'subsync-dyn-pln-1',
      });

      expect(mockDirectApiClient.inquiryBill).toHaveBeenCalledWith(
        fixtures.plnBiller.endpointUrl,
        {
          billerCode: 'PLN_POST',
          customerRefNumber: '512345678901',
        }
      );
      expect(res.status).toBe('SUCCESS');
      expect(Money.toFixed2(res.amount)).toBe('1950000.00');
      expect(Money.toFixed2(res.feeAmount)).toBe('2500.00');
      expect(Money.toFixed2(res.totalDebited)).toBe('1952500.00');

      const acc = txStore.accounts.find(
        (a) => a.accountId === fixtures.ratnaRichAccount.accountId
      );
      expect(Money.toFixed2(acc!.balance)).toBe('3047500.00');

      const mandate = txStore.mandates.find(
        (m) => m.mandateId === fixtures.ratnaPlnMandate.mandateId
      );
      expect(Money.toFixed2(mandate!.lastDetectedAmount)).toBe('1950000.00');
    });

    it('TC-TX-11: exact-balance tie (56490.00 === 56490.00) succeeds while 0.01 short (56489.99) fails', async () => {
      const service = loadTransactionsServiceInstance();

      txStore.saveAccount({
        accountId: fixtures.ratnaLowBalAccount.accountId,
        balance: '56490.00',
      });
      const exactRes = await service.executeMandateDebit({
        mandateId: fixtures.ratnaLowBalMandate.mandateId,
        idempotencyKey: 'subsync-exact-tie',
      });
      expect(exactRes.status).toBe('SUCCESS');
      expect(
        Money.toFixed2(
          txStore.accounts.find((a) => a.accountId === fixtures.ratnaLowBalAccount.accountId)!
            .balance
        )
      ).toBe('0.00');

      txStore.saveAccount({
        accountId: fixtures.ratnaLowBalAccount.accountId,
        balance: '56489.99',
      });
      const shortRes = await service.executeMandateDebit({
        mandateId: fixtures.ratnaLowBalMandate.mandateId,
        idempotencyKey: 'subsync-one-sen-short',
      });
      expect(shortRes.status).toBe('FAILED');
      expect(
        Money.toFixed2(
          txStore.accounts.find((a) => a.accountId === fixtures.ratnaLowBalAccount.accountId)!
            .balance
        )
      ).toBe('56489.99');
    });

    it('TC-TX-12: rejects PAUSED, unverified biometric, or nonexistent mandates without calling Direct API', async () => {
      const service = loadTransactionsServiceInstance();

      await expect(
        service.executeMandateDebit({
          mandateId: 999999,
          idempotencyKey: 'subsync-missing-mandate',
        })
      ).rejects.toThrow();

      await expect(
        service.executeMandateDebit({
          mandateId: fixtures.dimasPausedMandate.mandateId,
          idempotencyKey: 'subsync-paused-mandate',
        })
      ).rejects.toThrow();

      await expect(
        service.executeMandateDebit({
          mandateId: fixtures.dimasUnverifiedMandate.mandateId,
          idempotencyKey: 'subsync-unverified-mandate',
        })
      ).rejects.toThrow();

      expect(mockDirectApiClient.chargeBill).not.toHaveBeenCalled();
    });

    it('TC-TX-13: aborts safely when biller is MAINTENANCE without debiting account or calling chargeBill', async () => {
      const service = loadTransactionsServiceInstance();

      await expect(
        service.executeMandateDebit({
          mandateId: fixtures.dimasMaintMandate.mandateId,
          idempotencyKey: 'subsync-maint-biller',
        })
      ).rejects.toThrow();

      expect(mockDirectApiClient.chargeBill).not.toHaveBeenCalled();
      expect(
        Money.toFixed2(
          txStore.accounts.find((a) => a.accountId === fixtures.dimasAccount.accountId)!.balance
        )
      ).toBe('8500000.00');
    });

    it('TC-TX-14: DORMANT account triggers safe FAILED record and preserves dormant balance', async () => {
      const service = loadTransactionsServiceInstance();

      const res = await service.executeMandateDebit({
        mandateId: fixtures.dimasDormantMandate.mandateId,
        idempotencyKey: 'subsync-dormant-acct',
      });

      expect(res.status).toBe('FAILED');
      expect(mockDirectApiClient.chargeBill).not.toHaveBeenCalled();
      expect(
        Money.toFixed2(
          txStore.accounts.find((a) => a.accountId === fixtures.dimasDormantAccount.accountId)!
            .balance
        )
      ).toBe('1000000.00');
    });

    it('TC-TX-15: Direct API 4xx rejection refunds balance, marks FAILED (400), and sends DEBIT_FAILED alert', async () => {
      const service = loadTransactionsServiceInstance();
      mockDirectApiClient.setChargeBehavior(async () => {
        throw new AppError(400, 'PARTNER_CHARGE_REJECTED', 'Invalid subscriber number');
      });

      const res = await service.executeMandateDebit({
        mandateId: fixtures.dimasSpotifyMandate.mandateId,
        idempotencyKey: 'subsync-partner-400',
      });

      expect(res.status).toBe('FAILED');
      expect(res.responseCode).toBe('400');
      expect(
        Money.toFixed2(
          txStore.accounts.find((a) => a.accountId === fixtures.dimasAccount.accountId)!.balance
        )
      ).toBe('8500000.00');

      expect(
        txStore.notifications.some(
          (n) =>
            n.userId === fixtures.dimas.userId &&
            n.category === 'TRANSACTION' &&
            n.eventType === 'DEBIT_FAILED'
        )
      ).toBe(true);
    });

    it('TC-TX-16: PARTNER_UNAVAILABLE queues RETRY_QUEUE and notifies active ADMIN_OPS only (excludes SUSPENDED & ADMIN_BIZ)', async () => {
      const service = loadTransactionsServiceInstance();
      mockDirectApiClient.setChargeBehavior(async () => {
        throw new ServiceUnavailableError('PARTNER_UNAVAILABLE', 'Upstream 503');
      });

      const res = await service.executeMandateDebit({
        mandateId: fixtures.dimasSpotifyMandate.mandateId,
        idempotencyKey: 'subsync-partner-503',
      });

      expect(res.status).toBe('RETRY_QUEUE');
      expect(
        txStore.notifications.some(
          (n) =>
            n.adminId === fixtures.budiOps.adminId &&
            n.eventType === 'RETRY_QUEUE_ALERT'
        )
      ).toBe(true);
      expect(
        txStore.notifications.some((n) => n.adminId === fixtures.suspendedOps.adminId)
      ).toBe(false);
      expect(
        txStore.notifications.some((n) => n.adminId === fixtures.sariBiz.adminId)
      ).toBe(false);
    });

    it('TC-TX-17: non-blocking notification dispatch ensures settled SUCCESS debit stays committed even if NotificationsService throws', async () => {
      const service = loadTransactionsServiceInstance();
      jest
        .spyOn(NotificationsService.prototype, 'send')
        .mockRejectedValue(new Error('Notification queue unavailable'));

      const res = await service.executeMandateDebit({
        mandateId: fixtures.dimasSpotifyMandate.mandateId,
        idempotencyKey: 'subsync-ntf-fail-safe',
      });

      expect(res.status).toBe('SUCCESS');
      expect(
        Money.toFixed2(
          txStore.accounts.find((a) => a.accountId === fixtures.dimasAccount.accountId)!.balance
        )
      ).toBe('8443510.00');
    });

    it('TC-TX-18: MAX_RETRY_COUNT = 3 transitions failing retry to terminal FAILED and blocks further retries', async () => {
      const service = loadTransactionsServiceInstance();
      fixtures.ratnaRetryTx.retryCount = 2;
      txStore.saveTransaction(fixtures.ratnaRetryTx);

      mockDirectApiClient.setChargeBehavior(async () => {
        throw new ServiceUnavailableError('PARTNER_TIMEOUT', 'Still timing out');
      });

      const attempt3 = await service.retryTransaction(fixtures.ratnaRetryTx.transactionId);
      expect(attempt3.retryCount).toBe(3);
      expect(attempt3.status).toBe('FAILED');
      expect(attempt3.failureReason?.toLowerCase()).toContain('max retry');
      expect(
        Money.toFixed2(
          txStore.accounts.find((a) => a.accountId === fixtures.ratnaRichAccount.accountId)!.balance
        )
      ).toBe('5000000.00');

      await expect(service.retryTransaction(fixtures.ratnaRetryTx.transactionId)).rejects.toMatchObject({
        statusCode: expect.any(Number),
      });
    });
  });

  // =========================================================================
  // Suite 3: DirectApiClient, Locking Order & Decimal Precision
  // =========================================================================
  describe('DirectApiClient, Two-Phase Locking & Decimal Precision', () => {
    it('TC-TX-19: retrying RETRY_QUEUE transaction reuses exact original idempotencyKey', async () => {
      const service = loadTransactionsServiceInstance();

      const res = await service.retryTransaction(fixtures.ratnaRetryTx.transactionId);

      expect(res.status).toBe('SUCCESS');
      expect(res.retryCount).toBe(2);
      expect(mockDirectApiClient.chargeBill).toHaveBeenCalledWith(
        fixtures.plnBiller.endpointUrl,
        expect.objectContaining({
          idempotencyKey: 'seed-subsync-m3-2026-11',
        })
      );
    });

    it('TC-TX-20: Phase A commits pessimistic_write lock strictly BEFORE Phase B calls directApiClient.chargeBill', async () => {
      const service = loadTransactionsServiceInstance();
      txStore.events = [];

      await service.executeMandateDebit({
        mandateId: fixtures.dimasSpotifyMandate.mandateId,
        idempotencyKey: 'subsync-phase-order',
      });

      const startIdx = txStore.events.indexOf('queryRunner.startTransaction');
      const lockIdx = txStore.events.indexOf('setLock:pessimistic_write');
      const commitIdx = txStore.events.indexOf('queryRunner.commitTransaction');
      const chargeIdx = txStore.events.indexOf('directApi.chargeBill');

      expect(startIdx).toBeGreaterThanOrEqual(0);
      expect(lockIdx).toBeGreaterThan(startIdx);
      expect(commitIdx).toBeGreaterThan(lockIdx);
      expect(chargeIdx).toBeGreaterThan(commitIdx);
    });

    it('TC-TX-21: live lib/direct-api-client.ts sends Idempotency-Key header and maps 504/400/500 Axios errors', async () => {
      const actualModule = jest.requireActual<typeof import('../../lib/direct-api-client')>(
        path.resolve(__dirname, '../../lib/direct-api-client')
      );
      const client = actualModule.directApiClient;

      try {
        process.env.DIRECT_API_MOCK_MODE = 'false';

        const postSpy = jest.spyOn(axios, 'post').mockResolvedValueOnce({
          status: 200,
          data: { responseCode: '200', partnerRef: 'LIVE-REF-1' },
        } as unknown as Awaited<ReturnType<typeof axios.post>>);

        const ok = await client.chargeBill('https://partner.example/charge', {
          idempotencyKey: 'idem-live-1',
          customerRefNumber: 'cust-01',
          amount: '54990.00',
        });
        expect(ok).toEqual({ responseCode: '200', partnerRef: 'LIVE-REF-1' });
        expect(postSpy.mock.calls[0][2]).toMatchObject({
          headers: expect.objectContaining({ 'Idempotency-Key': 'idem-live-1' }),
        });

        const timeoutErr = Object.assign(new Error('timeout of 5000ms exceeded'), {
          isAxiosError: true,
          code: 'ECONNABORTED',
          response: { status: 504 },
        });
        postSpy.mockRejectedValueOnce(timeoutErr);
        await expect(
          client.chargeBill('https://partner.example/charge', {
            idempotencyKey: 'idem-live-2',
            customerRefNumber: 'cust-01',
            amount: '54990.00',
          })
        ).rejects.toMatchObject({ statusCode: 503, code: 'PARTNER_TIMEOUT' });

        const clientErr = Object.assign(new Error('Bad Request'), {
          isAxiosError: true,
          response: { status: 400 },
        });
        postSpy.mockRejectedValueOnce(clientErr);
        await expect(
          client.chargeBill('https://partner.example/charge', {
            idempotencyKey: 'idem-live-3',
            customerRefNumber: 'cust-01',
            amount: '54990.00',
          })
        ).rejects.toMatchObject({ statusCode: 400, code: 'PARTNER_CHARGE_REJECTED' });

        const serverErr = Object.assign(new Error('Server Error'), {
          isAxiosError: true,
          response: { status: 500 },
        });
        postSpy.mockRejectedValueOnce(serverErr);
        await expect(
          client.chargeBill('https://partner.example/charge', {
            idempotencyKey: 'idem-live-4',
            customerRefNumber: 'cust-01',
            amount: '54990.00',
          })
        ).rejects.toMatchObject({ statusCode: 503, code: 'PARTNER_UNAVAILABLE' });
      } finally {
        process.env.DIRECT_API_MOCK_MODE = 'true';
      }
    });

    it('TC-TX-22: preserves decimal.js precision on fractional totals (33333.33 + 1666.67) and remaining balance', async () => {
      const service = loadTransactionsServiceInstance();
      const fracBiller = txStore.insertBiller({
        billerCode: 'FRAC_SAAS',
        displayName: 'Frac SaaS',
        category: 'SAAS',
        billingNature: 'FIXED',
        fixedAmount: '33333.33',
        bniFee: '1666.67',
        endpointUrl: 'https://mock.bni.internal/frac',
        status: 'ACTIVE',
      });
      const fracAcc = txStore.saveAccount({
        userId: fixtures.dimas.userId,
        accountNumber: '0999888777',
        balance: '100000.01',
        status: 'ACTIVE',
      });
      const fracMandate = txStore.saveMandate({
        userId: fixtures.dimas.userId,
        accountId: fracAcc.accountId,
        billerId: fracBiller.billerId,
        customerRefNumber: 'frac-user',
        billingCycleDay: 5,
        status: 'ACTIVE',
      });

      const res = await service.executeMandateDebit({
        mandateId: fracMandate.mandateId,
        idempotencyKey: 'subsync-frac-precision',
      });

      expect(res.status).toBe('SUCCESS');
      expect(Money.toFixed2(res.totalDebited)).toBe('35000.00');
      expect(
        Money.toFixed2(txStore.accounts.find((a) => a.accountId === fracAcc.accountId)!.balance)
      ).toBe('65000.01');
    });

    it('TC-TX-23: concurrent lock contention (ORA-00054) rolls back Phase A cleanly without calling partner API', async () => {
      const service = loadTransactionsServiceInstance();
      txStore.nextLockError = makeOracleError(54, 'resource busy and acquire with NOWAIT specified');

      await expect(
        service.executeMandateDebit({
          mandateId: fixtures.dimasSpotifyMandate.mandateId,
          idempotencyKey: 'subsync-lock-busy',
        })
      ).rejects.toThrow(/ORA-00054/);

      expect(txStore.events).toContain('queryRunner.rollbackTransaction');
      expect(mockDirectApiClient.chargeBill).not.toHaveBeenCalled();
      expect(
        Money.toFixed2(
          txStore.accounts.find((a) => a.accountId === fixtures.dimasAccount.accountId)!.balance
        )
      ).toBe('8500000.00');
    });

    it('TC-TX-24: excludes merchantFee from customer totalDebited (only amount + bniFee charged)', async () => {
      const service = loadTransactionsServiceInstance();

      const res = await service.executeMandateDebit({
        mandateId: fixtures.dimasSpotifyMandate.mandateId,
        idempotencyKey: 'subsync-no-merchant-fee',
      });

      // Spotify fixedAmount=54990.00, bniFee=1500.00, merchantFee=500.00 -> totalDebited must be 56490.00 (not 56990.00)
      expect(Money.toFixed2(res.feeAmount)).toBe('1500.00');
      expect(Money.toFixed2(res.totalDebited)).toBe('56490.00');
    });

    it('TC-TX-25: retrying RETRY_QUEUE transaction fails pre-debit adequacy if account balance dropped below totalDebited', async () => {
      const service = loadTransactionsServiceInstance();
      txStore.saveAccount({
        accountId: fixtures.ratnaRichAccount.accountId,
        balance: '100000.00',
      });

      const res = await service.retryTransaction(fixtures.ratnaRetryTx.transactionId);

      expect(res.status).toBe('FAILED');
      expect(res.retryCount).toBe(2);
      expect(res.failureReason?.toLowerCase()).toContain('insufficient');
      expect(mockDirectApiClient.chargeBill).not.toHaveBeenCalled();
      expect(
        Money.toFixed2(
          txStore.accounts.find((a) => a.accountId === fixtures.ratnaRichAccount.accountId)!.balance
        )
      ).toBe('100000.00');
    });
  });

  // =========================================================================
  // Suite 8: Oracle Constraint Mappings, Security & Postman Parity
  // =========================================================================
  describe('Oracle Constraints, Error Envelope Security & Postman Parity', () => {
    it('TC-TX-55: Oracle ORA-00001 on duplicate IDEMPOTENCY_KEY maps to 409 CONFLICT in errorHandler', () => {
      let caught: Error | undefined;
      try {
        txStore.saveTransaction({
          mandateId: fixtures.dimasSpotifyMandate.mandateId,
          amount: '54990.00',
          feeAmount: '1500.00',
          totalDebited: '56490.00',
          status: 'PENDING',
          idempotencyKey: fixtures.dimasSuccessTx.idempotencyKey,
        });
      } catch (err) {
        caught = err as Error;
      }

      expect(caught).toBeDefined();
      expect(caught!.message).toContain('ORA-00001');

      const jsonMock = jest.fn();
      const statusMock = jest.fn(() => ({ json: jsonMock }));
      const req = { requestId: 'req-tx-001', method: 'POST', originalUrl: '/test' } as unknown as Request;
      const res = { status: statusMock } as unknown as Response;

      errorHandler(caught!, req, res, jest.fn());
      expect(statusMock).toHaveBeenCalledWith(409);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          error: expect.objectContaining({ code: 'CONFLICT', requestId: 'req-tx-001' }),
        })
      );
    });

    it('TC-TX-56: Oracle ORA-02290 check constraints (chk_tx_status & chk_accounts_balance >= 0) map to 400 CONSTRAINT_VIOLATION', () => {
      const checkErrors: Error[] = [];
      try {
        txStore.saveTransaction({
          mandateId: fixtures.dimasSpotifyMandate.mandateId,
          amount: '10000.00',
          feeAmount: '0.00',
          totalDebited: '10000.00',
          status: 'CANCELLED' as TransactionStatus,
          idempotencyKey: 'bad-status-key',
        });
      } catch (err) {
        checkErrors.push(err as Error);
      }

      try {
        txStore.saveAccount({
          accountId: fixtures.dimasAccount.accountId,
          balance: '-0.01',
        });
      } catch (err) {
        checkErrors.push(err as Error);
      }

      expect(checkErrors).toHaveLength(2);
      for (const err of checkErrors) {
        expect(err.message).toContain('ORA-02290');
        const jsonMock = jest.fn();
        const statusMock = jest.fn(() => ({ json: jsonMock }));
        const req = { requestId: 'req-tx-2290', method: 'POST', originalUrl: '/test' } as unknown as Request;
        const res = { status: statusMock } as unknown as Response;

        errorHandler(err, req, res, jest.fn());
        expect(statusMock).toHaveBeenCalledWith(400);
        expect(jsonMock).toHaveBeenCalledWith(
          expect.objectContaining({
            success: false,
            error: expect.objectContaining({ code: 'CONSTRAINT_VIOLATION' }),
          })
        );
      }
    });

    it('TC-TX-57: Oracle ORA-02291 fk_tx_mandate maps to 400 FOREIGN_KEY_VIOLATION and ORA-00054 maps to 409 RESOURCE_BUSY', () => {
      let fkErr: Error | undefined;
      try {
        txStore.saveTransaction({
          mandateId: 999999,
          amount: '10000.00',
          feeAmount: '0.00',
          totalDebited: '10000.00',
          status: 'PENDING',
          idempotencyKey: 'bad-fk-key',
        });
      } catch (err) {
        fkErr = err as Error;
      }

      expect(fkErr).toBeDefined();
      expect(fkErr!.message).toContain('ORA-02291');

      const fkJson = jest.fn();
      errorHandler(
        fkErr!,
        { requestId: 'req-tx-2291', method: 'POST', originalUrl: '/test' } as unknown as Request,
        { status: jest.fn(() => ({ json: fkJson })) } as unknown as Response,
        jest.fn()
      );
      expect(fkJson.mock.calls[0][0].error.code).toBe('FOREIGN_KEY_VIOLATION');

      const busyErr = makeOracleError(54, 'resource busy');
      const busyJson = jest.fn();
      const busyStatus = jest.fn(() => ({ json: busyJson }));
      errorHandler(
        busyErr,
        { requestId: 'req-tx-054', method: 'POST', originalUrl: '/test' } as unknown as Request,
        { status: busyStatus } as unknown as Response,
        jest.fn()
      );
      expect(busyStatus).toHaveBeenCalledWith(409);
      expect(busyJson.mock.calls[0][0].error.code).toBe('RESOURCE_BUSY');
    });

    it('TC-TX-59 (unit): errorHandler never leaks SQL or passwordHash details on DB error', () => {
      const dbErr = Object.assign(new Error('ORA-00942 SELECT passwordHash FROM USERS'), {
        errorNum: 942,
      });
      const jsonMock = jest.fn();
      const statusMock = jest.fn(() => ({ json: jsonMock }));
      errorHandler(
        dbErr,
        { requestId: 'req-tx-sec', method: 'GET', originalUrl: '/test' } as unknown as Request,
        { status: statusMock } as unknown as Response,
        jest.fn()
      );

      expect(statusMock).toHaveBeenCalledWith(500);
      const serialized = JSON.stringify(jsonMock.mock.calls[0][0]);
      expect(serialized).not.toContain('passwordHash');
      expect(serialized).not.toContain('SELECT ');
    });

    it('TC-TX-60: Test env guards active and Postman Transactions folder has all 7 requests with zero secrets', () => {
      expect(process.env.SCHEDULER_ENABLED).toBe('false');
      expect(process.env.DIRECT_API_MOCK_MODE).toBe('true');
      expect(process.env.EXPO_PUSH_ENABLED).toBe('false');
      expect(process.env.TZ).toBe('Asia/Jakarta');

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

      const txFolder = col.item.find((f) => f.name.toLowerCase() === 'transactions');
      expect(txFolder).toBeDefined();
      expect(txFolder!.item).toBeDefined();
      expect(txFolder!.item!.length).toBeGreaterThanOrEqual(7);

      const serialized = JSON.stringify(txFolder);
      expect(serialized).not.toContain('Bearer eyJ');
      for (const reqItem of txFolder!.item!) {
        expect(reqItem.event && reqItem.event.length).toBeGreaterThan(0);
      }

      const envKeys = new Set(env.values.map((v) => v.key));
      expect(envKeys.has('transactionId')).toBe(true);
      expect(envKeys.has('cifNumber')).toBe(true);
      expect(envKeys.has('accountNumber')).toBe(true);
    });

    it('BE-10, BE-06 & KI #17 (unit): sets referenceNumber/failureCode, clears priceHike on SUCCESS, and allows re-run after FAILED', async () => {
      const service = loadTransactionsServiceInstance();

      // 1. Insufficient balance -> failureCode = INSUFFICIENT_BALANCE & metadata has failureCode
      const lowBalResult = await service.executeMandateDebit({
        mandateId: fixtures.ratnaLowBalMandate.mandateId,
        idempotencyKey: 'unit-fail-lowbal-1',
      });
      expect(lowBalResult.status).toBe('FAILED');
      expect((lowBalResult as unknown as Record<string, unknown>).failureCode).toBe(
        'INSUFFICIENT_BALANCE'
      );
      expect((lowBalResult as unknown as Record<string, unknown>).referenceNumber).toMatch(
        /^SPOTIFY-PREM-\d{8}-\d{4,}$/
      );
      const failNotif = txStore.notifications.find((n) => n.eventType === 'DEBIT_FAILED');
      expect(JSON.parse(failNotif?.metadataJson || '{}').failureCode).toBe('INSUFFICIENT_BALANCE');

      // 2. KNOWN-ISSUES #17: Top up account and re-run SAME idempotencyKey -> retries cleanly and succeeds with failureCode=null
      txStore.saveAccount({
        accountId: fixtures.ratnaLowBalAccount.accountId,
        balance: '5000000.00',
      });
      const rerunOk = await service.executeMandateDebit({
        mandateId: fixtures.ratnaLowBalMandate.mandateId,
        idempotencyKey: 'unit-fail-lowbal-1',
      });
      expect(rerunOk.status).toBe('SUCCESS');
      expect((rerunOk as unknown as Record<string, unknown>).failureCode).toBeNull();
      expect(rerunOk.retryCount).toBe(1);

      // 3. BE-06: Successful debit clears priceHikeAmount & priceHikeDetectedAt on mandate
      txStore.saveMandate({
        mandateId: fixtures.dimasSpotifyMandate.mandateId,
        lastDetectedAmount: '40000.00',
        priceHikeAmount: '54990.00',
        priceHikeDetectedAt: new Date('2026-12-10T03:00:00.000Z'),
      });
      await service.executeMandateDebit({
        mandateId: fixtures.dimasSpotifyMandate.mandateId,
        idempotencyKey: 'unit-clear-hike-1',
      });
      const updatedMandate = txStore.mandates.find(
        (m) => m.mandateId === fixtures.dimasSpotifyMandate.mandateId
      )!;
      expect(updatedMandate.priceHikeAmount).toBeNull();
      expect(updatedMandate.priceHikeDetectedAt).toBeNull();

      // 4. PARTNER_TIMEOUT -> RETRY_QUEUE with PARTNER_TIMEOUT, then MAX_RETRY_EXCEEDED on 3rd retry
      mockDirectApiClient.setChargeBehavior(async () => {
        throw new ServiceUnavailableError('PARTNER_TIMEOUT', 'Timed out');
      });
      const queued = await service.executeMandateDebit({
        mandateId: fixtures.dimasNetflixMandate.mandateId,
        idempotencyKey: 'unit-timeout-maxretry',
      });
      expect(queued.status).toBe('RETRY_QUEUE');
      expect((queued as unknown as Record<string, unknown>).failureCode).toBe('PARTNER_TIMEOUT');
      txStore.saveTransaction({ transactionId: queued.transactionId, retryCount: 2 });
      const maxed = await service.retryTransaction(queued.transactionId);
      expect(maxed.status).toBe('FAILED');
      expect((maxed as unknown as Record<string, unknown>).failureCode).toBe('MAX_RETRY_EXCEEDED');

      // 5. Pure referenceNumber formatter check
      expect(formatReferenceNumber('PLN_POST', 42, '2026-11-20T05:15:00.000+07:00')).toBe(
        'PLN-POST-20261120-0042'
      );
    });

    it('KI #18 (unit): emits Indonesian DEBIT_SUCCESS and DEBIT_FAILED customer notifications with billerName and zero-debit reassurance', async () => {
      const service = loadTransactionsServiceInstance();

      // DEBIT_FAILED: INSUFFICIENT_BALANCE
      await service.executeMandateDebit({
        mandateId: fixtures.ratnaLowBalMandate.mandateId,
        idempotencyKey: 'ki18-fail-lowbal',
      });
      const lowBalNotif = txStore.notifications[txStore.notifications.length - 1];
      expect(lowBalNotif.eventType).toBe('DEBIT_FAILED');
      expect(lowBalNotif.title).toBe('Spotify Premium gagal didebet');
      expect(lowBalNotif.body).toBe('Saldo tidak cukup. Tidak ada dana yang terpotong.');
      expect(JSON.parse(lowBalNotif.metadataJson || '{}').billerName).toBe('Spotify Premium');

      // DEBIT_FAILED: PARTNER_REJECTED
      mockDirectApiClient.setChargeBehavior(async () => {
        throw new AppError(400, 'PARTNER_CHARGE_REJECTED', 'Rejected by partner');
      });
      await service.executeMandateDebit({
        mandateId: fixtures.dimasSpotifyMandate.mandateId,
        idempotencyKey: 'ki18-fail-rejected',
      });
      const rejectedNotif = txStore.notifications[txStore.notifications.length - 1];
      expect(rejectedNotif.title).toBe('Spotify Premium gagal didebet');
      expect(rejectedNotif.body).toBe('Tagihan ditolak oleh mitra. Tidak ada dana yang terpotong.');

      // DEBIT_FAILED: MAX_RETRY_EXCEEDED
      mockDirectApiClient.setChargeBehavior(async () => {
        throw new ServiceUnavailableError('PARTNER_TIMEOUT', 'Timed out');
      });
      const queued = await service.executeMandateDebit({
        mandateId: fixtures.dimasNetflixMandate.mandateId,
        idempotencyKey: 'ki18-fail-maxretry',
      });
      txStore.saveTransaction({ transactionId: queued.transactionId, retryCount: 2 });
      await service.retryTransaction(queued.transactionId);
      const maxRetryNotif = txStore.notifications[txStore.notifications.length - 1];
      expect(maxRetryNotif.title).toBe('Netflix Standard gagal didebet');
      expect(maxRetryNotif.body).toBe(
        'Percobaan ulang sudah mencapai batas. Tidak ada dana yang terpotong.'
      );
      expect(JSON.parse(maxRetryNotif.metadataJson || '{}').billerName).toBe('Netflix Standard');

      // DEBIT_SUCCESS
      mockDirectApiClient.reset();
      await service.executeMandateDebit({
        mandateId: fixtures.dimasSpotifyMandate.mandateId,
        idempotencyKey: 'ki18-success-spotify',
      });
      const successNotif = txStore.notifications[txStore.notifications.length - 1];
      expect(successNotif.eventType).toBe('DEBIT_SUCCESS');
      expect(successNotif.title).toBe('Spotify Premium berhasil didebet');
      expect(successNotif.body).toBe(
        'Pembayaran bulan ini berhasil. Struk tersedia di aplikasi.'
      );
      expect(JSON.parse(successNotif.metadataJson || '{}').billerName).toBe('Spotify Premium');
    });
  });
});
