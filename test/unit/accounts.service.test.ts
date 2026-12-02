import fs from 'fs';
import path from 'path';
import { Request, Response } from 'express';
import { QueryRunner } from 'typeorm';
import { Decimal, Money } from '../../lib/money';
import { errorHandler } from '../../lib/middleware/error-handler';
import { decimalTransformer } from '../../lib/oracle-transformers';
import { AccountEntity, AccountStatus } from '../../src/accounts/accounts.model';
import {
  createMockAccountsDataSource,
  InMemoryAccountsStore,
} from '../helpers/accounts-test-helpers';
import { ensureTestAuthEnv } from '../helpers/auth-test-helpers';

ensureTestAuthEnv();

const accountsStore = new InMemoryAccountsStore();
const mockAccountsBundle = createMockAccountsDataSource(accountsStore);

jest.mock('../../db/data-source', () => ({
  AppDataSource: mockAccountsBundle.dataSource,
  initializeDatabase: jest.fn(async () => mockAccountsBundle.dataSource),
  closeDatabase: jest.fn(async () => undefined),
  checkDatabaseHealth: jest.fn(async () => 'connected'),
}));

interface AccountsServiceContract {
  listCustomerAccounts(userId: number, status?: AccountStatus): Promise<unknown[]>;
  getCustomerAccountById(userId: number, accountId: number): Promise<unknown>;
  checkBalanceAdequacy(
    accountId: number,
    requiredAmount: Decimal
  ): Promise<{ adequate: boolean; currentBalance: Decimal; accountStatus: string }>;
  debitAccountAtomic(
    queryRunner: QueryRunner,
    accountId: number,
    totalDebited: Decimal
  ): Promise<{ previousBalance: Decimal; newBalance: Decimal }>;
  creditAccountAtomic(
    queryRunner: QueryRunner,
    accountId: number,
    refundAmount: Decimal
  ): Promise<{ previousBalance: Decimal; newBalance: Decimal }>;
  assertActiveCustomerAccount(userId: number, accountId: number): Promise<AccountEntity>;
}

function loadAccountsServiceInstance(): AccountsServiceContract {
  const resolved = path.resolve(__dirname, '../../src/accounts/accounts.service');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require(resolved) as { AccountsService: new () => AccountsServiceContract };
  return new mod.AccountsService();
}

