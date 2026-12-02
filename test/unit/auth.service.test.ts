import fs from 'fs';
import path from 'path';
import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import {
  buildAccessJwt,
  buildAlgNoneJwt,
  buildRefreshJwt,
  createMockDataSource,
  ensureTestAuthEnv,
  GeneratedKeyPair,
  generateEcKeyPair,
  generateRsaKeyPair,
  InMemoryAuthStore,
  sha256Hex,
  signBiometricChallenge,
  tamperJwtSignature,
  TEST_DEFAULT_PASSWORD,
  TEST_JWT_ACCESS_SECRET,
  TEST_JWT_REFRESH_SECRET,
} from '../helpers/auth-test-helpers';
import { errorHandler } from '../../lib/middleware/error-handler';
import { logger } from '../../lib/logger';
import { oracleBooleanTransformer } from '../../lib/oracle-transformers';
import { RefreshTokenEntity, UserBiometricEntity } from '../../src/auth/auth.model';
import { NotificationPreferenceEntity } from '../../src/notifications/notifications.model';

ensureTestAuthEnv();

const authStore = new InMemoryAuthStore();
const mockDataSource = createMockDataSource(authStore);

jest.mock('../../db/data-source', () => ({
  AppDataSource: mockDataSource,
  initializeDatabase: jest.fn(async () => mockDataSource),
  closeDatabase: jest.fn(async () => undefined),
  checkDatabaseHealth: jest.fn(async () => 'connected'),
}));

interface AuthServiceContract {
  registerCustomer(dto: {
    cifNumber: string;
    email: string;
    password: string;
    fullName: string;
    phoneNumber: string;
  }): Promise<{ user: Record<string, unknown> }>;
  loginCustomer(dto: {
    email: string;
    password: string;
    deviceInfo?: string;
  }): Promise<{
    accessToken: string;
    refreshToken: string;
    expiresInSeconds: number;
    actorType: 'CUSTOMER';
    user: Record<string, unknown>;
  }>;
  loginAdmin(dto: {
    username: string;
    password: string;
    deviceInfo?: string;
  }): Promise<{
    accessToken: string;
    refreshToken: string;
    expiresInSeconds: number;
    actorType: 'ADMIN';
    admin: Record<string, unknown>;
  }>;
  refreshTokens(refreshToken: string): Promise<{
    accessToken: string;
    refreshToken: string;
    expiresInSeconds: number;
    actorType: 'CUSTOMER' | 'ADMIN';
  }>;
  logout(
    refreshToken: string,
    callerAuth?: Request['auth']
  ): Promise<{ revoked: boolean } | void>;
  enrollBiometric(
    userId: number,
    dto: { deviceId: string; publicKey: string }
  ): Promise<{ biometricId: number; deviceId: string; isActive: boolean }>;
  issueBiometricChallenge(
    userId: number,
    deviceId: string
  ): Promise<{ challenge: string; expiresInSeconds: number }>;
  verifyBiometricChallengeAndSignature(
    userId: number,
    dto: { deviceId: string; challenge: string; signature: string }
  ): Promise<{ verified: boolean; biometricAssertionToken: string }>;
  revokeBiometricDevice(userId: number, deviceId: string): Promise<void>;
}

interface CryptoLibContract {
  hashPassword(plain: string): Promise<string>;
  comparePassword(plain: string, hash: string): Promise<boolean>;
  sha256(input: string): string;
}

interface JwtLibContract {
  signAccessToken(payload: Record<string, unknown>): string;
  verifyAccessToken(token: string): Record<string, unknown>;
  signRefreshToken(payload: Record<string, unknown>, expiresDays: number): string;
  verifyRefreshToken(token: string): Record<string, unknown>;
}

function loadRequiredModule<T>(relativeFromUnitDir: string): T {
  const resolved = path.resolve(__dirname, relativeFromUnitDir);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require(resolved) as T;
}

