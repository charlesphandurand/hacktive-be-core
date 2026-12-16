import bcrypt from 'bcryptjs';
import { DataSource, EntityManager, EntityTarget, ObjectLiteral, QueryRunner } from 'typeorm';
import { DirectChargeRequest, DirectChargeResponse, DirectInquiryRequest, DirectInquiryResponse } from '../../lib/direct-api-client';
import { Decimal, Money } from '../../lib/money';
import { AccountEntity, AccountStatus } from '../../src/accounts/accounts.model';
import { AdminRole, AdminStatus, AdminUserEntity, UserEntity, UserStatus } from '../../src/auth/auth.model';
import { BillerCategory, BillerEntity, BillerStatus, BillingNature } from '../../src/billers/billers.model';
import {
  NotificationCategory,
  NotificationChannel,
  NotificationDeliveryStatus,
  NotificationEntity,
  NotificationPreferenceEntity,
  UserDeviceTokenEntity,
} from '../../src/notifications/notifications.model';
import {
  MandateStatus,
  ManualReminderEntity,
  ManualReminderStatus,
  SubscriptionMandateEntity,
} from '../../src/subscriptions/subscriptions.model';
import { TransactionLogEntity, TransactionStatus } from '../../src/transactions/transactions.model';
import { ensureTestAuthEnv, TEST_DEFAULT_PASSWORD } from './auth-test-helpers';

export const TX_VALID_STATUSES: readonly TransactionStatus[] = [
  'PENDING',
  'SUCCESS',
  'FAILED',
  'RETRY_QUEUE',
];

export function ensureTestTransactionsEnv(): void {
  ensureTestAuthEnv();
  process.env.EXPO_PUSH_ENABLED = 'false';
  process.env.DIRECT_API_MOCK_MODE = 'true';
  process.env.TZ = 'Asia/Jakarta';
}

export function makeOracleError(errorNum: number, message: string): Error & { errorNum: number } {
  const err = new Error(`ORA-${String(errorNum).padStart(5, '0')}: ${message}`) as Error & {
    errorNum: number;
  };
  err.errorNum = errorNum;
  return err;
}

export interface MockDirectApiClient {
  inquiryBill: jest.Mock<Promise<DirectInquiryResponse>, [string, DirectInquiryRequest]>;
  chargeBill: jest.Mock<Promise<DirectChargeResponse>, [string, DirectChargeRequest]>;
  setInquiryBehavior: (
    fn: (endpointUrl: string, payload: DirectInquiryRequest) => Promise<DirectInquiryResponse> | DirectInquiryResponse
  ) => void;
  setChargeBehavior: (
    fn: (endpointUrl: string, payload: DirectChargeRequest) => Promise<DirectChargeResponse> | DirectChargeResponse
  ) => void;
  reset: () => void;
}

export function createMockDirectApiClient(store?: InMemoryTransactionsStore): MockDirectApiClient {
  let inquiryHandler:
    | ((endpointUrl: string, payload: DirectInquiryRequest) => Promise<DirectInquiryResponse> | DirectInquiryResponse)
    | null = null;
  let chargeHandler:
    | ((endpointUrl: string, payload: DirectChargeRequest) => Promise<DirectChargeResponse> | DirectChargeResponse)
    | null = null;

  const inquiryBill = jest.fn(async (endpointUrl: string, payload: DirectInquiryRequest) => {
    store?.events.push('directApi.inquiryBill');
    if (inquiryHandler) {
      return inquiryHandler(endpointUrl, payload);
    }
    if (payload.billerCode === 'PLN_POST') {
      return { amount: '1850000.00', customerName: 'RATNA SARI', responseCode: '200', billingCycleDay: 20 };
    }
    if (payload.billerCode === 'TELKOM_INDI') {
      return { amount: '425000.00', customerName: 'DIMAS ADITYA', responseCode: '200', billingCycleDay: 15 };
    }
    return { amount: '100000.00', customerName: 'SUBSCRIBER', responseCode: '200' };
  });

  const chargeBill = jest.fn(async (endpointUrl: string, payload: DirectChargeRequest) => {
    store?.events.push('directApi.chargeBill');
    if (chargeHandler) {
      return chargeHandler(endpointUrl, payload);
    }
    return { responseCode: '200', partnerRef: 'MOCK-PARTNER-REF-001' };
  });

  return {
    inquiryBill,
    chargeBill,
    setInquiryBehavior(fn) {
      inquiryHandler = fn;
    },
    setChargeBehavior(fn) {
      chargeHandler = fn;
    },
    reset() {
      inquiryHandler = null;
      chargeHandler = null;
      inquiryBill.mockClear();
      chargeBill.mockClear();
    },
  };
}

interface TransactionsStoreSnapshot {
  users: UserEntity[];
  admins: AdminUserEntity[];
  accounts: AccountEntity[];
  billers: BillerEntity[];
  mandates: SubscriptionMandateEntity[];
  manualReminders: ManualReminderEntity[];
  transactions: TransactionLogEntity[];
  preferences: NotificationPreferenceEntity[];
  notifications: NotificationEntity[];
  deviceTokens: UserDeviceTokenEntity[];
  seq: {
    userId: number;
    adminId: number;
    accountId: number;
    billerId: number;
    mandateId: number;
    reminderId: number;
    transactionId: number;
    prefId: number;
    notificationId: number;
    deviceTokenId: number;
  };
}

/**
 * Unified in-memory Oracle mock store covering Users, Admins, Accounts, Billers,
 * Mandates, TransactionLogs, NotificationPreferences, Notifications, and DeviceTokens.
 */
