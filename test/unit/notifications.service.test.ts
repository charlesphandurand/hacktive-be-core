import fs from 'fs';
import path from 'path';
import { Request, Response } from 'express';
import { Decimal, Money } from '../../lib/money';
import { errorHandler } from '../../lib/middleware/error-handler';
import {
  NotificationCategory,
  NotificationChannel,
  NotificationDeliveryStatus,
  NotificationEntity,
  NotificationPreferenceEntity,
  UserDeviceTokenEntity,
} from '../../src/notifications/notifications.model';
import {
  createMockNotificationsDataSource,
  createMockPushNotifier,
  ensureTestNotificationsEnv,
  ExpoPushMessagePayload,
  InMemoryNotificationsStore,
} from '../helpers/notifications-test-helpers';

ensureTestNotificationsEnv();

const ntfStore = new InMemoryNotificationsStore();
const mockNtfDataSource = createMockNotificationsDataSource(ntfStore);
const mockPushNotifier = createMockPushNotifier();

jest.mock('../../db/data-source', () => ({
  AppDataSource: mockNtfDataSource,
  initializeDatabase: jest.fn(async () => mockNtfDataSource),
  closeDatabase: jest.fn(async () => undefined),
  checkDatabaseHealth: jest.fn(async () => 'connected'),
}));

jest.mock('../../lib/push-notifier', () => ({
  sendExpoPushMessages: mockPushNotifier.sendExpoPushMessages,
  getMockPushQueue: jest.fn(() => mockPushNotifier.sentBatches.flat()),
  clearMockPushQueue: jest.fn(() => mockPushNotifier.reset()),
}));

interface SendNotificationInput {
  userId?: number | null;
  adminId?: number | null;
  category: NotificationCategory;
  eventType: string;
  title: string;
  body: string;
  referenceType?: string | null;
  referenceId?: string | null;
  metadata?: Record<string, unknown> | null;
  channel?: NotificationChannel;
  dedupKey?: string | null;
}

interface NotificationDtoContract {
  notificationId: number;
  userId?: number | null;
  adminId?: number | null;
  category: NotificationCategory;
  eventType: string;
  title: string;
  body: string;
  referenceType: string | null;
  referenceId: string | null;
  metadata: Record<string, unknown> | null;
  channel: NotificationChannel;
  deliveryStatus: NotificationDeliveryStatus;
  isRead: boolean;
  readAt: string | Date | null;
  createdAt: string | Date;
}

interface BuildReminderInput {
  userId: number;
  mandateId: number;
  billerDisplayName: string;
  previousAmount: Decimal.Value;
  upcomingAmount: Decimal.Value;
  bniFee: Decimal.Value;
  accountBalance: Decimal.Value;
  daysBefore: number;
  isEnabled: boolean;
  alertOnPriceHike: boolean;
  businessDateWib: string;
  dueDate: string;
}

interface NotificationsServiceContract {
  send(
    input: SendNotificationInput
  ): Promise<{ notification: NotificationDtoContract; deduplicated: boolean }>;
  sendBulk(
    inputs: SendNotificationInput[]
  ): Promise<Array<{ notification: NotificationDtoContract; deduplicated: boolean }>>;
  evaluatePriceHike(
    previousAmount: Decimal,
    currentAmount: Decimal
  ): { isPriceHike: boolean; increasePercent: string; thresholdAmount: string };
  buildReminderPayload(input: BuildReminderInput): SendNotificationInput | null;
}

function loadNotificationsServiceInstance(): NotificationsServiceContract {
  const resolved = path.resolve(__dirname, '../../src/notifications/notifications.service');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require(resolved) as {
    NotificationsService: new () => NotificationsServiceContract;
  };
  return new mod.NotificationsService();
}

function loadActualPushNotifier(): {
  sendExpoPushMessages: (
    messages: ExpoPushMessagePayload[]
  ) => Promise<Array<{ status: 'ok' | 'error'; id?: string; details?: { error?: string } }>>;
  getMockPushQueue?: () => ExpoPushMessagePayload[];
  clearMockPushQueue?: () => void;
} {
  const resolved = path.resolve(__dirname, '../../lib/push-notifier');
  return jest.requireActual(resolved);
}

