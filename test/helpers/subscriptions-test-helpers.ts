import bcrypt from 'bcryptjs';
import { DataSource, EntityManager, EntityTarget, ObjectLiteral, QueryRunner } from 'typeorm';
import { Decimal, Money } from '../../lib/money';
import { AccountEntity, AccountStatus } from '../../src/accounts/accounts.model';
import { UserBiometricEntity, UserEntity } from '../../src/auth/auth.model';
import {
  BillerCategory,
  BillerEntity,
  BillerStatus,
  BillingNature,
} from '../../src/billers/billers.model';
import {
  MandateStatus,
  ManualReminderEntity,
  ManualReminderStatus,
  SubscriptionMandateEntity,
} from '../../src/subscriptions/subscriptions.model';
import { TransactionLogEntity, TransactionStatus } from '../../src/transactions/transactions.model';
import { GeneratedKeyPair, TEST_DEFAULT_PASSWORD } from './auth-test-helpers';

function makeOracleError(errorNum: number, message: string): Error & { errorNum: number } {
  const err = new Error(`ORA-${String(errorNum).padStart(5, '0')}: ${message}`) as Error & {
    errorNum: number;
  };
  err.errorNum = errorNum;
  return err;
}

interface SubscriptionsStoreSnapshot {
  users: UserEntity[];
  biometrics: UserBiometricEntity[];
  accounts: AccountEntity[];
  billers: BillerEntity[];
  mandates: SubscriptionMandateEntity[];
  manualReminders: ManualReminderEntity[];
  transactions: TransactionLogEntity[];
  seq: {
    userId: number;
    biometricId: number;
    accountId: number;
    billerId: number;
    mandateId: number;
    reminderId: number;
    transactionId: number;
  };
}

/**
 * Unified in-memory store covering Users, Biometrics, Accounts, Billers,
 * SubscriptionMandates, and TransactionLogs for Subscriptions unit/integration tests.
 */
export class InMemorySubscriptionsStore {
  public users: UserEntity[] = [];
  public biometrics: UserBiometricEntity[] = [];
  public accounts: AccountEntity[] = [];
  public billers: BillerEntity[] = [];
  public mandates: SubscriptionMandateEntity[] = [];
  public manualReminders: ManualReminderEntity[] = [];
  public transactions: TransactionLogEntity[] = [];
  public seq = {
    userId: 1,
    biometricId: 1,
    accountId: 1,
    billerId: 1,
    mandateId: 1,
    reminderId: 1,
    transactionId: 1,
  };

  reset(): void {
    this.users = [];
    this.biometrics = [];
    this.accounts = [];
    this.billers = [];
    this.mandates = [];
    this.manualReminders = [];
    this.transactions = [];
    this.seq = {
      userId: 1,
      biometricId: 1,
      accountId: 1,
      billerId: 1,
      mandateId: 1,
      reminderId: 1,
      transactionId: 1,
    };
  }

  snapshot(): SubscriptionsStoreSnapshot {
    return {
      users: this.users.map((u) => ({ ...u })),
      biometrics: this.biometrics.map((b) => ({ ...b })),
      accounts: this.accounts.map((a) => ({ ...a, balance: Money.from(a.balance) })),
      billers: this.billers.map((b) => ({
        ...b,
        fixedAmount: Money.from(b.fixedAmount),
        bniFee: Money.from(b.bniFee),
        merchantFee: Money.from(b.merchantFee),
      })),
      mandates: this.mandates.map((m) => ({
        ...m,
        lastDetectedAmount: Money.from(m.lastDetectedAmount),
        priceHikeAmount: m.priceHikeAmount != null ? Money.from(m.priceHikeAmount) : null,
      })),
      manualReminders: this.manualReminders.map((r) => ({ ...r })),
      transactions: this.transactions.map((t) => ({
        ...t,
        amount: Money.from(t.amount),
        feeAmount: Money.from(t.feeAmount),
        totalDebited: Money.from(t.totalDebited),
      })),
      seq: { ...this.seq },
    };
  }