export class InMemoryTransactionsStore {
  public users: UserEntity[] = [];
  public admins: AdminUserEntity[] = [];
  public accounts: AccountEntity[] = [];
  public billers: BillerEntity[] = [];
  public mandates: SubscriptionMandateEntity[] = [];
  public manualReminders: ManualReminderEntity[] = [];
  public transactions: TransactionLogEntity[] = [];
  public preferences: NotificationPreferenceEntity[] = [];
  public notifications: NotificationEntity[] = [];
  public deviceTokens: UserDeviceTokenEntity[] = [];
  public events: string[] = [];
  public nextLockError: Error | null = null;
  public seq = {
    userId: 1,
    adminId: 1,
    accountId: 1,
    billerId: 1,
    mandateId: 1,
    reminderId: 1,
    transactionId: 1,
    prefId: 1,
    notificationId: 1,
    deviceTokenId: 1,
  };

  reset(): void {
    this.users = [];
    this.admins = [];
    this.accounts = [];
    this.billers = [];
    this.mandates = [];
    this.manualReminders = [];
    this.transactions = [];
    this.preferences = [];
    this.notifications = [];
    this.deviceTokens = [];
    this.events = [];
    this.nextLockError = null;
    this.seq = {
      userId: 1,
      adminId: 1,
      accountId: 1,
      billerId: 1,
      mandateId: 1,
      reminderId: 1,
      transactionId: 1,
      prefId: 1,
      notificationId: 1,
      deviceTokenId: 1,
    };
  }

  snapshot(): TransactionsStoreSnapshot {
    return {
      users: this.users.map((u) => ({ ...u })),
      admins: this.admins.map((a) => ({ ...a })),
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
      preferences: this.preferences.map((p) => ({ ...p })),
      notifications: this.notifications.map((n) => ({ ...n })),
      deviceTokens: this.deviceTokens.map((d) => ({ ...d })),
      seq: { ...this.seq },
    };
  }

