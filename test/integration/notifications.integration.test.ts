import request from 'supertest';
import {
  buildAccessJwt,
  TEST_JWT_ACCESS_SECRET,
} from '../helpers/auth-test-helpers';
import {
  createMockNotificationsDataSource,
  createMockPushNotifier,
  ensureTestNotificationsEnv,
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

import { app } from '../../src/app';

function assertStandardErrorEnvelope(
  res: request.Response,
  expectedStatus: number,
  expectedCode?: string
): void {
  expect(res.status).toBe(expectedStatus);
  expect(res.headers['x-request-id']).toBeTruthy();
  expect(res.body.success).toBe(false);
  expect(res.body.error).toBeDefined();
  expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
  if (expectedCode) {
    expect(res.body.error.code).toBe(expectedCode);
  }
  const serialized = JSON.stringify(res.body);
  expect(serialized).not.toContain('passwordHash');
  expect(serialized).not.toContain('SELECT ');
  expect(serialized).not.toContain(TEST_JWT_ACCESS_SECRET);
}

describe('MOD-05 Notifications Hub & Smart Alerts — HTTP Integration Tests (Supertest)', () => {
  let fixtures: ReturnType<InMemoryNotificationsStore['seedDefaults']>;
  let dimasToken: string;
  let ratnaToken: string;
  let bimaToken: string;
  let budiOpsToken: string;
  let sariBizToken: string;
  let rakaSuperToken: string;

  beforeEach(() => {
    ensureTestNotificationsEnv();
    mockPushNotifier.reset();
    fixtures = ntfStore.seedDefaults();

    dimasToken = buildAccessJwt({
      sub: fixtures.dimas.userId,
      actorType: 'CUSTOMER',
      cif: fixtures.dimas.cifNumber,
    });
    ratnaToken = buildAccessJwt({
      sub: fixtures.ratna.userId,
      actorType: 'CUSTOMER',
      cif: fixtures.ratna.cifNumber,
    });
    bimaToken = buildAccessJwt({
      sub: fixtures.bimaNoToken.userId,
      actorType: 'CUSTOMER',
      cif: fixtures.bimaNoToken.cifNumber,
    });
    budiOpsToken = buildAccessJwt({
      sub: fixtures.budiOps.adminId,
      actorType: 'ADMIN',
      role: 'ADMIN_OPS',
    });
    sariBizToken = buildAccessJwt({
      sub: fixtures.sariBiz.adminId,
      actorType: 'ADMIN',
      role: 'ADMIN_BIZ',
    });
    rakaSuperToken = buildAccessJwt({
      sub: fixtures.rakaSuper.adminId,
      actorType: 'ADMIN',
      role: 'SUPER_ADMIN',
    });
  });

  // =========================================================================
  // Suite 1 & 2: Notification Preferences (GET / PUT / RBAC / Validation)
  // =========================================================================
  describe('Customer Notification Preferences (/api/v1/notifications/preferences)', () => {
    it('TC-NTF-01: GET /api/v1/notifications/preferences returns existing customer preferences without zombie fields', async () => {
      const res = await request(app)
        .get('/api/v1/notifications/preferences')
        .set('Authorization', `Bearer ${dimasToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toMatchObject({
        prefId: fixtures.dimasPref.prefId,
        userId: fixtures.dimas.userId,
        daysBefore: 3,
        isEnabled: true,
        alertOnPriceHike: true,
      });
      expect(res.body.data.updatedAt).toBeDefined();
      expect(res.body.data.alertOnInactivity).toBeUndefined();
    });

    it('TC-NTF-02: PUT /api/v1/notifications/preferences updates daysBefore, isEnabled, alertOnPriceHike and refreshes updatedAt', async () => {
      const prevUpdatedAt = fixtures.dimasPref.updatedAt.getTime();

      const res = await request(app)
        .put('/api/v1/notifications/preferences')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ daysBefore: 2, isEnabled: true, alertOnPriceHike: false });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toMatchObject({
        userId: fixtures.dimas.userId,
        daysBefore: 2,
        isEnabled: true,
        alertOnPriceHike: false,
      });
      expect(new Date(res.body.data.updatedAt).getTime()).toBeGreaterThanOrEqual(prevUpdatedAt);

      const getRes = await request(app)
        .get('/api/v1/notifications/preferences')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(getRes.status).toBe(200);
      expect(getRes.body.data.daysBefore).toBe(2);
      expect(getRes.body.data.alertOnPriceHike).toBe(false);
    });

    it('TC-NTF-03 (HTTP): PUT isEnabled=false enables Silent Auto-Debit without affecting critical inbox reads', async () => {
      const putRes = await request(app)
        .put('/api/v1/notifications/preferences')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ daysBefore: 3, isEnabled: false, alertOnPriceHike: true });

      expect(putRes.status).toBe(200);
      expect(putRes.body.data.isEnabled).toBe(false);

      const previewRes = await request(app)
        .get('/api/v1/notifications/upcoming-preview')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(previewRes.status).toBe(200);
    });

    it('TC-NTF-04: rejects out-of-range daysBefore (-1 and 15) with 400 VALIDATION_ERROR', async () => {
      const resNeg = await request(app)
        .put('/api/v1/notifications/preferences')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ daysBefore: -1, isEnabled: true, alertOnPriceHike: true });
      assertStandardErrorEnvelope(resNeg, 400, 'VALIDATION_ERROR');

      const resHigh = await request(app)
        .put('/api/v1/notifications/preferences')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ daysBefore: 15, isEnabled: true, alertOnPriceHike: true });
      assertStandardErrorEnvelope(resHigh, 400, 'VALIDATION_ERROR');

      const row = ntfStore.preferences.find((p) => p.userId === fixtures.dimas.userId);
      expect(row?.daysBefore).toBe(3);
    });

    it('TC-NTF-07: Admin token rejected (403 FORBIDDEN) on customer preferences & preview endpoints', async () => {
      for (const token of [budiOpsToken, sariBizToken, rakaSuperToken]) {
        const putRes = await request(app)
          .put('/api/v1/notifications/preferences')
          .set('Authorization', `Bearer ${token}`)
          .send({ daysBefore: 2, isEnabled: true, alertOnPriceHike: true });
        assertStandardErrorEnvelope(putRes, 403, 'FORBIDDEN');

        const getRes = await request(app)
          .get('/api/v1/notifications/preferences')
          .set('Authorization', `Bearer ${token}`);
        assertStandardErrorEnvelope(getRes, 403, 'FORBIDDEN');

        const previewRes = await request(app)
          .get('/api/v1/notifications/upcoming-preview')
          .set('Authorization', `Bearer ${token}`);
        assertStandardErrorEnvelope(previewRes, 403, 'FORBIDDEN');
      }
    });

    it('TC-NTF-19: GET /notifications/preferences auto-provisions default H-3 row when missing (idempotent)', async () => {
      expect(ntfStore.preferences.some((p) => p.userId === fixtures.bimaNoToken.userId)).toBe(false);

      const first = await request(app)
        .get('/api/v1/notifications/preferences')
        .set('Authorization', `Bearer ${bimaToken}`);
      expect(first.status).toBe(200);
      expect(first.body.data).toMatchObject({
        userId: fixtures.bimaNoToken.userId,
        daysBefore: 3,
        isEnabled: true,
        alertOnPriceHike: true,
      });

      const second = await request(app)
        .get('/api/v1/notifications/preferences')
        .set('Authorization', `Bearer ${bimaToken}`);
      expect(second.status).toBe(200);
      expect(second.body.data.prefId).toBe(first.body.data.prefId);
      expect(
        ntfStore.preferences.filter((p) => p.userId === fixtures.bimaNoToken.userId)
      ).toHaveLength(1);
    });

    it('TC-NTF-20: accepts PRD enum daysBefore {1, 2, 3, 5, 7} and rejects 0, 4, 6, 8, 14 with 400 VALIDATION_ERROR', async () => {
      for (const validDay of [1, 2, 3, 5, 7]) {
        const res = await request(app)
          .put('/api/v1/notifications/preferences')
          .set('Authorization', `Bearer ${dimasToken}`)
          .send({ daysBefore: validDay, isEnabled: true, alertOnPriceHike: true });
        expect(res.status).toBe(200);
        expect(res.body.data.daysBefore).toBe(validDay);
      }

      for (const badDay of [0, 4, 6, 8, 14]) {
        const res = await request(app)
          .put('/api/v1/notifications/preferences')
          .set('Authorization', `Bearer ${dimasToken}`)
          .send({ daysBefore: badDay, isEnabled: false, alertOnPriceHike: false });
        assertStandardErrorEnvelope(res, 400, 'VALIDATION_ERROR');
        expect(JSON.stringify(res.body.error.details)).toContain(
          'daysBefore must be one of 1, 2, 3, 5, 7'
        );
      }
    });

    it('TC-NTF-21: PUT /notifications/preferences creates preference row when user had none yet', async () => {
      const res = await request(app)
        .put('/api/v1/notifications/preferences')
        .set('Authorization', `Bearer ${bimaToken}`)
        .send({ daysBefore: 7, isEnabled: true, alertOnPriceHike: false });

      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        userId: fixtures.bimaNoToken.userId,
        daysBefore: 7,
        isEnabled: true,
        alertOnPriceHike: false,
      });
    });

    it('TC-NTF-22: rejects fractional daysBefore (3.5), non-boolean flags, and missing required fields', async () => {
      const floatRes = await request(app)
        .put('/api/v1/notifications/preferences')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ daysBefore: 3.5, isEnabled: true, alertOnPriceHike: true });
      assertStandardErrorEnvelope(floatRes, 400, 'VALIDATION_ERROR');

      const strBoolRes = await request(app)
        .put('/api/v1/notifications/preferences')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ daysBefore: 3, isEnabled: 'yes', alertOnPriceHike: true });
      assertStandardErrorEnvelope(strBoolRes, 400, 'VALIDATION_ERROR');

      const missingRes = await request(app)
        .put('/api/v1/notifications/preferences')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ daysBefore: 3 });
      assertStandardErrorEnvelope(missingRes, 400, 'VALIDATION_ERROR');
    });

    it('TC-NTF-23: rejects unauthenticated calls (401) and isolates customer preferences across users', async () => {
      assertStandardErrorEnvelope(await request(app).get('/api/v1/notifications/preferences'), 401);
      assertStandardErrorEnvelope(await request(app).put('/api/v1/notifications/preferences').send({}), 401);
      assertStandardErrorEnvelope(await request(app).get('/api/v1/notifications'), 401);
      assertStandardErrorEnvelope(await request(app).put('/api/v1/notifications/device-tokens').send({}), 401);

      const ratnaPut = await request(app)
        .put('/api/v1/notifications/preferences')
        .set('Authorization', `Bearer ${ratnaToken}`)
        .send({ daysBefore: 5, isEnabled: true, alertOnPriceHike: false });
      expect(ratnaPut.status).toBe(200);

      const dimasGet = await request(app)
        .get('/api/v1/notifications/preferences')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(dimasGet.status).toBe(200);
      expect(dimasGet.body.data.daysBefore).toBe(3);
    });
  });

  // =========================================================================
  // Suite 4: Customer Inbox, Read State & Upcoming Preview
  // =========================================================================
  describe('Customer Notification Inbox, Read State & Upcoming Preview', () => {
    it('TC-NTF-08: GET /api/v1/notifications filters by category & isRead and reports accurate unreadCount', async () => {
      ntfStore.saveNotification({
        userId: fixtures.dimas.userId,
        category: 'SUBSCRIPTION',
        eventType: 'MANDATE_REMINDER',
        title: 'Already Read Sub',
        body: 'Old reminder',
        isRead: true,
        readAt: new Date('2026-12-01T10:00:00.000Z'),
        createdAt: new Date('2026-12-01T01:00:00.000Z'),
      });
      ntfStore.saveNotification({
        userId: fixtures.dimas.userId,
        category: 'SECURITY',
        eventType: 'BIOMETRIC_ENROLLED',
        title: 'Biometric',
        body: 'Enrolled',
        isRead: false,
        createdAt: new Date('2026-12-02T12:00:00.000Z'),
      });

      const res = await request(app)
        .get('/api/v1/notifications?category=SUBSCRIPTION&isRead=false&page=1&limit=10')
        .set('Authorization', `Bearer ${dimasToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.unreadCount).toBe(3);
      expect(res.body.data.items).toHaveLength(1);
      expect(res.body.data.items[0]).toMatchObject({
        notificationId: fixtures.dimasNotif1.notificationId,
        category: 'SUBSCRIPTION',
        isRead: false,
      });
      expect(res.body.meta).toEqual({
        page: 1,
        limit: 10,
        total: 1,
        totalPages: 1,
      });
    });

    it('TC-NTF-09: PATCH /:id/read and PATCH /read-all update customer read flags & unreadCount cleanly', async () => {
      const markOne = await request(app)
        .patch(`/api/v1/notifications/${fixtures.dimasNotif1.notificationId}/read`)
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(markOne.status).toBe(200);
      expect(markOne.body.data.notificationId).toBe(fixtures.dimasNotif1.notificationId);
      expect(markOne.body.data.isRead).toBe(true);
      expect(markOne.body.data.readAt).toBeTruthy();

      const afterOne = await request(app)
        .get('/api/v1/notifications')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(afterOne.status).toBe(200);
      expect(afterOne.body.data.unreadCount).toBe(1);

      const markAll = await request(app)
        .patch('/api/v1/notifications/read-all')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({});
      expect(markAll.status).toBe(200);
      expect(markAll.body.data).toMatchObject({
        updatedCount: 1,
        unreadCount: 0,
      });

      const ratnaRow = ntfStore.notifications.find(
        (n) => n.notificationId === fixtures.ratnaNotif1.notificationId
      );
      expect(ratnaRow?.isRead).toBe(false);
    });

    it('TC-NTF-10: Cross-customer and Exclusive Arc admin notification access returns 404 NOT_FOUND', async () => {
      const crossCustGet = await request(app)
        .get(`/api/v1/notifications/${fixtures.ratnaNotif1.notificationId}`)
        .set('Authorization', `Bearer ${dimasToken}`);
      assertStandardErrorEnvelope(crossCustGet, 404, 'NOT_FOUND');

      const crossCustRead = await request(app)
        .patch(`/api/v1/notifications/${fixtures.ratnaNotif1.notificationId}/read`)
        .set('Authorization', `Bearer ${dimasToken}`);
      assertStandardErrorEnvelope(crossCustRead, 404, 'NOT_FOUND');

      const adminRowGet = await request(app)
        .get(`/api/v1/notifications/${fixtures.budiNotif1.notificationId}`)
        .set('Authorization', `Bearer ${dimasToken}`);
      assertStandardErrorEnvelope(adminRowGet, 404, 'NOT_FOUND');

      const adminRowRead = await request(app)
        .patch(`/api/v1/notifications/${fixtures.budiNotif1.notificationId}/read`)
        .set('Authorization', `Bearer ${dimasToken}`);
      assertStandardErrorEnvelope(adminRowRead, 404, 'NOT_FOUND');

      expect(
        ntfStore.notifications.find((n) => n.notificationId === fixtures.ratnaNotif1.notificationId)?.isRead
      ).toBe(false);
      expect(
        ntfStore.notifications.find((n) => n.notificationId === fixtures.budiNotif1.notificationId)?.isRead
      ).toBe(false);
    });

    it('TC-NTF-29: GET /api/v1/notifications paginates properly sorted by createdAt DESC', async () => {
      for (let i = 1; i <= 3; i++) {
        ntfStore.saveNotification({
          userId: fixtures.dimas.userId,
          category: 'PROMO',
          eventType: 'PROMO_EVENT',
          title: `Promo ${i}`,
          body: `Promo body ${i}`,
          createdAt: new Date(`2026-12-03T0${i}:00:00.000Z`),
        });
      }

      const page1 = await request(app)
        .get('/api/v1/notifications?page=1&limit=2')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(page1.status).toBe(200);
      expect(page1.body.data.items).toHaveLength(2);
      expect(page1.body.data.items[0].title).toBe('Promo 3');
      expect(page1.body.meta).toEqual({ page: 1, limit: 2, total: 5, totalPages: 3 });

      const page3 = await request(app)
        .get('/api/v1/notifications?page=3&limit=2')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(page3.status).toBe(200);
      expect(page3.body.data.items).toHaveLength(1);
    });

    it('TC-NTF-30: GET /api/v1/notifications rejects invalid category, isRead, page, and limit query params', async () => {
      const badQueries = [
        'category=UNKNOWN',
        'limit=51',
        'limit=0',
        'page=0',
        'isRead=maybe',
      ];
      for (const qs of badQueries) {
        const res = await request(app)
          .get(`/api/v1/notifications?${qs}`)
          .set('Authorization', `Bearer ${dimasToken}`);
        assertStandardErrorEnvelope(res, 400, 'VALIDATION_ERROR');
      }
    });

    it('TC-NTF-31: GET /api/v1/notifications/:notificationId parses metadata object and validates param ID', async () => {
      const detail = await request(app)
        .get(`/api/v1/notifications/${fixtures.dimasNotif1.notificationId}`)
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(detail.status).toBe(200);
      expect(detail.body.data.metadata).toEqual({
        estimatedAmount: '186000.00',
        bniFee: '2000.00',
        totalEstimated: '188000.00',
        daysBefore: 3,
        actions: ['PAUSE_MANDATE', 'CANCEL_MANDATE'],
        billerName: 'Netflix Standard',
        dueDate: '2026-12-28',
      });

      const nanParam = await request(app)
        .get('/api/v1/notifications/not-a-number')
        .set('Authorization', `Bearer ${dimasToken}`);
      assertStandardErrorEnvelope(nanParam, 400, 'VALIDATION_ERROR');

      const notFound = await request(app)
        .get('/api/v1/notifications/999999')
        .set('Authorization', `Bearer ${dimasToken}`);
      assertStandardErrorEnvelope(notFound, 404, 'NOT_FOUND');
    });

    it('TC-NTF-32: PATCH /:notificationId/read is idempotent and preserves existing readAt timestamp', async () => {
      const firstRead = new Date('2026-12-01T12:00:00.000Z');
      fixtures.dimasNotif1.isRead = true;
      fixtures.dimasNotif1.readAt = firstRead;

      const res = await request(app)
        .patch(`/api/v1/notifications/${fixtures.dimasNotif1.notificationId}/read`)
        .set('Authorization', `Bearer ${dimasToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.isRead).toBe(true);
      expect(new Date(res.body.data.readAt).toISOString()).toBe(firstRead.toISOString());
    });

    it('TC-NTF-33: PATCH /notifications/read-all with { category } marks only matching category read', async () => {
      const res = await request(app)
        .patch('/api/v1/notifications/read-all')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ category: 'TRANSACTION' });

      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        updatedCount: 1,
        unreadCount: 1,
      });

      const txRow = ntfStore.notifications.find(
        (n) => n.notificationId === fixtures.dimasNotif2.notificationId
      );
      const subRow = ntfStore.notifications.find(
        (n) => n.notificationId === fixtures.dimasNotif1.notificationId
      );
      expect(txRow?.isRead).toBe(true);
      expect(subRow?.isRead).toBe(false);
    });

    it('TC-NTF-34: PATCH /notifications/read-all when 0 unread returns updatedCount: 0 cleanly', async () => {
      fixtures.dimasNotif1.isRead = true;
      fixtures.dimasNotif2.isRead = true;

      const res = await request(app)
        .patch('/api/v1/notifications/read-all')
        .set('Authorization', `Bearer ${dimasToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        updatedCount: 0,
        unreadCount: 0,
      });
    });

    it('TC-NTF-35: GET /notifications/upcoming-preview lists active mandates only with formatted money & sufficiency flags', async () => {
      const res = await request(app)
        .get('/api/v1/notifications/upcoming-preview')
        .set('Authorization', `Bearer ${dimasToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      const items = res.body.data.items ?? res.body.data;
      expect(Array.isArray(items)).toBe(true);
      expect(items).toHaveLength(2);
      const mandateIds = items.map((i: { mandateId: number }) => i.mandateId);
      expect(mandateIds).toContain(fixtures.dimasNetflixMandate.mandateId);
      expect(mandateIds).toContain(fixtures.dimasTelkomMandate.mandateId);
      expect(mandateIds).not.toContain(fixtures.dimasPausedMandate.mandateId);

      const netflixItem = items.find(
        (i: { mandateId: number }) => i.mandateId === fixtures.dimasNetflixMandate.mandateId
      );
      expect(netflixItem.estimatedAmount).toBe('186000.00');
      expect(netflixItem.bniFee).toBe('2000.00');
      expect(netflixItem.totalEstimated).toBe('188000.00');
      expect(typeof netflixItem.balanceSufficient).toBe('boolean');
      expect(typeof netflixItem.priceHikeDetected).toBe('boolean');
    });
  });

  // =========================================================================
  // Suite 5: Expo Device Push Token Registry (/api/v1/notifications/device-tokens)
  // =========================================================================
  describe('Expo Device Push Token Registry', () => {
    it('TC-NTF-15: PUT /device-tokens registers IOS/ANDROID tokens and re-binds cleanly when another user logs into same physical device', async () => {
      const regDimas = await request(app)
        .put('/api/v1/notifications/device-tokens')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          deviceId: 'shared-physical-01',
          expoPushToken: 'ExponentPushToken[SharedPhysicalToken01]',
          platform: 'IOS',
          deviceName: 'iPhone 15 Pro',
        });

      expect(regDimas.status).toBe(200);
      expect(regDimas.body.data).toMatchObject({
        userId: fixtures.dimas.userId,
        deviceId: 'shared-physical-01',
        expoPushToken: 'ExponentPushToken[SharedPhysicalToken01]',
        platform: 'IOS',
        isActive: true,
      });

      const rebindRatna = await request(app)
        .put('/api/v1/notifications/device-tokens')
        .set('Authorization', `Bearer ${ratnaToken}`)
        .send({
          deviceId: 'ratna-install-02',
          expoPushToken: 'ExponentPushToken[SharedPhysicalToken01]',
          platform: 'IOS',
          deviceName: 'iPhone 15 Pro',
        });

      expect(rebindRatna.status).toBe(200);
      expect(rebindRatna.body.data.deviceTokenId).toBe(regDimas.body.data.deviceTokenId);
      expect(rebindRatna.body.data.userId).toBe(fixtures.ratna.userId);
      expect(rebindRatna.body.data.deviceId).toBe('ratna-install-02');

      const dimasList = await request(app)
        .get('/api/v1/notifications/device-tokens')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(
        dimasList.body.data.some(
          (d: { expoPushToken: string }) =>
            d.expoPushToken === 'ExponentPushToken[SharedPhysicalToken01]'
        )
      ).toBe(false);
    });

    it('TC-NTF-16: PUT /device-tokens rejects invalid Expo token syntax, platform, and short deviceId', async () => {
      const invalidCases = [
        {
          deviceId: 'valid-dev-01',
          expoPushToken: 'fcm-raw-token-123',
          platform: 'ANDROID',
        },
        {
          deviceId: 'valid-dev-01',
          expoPushToken: 'ExponentPushToken[invalid!chars]',
          platform: 'IOS',
        },
        {
          deviceId: 'valid-dev-01',
          expoPushToken: 'ExponentPushToken[ValidToken001]',
          platform: 'WEB',
        },
        {
          deviceId: 'ab',
          expoPushToken: 'ExponentPushToken[ValidToken001]',
          platform: 'IOS',
        },
      ];

      for (const body of invalidCases) {
        const res = await request(app)
          .put('/api/v1/notifications/device-tokens')
          .set('Authorization', `Bearer ${dimasToken}`)
          .send(body);
        assertStandardErrorEnvelope(res, 400, 'VALIDATION_ERROR');
      }
    });

    it('TC-NTF-17: GET & DELETE /device-tokens enforces ownership (404 cross-user) and admin RBAC (403)', async () => {
      const listDimas = await request(app)
        .get('/api/v1/notifications/device-tokens')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(listDimas.status).toBe(200);
      expect(listDimas.body.data).toHaveLength(1);
      expect(listDimas.body.data[0].deviceTokenId).toBe(fixtures.dimasToken.deviceTokenId);

      const crossDelete = await request(app)
        .delete(`/api/v1/notifications/device-tokens/${fixtures.ratnaToken.deviceTokenId}`)
        .set('Authorization', `Bearer ${dimasToken}`);
      assertStandardErrorEnvelope(crossDelete, 404, 'NOT_FOUND');

      const adminList = await request(app)
        .get('/api/v1/notifications/device-tokens')
        .set('Authorization', `Bearer ${budiOpsToken}`);
      assertStandardErrorEnvelope(adminList, 403, 'FORBIDDEN');

      const adminDel = await request(app)
        .delete(`/api/v1/notifications/device-tokens/${fixtures.dimasToken.deviceTokenId}`)
        .set('Authorization', `Bearer ${budiOpsToken}`);
      assertStandardErrorEnvelope(adminDel, 403, 'FORBIDDEN');

      const ownDelete = await request(app)
        .delete(`/api/v1/notifications/device-tokens/${fixtures.dimasToken.deviceTokenId}`)
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(ownDelete.status).toBe(200);

      const stored = ntfStore.deviceTokens.find(
        (d) => d.deviceTokenId === fixtures.dimasToken.deviceTokenId
      );
      expect(stored?.isActive).toBe(false);

      const listAfter = await request(app)
        .get('/api/v1/notifications/device-tokens')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(listAfter.status).toBe(200);
      expect(listAfter.body.data).toHaveLength(0);
    });

    it('TC-NTF-36: Same user rotating Expo push token on existing (userId, deviceId) updates in place', async () => {
      const res = await request(app)
        .put('/api/v1/notifications/device-tokens')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          deviceId: fixtures.dimasToken.deviceId,
          expoPushToken: 'ExponentPushToken[RotatedIosToken9999]',
          platform: 'IOS',
          deviceName: 'iPhone 16 Pro',
        });

      expect(res.status).toBe(200);
      expect(res.body.data.deviceTokenId).toBe(fixtures.dimasToken.deviceTokenId);
      expect(res.body.data.expoPushToken).toBe('ExponentPushToken[RotatedIosToken9999]');
      expect(
        ntfStore.deviceTokens.filter(
          (d) => d.userId === fixtures.dimas.userId && d.deviceId === fixtures.dimasToken.deviceId
        )
      ).toHaveLength(1);
    });

    it('TC-NTF-37: Accepts ExpoPushToken[...] variant without deviceName and re-activates deactivated device', async () => {
      fixtures.dimasToken.isActive = false;

      const res = await request(app)
        .put('/api/v1/notifications/device-tokens')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          deviceId: fixtures.dimasToken.deviceId,
          expoPushToken: 'ExpoPushToken[ValidShortPrefix_01-AB]',
          platform: 'ANDROID',
        });

      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        isActive: true,
        expoPushToken: 'ExpoPushToken[ValidShortPrefix_01-AB]',
        platform: 'ANDROID',
      });
    });

    it('TC-NTF-38: GET /device-tokens returns only active tokens and hides soft-deactivated tokens', async () => {
      ntfStore.saveDeviceToken({
        userId: fixtures.dimas.userId,
        deviceId: 'device-old-inactive',
        expoPushToken: 'ExponentPushToken[OldInactiveToken009]',
        platform: 'ANDROID',
        isActive: false,
      });

      const res = await request(app)
        .get('/api/v1/notifications/device-tokens')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].deviceTokenId).toBe(fixtures.dimasToken.deviceTokenId);
    });

    it('TC-NTF-39: DELETE /device-tokens/:id validates numeric param, returns 404 when missing, and is idempotent', async () => {
      assertStandardErrorEnvelope(
        await request(app)
          .delete('/api/v1/notifications/device-tokens/abc')
          .set('Authorization', `Bearer ${dimasToken}`),
        400,
        'VALIDATION_ERROR'
      );

      assertStandardErrorEnvelope(
        await request(app)
          .delete('/api/v1/notifications/device-tokens/999999')
          .set('Authorization', `Bearer ${dimasToken}`),
        404,
        'NOT_FOUND'
      );

      fixtures.dimasToken.isActive = false;
      const idempotent = await request(app)
        .delete(`/api/v1/notifications/device-tokens/${fixtures.dimasToken.deviceTokenId}`)
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(idempotent.status).toBe(200);
    });
  });

  // =========================================================================
  // Suite 7: Admin Inbox & Dispatch (/api/v1/admin/notifications)
  // =========================================================================
  describe('Admin Operational Inbox & Dispatch (/api/v1/admin/notifications)', () => {
    it('TC-NTF-12: Admin lists and marks own /api/v1/admin/notifications items read with strict adminId isolation', async () => {
      const listBudi = await request(app)
        .get('/api/v1/admin/notifications')
        .set('Authorization', `Bearer ${budiOpsToken}`);
      expect(listBudi.status).toBe(200);
      expect(listBudi.body.data.unreadCount).toBe(1);
      expect(listBudi.body.data.items).toHaveLength(1);
      expect(listBudi.body.data.items[0].notificationId).toBe(fixtures.budiNotif1.notificationId);

      const readBudi = await request(app)
        .patch(`/api/v1/admin/notifications/${fixtures.budiNotif1.notificationId}/read`)
        .set('Authorization', `Bearer ${budiOpsToken}`);
      expect(readBudi.status).toBe(200);
      expect(readBudi.body.data.isRead).toBe(true);
      expect(readBudi.body.data.readAt).toBeTruthy();

      const listSari = await request(app)
        .get('/api/v1/admin/notifications')
        .set('Authorization', `Bearer ${sariBizToken}`);
      expect(listSari.status).toBe(200);
      expect(listSari.body.data.unreadCount).toBe(1);
      expect(listSari.body.data.items[0].notificationId).toBe(fixtures.sariNotif1.notificationId);
    });

    it('TC-NTF-13: ADMIN_OPS sends targeted CUSTOMER/ADMIN and broadcast ALL_CUSTOMERS/ALL_ADMINS notifications (201)', async () => {
      const targetCust = await request(app)
        .post('/api/v1/admin/notifications/send')
        .set('Authorization', `Bearer ${budiOpsToken}`)
        .send({
          targetType: 'CUSTOMER',
          userId: fixtures.dimas.userId,
          category: 'SYSTEM',
          eventType: 'SYSTEM_ANNOUNCEMENT',
          title: 'Scheduled Maintenance',
          body: 'System upgrade at 01:00 WIB.',
          channel: 'BOTH',
        });
      expect(targetCust.status).toBe(201);

      const targetAdmin = await request(app)
        .post('/api/v1/admin/notifications/send')
        .set('Authorization', `Bearer ${budiOpsToken}`)
        .send({
          targetType: 'ADMIN',
          adminId: fixtures.sariBiz.adminId,
          category: 'OPERATIONS',
          eventType: 'SHIFT_HANDOFF',
          title: 'Ops Handoff',
          body: 'Please monitor PLN retry queue.',
        });
      expect(targetAdmin.status).toBe(201);

      const bcastCust = await request(app)
        .post('/api/v1/admin/notifications/send')
        .set('Authorization', `Bearer ${budiOpsToken}`)
        .send({
          targetType: 'ALL_CUSTOMERS',
          category: 'PROMO',
          eventType: 'YEAR_END_PROMO',
          title: 'Promo Cashback',
          body: 'Get 10% cashback on Spotify auto-debit.',
          channel: 'IN_APP',
          dedupKey: 'promo:ye26',
        });
      expect(bcastCust.status).toBe(201);
      expect(
        ntfStore.notifications.some(
          (n) => n.userId === fixtures.suspendedUser.userId && n.eventType === 'YEAR_END_PROMO'
        )
      ).toBe(false);
      expect(
        ntfStore.notifications.some(
          (n) =>
            n.userId === fixtures.dimas.userId &&
            n.dedupKey === `promo:ye26:u${fixtures.dimas.userId}`
        )
      ).toBe(true);

      const bcastAdm = await request(app)
        .post('/api/v1/admin/notifications/send')
        .set('Authorization', `Bearer ${budiOpsToken}`)
        .send({
          targetType: 'ALL_ADMINS',
          category: 'SYSTEM',
          eventType: 'PORTAL_RELEASE',
          title: 'Portal v2.1 Live',
          body: 'New dashboard metrics deployed.',
          dedupKey: 'rel:v21',
        });
      expect(bcastAdm.status).toBe(201);
      expect(
        ntfStore.notifications.some(
          (n) => n.adminId === fixtures.suspendedAdmin.adminId && n.eventType === 'PORTAL_RELEASE'
        )
      ).toBe(false);
      expect(
        ntfStore.notifications.some(
          (n) =>
            n.adminId === fixtures.budiOps.adminId &&
            n.dedupKey === `rel:v21:a${fixtures.budiOps.adminId}` &&
            n.channel === 'IN_APP'
        )
      ).toBe(true);
    });

    it('TC-NTF-14: CUSTOMER and ADMIN_BIZ blocked (403 FORBIDDEN) from /send; CUSTOMER blocked from admin inbox', async () => {
      assertStandardErrorEnvelope(
        await request(app)
          .get('/api/v1/admin/notifications')
          .set('Authorization', `Bearer ${dimasToken}`),
        403,
        'FORBIDDEN'
      );

      assertStandardErrorEnvelope(
        await request(app)
          .post('/api/v1/admin/notifications/send')
          .set('Authorization', `Bearer ${dimasToken}`)
          .send({
            targetType: 'ALL_CUSTOMERS',
            category: 'SYSTEM',
            eventType: 'HIJACK',
            title: 'No',
            body: 'No',
          }),
        403,
        'FORBIDDEN'
      );

      assertStandardErrorEnvelope(
        await request(app)
          .post('/api/v1/admin/notifications/send')
          .set('Authorization', `Bearer ${sariBizToken}`)
          .send({
            targetType: 'CUSTOMER',
            userId: fixtures.dimas.userId,
            category: 'PROMO',
            eventType: 'BIZ_PROMO',
            title: 'Promo',
            body: 'Blocked role',
          }),
        403,
        'FORBIDDEN'
      );
    });

    it('TC-NTF-48: ADMIN_BIZ & SUPER_ADMIN can filter own /api/v1/admin/notifications inbox', async () => {
      ntfStore.saveNotification({
        adminId: fixtures.rakaSuper.adminId,
        category: 'OPERATIONS',
        eventType: 'AUDIT_NOTE',
        title: 'Audit Review',
        body: 'Pending approval',
        channel: 'IN_APP',
        isRead: false,
      });

      const bizRes = await request(app)
        .get('/api/v1/admin/notifications?category=OPERATIONS&isRead=false')
        .set('Authorization', `Bearer ${sariBizToken}`);
      expect(bizRes.status).toBe(200);
      expect(bizRes.body.data.items).toHaveLength(1);

      const superRes = await request(app)
        .get('/api/v1/admin/notifications')
        .set('Authorization', `Bearer ${rakaSuperToken}`);
      expect(superRes.status).toBe(200);
      expect(superRes.body.data.items).toHaveLength(1);
    });

    it('TC-NTF-49: Admin cross-admin and customer notification access returns 404 NOT_FOUND', async () => {
      assertStandardErrorEnvelope(
        await request(app)
          .get(`/api/v1/admin/notifications/${fixtures.sariNotif1.notificationId}`)
          .set('Authorization', `Bearer ${budiOpsToken}`),
        404,
        'NOT_FOUND'
      );
      assertStandardErrorEnvelope(
        await request(app)
          .patch(`/api/v1/admin/notifications/${fixtures.sariNotif1.notificationId}/read`)
          .set('Authorization', `Bearer ${budiOpsToken}`),
        404,
        'NOT_FOUND'
      );
      assertStandardErrorEnvelope(
        await request(app)
          .get(`/api/v1/admin/notifications/${fixtures.dimasNotif1.notificationId}`)
          .set('Authorization', `Bearer ${budiOpsToken}`),
        404,
        'NOT_FOUND'
      );
    });

    it('TC-NTF-50: Admin GET /:id and PATCH /:id/read succeed for owner and validate param syntax', async () => {
      const getOwn = await request(app)
        .get(`/api/v1/admin/notifications/${fixtures.budiNotif1.notificationId}`)
        .set('Authorization', `Bearer ${budiOpsToken}`);
      expect(getOwn.status).toBe(200);
      expect(getOwn.body.data.notificationId).toBe(fixtures.budiNotif1.notificationId);

      const badParam = await request(app)
        .patch('/api/v1/admin/notifications/not-an-int/read')
        .set('Authorization', `Bearer ${budiOpsToken}`);
      assertStandardErrorEnvelope(badParam, 400, 'VALIDATION_ERROR');
    });

    it('TC-NTF-51: Admin PATCH /admin/notifications/read-all respects optional { category } and scopes to adminId', async () => {
      const sysNotif = ntfStore.saveNotification({
        adminId: fixtures.budiOps.adminId,
        category: 'SYSTEM',
        eventType: 'SYSTEM_UPGRADE',
        title: 'Upgrade',
        body: 'Soon',
        channel: 'IN_APP',
        isRead: false,
      });

      const res = await request(app)
        .patch('/api/v1/admin/notifications/read-all')
        .set('Authorization', `Bearer ${budiOpsToken}`)
        .send({ category: 'OPERATIONS' });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ updatedCount: 1, unreadCount: 1 });

      expect(
        ntfStore.notifications.find((n) => n.notificationId === sysNotif.notificationId)?.isRead
      ).toBe(false);
      expect(
        ntfStore.notifications.find((n) => n.notificationId === fixtures.sariNotif1.notificationId)?.isRead
      ).toBe(false);
    });

    it('TC-NTF-52: POST /admin/notifications/send rejects missing userId for CUSTOMER or missing adminId for ADMIN', async () => {
      const noUser = await request(app)
        .post('/api/v1/admin/notifications/send')
        .set('Authorization', `Bearer ${budiOpsToken}`)
        .send({
          targetType: 'CUSTOMER',
          category: 'SYSTEM',
          eventType: 'NOTICE',
          title: 'Missing User',
          body: 'Should fail',
        });
      assertStandardErrorEnvelope(noUser, 400, 'VALIDATION_ERROR');

      const noAdmin = await request(app)
        .post('/api/v1/admin/notifications/send')
        .set('Authorization', `Bearer ${budiOpsToken}`)
        .send({
          targetType: 'ADMIN',
          category: 'OPERATIONS',
          eventType: 'OPS_NOTICE',
          title: 'Missing Admin',
          body: 'Should fail',
        });
      assertStandardErrorEnvelope(noAdmin, 400, 'VALIDATION_ERROR');
    });

    it('TC-NTF-53: POST /admin/notifications/send validates eventType uppercase regex, lengths, and enums', async () => {
      const invalidPayloads = [
        {
          targetType: 'ALL_CUSTOMERS',
          category: 'SYSTEM',
          eventType: 'lower_case_event',
          title: 'Title',
          body: 'Body',
        },
        {
          targetType: 'ALL_CUSTOMERS',
          category: 'SYSTEM',
          eventType: 'VALID_EVENT',
          title: '   ',
          body: 'Body',
        },
        {
          targetType: 'ALL_CUSTOMERS',
          category: 'SYSTEM',
          eventType: 'VALID_EVENT',
          title: 'Title',
          body: 'X'.repeat(501),
        },
        {
          targetType: 'GROUP',
          category: 'SYSTEM',
          eventType: 'VALID_EVENT',
          title: 'Title',
          body: 'Body',
        },
      ];

      for (const payload of invalidPayloads) {
        const res = await request(app)
          .post('/api/v1/admin/notifications/send')
          .set('Authorization', `Bearer ${budiOpsToken}`)
          .send(payload);
        assertStandardErrorEnvelope(res, 400, 'VALIDATION_ERROR');
      }
    });

    it('TC-NTF-54: POST /admin/notifications/send returns 404 NOT_FOUND for nonexistent userId or adminId', async () => {
      assertStandardErrorEnvelope(
        await request(app)
          .post('/api/v1/admin/notifications/send')
          .set('Authorization', `Bearer ${budiOpsToken}`)
          .send({
            targetType: 'CUSTOMER',
            userId: 999999,
            category: 'SYSTEM',
            eventType: 'NOTICE',
            title: 'Title',
            body: 'Body',
          }),
        404,
        'NOT_FOUND'
      );

      assertStandardErrorEnvelope(
        await request(app)
          .post('/api/v1/admin/notifications/send')
          .set('Authorization', `Bearer ${budiOpsToken}`)
          .send({
            targetType: 'ADMIN',
            adminId: 999999,
            category: 'OPERATIONS',
            eventType: 'OPS_NOTICE',
            title: 'Title',
            body: 'Body',
          }),
        404,
        'NOT_FOUND'
      );
    });

    it('TC-NTF-55: POST /admin/notifications/send forces ADMIN target channel to IN_APP without Expo Push', async () => {
      const before = ntfStore.notifications.length;
      const res = await request(app)
        .post('/api/v1/admin/notifications/send')
        .set('Authorization', `Bearer ${budiOpsToken}`)
        .send({
          targetType: 'ADMIN',
          adminId: fixtures.budiOps.adminId,
          category: 'OPERATIONS',
          eventType: 'QUEUE_SPIKE',
          title: 'Queue Spike',
          body: 'Investigate queue',
          channel: 'PUSH',
        });

      expect(res.status).toBe(201);
      expect(ntfStore.notifications).toHaveLength(before + 1);
      const created = ntfStore.notifications[ntfStore.notifications.length - 1];
      expect(created.channel).toBe('IN_APP');
      expect(created.deliveryStatus).toBe('SENT');
      expect(mockPushNotifier.sendExpoPushMessages).not.toHaveBeenCalled();
    });

    it('TC-NTF-56: SUPER_ADMIN is authorized to dispatch via POST /admin/notifications/send', async () => {
      const res = await request(app)
        .post('/api/v1/admin/notifications/send')
        .set('Authorization', `Bearer ${rakaSuperToken}`)
        .send({
          targetType: 'CUSTOMER',
          userId: fixtures.dimas.userId,
          category: 'SYSTEM',
          eventType: 'SUPER_NOTICE',
          title: 'From Super Admin',
          body: 'Important security notice.',
        });
      expect(res.status).toBe(201);
    });

    it('TC-NTF-57: Broadcast ALL_CUSTOMERS with dedupKey is idempotent across repeated admin dispatches', async () => {
      const payload = {
        targetType: 'ALL_CUSTOMERS',
        category: 'SYSTEM',
        eventType: 'POLICY_UPDATE',
        title: 'Terms Update',
        body: 'Updated Terms apply Jan 2027.',
        channel: 'IN_APP',
        dedupKey: 'sys:bcast:dec',
      };

      const first = await request(app)
        .post('/api/v1/admin/notifications/send')
        .set('Authorization', `Bearer ${budiOpsToken}`)
        .send(payload);
      expect(first.status).toBe(201);
      const countAfterFirst = ntfStore.notifications.length;

      const second = await request(app)
        .post('/api/v1/admin/notifications/send')
        .set('Authorization', `Bearer ${budiOpsToken}`)
        .send(payload);
      expect(second.status).toBe(201);
      expect(ntfStore.notifications).toHaveLength(countAfterFirst);
    });

    it('TC-NTF-58: Unauthenticated requests on all admin notification endpoints return 401 UNAUTHORIZED', async () => {
      assertStandardErrorEnvelope(await request(app).get('/api/v1/admin/notifications'), 401);
      assertStandardErrorEnvelope(await request(app).get('/api/v1/admin/notifications/1'), 401);
      assertStandardErrorEnvelope(await request(app).patch('/api/v1/admin/notifications/1/read'), 401);
      assertStandardErrorEnvelope(await request(app).patch('/api/v1/admin/notifications/read-all'), 401);
      assertStandardErrorEnvelope(
        await request(app).post('/api/v1/admin/notifications/send').send({}),
        401
      );
    });
  });

  // =========================================================================
  // Suite 8: Route Precedence, Malformed Metadata Resilience & Security
  // =========================================================================
  describe('Route Ordering, Corrupt Metadata Safety & Error Envelopes', () => {
    it('TC-NTF-61: Express static routes are never swallowed by /:notificationId parameter validation', async () => {
      const custStaticCalls = [
        request(app).get('/api/v1/notifications/preferences').set('Authorization', `Bearer ${dimasToken}`),
        request(app).get('/api/v1/notifications/upcoming-preview').set('Authorization', `Bearer ${dimasToken}`),
        request(app).get('/api/v1/notifications/device-tokens').set('Authorization', `Bearer ${dimasToken}`),
        request(app).patch('/api/v1/notifications/read-all').set('Authorization', `Bearer ${dimasToken}`),
      ];
      const custResponses = await Promise.all(custStaticCalls);
      for (const r of custResponses) {
        expect(r.status).toBe(200);
      }

      const adminReadAll = await request(app)
        .patch('/api/v1/admin/notifications/read-all')
        .set('Authorization', `Bearer ${budiOpsToken}`);
      expect(adminReadAll.status).toBe(200);
    });

    it('TC-NTF-62: Corrupt METADATA_JSON in database does not crash GET /notifications or GET /:id with 500', async () => {
      const corrupt = ntfStore.saveNotification({
        userId: fixtures.dimas.userId,
        category: 'SYSTEM',
        eventType: 'LEGACY_ITEM',
        title: 'Corrupt Metadata Row',
        body: 'Should degrade safely',
        metadataJson: '{corrupt-json',
        channel: 'IN_APP',
      });

      const listRes = await request(app)
        .get('/api/v1/notifications')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(listRes.status).toBe(200);

      const detailRes = await request(app)
        .get(`/api/v1/notifications/${corrupt.notificationId}`)
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(detailRes.status).toBe(200);
      expect(detailRes.body.data.metadata === null || typeof detailRes.body.data.metadata === 'object').toBe(
        true
      );
    });

    it('TC-NTF-63 (HTTP): All error responses include x-request-id and standard error envelope', async () => {
      const unauth = await request(app).get('/api/v1/notifications');
      assertStandardErrorEnvelope(unauth, 401, 'UNAUTHORIZED');

      const forbidden = await request(app)
        .get('/api/v1/notifications')
        .set('Authorization', `Bearer ${budiOpsToken}`);
      assertStandardErrorEnvelope(forbidden, 403, 'FORBIDDEN');

      const notFound = await request(app)
        .get('/api/v1/notifications/999999')
        .set('Authorization', `Bearer ${dimasToken}`);
      assertStandardErrorEnvelope(notFound, 404, 'NOT_FOUND');
    });
  });
});