  restore(snap: SubscriptionsStoreSnapshot): void {
    this.users = snap.users.map((u) => ({ ...u }));
    this.biometrics = snap.biometrics.map((b) => ({ ...b }));
    this.accounts = snap.accounts.map((a) => ({ ...a, balance: Money.from(a.balance) }));
    this.billers = snap.billers.map((b) => ({
      ...b,
      fixedAmount: Money.from(b.fixedAmount),
      bniFee: Money.from(b.bniFee),
      merchantFee: Money.from(b.merchantFee),
    }));
    this.mandates = snap.mandates.map((m) => ({
      ...m,
      lastDetectedAmount: Money.from(m.lastDetectedAmount),
      priceHikeAmount: m.priceHikeAmount != null ? Money.from(m.priceHikeAmount) : null,
    }));
    this.manualReminders = snap.manualReminders.map((r) => ({ ...r }));
    this.transactions = snap.transactions.map((t) => ({
      ...t,
      amount: Money.from(t.amount),
      feeAmount: Money.from(t.feeAmount),
      totalDebited: Money.from(t.totalDebited),
    }));
    this.seq = { ...snap.seq };
  }

  insertUser(input: Partial<UserEntity>): UserEntity {
    const entity = Object.assign(new UserEntity(), {
      userId: input.userId ?? this.seq.userId++,
      cifNumber: input.cifNumber!,
      email: input.email!,
      passwordHash: input.passwordHash!,
      fullName: input.fullName!,
      phoneNumber: input.phoneNumber!,
      status: input.status ?? 'ACTIVE',
      createdAt: input.createdAt ?? new Date('2026-12-01T00:00:00.000Z'),
    });
    this.users.push(entity);
    return entity;
  }

  saveBiometric(input: Partial<UserBiometricEntity>): UserBiometricEntity {
    if (input.biometricId) {
      const idx = this.biometrics.findIndex((b) => b.biometricId === input.biometricId);
      if (idx >= 0) {
        const updated = Object.assign(this.biometrics[idx], input);
        this.biometrics[idx] = updated;
        return updated;
      }
    }
    const entity = Object.assign(new UserBiometricEntity(), {
      biometricId: this.seq.biometricId++,
      userId: input.userId!,
      deviceId: input.deviceId!,
      publicKey: input.publicKey!,
      isActive: input.isActive ?? true,
      createdAt: input.createdAt ?? new Date('2026-12-01T00:00:00.000Z'),
      lastUsedAt: input.lastUsedAt ?? null,
    });
    this.biometrics.push(entity);
    return entity;
  }

  insertAccount(input: {
    userId: number;
    accountNumber: string;
    accountType?: string;
    balance: Decimal.Value;
    status?: AccountStatus;
  }): AccountEntity {
    const entity = Object.assign(new AccountEntity(), {
      accountId: this.seq.accountId++,
      userId: input.userId,
      accountNumber: input.accountNumber,
      accountType: input.accountType ?? 'BNI TAPLUS',
      balance: Money.from(input.balance),
      currency: 'IDR',
      status: input.status ?? 'ACTIVE',
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
    });
    this.accounts.push(entity);
    return entity;
  }

  insertBiller(input: {
    billerCode: string;
    displayName: string;
    category: BillerCategory;
    billingNature: BillingNature;
    fixedAmount?: Decimal.Value;
    bniFee?: Decimal.Value;
    merchantFee?: Decimal.Value;
    regexValidator?: string | null;
    endpointUrl: string;
    status?: BillerStatus;
    defaultBillingDay?: number | null;
  }): BillerEntity {
    const entity = Object.assign(new BillerEntity(), {
      billerId: this.seq.billerId++,
      billerCode: input.billerCode,
      displayName: input.displayName,
      category: input.category,
      billingNature: input.billingNature,
      fixedAmount: Money.from(input.fixedAmount ?? '0.00'),
      bniFee: Money.from(input.bniFee ?? '0.00'),
      merchantFee: Money.from(input.merchantFee ?? '0.00'),
      regexValidator: input.regexValidator ?? null,
      endpointUrl: input.endpointUrl,
      logoUrl: null,
      status: input.status ?? 'ACTIVE',
      defaultBillingDay: input.defaultBillingDay ?? null,
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
    });
    this.billers.push(entity);
    return entity;
  }

