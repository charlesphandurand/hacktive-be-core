import fs from 'fs';
import path from 'path';
import { Request, Response } from 'express';
import { Decimal, Money } from '../../lib/money';
import { errorHandler } from '../../lib/middleware/error-handler';
import { decimalTransformer } from '../../lib/oracle-transformers';
import {
  BillerCategory,
  BillerEntity,
  BillerStatus,
  BillingNature,
} from '../../src/billers/billers.model';
import { ensureTestAuthEnv } from '../helpers/auth-test-helpers';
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

jest.mock(
  '../../lib/direct-api-client',
  () => ({
    directApiClient: mockDirectApiClient,
  }),
  { virtual: true }
);

interface BillersServiceContract {
  createBiller(dto: {
    billerCode: string;
    displayName: string;
    category: BillerCategory;
    billingNature: BillingNature;
    fixedAmount?: string | number;
    bniFee?: string | number;
    merchantFee?: string | number;
    regexValidator?: string | null;
    endpointUrl: string;
    logoUrl?: string | null;
  }): Promise<Record<string, unknown>>;
  updateBiller(
    billerId: number,
    dto: Partial<{
      billerCode: string;
      displayName: string;
      category: BillerCategory;
      billingNature: BillingNature;
      fixedAmount: string | number;
      bniFee: string | number;
      merchantFee: string | number;
      regexValidator: string | null;
      endpointUrl: string;
      logoUrl: string | null;
    }>
  ): Promise<Record<string, unknown>>;
  updateBillerStatus(billerId: number, status: BillerStatus): Promise<Record<string, unknown>>;
  softDeleteBiller(billerId: number): Promise<Record<string, unknown>>;
  inquiryBill(
    billerId: number,
    customerRefNumber: string
  ): Promise<{
    billerId: number;
    billerCode: string;
    customerRefNumber: string;
    billingNature: BillingNature;
    amount: string;
    bniFee: string;
    totalPayable: string;
    currency: string;
    customerName?: string;
  }>;
  validateBillerForMandate(billerId: number, customerRefNumber: string): Promise<BillerEntity>;
}

function loadBillersServiceInstance(): BillersServiceContract {
  const resolved = path.resolve(__dirname, '../../src/billers/billers.service');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require(resolved) as { BillersService: new () => BillersServiceContract };
  return new mod.BillersService();
}

