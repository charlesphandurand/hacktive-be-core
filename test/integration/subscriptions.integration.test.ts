import request from 'supertest';
import { Money } from '../../lib/money';
import {
  buildAccessJwt,
  ensureTestAuthEnv,
  GeneratedKeyPair,
  generateEcKeyPair,
  generateRsaKeyPair,
  signBiometricChallenge,
  TEST_JWT_ACCESS_SECRET,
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

async function getSignedBiometricAuth(
  token: string,
  deviceId: string,
  privateKeyPem: string
): Promise<{ deviceId: string; challenge: string; signature: string }> {
  const chRes = await request(app)
    .post('/api/v1/auth/biometrics/challenge')
    .set('Authorization', `Bearer ${token}`)
    .send({ deviceId });
  expect(chRes.status).toBe(200);
  const challenge = chRes.body.data.challenge as string;
  return {
    deviceId,
    challenge,
    signature: signBiometricChallenge(challenge, privateKeyPem),
  };
}

describe('MOD-04 Subscriptions & Biometric Mandate Hub — HTTP Integration Tests (Supertest)', () => {
  let rsaKeyPair: GeneratedKeyPair;
  let rsaWrongKeyPair: GeneratedKeyPair;
  let ecKeyPair: GeneratedKeyPair;
  let fixtures: ReturnType<InMemorySubscriptionsStore['seedDefaults']>;
  let dimasToken: string;
  let ratnaToken: string;
  let emptyUserToken: string;
  let adminOpsToken: string;
  let adminBizToken: string;
  let superAdminToken: string;

  beforeAll(() => {
    rsaKeyPair = generateRsaKeyPair();
    rsaWrongKeyPair = generateRsaKeyPair();
    ecKeyPair = generateEcKeyPair();
  });

  beforeEach(() => {
    ensureTestAuthEnv();
    fixtures = subsStore.seedDefaults(rsaKeyPair, ecKeyPair);
    dimasToken = buildAccessJwt({ sub: fixtures.users.dimas.userId, actorType: 'CUSTOMER', cif: 'CIF991001' });
    ratnaToken = buildAccessJwt({ sub: fixtures.users.ratna.userId, actorType: 'CUSTOMER', cif: 'CIF991002' });
    emptyUserToken = buildAccessJwt({ sub: fixtures.users.emptyUser.userId, actorType: 'CUSTOMER', cif: 'CIF991099' });
    adminOpsToken = buildAccessJwt({ sub: 1, actorType: 'ADMIN', role: 'ADMIN_OPS' });
    adminBizToken = buildAccessJwt({ sub: 2, actorType: 'ADMIN', role: 'ADMIN_BIZ' });
    superAdminToken = buildAccessJwt({ sub: 3, actorType: 'ADMIN', role: 'SUPER_ADMIN' });
  });

  // =========================================================================
  // Suite 1: One-Time Biometric Mandate Registration (POST /api/v1/subscriptions)
  // =========================================================================
  describe('Suite 1: Mandate Registration (POST /api/v1/subscriptions)', () => {
    it('TC-MND-01: registers mandate with valid account, active biller, valid ref regex, and RSA/ECDSA biometric signature', async () => {
      const bioRsa = await getSignedBiometricAuth(
        dimasToken,
        'device-rsa-dimas-001',
        rsaKeyPair.privateKeyPem
      );

      const resFixed = await request(app)
        .post('/api/v1/subscriptions')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          accountId: fixtures.accounts.dimasActiveAcc.accountId,
          billerId: fixtures.billers.notionSaas.billerId,
          customerRefNumber: 'dimas-new-ws',
          billingCycleDay: 15,
          biometricAuth: bioRsa,
        });

      expect(resFixed.status).toBe(201);
      expect(resFixed.headers['x-request-id']).toBeTruthy();
      expect(resFixed.body.success).toBe(true);
      expect(resFixed.body.message).toBe('Subscription mandate registered with biometric consent');
      expect(resFixed.body.data).toMatchObject({
        mandateId: expect.any(Number),
        accountId: fixtures.accounts.dimasActiveAcc.accountId,
        billerId: fixtures.billers.notionSaas.billerId,
        billerName: 'Notion Plus',
        category: 'SAAS',
        customerRefNumber: 'dimas-new-ws',
        billingCycleDay: 15,
        isBiometricVerified: true,
        status: 'ACTIVE',
        lastDetectedAmount: '150000.00',
        bniFee: '1500.00',
        estimatedTotal: '151500.00',
      });
      expect(resFixed.body.data.biometricToken).toBeUndefined();
      expect(resFixed.body.data.signature).toBeUndefined();

      const savedRow = subsStore.mandates.find(
        (m) => m.mandateId === resFixed.body.data.mandateId
      );
      expect(savedRow?.biometricToken).toMatch(/^[0-9a-f]{64}$/);
      expect(savedRow?.isBiometricVerified).toBe(true);

      // ECDSA P-256 flow on DYNAMIC biller
      const bioEc = await getSignedBiometricAuth(
        dimasToken,
        'device-ec-dimas-001',
        ecKeyPair.privateKeyPem
      );
      const resDyn = await request(app)
        .post('/api/v1/subscriptions')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          accountId: fixtures.accounts.dimasActiveAcc.accountId,
          billerId: fixtures.billers.pln.billerId,
          customerRefNumber: '512345678909',
          billingCycleDay: 20,
          biometricAuth: bioEc,
        });

      expect(resDyn.status).toBe(201);
      expect(resDyn.body.data.status).toBe('ACTIVE');
      expect(resDyn.body.data.isBiometricVerified).toBe(true);
    });

    it('TC-MND-02: rejects tampered biometric signature (401 INVALID_BIOMETRIC_SIGNATURE) without persisting mandate', async () => {
      const countBefore = subsStore.mandates.length;
      const bio = await getSignedBiometricAuth(
        dimasToken,
        'device-rsa-dimas-001',
        rsaWrongKeyPair.privateKeyPem
      );

      const res = await request(app)
        .post('/api/v1/subscriptions')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          accountId: fixtures.accounts.dimasActiveAcc.accountId,
          billerId: fixtures.billers.notionSaas.billerId,
          customerRefNumber: 'bad-sig-http',
          billingCycleDay: 10,
          biometricAuth: bio,
        });

      assertStandardErrorEnvelope(res, 401, 'INVALID_BIOMETRIC_SIGNATURE');
      expect(subsStore.mandates).toHaveLength(countBefore);
    });

    it('TC-MND-03: rejects mandate registration when biller is MAINTENANCE (503 BILLER_IN_MAINTENANCE)', async () => {
      const bio = await getSignedBiometricAuth(
        dimasToken,
        'device-rsa-dimas-001',
        rsaKeyPair.privateKeyPem
      );

      const res = await request(app)
        .post('/api/v1/subscriptions')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          accountId: fixtures.accounts.dimasActiveAcc.accountId,
          billerId: fixtures.billers.maintBiller.billerId,
          customerRefNumber: 'dimas.aditya@gmail.com',
          billingCycleDay: 10,
          biometricAuth: bio,
        });

      assertStandardErrorEnvelope(res, 503, 'BILLER_IN_MAINTENANCE');
    });

    it('TC-MND-04: rejects duplicate ACTIVE or PAUSED mandate (409 MANDATE_ALREADY_EXISTS)', async () => {
      const bio1 = await getSignedBiometricAuth(
        dimasToken,
        'device-rsa-dimas-001',
        rsaKeyPair.privateKeyPem
      );
      const dupActive = await request(app)
        .post('/api/v1/subscriptions')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          accountId: fixtures.accounts.dimasActiveAcc.accountId,
          billerId: fixtures.billers.spotify.billerId,
          customerRefNumber: 'dimas.aditya@gmail.com',
          billingCycleDay: 25,
          biometricAuth: bio1,
        });
      assertStandardErrorEnvelope(dupActive, 409, 'MANDATE_ALREADY_EXISTS');

      const bio2 = await getSignedBiometricAuth(
        dimasToken,
        'device-rsa-dimas-001',
        rsaKeyPair.privateKeyPem
      );
      const dupPaused = await request(app)
        .post('/api/v1/subscriptions')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          accountId: fixtures.accounts.dimasActiveAcc.accountId,
          billerId: fixtures.billers.notionSaas.billerId,
          customerRefNumber: 'dimas-ws',
          billingCycleDay: 15,
          biometricAuth: bio2,
        });
      assertStandardErrorEnvelope(dupPaused, 409, 'MANDATE_ALREADY_EXISTS');
    });

    it('TC-MND-05: rejects foreign account (404 ACCOUNT_NOT_FOUND) and DORMANT/BLOCKED account (422 ACCOUNT_NOT_ACTIVE)', async () => {
      const bio = await getSignedBiometricAuth(
        dimasToken,
        'device-rsa-dimas-001',
        rsaKeyPair.privateKeyPem
      );

      const foreignRes = await request(app)
        .post('/api/v1/subscriptions')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          accountId: fixtures.accounts.ratnaActiveAcc.accountId,
          billerId: fixtures.billers.notionSaas.billerId,
          customerRefNumber: 'foreign-acc-http',
          billingCycleDay: 10,
          biometricAuth: bio,
        });
      assertStandardErrorEnvelope(foreignRes, 404, 'ACCOUNT_NOT_FOUND');

      const dormantRes = await request(app)
        .post('/api/v1/subscriptions')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          accountId: fixtures.accounts.dimasDormantAcc.accountId,
          billerId: fixtures.billers.notionSaas.billerId,
          customerRefNumber: 'dormant-acc-http',
          billingCycleDay: 10,
          biometricAuth: bio,
        });
      assertStandardErrorEnvelope(dormantRes, 422, 'ACCOUNT_NOT_ACTIVE');

      const blockedRes = await request(app)
        .post('/api/v1/subscriptions')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          accountId: fixtures.accounts.dimasBlockedAcc.accountId,
          billerId: fixtures.billers.notionSaas.billerId,
          customerRefNumber: 'blocked-acc-http',
          billingCycleDay: 10,
          biometricAuth: bio,
        });
      assertStandardErrorEnvelope(blockedRes, 422, 'ACCOUNT_NOT_ACTIVE');
    });

    it('TC-MND-08: allows two different customers to subscribe to the same biller + customerRefNumber', async () => {
      const bioRatna = await getSignedBiometricAuth(
        ratnaToken,
        'device-rsa-ratna-001',
        rsaKeyPair.privateKeyPem
      );

      const res = await request(app)
        .post('/api/v1/subscriptions')
        .set('Authorization', `Bearer ${ratnaToken}`)
        .send({
          accountId: fixtures.accounts.ratnaActiveAcc.accountId,
          billerId: fixtures.billers.spotify.billerId,
          customerRefNumber: 'dimas.aditya@gmail.com',
          billingCycleDay: 18,
          biometricAuth: bioRatna,
        });

      expect(res.status).toBe(201);
      expect(res.body.data.status).toBe('ACTIVE');
    });

    it('TC-MND-09: allows same customer multiple mandates on same biller with different customerRefNumber', async () => {
      const bio = await getSignedBiometricAuth(
        dimasToken,
        'device-rsa-dimas-001',
        rsaKeyPair.privateKeyPem
      );

      const res = await request(app)
        .post('/api/v1/subscriptions')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          accountId: fixtures.accounts.dimasActiveAcc.accountId,
          billerId: fixtures.billers.spotify.billerId,
          customerRefNumber: 'dimas.family@gmail.com',
          billingCycleDay: 27,
          biometricAuth: bio,
        });

      expect(res.status).toBe(201);
      expect(res.body.data.customerRefNumber).toBe('dimas.family@gmail.com');
    });

    it('TC-MND-10: reactivates TERMINATED tuple cleanly with fresh biometric consent', async () => {
      const bio = await getSignedBiometricAuth(
        dimasToken,
        'device-rsa-dimas-001',
        rsaKeyPair.privateKeyPem
      );

      const res = await request(app)
        .post('/api/v1/subscriptions')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          accountId: fixtures.accounts.dimasActiveAcc.accountId,
          billerId: fixtures.billers.indihome.billerId,
          customerRefNumber: '123456789012',
          billingCycleDay: 22,
          biometricAuth: bio,
        });

      expect(res.status).toBe(201);
      expect(res.body.data.status).toBe('ACTIVE');
      expect(res.body.data.billingCycleDay).toBe(22);
    });

    it('TC-MND-11: rejects INACTIVE biller (400 BILLER_INACTIVE) and missing biller (404 BILLER_NOT_FOUND)', async () => {
      const bio = await getSignedBiometricAuth(
        dimasToken,
        'device-rsa-dimas-001',
        rsaKeyPair.privateKeyPem
      );

      const inactiveRes = await request(app)
        .post('/api/v1/subscriptions')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          accountId: fixtures.accounts.dimasActiveAcc.accountId,
          billerId: fixtures.billers.inactiveBiller.billerId,
          customerRefNumber: '12345678',
          billingCycleDay: 10,
          biometricAuth: bio,
        });
      assertStandardErrorEnvelope(inactiveRes, 400, 'BILLER_INACTIVE');

      const missingRes = await request(app)
        .post('/api/v1/subscriptions')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          accountId: fixtures.accounts.dimasActiveAcc.accountId,
          billerId: 999999,
          customerRefNumber: '12345678',
          billingCycleDay: 10,
          biometricAuth: bio,
        });
      assertStandardErrorEnvelope(missingRes, 404, 'BILLER_NOT_FOUND');
    });

    it('TC-MND-12: rejects invalid customerRefNumber against regexValidator (400 INVALID_CUSTOMER_REF)', async () => {
      const bio = await getSignedBiometricAuth(
        dimasToken,
        'device-rsa-dimas-001',
        rsaKeyPair.privateKeyPem
      );

      const res = await request(app)
        .post('/api/v1/subscriptions')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          accountId: fixtures.accounts.dimasActiveAcc.accountId,
          billerId: fixtures.billers.pln.billerId,
          customerRefNumber: 'abc',
          billingCycleDay: 10,
          biometricAuth: bio,
        });

      assertStandardErrorEnvelope(res, 400, 'INVALID_CUSTOMER_REF');
    });

    it('TC-MND-13: rejects replay of consumed single-use biometric challenge', async () => {
      const bio = await getSignedBiometricAuth(
        dimasToken,
        'device-rsa-dimas-001',
        rsaKeyPair.privateKeyPem
      );

      const first = await request(app)
        .post('/api/v1/subscriptions')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          accountId: fixtures.accounts.dimasActiveAcc.accountId,
          billerId: fixtures.billers.notionSaas.billerId,
          customerRefNumber: 'first-use-ws',
          billingCycleDay: 10,
          biometricAuth: bio,
        });
      expect(first.status).toBe(201);

      const replay = await request(app)
        .post('/api/v1/subscriptions')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          accountId: fixtures.accounts.dimasActiveAcc.accountId,
          billerId: fixtures.billers.notionSaas.billerId,
          customerRefNumber: 'replay-ws',
          billingCycleDay: 10,
          biometricAuth: bio,
        });
      assertStandardErrorEnvelope(replay, 401);
    });

    it('TC-MND-14: rejects revoked or foreign biometric deviceId', async () => {
      const resRevoked = await request(app)
        .post('/api/v1/subscriptions')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          accountId: fixtures.accounts.dimasActiveAcc.accountId,
          billerId: fixtures.billers.notionSaas.billerId,
          customerRefNumber: 'revoked-dev-ws',
          billingCycleDay: 10,
          biometricAuth: {
            deviceId: 'device-revoked-001',
            challenge: 'a'.repeat(64),
            signature: 'b'.repeat(64),
          },
        });
      expect([401, 404]).toContain(resRevoked.status);

      const ratnaBio = await getSignedBiometricAuth(
        ratnaToken,
        'device-rsa-ratna-001',
        rsaKeyPair.privateKeyPem
      );
      const resForeign = await request(app)
        .post('/api/v1/subscriptions')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          accountId: fixtures.accounts.dimasActiveAcc.accountId,
          billerId: fixtures.billers.notionSaas.billerId,
          customerRefNumber: 'foreign-dev-ws',
          billingCycleDay: 10,
          biometricAuth: ratnaBio,
        });
      expect([401, 404]).toContain(resForeign.status);
    });

    it('TC-MND-15: validates billingCycleDay boundaries (0, 32, 15.5 rejected; 1 and 31 accepted)', async () => {
      for (const badDay of [0, 32, 15.5, -1]) {
        const res = await request(app)
          .post('/api/v1/subscriptions')
          .set('Authorization', `Bearer ${dimasToken}`)
          .send({
            accountId: fixtures.accounts.dimasActiveAcc.accountId,
            billerId: fixtures.billers.notionSaas.billerId,
            customerRefNumber: `day-${badDay}`,
            billingCycleDay: badDay,
            biometricAuth: {
              deviceId: 'device-rsa-dimas-001',
              challenge: 'a'.repeat(64),
              signature: 'b'.repeat(64),
            },
          });
        assertStandardErrorEnvelope(res, 400, 'VALIDATION_ERROR');
      }

      for (const goodDay of [1, 31]) {
        const bio = await getSignedBiometricAuth(
          dimasToken,
          'device-rsa-dimas-001',
          rsaKeyPair.privateKeyPem
        );
        const res = await request(app)
          .post('/api/v1/subscriptions')
          .set('Authorization', `Bearer ${dimasToken}`)
          .send({
            accountId: fixtures.accounts.dimasActiveAcc.accountId,
            billerId: fixtures.billers.notionSaas.billerId,
            customerRefNumber: `day-ok-${goodDay}`,
            billingCycleDay: goodDay,
            biometricAuth: bio,
          });
        expect(res.status).toBe(201);
        expect(res.body.data.billingCycleDay).toBe(goodDay);
      }
    });

    it('TC-MND-16: enforces Zod field validation across POST /api/v1/subscriptions body', async () => {
      const badBodies = [
        {},
        {
          accountId: 0,
          billerId: 5,
          customerRefNumber: 'ws',
          billingCycleDay: 15,
          biometricAuth: { deviceId: 'device-rsa-dimas-001', challenge: 'a'.repeat(32), signature: 'b'.repeat(32) },
        },
        {
          accountId: 1,
          billerId: -1,
          customerRefNumber: 'ws',
          billingCycleDay: 15,
          biometricAuth: { deviceId: 'device-rsa-dimas-001', challenge: 'a'.repeat(32), signature: 'b'.repeat(32) },
        },
        {
          accountId: 1,
          billerId: 5,
          customerRefNumber: '   ',
          billingCycleDay: 15,
          biometricAuth: { deviceId: 'device-rsa-dimas-001', challenge: 'a'.repeat(32), signature: 'b'.repeat(32) },
        },
        {
          accountId: 1,
          billerId: 5,
          customerRefNumber: 'x'.repeat(101),
          billingCycleDay: 15,
          biometricAuth: { deviceId: 'device-rsa-dimas-001', challenge: 'a'.repeat(32), signature: 'b'.repeat(32) },
        },
        {
          accountId: 1,
          billerId: 5,
          customerRefNumber: 'ws',
          billingCycleDay: 15,
          biometricAuth: { deviceId: 'ab', challenge: 'short', signature: 'short' },
        },
      ];

      for (const body of badBodies) {
        const res = await request(app)
          .post('/api/v1/subscriptions')
          .set('Authorization', `Bearer ${dimasToken}`)
          .send(body);
        assertStandardErrorEnvelope(res, 400, 'VALIDATION_ERROR');
      }
    });

    it('TC-MND-17: blocks unauthenticated (401) and Admin roles (403) on POST /api/v1/subscriptions', async () => {
      const unauth = await request(app).post('/api/v1/subscriptions').send({});
      assertStandardErrorEnvelope(unauth, 401, 'UNAUTHORIZED');

      for (const adminToken of [adminOpsToken, adminBizToken, superAdminToken]) {
        const res = await request(app)
          .post('/api/v1/subscriptions')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({});
        assertStandardErrorEnvelope(res, 403, 'FORBIDDEN');
      }
    });

    it('TC-MND-18: prevents mass-assignment of userId, status, isBiometricVerified, biometricToken, lastDetectedAmount', async () => {
      const bio = await getSignedBiometricAuth(
        dimasToken,
        'device-rsa-dimas-001',
        rsaKeyPair.privateKeyPem
      );

      const res = await request(app)
        .post('/api/v1/subscriptions')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          accountId: fixtures.accounts.dimasActiveAcc.accountId,
          billerId: fixtures.billers.spotify.billerId,
          customerRefNumber: 'mass-assign@gmail.com',
          billingCycleDay: 12,
          biometricAuth: bio,
          userId: 2,
          status: 'PAUSED',
          isBiometricVerified: false,
          biometricToken: 'forged-token',
          lastDetectedAmount: '1.00',
        });

      expect(res.status).toBe(201);
      expect(res.body.data.status).toBe('ACTIVE');
      expect(res.body.data.isBiometricVerified).toBe(true);
      expect(res.body.data.lastDetectedAmount).toBe('54990.00');

      const row = subsStore.mandates.find((m) => m.mandateId === res.body.data.mandateId);
      expect(row?.userId).toBe(fixtures.users.dimas.userId);
      expect(row?.biometricToken).not.toBe('forged-token');
      expect(row?.biometricToken).toMatch(/^[0-9a-f]{64}$/);
    });
  });

  // =========================================================================
  // Suite 2: List Customer Mandates (GET /api/v1/subscriptions)
  // =========================================================================
  describe('Suite 2: List Customer Mandates (GET /api/v1/subscriptions)', () => {
    it('TC-MND-19: returns only authenticated customer mandates without biometricToken or foreign mandates', async () => {
      const res = await request(app)
        .get('/api/v1/subscriptions')
        .set('Authorization', `Bearer ${dimasToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toHaveLength(5);
      expect(
        res.body.data.some((m: { customerRefNumber: string }) => m.customerRefNumber === '512345678901')
      ).toBe(false);
      for (const item of res.body.data) {
        expect(item.biometricToken).toBeUndefined();
        expect(item.signature).toBeUndefined();
      }
    });

    it('TC-MND-20: filters mandates by ?status=ACTIVE, PAUSED, and TERMINATED', async () => {
      const activeRes = await request(app)
        .get('/api/v1/subscriptions?status=ACTIVE')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(activeRes.status).toBe(200);
      expect(activeRes.body.data).toHaveLength(2);

      const pausedRes = await request(app)
        .get('/api/v1/subscriptions?status=PAUSED')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(pausedRes.status).toBe(200);
      expect(pausedRes.body.data).toHaveLength(2);

      const termRes = await request(app)
        .get('/api/v1/subscriptions?status=TERMINATED')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(termRes.status).toBe(200);
      expect(termRes.body.data).toHaveLength(1);
    });

    it('TC-MND-21: filters mandates by ?category=STREAMING and combined ?status=ACTIVE&category=STREAMING', async () => {
      const byCat = await request(app)
        .get('/api/v1/subscriptions?category=STREAMING')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(byCat.status).toBe(200);
      expect(byCat.body.data).toHaveLength(3);

      const combined = await request(app)
        .get('/api/v1/subscriptions?status=ACTIVE&category=STREAMING')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(combined.status).toBe(200);
      expect(combined.body.data).toHaveLength(2);
    });

    it('TC-MND-22: returns 200 OK with empty array for customer with zero mandates', async () => {
      const res = await request(app)
        .get('/api/v1/subscriptions')
        .set('Authorization', `Bearer ${emptyUserToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([]);
    });

    it('TC-MND-23: rejects invalid ?status or ?category query param with 400 VALIDATION_ERROR', async () => {
      const badStatus = await request(app)
        .get('/api/v1/subscriptions?status=CANCELLED')
        .set('Authorization', `Bearer ${dimasToken}`);
      const badCategory = await request(app)
        .get('/api/v1/subscriptions?category=FOOD')
        .set('Authorization', `Bearer ${dimasToken}`);

      assertStandardErrorEnvelope(badStatus, 400, 'VALIDATION_ERROR');
      assertStandardErrorEnvelope(badCategory, 400, 'VALIDATION_ERROR');
    });

    it('TC-MND-24: blocks unauthenticated (401) and Admin (403) callers on GET /api/v1/subscriptions', async () => {
      const unauth = await request(app).get('/api/v1/subscriptions');
      assertStandardErrorEnvelope(unauth, 401, 'UNAUTHORIZED');

      const adminRes = await request(app)
        .get('/api/v1/subscriptions')
        .set('Authorization', `Bearer ${adminOpsToken}`);
      assertStandardErrorEnvelope(adminRes, 403, 'FORBIDDEN');
    });

    it('TC-MND-25: serializes monetary amounts on listed mandates as 2-decimal strings', async () => {
      const res = await request(app)
        .get('/api/v1/subscriptions?status=ACTIVE')
        .set('Authorization', `Bearer ${dimasToken}`);

      expect(res.status).toBe(200);
      for (const item of res.body.data) {
        expect(item.lastDetectedAmount).toMatch(/^\d+\.\d{2}$/);
        expect(item.bniFee).toMatch(/^\d+\.\d{2}$/);
        expect(item.estimatedTotal).toMatch(/^\d+\.\d{2}$/);
      }
    });
  });

  // =========================================================================
  // Suite 3: Unified Subscription Calendar View (GET /api/v1/subscriptions/calendar)
  // =========================================================================
  describe('Suite 3: Unified Subscription Calendar View (GET /api/v1/subscriptions/calendar)', () => {
    it('TC-MND-06: clamps billingCycleDay 31 to 2026-02-28 and returns exact decimal.js totals', async () => {
      const res = await request(app)
        .get('/api/v1/subscriptions/calendar?month=2026-02')
        .set('Authorization', `Bearer ${dimasToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.message).toBe('Subscription calendar retrieved');
      expect(res.body.data).toMatchObject({
        month: '2026-02',
        currency: 'IDR',
        totalEstimatedCommitment: '240990.00',
        totalEstimatedFees: '3500.00',
        totalEstimatedWithFees: '244490.00',
        activeCount: 2,
      });

      const spotifyItem = res.body.data.items.find(
        (i: { billerCode: string }) => i.billerCode === 'SPOTIFY_PREM'
      );
      const netflixItem = res.body.data.items.find(
        (i: { billerCode: string }) => i.billerCode === 'NETFLIX_STD'
      );
      expect(spotifyItem).toMatchObject({
        effectiveDueDate: '2026-02-25',
        estimatedAmount: '54990.00',
        bniFee: '1500.00',
        estimatedTotal: '56490.00',
        status: 'ACTIVE',
      });
      expect(netflixItem).toMatchObject({
        billingCycleDay: 31,
        effectiveDueDate: '2026-02-28',
        estimatedAmount: '186000.00',
        bniFee: '2000.00',
        estimatedTotal: '188000.00',
        status: 'ACTIVE',
      });
    });

    it('TC-MND-26, TC-MND-27 & TC-MND-28: clamps leap Feb 2028-02 -> 29, Apr 2026-04 -> 30, Dec 2026-12 -> 31', async () => {
      const leap = await request(app)
        .get('/api/v1/subscriptions/calendar?month=2028-02')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(leap.status).toBe(200);
      expect(
        leap.body.data.items.find((i: { billerCode: string }) => i.billerCode === 'NETFLIX_STD')
          ?.effectiveDueDate
      ).toBe('2028-02-29');

      const apr = await request(app)
        .get('/api/v1/subscriptions/calendar?month=2026-04')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(apr.status).toBe(200);
      expect(
        apr.body.data.items.find((i: { billerCode: string }) => i.billerCode === 'NETFLIX_STD')
          ?.effectiveDueDate
      ).toBe('2026-04-30');

      const dec = await request(app)
        .get('/api/v1/subscriptions/calendar?month=2026-12')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(dec.status).toBe(200);
      expect(
        dec.body.data.items.find((i: { billerCode: string }) => i.billerCode === 'NETFLIX_STD')
          ?.effectiveDueDate
      ).toBe('2026-12-31');
    });

    it('TC-MND-30: includes DYNAMIC biller lastDetectedAmount + bniFee in Ratna calendar', async () => {
      const res = await request(app)
        .get('/api/v1/subscriptions/calendar?month=2026-02')
        .set('Authorization', `Bearer ${ratnaToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        activeCount: 1,
        totalEstimatedCommitment: '1850000.00',
        totalEstimatedFees: '2500.00',
        totalEstimatedWithFees: '1852500.00',
      });
    });

    it('TC-MND-31: excludes PAUSED mandates from activeCount and monthly totals', async () => {
      const pauseRes = await request(app)
        .patch(`/api/v1/subscriptions/${fixtures.mandates.mDimasSpotify.mandateId}/status`)
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ status: 'PAUSED' });
      expect(pauseRes.status).toBe(200);

      const calRes = await request(app)
        .get('/api/v1/subscriptions/calendar?month=2026-02')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(calRes.status).toBe(200);
      expect(calRes.body.data).toMatchObject({
        activeCount: 1,
        totalEstimatedCommitment: '186000.00',
        totalEstimatedFees: '2000.00',
        totalEstimatedWithFees: '188000.00',
      });
    });

    it('TC-MND-32: returns "0.00" totals and activeCount 0 for customer with zero mandates', async () => {
      const res = await request(app)
        .get('/api/v1/subscriptions/calendar?month=2026-02')
        .set('Authorization', `Bearer ${emptyUserToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        activeCount: 0,
        totalEstimatedCommitment: '0.00',
        totalEstimatedFees: '0.00',
        totalEstimatedWithFees: '0.00',
        items: [],
      });
    });

    it('TC-MND-33: rejects invalid ?month formats with 400 VALIDATION_ERROR', async () => {
      for (const badMonth of ['2026-13', '2026-00', '2026/02', 'bad']) {
        const res = await request(app)
          .get(`/api/v1/subscriptions/calendar?month=${badMonth}`)
          .set('Authorization', `Bearer ${dimasToken}`);
        assertStandardErrorEnvelope(res, 400, 'VALIDATION_ERROR');
      }
    });

    it('TC-MND-34: ensures /calendar route takes precedence over /:mandateId', async () => {
      const res = await request(app)
        .get('/api/v1/subscriptions/calendar')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(res.status).toBe(200);
      expect(res.body.data.month).toMatch(/^\d{4}-\d{2}$/);
    });
  });

  // =========================================================================
  // Suite 4: Single Mandate Detail (GET /api/v1/subscriptions/:mandateId)
  // =========================================================================
  describe('Suite 4: Single Mandate Detail (GET /api/v1/subscriptions/:mandateId)', () => {
    it('TC-MND-35: returns mandate detail with biller, account, and recentTransactions for owner', async () => {
      const res = await request(app)
        .get(`/api/v1/subscriptions/${fixtures.mandates.mDimasSpotify.mandateId}`)
        .set('Authorization', `Bearer ${dimasToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toMatchObject({
        mandateId: fixtures.mandates.mDimasSpotify.mandateId,
        status: 'ACTIVE',
        lastDetectedAmount: '54990.00',
      });
      expect(res.body.data.biometricToken).toBeUndefined();
      expect(Array.isArray(res.body.data.recentTransactions)).toBe(true);
      expect(res.body.data.recentTransactions[0]).toMatchObject({
        status: 'SUCCESS',
        totalDebited: '56490.00',
      });
    });

    it('TC-MND-36: enforces cross-customer isolation (Dimas requesting Ratna mandate returns 404 MANDATE_NOT_FOUND)', async () => {
      const res = await request(app)
        .get(`/api/v1/subscriptions/${fixtures.mandates.mRatnaPln.mandateId}`)
        .set('Authorization', `Bearer ${dimasToken}`);

      assertStandardErrorEnvelope(res, 404, 'MANDATE_NOT_FOUND');
      expect(JSON.stringify(res.body)).not.toContain('512345678901');
    });

    it('TC-MND-37: returns 404 MANDATE_NOT_FOUND for unknown mandateId', async () => {
      const res = await request(app)
        .get('/api/v1/subscriptions/999999')
        .set('Authorization', `Bearer ${dimasToken}`);
      assertStandardErrorEnvelope(res, 404, 'MANDATE_NOT_FOUND');
    });

    it('TC-MND-38: rejects invalid :mandateId path params (0, -1, 1.5, abc) with 400 VALIDATION_ERROR', async () => {
      for (const badId of ['0', '-1', '1.5', 'abc']) {
        const res = await request(app)
          .get(`/api/v1/subscriptions/${badId}`)
          .set('Authorization', `Bearer ${dimasToken}`);
        assertStandardErrorEnvelope(res, 400, 'VALIDATION_ERROR');
      }
    });

    it('TC-MND-39: blocks unauthenticated (401) and Admin (403) callers on GET /:mandateId', async () => {
      const unauth = await request(app).get(
        `/api/v1/subscriptions/${fixtures.mandates.mDimasSpotify.mandateId}`
      );
      assertStandardErrorEnvelope(unauth, 401, 'UNAUTHORIZED');

      const admin = await request(app)
        .get(`/api/v1/subscriptions/${fixtures.mandates.mDimasSpotify.mandateId}`)
        .set('Authorization', `Bearer ${adminOpsToken}`);
      assertStandardErrorEnvelope(admin, 403, 'FORBIDDEN');
    });
  });

  // =========================================================================
  // Suite 5: One-Tap Mandate Control (PATCH /api/v1/subscriptions/:mandateId/status)
  // =========================================================================
  describe('Suite 5: One-Tap Mandate Control (PATCH /api/v1/subscriptions/:mandateId/status)', () => {
    it('TC-MND-07: executes ACTIVE -> PAUSED -> ACTIVE -> TERMINATED and rejects TERMINATED reactivation (409)', async () => {
      const id = fixtures.mandates.mDimasSpotify.mandateId;

      const pauseRes = await request(app)
        .patch(`/api/v1/subscriptions/${id}/status`)
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ status: 'PAUSED', reason: 'Vacation' });
      expect(pauseRes.status).toBe(200);
      expect(pauseRes.body.data.status).toBe('PAUSED');

      const resumeRes = await request(app)
        .patch(`/api/v1/subscriptions/${id}/status`)
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ status: 'ACTIVE' });
      expect(resumeRes.status).toBe(200);
      expect(resumeRes.body.data.status).toBe('ACTIVE');

      const termRes = await request(app)
        .patch(`/api/v1/subscriptions/${id}/status`)
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ status: 'TERMINATED', reason: 'Cancel' });
      expect(termRes.status).toBe(200);
      expect(termRes.body.data.status).toBe('TERMINATED');

      const reactivateActive = await request(app)
        .patch(`/api/v1/subscriptions/${id}/status`)
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ status: 'ACTIVE' });
      assertStandardErrorEnvelope(reactivateActive, 409, 'MANDATE_TERMINATED_IRREVERSIBLE');

      const reactivatePaused = await request(app)
        .patch(`/api/v1/subscriptions/${id}/status`)
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ status: 'PAUSED' });
      assertStandardErrorEnvelope(reactivatePaused, 409, 'MANDATE_TERMINATED_IRREVERSIBLE');
    });

    it('TC-MND-40: allows direct PAUSED -> TERMINATED transition', async () => {
      const res = await request(app)
        .patch(`/api/v1/subscriptions/${fixtures.mandates.mDimasNotionPaused.mandateId}/status`)
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ status: 'TERMINATED' });
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('TERMINATED');
    });

    it('TC-MND-41: rejects PAUSED -> ACTIVE when linked biller is INACTIVE (400 BILLER_INACTIVE)', async () => {
      const res = await request(app)
        .patch(`/api/v1/subscriptions/${fixtures.mandates.mDimasLegacyPaused.mandateId}/status`)
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ status: 'ACTIVE' });
      assertStandardErrorEnvelope(res, 400, 'BILLER_INACTIVE');
    });

    it('TC-MND-42: handles same-status updates idempotently (200 OK)', async () => {
      const activeSame = await request(app)
        .patch(`/api/v1/subscriptions/${fixtures.mandates.mDimasSpotify.mandateId}/status`)
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ status: 'ACTIVE' });
      expect(activeSame.status).toBe(200);

      const pausedSame = await request(app)
        .patch(`/api/v1/subscriptions/${fixtures.mandates.mDimasNotionPaused.mandateId}/status`)
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ status: 'PAUSED' });
      expect(pausedSame.status).toBe(200);
    });

    it('TC-MND-43: enforces cross-customer isolation on PATCH /:mandateId/status (404 MANDATE_NOT_FOUND)', async () => {
      const res = await request(app)
        .patch(`/api/v1/subscriptions/${fixtures.mandates.mRatnaPln.mandateId}/status`)
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ status: 'TERMINATED' });
      assertStandardErrorEnvelope(res, 404, 'MANDATE_NOT_FOUND');

      expect(
        subsStore.mandates.find((m) => m.mandateId === fixtures.mandates.mRatnaPln.mandateId)?.status
      ).toBe('ACTIVE');
    });

    it('TC-MND-44: returns 404 for missing mandateId and 403 for Admin on PATCH /:mandateId/status', async () => {
      const missingRes = await request(app)
        .patch('/api/v1/subscriptions/999999/status')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ status: 'PAUSED' });
      assertStandardErrorEnvelope(missingRes, 404, 'MANDATE_NOT_FOUND');

      const adminRes = await request(app)
        .patch(`/api/v1/subscriptions/${fixtures.mandates.mDimasSpotify.mandateId}/status`)
        .set('Authorization', `Bearer ${adminOpsToken}`)
        .send({ status: 'PAUSED' });
      assertStandardErrorEnvelope(adminRes, 403, 'FORBIDDEN');
    });

    it('TC-MND-45: enforces Zod validation on PATCH /:mandateId/status', async () => {
      const id = fixtures.mandates.mDimasSpotify.mandateId;
      const badEnum = await request(app)
        .patch(`/api/v1/subscriptions/${id}/status`)
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ status: 'CANCELLED' });
      const emptyBody = await request(app)
        .patch(`/api/v1/subscriptions/${id}/status`)
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({});
      const longReason = await request(app)
        .patch(`/api/v1/subscriptions/${id}/status`)
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ status: 'PAUSED', reason: 'r'.repeat(201) });
      const badPath = await request(app)
        .patch('/api/v1/subscriptions/abc/status')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ status: 'PAUSED' });

      for (const res of [badEnum, emptyBody, longReason, badPath]) {
        assertStandardErrorEnvelope(res, 400, 'VALIDATION_ERROR');
      }
    });

    it('TC-MND-46: terminating mandate immediately removes it from next calendar calculation', async () => {
      const term = await request(app)
        .patch(`/api/v1/subscriptions/${fixtures.mandates.mDimasSpotify.mandateId}/status`)
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({ status: 'TERMINATED' });
      expect(term.status).toBe(200);

      const cal = await request(app)
        .get('/api/v1/subscriptions/calendar?month=2026-02')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(cal.status).toBe(200);
      expect(cal.body.data).toMatchObject({
        activeCount: 1,
        totalEstimatedCommitment: '186000.00',
        totalEstimatedFees: '2000.00',
        totalEstimatedWithFees: '188000.00',
      });
    });
  });

  // =========================================================================
  // Suite 6: Security Headers, CORS & Token Non-Leakage
  // =========================================================================
  describe('Suite 6: Security Headers, CORS & Token Non-Leakage', () => {
    it('TC-MND-49: never leaks raw biometricToken, signature, or passwordHash across subscription endpoints', async () => {
      const listRes = await request(app)
        .get('/api/v1/subscriptions')
        .set('Authorization', `Bearer ${dimasToken}`);
      const calRes = await request(app)
        .get('/api/v1/subscriptions/calendar?month=2026-02')
        .set('Authorization', `Bearer ${dimasToken}`);
      const detailRes = await request(app)
        .get(`/api/v1/subscriptions/${fixtures.mandates.mDimasSpotify.mandateId}`)
        .set('Authorization', `Bearer ${dimasToken}`);

      for (const res of [listRes, calRes, detailRes]) {
        expect(res.status).toBe(200);
        const raw = JSON.stringify(res.body);
        expect(raw).not.toContain('passwordHash');
        expect(raw).not.toContain('biometricToken');
      }
    });

    it('TC-MND-50: applies Helmet headers, CORS allowlist, and x-request-id on /api/v1/subscriptions', async () => {
      const allowed = await request(app)
        .get('/api/v1/subscriptions')
        .set('Origin', 'http://localhost:5173')
        .set('x-request-id', 'qa-mnd-001')
        .set('Authorization', `Bearer ${dimasToken}`);

      expect(allowed.headers['x-request-id']).toBe('qa-mnd-001');
      expect(allowed.headers['x-powered-by']).toBeUndefined();
      expect(allowed.headers['x-content-type-options']).toBe('nosniff');
      expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');

      const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      const blocked = await request(app)
        .get('/api/v1/subscriptions')
        .set('Origin', 'https://evil.example.com')
        .set('Authorization', `Bearer ${dimasToken}`);
      errSpy.mockRestore();

      expect(blocked.headers['access-control-allow-origin']).toBeUndefined();
      expect(blocked.status).toBeGreaterThanOrEqual(400);
    });
  });

  // =========================================================================
  // Suite 7: BE-08 Calendar Summary, BE-06 Price Hike, BE-07 History, BE-10 Formatters, BE-13 Manual Reminders
  // =========================================================================
  describe('Suite 7: Gap Spec BE-06, BE-07, BE-08, BE-10 & BE-13', () => {
    it('BE-08: returns totalPaid, totalUpcoming, integer paidPercent, previousMonthTotal, deltaFromPreviousMonth, fundingSummary & PAUSED items', async () => {
      // Dimas has mDimasSpotify (ACTIVE, 56490), mDimasNetflix (ACTIVE, 188000), mDimasNotionPaused (PAUSED, 151000)
      // Add November 2026 SUCCESS for Spotify (56490) and December 2026 SUCCESS for Spotify (56490)
      subsStore.insertTransaction({
        mandateId: fixtures.mandates.mDimasSpotify.mandateId,
        amount: '54990.00',
        feeAmount: '1500.00',
        status: 'SUCCESS',
        responseCode: '200',
        idempotencyKey: 'nov-spotify-paid',
        executedAt: new Date('2026-11-25T05:15:00.000+07:00'),
      });
      subsStore.insertTransaction({
        mandateId: fixtures.mandates.mDimasSpotify.mandateId,
        amount: '54990.00',
        feeAmount: '1500.00',
        status: 'SUCCESS',
        responseCode: '200',
        idempotencyKey: 'dec-spotify-paid',
        executedAt: new Date('2026-12-25T05:15:00.000+07:00'),
      });
      // Netflix failed in Dec 2026 -> paymentStatus = FAILED, still part of totalUpcoming
      subsStore.insertTransaction({
        mandateId: fixtures.mandates.mDimasNetflix.mandateId,
        amount: '186000.00',
        feeAmount: '2000.00',
        status: 'FAILED',
        responseCode: '422',
        failureCode: 'INSUFFICIENT_BALANCE',
        failureReason: 'Account balance is insufficient for this debit',
        idempotencyKey: 'dec-netflix-fail',
        executedAt: new Date('2026-12-10T05:15:00.000+07:00'),
      });

      const res = await request(app)
        .get('/api/v1/subscriptions/calendar?month=2026-12')
        .set('Authorization', `Bearer ${dimasToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        month: '2026-12',
        totalPaid: '56490.00',
        totalUpcoming: '188000.00',
        paidPercent: 23,
        previousMonthTotal: '112980.00',
        deltaFromPreviousMonth: '131510.00',
        activeCount: 2,
        totalEstimatedWithFees: '244490.00',
        fundingSummary: {
          accountId: fixtures.accounts.dimasActiveAcc.accountId,
          accountNumber: '0987654321',
          accountType: 'BNI TAPLUS MUDA',
          balance: '8500000.00',
          isSufficient: true,
          shortfall: '0.00',
        },
      });
      expect(typeof res.body.data.paidPercent).toBe('number');
      expect(Number.isInteger(res.body.data.paidPercent)).toBe(true);

      const spotifyItem = res.body.data.items.find(
        (i: { billerCode: string }) => i.billerCode === 'SPOTIFY_PREM'
      );
      const netflixItem = res.body.data.items.find(
        (i: { billerCode: string }) => i.billerCode === 'NETFLIX_STD'
      );
      const pausedItem = res.body.data.items.find(
        (i: { mandateId: number }) => i.mandateId === fixtures.mandates.mDimasNotionPaused.mandateId
      );
      expect(spotifyItem.paymentStatus).toBe('PAID');
      expect(typeof spotifyItem.transactionId).toBe('number');
      expect(netflixItem.paymentStatus).toBe('FAILED');
      expect(pausedItem).toBeDefined();
      expect(pausedItem.status).toBe('PAUSED');
      expect(pausedItem.paymentStatus).toBe('PAUSED');
    });

    it('BE-08: calculates fundingSummary shortfall when active account balance is below totalUpcoming', async () => {
      subsStore.accounts[0].balance = Money.from('100000.00');
      const res = await request(app)
        .get('/api/v1/subscriptions/calendar?month=2026-02')
        .set('Authorization', `Bearer ${dimasToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.fundingSummary).toMatchObject({
        isSufficient: false,
        shortfall: '144490.00',
      });
    });

    it('BE-06: exposes priceHike on mandate/calendar and POST .../price-hike/acknowledge promotes amount & enforces 409/404', async () => {
      subsStore.saveMandate({
        mandateId: fixtures.mandates.mDimasSpotify.mandateId,
        lastDetectedAmount: '54990.00',
        priceHikeAmount: '71000.00',
        priceHikeDetectedAt: new Date('2026-12-10T03:00:00.000Z'),
      });

      const listRes = await request(app)
        .get('/api/v1/subscriptions')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(listRes.status).toBe(200);
      const hiked = listRes.body.data.find(
        (m: { mandateId: number }) => m.mandateId === fixtures.mandates.mDimasSpotify.mandateId
      );
      expect(hiked.estimatedTotal).toBe('72500.00');
      expect(hiked.priceHike).toEqual({
        detected: true,
        previousAmount: '54990.00',
        currentAmount: '71000.00',
        increasePercent: '29.11',
        detectedAt: '2026-12-10T03:00:00.000Z',
      });

      const ackOk = await request(app)
        .post(`/api/v1/subscriptions/${fixtures.mandates.mDimasSpotify.mandateId}/price-hike/acknowledge`)
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(ackOk.status).toBe(200);
      expect(ackOk.body.data.priceHike).toBeNull();
      expect(ackOk.body.data.lastDetectedAmount).toBe('71000.00');

      const ackAgain = await request(app)
        .post(`/api/v1/subscriptions/${fixtures.mandates.mDimasSpotify.mandateId}/price-hike/acknowledge`)
        .set('Authorization', `Bearer ${dimasToken}`);
      assertStandardErrorEnvelope(ackAgain, 409, 'PRICE_HIKE_NOT_ACTIVE');

      const ackMissing = await request(app)
        .post('/api/v1/subscriptions/999999/price-hike/acknowledge')
        .set('Authorization', `Bearer ${dimasToken}`);
      assertStandardErrorEnvelope(ackMissing, 404, 'MANDATE_NOT_FOUND');

      const ackTerminated = await request(app)
        .post(`/api/v1/subscriptions/${fixtures.mandates.mDimasIndiTerminated.mandateId}/price-hike/acknowledge`)
        .set('Authorization', `Bearer ${dimasToken}`);
      assertStandardErrorEnvelope(ackTerminated, 409, 'MANDATE_TERMINATED_IRREVERSIBLE');
    });

    it('BE-07 & BE-10: returns 6-month sparse principal-only amountHistory, mandateNumber, referenceNumber & failureCode', async () => {
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
      jest.setSystemTime(new Date('2026-12-15T10:00:00.000Z'));

      try {
        // Older than 6 months -> omitted
        subsStore.insertTransaction({
          mandateId: fixtures.mandates.mDimasSpotify.mandateId,
          amount: '49000.00',
          feeAmount: '1500.00',
          status: 'SUCCESS',
          idempotencyKey: 'hist-too-old',
          executedAt: new Date('2026-06-25T05:15:00.000+07:00'),
        });
        // Two SUCCESS in Oct 2026 -> keep latest (56000.00)
        subsStore.insertTransaction({
          mandateId: fixtures.mandates.mDimasSpotify.mandateId,
          amount: '54990.00',
          feeAmount: '1500.00',
          status: 'SUCCESS',
          idempotencyKey: 'hist-oct-1',
          executedAt: new Date('2026-10-10T05:15:00.000+07:00'),
        });
        subsStore.insertTransaction({
          mandateId: fixtures.mandates.mDimasSpotify.mandateId,
          amount: '56000.00',
          feeAmount: '1500.00',
          status: 'SUCCESS',
          idempotencyKey: 'hist-oct-2',
          executedAt: new Date('2026-10-25T05:15:00.000+07:00'),
        });
        // One FAILED in Dec 2026 -> omitted from amountHistory, present in recentTransactions with failureCode
        subsStore.insertTransaction({
          mandateId: fixtures.mandates.mDimasSpotify.mandateId,
          amount: '56000.00',
          feeAmount: '1500.00',
          status: 'FAILED',
          responseCode: '422',
          failureReason: 'Account balance is insufficient for this debit',
          failureCode: 'INSUFFICIENT_BALANCE',
          idempotencyKey: 'hist-dec-fail',
          executedAt: new Date('2026-12-02T05:15:00.000+07:00'),
        });

        const detail = await request(app)
          .get(`/api/v1/subscriptions/${fixtures.mandates.mDimasSpotify.mandateId}`)
          .set('Authorization', `Bearer ${dimasToken}`);

        expect(detail.status).toBe(200);
        expect(detail.body.data.mandateNumber).toMatch(/^MDT-\d{8}-\d{4,}$/);
        expect(detail.body.data.amountHistory).toEqual([
          { month: '2026-10', amount: '56000.00' },
          { month: '2026-11', amount: '54990.00' },
        ]);
        const failTx = detail.body.data.recentTransactions.find(
          (t: { idempotencyKey: string }) => t.idempotencyKey === 'hist-dec-fail'
        );
        expect(failTx.failureCode).toBe('INSUFFICIENT_BALANCE');
        expect(failTx.referenceNumber).toMatch(/^SPOTIFY-PREM-20261202-\d{4,}$/);
      } finally {
        jest.useRealTimers();
      }
    });

    it('BE-13: creates, lists, soft-cancels manual reminders (including MAINTENANCE billers) and auto-cancels on registerMandate', async () => {
      // Allow MAINTENANCE biller
      const created = await request(app)
        .post('/api/v1/subscriptions/manual-reminders')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          billerId: fixtures.billers.maintBiller.billerId,
          customerRefNumber: 'dimas.aditya@gmail.com',
          dueDay: 18,
        });
      expect(created.status).toBe(201);
      expect(created.body.data).toMatchObject({
        billerCode: 'VIDIO_PREM',
        dueDay: 18,
        status: 'ACTIVE',
      });
      const reminderId = created.body.data.reminderId as number;

      // Duplicate -> 409 MANUAL_REMINDER_ALREADY_EXISTS
      const dupReminder = await request(app)
        .post('/api/v1/subscriptions/manual-reminders')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          billerId: fixtures.billers.maintBiller.billerId,
          customerRefNumber: 'dimas.aditya@gmail.com',
          dueDay: 18,
        });
      assertStandardErrorEnvelope(dupReminder, 409, 'MANUAL_REMINDER_ALREADY_EXISTS');

      // Existing mandate -> 409 MANDATE_ALREADY_EXISTS
      const dupMandate = await request(app)
        .post('/api/v1/subscriptions/manual-reminders')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          billerId: fixtures.billers.spotify.billerId,
          customerRefNumber: 'dimas.aditya@gmail.com',
          dueDay: 25,
        });
      assertStandardErrorEnvelope(dupMandate, 409, 'MANDATE_ALREADY_EXISTS');

      // Regex mismatch -> 400 VALIDATION_ERROR
      const badRef = await request(app)
        .post('/api/v1/subscriptions/manual-reminders')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          billerId: fixtures.billers.pln.billerId,
          customerRefNumber: 'abc',
          dueDay: 20,
        });
      assertStandardErrorEnvelope(badRef, 400, 'VALIDATION_ERROR');

      // GET before /:mandateId works cleanly
      const listRes = await request(app)
        .get('/api/v1/subscriptions/manual-reminders')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(listRes.status).toBe(200);
      expect(listRes.body.data).toHaveLength(1);
      expect(listRes.body.data[0].reminderId).toBe(reminderId);

      // Foreign DELETE -> 404 MANUAL_REMINDER_NOT_FOUND
      const foreignDel = await request(app)
        .delete(`/api/v1/subscriptions/manual-reminders/${reminderId}`)
        .set('Authorization', `Bearer ${ratnaToken}`);
      assertStandardErrorEnvelope(foreignDel, 404, 'MANUAL_REMINDER_NOT_FOUND');

      // Owner DELETE -> 200 CANCELLED
      const delRes = await request(app)
        .delete(`/api/v1/subscriptions/manual-reminders/${reminderId}`)
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(delRes.status).toBe(200);
      expect(delRes.body.data.status).toBe('CANCELLED');

      // Also verify auto-cancel on mandate registration for PLN
      const plnReminder = await request(app)
        .post('/api/v1/subscriptions/manual-reminders')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          billerId: fixtures.billers.pln.billerId,
          customerRefNumber: '512345678901',
          dueDay: 20,
        });
      expect(plnReminder.status).toBe(201);

      const bio = await getSignedBiometricAuth(
        dimasToken,
        'device-rsa-dimas-001',
        rsaKeyPair.privateKeyPem
      );
      const regRes = await request(app)
        .post('/api/v1/subscriptions')
        .set('Authorization', `Bearer ${dimasToken}`)
        .send({
          accountId: fixtures.accounts.dimasActiveAcc.accountId,
          billerId: fixtures.billers.pln.billerId,
          customerRefNumber: '512345678901',
          billingCycleDay: 20,
          biometricAuth: bio,
        });
      expect(regRes.status).toBe(201);
      // BE-06 / KI #15: DYNAMIC mandate initial lastDetectedAmount comes from inquiry (not 0.00)
      expect(regRes.body.data.lastDetectedAmount).toBe('1850000.00');

      const afterList = await request(app)
        .get('/api/v1/subscriptions/manual-reminders')
        .set('Authorization', `Bearer ${dimasToken}`);
      expect(afterList.body.data).toHaveLength(0);
    });
  });
});