  saveMandate(
    input: Omit<Partial<SubscriptionMandateEntity>, 'lastDetectedAmount' | 'priceHikeAmount'> & {
      lastDetectedAmount?: Decimal.Value;
      priceHikeAmount?: Decimal.Value | null;
    }
  ): SubscriptionMandateEntity {
    const billingCycleDay = input.billingCycleDay;
    if (
      billingCycleDay !== undefined &&
      (!Number.isInteger(billingCycleDay) || billingCycleDay < 1 || billingCycleDay > 31)
    ) {
      throw makeOracleError(2290, 'check constraint (chk_mandates_cycle) violated');
    }

    const status = (input.status ?? 'ACTIVE') as MandateStatus;
    if (!['ACTIVE', 'PAUSED', 'TERMINATED'].includes(status)) {
      throw makeOracleError(2290, 'check constraint (chk_mandates_status) violated');
    }

    if (input.mandateId) {
      const idx = this.mandates.findIndex((m) => m.mandateId === input.mandateId);
      if (idx >= 0) {
        const current = this.mandates[idx];
        const nextUserId = input.userId ?? current.userId;
        const nextBillerId = input.billerId ?? current.billerId;
        const nextRef = input.customerRefNumber ?? current.customerRefNumber;

        if (
          this.mandates.some(
            (m) =>
              m.mandateId !== current.mandateId &&
              m.userId === nextUserId &&
              m.billerId === nextBillerId &&
              m.customerRefNumber === nextRef
          )
        ) {
          throw makeOracleError(1, 'unique constraint (uq_user_biller_ref) violated');
        }

        const updated = Object.assign(current, input, {
          status,
          lastDetectedAmount:
            input.lastDetectedAmount !== undefined
              ? Money.from(input.lastDetectedAmount)
              : current.lastDetectedAmount,
          priceHikeAmount:
            input.priceHikeAmount !== undefined
              ? input.priceHikeAmount === null
                ? null
                : Money.from(input.priceHikeAmount)
              : (current.priceHikeAmount ?? null),
        });
        this.mandates[idx] = updated;
        return updated;
      }
    }

    if (
      this.mandates.some(
        (m) =>
          m.userId === input.userId &&
          m.billerId === input.billerId &&
          m.customerRefNumber === input.customerRefNumber
      )
    ) {
      throw makeOracleError(1, 'unique constraint (uq_user_biller_ref) violated');
    }

    const entity = Object.assign(new SubscriptionMandateEntity(), {
      mandateId: this.seq.mandateId++,
      userId: input.userId!,
      accountId: input.accountId!,
      billerId: input.billerId!,
      customerRefNumber: input.customerRefNumber!,
      billingCycleDay: input.billingCycleDay!,
      biometricToken: input.biometricToken!,
      isBiometricVerified: input.isBiometricVerified ?? true,
      status,
      lastDetectedAmount: Money.from(input.lastDetectedAmount ?? '0.00'),
      priceHikeAmount:
        input.priceHikeAmount !== undefined && input.priceHikeAmount !== null
          ? Money.from(input.priceHikeAmount)
          : null,
      priceHikeDetectedAt: input.priceHikeDetectedAt ?? null,
      priceHikeAckAt: input.priceHikeAckAt ?? null,
      createdAt: input.createdAt ?? new Date('2026-12-01T00:00:00.000Z'),
    });
    this.mandates.push(entity);
    return entity;
  }

  saveManualReminder(input: Partial<ManualReminderEntity>): ManualReminderEntity {
    if (input.reminderId) {
      const idx = this.manualReminders.findIndex((r) => r.reminderId === input.reminderId);
      if (idx >= 0) {
        const updated = Object.assign(this.manualReminders[idx], input);
        this.manualReminders[idx] = updated;
        return updated;
      }
    }
    const entity = Object.assign(new ManualReminderEntity(), {
      reminderId: this.seq.reminderId++,
      userId: input.userId!,
      billerId: input.billerId!,
      customerRefNumber: input.customerRefNumber!,
      dueDay: input.dueDay!,
      status: (input.status ?? 'ACTIVE') as ManualReminderStatus,
      createdAt: input.createdAt ?? new Date('2026-12-01T00:00:00.000Z'),
    });
    this.manualReminders.push(entity);
    return entity;
  }

