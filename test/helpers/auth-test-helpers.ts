import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { DataSource, EntityManager, EntityTarget, ObjectLiteral, QueryRunner } from 'typeorm';
import {
  AdminRole,
  AdminStatus,
  AdminUserEntity,
  RefreshTokenEntity,
  UserBiometricEntity,
  UserEntity,
  UserStatus,
} from '../../src/auth/auth.model';
import { NotificationPreferenceEntity } from '../../src/notifications/notifications.model';

export const TEST_JWT_ACCESS_SECRET = 'test-access-secret-key-minimum-32-chars!!';
export const TEST_JWT_REFRESH_SECRET = 'test-refresh-secret-key-minimum-32-chars!';
export const TEST_DEFAULT_PASSWORD = 'Password123!';

export function ensureTestAuthEnv(): void {
  process.env.NODE_ENV = 'test';
  process.env.SCHEDULER_ENABLED = 'false';
  process.env.DIRECT_API_MOCK_MODE = 'true';
  process.env.TZ = 'Asia/Jakarta';
  process.env.JWT_ACCESS_SECRET = TEST_JWT_ACCESS_SECRET;
  process.env.JWT_REFRESH_SECRET = TEST_JWT_REFRESH_SECRET;
  process.env.JWT_ACCESS_EXPIRES_IN = '15m';
  process.env.JWT_CUSTOMER_REFRESH_DAYS = '7';
  process.env.JWT_ADMIN_REFRESH_DAYS = '1';
  process.env.ALLOWED_ORIGINS = 'http://localhost:5173,http://localhost:3001';
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export interface GeneratedKeyPair {
  publicKeyBase64: string;
  publicKeyPem: string;
  privateKeyPem: string;
}

/**
 * Generates an ephemeral RSA-2048 SPKI keypair for biometric enrollment & challenge signing.
 */
export function generateRsaKeyPair(): GeneratedKeyPair {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const pubKeyObj = crypto.createPublicKey({ key: publicKey, format: 'der', type: 'spki' });
  return {
    publicKeyBase64: publicKey.toString('base64'),
    publicKeyPem: pubKeyObj.export({ type: 'spki', format: 'pem' }).toString(),
    privateKeyPem: privateKey,
  };
}

/**
 * Generates an ephemeral ECDSA P-256 (prime256v1) SPKI keypair for biometric enrollment & signing.
 */
export function generateEcKeyPair(): GeneratedKeyPair {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const pubKeyObj = crypto.createPublicKey({ key: publicKey, format: 'der', type: 'spki' });
  return {
    publicKeyBase64: publicKey.toString('base64'),
    publicKeyPem: pubKeyObj.export({ type: 'spki', format: 'pem' }).toString(),
    privateKeyPem: privateKey,
  };
}

/**
 * Signs a biometric challenge nonce using SHA-256 and returns Base64 signature.
 */
export function signBiometricChallenge(challenge: string, privateKeyPem: string): string {
  return crypto.sign('sha256', Buffer.from(challenge, 'utf8'), privateKeyPem).toString('base64');
}

/**
 * Builds a signed Access JWT for unit/integration testing (supports custom expiry & overrides).
 */
export function buildAccessJwt(
  payload: {
    sub: number;
    actorType: 'CUSTOMER' | 'ADMIN';
    cif?: string;
    role?: string;
    jti?: string;
  },
  options?: { expiresIn?: string | number; secret?: string }
): string {
  return jwt.sign(
    {
      ...payload,
      jti: payload.jti ?? crypto.randomUUID(),
    },
    options?.secret ?? TEST_JWT_ACCESS_SECRET,
    { expiresIn: options?.expiresIn ?? '15m' } as jwt.SignOptions
  );
}

/**
 * Builds a signed Refresh JWT for unit/integration testing.
 */
export function buildRefreshJwt(
  payload: {
    sub: number;
    actorType: 'CUSTOMER' | 'ADMIN';
    role?: AdminRole;
    cif?: string;
    jti?: string;
  },
  options?: { expiresIn?: string | number; secret?: string }
): string {
  return jwt.sign(
    {
      ...payload,
      jti: payload.jti ?? crypto.randomUUID(),
    },
    options?.secret ?? TEST_JWT_REFRESH_SECRET,
    { expiresIn: options?.expiresIn ?? '7d' } as jwt.SignOptions
  );
}

/**
 * Builds an unsigned `alg: none` forged JWT to test signature enforcement.
 */
export function buildAlgNoneJwt(payload: Record<string, unknown>): string {
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${headerB64}.${payloadB64}.`;
}

/**
 * Corrupts the signature segment of a JWT without modifying header or payload.
 */
export function tamperJwtSignature(token: string): string {
  const parts = token.split('.');
  if (parts.length !== 3) {
    return `${token}tampered`;
  }
  const sig = parts[2];
  const flipped = (sig[0] === 'A' ? 'B' : 'A') + (sig[1] === 'C' ? 'D' : 'C') + sig.slice(2);
  return `${parts[0]}.${parts[1]}.${flipped}`;
}

function makeOracleError(errorNum: number, message: string): Error & { errorNum: number } {
  const err = new Error(`ORA-${String(errorNum).padStart(5, '0')}: ${message}`) as Error & {
    errorNum: number;
  };
  err.errorNum = errorNum;
  return err;
}

interface StoreSnapshot {
  users: UserEntity[];
  admins: AdminUserEntity[];
  biometrics: UserBiometricEntity[];
  refreshTokens: RefreshTokenEntity[];
  notificationPreferences: NotificationPreferenceEntity[];
  seq: { userId: number; adminId: number; biometricId: number; tokenId: number; prefId: number };
}

/**
 * Deterministic in-memory store mirroring Oracle 23ai constraints for Auth entities.
 */
export class InMemoryAuthStore {
  public users: UserEntity[] = [];
  public admins: AdminUserEntity[] = [];
  public biometrics: UserBiometricEntity[] = [];
  public refreshTokens: RefreshTokenEntity[] = [];
  public notificationPreferences: NotificationPreferenceEntity[] = [];
  public seq = {
    userId: 1,
    adminId: 1,
    biometricId: 1,
    tokenId: 1,
    prefId: 1,
  };

  reset(): void {
    this.users = [];
    this.admins = [];
    this.biometrics = [];
    this.refreshTokens = [];
    this.notificationPreferences = [];
    this.seq = { userId: 1, adminId: 1, biometricId: 1, tokenId: 1, prefId: 1 };
  }

  snapshot(): StoreSnapshot {
    return {
      users: this.users.map((u) => ({ ...u })),
      admins: this.admins.map((a) => ({ ...a })),
      biometrics: this.biometrics.map((b) => ({ ...b })),
      refreshTokens: this.refreshTokens.map((t) => ({ ...t })),
      notificationPreferences: this.notificationPreferences.map((n) => ({ ...n })),
      seq: { ...this.seq },
    };
  }

  restore(snap: StoreSnapshot): void {
    this.users = snap.users.map((u) => ({ ...u }));
    this.admins = snap.admins.map((a) => ({ ...a }));
    this.biometrics = snap.biometrics.map((b) => ({ ...b }));
    this.refreshTokens = snap.refreshTokens.map((t) => ({ ...t }));
    this.notificationPreferences = snap.notificationPreferences.map((n) => ({ ...n }));
    this.seq = { ...snap.seq };
  }

  seedDefaults(): {
    dimas: UserEntity;
    ratna: UserEntity;
    suspendedUser: UserEntity;
    budi: AdminUserEntity;
    sari: AdminUserEntity;
    superAdmin: AdminUserEntity;
    suspendedAdmin: AdminUserEntity;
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
    const suspendedUser = this.insertUser({
      cifNumber: 'CIF991099',
      email: 'suspended.user@gmail.com',
      passwordHash,
      fullName: 'Suspended Customer',
      phoneNumber: '081200000099',
      status: 'SUSPENDED',
    });

    this.insertNotifPref({ userId: dimas.userId, daysBefore: 3 });
    this.insertNotifPref({ userId: ratna.userId, daysBefore: 2 });

    const budi = this.insertAdmin({
      username: 'budi.ops',
      email: 'budi.ops@bni.co.id',
      passwordHash,
      fullName: 'Budi Hartanto',
      role: 'ADMIN_OPS',
      status: 'ACTIVE',
    });
    const sari = this.insertAdmin({
      username: 'sari.biz',
      email: 'sari.biz@bni.co.id',
      passwordHash,
      fullName: 'Sari Kusuma',
      role: 'ADMIN_BIZ',
      status: 'ACTIVE',
    });
    const superAdmin = this.insertAdmin({
      username: 'super.admin',
      email: 'super.admin@bni.co.id',
      passwordHash,
      fullName: 'Super Admin',
      role: 'SUPER_ADMIN',
      status: 'ACTIVE',
    });
    const suspendedAdmin = this.insertAdmin({
      username: 'suspended.ops',
      email: 'suspended.ops@bni.co.id',
      passwordHash,
      fullName: 'Suspended Ops',
      role: 'ADMIN_OPS',
      status: 'SUSPENDED',
    });

    return { dimas, ratna, suspendedUser, budi, sari, superAdmin, suspendedAdmin };
  }

  insertUser(input: Partial<UserEntity>): UserEntity {
    const status = (input.status ?? 'ACTIVE') as UserStatus;
    if (status !== 'ACTIVE' && status !== 'SUSPENDED') {
      throw makeOracleError(2290, 'check constraint (chk_users_status) violated');
    }
    if (this.users.some((u) => u.email === input.email || u.cifNumber === input.cifNumber)) {
      throw makeOracleError(1, 'unique constraint violated on USERS');
    }
    const entity = Object.assign(new UserEntity(), {
      userId: input.userId ?? this.seq.userId++,
      cifNumber: input.cifNumber!,
      email: input.email!,
      passwordHash: input.passwordHash!,
      fullName: input.fullName!,
      phoneNumber: input.phoneNumber!,
      status,
      createdAt: input.createdAt ?? new Date(),
    });
    this.users.push(entity);
    return entity;
  }

  insertAdmin(input: Partial<AdminUserEntity>): AdminUserEntity {
    const role = input.role as AdminRole;
    const status = (input.status ?? 'ACTIVE') as AdminStatus;
    if (!['ADMIN_OPS', 'ADMIN_BIZ', 'SUPER_ADMIN'].includes(role)) {
      throw makeOracleError(2290, 'check constraint (chk_admin_role) violated');
    }
    if (status !== 'ACTIVE' && status !== 'SUSPENDED') {
      throw makeOracleError(2290, 'check constraint (chk_admin_status) violated');
    }
    if (this.admins.some((a) => a.username === input.username || a.email === input.email)) {
      throw makeOracleError(1, 'unique constraint violated on ADMIN_USERS');
    }
    const entity = Object.assign(new AdminUserEntity(), {
      adminId: input.adminId ?? this.seq.adminId++,
      username: input.username!,
      email: input.email!,
      passwordHash: input.passwordHash!,
      fullName: input.fullName!,
      role,
      status,
      createdAt: input.createdAt ?? new Date(),
    });
    this.admins.push(entity);
    return entity;
  }

  insertNotifPref(input: Partial<NotificationPreferenceEntity>): NotificationPreferenceEntity {
    if (this.notificationPreferences.some((p) => p.userId === input.userId)) {
      throw makeOracleError(1, 'unique constraint violated on NOTIFICATION_PREFERENCES.USER_ID');
    }
    const entity = Object.assign(new NotificationPreferenceEntity(), {
      prefId: input.prefId ?? this.seq.prefId++,
      userId: input.userId!,
      daysBefore: input.daysBefore ?? 3,
      isEnabled: input.isEnabled ?? true,
      alertOnPriceHike: input.alertOnPriceHike ?? true,
      updatedAt: input.updatedAt ?? new Date(),
    });
    this.notificationPreferences.push(entity);
    return entity;
  }

  saveRefreshToken(input: Partial<RefreshTokenEntity>): RefreshTokenEntity {
    const hasUser = input.userId !== null && input.userId !== undefined;
    const hasAdmin = input.adminId !== null && input.adminId !== undefined;
    if ((hasUser && hasAdmin) || (!hasUser && !hasAdmin)) {
      throw makeOracleError(2290, 'check constraint (chk_rt_owner) violated');
    }
    if (input.tokenId) {
      const idx = this.refreshTokens.findIndex((t) => t.tokenId === input.tokenId);
      if (idx >= 0) {
        const updated = Object.assign(this.refreshTokens[idx], input);
        this.refreshTokens[idx] = updated;
        return updated;
      }
    }
    if (this.refreshTokens.some((t) => t.tokenHash === input.tokenHash)) {
      throw makeOracleError(1, 'unique constraint violated on REFRESH_TOKENS.TOKEN_HASH');
    }
    const entity = Object.assign(new RefreshTokenEntity(), {
      tokenId: input.tokenId ?? this.seq.tokenId++,
      userId: input.userId ?? null,
      adminId: input.adminId ?? null,
      tokenHash: input.tokenHash!,
      deviceInfo: input.deviceInfo ?? null,
      expiresAt: input.expiresAt!,
      isRevoked: input.isRevoked ?? false,
      createdAt: input.createdAt ?? new Date(),
    });
    this.refreshTokens.push(entity);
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
    if (
      this.biometrics.some((b) => b.userId === input.userId && b.deviceId === input.deviceId)
    ) {
      throw makeOracleError(1, 'unique constraint (uq_user_device) violated on USER_BIOMETRICS');
    }
    const entity = Object.assign(new UserBiometricEntity(), {
      biometricId: input.biometricId ?? this.seq.biometricId++,
      userId: input.userId!,
      deviceId: input.deviceId!,
      publicKey: input.publicKey!,
      isActive: input.isActive ?? true,
      createdAt: input.createdAt ?? new Date(),
      lastUsedAt: input.lastUsedAt ?? null,
    });
    this.biometrics.push(entity);
    return entity;
  }
}

function matchesWhere<T extends Record<string, unknown>>(row: T, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (expected === undefined) {
      return true;
    }
    if ((expected as { type?: string } | null)?.type === 'isNull') {
      return row[key] === null || row[key] === undefined;
    }
    return row[key] === expected;
  });
}

function createInMemoryRepo<T extends ObjectLiteral>(
  entityClass: EntityTarget<T>,
  store: InMemoryAuthStore
) {
  const getCollection = (): T[] => {
    if (entityClass === UserEntity) return store.users as unknown as T[];
    if (entityClass === AdminUserEntity) return store.admins as unknown as T[];
    if (entityClass === UserBiometricEntity) return store.biometrics as unknown as T[];
    if (entityClass === RefreshTokenEntity) return store.refreshTokens as unknown as T[];
    if (entityClass === NotificationPreferenceEntity)
      return store.notificationPreferences as unknown as T[];
    return [];
  };

  return {
    create(data: Partial<T>): T {
      return { ...(data as Record<string, unknown>) } as T;
    },
    async findOne(options: { where?: Record<string, unknown> | Record<string, unknown>[] }): Promise<T | null> {
      const rows = getCollection();
      if (!options?.where) return rows[0] ?? null;
      const clauses = Array.isArray(options.where) ? options.where : [options.where];
      return (
        rows.find((row) =>
          clauses.some((clause) => matchesWhere(row as Record<string, unknown>, clause))
        ) ?? null
      );
    },
    async findOneBy(where: Record<string, unknown>): Promise<T | null> {
      const rows = getCollection();
      return rows.find((row) => matchesWhere(row as Record<string, unknown>, where)) ?? null;
    },
    async find(options?: { where?: Record<string, unknown> }): Promise<T[]> {
      const rows = getCollection();
      if (!options?.where) return [...rows];
      return rows.filter((row) => matchesWhere(row as Record<string, unknown>, options.where!));
    },
    async save(entity: Partial<T>): Promise<T> {
      if (entityClass === UserEntity) {
        const existing = (entity as Partial<UserEntity>).userId
          ? store.users.find((u) => u.userId === (entity as Partial<UserEntity>).userId)
          : undefined;
        if (existing) {
          return Object.assign(existing, entity) as unknown as T;
        }
        return store.insertUser(entity as Partial<UserEntity>) as unknown as T;
      }
      if (entityClass === AdminUserEntity) {
        const existing = (entity as Partial<AdminUserEntity>).adminId
          ? store.admins.find((a) => a.adminId === (entity as Partial<AdminUserEntity>).adminId)
          : undefined;
        if (existing) {
          return Object.assign(existing, entity) as unknown as T;
        }
        return store.insertAdmin(entity as Partial<AdminUserEntity>) as unknown as T;
      }
      if (entityClass === NotificationPreferenceEntity) {
        return store.insertNotifPref(entity as Partial<NotificationPreferenceEntity>) as unknown as T;
      }
      if (entityClass === RefreshTokenEntity) {
        return store.saveRefreshToken(entity as Partial<RefreshTokenEntity>) as unknown as T;
      }
      if (entityClass === UserBiometricEntity) {
        return store.saveBiometric(entity as Partial<UserBiometricEntity>) as unknown as T;
      }
      return entity as T;
    },
    async update(criteria: Record<string, unknown>, partial: Partial<T>): Promise<{ affected: number }> {
      const rows = getCollection();
      let affected = 0;
      for (const row of rows) {
        if (matchesWhere(row as Record<string, unknown>, criteria)) {
          Object.assign(row, partial);
          affected += 1;
        }
      }
      return { affected };
    },
    async delete(criteria: Record<string, unknown>): Promise<{ affected: number }> {
      const rows = getCollection();
      const before = rows.length;
      const kept = rows.filter((row) => !matchesWhere(row as Record<string, unknown>, criteria));
      rows.splice(0, rows.length, ...kept);
      return { affected: before - rows.length };
    },
    async count(options?: { where?: Record<string, unknown> }): Promise<number> {
      const rows = getCollection();
      if (!options?.where) return rows.length;
      return rows.filter((row) => matchesWhere(row as Record<string, unknown>, options.where!)).length;
    },
    createQueryBuilder() {
      const state: {
        wherePredicates: Array<(row: Record<string, unknown>) => boolean>;
        lockMode?: string;
      } = { wherePredicates: [] };

      const builder = {
        setLock(mode: string) {
          state.lockMode = mode;
          return builder;
        },
        where(clause: string, params?: Record<string, unknown>) {
          if (params) {
            state.wherePredicates.push((row) =>
              Object.entries(params).every(([k, v]) => {
                if (clause.includes(`.${k}`) || clause.includes(k)) {
                  return row[k] === v;
                }
                return true;
              })
            );
          }
          return builder;
        },
        andWhere(clause: string, params?: Record<string, unknown>) {
          return builder.where(clause, params);
        },
        async getOne(): Promise<T | null> {
          const rows = getCollection();
          return (
            rows.find((r) => state.wherePredicates.every((fn) => fn(r as Record<string, unknown>))) ??
            null
          );
        },
        async getMany(): Promise<T[]> {
          const rows = getCollection();
          return rows.filter((r) =>
            state.wherePredicates.every((fn) => fn(r as Record<string, unknown>))
          );
        },
      };
      return builder;
    },
  };
}

/**
 * Creates a mocked TypeORM DataSource & QueryRunner backed by InMemoryAuthStore.
 */
export function createMockDataSource(store: InMemoryAuthStore): DataSource {
  const manager = {
    getRepository: <T extends ObjectLiteral>(entity: EntityTarget<T>) =>
      createInMemoryRepo(entity, store),
    save: async <T extends ObjectLiteral>(entityOrTarget: EntityTarget<T> | T, maybeEntity?: T) => {
      if (typeof entityOrTarget === 'function') {
        return createInMemoryRepo(entityOrTarget, store).save(maybeEntity as Partial<T>);
      }
      const ctor = (entityOrTarget as ObjectLiteral).constructor as EntityTarget<T>;
      return createInMemoryRepo(ctor, store).save(entityOrTarget as Partial<T>);
    },
    findOne: async <T extends ObjectLiteral>(entity: EntityTarget<T>, options: { where?: Record<string, unknown> }) =>
      createInMemoryRepo(entity, store).findOne(options),
  } as unknown as EntityManager;

  const createQueryRunner = (): QueryRunner => {
    let txSnapshot: StoreSnapshot | null = null;
    let active = false;
    return {
      manager,
      isTransactionActive: false,
      connect: jest.fn(async () => undefined),
      startTransaction: jest.fn(async () => {
        txSnapshot = store.snapshot();
        active = true;
      }),
      commitTransaction: jest.fn(async () => {
        txSnapshot = null;
        active = false;
      }),
      rollbackTransaction: jest.fn(async () => {
        if (active && txSnapshot) {
          store.restore(txSnapshot);
        }
        txSnapshot = null;
        active = false;
      }),
      release: jest.fn(async () => {
        active = false;
      }),
    } as unknown as QueryRunner;
  };

  return {
    isInitialized: true,
    options: { type: 'oracle', synchronize: false },
    getRepository: <T extends ObjectLiteral>(entity: EntityTarget<T>) =>
      createInMemoryRepo(entity, store),
    createQueryRunner,
    transaction: async <R>(cb: (em: EntityManager) => Promise<R>): Promise<R> => {
      const snap = store.snapshot();
      try {
        return await cb(manager);
      } catch (err) {
        store.restore(snap);
        throw err;
      }
    },
    query: jest.fn(async () => [{ OK: 1 }]),
  } as unknown as DataSource;
}