  restore(snap: TransactionsStoreSnapshot): void {
    this.users = snap.users.map((u) => ({ ...u }));
    this.admins = snap.admins.map((a) => ({ ...a }));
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
    this.preferences = snap.preferences.map((p) => ({ ...p }));
    this.notifications = snap.notifications.map((n) => ({ ...n })),
    this.deviceTokens = snap.deviceTokens.map((d) => ({ ...d }));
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
      status: (input.status ?? 'ACTIVE') as UserStatus,
      createdAt: input.createdAt ?? new Date('2026-12-01T00:00:00.000Z'),
    });
    this.users.push(entity);
    return entity;
  }

  insertAdmin(input: Partial<AdminUserEntity>): AdminUserEntity {
    const entity = Object.assign(new AdminUserEntity(), {
      adminId: input.adminId ?? this.seq.adminId++,
      username: input.username!,
      email: input.email!,
      passwordHash: input.passwordHash!,
      fullName: input.fullName!,
      role: (input.role ?? 'ADMIN_OPS') as AdminRole,
      status: (input.status ?? 'ACTIVE') as AdminStatus,
      createdAt: input.createdAt ?? new Date('2026-12-01T00:00:00.000Z'),
    });
    this.admins.push(entity);
    return entity;
  }

  saveAccount(
    input: Omit<Partial<AccountEntity>, 'balance'> & { balance?: Decimal.Value }
  ): AccountEntity {
    const nextBalance = input.balance !== undefined ? Money.from(input.balance) : undefined;
    if (nextBalance && Money.lt(nextBalance, 0)) {
      throw makeOracleError(2290, 'check constraint (chk_accounts_balance) violated');
    }

    if (input.accountId) {
      const idx = this.accounts.findIndex((a) => a.accountId === input.accountId);
      if (idx >= 0) {
        const updated = Object.assign(this.accounts[idx], input, {
          balance: nextBalance ?? this.accounts[idx].balance,
        });
        this.accounts[idx] = updated;
        return updated;
      }
    }

    const entity = Object.assign(new AccountEntity(), {
      accountId: this.seq.accountId++,
      userId: input.userId!,
      accountNumber: input.accountNumber!,
      accountType: input.accountType ?? 'BNI TAPLUS',
      balance: nextBalance ?? Money.from('0.00'),
      currency: input.currency ?? 'IDR',
      status: (input.status ?? 'ACTIVE') as AccountStatus,
      createdAt: input.createdAt ?? new Date('2026-12-01T00:00:00.000Z'),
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
    if (input.mandateId) {
      const idx = this.mandates.findIndex((m) => m.mandateId === input.mandateId);
      if (idx >= 0) {
        const current = this.mandates[idx];
        const updated = Object.assign(current, input, {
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

    const entity = Object.assign(new SubscriptionMandateEntity(), {
      mandateId: this.seq.mandateId++,
      userId: input.userId!,
      accountId: input.accountId!,
      billerId: input.billerId!,
      customerRefNumber: input.customerRefNumber!,
      billingCycleDay: input.billingCycleDay ?? 25,
      biometricToken: input.biometricToken ?? 'a'.repeat(64),
      isBiometricVerified: input.isBiometricVerified ?? true,
      status: (input.status ?? 'ACTIVE') as MandateStatus,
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

  saveTransaction(
    input: Omit<Partial<TransactionLogEntity>, 'amount' | 'feeAmount' | 'totalDebited'> & {
      amount?: Decimal.Value;
      feeAmount?: Decimal.Value;
      totalDebited?: Decimal.Value;
    }
  ): TransactionLogEntity {
    const existingIdx =
      input.transactionId !== undefined
        ? this.transactions.findIndex((t) => t.transactionId === input.transactionId)
        : -1;
    const current = existingIdx >= 0 ? this.transactions[existingIdx] : undefined;

    const status = (input.status ?? current?.status ?? 'PENDING') as TransactionStatus;
    if (!TX_VALID_STATUSES.includes(status)) {
      throw makeOracleError(2290, 'check constraint (chk_tx_status) violated');
    }

    const mandateId = input.mandateId ?? current?.mandateId;
    if (!this.mandates.some((m) => m.mandateId === mandateId)) {
      throw makeOracleError(2291, 'integrity constraint (fk_tx_mandate) violated - parent key not found');
    }

    const idempotencyKey = input.idempotencyKey ?? current?.idempotencyKey;
    if (
      idempotencyKey &&
      this.transactions.some(
        (t) => t.transactionId !== current?.transactionId && t.idempotencyKey === idempotencyKey
      )
    ) {
      throw makeOracleError(1, 'unique constraint (uq_tx_idempotency_key) violated');
    }

    const amount = input.amount !== undefined ? Money.from(input.amount) : (current?.amount ?? Money.from('0.00'));
    const feeAmount =
      input.feeAmount !== undefined ? Money.from(input.feeAmount) : (current?.feeAmount ?? Money.from('0.00'));
    const totalDebited =
      input.totalDebited !== undefined
        ? Money.from(input.totalDebited)
        : (current?.totalDebited ?? Money.add(amount, feeAmount));

    if (current) {
      const updated = Object.assign(current, input, {
        status,
        amount,
        feeAmount,
        totalDebited,
      });
      this.transactions[existingIdx] = updated;
      return updated;
    }

    const entity = Object.assign(new TransactionLogEntity(), {
      transactionId: this.seq.transactionId++,
      mandateId: mandateId!,
      amount,
      feeAmount,
      totalDebited,
      status,
      responseCode: input.responseCode ?? null,
      failureReason: input.failureReason ?? null,
      failureCode: input.failureCode ?? null,
      retryCount: input.retryCount ?? 0,
      idempotencyKey: idempotencyKey!,
      executedAt: input.executedAt ?? new Date(),
    });
    this.transactions.push(entity);
    return entity;
  }

  saveNotification(input: Partial<NotificationEntity>): NotificationEntity {
    const existingIdx =
      input.notificationId !== undefined
        ? this.notifications.findIndex((n) => n.notificationId === input.notificationId)
        : -1;
    const current = existingIdx >= 0 ? this.notifications[existingIdx] : undefined;

    const dedupKey = input.dedupKey !== undefined ? input.dedupKey : (current?.dedupKey ?? null);
    if (
      dedupKey !== null &&
      dedupKey !== undefined &&
      this.notifications.some(
        (n) => n.notificationId !== current?.notificationId && n.dedupKey === dedupKey
      )
    ) {
      throw makeOracleError(1, 'unique constraint (uq_notifications_dedup_key) violated');
    }

    if (current) {
      const updated = Object.assign(current, input);
      this.notifications[existingIdx] = updated;
      return updated;
    }

    const entity = Object.assign(new NotificationEntity(), {
      notificationId: this.seq.notificationId++,
      userId: input.userId ?? null,
      adminId: input.adminId ?? null,
      category: (input.category ?? 'SYSTEM') as NotificationCategory,
      eventType: input.eventType!,
      title: input.title!,
      body: input.body!,
      referenceType: input.referenceType ?? null,
      referenceId: input.referenceId ?? null,
      metadataJson: input.metadataJson ?? null,
      channel: (input.channel ?? 'BOTH') as NotificationChannel,
      deliveryStatus: (input.deliveryStatus ?? 'SENT') as NotificationDeliveryStatus,
      isRead: input.isRead ?? false,
      readAt: input.readAt ?? null,
      dedupKey,
      createdAt: input.createdAt ?? new Date(),
    });
    this.notifications.push(entity);
    return entity;
  }

  seedDefaults(): {
    dimas: UserEntity;
    ratna: UserEntity;
    bimaZeroTx: UserEntity;
    dimasAccount: AccountEntity;
    dimasDormantAccount: AccountEntity;
    ratnaLowBalAccount: AccountEntity;
    ratnaRichAccount: AccountEntity;
    bimaAccount: AccountEntity;
    spotifyBiller: BillerEntity;
    netflixBiller: BillerEntity;
    plnBiller: BillerEntity;
    maintBiller: BillerEntity;
    inactiveBiller: BillerEntity;
    dimasSpotifyMandate: SubscriptionMandateEntity;
    dimasNetflixMandate: SubscriptionMandateEntity;
    ratnaPlnMandate: SubscriptionMandateEntity;
    ratnaLowBalMandate: SubscriptionMandateEntity;
    dimasPausedMandate: SubscriptionMandateEntity;
    dimasUnverifiedMandate: SubscriptionMandateEntity;
    dimasMaintMandate: SubscriptionMandateEntity;
    dimasDormantMandate: SubscriptionMandateEntity;
    budiOps: AdminUserEntity;
    sariBiz: AdminUserEntity;
    rakaSuper: AdminUserEntity;
    suspendedOps: AdminUserEntity;
    dimasSuccessTx: TransactionLogEntity;
    dimasTodaySuccessTx: TransactionLogEntity;
    ratnaRetryTx: TransactionLogEntity;
    ratnaFailedTx: TransactionLogEntity;
  } {
    this.reset();
    const passwordHash = bcrypt.hashSync(TEST_DEFAULT_PASSWORD, 10);

    const dimas = this.insertUser({
      cifNumber: 'CIF991001',
      email: 'dimas.aditya@gmail.com',
      passwordHash,
      fullName: 'Dimas Aditya',
      phoneNumber: '081298765432',
      status: 'ACTIVE',
    });
    const ratna = this.insertUser({
      cifNumber: 'CIF991002',
      email: 'ratna.sari@gmail.com',
      passwordHash,
      fullName: 'Ratna Sari',
      phoneNumber: '081387654321',
      status: 'ACTIVE',
    });
    const bimaZeroTx = this.insertUser({
      cifNumber: 'CIF991003',
      email: 'bima.pratama@gmail.com',
      passwordHash,
      fullName: 'Bima Pratama',
      phoneNumber: '081211112222',
      status: 'ACTIVE',
    });

    const dimasAccount = this.saveAccount({
      userId: dimas.userId,
      accountNumber: '0987654321',
      balance: '8500000.00',
      status: 'ACTIVE',
    });
    const dimasDormantAccount = this.saveAccount({
      userId: dimas.userId,
      accountNumber: '0987659999',
      balance: '1000000.00',
      status: 'DORMANT',
    });
    const ratnaLowBalAccount = this.saveAccount({
      userId: ratna.userId,
      accountNumber: '0123456789',
      balance: '50000.00',
      status: 'ACTIVE',
    });
    const ratnaRichAccount = this.saveAccount({
      userId: ratna.userId,
      accountNumber: '0123458888',
      balance: '5000000.00',
      status: 'ACTIVE',
    });
    const bimaAccount = this.saveAccount({
      userId: bimaZeroTx.userId,
      accountNumber: '0555666777',
      balance: '2000000.00',
      status: 'ACTIVE',
    });

    const spotifyBiller = this.insertBiller({
      billerCode: 'SPOTIFY_PREM',
      displayName: 'Spotify Premium',
      category: 'STREAMING',
      billingNature: 'FIXED',
      fixedAmount: '54990.00',
      bniFee: '1500.00',
      merchantFee: '500.00',
      regexValidator: '^.+@.+$',
      endpointUrl: 'https://mock.bni.internal/spotify',
      status: 'ACTIVE',
    });
    const netflixBiller = this.insertBiller({
      billerCode: 'NETFLIX_STD',
      displayName: 'Netflix Standard',
      category: 'STREAMING',
      billingNature: 'FIXED',
      fixedAmount: '186000.00',
      bniFee: '2000.00',
      merchantFee: '0.00',
      regexValidator: '^.+@.+$',
      endpointUrl: 'https://mock.bni.internal/netflix',
      status: 'ACTIVE',
    });
    const plnBiller = this.insertBiller({
      billerCode: 'PLN_POST',
      displayName: 'PLN Pascabayar',
      category: 'UTILITIES',
      billingNature: 'DYNAMIC',
      fixedAmount: '0.00',
      bniFee: '2500.00',
      merchantFee: '1000.00',
      regexValidator: '^[0-9]{11,12}$',
      endpointUrl: 'https://mock.bni.internal/pln',
      status: 'ACTIVE',
    });
    const maintBiller = this.insertBiller({
      billerCode: 'MAINT_TELCO',
      displayName: 'Maintenance Telco',
      category: 'TELCO',
      billingNature: 'FIXED',
      fixedAmount: '100000.00',
      bniFee: '1000.00',
      regexValidator: '^[0-9]{10}$',
      endpointUrl: 'https://mock.bni.internal/maint',
      status: 'MAINTENANCE',
    });
    const inactiveBiller = this.insertBiller({
      billerCode: 'LEGACY_TV',
      displayName: 'Legacy TV',
      category: 'STREAMING',
      billingNature: 'FIXED',
      fixedAmount: '99000.00',
      bniFee: '1000.00',
      endpointUrl: 'https://mock.bni.internal/legacy',
      status: 'INACTIVE',
    });

    const dimasSpotifyMandate = this.saveMandate({
      userId: dimas.userId,
      accountId: dimasAccount.accountId,
      billerId: spotifyBiller.billerId,
      customerRefNumber: 'dimas.aditya@gmail.com',
      billingCycleDay: 25,
      biometricToken: 'a'.repeat(64),
      isBiometricVerified: true,
      status: 'ACTIVE',
      lastDetectedAmount: '54990.00',
    });
    const dimasNetflixMandate = this.saveMandate({
      userId: dimas.userId,
      accountId: dimasAccount.accountId,
      billerId: netflixBiller.billerId,
      customerRefNumber: 'dimas.aditya@gmail.com',
      billingCycleDay: 28,
      biometricToken: 'b'.repeat(64),
      isBiometricVerified: true,
      status: 'ACTIVE',
      lastDetectedAmount: '186000.00',
    });
    const ratnaPlnMandate = this.saveMandate({
      userId: ratna.userId,
      accountId: ratnaRichAccount.accountId,
      billerId: plnBiller.billerId,
      customerRefNumber: '512345678901',
      billingCycleDay: 20,
      biometricToken: 'c'.repeat(64),
      isBiometricVerified: true,
      status: 'ACTIVE',
      lastDetectedAmount: '1850000.00',
    });
    const ratnaLowBalMandate = this.saveMandate({
      userId: ratna.userId,
      accountId: ratnaLowBalAccount.accountId,
      billerId: spotifyBiller.billerId,
      customerRefNumber: 'ratna.sari@gmail.com',
      billingCycleDay: 25,
      biometricToken: 'd'.repeat(64),
      isBiometricVerified: true,
      status: 'ACTIVE',
      lastDetectedAmount: '54990.00',
    });
    const dimasPausedMandate = this.saveMandate({
      userId: dimas.userId,
      accountId: dimasAccount.accountId,
      billerId: spotifyBiller.billerId,
      customerRefNumber: 'dimas.paused@gmail.com',
      billingCycleDay: 10,
      isBiometricVerified: true,
      status: 'PAUSED',
      lastDetectedAmount: '54990.00',
    });
    const dimasUnverifiedMandate = this.saveMandate({
      userId: dimas.userId,
      accountId: dimasAccount.accountId,
      billerId: spotifyBiller.billerId,
      customerRefNumber: 'dimas.unverified@gmail.com',
      billingCycleDay: 11,
      isBiometricVerified: false,
      status: 'ACTIVE',
      lastDetectedAmount: '54990.00',
    });
    const dimasMaintMandate = this.saveMandate({
      userId: dimas.userId,
      accountId: dimasAccount.accountId,
      billerId: maintBiller.billerId,
      customerRefNumber: '0812345678',
      billingCycleDay: 12,
      isBiometricVerified: true,
      status: 'ACTIVE',
      lastDetectedAmount: '100000.00',
    });
    const dimasDormantMandate = this.saveMandate({
      userId: dimas.userId,
      accountId: dimasDormantAccount.accountId,
      billerId: spotifyBiller.billerId,
      customerRefNumber: 'dimas.dormant@gmail.com',
      billingCycleDay: 13,
      isBiometricVerified: true,
      status: 'ACTIVE',
      lastDetectedAmount: '54990.00',
    });

    const budiOps = this.insertAdmin({
      username: 'budi.ops',
      email: 'budi.ops@bni.co.id',
      passwordHash,
      fullName: 'Budi Hartanto',
      role: 'ADMIN_OPS',
      status: 'ACTIVE',
    });
    const sariBiz = this.insertAdmin({
      username: 'sari.biz',
      email: 'sari.biz@bni.co.id',
      passwordHash,
      fullName: 'Sari Kusuma',
      role: 'ADMIN_BIZ',
      status: 'ACTIVE',
    });
    const rakaSuper = this.insertAdmin({
      username: 'raka.super',
      email: 'raka.super@bni.co.id',
      passwordHash,
      fullName: 'Raka Super',
      role: 'SUPER_ADMIN',
      status: 'ACTIVE',
    });
    const suspendedOps = this.insertAdmin({
      username: 'suspended.ops',
      email: 'suspended.ops@bni.co.id',
      passwordHash,
      fullName: 'Suspended Ops',
      role: 'ADMIN_OPS',
      status: 'SUSPENDED',
    });

    const now = new Date();
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

    const dimasSuccessTx = this.saveTransaction({
      mandateId: dimasSpotifyMandate.mandateId,
      amount: '54990.00',
      feeAmount: '1500.00',
      totalDebited: '56490.00',
      status: 'SUCCESS',
      responseCode: '200',
      failureReason: null,
      retryCount: 0,
      idempotencyKey: 'seed-subsync-m1-2026-11',
      executedAt: sevenDaysAgo,
    });
    const dimasTodaySuccessTx = this.saveTransaction({
      mandateId: dimasNetflixMandate.mandateId,
      amount: '186000.00',
      feeAmount: '2000.00',
      totalDebited: '188000.00',
      status: 'SUCCESS',
      responseCode: '200',
      failureReason: null,
      retryCount: 0,
      idempotencyKey: 'seed-subsync-m2-today',
      executedAt: new Date(now.getTime() - 10 * 60 * 1000),
    });
    const ratnaRetryTx = this.saveTransaction({
      mandateId: ratnaPlnMandate.mandateId,
      amount: '1850000.00',
      feeAmount: '2500.00',
      totalDebited: '1852500.00',
      status: 'RETRY_QUEUE',
      responseCode: '504',
      failureReason: 'Partner Direct API Gateway Timeout',
      retryCount: 1,
      idempotencyKey: 'seed-subsync-m3-2026-11',
      executedAt: new Date(now.getTime() - 5 * 60 * 1000),
    });
    const ratnaFailedTx = this.saveTransaction({
      mandateId: ratnaLowBalMandate.mandateId,
      amount: '54990.00',
      feeAmount: '1500.00',
      totalDebited: '56490.00',
      status: 'FAILED',
      responseCode: '422',
      failureReason: 'Insufficient Balance',
      retryCount: 0,
      idempotencyKey: 'seed-subsync-m4-today',
      executedAt: new Date(now.getTime() - 2 * 60 * 1000),
    });

    return {
      dimas,
      ratna,
      bimaZeroTx,
      dimasAccount,
      dimasDormantAccount,
      ratnaLowBalAccount,
      ratnaRichAccount,
      bimaAccount,
      spotifyBiller,
      netflixBiller,
      plnBiller,
      maintBiller,
      inactiveBiller,
      dimasSpotifyMandate,
      dimasNetflixMandate,
      ratnaPlnMandate,
      ratnaLowBalMandate,
      dimasPausedMandate,
      dimasUnverifiedMandate,
      dimasMaintMandate,
      dimasDormantMandate,
      budiOps,
      sariBiz,
      rakaSuper,
      suspendedOps,
      dimasSuccessTx,
      dimasTodaySuccessTx,
      ratnaRetryTx,
      ratnaFailedTx,
    };
  }
}

function resolveWhereValue(expected: unknown, actual: unknown): boolean {
  if (expected && typeof expected === 'object' && '@instanceof' in (expected as Record<string, unknown>)) {
    const op = expected as { type?: string; value?: unknown };
    if (op.type === 'in' && Array.isArray(op.value)) {
      return op.value.includes(actual);
    }
    if (op.type === 'isNull') {
      return actual === null || actual === undefined;
    }
    if (op.type === 'not') {
      return !resolveWhereValue(op.value, actual);
    }
    if (op.type === 'between' && Array.isArray(op.value) && op.value.length === 2) {
      const aTime = actual instanceof Date ? actual.getTime() : Number(actual);
      const start = op.value[0] instanceof Date ? op.value[0].getTime() : Number(op.value[0]);
      const end = op.value[1] instanceof Date ? op.value[1].getTime() : Number(op.value[1]);
      return aTime >= start && aTime <= end;
    }
    if (op.type === 'moreThanOrEqual') {
      const aTime = actual instanceof Date ? actual.getTime() : Number(actual);
      const val = op.value instanceof Date ? op.value.getTime() : Number(op.value);
      return aTime >= val;
    }
    if (op.type === 'lessThanOrEqual') {
      const aTime = actual instanceof Date ? actual.getTime() : Number(actual);
      const val = op.value instanceof Date ? op.value.getTime() : Number(op.value);
      return aTime <= val;
    }
  }
  if (expected === null) {
    return actual === null || actual === undefined;
  }
  return actual === expected;
}

function matchesWhere(row: unknown, where: unknown): boolean {
  if (!where) return true;
  if (Array.isArray(where)) {
    return where.some((clause) => matchesWhere(row, clause));
  }
  const r = row as Record<string, unknown>;
  const w = where as Record<string, unknown>;
  return Object.entries(w).every(([key, expected]) => {
    if (expected === undefined) return true;
    return resolveWhereValue(expected, r[key]);
  });
}

function getNestedField(row: Record<string, unknown>, key: string): unknown {
  if (key in row) return row[key];
  const mandate = row.mandate as Record<string, unknown> | undefined;
  if (mandate) {
    if (key in mandate) return mandate[key];
    const user = mandate.user as Record<string, unknown> | undefined;
    if (user && key in user) return user[key];
    const biller = mandate.biller as Record<string, unknown> | undefined;
    if (biller && key in biller) return biller[key];
    const account = mandate.account as Record<string, unknown> | undefined;
    if (account && key in account) return account[key];
  }
  const user = row.user as Record<string, unknown> | undefined;
  if (user && key in user) return user[key];
  return undefined;
}

function applySort<T>(rows: T[], order?: Record<string, 'ASC' | 'DESC'>): T[] {
  if (!order) return rows;
  const entries = Object.entries(order);
  return [...rows].sort((a, b) => {
    for (const [key, dir] of entries) {
      const av = (a as Record<string, unknown>)[key];
      const bv = (b as Record<string, unknown>)[key];
      const aNum = av instanceof Date ? av.getTime() : Number(av);
      const bNum = bv instanceof Date ? bv.getTime() : Number(bv);
      let cmp = 0;
      if (!Number.isNaN(aNum) && !Number.isNaN(bNum)) {
        cmp = aNum - bNum;
      } else {
        cmp = String(av ?? '').localeCompare(String(bv ?? ''));
      }
      if (cmp !== 0) {
        return dir === 'DESC' ? -cmp : cmp;
      }
    }
    return 0;
  });
}

export function createMockTransactionsDataSource(store: InMemoryTransactionsStore): DataSource {
  const getCollection = (entity: EntityTarget<ObjectLiteral>): ObjectLiteral[] => {
    if (entity === UserEntity) return store.users;
    if (entity === AdminUserEntity) return store.admins;
    if (entity === AccountEntity) return store.accounts;
    if (entity === BillerEntity) return store.billers;
    if (entity === SubscriptionMandateEntity) return store.mandates;
    if (entity === ManualReminderEntity) return store.manualReminders;
    if (entity === TransactionLogEntity) return store.transactions;
    if (entity === NotificationPreferenceEntity) return store.preferences;
    if (entity === NotificationEntity) return store.notifications;
    if (entity === UserDeviceTokenEntity) return store.deviceTokens;
    throw new Error(`Unsupported mock repository entity: ${String(entity)}`);
  };

  const hydrateRow = <T extends ObjectLiteral>(entity: EntityTarget<T>, row: T): T => {
    if (entity === AccountEntity) {
      const a = row as unknown as AccountEntity;
      return { ...a, balance: Money.from(a.balance) } as unknown as T;
    }
    if (entity === BillerEntity) {
      const b = row as unknown as BillerEntity;
      return {
        ...b,
        fixedAmount: Money.from(b.fixedAmount),
        bniFee: Money.from(b.bniFee),
        merchantFee: Money.from(b.merchantFee),
      } as unknown as T;
    }
    if (entity === SubscriptionMandateEntity) {
      const m = row as unknown as SubscriptionMandateEntity;
      const user = store.users.find((u) => u.userId === m.userId);
      const account = store.accounts.find((a) => a.accountId === m.accountId);
      const biller = store.billers.find((b) => b.billerId === m.billerId);
      return {
        ...m,
        lastDetectedAmount: Money.from(m.lastDetectedAmount),
        priceHikeAmount: m.priceHikeAmount != null ? Money.from(m.priceHikeAmount) : null,
        user: user ? { ...user } : undefined,
        account: account ? { ...account, balance: Money.from(account.balance) } : undefined,
        biller: biller
          ? {
              ...biller,
              fixedAmount: Money.from(biller.fixedAmount),
              bniFee: Money.from(biller.bniFee),
              merchantFee: Money.from(biller.merchantFee),
            }
          : undefined,
      } as unknown as T;
    }
    if (entity === ManualReminderEntity) {
      const r = row as unknown as ManualReminderEntity;
      const biller = store.billers.find((b) => b.billerId === r.billerId);
      return {
        ...r,
        biller: biller
          ? {
              ...biller,
              fixedAmount: Money.from(biller.fixedAmount),
              bniFee: Money.from(biller.bniFee),
              merchantFee: Money.from(biller.merchantFee),
            }
          : undefined,
      } as unknown as T;
    }
    if (entity === TransactionLogEntity) {
      const t = row as unknown as TransactionLogEntity;
      const m = store.mandates.find((rowM) => rowM.mandateId === t.mandateId);
      const hydratedMandate = m
        ? (hydrateRow(SubscriptionMandateEntity, m) as unknown as SubscriptionMandateEntity)
        : undefined;
      return {
        ...t,
        amount: Money.from(t.amount),
        feeAmount: Money.from(t.feeAmount),
        totalDebited: Money.from(t.totalDebited),
        mandate: hydratedMandate,
      } as unknown as T;
    }
    return { ...row };
  };

  const saveOne = <T extends ObjectLiteral>(entity: EntityTarget<T>, payload: Partial<T>): T => {
    if (entity === AccountEntity) {
      return hydrateRow(
        entity,
        store.saveAccount(
          payload as unknown as Omit<Partial<AccountEntity>, 'balance'> & { balance?: Decimal.Value }
        ) as unknown as T
      );
    }
    if (entity === SubscriptionMandateEntity) {
      return hydrateRow(
        entity,
        store.saveMandate(payload as Partial<SubscriptionMandateEntity>) as unknown as T
      );
    }
    if (entity === ManualReminderEntity) {
      return hydrateRow(
        entity,
        store.saveManualReminder(payload as Partial<ManualReminderEntity>) as unknown as T
      );
    }
    if (entity === TransactionLogEntity) {
      return hydrateRow(
        entity,
        store.saveTransaction(
          payload as unknown as Omit<
            Partial<TransactionLogEntity>,
            'amount' | 'feeAmount' | 'totalDebited'
          > & { amount?: Decimal.Value; feeAmount?: Decimal.Value; totalDebited?: Decimal.Value }
        ) as unknown as T
      );
    }
    if (entity === NotificationEntity) {
      return {
        ...store.saveNotification(payload as Partial<NotificationEntity>),
      } as unknown as T;
    }
    if (entity === NotificationPreferenceEntity) {
      const p = payload as Partial<NotificationPreferenceEntity>;
      const existing = store.preferences.find((row) => row.userId === p.userId);
      if (existing) {
        Object.assign(existing, p);
        return { ...existing } as unknown as T;
      }
      const created = Object.assign(new NotificationPreferenceEntity(), {
        prefId: store.seq.prefId++,
        userId: p.userId!,
        daysBefore: p.daysBefore ?? 3,
        isEnabled: p.isEnabled ?? true,
        alertOnPriceHike: p.alertOnPriceHike ?? true,
        updatedAt: new Date(),
      });
      store.preferences.push(created);
      return { ...created } as unknown as T;
    }
    throw new Error(`Unsupported save entity: ${String(entity)}`);
  };

  const createRepoQueryBuilder = <T extends ObjectLiteral>(
    entityClass: EntityTarget<T>,
    _alias?: string,
    isInsideTx = false
  ) => {
    const predicates: Array<(row: Record<string, unknown>) => boolean> = [];
    const orders: Array<{ field: string; dir: 'ASC' | 'DESC' }> = [];
    let updateFields: Record<string, unknown> | null = null;
    let skipVal = 0;
    let takeVal: number | undefined;
    let lockMode: string | null = null;

    const parseClause = (clause: string, params?: Record<string, unknown>) => {
      if (!params) return () => true;
      return (row: Record<string, unknown>) => {
        const lower = clause.toLowerCase();
        // Date range support: e.g. executedAt >= :from AND executedAt <= :to or BETWEEN :start AND :end
        for (const [k, v] of Object.entries(params)) {
          if (k === 'start' || k === 'fromDate' || k === 'from' || k === 'startDate') {
            const targetDate = row.executedAt instanceof Date ? row.executedAt : new Date(String(row.executedAt));
            const fromD = v instanceof Date ? v : new Date(String(v));
            if (targetDate.getTime() < fromD.getTime()) return false;
            continue;
          }
          if (k === 'end' || k === 'toDate' || k === 'to' || k === 'endDate') {
            const targetDate = row.executedAt instanceof Date ? row.executedAt : new Date(String(row.executedAt));
            const toD = v instanceof Date ? v : new Date(String(v));
            if (targetDate.getTime() > toD.getTime()) return false;
            continue;
          }
          const actual = getNestedField(row, k);
          if (Array.isArray(v) && lower.includes('in')) {
            const targetVal = actual ?? row.status;
            if (!v.includes(targetVal)) return false;
            continue;
          }
          if (actual !== undefined) {
            if (actual !== v) return false;
            continue;
          }
          const lowerKey = k.toLowerCase();
          const matchedKey = Object.keys(row).find((rk) => rk.toLowerCase() === lowerKey);
          if (matchedKey && row[matchedKey] !== v) return false;
        }
        return true;
      };
    };

    const builder = {
      setLock(mode: string) {
        lockMode = mode;
        if (isInsideTx && mode === 'pessimistic_write') {
          store.events.push('setLock:pessimistic_write');
        }
        return builder;
      },
      leftJoinAndSelect() {
        return builder;
      },
      innerJoinAndSelect() {
        return builder;
      },
      update() {
        return builder;
      },
      set(fields: Record<string, unknown>) {
        updateFields = { ...fields };
        return builder;
      },
      where(clause: string | Record<string, unknown>, params?: Record<string, unknown>) {
        if (typeof clause === 'string') {
          predicates.push(parseClause(clause, params));
        } else {
          predicates.push((r) => matchesWhere(r, clause));
        }
        return builder;
      },
      andWhere(clause: string | Record<string, unknown>, params?: Record<string, unknown>) {
        return builder.where(clause, params);
      },
      orderBy(col: string, dir: 'ASC' | 'DESC' = 'ASC') {
        const field = col.includes('.') ? col.split('.')[1] : col;
        orders.push({ field, dir });
        return builder;
      },
      addOrderBy(col: string, dir: 'ASC' | 'DESC' = 'ASC') {
        return builder.orderBy(col, dir);
      },
      skip(offset: number) {
        skipVal = offset;
        return builder;
      },
      take(limit: number) {
        takeVal = limit;
        return builder;
      },
      async execute() {
        const rows = getCollection(entityClass);
        let affected = 0;
        if (updateFields) {
          for (const r of rows) {
            const hydrated = hydrateRow(entityClass, r as T);
            if (predicates.every((fn) => fn(hydrated as Record<string, unknown>))) {
              Object.assign(r, updateFields);
              affected += 1;
            }
          }
        }
        return { affected, raw: [], generatedMaps: [] };
      },
      async getOne(): Promise<T | null> {
        if (lockMode === 'pessimistic_write' && store.nextLockError) {
          const err = store.nextLockError;
          store.nextLockError = null;
          throw err;
        }
        const rows = (getCollection(entityClass) as T[])
          .map((r) => hydrateRow(entityClass, r))
          .filter((r) => predicates.every((fn) => fn(r as Record<string, unknown>)));
        return rows[0] ?? null;
      },
      async getMany(): Promise<T[]> {
        const rows = (getCollection(entityClass) as T[])
          .map((r) => hydrateRow(entityClass, r))
          .filter((r) => predicates.every((fn) => fn(r as Record<string, unknown>)));
        const orderObj: Record<string, 'ASC' | 'DESC'> = {};
        for (const o of orders) orderObj[o.field] = o.dir;
        const sorted = orders.length > 0 ? applySort(rows, orderObj) : rows;
        const sliced =
          takeVal !== undefined ? sorted.slice(skipVal, skipVal + takeVal) : sorted.slice(skipVal);
        return sliced;
      },
      async getManyAndCount(): Promise<[T[], number]> {
        const rows = (getCollection(entityClass) as T[])
          .map((r) => hydrateRow(entityClass, r))
          .filter((r) => predicates.every((fn) => fn(r as Record<string, unknown>)));
        const orderObj: Record<string, 'ASC' | 'DESC'> = {};
        for (const o of orders) orderObj[o.field] = o.dir;
        const sorted = orders.length > 0 ? applySort(rows, orderObj) : rows;
        const sliced =
          takeVal !== undefined ? sorted.slice(skipVal, skipVal + takeVal) : sorted.slice(skipVal);
        return [sliced, sorted.length];
      },
    };
    return builder;
  };

  const makeRepo = <T extends ObjectLiteral>(entityClass: EntityTarget<T>, isInsideTx = false) => ({
    create: jest.fn((data?: Partial<T>) => ({ ...(data ?? {}) }) as T),
    save: jest.fn(async (data: Partial<T> | Partial<T>[]) => {
      if (Array.isArray(data)) {
        return data.map((item) => saveOne(entityClass, item));
      }
      return saveOne(entityClass, data);
    }),
    findOne: jest.fn(
      async (opts: {
        where?: unknown;
        order?: Record<string, 'ASC' | 'DESC'>;
        relations?: unknown;
      }) => {
        const rows = (getCollection(entityClass) as T[]).map((r) => hydrateRow(entityClass, r));
        const matched = opts?.where ? rows.filter((r) => matchesWhere(r, opts.where)) : rows;
        const sorted = applySort(matched, opts?.order);
        return sorted[0] ?? null;
      }
    ),
    findOneBy: jest.fn(async (where: unknown) => {
      const rows = (getCollection(entityClass) as T[]).map((r) => hydrateRow(entityClass, r));
      return rows.find((r) => matchesWhere(r, where)) ?? null;
    }),
    find: jest.fn(
      async (opts?: {
        where?: unknown;
        order?: Record<string, 'ASC' | 'DESC'>;
        skip?: number;
        take?: number;
        relations?: unknown;
      }) => {
        const rows = (getCollection(entityClass) as T[])
          .map((r) => hydrateRow(entityClass, r))
          .filter((r) => matchesWhere(r, opts?.where));
        const sorted = applySort(rows, opts?.order);
        const start = opts?.skip ?? 0;
        return opts?.take !== undefined ? sorted.slice(start, start + opts.take) : sorted.slice(start);
      }
    ),
    findAndCount: jest.fn(
      async (opts?: {
        where?: unknown;
        order?: Record<string, 'ASC' | 'DESC'>;
        skip?: number;
        take?: number;
      }): Promise<[T[], number]> => {
        const rows = (getCollection(entityClass) as T[])
          .map((r) => hydrateRow(entityClass, r))
          .filter((r) => matchesWhere(r, opts?.where));
        const sorted = applySort(rows, opts?.order);
        const start = opts?.skip ?? 0;
        const sliced = opts?.take !== undefined ? sorted.slice(start, start + opts.take) : sorted.slice(start);
        return [sliced, sorted.length];
      }
    ),
    count: jest.fn(async (opts?: { where?: unknown }) => {
      return (getCollection(entityClass) as T[])
        .map((r) => hydrateRow(entityClass, r))
        .filter((r) => matchesWhere(r, opts?.where)).length;
    }),
    update: jest.fn(async (criteria: unknown, partialEntity: Partial<T>) => {
      const rows = getCollection(entityClass) as T[];
      let affected = 0;
      for (const row of rows) {
        if (matchesWhere(row, criteria)) {
          Object.assign(row, partialEntity);
          affected += 1;
        }
      }
      return { affected, raw: [], generatedMaps: [] };
    }),
    createQueryBuilder: (alias?: string) => createRepoQueryBuilder(entityClass, alias, isInsideTx),
  });

  const txManager = {
    getRepository: <T extends ObjectLiteral>(entity: EntityTarget<T>) => makeRepo(entity, true),
    createQueryBuilder: <T extends ObjectLiteral>(entity: EntityTarget<T>, alias?: string) =>
      createRepoQueryBuilder(entity, alias, true),
    findOne: async <T extends ObjectLiteral>(
      entity: EntityTarget<T>,
      opts: { where?: unknown; order?: Record<string, 'ASC' | 'DESC'> }
    ) => makeRepo(entity, true).findOne(opts),
    save: async <T extends ObjectLiteral>(
      entityOrTarget: EntityTarget<T> | T,
      maybeEntity?: T
    ) => {
      if (typeof entityOrTarget === 'function') {
        return makeRepo(entityOrTarget, true).save(maybeEntity as Partial<T>);
      }
      const ctor = (entityOrTarget as ObjectLiteral).constructor as EntityTarget<T>;
      return makeRepo(ctor, true).save(entityOrTarget as Partial<T>);
    },
  } as unknown as EntityManager;

  return {
    isInitialized: true,
    options: { type: 'oracle', synchronize: false },
    getRepository: <T extends ObjectLiteral>(entity: EntityTarget<T>) => makeRepo(entity, false),
    createQueryRunner: () => {
      let snap: TransactionsStoreSnapshot | null = null;
      let active = false;
      return {
        manager: txManager,
        connect: jest.fn(async () => undefined),
        startTransaction: jest.fn(async () => {
          store.events.push('queryRunner.startTransaction');
          snap = store.snapshot();
          active = true;
        }),
        commitTransaction: jest.fn(async () => {
          store.events.push('queryRunner.commitTransaction');
          snap = null;
          active = false;
        }),
        rollbackTransaction: jest.fn(async () => {
          store.events.push('queryRunner.rollbackTransaction');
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