  insertTransaction(input: {
    mandateId: number;
    amount: Decimal.Value;
    feeAmount: Decimal.Value;
    status: TransactionStatus;
    responseCode?: string | null;
    failureReason?: string | null;
    failureCode?: TransactionLogEntity['failureCode'];
    retryCount?: number;
    idempotencyKey: string;
    executedAt?: Date;
  }): TransactionLogEntity {
    const entity = Object.assign(new TransactionLogEntity(), {
      transactionId: this.seq.transactionId++,
      mandateId: input.mandateId,
      amount: Money.from(input.amount),
      feeAmount: Money.from(input.feeAmount),
      totalDebited: Money.add(input.amount, input.feeAmount),
      status: input.status,
      responseCode: input.responseCode ?? null,
      failureReason: input.failureReason ?? null,
      failureCode: input.failureCode ?? null,
      retryCount: input.retryCount ?? 0,
      idempotencyKey: input.idempotencyKey,
      executedAt: input.executedAt ?? new Date('2026-12-01T05:15:00.000Z'),
    });
    this.transactions.push(entity);
    return entity;
  }

  seedDefaults(rsaKeyPair: GeneratedKeyPair, ecKeyPair: GeneratedKeyPair) {
    this.reset();
    const passwordHash = bcrypt.hashSync(TEST_DEFAULT_PASSWORD, 10);

    const dimas = this.insertUser({
      cifNumber: 'CIF991001',
      email: 'dimas.aditya@gmail.com',
      passwordHash,
      fullName: 'Dimas Aditya',
      phoneNumber: '081298765432',
    });
    const ratna = this.insertUser({
      cifNumber: 'CIF991002',
      email: 'ratna.sari@gmail.com',
      passwordHash,
      fullName: 'Ratna Sari',
      phoneNumber: '081387654321',
    });
    const emptyUser = this.insertUser({
      userId: 99,
      cifNumber: 'CIF991099',
      email: 'empty.user@gmail.com',
      passwordHash,
      fullName: 'Empty User',
      phoneNumber: '081200000099',
    });

    const dimasRsaBio = this.saveBiometric({
      userId: dimas.userId,
      deviceId: 'device-rsa-dimas-001',
      publicKey: rsaKeyPair.publicKeyBase64,
      isActive: true,
    });
    const dimasEcBio = this.saveBiometric({
      userId: dimas.userId,
      deviceId: 'device-ec-dimas-001',
      publicKey: ecKeyPair.publicKeyBase64,
      isActive: true,
    });
    const dimasRevokedBio = this.saveBiometric({
      userId: dimas.userId,
      deviceId: 'device-revoked-001',
      publicKey: rsaKeyPair.publicKeyBase64,
      isActive: false,
    });
    const ratnaRsaBio = this.saveBiometric({
      userId: ratna.userId,
      deviceId: 'device-rsa-ratna-001',
      publicKey: rsaKeyPair.publicKeyBase64,
      isActive: true,
    });

    const dimasActiveAcc = this.insertAccount({
      userId: dimas.userId,
      accountNumber: '0987654321',
      accountType: 'BNI TAPLUS MUDA',
      balance: '8500000.00',
      status: 'ACTIVE',
    });
    const ratnaActiveAcc = this.insertAccount({
      userId: ratna.userId,
      accountNumber: '0123456789',
      accountType: 'BNI TAPLUS BISNIS',
      balance: '18250000.00',
      status: 'ACTIVE',
    });
    const dimasDormantAcc = this.insertAccount({
      userId: dimas.userId,
      accountNumber: '0987654322',
      accountType: 'BNI TAPLUS',
      balance: '500000.00',
      status: 'DORMANT',
    });
    const dimasBlockedAcc = this.insertAccount({
      userId: dimas.userId,
      accountNumber: '0987654323',
      accountType: 'BNI TAPLUS',
      balance: '250000.00',
      status: 'BLOCKED',
    });

    const spotify = this.insertBiller({
      billerCode: 'SPOTIFY_PREM',
      displayName: 'Spotify Premium',
      category: 'STREAMING',
      billingNature: 'FIXED',
      fixedAmount: '54990.00',
      bniFee: '1500.00',
      merchantFee: '0.00',
      regexValidator: '^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$',
      endpointUrl: 'https://api.partner.mock/v1/spotify/charge',
      status: 'ACTIVE',
    });
    const netflix = this.insertBiller({
      billerCode: 'NETFLIX_STD',
      displayName: 'Netflix Standard',
      category: 'STREAMING',
      billingNature: 'FIXED',
      fixedAmount: '186000.00',
      bniFee: '2000.00',
      merchantFee: '0.00',
      regexValidator: '^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$',
      endpointUrl: 'https://api.partner.mock/v1/netflix/charge',
      status: 'ACTIVE',
    });
    const pln = this.insertBiller({
      billerCode: 'PLN_POST',
      displayName: 'PLN Pascabayar',
      category: 'UTILITIES',
      billingNature: 'DYNAMIC',
      fixedAmount: '0.00',
      bniFee: '2500.00',
      merchantFee: '1000.00',
      regexValidator: '^[0-9]{11,12}$',
      endpointUrl: 'https://api.partner.mock/v1/pln/inquiry',
      status: 'ACTIVE',
    });
    const indihome = this.insertBiller({
      billerCode: 'TELKOM_INDI',
      displayName: 'Indihome Fiber',
      category: 'TELCO',
      billingNature: 'DYNAMIC',
      fixedAmount: '0.00',
      bniFee: '2500.00',
      merchantFee: '1500.00',
      regexValidator: '^[0-9]{12}$',
      endpointUrl: 'https://api.partner.mock/v1/indihome/inquiry',
      status: 'ACTIVE',
    });
    const notionSaas = this.insertBiller({
      billerCode: 'NOTION_PRO',
      displayName: 'Notion Plus',
      category: 'SAAS',
      billingNature: 'FIXED',
      fixedAmount: '150000.00',
      bniFee: '1500.00',
      merchantFee: '500.00',
      regexValidator: null,
      endpointUrl: 'https://api.partner.mock/v1/notion/charge',
      status: 'ACTIVE',
    });
    const maintBiller = this.insertBiller({
      billerCode: 'VIDIO_PREM',
      displayName: 'Vidio Premier',
      category: 'STREAMING',
      billingNature: 'FIXED',
      fixedAmount: '39000.00',
      bniFee: '1000.00',
      merchantFee: '0.00',
      regexValidator: '^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$',
      endpointUrl: 'https://api.partner.mock/v1/vidio/charge',
      status: 'MAINTENANCE',
    });
    const inactiveBiller = this.insertBiller({
      billerCode: 'LEGACY_TV',
      displayName: 'Legacy Cable TV',
      category: 'STREAMING',
      billingNature: 'FIXED',
      fixedAmount: '99000.00',
      bniFee: '1500.00',
      merchantFee: '0.00',
      regexValidator: '^[0-9]{8}$',
      endpointUrl: 'https://api.partner.mock/v1/legacy/charge',
      status: 'INACTIVE',
    });

    const mDimasSpotify = this.saveMandate({
      userId: dimas.userId,
      accountId: dimasActiveAcc.accountId,
      billerId: spotify.billerId,
      customerRefNumber: 'dimas.aditya@gmail.com',
      billingCycleDay: 25,
      biometricToken: 'a'.repeat(64),
      isBiometricVerified: true,
      status: 'ACTIVE',
      lastDetectedAmount: '54990.00',
    });
    const mDimasNetflix = this.saveMandate({
      userId: dimas.userId,
      accountId: dimasActiveAcc.accountId,
      billerId: netflix.billerId,
      customerRefNumber: 'dimas.aditya@gmail.com',
      billingCycleDay: 31,
      biometricToken: 'b'.repeat(64),
      isBiometricVerified: true,
      status: 'ACTIVE',
      lastDetectedAmount: '186000.00',
    });
    const mRatnaPln = this.saveMandate({
      userId: ratna.userId,
      accountId: ratnaActiveAcc.accountId,
      billerId: pln.billerId,
      customerRefNumber: '512345678901',
      billingCycleDay: 20,
      biometricToken: 'c'.repeat(64),
      isBiometricVerified: true,
      status: 'ACTIVE',
      lastDetectedAmount: '1850000.00',
    });
    const mDimasNotionPaused = this.saveMandate({
      userId: dimas.userId,
      accountId: dimasActiveAcc.accountId,
      billerId: notionSaas.billerId,
      customerRefNumber: 'dimas-ws',
      billingCycleDay: 15,
      biometricToken: 'd'.repeat(64),
      isBiometricVerified: true,
      status: 'PAUSED',
      lastDetectedAmount: '150000.00',
    });
    const mDimasIndiTerminated = this.saveMandate({
      userId: dimas.userId,
      accountId: dimasActiveAcc.accountId,
      billerId: indihome.billerId,
      customerRefNumber: '123456789012',
      billingCycleDay: 10,
      biometricToken: 'e'.repeat(64),
      isBiometricVerified: true,
      status: 'TERMINATED',
      lastDetectedAmount: '425000.00',
    });
    const mDimasLegacyPaused = this.saveMandate({
      userId: dimas.userId,
      accountId: dimasActiveAcc.accountId,
      billerId: inactiveBiller.billerId,
      customerRefNumber: '12345678',
      billingCycleDay: 12,
      biometricToken: 'f'.repeat(64),
      isBiometricVerified: true,
      status: 'PAUSED',
      lastDetectedAmount: '99000.00',
    });

    const txSpotify = this.insertTransaction({
      mandateId: mDimasSpotify.mandateId,
      amount: '54990.00',
      feeAmount: '1500.00',
      status: 'SUCCESS',
      responseCode: '200',
      idempotencyKey: 'seed-subsync-m1-2026-11',
      executedAt: new Date('2026-11-25T05:15:00.000Z'),
    });
    const txPln = this.insertTransaction({
      mandateId: mRatnaPln.mandateId,
      amount: '1850000.00',
      feeAmount: '2500.00',
      status: 'RETRY_QUEUE',
      responseCode: '504',
      failureReason: 'Partner Direct API Gateway Timeout',
      retryCount: 1,
      idempotencyKey: 'seed-subsync-m3-2026-11',
      executedAt: new Date('2026-11-20T05:15:00.000Z'),
    });

    return {
      users: { dimas, ratna, emptyUser },
      biometrics: { dimasRsaBio, dimasEcBio, dimasRevokedBio, ratnaRsaBio },
      accounts: { dimasActiveAcc, ratnaActiveAcc, dimasDormantAcc, dimasBlockedAcc },
      billers: { spotify, netflix, pln, indihome, notionSaas, maintBiller, inactiveBiller },
      mandates: {
        mDimasSpotify,
        mDimasNetflix,
        mRatnaPln,
        mDimasNotionPaused,
        mDimasIndiTerminated,
        mDimasLegacyPaused,
      },
      transactions: { txSpotify, txPln },
    };
  }
}