describe('MOD-03 Biller Catalog & Partner Config — Unit Tests (Jest)', () => {
  let fixtures: ReturnType<InMemoryBillersStore['seedDefaults']>;

  beforeEach(() => {
    ensureTestAuthEnv();
    fixtures = billersStore.seedDefaults();
    mockDirectApiClient.resetDefaults();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // =========================================================================
  // Suite 2: Inquiry, Regex & Direct API Adapter Unit Tests
  // =========================================================================
  describe('Suite 2: Customer Bill Inquiry & Regex Validation', () => {
    it('TC-BIL-19: FIXED biller inquiry returns fixedAmount + bniFee without calling Direct API', async () => {
      const service = loadBillersServiceInstance();
      const result = await service.inquiryBill(
        fixtures.spotify.billerId,
        'dimas.aditya@gmail.com'
      );

      expect(mockDirectApiClient.inquiryBill).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        billerId: fixtures.spotify.billerId,
        billerCode: 'SPOTIFY_PREM',
        customerRefNumber: 'dimas.aditya@gmail.com',
        billingNature: 'FIXED',
        amount: '54990.00',
        bniFee: '1500.00',
        totalPayable: '56490.00',
        currency: 'IDR',
      });
    });

    it('TC-BIL-02 (unit): DYNAMIC biller inquiry (PLN_POST) invokes Direct API and adds bniFee cleanly', async () => {
      const service = loadBillersServiceInstance();
      const result = await service.inquiryBill(fixtures.pln.billerId, '512345678901');

      expect(mockDirectApiClient.inquiryBill).toHaveBeenCalledTimes(1);
      expect(mockDirectApiClient.inquiryBill).toHaveBeenCalledWith(fixtures.pln.endpointUrl, {
        billerCode: 'PLN_POST',
        customerRefNumber: '512345678901',
      });
      expect(result).toMatchObject({
        billerId: fixtures.pln.billerId,
        billerCode: 'PLN_POST',
        customerRefNumber: '512345678901',
        billingNature: 'DYNAMIC',
        amount: '1850000.00',
        bniFee: '2500.00',
        totalPayable: '1852500.00',
        currency: 'IDR',
        customerName: 'RATNA SARI',
      });
    });

    it('TC-BIL-03 (unit): rejects invalid customerRefNumber ("abc" on PLN_POST) with 400 INVALID_CUSTOMER_REF', async () => {
      const service = loadBillersServiceInstance();
      await expect(service.inquiryBill(fixtures.pln.billerId, 'abc')).rejects.toMatchObject({
        statusCode: 400,
        code: 'INVALID_CUSTOMER_REF',
      });
      expect(mockDirectApiClient.inquiryBill).not.toHaveBeenCalled();
    });

    it('TC-BIL-20 (unit): enforces PLN 11-12 digit and Indihome 12 digit regex boundaries', async () => {
      const service = loadBillersServiceInstance();

      await expect(service.inquiryBill(fixtures.pln.billerId, '5123456789')).rejects.toMatchObject({
        statusCode: 400,
        code: 'INVALID_CUSTOMER_REF',
      });
      await expect(service.inquiryBill(fixtures.pln.billerId, '51234567890')).resolves.toMatchObject(
        { billerCode: 'PLN_POST' }
      );
      await expect(
        service.inquiryBill(fixtures.pln.billerId, '5123456789012')
      ).rejects.toMatchObject({
        statusCode: 400,
        code: 'INVALID_CUSTOMER_REF',
      });

      await expect(
        service.inquiryBill(fixtures.indihome.billerId, '12345678901')
      ).rejects.toMatchObject({
        statusCode: 400,
        code: 'INVALID_CUSTOMER_REF',
      });
      await expect(
        service.inquiryBill(fixtures.indihome.billerId, '123456789012')
      ).resolves.toMatchObject({
        billerCode: 'TELKOM_INDI',
        amount: '425000.00',
        totalPayable: '427500.00',
      });
    });

    it('TC-BIL-21 (unit): allows any valid customerRefNumber when regexValidator is null', async () => {
      const service = loadBillersServiceInstance();
      const result = await service.inquiryBill(
        fixtures.notionSaas.billerId,
        'workspace-dimas-01'
      );
      expect(result.totalPayable).toBe('151500.00');
    });

    it('TC-BIL-22 (unit): rejects inquiry on MAINTENANCE biller with 503 BILLER_IN_MAINTENANCE', async () => {
      const service = loadBillersServiceInstance();
      await expect(
        service.inquiryBill(fixtures.maintBiller.billerId, 'dimas.aditya@gmail.com')
      ).rejects.toMatchObject({
        statusCode: 503,
        code: 'BILLER_IN_MAINTENANCE',
      });
      expect(mockDirectApiClient.inquiryBill).not.toHaveBeenCalled();
    });

    it('TC-BIL-23 (unit): rejects inquiry on INACTIVE biller without calling Direct API', async () => {
      const service = loadBillersServiceInstance();
      await expect(
        service.inquiryBill(fixtures.inactiveBiller.billerId, '12345678')
      ).rejects.toMatchObject({
        statusCode: 400,
        code: 'BILLER_INACTIVE',
      });
      expect(mockDirectApiClient.inquiryBill).not.toHaveBeenCalled();
    });

    it('TC-BIL-25 (unit): maps Direct API 504 timeout and 400 partner error cleanly', async () => {
      const service = loadBillersServiceInstance();

      mockDirectApiClient.inquiryBill.mockRejectedValueOnce(
        Object.assign(new Error('Gateway Timeout'), { responseCode: '504', statusCode: 504 })
      );
      await expect(
        service.inquiryBill(fixtures.pln.billerId, '512345678901')
      ).rejects.toMatchObject({
        statusCode: expect.any(Number),
      });

      mockDirectApiClient.inquiryBill.mockRejectedValueOnce(
        Object.assign(new Error('Invalid Meter'), { responseCode: '400', statusCode: 400 })
      );
      await expect(
        service.inquiryBill(fixtures.pln.billerId, '512345678901')
      ).rejects.toMatchObject({
        statusCode: expect.any(Number),
      });
    });
  });

  // =========================================================================
  // Suite 4 & 5: Admin Create & Update Business Rules
  // =========================================================================
  describe('Suite 4 & 5: Admin Create & Update Rules (FIXED/DYNAMIC, Regex, Uniqueness)', () => {
    it('TC-BIL-32 (unit): DYNAMIC biller creation normalizes fixedAmount to "0.00"', async () => {
      const service = loadBillersServiceInstance();
      const created = await service.createBiller({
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

      expect(created.fixedAmount).toBe('0.00');
      expect(created.bniFee).toBe('2500.00');
      expect(created.status).toBe('ACTIVE');
    });

    it('TC-BIL-33 (unit): FIXED biller creation with fixedAmount "0.00" rejects with 400 FIXED_AMOUNT_REQUIRED', async () => {
      const service = loadBillersServiceInstance();
      await expect(
        service.createBiller({
          billerCode: 'ZERO_FIXED',
          displayName: 'Zero Fixed',
          category: 'STREAMING',
          billingNature: 'FIXED',
          fixedAmount: '0.00',
          bniFee: '1500.00',
          merchantFee: '0.00',
          endpointUrl: 'https://api.partner.mock/v1/zero/charge',
        })
      ).rejects.toMatchObject({
        statusCode: 400,
        code: 'FIXED_AMOUNT_REQUIRED',
      });
    });

    it('TC-BIL-05 (unit): rejects duplicate billerCode (409 BILLER_CODE_EXISTS) and invalid regex (400 INVALID_REGEX_PATTERN)', async () => {
      const service = loadBillersServiceInstance();

      await expect(
        service.createBiller({
          billerCode: 'SPOTIFY_PREM',
          displayName: 'Duplicate Spotify',
          category: 'STREAMING',
          billingNature: 'FIXED',
          fixedAmount: '54990.00',
          bniFee: '1500.00',
          endpointUrl: 'https://api.partner.mock/v1/dup/charge',
        })
      ).rejects.toMatchObject({
        statusCode: 409,
        code: 'BILLER_CODE_EXISTS',
      });

      for (const badRegex of ['^{12}$', '[unclosed(']) {
        await expect(
          service.createBiller({
            billerCode: `BAD_RE_${badRegex.length}`,
            displayName: 'Bad Regex',
            category: 'UTILITIES',
            billingNature: 'DYNAMIC',
            fixedAmount: '0.00',
            bniFee: '2500.00',
            regexValidator: badRegex,
            endpointUrl: 'https://api.partner.mock/v1/bad/inquiry',
          })
        ).rejects.toMatchObject({
          statusCode: 400,
          code: 'INVALID_REGEX_PATTERN',
        });
      }
    });

    it('TC-BIL-38 (unit): rejects ReDoS nested quantifier regexValidator "(a+)+$" with 400 INVALID_REGEX_PATTERN', async () => {
      const service = loadBillersServiceInstance();
      await expect(
        service.createBiller({
          billerCode: 'REDOS_TEST',
          displayName: 'ReDoS Biller',
          category: 'SAAS',
          billingNature: 'FIXED',
          fixedAmount: '50000.00',
          bniFee: '1500.00',
          regexValidator: '(a+)+$',
          endpointUrl: 'https://api.partner.mock/v1/redos/charge',
        })
      ).rejects.toMatchObject({
        statusCode: 400,
        code: 'INVALID_REGEX_PATTERN',
      });
    });

    it('TC-BIL-40 (unit): enforces FIXED <-> DYNAMIC transition rules on updateBiller', async () => {
      const service = loadBillersServiceInstance();

      await expect(
        service.updateBiller(fixtures.pln.billerId, {
          billingNature: 'FIXED',
          fixedAmount: '0.00',
        })
      ).rejects.toMatchObject({
        statusCode: 400,
        code: 'FIXED_AMOUNT_REQUIRED',
      });

      const switched = await service.updateBiller(fixtures.spotify.billerId, {
        billingNature: 'DYNAMIC',
        fixedAmount: '54990.00',
      });
      expect(switched.billingNature).toBe('DYNAMIC');
      expect(switched.fixedAmount).toBe('0.00');
    });

    it('TC-BIL-41 & TC-BIL-42 (unit): validates regex and billerCode uniqueness on updateBiller', async () => {
      const service = loadBillersServiceInstance();

      await expect(
        service.updateBiller(fixtures.pln.billerId, { regexValidator: '^{12}$' })
      ).rejects.toMatchObject({
        statusCode: 400,
        code: 'INVALID_REGEX_PATTERN',
      });

      const selfUpdate = await service.updateBiller(fixtures.spotify.billerId, {
        billerCode: 'SPOTIFY_PREM',
        displayName: 'Spotify Premium Family',
      });
      expect(selfUpdate.displayName).toBe('Spotify Premium Family');

      await expect(
        service.updateBiller(fixtures.spotify.billerId, { billerCode: 'NETFLIX_STD' })
      ).rejects.toMatchObject({
        statusCode: 409,
        code: 'BILLER_CODE_EXISTS',
      });
    });
  });

  // =========================================================================
  // Suite 6: Soft Delete, Mandate Validation & Direct API Adapter
  // =========================================================================
  describe('Suite 6: Soft Delete, Mandate Eligibility & Direct API Client', () => {
    it('TC-BIL-49 (unit): softDeleteBiller sets STATUS = INACTIVE while preserving DB row', async () => {
      const service = loadBillersServiceInstance();
      const countBefore = billersStore.billers.length;

      const deleted = await service.softDeleteBiller(fixtures.spotify.billerId);
      expect(deleted.status).toBe('INACTIVE');
      expect(billersStore.billers).toHaveLength(countBefore);
      expect(
        billersStore.billers.find((b) => b.billerId === fixtures.spotify.billerId)?.status
      ).toBe('INACTIVE');
    });

    it('TC-BIL-52: validateBillerForMandate enforces ACTIVE status and regexValidator', async () => {
      const service = loadBillersServiceInstance();

      const valid = await service.validateBillerForMandate(
        fixtures.pln.billerId,
        '512345678901'
      );
      expect(valid.billerCode).toBe('PLN_POST');

      await expect(
        service.validateBillerForMandate(fixtures.pln.billerId, 'bad-ref')
      ).rejects.toMatchObject({
        statusCode: 400,
        code: 'INVALID_CUSTOMER_REF',
      });

      await expect(
        service.validateBillerForMandate(fixtures.maintBiller.billerId, 'dimas.aditya@gmail.com')
      ).rejects.toMatchObject({
        statusCode: 503,
        code: 'BILLER_IN_MAINTENANCE',
      });

      await expect(
        service.validateBillerForMandate(fixtures.inactiveBiller.billerId, '12345678')
      ).rejects.toMatchObject({
        statusCode: 400,
        code: 'BILLER_INACTIVE',
      });

      await expect(service.validateBillerForMandate(999999, '123')).rejects.toMatchObject({
        statusCode: 404,
        code: 'BILLER_NOT_FOUND',
      });
    });

    it('TC-BIL-53: lib/direct-api-client.ts mock mode returns deterministic biller inquiry amounts', async () => {
      const resolved = path.resolve(__dirname, '../../lib/direct-api-client');
      const actualClientMod = jest.requireActual(resolved) as {
        directApiClient: {
          inquiryBill(
            endpointUrl: string,
            payload: { billerCode: string; customerRefNumber: string }
          ): Promise<{ amount: string; responseCode: string }>;
        };
      };

      const plnRes = await actualClientMod.directApiClient.inquiryBill(
        'https://api.partner.mock/v1/pln/inquiry',
        { billerCode: 'PLN_POST', customerRefNumber: '512345678901' }
      );
      expect(plnRes.responseCode).toBe('200');
      expect(plnRes.amount).toMatch(/^\d+\.\d{2}$/);
    });
  });

  // =========================================================================
  // Suite 7: Oracle Constraints, Precision, Regex Guard & Postman Parity
  // =========================================================================
  describe('Suite 7: Oracle Constraints, Decimal Math, Seeded Regexes & Postman Parity', () => {
    it('TC-BIL-54: enforces BILLERS check/unique constraints and maps ORA-* via errorHandler', () => {
      expect(() =>
        billersStore.insertBiller({
          billerCode: 'BAD_CAT',
          displayName: 'Bad Cat',
          category: 'CRYPTO' as BillerCategory,
          billingNature: 'FIXED',
          fixedAmount: '1000.00',
          endpointUrl: 'https://api.partner.mock/v1/test',
        })
      ).toThrow(/ORA-02290/);

      expect(() =>
        billersStore.insertBiller({
          billerCode: 'BAD_NAT',
          displayName: 'Bad Nat',
          category: 'SAAS',
          billingNature: 'HYBRID' as BillingNature,
          fixedAmount: '1000.00',
          endpointUrl: 'https://api.partner.mock/v1/test',
        })
      ).toThrow(/ORA-02290/);

      expect(() =>
        billersStore.insertBiller({
          billerCode: 'SPOTIFY_PREM',
          displayName: 'Dup Code',
          category: 'STREAMING',
          billingNature: 'FIXED',
          fixedAmount: '1000.00',
          endpointUrl: 'https://api.partner.mock/v1/test',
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
          { requestId: 'req-bil-ora', method: 'POST', originalUrl: '/api/v1/admin/billers' } as Request,
          mockRes,
          jest.fn()
        );
        return { status: statusCalls[0], body: jsonPayloads[0] };
      };

      expect(
        invokeHandler(Object.assign(new Error('ORA-02290: chk_billers_status'), { errorNum: 2290 }))
      ).toMatchObject({ status: 400, body: { error: { code: 'CONSTRAINT_VIOLATION' } } });

      expect(
        invokeHandler(Object.assign(new Error('ORA-00001: BILLER_CODE'), { errorNum: 1 }))
      ).toMatchObject({ status: 409, body: { error: { code: 'CONFLICT' } } });

      expect(
        invokeHandler(Object.assign(new Error('ORA-02292: child record found'), { errorNum: 2292 }))
      ).toMatchObject({ status: 409, body: { error: { code: 'RESOURCE_IN_USE' } } });
    });

    it('TC-BIL-55: decimalTransformer round-trips BillerEntity fixedAmount, bniFee, and merchantFee', () => {
      for (const sample of ['0.00', '1500.00', '54990.00', '999999.99', '9999999999999.99']) {
        const dec = Money.from(sample);
        expect(decimalTransformer.to(dec)).toBe(sample);
        const restored = decimalTransformer.from(sample) as Decimal;
        expect(restored).toBeInstanceOf(Decimal);
        expect(Money.toFixed2(restored)).toBe(sample);
      }
    });

    it('TC-BIL-56: totalPayable fee math uses decimal.js and excludes merchantFee from customer total', async () => {
      mockDirectApiClient.inquiryBill.mockResolvedValueOnce({
        amount: '1850000.10',
        customerName: 'RATNA SARI',
        responseCode: '200',
      });

      const service = loadBillersServiceInstance();
      const result = await service.inquiryBill(fixtures.pln.billerId, '512345678901');

      // bniFee = 2500.00, merchantFee = 1000.00 -> customer totalPayable = 1850000.10 + 2500.00
      expect(result.amount).toBe('1850000.10');
      expect(result.bniFee).toBe('2500.00');
      expect(result.totalPayable).toBe('1852500.10');
    });

    it('TC-BIL-59: all seeded regex patterns compile cleanly in RegExp without SyntaxError', () => {
      for (const biller of billersStore.billers) {
        if (biller.regexValidator) {
          expect(() => new RegExp(biller.regexValidator!)).not.toThrow();
        }
      }

      expect(new RegExp(fixtures.spotify.regexValidator!).test('dimas.aditya@gmail.com')).toBe(true);
      expect(new RegExp(fixtures.spotify.regexValidator!).test('not-an-email')).toBe(false);
      expect(new RegExp(fixtures.pln.regexValidator!).test('512345678901')).toBe(true);
      expect(new RegExp(fixtures.pln.regexValidator!).test('abc')).toBe(false);
      expect(new RegExp(fixtures.indihome.regexValidator!).test('123456789012')).toBe(true);
      expect(new RegExp(fixtures.indihome.regexValidator!).test('12345678901')).toBe(false);
    });

    it('TC-BIL-60: validates Postman Collection v2.1 parity for Billers folder', () => {
      const collectionPath = path.resolve(
        __dirname,
        '../../postman/wondr-subsync.postman_collection.json'
      );
      const collection = JSON.parse(fs.readFileSync(collectionPath, 'utf8'));
      const billersFolder = collection.item.find(
        (folder: { name: string }) => folder.name === 'Billers'
      );

      expect(billersFolder).toBeDefined();
      expect(billersFolder.item).toHaveLength(8);

      const serialized = JSON.stringify(billersFolder);
      expect(serialized).toContain('/api/v1/billers');
      expect(serialized).toContain('/api/v1/admin/billers');
      expect(serialized).toContain('{{customerAccessToken}}');
      expect(serialized).toContain('{{adminAccessToken}}');

      for (const item of billersFolder.item) {
        expect(item.event?.[0]?.listen).toBe('test');
      }
    });
  });
});
