import fs from 'fs';
import path from 'path';
import { Request, Response } from 'express';
import { formatMandateNumber } from '../../lib/formatters';
import { Decimal, Money } from '../../lib/money';
import { errorHandler } from '../../lib/middleware/error-handler';
import { decimalTransformer, oracleBooleanTransformer } from '../../lib/oracle-transformers';
import { MandateStatus, SubscriptionMandateEntity } from '../../src/subscriptions/subscriptions.model';
import {
  ensureTestAuthEnv,
  GeneratedKeyPair,
  generateEcKeyPair,
  generateRsaKeyPair,
  signBiometricChallenge,
} from '../helpers/auth-test-helpers';
import {
  createMockSubscriptionsDataSource,
  InMemorySubscriptionsStore,
} from '../helpers/subscriptions-test-helpers';

ensureTestAuthEnv();

const subsStore = new InMemorySubscriptionsStore();
const mockSubsDataSource = createMockSubscriptionsDataSource(subsStore);

jest.mock('../../db/data-source', () => ({
  AppDataSource: mockSubsDataSource,
  initializeDatabase: jest.fn(async () => mockSubsDataSource),
  closeDatabase: jest.fn(async () => undefined),
  checkDatabaseHealth: jest.fn(async () => 'connected'),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { AuthService } = require('../../src/auth/auth.service') as typeof import('../../src/auth/auth.service');

interface SubscriptionsServiceContract {
  registerMandate(
    userId: number,
    dto: {
      accountId: number;
      billerId: number;
      customerRefNumber: string;
      billingCycleDay: number;
      biometricAuth: {
        deviceId: string;
        challenge: string;
        signature: string;
      };
    }
  ): Promise<Record<string, unknown>>;
  listMandates(
    userId: number,
    query?: { status?: MandateStatus; category?: string }
  ): Promise<Array<Record<string, unknown>>>;
  getCalendar(
    userId: number,
    month?: string
  ): Promise<{
    month: string;
    currency: string;
    totalEstimatedCommitment: string;
    totalEstimatedFees: string;
    totalEstimatedWithFees: string;
    activeCount: number;
    items: Array<{
      mandateId: number;
      billerId: number;
      billerCode: string;
      displayName: string;
      category: string;
      billingNature: string;
      billingCycleDay: number;
      effectiveDueDate: string;
      estimatedAmount: string;
      bniFee: string;
      estimatedTotal: string;
      status: MandateStatus;
    }>;
  }>;
  getMandateDetail(userId: number, mandateId: number): Promise<Record<string, unknown>>;
  updateMandateStatus(
    userId: number,
    mandateId: number,
    dto: { status: MandateStatus; reason?: string }
  ): Promise<Record<string, unknown>>;
}

function loadSubscriptionsServiceInstance(): SubscriptionsServiceContract {
  const resolved = path.resolve(__dirname, '../../src/subscriptions/subscriptions.service');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require(resolved) as {
    SubscriptionsService: new () => SubscriptionsServiceContract;
  };
  return new mod.SubscriptionsService();
}

describe('MOD-04 Subscriptions & Biometric Mandate Hub — Unit Tests (Jest)', () => {
  let rsaKeyPair: GeneratedKeyPair;
  let rsaWrongKeyPair: GeneratedKeyPair;
  let ecKeyPair: GeneratedKeyPair;
  let fixtures: ReturnType<InMemorySubscriptionsStore['seedDefaults']>;
  const authService = new AuthService();

  beforeAll(() => {
    rsaKeyPair = generateRsaKeyPair();
    rsaWrongKeyPair = generateRsaKeyPair();
    ecKeyPair = generateEcKeyPair();
  });

  beforeEach(() => {
    ensureTestAuthEnv();
    fixtures = subsStore.seedDefaults(rsaKeyPair, ecKeyPair);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  // =========================================================================
  // Suite 1: Biometric Mandate Registration Business Rules
  // =========================================================================
  describe('Suite 1: Mandate Registration Rules (registerMandate)', () => {
    it('TC-MND-01 (unit): registers mandate with RSA-2048 & ECDSA P-256 signature, saves 64-char SHA-256 biometricToken, and omits raw token from DTO', async () => {
      const service = loadSubscriptionsServiceInstance();

      const chRsa = await authService.issueBiometricChallenge(
        fixtures.users.dimas.userId,
        'device-rsa-dimas-001'
      );
      const sigRsa = signBiometricChallenge(chRsa.challenge, rsaKeyPair.privateKeyPem);

      const createdFixed = await service.registerMandate(fixtures.users.dimas.userId, {
        accountId: fixtures.accounts.dimasActiveAcc.accountId,
        billerId: fixtures.billers.notionSaas.billerId,
        customerRefNumber: 'dimas-new-ws',
        billingCycleDay: 15,
        biometricAuth: {
          deviceId: 'device-rsa-dimas-001',
          challenge: chRsa.challenge,
          signature: sigRsa,
        },
      });

      expect(createdFixed).toMatchObject({
        mandateId: expect.any(Number),
        accountId: fixtures.accounts.dimasActiveAcc.accountId,
        billerId: fixtures.billers.notionSaas.billerId,
        customerRefNumber: 'dimas-new-ws',
        billingCycleDay: 15,
        isBiometricVerified: true,
        status: 'ACTIVE',
        lastDetectedAmount: '150000.00',
        bniFee: '1500.00',
        estimatedTotal: '151500.00',
      });
      expect(createdFixed.biometricToken).toBeUndefined();
      expect(createdFixed.signature).toBeUndefined();

      const dbFixed = subsStore.mandates.find(
        (m) => m.mandateId === (createdFixed.mandateId as number)
      );
      expect(dbFixed).toBeDefined();
      expect(dbFixed!.biometricToken).toMatch(/^[0-9a-f]{64}$/);
      expect(dbFixed!.isBiometricVerified).toBe(true);

      const chEc = await authService.issueBiometricChallenge(
        fixtures.users.dimas.userId,
        'device-ec-dimas-001'
      );
      const sigEc = signBiometricChallenge(chEc.challenge, ecKeyPair.privateKeyPem);

      const createdDyn = await service.registerMandate(fixtures.users.dimas.userId, {
        accountId: fixtures.accounts.dimasActiveAcc.accountId,
        billerId: fixtures.billers.pln.billerId,
        customerRefNumber: '512345678909',
        billingCycleDay: 20,
        biometricAuth: {
          deviceId: 'device-ec-dimas-001',
          challenge: chEc.challenge,
          signature: sigEc,
        },
      });

      expect(createdDyn.status).toBe('ACTIVE');
      expect(createdDyn.isBiometricVerified).toBe(true);
    });

    it('TC-MND-02 (unit): rejects invalid biometric signature and expired challenge (>120s) without persisting mandate', async () => {
      const service = loadSubscriptionsServiceInstance();
      const countBefore = subsStore.mandates.length;

      const chBadSig = await authService.issueBiometricChallenge(
        fixtures.users.dimas.userId,
        'device-rsa-dimas-001'
      );
      const wrongSig = signBiometricChallenge(chBadSig.challenge, rsaWrongKeyPair.privateKeyPem);

      await expect(
        service.registerMandate(fixtures.users.dimas.userId, {
          accountId: fixtures.accounts.dimasActiveAcc.accountId,
          billerId: fixtures.billers.notionSaas.billerId,
          customerRefNumber: 'bad-sig-ref',
          billingCycleDay: 10,
          biometricAuth: {
            deviceId: 'device-rsa-dimas-001',
            challenge: chBadSig.challenge,
            signature: wrongSig,
          },
        })
      ).rejects.toMatchObject({
        statusCode: 401,
        code: 'INVALID_BIOMETRIC_SIGNATURE',
      });

      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
      jest.setSystemTime(new Date('2026-12-03T10:00:00.000Z'));

      const chExpired = await authService.issueBiometricChallenge(
        fixtures.users.dimas.userId,
        'device-rsa-dimas-001'
      );
      const validSigForExpired = signBiometricChallenge(
        chExpired.challenge,
        rsaKeyPair.privateKeyPem
      );
      jest.advanceTimersByTime(121_000);

      await expect(
        service.registerMandate(fixtures.users.dimas.userId, {
          accountId: fixtures.accounts.dimasActiveAcc.accountId,
          billerId: fixtures.billers.notionSaas.billerId,
          customerRefNumber: 'expired-ch-ref',
          billingCycleDay: 10,
          biometricAuth: {
            deviceId: 'device-rsa-dimas-001',
            challenge: chExpired.challenge,
            signature: validSigForExpired,
          },
        })
      ).rejects.toMatchObject({ statusCode: 401 });

      expect(subsStore.mandates).toHaveLength(countBefore);
    });

    it('TC-MND-03 (unit): rejects MAINTENANCE biller (503 BILLER_IN_MAINTENANCE) before consuming biometric challenge', async () => {
      const service = loadSubscriptionsServiceInstance();
      const ch = await authService.issueBiometricChallenge(
        fixtures.users.dimas.userId,
        'device-rsa-dimas-001'
      );
      const sig = signBiometricChallenge(ch.challenge, rsaKeyPair.privateKeyPem);

      await expect(
        service.registerMandate(fixtures.users.dimas.userId, {
          accountId: fixtures.accounts.dimasActiveAcc.accountId,
          billerId: fixtures.billers.maintBiller.billerId,
          customerRefNumber: 'dimas.aditya@gmail.com',
          billingCycleDay: 10,
          biometricAuth: {
            deviceId: 'device-rsa-dimas-001',
            challenge: ch.challenge,
            signature: sig,
          },
        })
      ).rejects.toMatchObject({
        statusCode: 503,
        code: 'BILLER_IN_MAINTENANCE',
      });

      // Challenge should still be usable for a valid active biller afterwards
      const retrySuccess = await service.registerMandate(fixtures.users.dimas.userId, {
        accountId: fixtures.accounts.dimasActiveAcc.accountId,
        billerId: fixtures.billers.notionSaas.billerId,
        customerRefNumber: 'after-maint-check',
        billingCycleDay: 10,
        biometricAuth: {
          deviceId: 'device-rsa-dimas-001',
          challenge: ch.challenge,
          signature: sig,
        },
      });
      expect(retrySuccess.status).toBe('ACTIVE');
    });

    it('TC-MND-04 & TC-MND-10 (unit): rejects duplicate ACTIVE/PAUSED mandate (409) and reactivates TERMINATED tuple cleanly', async () => {
      const service = loadSubscriptionsServiceInstance();

      const ch1 = await authService.issueBiometricChallenge(
        fixtures.users.dimas.userId,
        'device-rsa-dimas-001'
      );
      await expect(
        service.registerMandate(fixtures.users.dimas.userId, {
          accountId: fixtures.accounts.dimasActiveAcc.accountId,
          billerId: fixtures.billers.spotify.billerId,
          customerRefNumber: 'dimas.aditya@gmail.com',
          billingCycleDay: 25,
          biometricAuth: {
            deviceId: 'device-rsa-dimas-001',
            challenge: ch1.challenge,
            signature: signBiometricChallenge(ch1.challenge, rsaKeyPair.privateKeyPem),
          },
        })
      ).rejects.toMatchObject({
        statusCode: 409,
        code: 'MANDATE_ALREADY_EXISTS',
      });

      // Reactivate TERMINATED tuple (user 1, indihome 4, '123456789012')
      const ch2 = await authService.issueBiometricChallenge(
        fixtures.users.dimas.userId,
        'device-rsa-dimas-001'
      );
      const reactivated = await service.registerMandate(fixtures.users.dimas.userId, {
        accountId: fixtures.accounts.dimasActiveAcc.accountId,
        billerId: fixtures.billers.indihome.billerId,
        customerRefNumber: '123456789012',
        billingCycleDay: 22,
        biometricAuth: {
          deviceId: 'device-rsa-dimas-001',
          challenge: ch2.challenge,
          signature: signBiometricChallenge(ch2.challenge, rsaKeyPair.privateKeyPem),
        },
      });
      expect(reactivated.status).toBe('ACTIVE');
      expect(reactivated.billingCycleDay).toBe(22);
    });

    it('TC-MND-05, TC-MND-11 & TC-MND-12 (unit): validates account ownership/status, biller INACTIVE, and regexValidator', async () => {
      const service = loadSubscriptionsServiceInstance();
      const ch = await authService.issueBiometricChallenge(
        fixtures.users.dimas.userId,
        'device-rsa-dimas-001'
      );
      const bio = {
        deviceId: 'device-rsa-dimas-001',
        challenge: ch.challenge,
        signature: signBiometricChallenge(ch.challenge, rsaKeyPair.privateKeyPem),
      };

      await expect(
        service.registerMandate(fixtures.users.dimas.userId, {
          accountId: fixtures.accounts.ratnaActiveAcc.accountId,
          billerId: fixtures.billers.notionSaas.billerId,
          customerRefNumber: 'foreign-acc',
          billingCycleDay: 10,
          biometricAuth: bio,
        })
      ).rejects.toMatchObject({ statusCode: 404, code: 'ACCOUNT_NOT_FOUND' });

      await expect(
        service.registerMandate(fixtures.users.dimas.userId, {
          accountId: fixtures.accounts.dimasDormantAcc.accountId,
          billerId: fixtures.billers.notionSaas.billerId,
          customerRefNumber: 'dormant-acc',
          billingCycleDay: 10,
          biometricAuth: bio,
        })
      ).rejects.toMatchObject({ statusCode: 422, code: 'ACCOUNT_NOT_ACTIVE' });

      await expect(
        service.registerMandate(fixtures.users.dimas.userId, {
          accountId: fixtures.accounts.dimasActiveAcc.accountId,
          billerId: fixtures.billers.inactiveBiller.billerId,
          customerRefNumber: '12345678',
          billingCycleDay: 10,
          biometricAuth: bio,
        })
      ).rejects.toMatchObject({ statusCode: 400, code: 'BILLER_INACTIVE' });

      await expect(
        service.registerMandate(fixtures.users.dimas.userId, {
          accountId: fixtures.accounts.dimasActiveAcc.accountId,
          billerId: fixtures.billers.pln.billerId,
          customerRefNumber: 'abc',
          billingCycleDay: 10,
          biometricAuth: bio,
        })
      ).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_CUSTOMER_REF' });
    });
  });

  // =========================================================================
  // Suite 3: Calendar Month-End Clamping & Decimal Totals
  // =========================================================================
  describe('Suite 3: Calendar Clamping, Timezone & Decimal Summation', () => {
    it('TC-MND-06, TC-MND-26, TC-MND-27, TC-MND-28 (unit): clamps billingCycleDay 31 across Feb 2026 (28), Leap Feb 2028 (29), Apr 2026 (30), Dec 2026 (31)', async () => {
      const service = loadSubscriptionsServiceInstance();

      const feb26 = await service.getCalendar(fixtures.users.dimas.userId, '2026-02');
      expect(feb26.month).toBe('2026-02');
      expect(feb26.currency).toBe('IDR');
      expect(feb26.activeCount).toBe(2);
      expect(feb26.totalEstimatedCommitment).toBe('240990.00');
      expect(feb26.totalEstimatedFees).toBe('3500.00');
      expect(feb26.totalEstimatedWithFees).toBe('244490.00');
      expect(feb26.items.find((i) => i.billerCode === 'SPOTIFY_PREM')?.effectiveDueDate).toBe(
        '2026-02-25'
      );
      expect(feb26.items.find((i) => i.billerCode === 'NETFLIX_STD')?.effectiveDueDate).toBe(
        '2026-02-28'
      );

      const leap28 = await service.getCalendar(fixtures.users.dimas.userId, '2028-02');
      expect(leap28.items.find((i) => i.billerCode === 'NETFLIX_STD')?.effectiveDueDate).toBe(
        '2028-02-29'
      );

      const apr26 = await service.getCalendar(fixtures.users.dimas.userId, '2026-04');
      expect(apr26.items.find((i) => i.billerCode === 'NETFLIX_STD')?.effectiveDueDate).toBe(
        '2026-04-30'
      );

      const dec26 = await service.getCalendar(fixtures.users.dimas.userId, '2026-12');
      expect(dec26.items.find((i) => i.billerCode === 'NETFLIX_STD')?.effectiveDueDate).toBe(
        '2026-12-31'
      );
    });

    it('TC-MND-29 (unit): defaults month to current Asia/Jakarta (WIB) YYYY-MM across UTC midnight boundary', async () => {
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
      // 2026-11-30 18:00 UTC === 2026-12-01 01:00 WIB
      jest.setSystemTime(new Date('2026-11-30T18:00:00.000Z'));

      const service = loadSubscriptionsServiceInstance();
      const cal = await service.getCalendar(fixtures.users.dimas.userId);
      expect(cal.month).toBe('2026-12');
    });

    it('TC-MND-30, TC-MND-31 & TC-MND-32 (unit): uses lastDetectedAmount for DYNAMIC mandates, excludes PAUSED/TERMINATED, and handles empty user', async () => {
      const service = loadSubscriptionsServiceInstance();

      const ratnaCal = await service.getCalendar(fixtures.users.ratna.userId, '2026-02');
      expect(ratnaCal.activeCount).toBe(1);
      expect(ratnaCal.totalEstimatedCommitment).toBe('1850000.00');
      expect(ratnaCal.totalEstimatedFees).toBe('2500.00');
      expect(ratnaCal.totalEstimatedWithFees).toBe('1852500.00');

      const emptyCal = await service.getCalendar(fixtures.users.emptyUser.userId, '2026-02');
      expect(emptyCal.activeCount).toBe(0);
      expect(emptyCal.totalEstimatedCommitment).toBe('0.00');
      expect(emptyCal.totalEstimatedFees).toBe('0.00');
      expect(emptyCal.totalEstimatedWithFees).toBe('0.00');
      expect(emptyCal.items).toEqual([]);
    });

    it('TC-MND-51: eliminates IEEE-754 float drift across multi-mandate decimal.js sums', async () => {
      fixtures.billers.spotify.fixedAmount = Money.from('54990.10');
      fixtures.billers.spotify.bniFee = Money.from('1500.05');
      fixtures.billers.netflix.fixedAmount = Money.from('186000.20');
      fixtures.billers.netflix.bniFee = Money.from('2000.10');

      const service = loadSubscriptionsServiceInstance();
      const cal = await service.getCalendar(fixtures.users.dimas.userId, '2026-02');

      expect(cal.totalEstimatedCommitment).toBe('240990.30');
      expect(cal.totalEstimatedFees).toBe('3500.15');
      expect(cal.totalEstimatedWithFees).toBe('244490.45');
    });
  });

  // =========================================================================
  // Suite 5: Mandate Status State Machine
  // =========================================================================
  describe('Suite 5: Mandate Status State Machine (updateMandateStatus)', () => {
    it('TC-MND-07 & TC-MND-40 (unit): enforces ACTIVE <-> PAUSED -> TERMINATED and rejects TERMINATED reactivation (409)', async () => {
      const service = loadSubscriptionsServiceInstance();

      const paused = await service.updateMandateStatus(
        fixtures.users.dimas.userId,
        fixtures.mandates.mDimasSpotify.mandateId,
        { status: 'PAUSED' }
      );
      expect(paused.status).toBe('PAUSED');

      const resumed = await service.updateMandateStatus(
        fixtures.users.dimas.userId,
        fixtures.mandates.mDimasSpotify.mandateId,
        { status: 'ACTIVE' }
      );
      expect(resumed.status).toBe('ACTIVE');

      const terminated = await service.updateMandateStatus(
        fixtures.users.dimas.userId,
        fixtures.mandates.mDimasSpotify.mandateId,
        { status: 'TERMINATED' }
      );
      expect(terminated.status).toBe('TERMINATED');

      await expect(
        service.updateMandateStatus(
          fixtures.users.dimas.userId,
          fixtures.mandates.mDimasSpotify.mandateId,
          { status: 'ACTIVE' }
        )
      ).rejects.toMatchObject({
        statusCode: 409,
        code: 'MANDATE_TERMINATED_IRREVERSIBLE',
      });

      const directTerm = await service.updateMandateStatus(
        fixtures.users.dimas.userId,
        fixtures.mandates.mDimasNotionPaused.mandateId,
        { status: 'TERMINATED' }
      );
      expect(directTerm.status).toBe('TERMINATED');
    });

    it('TC-MND-41 (unit): rejects PAUSED -> ACTIVE when linked biller is INACTIVE (400 BILLER_INACTIVE)', async () => {
      const service = loadSubscriptionsServiceInstance();

      await expect(
        service.updateMandateStatus(
          fixtures.users.dimas.userId,
          fixtures.mandates.mDimasLegacyPaused.mandateId,
          { status: 'ACTIVE' }
        )
      ).rejects.toMatchObject({
        statusCode: 400,
        code: 'BILLER_INACTIVE',
      });
    });
  });

  // =========================================================================
  // Suite 6: Oracle Constraints, Transformers, Redaction & Postman Parity
  // =========================================================================
  describe('Suite 6: Oracle Constraints, Transformers & Postman Parity', () => {
    it('TC-MND-47: enforces chk_mandates_cycle, chk_mandates_status, uq_user_biller_ref, and errorHandler ORA-* mapping', () => {
      expect(() =>
        subsStore.saveMandate({
          userId: 1,
          accountId: 1,
          billerId: 5,
          customerRefNumber: 'bad-cycle-0',
          billingCycleDay: 0,
          biometricToken: 'x'.repeat(64),
        })
      ).toThrow(/ORA-02290/);

      expect(() =>
        subsStore.saveMandate({
          userId: 1,
          accountId: 1,
          billerId: 5,
          customerRefNumber: 'bad-cycle-32',
          billingCycleDay: 32,
          biometricToken: 'x'.repeat(64),
        })
      ).toThrow(/ORA-02290/);

      expect(() =>
        subsStore.saveMandate({
          userId: 1,
          accountId: 1,
          billerId: 1,
          customerRefNumber: 'dimas.aditya@gmail.com',
          billingCycleDay: 15,
          biometricToken: 'x'.repeat(64),
        })
      ).toThrow(/ORA-00001/);

      const invokeHandler = (err: unknown) => {
        const statusCalls: number[] = [];
        const jsonPayloads: unknown[] = [];
        const mockRes = {
          status(code: number) {
            statusCalls.push(code);
            return this;
          },
          json(payload: unknown) {
            jsonPayloads.push(payload);
            return this;
          },
        } as unknown as Response;

        errorHandler(
          err,
          { requestId: 'req-mnd-ora', method: 'POST', originalUrl: '/api/v1/subscriptions' } as Request,
          mockRes,
          jest.fn()
        );
        return { status: statusCalls[0], body: jsonPayloads[0] };
      };

      expect(
        invokeHandler(
          Object.assign(new Error('ORA-02290: chk_mandates_cycle'), { errorNum: 2290 })
        )
      ).toMatchObject({ status: 400, body: { error: { code: 'CONSTRAINT_VIOLATION' } } });
      expect(
        invokeHandler(
          Object.assign(new Error('ORA-00001: uq_user_biller_ref'), { errorNum: 1 })
        )
      ).toMatchObject({ status: 409, body: { error: { code: 'CONFLICT' } } });
      expect(
        invokeHandler(
          Object.assign(new Error('ORA-02291: fk_mandates_account'), { errorNum: 2291 })
        )
      ).toMatchObject({ status: 400, body: { error: { code: 'FOREIGN_KEY_VIOLATION' } } });
    });

    it('TC-MND-48: decimalTransformer and oracleBooleanTransformer round-trip SubscriptionMandateEntity fields', () => {
      const dec = Money.from('54990.00');
      expect(decimalTransformer.to(dec)).toBe('54990.00');
      expect(Money.toFixed2(decimalTransformer.from('54990.00') as Decimal)).toBe('54990.00');

      expect(oracleBooleanTransformer.to(true)).toBe('Y');
      expect(oracleBooleanTransformer.to(false)).toBe('N');
      expect(oracleBooleanTransformer.from('Y')).toBe(true);
      expect(oracleBooleanTransformer.from('N')).toBe(false);

      const m = new SubscriptionMandateEntity();
      expect(m).toBeInstanceOf(SubscriptionMandateEntity);
    });

    it('TC-MND-52: validates Postman Collection v2.1 parity for Subscriptions folder', () => {
      const collectionPath = path.resolve(
        __dirname,
        '../../postman/wondr-subsync.postman_collection.json'
      );
      const collection = JSON.parse(fs.readFileSync(collectionPath, 'utf8'));
      const subsFolder = collection.item.find(
        (folder: { name: string }) => folder.name === 'Subscriptions'
      );

      expect(subsFolder).toBeDefined();
      expect(subsFolder.item.length).toBeGreaterThanOrEqual(9);

      const serialized = JSON.stringify(subsFolder);
      expect(serialized).toContain('/api/v1/subscriptions');
      expect(serialized).toContain('/calendar');
      expect(serialized).toContain('/status');
      expect(serialized).toContain('/price-hike/acknowledge');
      expect(serialized).toContain('/manual-reminders');
      expect(serialized).toContain('{{customerAccessToken}}');

      for (const item of subsFolder.item) {
        expect(item.event?.[0]?.listen).toBe('test');
      }
    });

    it('BE-10 (unit): formatMandateNumber preserves WIB date across midnight UTC boundary', () => {
      // 2026-12-01 23:30 WIB == 2026-12-01 16:30 UTC; 2026-12-02 01:00 WIB == 2026-12-01 18:00 UTC
      expect(formatMandateNumber(7, '2026-12-01T16:30:00.000Z')).toBe('MDT-20261201-0007');
      expect(formatMandateNumber(7, '2026-12-01T18:00:00.000Z')).toBe('MDT-20261202-0007');
      expect(formatMandateNumber(12345, '2026-12-02T03:00:00.000Z')).toBe('MDT-20261202-12345');
    });
  });
});