function hydrateMandate(
  row: SubscriptionMandateEntity,
  store: InMemorySubscriptionsStore
): SubscriptionMandateEntity {
  const biller = store.billers.find((b) => b.billerId === row.billerId);
  const account = store.accounts.find((a) => a.accountId === row.accountId);
  return Object.assign(new SubscriptionMandateEntity(), {
    ...row,
    lastDetectedAmount: Money.from(row.lastDetectedAmount),
    priceHikeAmount: row.priceHikeAmount != null ? Money.from(row.priceHikeAmount) : null,
    createdAt: new Date(row.createdAt.getTime()),
    biller: biller ? { ...biller, fixedAmount: Money.from(biller.fixedAmount), bniFee: Money.from(biller.bniFee), merchantFee: Money.from(biller.merchantFee) } : undefined,
    account: account ? { ...account, balance: Money.from(account.balance) } : undefined,
  });
}

function matchesWhere(row: Record<string, unknown>, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (expected === undefined) return true;
    if (expected && typeof expected === 'object') {
      const op = expected as { type?: string; value?: unknown; _type?: string; _value?: unknown };
      const opType = op.type ?? op._type;
      const opValue = op.value ?? op._value;
      if (opType === 'in' && Array.isArray(opValue)) {
        return opValue.includes(row[key]);
      }
    }
    return row[key] === expected;
  });
}

