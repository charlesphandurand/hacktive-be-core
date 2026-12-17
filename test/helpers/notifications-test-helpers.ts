import bcrypt from 'bcryptjs';
import { DataSource, EntityManager, EntityTarget, ObjectLiteral, QueryRunner } from 'typeorm';
import { AccountEntity, AccountStatus } from '../../src/accounts/accounts.model';
import { AdminRole, AdminStatus, AdminUserEntity, UserEntity, UserStatus } from '../../src/auth/auth.model';
import { BillerCategory, BillerEntity, BillerStatus, BillingNature } from '../../src/billers/billers.model';
import {
  DEVICE_PLATFORMS,
  DevicePlatform,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_DELIVERY_STATUSES,
  NotificationCategory,
  NotificationChannel,
  NotificationDeliveryStatus,
  NotificationEntity,
  NotificationPreferenceEntity,
  UserDeviceTokenEntity,
} from '../../src/notifications/notifications.model';
import { MandateStatus, SubscriptionMandateEntity } from '../../src/subscriptions/subscriptions.model';
import { Decimal, Money } from '../../lib/money';
import { ensureTestAuthEnv, TEST_DEFAULT_PASSWORD } from './auth-test-helpers';

export function ensureTestNotificationsEnv(): void {
  ensureTestAuthEnv();
  process.env.EXPO_PUSH_ENABLED = 'false';
  process.env.EXPO_PUSH_API_URL = 'https://exp.host/--/api/v2/push/send';
}

function makeOracleError(errorNum: number, message: string): Error & { errorNum: number } {
  const err = new Error(`ORA-${String(errorNum).padStart(5, '0')}: ${message}`) as Error & {
    errorNum: number;
  };
  err.errorNum = errorNum;
  return err;
}

export interface ExpoPushMessagePayload {
  to: string;
  title: string;
  body: string;
  sound?: string;
  priority?: string;
  channelId?: string;
  badge?: number;
  ttl?: number;
  data?: Record<string, unknown>;
}

export interface ExpoPushTicketResult {
  to?: string;
  status: 'ok' | 'error';
  id?: string;
  message?: string;
  details?: { error?: string };
}

export interface MockPushNotifier {
  sentBatches: ExpoPushMessagePayload[][];
  sendExpoPushMessages: jest.Mock<Promise<ExpoPushTicketResult[]>, [ExpoPushMessagePayload[]]>;
  reset: () => void;
  setBehavior: (
    handler: (messages: ExpoPushMessagePayload[]) => Promise<ExpoPushTicketResult[]> | ExpoPushTicketResult[]
  ) => void;
}

export function createMockPushNotifier(): MockPushNotifier {
  const sentBatches: ExpoPushMessagePayload[][] = [];
  let customHandler:
    | ((messages: ExpoPushMessagePayload[]) => Promise<ExpoPushTicketResult[]> | ExpoPushTicketResult[])
    | null = null;

  const sendExpoPushMessages = jest.fn(async (messages: ExpoPushMessagePayload[]) => {
    sentBatches.push(messages.map((m) => ({ ...m })));
    if (customHandler) {
      return customHandler(messages);
    }
    return messages.map((m, idx) => ({
      to: m.to,
      status: 'ok' as const,
      id: `mock-ticket-${idx + 1}`,
    }));
  });

  return {
    sentBatches,
    sendExpoPushMessages,
    reset() {
      sentBatches.length = 0;
      customHandler = null;
      sendExpoPushMessages.mockClear();
    },
    setBehavior(handler) {
      customHandler = handler;
    },
  };
}

interface NotificationsStoreSnapshot {
  users: UserEntity[];
  admins: AdminUserEntity[];
  accounts: AccountEntity[];
  billers: BillerEntity[];
  mandates: SubscriptionMandateEntity[];
  preferences: NotificationPreferenceEntity[];
  notifications: NotificationEntity[];
  deviceTokens: UserDeviceTokenEntity[];
  seq: {
    userId: number;
    adminId: number;
    accountId: number;
    billerId: number;
    mandateId: number;
    prefId: number;
    notificationId: number;
    deviceTokenId: number;
  };
}