describe('MOD-02 Accounts & Balance Inquiry — Unit Tests (Jest)', () => {
  let fixtures: ReturnType<InMemoryAccountsStore['seedDefaults']>;

  beforeEach(() => {
    ensureTestAuthEnv();
    fixtures = accountsStore.seedDefaults();
    mockAccountsBundle.setLockSpy.mockClear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // =========================================================================
  // Suite 3: Pre-Debit Balance Adequacy Check (checkBalanceAdequacy)
  // =========================================================================
  describe('Suite 3: Pre-Debit Balance Adequacy Check (checkBalanceAdequacy)', () => {
    it('TC-ACC-04: returns adequate: true on exact equality (balance "56490.00" === required "56490.00")', async () => {
      const service = loadAccountsServiceInstance();
      const result = await service.checkBalanceAdequacy(
        fixtures.dimasExact.accountId,
        Money.from('56490.00')
      );

      expect(result.adequate).toBe(true);
      expect(result.accountStatus).toBe('ACTIVE');
      expect(Money.toFixed2(result.currentBalance)).toBe('56490.00');
    });

    it('TC-ACC-05: returns adequate: false when balance is 0.01 short ("56489.99" vs "56490.00")', async () => {
      const shortAcc = accountsStore.insertAccount({
        userId: 1,
        accountNumber: '0987654399',
        accountType: 'BNI TAPLUS',
        balance: '56489.99',
        status: 'ACTIVE',
      });

      const service = loadAccountsServiceInstance();
      const result = await service.checkBalanceAdequacy(
        shortAcc.accountId,
        Money.from('56490.00')
      );

      expect(result.adequate).toBe(false);
      expect(result.accountStatus).toBe('ACTIVE');
      expect(Money.toFixed2(result.currentBalance)).toBe('56489.99');
    });

    it('TC-ACC-21: returns adequate: true on surplus balance without mutating stored balance', async () => {
      const service = loadAccountsServiceInstance();
      const result = await service.checkBalanceAdequacy(
        fixtures.dimasActive.accountId,
        Money.from('56490.00')
      );

      expect(result.adequate).toBe(true);
      const stored = accountsStore.accounts.find(
        (a) => a.accountId === fixtures.dimasActive.accountId
      );
      expect(Money.toFixed2(stored!.balance)).toBe('8500000.00');
    });

    it('TC-ACC-22: eliminates IEEE-754 float trap (0.10 + 0.20 === 0.30)', async () => {
      const acc = accountsStore.insertAccount({
        userId: 1,
        accountNumber: '0987654398',
        accountType: 'BNI TAPLUS',
        balance: '0.30',
        status: 'ACTIVE',
      });

      const service = loadAccountsServiceInstance();
      const required = Money.add('0.10', '0.20');
      const result = await service.checkBalanceAdequacy(acc.accountId, required);

      expect(result.adequate).toBe(true);
      expect(Money.toFixed2(result.currentBalance)).toBe('0.30');
    });

    it('TC-ACC-23: returns adequate: false for DORMANT or BLOCKED accounts regardless of high balance', async () => {
      const service = loadAccountsServiceInstance();

      const dormantRes = await service.checkBalanceAdequacy(
        fixtures.dimasDormant.accountId,
        Money.from('1000.00')
      );
      expect(dormantRes.adequate).toBe(false);
      expect(dormantRes.accountStatus).toBe('DORMANT');

      const blockedRes = await service.checkBalanceAdequacy(
        fixtures.dimasBlocked.accountId,
        Money.from('1000.00')
      );
      expect(blockedRes.adequate).toBe(false);
      expect(blockedRes.accountStatus).toBe('BLOCKED');
    });

    it('TC-ACC-24: rejects with 404 ACCOUNT_NOT_FOUND when accountId does not exist', async () => {
      const service = loadAccountsServiceInstance();
      await expect(
        service.checkBalanceAdequacy(999999, Money.from('1000.00'))
      ).rejects.toMatchObject({
        statusCode: 404,
        code: 'ACCOUNT_NOT_FOUND',
      });
    });

    it('TC-ACC-25: rejects zero or negative requiredAmount with 400 INVALID_MONEY_VALUE', async () => {
      const service = loadAccountsServiceInstance();

      await expect(
        service.checkBalanceAdequacy(fixtures.dimasActive.accountId, Money.from('0.00'))
      ).rejects.toMatchObject({
        statusCode: 400,
        code: 'INVALID_MONEY_VALUE',
      });

      await expect(
        service.checkBalanceAdequacy(fixtures.dimasActive.accountId, Money.from('-100.00'))
      ).rejects.toMatchObject({
        statusCode: 400,
        code: 'INVALID_MONEY_VALUE',
      });
    });

    it('TC-ACC-26: returns adequate: false for zero-balance ACTIVE account against "0.01"', async () => {
      const service = loadAccountsServiceInstance();
      const result = await service.checkBalanceAdequacy(
        fixtures.dimasZero.accountId,
        Money.from('0.01')
      );

      expect(result.adequate).toBe(false);
      expect(Money.toFixed2(result.currentBalance)).toBe('0.00');
      expect(result.accountStatus).toBe('ACTIVE');
    });
  });

  // =========================================================================
  // Suite 4: Atomic Pessimistic-Locked Debit (debitAccountAtomic)
  // =========================================================================
  describe('Suite 4: Atomic Pessimistic-Locked Debit (debitAccountAtomic)', () => {
    it('TC-ACC-27: acquires pessimistic_write lock and deducts exact Decimal amount', async () => {
      const service = loadAccountsServiceInstance();
      const qr = mockAccountsBundle.dataSource.createQueryRunner();
      await qr.connect();
      await qr.startTransaction();

      const res = await service.debitAccountAtomic(
        qr,
        fixtures.dimasActive.accountId,
        Money.from('56490.00')
      );
      await qr.commitTransaction();
      await qr.release();

      expect(mockAccountsBundle.setLockSpy).toHaveBeenCalledWith('pessimistic_write');
      expect(Money.toFixed2(res.previousBalance)).toBe('8500000.00');
      expect(Money.toFixed2(res.newBalance)).toBe('8443510.00');

      const stored = accountsStore.accounts.find(
        (a) => a.accountId === fixtures.dimasActive.accountId
      );
      expect(Money.toFixed2(stored!.balance)).toBe('8443510.00');
    });

    it('TC-ACC-28: allows exact full-balance debit leaving "0.00" without violating chk_accounts_balance', async () => {
      const service = loadAccountsServiceInstance();
      const qr = mockAccountsBundle.dataSource.createQueryRunner();
      await qr.connect();
      await qr.startTransaction();

      const res = await service.debitAccountAtomic(
        qr,
        fixtures.dimasExact.accountId,
        Money.from('56490.00')
      );
      await qr.commitTransaction();
      await qr.release();

      expect(Money.toFixed2(res.previousBalance)).toBe('56490.00');
      expect(Money.toFixed2(res.newBalance)).toBe('0.00');
      const stored = accountsStore.accounts.find(
        (a) => a.accountId === fixtures.dimasExact.accountId
      );
      expect(Money.toFixed2(stored!.balance)).toBe('0.00');
    });

    it('TC-ACC-29: throws 422 INSUFFICIENT_BALANCE when short by 0.01 and preserves original balance', async () => {
      const service = loadAccountsServiceInstance();
      const qr = mockAccountsBundle.dataSource.createQueryRunner();
      await qr.connect();
      await qr.startTransaction();

      await expect(
        service.debitAccountAtomic(qr, fixtures.dimasExact.accountId, Money.from('56490.01'))
      ).rejects.toMatchObject({
        statusCode: 422,
        code: 'INSUFFICIENT_BALANCE',
      });

      await qr.rollbackTransaction();
      await qr.release();

      const stored = accountsStore.accounts.find(
        (a) => a.accountId === fixtures.dimasExact.accountId
      );
      expect(Money.toFixed2(stored!.balance)).toBe('56490.00');
    });

    it('TC-ACC-06: throws 409 ACCOUNT_NOT_ELIGIBLE on DORMANT or BLOCKED account and leaves balance unchanged', async () => {
      const service = loadAccountsServiceInstance();

      const qr1 = mockAccountsBundle.dataSource.createQueryRunner();
      await qr1.connect();
      await qr1.startTransaction();
      await expect(
        service.debitAccountAtomic(qr1, fixtures.dimasDormant.accountId, Money.from('10000.00'))
      ).rejects.toMatchObject({
        statusCode: 409,
        code: 'ACCOUNT_NOT_ELIGIBLE',
      });
      await qr1.rollbackTransaction();
      await qr1.release();

      const qr2 = mockAccountsBundle.dataSource.createQueryRunner();
      await qr2.connect();
      await qr2.startTransaction();
      await expect(
        service.debitAccountAtomic(qr2, fixtures.dimasBlocked.accountId, Money.from('10000.00'))
      ).rejects.toMatchObject({
        statusCode: 409,
        code: 'ACCOUNT_NOT_ELIGIBLE',
      });
      await qr2.rollbackTransaction();
      await qr2.release();

      expect(
        Money.toFixed2(
          accountsStore.accounts.find((a) => a.accountId === fixtures.dimasDormant.accountId)!
            .balance
        )
      ).toBe('500000.00');
      expect(
        Money.toFixed2(
          accountsStore.accounts.find((a) => a.accountId === fixtures.dimasBlocked.accountId)!
            .balance
        )
      ).toBe('250000.00');
    });

    it('TC-ACC-30: rejects debit on non-existent accountId', async () => {
      const service = loadAccountsServiceInstance();
      const qr = mockAccountsBundle.dataSource.createQueryRunner();
      await qr.connect();
      await qr.startTransaction();

      await expect(
        service.debitAccountAtomic(qr, 999999, Money.from('1000.00'))
      ).rejects.toMatchObject({
        statusCode: expect.any(Number),
      });

      await qr.rollbackTransaction();
      await qr.release();
    });

    it('TC-ACC-31: rejects zero or negative totalDebited with 400 INVALID_MONEY_VALUE without crediting account', async () => {
      const service = loadAccountsServiceInstance();
      const qr = mockAccountsBundle.dataSource.createQueryRunner();
      await qr.connect();
      await qr.startTransaction();

      await expect(
        service.debitAccountAtomic(qr, fixtures.dimasActive.accountId, Money.from('0.00'))
      ).rejects.toMatchObject({
        statusCode: 400,
        code: 'INVALID_MONEY_VALUE',
      });

      await expect(
        service.debitAccountAtomic(qr, fixtures.dimasActive.accountId, Money.from('-50000.00'))
      ).rejects.toMatchObject({
        statusCode: 400,
        code: 'INVALID_MONEY_VALUE',
      });

      await qr.rollbackTransaction();
      await qr.release();

      const stored = accountsStore.accounts.find(
        (a) => a.accountId === fixtures.dimasActive.accountId
      );
      expect(Money.toFixed2(stored!.balance)).toBe('8500000.00');
    });

    it('TC-ACC-07: concurrent debitAccountAtomic calls exceeding balance allow only one success and preserve BALANCE >= 0', async () => {
      const service = loadAccountsServiceInstance();

      const runConcurrentDebit = async () => {
        const qr = mockAccountsBundle.dataSource.createQueryRunner();
        await qr.connect();
        await qr.startTransaction();
        try {
          const result = await service.debitAccountAtomic(
            qr,
            fixtures.dimasExact.accountId,
            Money.from('40000.00')
          );
          await qr.commitTransaction();
          return result;
        } catch (err) {
          await qr.rollbackTransaction();
          throw err;
        } finally {
          await qr.release();
        }
      };

      const settled = await Promise.allSettled([runConcurrentDebit(), runConcurrentDebit()]);
      const fulfilled = settled.filter((s) => s.status === 'fulfilled');
      const rejected = settled.filter((s) => s.status === 'rejected') as PromiseRejectedResult[];

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toMatchObject({
        statusCode: 422,
        code: 'INSUFFICIENT_BALANCE',
      });

      const stored = accountsStore.accounts.find(
        (a) => a.accountId === fixtures.dimasExact.accountId
      );
      expect(Money.toFixed2(stored!.balance)).toBe('16490.00');
      expect(Money.isNonNegative(stored!.balance)).toBe(true);
    });

    it('TC-ACC-32: QueryRunner rollback restores original balance after debitAccountAtomic', async () => {
      const service = loadAccountsServiceInstance();
      const qr = mockAccountsBundle.dataSource.createQueryRunner();
      await qr.connect();
      await qr.startTransaction();

      await service.debitAccountAtomic(
        qr,
        fixtures.dimasActive.accountId,
        Money.from('100000.00')
      );
      await qr.rollbackTransaction();
      await qr.release();

      const stored = accountsStore.accounts.find(
        (a) => a.accountId === fixtures.dimasActive.accountId
      );
      expect(Money.toFixed2(stored!.balance)).toBe('8500000.00');
    });

    it('TC-ACC-33: preserves NUMBER(15, 2) cent precision on "9999999999999.99" minus "0.01"', async () => {
      const service = loadAccountsServiceInstance();
      const qr = mockAccountsBundle.dataSource.createQueryRunner();
      await qr.connect();
      await qr.startTransaction();

      const res = await service.debitAccountAtomic(
        qr,
        fixtures.dimasMax.accountId,
        Money.from('0.01')
      );
      await qr.commitTransaction();
      await qr.release();

      expect(Money.toFixed2(res.newBalance)).toBe('9999999999999.98');
    });
  });

  // =========================================================================
  // Suite 5: Atomic Compensation / Refund (creditAccountAtomic)
  // =========================================================================
  describe('Suite 5: Atomic Compensation / Refund (creditAccountAtomic)', () => {
    it('TC-ACC-34: acquires pessimistic_write lock and credits exact Decimal refund', async () => {
      const service = loadAccountsServiceInstance();
      const qr = mockAccountsBundle.dataSource.createQueryRunner();
      await qr.connect();
      await qr.startTransaction();

      const res = await service.creditAccountAtomic(
        qr,
        fixtures.dimasActive.accountId,
        Money.from('56490.00')
      );
      await qr.commitTransaction();
      await qr.release();

      expect(mockAccountsBundle.setLockSpy).toHaveBeenCalledWith('pessimistic_write');
      expect(Money.toFixed2(res.previousBalance)).toBe('8500000.00');
      expect(Money.toFixed2(res.newBalance)).toBe('8556490.00');
    });

    it('TC-ACC-35: avoids float drift on creditAccountAtomic ("100.10" + "0.20" === "100.30")', async () => {
      const acc = accountsStore.insertAccount({
        userId: 1,
        accountNumber: '0987654397',
        accountType: 'BNI TAPLUS',
        balance: '100.10',
        status: 'ACTIVE',
      });

      const service = loadAccountsServiceInstance();
      const qr = mockAccountsBundle.dataSource.createQueryRunner();
      await qr.connect();
      await qr.startTransaction();

      const res = await service.creditAccountAtomic(qr, acc.accountId, Money.from('0.20'));
      await qr.commitTransaction();
      await qr.release();

      expect(Money.toFixed2(res.newBalance)).toBe('100.30');
    });

    it('TC-ACC-36: rejects zero or negative refundAmount with 400 INVALID_MONEY_VALUE', async () => {
      const service = loadAccountsServiceInstance();
      const qr = mockAccountsBundle.dataSource.createQueryRunner();
      await qr.connect();
      await qr.startTransaction();

      await expect(
        service.creditAccountAtomic(qr, fixtures.dimasActive.accountId, Money.from('0.00'))
      ).rejects.toMatchObject({
        statusCode: 400,
        code: 'INVALID_MONEY_VALUE',
      });

      await expect(
        service.creditAccountAtomic(qr, fixtures.dimasActive.accountId, Money.from('-100.00'))
      ).rejects.toMatchObject({
        statusCode: 400,
        code: 'INVALID_MONEY_VALUE',
      });

      await qr.rollbackTransaction();
      await qr.release();

      const stored = accountsStore.accounts.find(
        (a) => a.accountId === fixtures.dimasActive.accountId
      );
      expect(Money.toFixed2(stored!.balance)).toBe('8500000.00');
    });

    it('TC-ACC-37: rejects missing accountId with 404 ACCOUNT_NOT_FOUND', async () => {
      const service = loadAccountsServiceInstance();
      const qr = mockAccountsBundle.dataSource.createQueryRunner();
      await qr.connect();
      await qr.startTransaction();

      await expect(
        service.creditAccountAtomic(qr, 999999, Money.from('50000.00'))
      ).rejects.toMatchObject({
        statusCode: 404,
        code: 'ACCOUNT_NOT_FOUND',
      });

      await qr.rollbackTransaction();
      await qr.release();
    });

    it('TC-ACC-38: debit + 504 compensation refund round-trip restores exact initial balance', async () => {
      const service = loadAccountsServiceInstance();

      const qrDebit = mockAccountsBundle.dataSource.createQueryRunner();
      await qrDebit.connect();
      await qrDebit.startTransaction();
      await service.debitAccountAtomic(
        qrDebit,
        fixtures.dimasActive.accountId,
        Money.from('56490.00')
      );
      await qrDebit.commitTransaction();
      await qrDebit.release();

      const qrRefund = mockAccountsBundle.dataSource.createQueryRunner();
      await qrRefund.connect();
      await qrRefund.startTransaction();
      await service.creditAccountAtomic(
        qrRefund,
        fixtures.dimasActive.accountId,
        Money.from('56490.00')
      );
      await qrRefund.commitTransaction();
      await qrRefund.release();

      const stored = accountsStore.accounts.find(
        (a) => a.accountId === fixtures.dimasActive.accountId
      );
      expect(Money.toFixed2(stored!.balance)).toBe('8500000.00');
    });
  });

  // =========================================================================
  // Suite 6: Mandate Funding Source Eligibility (ACCOUNTS.md §5.4)
  // =========================================================================
  describe('Suite 6: Mandate Funding Source Eligibility', () => {
    it('TC-ACC-39: allows owned ACTIVE account for mandate funding', async () => {
      const service = loadAccountsServiceInstance();
      const acc = await service.assertActiveCustomerAccount(1, fixtures.dimasActive.accountId);
      expect(acc.accountId).toBe(fixtures.dimasActive.accountId);
      expect(acc.status).toBe('ACTIVE');
    });

    it('TC-ACC-40: rejects owned DORMANT or BLOCKED account with 422 ACCOUNT_NOT_ACTIVE', async () => {
      const service = loadAccountsServiceInstance();

      await expect(
        service.assertActiveCustomerAccount(1, fixtures.dimasDormant.accountId)
      ).rejects.toMatchObject({
        statusCode: 422,
        code: 'ACCOUNT_NOT_ACTIVE',
      });

      await expect(
        service.assertActiveCustomerAccount(1, fixtures.dimasBlocked.accountId)
      ).rejects.toMatchObject({
        statusCode: 422,
        code: 'ACCOUNT_NOT_ACTIVE',
      });
    });

    it('TC-ACC-41: rejects non-owned or non-existent account with 404 ACCOUNT_NOT_FOUND', async () => {
      const service = loadAccountsServiceInstance();

      await expect(
        service.assertActiveCustomerAccount(1, fixtures.ratnaActive.accountId)
      ).rejects.toMatchObject({
        statusCode: 404,
        code: 'ACCOUNT_NOT_FOUND',
      });

      await expect(service.assertActiveCustomerAccount(1, 999999)).rejects.toMatchObject({
        statusCode: 404,
        code: 'ACCOUNT_NOT_FOUND',
      });
    });
  });

  // =========================================================================
  // Suite 7: Oracle Constraints, Precision, Micro-Debit Stress & Postman Parity
  // =========================================================================
  describe('Suite 7: Oracle Constraints, Decimal Transformers, Stress & Postman Parity', () => {
    it('TC-ACC-42: enforces chk_accounts_balance, chk_accounts_status, unique ACCOUNT_NUMBER, and errorHandler ORA-* mapping', () => {
      expect(() =>
        accountsStore.insertAccount({
          userId: 1,
          accountNumber: '0987654390',
          balance: '-0.01',
          status: 'ACTIVE',
        })
      ).toThrow(/ORA-02290/);

      expect(() =>
        accountsStore.insertAccount({
          userId: 1,
          accountNumber: '0987654391',
          balance: '100.00',
          status: 'CLOSED' as AccountStatus,
        })
      ).toThrow(/ORA-02290/);

      expect(() =>
        accountsStore.insertAccount({
          userId: 1,
          accountNumber: '0987654321',
          balance: '100.00',
          status: 'ACTIVE',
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
          { requestId: 'req-acc-ora', method: 'GET', originalUrl: '/api/v1/accounts/me' } as Request,
          mockRes,
          jest.fn()
        );
        return { status: statusCalls[0], body: jsonPayloads[0] };
      };

      expect(
        invokeHandler(
          Object.assign(new Error('ORA-02290: chk_accounts_balance'), { errorNum: 2290 })
        )
      ).toMatchObject({ status: 400, body: { error: { code: 'CONSTRAINT_VIOLATION' } } });

      expect(
        invokeHandler(Object.assign(new Error('ORA-00001: unique constraint'), { errorNum: 1 }))
      ).toMatchObject({ status: 409, body: { error: { code: 'CONFLICT' } } });

      expect(
        invokeHandler(Object.assign(new Error('ORA-00054: resource busy'), { errorNum: 54 }))
      ).toMatchObject({ status: 409, body: { error: { code: 'RESOURCE_BUSY' } } });
    });

    it('TC-ACC-43: decimalTransformer round-trips AccountEntity balances across fractional and NUMBER(15,2) limits', () => {
      for (const sample of ['0.00', '56490.00', '8500000.00', '9999999999999.99']) {
        const dec = Money.from(sample);
        expect(decimalTransformer.to(dec)).toBe(sample);
        const restored = decimalTransformer.from(sample) as Decimal;
        expect(restored).toBeInstanceOf(Decimal);
        expect(Money.toFixed2(restored)).toBe(sample);
      }
    });

    it('TC-ACC-45: 100 sequential micro-debits of "0.10" from "10.00" reach exact "0.00" and reject 101st', async () => {
      const microAcc = accountsStore.insertAccount({
        userId: 1,
        accountNumber: '0987654388',
        accountType: 'BNI TAPLUS',
        balance: '10.00',
        status: 'ACTIVE',
      });

      const service = loadAccountsServiceInstance();
      for (let i = 0; i < 100; i += 1) {
        const qr = mockAccountsBundle.dataSource.createQueryRunner();
        await qr.connect();
        await qr.startTransaction();
        await service.debitAccountAtomic(qr, microAcc.accountId, Money.from('0.10'));
        await qr.commitTransaction();
        await qr.release();
      }

      const stored = accountsStore.accounts.find((a) => a.accountId === microAcc.accountId);
      expect(Money.toFixed2(stored!.balance)).toBe('0.00');

      const qrOver = mockAccountsBundle.dataSource.createQueryRunner();
      await qrOver.connect();
      await qrOver.startTransaction();
      await expect(
        service.debitAccountAtomic(qrOver, microAcc.accountId, Money.from('0.01'))
      ).rejects.toMatchObject({
        statusCode: 422,
        code: 'INSUFFICIENT_BALANCE',
      });
      await qrOver.rollbackTransaction();
      await qrOver.release();
    });

    it('TC-ACC-46: validates Postman Collection v2.1 parity for Accounts folder', () => {
      const collectionPath = path.resolve(
        __dirname,
        '../../postman/wondr-subsync.postman_collection.json'
      );
      const collection = JSON.parse(fs.readFileSync(collectionPath, 'utf8'));
      const accountsFolder = collection.item.find(
        (folder: { name: string }) => folder.name === 'Accounts'
      );

      expect(accountsFolder).toBeDefined();
      expect(accountsFolder.item).toHaveLength(3);

      const rawUrls = accountsFolder.item.map(
        (item: { request: { url: { raw: string } } }) => item.request.url.raw
      );
      expect(rawUrls).toEqual(
        expect.arrayContaining([
          '{{baseUrl}}/api/v1/accounts/me',
          '{{baseUrl}}/api/v1/accounts/me?status=ACTIVE',
          '{{baseUrl}}/api/v1/accounts/{{accountId}}',
        ])
      );

      for (const item of accountsFolder.item) {
        const authHeader = item.request.header.find(
          (h: { key: string; value: string }) => h.key === 'Authorization'
        );
        expect(authHeader?.value).toBe('Bearer {{customerAccessToken}}');
        expect(item.event?.[0]?.listen).toBe('test');
      }
    });
  });
});