function createAuthServiceInstance(): AuthServiceContract {
  const mod = loadRequiredModule<{ AuthService: new () => AuthServiceContract }>(
    '../../src/auth/auth.service'
  );
  return new mod.AuthService();
}

describe('MOD-01 Auth & Session Management — Unit Tests (Jest)', () => {
  let rsaKeyPair: GeneratedKeyPair;
  let rsaWrongKeyPair: GeneratedKeyPair;
  let ecKeyPair: GeneratedKeyPair;
  let fixtures: ReturnType<InMemoryAuthStore['seedDefaults']>;

  beforeAll(() => {
    rsaKeyPair = generateRsaKeyPair();
    rsaWrongKeyPair = generateRsaKeyPair();
    ecKeyPair = generateEcKeyPair();
  });

  beforeEach(() => {
    ensureTestAuthEnv();
    fixtures = authStore.seedDefaults();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  // =========================================================================
  // AuthService Core & Transactional Atomicity
  // =========================================================================
  describe('AuthService core flows & transaction rollback', () => {
    it('TC-AUTH-14: rolls back QueryRunner transaction if default NOTIFICATION_PREFERENCES insert fails during registerCustomer', async () => {
      const service = createAuthServiceInstance();
      const baseRunner = mockDataSource.createQueryRunner();
      const failingManager = {
        ...baseRunner.manager,
        getRepository: (entity: unknown) => {
          const repo = baseRunner.manager.getRepository(entity as never);
          if (entity === NotificationPreferenceEntity) {
            return {
              ...repo,
              save: jest.fn(async () => {
                throw new Error('ORA-02290: simulated preference failure');
              }),
            };
          }
          return repo;
        },
        save: jest.fn(async (entityOrTarget: unknown, maybeEntity?: unknown) => {
          if (
            entityOrTarget === NotificationPreferenceEntity ||
            maybeEntity instanceof NotificationPreferenceEntity ||
            (entityOrTarget as { constructor?: unknown })?.constructor ===
              NotificationPreferenceEntity
          ) {
            throw new Error('ORA-02290: simulated preference failure');
          }
          return baseRunner.manager.save(entityOrTarget as never, maybeEntity as never);
        }),
      };
      const spyRunner = {
        ...baseRunner,
        manager: failingManager,
      };
      jest.spyOn(mockDataSource, 'createQueryRunner').mockReturnValueOnce(spyRunner as never);

      await expect(
        service.registerCustomer({
          cifNumber: 'CIF991088',
          email: 'rollback.user@gmail.com',
          password: TEST_DEFAULT_PASSWORD,
          fullName: 'Rollback User',
          phoneNumber: '081234567800',
        })
      ).rejects.toThrow();

      expect(spyRunner.startTransaction).toHaveBeenCalledTimes(1);
      expect(spyRunner.rollbackTransaction).toHaveBeenCalledTimes(1);
      expect(spyRunner.commitTransaction).not.toHaveBeenCalled();
      expect(spyRunner.release).toHaveBeenCalledTimes(1);
      expect(authStore.users.find((u) => u.email === 'rollback.user@gmail.com')).toBeUndefined();
    });

    it('TC-AUTH-17: rejects suspended customer with wrong password using 401 INVALID_CREDENTIALS (anti-enumeration)', async () => {
      const service = createAuthServiceInstance();
      await expect(
        service.loginCustomer({
          email: 'suspended.user@gmail.com',
          password: 'WrongPassword!',
        })
      ).rejects.toMatchObject({
        statusCode: 401,
        code: 'INVALID_CREDENTIALS',
      });
    });

    it('TC-AUTH-29: enforces strict JWT claim separation between CUSTOMER and ADMIN tokens', async () => {
      const service = createAuthServiceInstance();
      const custResult = await service.loginCustomer({
        email: 'dimas.aditya@gmail.com',
        password: TEST_DEFAULT_PASSWORD,
      });
      const adminResult = await service.loginAdmin({
        username: 'budi.ops',
        password: TEST_DEFAULT_PASSWORD,
      });

      const custClaims = jwt.verify(
        custResult.accessToken,
        TEST_JWT_ACCESS_SECRET
      ) as jwt.JwtPayload;
      expect(custClaims).toMatchObject({
        sub: fixtures.dimas.userId,
        actorType: 'CUSTOMER',
        cif: 'CIF991001',
      });
      expect(custClaims.role).toBeUndefined();

      const adminClaims = jwt.verify(
        adminResult.accessToken,
        TEST_JWT_ACCESS_SECRET
      ) as jwt.JwtPayload;
      expect(adminClaims).toMatchObject({
        sub: fixtures.budi.adminId,
        actorType: 'ADMIN',
        role: 'ADMIN_OPS',
      });
      expect(adminClaims.cif).toBeUndefined();
    });

    it('TC-AUTH-37: rolls back QueryRunner transaction on /refresh when inserting rotated REFRESH_TOKENS fails', async () => {
      const service = createAuthServiceInstance();
      const loginResult = await service.loginCustomer({
        email: 'dimas.aditya@gmail.com',
        password: TEST_DEFAULT_PASSWORD,
      });
      const rt1Hash = sha256Hex(loginResult.refreshToken);

      const baseRunner = mockDataSource.createQueryRunner();
      let saveCalls = 0;
      const failingManager = {
        ...baseRunner.manager,
        getRepository: (entity: unknown) => {
          const repo = baseRunner.manager.getRepository(entity as never);
          if (entity === RefreshTokenEntity) {
            return {
              ...repo,
              save: jest.fn(async (arg: RefreshTokenEntity) => {
                saveCalls += 1;
                if (!arg.tokenId && saveCalls >= 1) {
                  throw new Error('ORA-00001: simulated insert failure');
                }
                return repo.save(arg);
              }),
            };
          }
          return repo;
        },
        save: jest.fn(async (entityOrTarget: unknown, maybeEntity?: unknown) => {
          const target = maybeEntity ?? entityOrTarget;
          if (!(target as { tokenId?: number }).tokenId) {
            throw new Error('ORA-00001: simulated insert failure');
          }
          return baseRunner.manager.save(entityOrTarget as never, maybeEntity as never);
        }),
      };
      const spyRunner = { ...baseRunner, manager: failingManager };
      jest.spyOn(mockDataSource, 'createQueryRunner').mockReturnValueOnce(spyRunner as never);

      await expect(service.refreshTokens(loginResult.refreshToken)).rejects.toThrow();

      expect(spyRunner.rollbackTransaction).toHaveBeenCalledTimes(1);
      expect(spyRunner.commitTransaction).not.toHaveBeenCalled();
      expect(spyRunner.release).toHaveBeenCalledTimes(1);
      expect(authStore.refreshTokens.find((t) => t.tokenHash === rt1Hash)?.isRevoked).toBe(false);
    });
  });

  // =========================================================================
  // Biometric Challenge TTL & Crypto Unit Boundaries
  // =========================================================================
  describe('Biometric challenge TTL & crypto unit tests', () => {
    it('TC-AUTH-70: accepts challenge at 119s and rejects expired challenge at 121s (>120s TTL)', async () => {
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
      jest.setSystemTime(new Date('2026-12-02T10:00:00.000Z'));

      const service = createAuthServiceInstance();
      await service.enrollBiometric(fixtures.dimas.userId, {
        deviceId: 'device-timer-001',
        publicKey: rsaKeyPair.publicKeyBase64,
      });

      const chValid = await service.issueBiometricChallenge(
        fixtures.dimas.userId,
        'device-timer-001'
      );
      expect(chValid.expiresInSeconds).toBe(120);

      jest.advanceTimersByTime(119_000);
      const sigValid = signBiometricChallenge(chValid.challenge, rsaKeyPair.privateKeyPem);
      const verified = await service.verifyBiometricChallengeAndSignature(fixtures.dimas.userId, {
        deviceId: 'device-timer-001',
        challenge: chValid.challenge,
        signature: sigValid,
      });
      expect(verified.verified).toBe(true);

      const chExpired = await service.issueBiometricChallenge(
        fixtures.dimas.userId,
        'device-timer-001'
      );
      const sigExpired = signBiometricChallenge(chExpired.challenge, rsaKeyPair.privateKeyPem);
      jest.advanceTimersByTime(121_000);

      await expect(
        service.verifyBiometricChallengeAndSignature(fixtures.dimas.userId, {
          deviceId: 'device-timer-001',
          challenge: chExpired.challenge,
          signature: sigExpired,
        })
      ).rejects.toMatchObject({ statusCode: 401 });
    });

    it('TC-AUTH-76: BCrypt hashes use unique salts and cost factor >= 10 in lib/crypto.ts', async () => {
      const cryptoLib = loadRequiredModule<CryptoLibContract>('../../lib/crypto');
      const h1 = await cryptoLib.hashPassword(TEST_DEFAULT_PASSWORD);
      const h2 = await cryptoLib.hashPassword(TEST_DEFAULT_PASSWORD);

      expect(h1).not.toBe(h2);
      const costMatch = h1.match(/^\$2[aby]\$(\d{2})\$/);
      expect(costMatch).not.toBeNull();
      expect(Number(costMatch![1])).toBeGreaterThanOrEqual(10);

      expect(await cryptoLib.comparePassword(TEST_DEFAULT_PASSWORD, h1)).toBe(true);
      expect(await cryptoLib.comparePassword('Password123?', h1)).toBe(false);
    });

    it('TC-AUTH-08 (unit): verifies RSA-2048 & ECDSA P-256 signatures and rejects wrong-key signature', async () => {
      const service = createAuthServiceInstance();
      await service.enrollBiometric(fixtures.dimas.userId, {
        deviceId: 'unit-rsa-01',
        publicKey: rsaKeyPair.publicKeyBase64,
      });
      await service.enrollBiometric(fixtures.ratna.userId, {
        deviceId: 'unit-ec-01',
        publicKey: ecKeyPair.publicKeyBase64,
      });

      const chRsa = await service.issueBiometricChallenge(fixtures.dimas.userId, 'unit-rsa-01');
      const sigRsa = signBiometricChallenge(chRsa.challenge, rsaKeyPair.privateKeyPem);
      const okRsa = await service.verifyBiometricChallengeAndSignature(fixtures.dimas.userId, {
        deviceId: 'unit-rsa-01',
        challenge: chRsa.challenge,
        signature: sigRsa,
      });
      expect(okRsa.verified).toBe(true);
      expect(okRsa.biometricAssertionToken).toBeTruthy();

      const chEc = await service.issueBiometricChallenge(fixtures.ratna.userId, 'unit-ec-01');
      const sigEc = signBiometricChallenge(chEc.challenge, ecKeyPair.privateKeyPem);
      const okEc = await service.verifyBiometricChallengeAndSignature(fixtures.ratna.userId, {
        deviceId: 'unit-ec-01',
        challenge: chEc.challenge,
        signature: sigEc,
      });
      expect(okEc.verified).toBe(true);

      const chBad = await service.issueBiometricChallenge(fixtures.dimas.userId, 'unit-rsa-01');
      const badSig = signBiometricChallenge(chBad.challenge, rsaWrongKeyPair.privateKeyPem);
      await expect(
        service.verifyBiometricChallengeAndSignature(fixtures.dimas.userId, {
          deviceId: 'unit-rsa-01',
          challenge: chBad.challenge,
          signature: badSig,
        })
      ).rejects.toMatchObject({ statusCode: 401, code: 'INVALID_BIOMETRIC_SIGNATURE' });
    });
  });

  // =========================================================================
  // Middleware Unit Tests: authenticate & authorize
  // =========================================================================
  describe('Auth Middlewares (authenticate & authorize)', () => {
    function runMiddleware(
      mw: (req: Request, res: Response, next: NextFunction) => unknown,
      req: Partial<Request>
    ): Promise<unknown> {
      return new Promise((resolve) => {
        const next: NextFunction = (err?: unknown) => resolve(err ?? null);
        Promise.resolve(mw(req as Request, {} as Response, next)).catch((err) => resolve(err));
      });
    }

    it('TC-AUTH-47 & TC-AUTH-48 (unit): authenticate flags expired JWT as TOKEN_EXPIRED and rejects alg:none / tampered / refresh tokens', async () => {
      const { authenticate } = loadRequiredModule<{
        authenticate: (req: Request, res: Response, next: NextFunction) => void;
      }>('../../lib/middleware/authenticate');

      const expired = buildAccessJwt(
        { sub: 1, actorType: 'CUSTOMER', cif: 'CIF991001' },
        { expiresIn: -5 }
      );
      const errExpired = await runMiddleware(authenticate, {
        headers: { authorization: `Bearer ${expired}` },
      });
      expect(errExpired).toMatchObject({ statusCode: 401, code: 'TOKEN_EXPIRED' });

      const algNone = buildAlgNoneJwt({ sub: 1, actorType: 'CUSTOMER' });
      const tampered = tamperJwtSignature(
        buildAccessJwt({ sub: 1, actorType: 'CUSTOMER', cif: 'CIF991001' })
      );
      const refreshAsAccess = buildRefreshJwt({ sub: 1, actorType: 'CUSTOMER' });

      for (const tok of [algNone, tampered, refreshAsAccess]) {
        const err = await runMiddleware(authenticate, {
          headers: { authorization: `Bearer ${tok}` },
        });
        expect(err).toMatchObject({ statusCode: 401 });
      }
    });

    it('TC-AUTH-51 to TC-AUTH-58 (unit): requireCustomer & requireAdminRole enforce RBAC matrix and fail closed when req.auth is undefined', async () => {
      const { requireCustomer, requireAdminRole } = loadRequiredModule<{
        requireCustomer: (req: Request, res: Response, next: NextFunction) => void;
        requireAdminRole: (
          ...roles: Array<'ADMIN_OPS' | 'ADMIN_BIZ' | 'SUPER_ADMIN'>
        ) => (req: Request, res: Response, next: NextFunction) => void;
      }>('../../lib/middleware/authorize');

      // TC-AUTH-58: fail closed when req.auth is undefined
      const errNoAuthCust = await runMiddleware(requireCustomer, {});
      expect(errNoAuthCust).toBeTruthy();
      expect([401, 403]).toContain((errNoAuthCust as { statusCode: number }).statusCode);

      const errNoAuthAdm = await runMiddleware(requireAdminRole('ADMIN_OPS'), {});
      expect(errNoAuthAdm).toBeTruthy();
      expect([401, 403]).toContain((errNoAuthAdm as { statusCode: number }).statusCode);

      // TC-AUTH-51: ADMIN_OPS allowed on ops routes
      expect(
        await runMiddleware(requireAdminRole('ADMIN_OPS', 'SUPER_ADMIN'), {
          auth: { sub: 1, actorType: 'ADMIN', role: 'ADMIN_OPS' },
        })
      ).toBeNull();

      // TC-AUTH-53: ADMIN_BIZ allowed on biz routes
      expect(
        await runMiddleware(requireAdminRole('ADMIN_BIZ', 'SUPER_ADMIN'), {
          auth: { sub: 2, actorType: 'ADMIN', role: 'ADMIN_BIZ' },
        })
      ).toBeNull();

      // TC-AUTH-55: SUPER_ADMIN allowed across admin routes
      expect(
        await runMiddleware(requireAdminRole('ADMIN_OPS'), {
          auth: { sub: 3, actorType: 'ADMIN', role: 'SUPER_ADMIN' },
        })
      ).toBeNull();
      expect(
        await runMiddleware(requireAdminRole('ADMIN_BIZ'), {
          auth: { sub: 3, actorType: 'ADMIN', role: 'SUPER_ADMIN' },
        })
      ).toBeNull();

      // TC-AUTH-56: SUPER_ADMIN denied on customer routes
      expect(
        await runMiddleware(requireCustomer, {
          auth: { sub: 3, actorType: 'ADMIN', role: 'SUPER_ADMIN' },
        })
      ).toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });

      // TC-AUTH-57: invalid or missing role claim rejected
      expect(
        await runMiddleware(requireAdminRole('ADMIN_OPS', 'ADMIN_BIZ', 'SUPER_ADMIN'), {
          auth: { sub: 1, actorType: 'ADMIN', role: 'ROOT' as never },
        })
      ).toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });
      expect(
        await runMiddleware(requireAdminRole('ADMIN_OPS', 'ADMIN_BIZ', 'SUPER_ADMIN'), {
          auth: { sub: 1, actorType: 'ADMIN', role: undefined },
        })
      ).toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });
    });

    it('lib/jwt.ts signs and verifies 15m Access JWT and 7d/1d Refresh JWT with distinct secrets', () => {
      const jwtLib = loadRequiredModule<JwtLibContract>('../../lib/jwt');
      const access = jwtLib.signAccessToken({
        sub: 1,
        actorType: 'CUSTOMER',
        cif: 'CIF991001',
      });
      const verifiedAccess = jwtLib.verifyAccessToken(access);
      expect(verifiedAccess.sub).toBe(1);
      expect(verifiedAccess.actorType).toBe('CUSTOMER');
      expect(() => jwtLib.verifyRefreshToken(access)).toThrow();

      const refresh = jwtLib.signRefreshToken({ sub: 1, actorType: 'ADMIN', role: 'ADMIN_OPS' }, 1);
      const verifiedRefresh = jwtLib.verifyRefreshToken(refresh);
      expect(verifiedRefresh.sub).toBe(1);
      expect(() => jwtLib.verifyAccessToken(refresh)).toThrow();
    });
  });

  // =========================================================================
  // Suite 9: DB Constraints, Transformers, Error Handler, Logger & Parity
  // =========================================================================
  describe('Suite 9: DB Constraints, Error Handler, Logger & Automation Parity', () => {
    it('TC-AUTH-74: enforces Exclusive Arc (chk_rt_owner) on REFRESH_TOKENS and maps ORA-02290 cleanly', () => {
      expect(() =>
        authStore.saveRefreshToken({
          userId: 1,
          adminId: 1,
          tokenHash: 'hash_both_set',
          expiresAt: new Date(Date.now() + 3600_000),
          isRevoked: false,
        })
      ).toThrow(/ORA-02290/);

      expect(() =>
        authStore.saveRefreshToken({
          userId: null,
          adminId: null,
          tokenHash: 'hash_both_null',
          expiresAt: new Date(Date.now() + 3600_000),
          isRevoked: false,
        })
      ).toThrow(/ORA-02290/);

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
        Object.assign(new Error('ORA-02290: check constraint (chk_rt_owner) violated'), {
          errorNum: 2290,
        }),
        { requestId: 'req-ora-2290', method: 'POST', originalUrl: '/api/v1/auth/refresh' } as Request,
        mockRes,
        jest.fn()
      );

      expect(statusCalls).toEqual([400]);
      expect(jsonPayloads[0]).toMatchObject({
        success: false,
        error: { code: 'CONSTRAINT_VIOLATION', requestId: 'req-ora-2290' },
      });
    });

    it('TC-AUTH-75: validates entity transformers and Oracle ORA-00001 / unhandled error mapping', () => {
      expect(oracleBooleanTransformer.to(true)).toBe('Y');
      expect(oracleBooleanTransformer.to(false)).toBe('N');
      expect(oracleBooleanTransformer.from('Y')).toBe(true);
      expect(oracleBooleanTransformer.from('N')).toBe(false);

      const bio = new UserBiometricEntity();
      const rt = new RefreshTokenEntity();
      expect(bio).toBeInstanceOf(UserBiometricEntity);
      expect(rt).toBeInstanceOf(RefreshTokenEntity);

      const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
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
        new Error('ORA-12345: SELECT password_hash FROM USERS'),
        { requestId: 'req-500-safe', method: 'POST', originalUrl: '/api/v1/auth/customer/login' } as Request,
        mockRes,
        jest.fn()
      );

      expect(statusCalls).toEqual([500]);
      expect(jsonPayloads[0]).toEqual({
        success: false,
        error: {
          code: 'INTERNAL_SERVER_ERROR',
          message: 'An unexpected internal error occurred',
          requestId: 'req-500-safe',
        },
      });
      expect(errSpy).toHaveBeenCalled();
    });

    it('TC-AUTH-78: redacts auth secrets in logger.ts (including GAP-AUTH-08 biometric fields)', () => {
      const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);

      logger.error('Auth failure diagnostic', {
        password: 'SecretPassword123!',
        passwordHash: '$2a$10$secret',
        accessToken: 'eyJ.access.token',
        refreshToken: 'eyJ.refresh.token',
        biometricSignature: 'bio-sig-secret',
        publicKey: 'MIIBIjANBgkqhkiG9w0B',
        Authorization: 'Bearer eyJ.secret',
        tokenHash: 'sha256-secret-hash',
        signature: 'raw-biometric-signature',
        biometricAssertionToken: 'assertion-jwt-secret',
        challenge: 'random-32-byte-challenge-nonce',
      });

      expect(errSpy).toHaveBeenCalledTimes(1);
      const loggedJson = JSON.parse(String(errSpy.mock.calls[0][0]));
      expect(loggedJson.meta).toEqual({
        password: '[REDACTED]',
        passwordHash: '[REDACTED]',
        accessToken: '[REDACTED]',
        refreshToken: '[REDACTED]',
        biometricSignature: '[REDACTED]',
        publicKey: '[REDACTED]',
        Authorization: '[REDACTED]',
        tokenHash: '[REDACTED]',
        signature: '[REDACTED]',
        biometricAssertionToken: '[REDACTED]',
        challenge: '[REDACTED]',
      });
    });

    it('TC-AUTH-81: confirms test/setup.ts deterministic environment guards', () => {
      expect(process.env.NODE_ENV).toBe('test');
      expect(process.env.SCHEDULER_ENABLED).toBe('false');
      expect(process.env.DIRECT_API_MOCK_MODE).toBe('true');
      expect(process.env.TZ).toBe('Asia/Jakarta');
    });

    it('TC-AUTH-82: validates Postman Collection v2.1 & environment parity for Auth folder', () => {
      const collectionPath = path.resolve(
        __dirname,
        '../../postman/wondr-subsync.postman_collection.json'
      );
      const envPath = path.resolve(
        __dirname,
        '../../postman/wondr-subsync.postman_environment.json'
      );

      const collection = JSON.parse(fs.readFileSync(collectionPath, 'utf8'));
      const env = JSON.parse(fs.readFileSync(envPath, 'utf8'));

      expect(collection.info.schema).toContain('v2.1.0');
      const authFolder = collection.item.find(
        (folder: { name: string }) => folder.name === 'Auth'
      );
      expect(authFolder).toBeDefined();
      expect(authFolder.item).toHaveLength(10);

      const serializedCollection = JSON.stringify(authFolder);
      expect(serializedCollection).not.toContain('Password123!');
      expect(serializedCollection).not.toContain(TEST_JWT_ACCESS_SECRET);

      const envKeys = (env.values as Array<{ key: string }>).map((v) => v.key);
      expect(envKeys).toEqual(
        expect.arrayContaining([
          'baseUrl',
          'customerAccessToken',
          'customerRefreshToken',
          'adminAccessToken',
          'adminRefreshToken',
          'deviceId',
        ])
      );
    });
  });
});