/**
 * Unified in-memory Oracle mock store for MOD-05 Notifications (Customers, Admins,
 * Accounts, Billers, Mandates, Preferences, Notifications, UserDeviceTokens).
 */
export class InMemoryNotificationsStore {
  public users: UserEntity[] = [];
  public admins: AdminUserEntity[] = [];
  public accounts: AccountEntity[] = [];
  public billers: BillerEntity[] = [];
  public mandates: SubscriptionMandateEntity[] = [];
  public preferences: NotificationPreferenceEntity[] = [];
  public notifications: NotificationEntity[] = [];
  public deviceTokens: UserDeviceTokenEntity[] = [];
  public seq = {
    userId: 1,
    adminId: 1,
    accountId: 1,
    billerId: 1,
    mandateId: 1,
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
    this.preferences = [];
    this.notifications = [];
    this.deviceTokens = [];
    this.seq = {
      userId: 1,
      adminId: 1,
      accountId: 1,
      billerId: 1,
      mandateId: 1,
      prefId: 1,
      notificationId: 1,
      deviceTokenId: 1,
    };
  }

  snapshot(): NotificationsStoreSnapshot {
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
      })),
      preferences: this.preferences.map((p) => ({ ...p })),
      notifications: this.notifications.map((n) => ({ ...n })),
      deviceTokens: this.deviceTokens.map((d) => ({ ...d })),
      seq: { ...this.seq },
    };
  }

  restore(snap: NotificationsStoreSnapshot): void {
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
    }));
    this.preferences = snap.preferences.map((p) => ({ ...p }));
    this.notifications = snap.notifications.map((n) => ({ ...n }));
    this.deviceTokens = snap.deviceTokens.map((d) => ({ ...d }));
    this.seq = { ...snap.seq };
  }

  insertUser(input: Partial<UserEntity>): UserEntity {
    const status = (input.status ?? 'ACTIVE') as UserStatus;
    const entity = Object.assign(new UserEntity(), {
      userId: input.userId ?? this.seq.userId++,
      cifNumber: input.cifNumber!,
      email: input.email!,
      passwordHash: input.passwordHash!,
      fullName: input.fullName!,
      phoneNumber: input.phoneNumber!,
      status,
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

  insertMandate(input: {
    userId: number;
    accountId: number;
    billerId: number;
    customerRefNumber: string;
    billingCycleDay: number;
    status?: MandateStatus;
    lastDetectedAmount?: Decimal.Value;
  }): SubscriptionMandateEntity {
    const entity = Object.assign(new SubscriptionMandateEntity(), {
      mandateId: this.seq.mandateId++,
      userId: input.userId,
      accountId: input.accountId,
      billerId: input.billerId,
      customerRefNumber: input.customerRefNumber,
      billingCycleDay: input.billingCycleDay,
      biometricToken: 'a'.repeat(64),
      isBiometricVerified: true,
      status: input.status ?? 'ACTIVE',
      lastDetectedAmount: Money.from(input.lastDetectedAmount ?? '0.00'),
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
    });
    this.mandates.push(entity);
    return entity;
  }

  savePreference(input: Partial<NotificationPreferenceEntity>): NotificationPreferenceEntity {
    const daysBefore = input.daysBefore ?? 3;
    if (!Number.isInteger(daysBefore) || daysBefore < 0 || daysBefore > 14) {
      throw makeOracleError(2290, 'check constraint (chk_notif_days) violated');
    }

    if (input.prefId) {
      const idx = this.preferences.findIndex((p) => p.prefId === input.prefId);
      if (idx >= 0) {
        const updated = Object.assign(this.preferences[idx], input, {
          updatedAt: input.updatedAt ?? new Date(),
        });
        this.preferences[idx] = updated;
        return updated;
      }
    }

    if (this.preferences.some((p) => p.userId === input.userId)) {
      throw makeOracleError(1, 'unique constraint (uq_notif_pref_user) violated');
    }

    const entity = Object.assign(new NotificationPreferenceEntity(), {
      prefId: this.seq.prefId++,
      userId: input.userId!,
      daysBefore,
      isEnabled: input.isEnabled ?? true,
      alertOnPriceHike: input.alertOnPriceHike ?? true,
      updatedAt: input.updatedAt ?? new Date('2026-12-01T00:00:00.000Z'),
    });
    this.preferences.push(entity);
    return entity;
  }

  saveNotification(input: Partial<NotificationEntity>): NotificationEntity {
    const existingIdx =
      input.notificationId !== undefined
        ? this.notifications.findIndex((n) => n.notificationId === input.notificationId)
        : -1;
    const current = existingIdx >= 0 ? this.notifications[existingIdx] : undefined;

    const nextUserId = input.userId !== undefined ? input.userId : (current?.userId ?? null);
    const nextAdminId = input.adminId !== undefined ? input.adminId : (current?.adminId ?? null);

    // Exclusive Arc constraint: chk_ntf_owner
    const hasUser = nextUserId !== null && nextUserId !== undefined;
    const hasAdmin = nextAdminId !== null && nextAdminId !== undefined;
    if (hasUser === hasAdmin) {
      throw makeOracleError(2290, 'check constraint (chk_ntf_owner) violated');
    }

    const category = (input.category ?? current?.category) as NotificationCategory;
    if (!NOTIFICATION_CATEGORIES.includes(category)) {
      throw makeOracleError(2290, 'check constraint (chk_ntf_category) violated');
    }

    const channel = (input.channel ?? current?.channel ?? 'BOTH') as NotificationChannel;
    if (!NOTIFICATION_CHANNELS.includes(channel)) {
      throw makeOracleError(2290, 'check constraint (chk_ntf_channel) violated');
    }

    const deliveryStatus = (
      input.deliveryStatus ?? current?.deliveryStatus ?? 'SENT'
    ) as NotificationDeliveryStatus;
    if (!NOTIFICATION_DELIVERY_STATUSES.includes(deliveryStatus)) {
      throw makeOracleError(2290, 'check constraint (chk_ntf_delivery) violated');
    }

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

    if (hasUser && !this.users.some((u) => u.userId === nextUserId)) {
      throw makeOracleError(2291, 'integrity constraint (fk_ntf_user) violated - parent key not found');
    }
    if (hasAdmin && !this.admins.some((a) => a.adminId === nextAdminId)) {
      throw makeOracleError(2291, 'integrity constraint (fk_ntf_admin) violated - parent key not found');
    }

    if (current) {
      const updated = Object.assign(current, input, {
        userId: nextUserId,
        adminId: nextAdminId,
        category,
        channel,
        deliveryStatus,
        dedupKey,
      });
      this.notifications[existingIdx] = updated;
      return updated;
    }

    const entity = Object.assign(new NotificationEntity(), {
      notificationId: this.seq.notificationId++,
      userId: nextUserId,
      adminId: nextAdminId,
      category,
      eventType: input.eventType!,
      title: input.title!,
      body: input.body!,
      referenceType: input.referenceType ?? null,
      referenceId: input.referenceId ?? null,
      metadataJson: input.metadataJson ?? null,
      channel,
      deliveryStatus,
      isRead: input.isRead ?? false,
      readAt: input.readAt ?? null,
      dedupKey,
      createdAt: input.createdAt ?? new Date(),
    });
    this.notifications.push(entity);
    return entity;
  }

  saveDeviceToken(input: Partial<UserDeviceTokenEntity>): UserDeviceTokenEntity {
    const existingIdx =
      input.deviceTokenId !== undefined
        ? this.deviceTokens.findIndex((d) => d.deviceTokenId === input.deviceTokenId)
        : -1;
    const current = existingIdx >= 0 ? this.deviceTokens[existingIdx] : undefined;

    const platform = (input.platform ?? current?.platform) as DevicePlatform;
    if (!DEVICE_PLATFORMS.includes(platform)) {
      throw makeOracleError(2290, 'check constraint (chk_dev_tokens_platform) violated');
    }

    const expoPushToken = input.expoPushToken ?? current?.expoPushToken;
    if (
      expoPushToken &&
      this.deviceTokens.some(
        (d) => d.deviceTokenId !== current?.deviceTokenId && d.expoPushToken === expoPushToken
      )
    ) {
      throw makeOracleError(1, 'unique constraint (uq_device_tokens_expo_token) violated');
    }

    const userId = input.userId ?? current?.userId;
    if (!this.users.some((u) => u.userId === userId)) {
      throw makeOracleError(2291, 'integrity constraint (fk_dev_tokens_user) violated');
    }

    if (current) {
      const updated = Object.assign(current, input, {
        platform,
        updatedAt: input.updatedAt ?? new Date(),
      });
      this.deviceTokens[existingIdx] = updated;
      return updated;
    }

    const now = new Date();
    const entity = Object.assign(new UserDeviceTokenEntity(), {
      deviceTokenId: this.seq.deviceTokenId++,
      userId: userId!,
      deviceId: input.deviceId!,
      expoPushToken: expoPushToken!,
      platform,
      deviceName: input.deviceName ?? null,
      isActive: input.isActive ?? true,
      lastUsedAt: input.lastUsedAt ?? now,
      createdAt: input.createdAt ?? now,
      updatedAt: input.updatedAt ?? now,
    });
    this.deviceTokens.push(entity);
    return entity;
  }

  seedDefaults(): {
    dimas: UserEntity;
    ratna: UserEntity;
    bimaNoToken: UserEntity;
    suspendedUser: UserEntity;
    dimasAccount: AccountEntity;
    ratnaAccount: AccountEntity;
    netflixBiller: BillerEntity;
    telkomBiller: BillerEntity;
    spotifyBiller: BillerEntity;
    dimasNetflixMandate: SubscriptionMandateEntity;
    dimasTelkomMandate: SubscriptionMandateEntity;
    dimasPausedMandate: SubscriptionMandateEntity;
    budiOps: AdminUserEntity;
    sariBiz: AdminUserEntity;
    rakaSuper: AdminUserEntity;
    suspendedAdmin: AdminUserEntity;
    dimasPref: NotificationPreferenceEntity;
    dimasToken: UserDeviceTokenEntity;
    ratnaToken: UserDeviceTokenEntity;
    dimasNotif1: NotificationEntity;
    dimasNotif2: NotificationEntity;
    ratnaNotif1: NotificationEntity;
    budiNotif1: NotificationEntity;
    sariNotif1: NotificationEntity;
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
    const bimaNoToken = this.insertUser({
      cifNumber: 'CIF991003',
      email: 'bima.pratama@gmail.com',
      passwordHash,
      fullName: 'Bima Pratama',
      phoneNumber: '081211112222',
      status: 'ACTIVE',
    });
    const suspendedUser = this.insertUser({
      cifNumber: 'CIF991099',
      email: 'suspended.user@gmail.com',
      passwordHash,
      fullName: 'Siti Suspended',
      phoneNumber: '081200000099',
      status: 'SUSPENDED',
    });

    const dimasAccount = this.insertAccount({
      userId: dimas.userId,
      accountNumber: '0987654321',
      balance: '5000000.00',
      status: 'ACTIVE',
    });
    const ratnaAccount = this.insertAccount({
      userId: ratna.userId,
      accountNumber: '0123456789',
      balance: '150000.00',
      status: 'ACTIVE',
    });

    const netflixBiller = this.insertBiller({
      billerCode: 'NETFLIX_STD',
      displayName: 'Netflix Standard',
      category: 'STREAMING',
      billingNature: 'FIXED',
      fixedAmount: '186000.00',
      bniFee: '2000.00',
      regexValidator: '^.+@.+$',
      endpointUrl: 'https://mock.bni.internal/netflix',
      status: 'ACTIVE',
    });
    const telkomBiller = this.insertBiller({
      billerCode: 'TELKOM_INDI',
      displayName: 'Telkom IndiHome',
      category: 'TELCO',
      billingNature: 'DYNAMIC',
      fixedAmount: '0.00',
      bniFee: '2500.00',
      regexValidator: '^[0-9]{12}$',
      endpointUrl: 'https://mock.bni.internal/telkom',
      status: 'ACTIVE',
    });
    const spotifyBiller = this.insertBiller({
      billerCode: 'SPOTIFY_PREM',
      displayName: 'Spotify Premium',
      category: 'STREAMING',
      billingNature: 'FIXED',
      fixedAmount: '54990.00',
      bniFee: '0.00',
      regexValidator: '^.+@.+$',
      endpointUrl: 'https://mock.bni.internal/spotify',
      status: 'ACTIVE',
    });

    const dimasNetflixMandate = this.insertMandate({
      userId: dimas.userId,
      accountId: dimasAccount.accountId,
      billerId: netflixBiller.billerId,
      customerRefNumber: 'dimas.aditya@gmail.com',
      billingCycleDay: 25,
      status: 'ACTIVE',
      lastDetectedAmount: '186000.00',
    });
    const dimasTelkomMandate = this.insertMandate({
      userId: dimas.userId,
      accountId: dimasAccount.accountId,
      billerId: telkomBiller.billerId,
      customerRefNumber: '123456789012',
      billingCycleDay: 20,
      status: 'ACTIVE',
      lastDetectedAmount: '100000.00',
    });
    const dimasPausedMandate = this.insertMandate({
      userId: dimas.userId,
      accountId: dimasAccount.accountId,
      billerId: spotifyBiller.billerId,
      customerRefNumber: 'dimas.aditya@gmail.com',
      billingCycleDay: 15,
      status: 'PAUSED',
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
    const suspendedAdmin = this.insertAdmin({
      username: 'inactive.ops',
      email: 'inactive.ops@bni.co.id',
      passwordHash,
      fullName: 'Suspended Admin',
      role: 'ADMIN_OPS',
      status: 'SUSPENDED',
    });

    const dimasPref = this.savePreference({
      userId: dimas.userId,
      daysBefore: 3,
      isEnabled: true,
      alertOnPriceHike: true,
    });

    const dimasToken = this.saveDeviceToken({
      userId: dimas.userId,
      deviceId: 'device-ios-dimas-001',
      expoPushToken: 'ExponentPushToken[mockDimasIosToken0001]',
      platform: 'IOS',
      deviceName: 'Dimas iPhone 15',
      isActive: true,
    });
    const ratnaToken = this.saveDeviceToken({
      userId: ratna.userId,
      deviceId: 'device-and-ratna-001',
      expoPushToken: 'ExponentPushToken[mockRatnaAndroidToken0002]',
      platform: 'ANDROID',
      deviceName: 'Ratna Galaxy S24',
      isActive: true,
    });

    const dimasNotif1 = this.saveNotification({
      userId: dimas.userId,
      adminId: null,
      category: 'SUBSCRIPTION',
      eventType: 'MANDATE_REMINDER',
      title: 'Pengingat debet: Netflix Standard',
      body: 'Autodebet Netflix Standard dijalankan 3 hari lagi. Pastikan saldo cukup, ya.',
      referenceType: 'MANDATE',
      referenceId: String(dimasNetflixMandate.mandateId),
      metadataJson: JSON.stringify({
        estimatedAmount: '186000.00',
        bniFee: '2000.00',
        totalEstimated: '188000.00',
        daysBefore: 3,
        actions: ['PAUSE_MANDATE', 'CANCEL_MANDATE'],
        billerName: 'Netflix Standard',
        dueDate: '2026-12-28',
      }),
      channel: 'BOTH',
      deliveryStatus: 'SENT',
      isRead: false,
      dedupKey: 'seed-ntf-cust-m2-2026-11',
      createdAt: new Date('2026-12-01T05:00:01.000Z'),
    });
    const dimasNotif2 = this.saveNotification({
      userId: dimas.userId,
      adminId: null,
      category: 'TRANSACTION',
      eventType: 'DEBIT_SUCCESS',
      title: 'Auto-Debit Berhasil: Spotify Premium',
      body: 'Rp 54.990 berhasil didebit untuk Spotify Premium.',
      referenceType: 'TRANSACTION',
      referenceId: '1',
      metadataJson: JSON.stringify({ amount: '54990.00' }),
      channel: 'BOTH',
      deliveryStatus: 'SENT',
      isRead: false,
      dedupKey: 'seed-ntf-cust-tx1-2026-11',
      createdAt: new Date('2026-12-02T05:00:01.000Z'),
    });
    const ratnaNotif1 = this.saveNotification({
      userId: ratna.userId,
      adminId: null,
      category: 'TRANSACTION',
      eventType: 'DEBIT_FAILED',
      title: 'Auto-Debit Masuk Retry Queue',
      body: 'Saldo tidak mencukupi untuk tagihan PLN Pascabayar.',
      referenceType: 'TRANSACTION',
      referenceId: '2',
      metadataJson: null,
      channel: 'BOTH',
      deliveryStatus: 'SENT',
      isRead: false,
      dedupKey: 'seed-ntf-ratna-tx2-2026-11',
      createdAt: new Date('2026-12-02T06:00:01.000Z'),
    });
    const budiNotif1 = this.saveNotification({
      userId: null,
      adminId: budiOps.adminId,
      category: 'OPERATIONS',
      eventType: 'RETRY_QUEUE_ALERT',
      title: 'Retry Queue Alert: PLN Pascabayar',
      body: 'Transaction #2 entered retry queue due to insufficient funds.',
      referenceType: 'TRANSACTION',
      referenceId: '2',
      metadataJson: JSON.stringify({ mandateId: 3 }),
      channel: 'IN_APP',
      deliveryStatus: 'SENT',
      isRead: false,
      dedupKey: 'seed-ntf-admin-tx2-2026-11',
      createdAt: new Date('2026-12-02T06:05:00.000Z'),
    });
    const sariNotif1 = this.saveNotification({
      userId: null,
      adminId: sariBiz.adminId,
      category: 'OPERATIONS',
      eventType: 'BILLER_SETTLEMENT_REPORT',
      title: 'Daily Biller Summary Ready',
      body: 'Biller settlement summary for 2026-12-02 is available.',
      referenceType: 'BILLER',
      referenceId: '1',
      metadataJson: null,
      channel: 'IN_APP',
      deliveryStatus: 'SENT',
      isRead: false,
      dedupKey: 'seed-ntf-sari-rep-2026-12-02',
      createdAt: new Date('2026-12-02T07:00:00.000Z'),
    });

    return {
      dimas,
      ratna,
      bimaNoToken,
      suspendedUser,
      dimasAccount,
      ratnaAccount,
      netflixBiller,
      telkomBiller,
      spotifyBiller,
      dimasNetflixMandate,
      dimasTelkomMandate,
      dimasPausedMandate,
      budiOps,
      sariBiz,
      rakaSuper,
      suspendedAdmin,
      dimasPref,
      dimasToken,
      ratnaToken,
      dimasNotif1,
      dimasNotif2,
      ratnaNotif1,
      budiNotif1,
      sariNotif1,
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

export function createMockNotificationsDataSource(store: InMemoryNotificationsStore): DataSource {
  const getCollection = (entity: EntityTarget<ObjectLiteral>): ObjectLiteral[] => {
    if (entity === UserEntity) return store.users;
    if (entity === AdminUserEntity) return store.admins;
    if (entity === AccountEntity) return store.accounts;
    if (entity === BillerEntity) return store.billers;
    if (entity === SubscriptionMandateEntity) return store.mandates;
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
      const biller = store.billers.find((b) => b.billerId === m.billerId);
      const account = store.accounts.find((a) => a.accountId === m.accountId);
      return {
        ...m,
        lastDetectedAmount: Money.from(m.lastDetectedAmount),
        biller: biller
          ? {
              ...biller,
              fixedAmount: Money.from(biller.fixedAmount),
              bniFee: Money.from(biller.bniFee),
              merchantFee: Money.from(biller.merchantFee),
            }
          : undefined,
        account: account ? { ...account, balance: Money.from(account.balance) } : undefined,
      } as unknown as T;
    }
    return { ...row };
  };

  const saveOne = <T extends ObjectLiteral>(entity: EntityTarget<T>, payload: Partial<T>): T => {
    if (entity === NotificationPreferenceEntity) {
      return { ...store.savePreference(payload as Partial<NotificationPreferenceEntity>) } as unknown as T;
    }
    if (entity === NotificationEntity) {
      return { ...store.saveNotification(payload as Partial<NotificationEntity>) } as unknown as T;
    }
    if (entity === UserDeviceTokenEntity) {
      return { ...store.saveDeviceToken(payload as Partial<UserDeviceTokenEntity>) } as unknown as T;
    }
    if (entity === SubscriptionMandateEntity) {
      const p = payload as Partial<SubscriptionMandateEntity>;
      if (p.mandateId) {
        const idx = store.mandates.findIndex((m) => m.mandateId === p.mandateId);
        if (idx >= 0) {
          store.mandates[idx] = Object.assign(store.mandates[idx], p);
          return hydrateRow(entity, store.mandates[idx] as unknown as T);
        }
      }
      const created = store.insertMandate(p as Parameters<InMemoryNotificationsStore['insertMandate']>[0]);
      return hydrateRow(entity, created as unknown as T);
    }
    throw new Error(`Unsupported save entity: ${String(entity)}`);
  };

  const makeRepo = <T extends ObjectLiteral>(entityClass: EntityTarget<T>) => ({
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
        const rows = getCollection(entityClass) as T[];
        const matched = opts?.where ? rows.filter((r) => matchesWhere(r, opts.where)) : rows;
        const sorted = applySort(matched, opts?.order);
        return sorted[0] ? hydrateRow(entityClass, sorted[0]) : null;
      }
    ),
    findOneBy: jest.fn(async (where: unknown) => {
      const found = (getCollection(entityClass) as T[]).find((r) => matchesWhere(r, where));
      return found ? hydrateRow(entityClass, found) : null;
    }),
    find: jest.fn(
      async (opts?: {
        where?: unknown;
        order?: Record<string, 'ASC' | 'DESC'>;
        skip?: number;
        take?: number;
        relations?: unknown;
      }) => {
        const rows = (getCollection(entityClass) as T[]).filter((r) =>
          matchesWhere(r, opts?.where)
        );
        const sorted = applySort(rows, opts?.order);
        const start = opts?.skip ?? 0;
        const sliced = opts?.take !== undefined ? sorted.slice(start, start + opts.take) : sorted.slice(start);
        return sliced.map((r) => hydrateRow(entityClass, r));
      }
    ),
    findAndCount: jest.fn(
      async (opts?: {
        where?: unknown;
        order?: Record<string, 'ASC' | 'DESC'>;
        skip?: number;
        take?: number;
      }): Promise<[T[], number]> => {
        const rows = (getCollection(entityClass) as T[]).filter((r) =>
          matchesWhere(r, opts?.where)
        );
        const sorted = applySort(rows, opts?.order);
        const start = opts?.skip ?? 0;
        const sliced = opts?.take !== undefined ? sorted.slice(start, start + opts.take) : sorted.slice(start);
        return [sliced.map((r) => hydrateRow(entityClass, r)), sorted.length];
      }
    ),
    count: jest.fn(async (opts?: { where?: unknown }) => {
      return (getCollection(entityClass) as T[]).filter((r) => matchesWhere(r, opts?.where)).length;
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
    createQueryBuilder: (_alias?: string) => {
      const predicates: Array<(row: Record<string, unknown>) => boolean> = [];
      const orders: Array<{ field: string; dir: 'ASC' | 'DESC' }> = [];
      let updateFields: Record<string, unknown> | null = null;
      let skipVal = 0;
      let takeVal: number | undefined;

      const parseClause = (clause: string, params?: Record<string, unknown>) => {
        if (!params) return () => true;
        return (row: Record<string, unknown>) => {
          const lower = clause.toLowerCase();
          return Object.entries(params).every(([k, v]) => {
            if (Array.isArray(v) && lower.includes('in')) {
              const targetKey = k in row ? k : Object.keys(row).find((rk) => lower.includes(rk.toLowerCase())) ?? k;
              return v.includes(row[targetKey]);
            }
            if (k in row) {
              return row[k] === v;
            }
            // fallback column-name mapping e.g. :userId vs userId, :isRead vs isRead
            const snakeOrField = Object.keys(row).find(
              (rk) => rk.toLowerCase() === k.toLowerCase()
            );
            return snakeOrField ? row[snakeOrField] === v : true;
          });
        };
      };

      const builder = {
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
              if (predicates.every((fn) => fn(r as Record<string, unknown>))) {
                Object.assign(r, updateFields);
                affected += 1;
              }
            }
          }
          return { affected, raw: [], generatedMaps: [] };
        },
        async getOne(): Promise<T | null> {
          const rows = (getCollection(entityClass) as T[]).filter((r) =>
            predicates.every((fn) => fn(r as Record<string, unknown>))
          );
          return rows[0] ? hydrateRow(entityClass, rows[0]) : null;
        },
        async getMany(): Promise<T[]> {
          const rows = (getCollection(entityClass) as T[]).filter((r) =>
            predicates.every((fn) => fn(r as Record<string, unknown>))
          );
          const orderObj: Record<string, 'ASC' | 'DESC'> = {};
          for (const o of orders) orderObj[o.field] = o.dir;
          const sorted = orders.length > 0 ? applySort(rows, orderObj) : rows;
          const sliced =
            takeVal !== undefined ? sorted.slice(skipVal, skipVal + takeVal) : sorted.slice(skipVal);
          return sliced.map((r) => hydrateRow(entityClass, r));
        },
        async getManyAndCount(): Promise<[T[], number]> {
          const rows = (getCollection(entityClass) as T[]).filter((r) =>
            predicates.every((fn) => fn(r as Record<string, unknown>))
          );
          const orderObj: Record<string, 'ASC' | 'DESC'> = {};
          for (const o of orders) orderObj[o.field] = o.dir;
          const sorted = orders.length > 0 ? applySort(rows, orderObj) : rows;
          const sliced =
            takeVal !== undefined ? sorted.slice(skipVal, skipVal + takeVal) : sorted.slice(skipVal);
          return [sliced.map((r) => hydrateRow(entityClass, r)), sorted.length];
        },
      };
      return builder;
    },
  });

  const manager = {
    getRepository: <T extends ObjectLiteral>(entity: EntityTarget<T>) => makeRepo(entity),
    save: async <T extends ObjectLiteral>(
      entityOrTarget: EntityTarget<T> | T,
      maybeEntity?: T
    ) => {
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
      let snap: NotificationsStoreSnapshot | null = null;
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