export function createMockSubscriptionsDataSource(store: InMemorySubscriptionsStore): DataSource {
  const getCollection = <T extends ObjectLiteral>(entityClass: EntityTarget<T>): T[] => {
    if (entityClass === UserEntity) return store.users as unknown as T[];
    if (entityClass === UserBiometricEntity) return store.biometrics as unknown as T[];
    if (entityClass === AccountEntity) return store.accounts as unknown as T[];
    if (entityClass === BillerEntity) return store.billers as unknown as T[];
    if (entityClass === SubscriptionMandateEntity) return store.mandates as unknown as T[];
    if (entityClass === ManualReminderEntity) return store.manualReminders as unknown as T[];
    if (entityClass === TransactionLogEntity) return store.transactions as unknown as T[];
    return [];
  };

  const cloneRow = <T extends ObjectLiteral>(entityClass: EntityTarget<T>, row: T): T => {
    if (entityClass === SubscriptionMandateEntity) {
      return hydrateMandate(row as unknown as SubscriptionMandateEntity, store) as unknown as T;
    }
    if (entityClass === AccountEntity) {
      const a = row as unknown as AccountEntity;
      return Object.assign(new AccountEntity(), { ...a, balance: Money.from(a.balance) }) as unknown as T;
    }
    if (entityClass === BillerEntity) {
      const b = row as unknown as BillerEntity;
      return Object.assign(new BillerEntity(), {
        ...b,
        fixedAmount: Money.from(b.fixedAmount),
        bniFee: Money.from(b.bniFee),
        merchantFee: Money.from(b.merchantFee),
      }) as unknown as T;
    }
    return { ...(row as Record<string, unknown>) } as T;
  };

  const makeRepo = <T extends ObjectLiteral>(entityClass: EntityTarget<T>) => ({
    create(data: Partial<T>): T {
      return { ...(data as Record<string, unknown>) } as T;
    },
    async findOne(options: {
      where?: Record<string, unknown> | Record<string, unknown>[];
    }): Promise<T | null> {
      const rows = getCollection(entityClass);
      if (!options?.where) return rows[0] ? cloneRow(entityClass, rows[0]) : null;
      const clauses = Array.isArray(options.where) ? options.where : [options.where];
      const found = rows.find((row) =>
        clauses.some((clause) => matchesWhere(row as Record<string, unknown>, clause))
      );
      return found ? cloneRow(entityClass, found) : null;
    },
    async findOneBy(where: Record<string, unknown>): Promise<T | null> {
      const rows = getCollection(entityClass);
      const found = rows.find((row) => matchesWhere(row as Record<string, unknown>, where));
      return found ? cloneRow(entityClass, found) : null;
    },
    async find(options?: {
      where?: Record<string, unknown>;
      order?: Record<string, 'ASC' | 'DESC'>;
      take?: number;
      skip?: number;
    }): Promise<T[]> {
      let rows = getCollection(entityClass);
      if (options?.where) {
        rows = rows.filter((row) => matchesWhere(row as Record<string, unknown>, options.where!));
      }
      if (options?.order) {
        const entries = Object.entries(options.order);
        rows = [...rows].sort((a, b) => {
          for (const [k, dir] of entries) {
            const av = (a as Record<string, unknown>)[k];
            const bv = (b as Record<string, unknown>)[k];
            if (av instanceof Date && bv instanceof Date) {
              const diff = av.getTime() - bv.getTime();
              if (diff !== 0) return dir === 'DESC' ? -diff : diff;
            } else if (typeof av === 'number' && typeof bv === 'number') {
              if (av !== bv) return dir === 'DESC' ? bv - av : av - bv;
            }
          }
          return 0;
        });
      }
      if (options?.skip !== undefined || options?.take !== undefined) {
        const start = options?.skip ?? 0;
        const end = options?.take !== undefined ? start + options.take : undefined;
        rows = rows.slice(start, end);
      }
      return rows.map((r) => cloneRow(entityClass, r));
    },
    async save(entity: Partial<T>): Promise<T> {
      if (entityClass === SubscriptionMandateEntity) {
        return cloneRow(
          entityClass,
          store.saveMandate(entity as Partial<SubscriptionMandateEntity>) as unknown as T
        );
      }
      if (entityClass === ManualReminderEntity) {
        return cloneRow(
          entityClass,
          store.saveManualReminder(entity as Partial<ManualReminderEntity>) as unknown as T
        );
      }
      if (entityClass === UserBiometricEntity) {
        return cloneRow(
          entityClass,
          store.saveBiometric(entity as Partial<UserBiometricEntity>) as unknown as T
        );
      }
      const rows = getCollection(entityClass);
      rows.push(entity as T);
      return cloneRow(entityClass, entity as T);
    },
    async update(criteria: Record<string, unknown>, partial: Partial<T>): Promise<{ affected: number }> {
      const rows = getCollection(entityClass);
      let affected = 0;
      for (const row of rows) {
        if (matchesWhere(row as Record<string, unknown>, criteria)) {
          Object.assign(row, partial);
          affected += 1;
        }
      }
      return { affected };
    },
    async count(options?: { where?: Record<string, unknown> }): Promise<number> {
      const rows = getCollection(entityClass);
      if (!options?.where) return rows.length;
      return rows.filter((r) => matchesWhere(r as Record<string, unknown>, options.where!)).length;
    },
    createQueryBuilder() {
      const predicates: Array<(row: Record<string, unknown>) => boolean> = [];
      let takeVal: number | undefined;
      let skipVal = 0;
      let orderDir: 'ASC' | 'DESC' = 'ASC';

      const builder = {
        leftJoinAndSelect() {
          return builder;
        },
        innerJoinAndSelect() {
          return builder;
        },
        where(clause: string, params?: Record<string, unknown>) {
          if (params) {
            predicates.push((row) =>
              Object.entries(params).every(([k, v]) => {
                if (v === undefined) return true;
                if (k === 'category' && entityClass === SubscriptionMandateEntity) {
                  const hydrated = hydrateMandate(
                    row as unknown as SubscriptionMandateEntity,
                    store
                  );
                  return hydrated.biller?.category === v;
                }
                if (Array.isArray(v) && clause.toLowerCase().includes('in')) {
                  return v.includes(row[k] ?? row.status);
                }
                return k in row ? row[k] === v : true;
              })
            );
          }
          return builder;
        },
        andWhere(clause: string, params?: Record<string, unknown>) {
          return builder.where(clause, params);
        },
        orderBy(_col: string, dir: 'ASC' | 'DESC' = 'ASC') {
          orderDir = dir;
          return builder;
        },
        addOrderBy() {
          return builder;
        },
        skip(offset: number) {
          skipVal = offset;
          return builder;
        },
        take(limit: number) {
          takeVal = limit;
          return builder;
        },
        async getOne(): Promise<T | null> {
          const rows = getCollection(entityClass);
          const found = rows.find((r) =>
            predicates.every((fn) => fn(r as Record<string, unknown>))
          );
          return found ? cloneRow(entityClass, found) : null;
        },
        async getMany(): Promise<T[]> {
          const rows = getCollection(entityClass).filter((r) =>
            predicates.every((fn) => fn(r as Record<string, unknown>))
          );
          rows.sort((a, b) => {
            const av = Number((a as Record<string, unknown>).mandateId ?? (a as Record<string, unknown>).transactionId ?? 0);
            const bv = Number((b as Record<string, unknown>).mandateId ?? (b as Record<string, unknown>).transactionId ?? 0);
            return orderDir === 'DESC' ? bv - av : av - bv;
          });
          const sliced =
            takeVal !== undefined ? rows.slice(skipVal, skipVal + takeVal) : rows.slice(skipVal);
          return sliced.map((r) => cloneRow(entityClass, r));
        },
        async getManyAndCount(): Promise<[T[], number]> {
          const rows = await builder.getMany();
          return [rows, rows.length];
        },
      };
      return builder;
    },
  });

  const manager = {
    getRepository: <T extends ObjectLiteral>(entity: EntityTarget<T>) => makeRepo(entity),
    save: async <T extends ObjectLiteral>(entityOrTarget: EntityTarget<T> | T, maybeEntity?: T) => {
      if (typeof entityOrTarget === 'function') {
        return makeRepo(entityOrTarget).save(maybeEntity as Partial<T>);
      }
      const ctor = (entityOrTarget as ObjectLiteral).constructor as EntityTarget<T>;
      return makeRepo(ctor).save(entityOrTarget as Partial<T>);
    },
  } as unknown as EntityManager;

  return {
    isInitialized: true,
    options: { type: 'oracle', synchronize: false },
    getRepository: <T extends ObjectLiteral>(entity: EntityTarget<T>) => makeRepo(entity),
    createQueryRunner: () => {
      let snap: SubscriptionsStoreSnapshot | null = null;
      let active = false;
      return {
        manager,
        connect: jest.fn(async () => undefined),
        startTransaction: jest.fn(async () => {
          snap = store.snapshot();
          active = true;
        }),
        commitTransaction: jest.fn(async () => {
          snap = null;
          active = false;
        }),
        rollbackTransaction: jest.fn(async () => {
          if (active && snap) {
            store.restore(snap);
          }
          snap = null;
          active = false;
        }),
        release: jest.fn(async () => {
          active = false;
        }),
      } as unknown as QueryRunner;
    },
    query: jest.fn(async () => [{ OK: 1 }]),
  } as unknown as DataSource;
}