describe('MOD-05 Notifications Hub & Smart Anomaly Alerts — Unit Tests (Jest)', () => {
  let fixtures: ReturnType<InMemoryNotificationsStore['seedDefaults']>;

  beforeEach(() => {
    ensureTestNotificationsEnv();
    mockPushNotifier.reset();
    fixtures = ntfStore.seedDefaults();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // =========================================================================
  // Suite 1 & 3: Price Hike Detection & Reminder Payload (FT-NTF-01 / FT-NTF-03)
  // =========================================================================
  describe('Price Hike Anomaly Detection & Reminder Payload', () => {
    it('TC-NTF-05: evaluatePriceHike treats exact +20.00% (120000.00) as false and >20% (120000.01) as true', () => {
      const service = loadNotificationsServiceInstance();

      const exact20 = service.evaluatePriceHike(
        Money.from('100000.00'),
        Money.from('120000.00')
      );
      expect(exact20).toEqual({
        isPriceHike: false,
        increasePercent: '20.00',
        thresholdAmount: '120000.00',
      });

      const over20 = service.evaluatePriceHike(
        Money.from('100000.00'),
        Money.from('120000.01')
      );
      expect(over20.isPriceHike).toBe(true);
      expect(over20.thresholdAmount).toBe('120000.00');
      expect(over20.increasePercent).toBe(
        Money.toFixed2(Money.percentIncrease('100000.00', '120000.01'))
      );
    });

    it('TC-NTF-24: evaluatePriceHike handles previousAmount <= 0 safely as non-hike baseline', () => {
      const service = loadNotificationsServiceInstance();

      expect(service.evaluatePriceHike(Money.from('0.00'), Money.from('186000.00'))).toEqual({
        isPriceHike: false,
        increasePercent: '0.00',
        thresholdAmount: '0.00',
      });
      expect(service.evaluatePriceHike(Money.from('-1000.00'), Money.from('50000.00'))).toEqual({
        isPriceHike: false,
        increasePercent: '0.00',
        thresholdAmount: '0.00',
      });
    });

    it('TC-NTF-25: evaluatePriceHike handles fractional decimal math and price decreases cleanly', () => {
      const service = loadNotificationsServiceInstance();

      const fracHike = service.evaluatePriceHike(
        Money.from('33333.33'),
        Money.from('40000.00')
      );
      expect(fracHike.isPriceHike).toBe(true);
      expect(fracHike.thresholdAmount).toBe('40000.00');
      expect(fracHike.increasePercent).toBe(
        Money.toFixed2(Money.percentIncrease('33333.33', '40000.00'))
      );

      const decrease = service.evaluatePriceHike(
        Money.from('100000.00'),
        Money.from('90000.00')
      );
      expect(decrease).toEqual({
        isPriceHike: false,
        increasePercent: '-10.00',
        thresholdAmount: '120000.00',
      });
    });

    it('TC-NTF-03 (unit): buildReminderPayload suppresses reminder in Silent Mode while critical SECURITY alerts still persist', async () => {
      const service = loadNotificationsServiceInstance();

      const skippedPayload = service.buildReminderPayload({
        userId: fixtures.dimas.userId,
        mandateId: fixtures.dimasNetflixMandate.mandateId,
        billerDisplayName: 'Netflix Standard',
        previousAmount: '186000.00',
        upcomingAmount: '186000.00',
        bniFee: '2000.00',
        accountBalance: '5000000.00',
        daysBefore: 3,
        isEnabled: false,
        alertOnPriceHike: true,
        businessDateWib: '2026-12-03',
        dueDate: '2026-12-06',
      });
      expect(skippedPayload).toBeNull();

      const beforeCount = ntfStore.notifications.length;
      const securityRes = await service.send({
        userId: fixtures.dimas.userId,
        category: 'SECURITY',
        eventType: 'BIOMETRIC_ENROLLED',
        title: 'Biometric Device Enrolled',
        body: 'A new biometric key was enrolled for your account.',
        channel: 'BOTH',
      });
      expect(securityRes.deduplicated).toBe(false);
      expect(securityRes.notification.category).toBe('SECURITY');
      expect(ntfStore.notifications).toHaveLength(beforeCount + 1);
    });

    it('TC-NTF-06: buildReminderPayload suppresses priceHikeDetected when alertOnPriceHike = false despite +50% surge', () => {
      const service = loadNotificationsServiceInstance();

      const payload = service.buildReminderPayload({
        userId: fixtures.dimas.userId,
        mandateId: fixtures.dimasTelkomMandate.mandateId,
        billerDisplayName: 'Telkom IndiHome',
        previousAmount: '100000.00',
        upcomingAmount: '150000.00',
        bniFee: '2500.00',
        accountBalance: '5000000.00',
        daysBefore: 3,
        isEnabled: true,
        alertOnPriceHike: false,
        businessDateWib: '2026-12-03',
        dueDate: '2026-12-06',
      });

      expect(payload).not.toBeNull();
      expect(payload!.eventType).toBe('MANDATE_REMINDER');
      const flags = payload!.metadata?.flags as Record<string, unknown>;
      expect(flags.priceHikeDetected).toBe(false);
    });

    it('TC-NTF-26: buildReminderPayload sets eventType = PRICE_HIKE_ALERT and priceHikeDetected = true when opted in', () => {
      const service = loadNotificationsServiceInstance();

      const payload = service.buildReminderPayload({
        userId: fixtures.dimas.userId,
        mandateId: fixtures.dimasTelkomMandate.mandateId,
        billerDisplayName: 'Telkom IndiHome',
        previousAmount: '100000.00',
        upcomingAmount: '125000.00',
        bniFee: '2000.00',
        accountBalance: '200000.00',
        daysBefore: 3,
        isEnabled: true,
        alertOnPriceHike: true,
        businessDateWib: '2026-12-03',
        dueDate: '2026-12-06',
      });

      expect(payload).not.toBeNull();
      expect(payload!.eventType).toBe('PRICE_HIKE_ALERT');
      expect(payload!.title).toBe('Tarif Telkom IndiHome naik');
      expect(payload!.body).toBe(
        'Tagihan bulan ini lebih tinggi dari biasanya. Cek rinciannya sebelum didebet.'
      );
      expect(payload!.category).toBe('SUBSCRIPTION');
      expect(payload!.referenceType).toBe('MANDATE');
      expect(payload!.channel).toBe('BOTH');
      expect(payload!.metadata).toMatchObject({
        flags: { priceHikeDetected: true, balanceSufficient: true },
        estimatedAmount: '125000.00',
        bniFee: '2000.00',
        totalEstimated: '127000.00',
        daysBefore: 3,
        actions: ['PAUSE_MANDATE', 'CANCEL_MANDATE'],
        billerName: 'Telkom IndiHome',
        dueDate: '2026-12-06',
      });
    });

    it('TC-NTF-27: buildReminderPayload checks balanceSufficient exact tie vs 0.01 short after bniFee', () => {
      const service = loadNotificationsServiceInstance();

      const exactTie = service.buildReminderPayload({
        userId: fixtures.dimas.userId,
        mandateId: fixtures.dimasNetflixMandate.mandateId,
        billerDisplayName: 'Netflix Standard',
        previousAmount: '186000.00',
        upcomingAmount: '186000.00',
        bniFee: '2000.00',
        accountBalance: '188000.00',
        daysBefore: 3,
        isEnabled: true,
        alertOnPriceHike: true,
        businessDateWib: '2026-12-03',
        dueDate: '2026-12-06',
      });
      expect((exactTie!.metadata?.flags as Record<string, unknown>).balanceSufficient).toBe(true);

      const oneCentShort = service.buildReminderPayload({
        userId: fixtures.dimas.userId,
        mandateId: fixtures.dimasNetflixMandate.mandateId,
        billerDisplayName: 'Netflix Standard',
        previousAmount: '186000.00',
        upcomingAmount: '186000.00',
        bniFee: '2000.00',
        accountBalance: '187999.99',
        daysBefore: 3,
        isEnabled: true,
        alertOnPriceHike: true,
        businessDateWib: '2026-12-03',
        dueDate: '2026-12-06',
      });
      expect((oneCentShort!.metadata?.flags as Record<string, unknown>).balanceSufficient).toBe(false);
    });

    it('TC-NTF-28: buildReminderPayload generates deterministic reminder dedupKey & referenceId', () => {
      const service = loadNotificationsServiceInstance();

      const payload = service.buildReminderPayload({
        userId: fixtures.dimas.userId,
        mandateId: 42,
        billerDisplayName: 'Spotify',
        previousAmount: '54990.00',
        upcomingAmount: '54990.00',
        bniFee: '0.00',
        accountBalance: '500000.00',
        daysBefore: 5,
        isEnabled: true,
        alertOnPriceHike: true,
        businessDateWib: '2026-12-03',
        dueDate: '2026-12-08',
      });

      expect(payload).not.toBeNull();
      expect(payload!.dedupKey).toBe('reminder:m42:2026-12-03');
      expect(payload!.referenceId).toBe('42');
      expect(payload!.metadata?.daysBefore).toBe(5);
    });
  });

  // =========================================================================
  // Suite 6: Internal Producer send(), sendBulk() & Expo Push Dispatch
  // =========================================================================
  describe('Generic Producer send(), sendBulk() & Expo Push Dispatch', () => {
    it('TC-NTF-11: send() deduplicates by non-null dedupKey without creating duplicate row or duplicate push', async () => {
      const service = loadNotificationsServiceInstance();
      const beforeRows = ntfStore.notifications.length;

      const first = await service.send({
        userId: fixtures.dimas.userId,
        category: 'SUBSCRIPTION',
        eventType: 'MANDATE_REMINDER',
        title: 'Reminder',
        body: 'Debit in 3 days',
        channel: 'BOTH',
        dedupKey: 'reminder:m1:2026-12-03',
      });
      const second = await service.send({
        userId: fixtures.dimas.userId,
        category: 'SUBSCRIPTION',
        eventType: 'MANDATE_REMINDER',
        title: 'Reminder',
        body: 'Debit in 3 days',
        channel: 'BOTH',
        dedupKey: 'reminder:m1:2026-12-03',
      });

      expect(first.deduplicated).toBe(false);
      expect(second.deduplicated).toBe(true);
      expect(second.notification.notificationId).toBe(first.notification.notificationId);
      expect(ntfStore.notifications).toHaveLength(beforeRows + 1);
      expect(mockPushNotifier.sendExpoPushMessages).toHaveBeenCalledTimes(1);
    });

    it('TC-NTF-40: send() rejects Exclusive Arc violations (both userId & adminId set, or neither set)', async () => {
      const service = loadNotificationsServiceInstance();

      await expect(
        service.send({
          userId: fixtures.dimas.userId,
          adminId: fixtures.budiOps.adminId,
          category: 'SYSTEM',
          eventType: 'BAD_OWNER',
          title: 'Invalid',
          body: 'Both set',
        })
      ).rejects.toThrow();

      await expect(
        service.send({
          category: 'SYSTEM',
          eventType: 'MISSING_OWNER',
          title: 'Invalid',
          body: 'Neither set',
        })
      ).rejects.toThrow();
    });

    it('TC-NTF-41: multiple send() calls with null/omitted dedupKey create distinct notification rows', async () => {
      const service = loadNotificationsServiceInstance();
      const before = ntfStore.notifications.length;

      const r1 = await service.send({
        userId: fixtures.dimas.userId,
        category: 'SECURITY',
        eventType: 'BIOMETRIC_ENROLLED',
        title: 'Enrolled 1',
        body: 'Key 1',
        channel: 'IN_APP',
      });
      const r2 = await service.send({
        userId: fixtures.dimas.userId,
        category: 'SECURITY',
        eventType: 'BIOMETRIC_ENROLLED',
        title: 'Enrolled 2',
        body: 'Key 2',
        channel: 'IN_APP',
        dedupKey: null,
      });

      expect(r1.deduplicated).toBe(false);
      expect(r2.deduplicated).toBe(false);
      expect(r1.notification.notificationId).not.toBe(r2.notification.notificationId);
      expect(ntfStore.notifications).toHaveLength(before + 2);
    });

    it('TC-NTF-42: IN_APP channel and admin notifications persist SENT without invoking Expo Push', async () => {
      const service = loadNotificationsServiceInstance();

      const custInApp = await service.send({
        userId: fixtures.dimas.userId,
        category: 'SYSTEM',
        eventType: 'SYSTEM_WELCOME',
        title: 'Welcome',
        body: 'In-app only message',
        channel: 'IN_APP',
      });
      const adminBoth = await service.send({
        adminId: fixtures.budiOps.adminId,
        category: 'OPERATIONS',
        eventType: 'BATCH_SUMMARY',
        title: 'Batch Done',
        body: '100 debits completed',
        channel: 'BOTH',
      });

      expect(custInApp.notification.deliveryStatus).toBe('SENT');
      expect(adminBoth.notification.deliveryStatus).toBe('SENT');
      expect(adminBoth.notification.channel).toBe('IN_APP');
      expect(mockPushNotifier.sendExpoPushMessages).not.toHaveBeenCalled();
    });

    it('TC-NTF-43: send() sets Android channelId per category and syncs iOS badge to customer unreadCount', async () => {
      const service = loadNotificationsServiceInstance();
      // Dimas starts with 2 unread seeded notifications
      await service.send({
        userId: fixtures.dimas.userId,
        category: 'SUBSCRIPTION',
        eventType: 'MANDATE_REMINDER',
        title: 'Sub',
        body: 'Body',
        channel: 'BOTH',
      });
      await service.send({
        userId: fixtures.dimas.userId,
        category: 'TRANSACTION',
        eventType: 'DEBIT_SUCCESS',
        title: 'Tx',
        body: 'Body',
        channel: 'PUSH',
      });
      await service.send({
        userId: fixtures.dimas.userId,
        category: 'SECURITY',
        eventType: 'BIOMETRIC_REVOKED',
        title: 'Sec',
        body: 'Body',
        channel: 'BOTH',
      });

      expect(mockPushNotifier.sentBatches).toHaveLength(3);
      expect(mockPushNotifier.sentBatches[0][0]).toMatchObject({
        to: fixtures.dimasToken.expoPushToken,
        channelId: 'subsync-alerts',
        badge: 3,
        sound: 'default',
        priority: 'high',
      });
      expect(mockPushNotifier.sentBatches[1][0]).toMatchObject({
        channelId: 'subsync-transactions',
        badge: 4,
      });
      expect(mockPushNotifier.sentBatches[2][0]).toMatchObject({
        channelId: 'default',
        badge: 5,
      });
    });

    it('TC-NTF-18: send() sets SKIPPED for 0 active tokens and deactivates tokens returning DeviceNotRegistered', async () => {
      const service = loadNotificationsServiceInstance();

      const skipped = await service.send({
        userId: fixtures.bimaNoToken.userId,
        category: 'SUBSCRIPTION',
        eventType: 'MANDATE_REMINDER',
        title: 'No Token',
        body: 'User has no device tokens',
        channel: 'BOTH',
      });
      expect(skipped.notification.deliveryStatus).toBe('SKIPPED');
      expect(mockPushNotifier.sendExpoPushMessages).not.toHaveBeenCalled();

      mockPushNotifier.setBehavior(() => [
        {
          to: fixtures.dimasToken.expoPushToken,
          status: 'error',
          message: 'Not registered',
          details: { error: 'DeviceNotRegistered' },
        },
      ]);

      const failed = await service.send({
        userId: fixtures.dimas.userId,
        category: 'SUBSCRIPTION',
        eventType: 'MANDATE_REMINDER',
        title: 'Stale Token',
        body: 'Should deactivate token',
        channel: 'BOTH',
      });
      expect(failed.notification.deliveryStatus).toBe('FAILED');
      const tokenRow = ntfStore.deviceTokens.find(
        (t) => t.deviceTokenId === fixtures.dimasToken.deviceTokenId
      );
      expect(tokenRow?.isActive).toBe(false);
    });

    it('TC-NTF-44: multi-device partial failure keeps SENT, updates healthy token lastUsedAt, deactivates bad token', async () => {
      const service = loadNotificationsServiceInstance();
      const staleTime = new Date('2026-11-01T00:00:00.000Z');
      fixtures.dimasToken.lastUsedAt = staleTime;

      const badToken = ntfStore.saveDeviceToken({
        userId: fixtures.dimas.userId,
        deviceId: 'device-and-old-002',
        expoPushToken: 'ExponentPushToken[OldStaleAndroid002]',
        platform: 'ANDROID',
        isActive: true,
        lastUsedAt: staleTime,
      });

      mockPushNotifier.setBehavior((msgs) =>
        msgs.map((m) =>
          m.to === badToken.expoPushToken
            ? {
                to: m.to,
                status: 'error',
                details: { error: 'DeviceNotRegistered' },
              }
            : { to: m.to, status: 'ok', id: 'ticket-ok-1' }
        )
      );

      const res = await service.send({
        userId: fixtures.dimas.userId,
        category: 'TRANSACTION',
        eventType: 'DEBIT_SUCCESS',
        title: 'Success',
        body: 'Partial delivery',
        channel: 'BOTH',
      });

      expect(res.notification.deliveryStatus).toBe('SENT');
      const updatedGood = ntfStore.deviceTokens.find(
        (t) => t.deviceTokenId === fixtures.dimasToken.deviceTokenId
      );
      const updatedBad = ntfStore.deviceTokens.find(
        (t) => t.deviceTokenId === badToken.deviceTokenId
      );
      expect(updatedGood?.isActive).toBe(true);
      expect(updatedGood?.lastUsedAt && updatedGood.lastUsedAt.getTime()).toBeGreaterThan(
        staleTime.getTime()
      );
      expect(updatedBad?.isActive).toBe(false);
    });

    it('TC-NTF-45: Expo transport exception persists row as FAILED without throwing or rolling back', async () => {
      const service = loadNotificationsServiceInstance();
      mockPushNotifier.setBehavior(async () => {
        throw new Error('Expo gateway timeout');
      });

      const res = await service.send({
        userId: fixtures.dimas.userId,
        category: 'TRANSACTION',
        eventType: 'DEBIT_FAILED',
        title: 'Debit Failed',
        body: 'Insufficient funds',
        channel: 'BOTH',
      });

      expect(res.deduplicated).toBe(false);
      expect(res.notification.deliveryStatus).toBe('FAILED');
      expect(
        ntfStore.notifications.some(
          (n) => n.notificationId === res.notification.notificationId && n.deliveryStatus === 'FAILED'
        )
      ).toBe(true);
    });

    it('TC-NTF-46: sendBulk() dispatches all items and deduplicates matching dedupKeys independently', async () => {
      const service = loadNotificationsServiceInstance();

      const results = await service.sendBulk([
        {
          userId: fixtures.dimas.userId,
          category: 'PROMO',
          eventType: 'CASHBACK_OFFER',
          title: 'Cashback 1',
          body: 'Body 1',
          channel: 'IN_APP',
          dedupKey: 'promo:bulk:u1',
        },
        {
          userId: fixtures.dimas.userId,
          category: 'SUBSCRIPTION',
          eventType: 'MANDATE_REMINDER',
          title: 'Dup Seed',
          body: 'Should deduplicate',
          channel: 'IN_APP',
          dedupKey: 'seed-ntf-cust-m2-2026-11',
        },
        {
          userId: fixtures.ratna.userId,
          category: 'PROMO',
          eventType: 'CASHBACK_OFFER',
          title: 'Cashback 2',
          body: 'Body 2',
          channel: 'IN_APP',
          dedupKey: 'promo:bulk:u2',
        },
      ]);

      expect(results).toHaveLength(3);
      expect(results[0].deduplicated).toBe(false);
      expect(results[1].deduplicated).toBe(true);
      expect(results[1].notification.notificationId).toBe(fixtures.dimasNotif1.notificationId);
      expect(results[2].deduplicated).toBe(false);
    });
  });

  // =========================================================================
  // Direct Unit Tests: lib/push-notifier.ts, Oracle Constraints & Parity
  // =========================================================================
  describe('lib/push-notifier.ts, Oracle Constraints & Postman Parity', () => {
    it('TC-NTF-47: lib/push-notifier.ts captures mock queue when EXPO_PUSH_ENABLED=false and chunks <=100 with Bearer token when enabled', async () => {
      const notifier = loadActualPushNotifier();
      const origFetch = global.fetch;
      const fetchMock = jest.fn(async (_url: unknown, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body ?? '[]')) as ExpoPushMessagePayload[];
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: parsed.map((_, i) => ({ status: 'ok', id: `exp-id-${i}` })),
          }),
        } as unknown as globalThis.Response;
      });
      global.fetch = fetchMock as unknown as typeof fetch;

      try {
        process.env.EXPO_PUSH_ENABLED = 'false';
        notifier.clearMockPushQueue?.();
        const mockTickets = await notifier.sendExpoPushMessages([
          {
            to: 'ExponentPushToken[mockDimasIosToken0001]',
            title: 'Mock Test',
            body: 'No network',
            channelId: 'subsync-alerts',
            badge: 1,
          },
        ]);
        expect(fetchMock).not.toHaveBeenCalled();
        expect(mockTickets[0].status).toBe('ok');

        process.env.EXPO_PUSH_ENABLED = 'true';
        process.env.EXPO_ACCESS_TOKEN = 'expo-test-bearer-token';
        const bulk205: ExpoPushMessagePayload[] = Array.from({ length: 205 }, (_, i) => ({
          to: `ExponentPushToken[BatchToken${i}]`,
          title: `Msg ${i}`,
          body: 'Batch test',
        }));

        const liveTickets = await notifier.sendExpoPushMessages(bulk205);
        expect(liveTickets).toHaveLength(205);
        expect(fetchMock).toHaveBeenCalledTimes(3);
        expect(JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body))).toHaveLength(100);
        expect(JSON.parse(String((fetchMock.mock.calls[1][1] as RequestInit).body))).toHaveLength(100);
        expect(JSON.parse(String((fetchMock.mock.calls[2][1] as RequestInit).body))).toHaveLength(5);
        expect((fetchMock.mock.calls[0][1] as RequestInit).headers).toMatchObject({
          Authorization: 'Bearer expo-test-bearer-token',
        });
      } finally {
        global.fetch = origFetch;
        ensureTestNotificationsEnv();
        delete process.env.EXPO_ACCESS_TOKEN;
      }
    });

    it('TC-NTF-59: Oracle ORA-00001 on duplicate non-null DEDUP_KEY maps to 409 CONFLICT in errorHandler', () => {
      const duplicateKey = 'direct:dup:key';
      ntfStore.saveNotification({
        userId: fixtures.dimas.userId,
        category: 'SYSTEM',
        eventType: 'DIRECT_ONE',
        title: 'First',
        body: 'First body',
        dedupKey: duplicateKey,
      });

      let caught: Error | undefined;
      try {
        ntfStore.saveNotification({
          userId: fixtures.dimas.userId,
          category: 'SYSTEM',
          eventType: 'DIRECT_TWO',
          title: 'Second',
          body: 'Second body',
          dedupKey: duplicateKey,
        });
      } catch (err) {
        caught = err as Error;
      }

      expect(caught).toBeDefined();
      expect(caught!.message).toContain('ORA-00001');

      const jsonMock = jest.fn();
      const statusMock = jest.fn(() => ({ json: jsonMock }));
      const req = { requestId: 'req-ora-001', method: 'POST', originalUrl: '/test' } as unknown as Request;
      const res = { status: statusMock } as unknown as Response;

      errorHandler(caught!, req, res, jest.fn());
      expect(statusMock).toHaveBeenCalledWith(409);
      expect(jsonMock).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          error: expect.objectContaining({
            code: 'CONFLICT',
            requestId: 'req-ora-001',
          }),
        })
      );
    });

    it('TC-NTF-60: Oracle ORA-02290 check constraints (daysBefore, category, platform) map to 400 CONSTRAINT_VIOLATION', () => {
      const checkErrors: Error[] = [];

      for (const fn of [
        () =>
          ntfStore.savePreference({
            prefId: fixtures.dimasPref.prefId,
            daysBefore: 99,
          } as Partial<NotificationPreferenceEntity>),
        () =>
          ntfStore.saveNotification({
            userId: fixtures.dimas.userId,
            category: 'INVALID_CAT' as NotificationCategory,
            eventType: 'BAD',
            title: 'Bad',
            body: 'Bad',
          } as Partial<NotificationEntity>),
        () =>
          ntfStore.saveDeviceToken({
            userId: fixtures.dimas.userId,
            deviceId: 'win-device',
            expoPushToken: 'ExponentPushToken[WinTest001]',
            platform: 'WINDOWS' as UserDeviceTokenEntity['platform'],
          }),
      ]) {
        try {
          fn();
        } catch (err) {
          checkErrors.push(err as Error);
        }
      }

      expect(checkErrors).toHaveLength(3);
      for (const err of checkErrors) {
        expect(err.message).toContain('ORA-02290');
        const jsonMock = jest.fn();
        const statusMock = jest.fn(() => ({ json: jsonMock }));
        const req = { requestId: 'req-ora-2290', method: 'PUT', originalUrl: '/test' } as unknown as Request;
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

    it('TC-NTF-63 (unit): errorHandler returns standard envelope without leaking SQL statements or secrets', () => {
      const fakeDbErr = Object.assign(
        new Error('ORA-02291: integrity constraint (SELECT passwordHash FROM USERS)'),
        { errorNum: 2291 }
      );
      const jsonMock = jest.fn();
      const statusMock = jest.fn(() => ({ json: jsonMock }));
      const req = { requestId: 'req-sec-63', method: 'POST', originalUrl: '/test' } as unknown as Request;
      const res = { status: statusMock } as unknown as Response;

      errorHandler(fakeDbErr, req, res, jest.fn());
      expect(statusMock).toHaveBeenCalledWith(400);
      const payload = jsonMock.mock.calls[0][0];
      expect(JSON.stringify(payload)).not.toContain('passwordHash');
      expect(JSON.stringify(payload)).not.toContain('SELECT ');
      expect(payload.error.requestId).toBe('req-sec-63');
    });

    it('TC-NTF-64: EXPO_PUSH_ENABLED=false test guard and Postman Notifications parity (15 requests, zero secrets)', () => {
      expect(process.env.EXPO_PUSH_ENABLED).toBe('false');

      const colPath = path.resolve(__dirname, '../../postman/wondr-subsync.postman_collection.json');
      const envPath = path.resolve(__dirname, '../../postman/wondr-subsync.postman_environment.json');

      const col = JSON.parse(fs.readFileSync(colPath, 'utf8')) as {
        item: Array<{
          name: string;
          item?: Array<{ name: string; request?: { method: string; url?: { raw?: string } }; event?: unknown[] }>;
        }>;
      };
      const env = JSON.parse(fs.readFileSync(envPath, 'utf8')) as {
        values: Array<{ key: string; value: string }>;
      };

      const ntfFolder = col.item.find((f) => f.name.toLowerCase() === 'notifications');
      expect(ntfFolder).toBeDefined();
      expect(ntfFolder!.item).toBeDefined();
      expect(ntfFolder!.item!.length).toBeGreaterThanOrEqual(15);

      const serializedCol = JSON.stringify(ntfFolder);
      expect(serializedCol).not.toContain('Bearer eyJ');
      expect(serializedCol).not.toContain('expo-secret');
      for (const reqItem of ntfFolder!.item!) {
        expect(reqItem.event && reqItem.event.length).toBeGreaterThan(0);
      }

      const envKeys = new Set(env.values.map((v) => v.key));
      expect(envKeys.has('notificationId')).toBe(true);
      expect(envKeys.has('deviceTokenId')).toBe(true);
      expect(envKeys.has('expoPushToken')).toBe(true);
    });

    it('KI #19 (unit): registerDeviceToken create path always returns isActive: true', async () => {
      const { NotificationsService } = require('../../src/notifications/notifications.service') as typeof import('../../src/notifications/notifications.service');
      const svc = new NotificationsService();
      const result = await svc.registerDeviceToken(fixtures.dimas.userId, {
        deviceId: 'ki-19-dev-01',
        expoPushToken: 'ExponentPushToken[Ki19FreshToken001]',
        platform: 'ANDROID',
        deviceName: 'Pixel 9',
      });
      expect(result.isActive).toBe(true);
    });

    it('KI #18 & Item 7b (unit): builds Indonesian reminder copy without raw nominal and sets ttl=86400 for MANDATE_REMINDER', async () => {
      const service = loadNotificationsServiceInstance();

      const h3Payload = service.buildReminderPayload({
        userId: fixtures.dimas.userId,
        mandateId: 11,
        billerDisplayName: 'Spotify Premium',
        previousAmount: '54990.00',
        upcomingAmount: '54990.00',
        bniFee: '1500.00',
        accountBalance: '500000.00',
        daysBefore: 3,
        isEnabled: true,
        alertOnPriceHike: true,
        businessDateWib: '2026-12-22',
        dueDate: '2026-12-25',
      });
      expect(h3Payload!.title).toBe('Pengingat debet: Spotify Premium');
      expect(h3Payload!.body).toBe(
        'Autodebet Spotify Premium dijalankan 3 hari lagi. Pastikan saldo cukup, ya.'
      );
      expect(h3Payload!.body).not.toContain('56490');
      expect(h3Payload!.metadata).toMatchObject({
        billerName: 'Spotify Premium',
        dueDate: '2026-12-25',
        totalEstimated: '56490.00',
      });

      const h1Payload = service.buildReminderPayload({
        userId: fixtures.dimas.userId,
        mandateId: 11,
        billerDisplayName: 'Spotify Premium',
        previousAmount: '54990.00',
        upcomingAmount: '54990.00',
        bniFee: '1500.00',
        accountBalance: '500000.00',
        daysBefore: 1,
        isEnabled: true,
        alertOnPriceHike: true,
        businessDateWib: '2026-12-24',
        dueDate: '2026-12-25',
      });
      expect(h1Payload!.body).toBe(
        'Autodebet Spotify Premium dijalankan besok. Pastikan saldo cukup, ya.'
      );

      await service.send(h3Payload!);
      await service.send({
        userId: fixtures.dimas.userId,
        category: 'TRANSACTION',
        eventType: 'DEBIT_SUCCESS',
        title: 'Spotify Premium berhasil didebet',
        body: 'Pembayaran bulan ini berhasil. Struk tersedia di aplikasi.',
        channel: 'BOTH',
      });

      expect(mockPushNotifier.sentBatches).toHaveLength(2);
      expect(mockPushNotifier.sentBatches[0][0].ttl).toBe(86400);
      expect(mockPushNotifier.sentBatches[1][0].ttl).toBeUndefined();
    });
  });
});
