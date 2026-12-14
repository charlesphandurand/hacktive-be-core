import { Request } from 'express';
import { IsNull } from 'typeorm';
import { AppDataSource } from '../../db/data-source';
import {
  comparePassword,
  consumeBiometricChallenge,
  hashPassword,
  invalidateChallengesForDevice,
  issueBiometricChallenge as generateChallengeNonce,
  normalizePublicKeyToSpkiBase64,
  sha256,
  verifyBiometricSignature,
} from '../../lib/crypto';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '../../lib/errors';
import {
  signAccessToken,
  signBiometricAssertionToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../../lib/jwt';
import { NotificationPreferenceEntity } from '../notifications/notifications.model';
import {
  AdminLoginDTO,
  AdminUserEntity,
  BiometricEnrollDTO,
  BiometricVerifyDTO,
  CustomerLoginDTO,
  CustomerRegisterDTO,
  RefreshTokenEntity,
  SafeAdminDTO,
  SafeCustomerDTO,
  UserBiometricEntity,
  UserEntity,
} from './auth.model';

const ACCESS_EXPIRES_SECONDS = 900;

function getCustomerRefreshDays(): number {
  return Number(process.env.JWT_CUSTOMER_REFRESH_DAYS || 7);
}

function getAdminRefreshDays(): number {
  return Number(process.env.JWT_ADMIN_REFRESH_DAYS || 1);
}

function daysFromNow(days: number): Date {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
}

function toSafeCustomer(user: UserEntity): SafeCustomerDTO {
  return {
    userId: user.userId,
    cifNumber: user.cifNumber,
    email: user.email,
    fullName: user.fullName,
    phoneNumber: user.phoneNumber,
    status: user.status,
  };
}

function toSafeAdmin(admin: AdminUserEntity): SafeAdminDTO {
  return {
    adminId: admin.adminId,
    username: admin.username,
    email: admin.email,
    fullName: admin.fullName,
    role: admin.role,
    status: admin.status,
  };
}

export class AuthService {
  async registerCustomer(dto: CustomerRegisterDTO): Promise<{ user: SafeCustomerDTO }> {
    const normalizedEmail = dto.email.trim().toLowerCase();
    const userRepo = AppDataSource.getRepository(UserEntity);

    const existingEmail = await userRepo.findOne({ where: { email: normalizedEmail } });
    if (existingEmail) {
      throw new ConflictError('EMAIL_ALREADY_EXISTS', 'Email is already registered');
    }

    const existingCif = await userRepo.findOne({ where: { cifNumber: dto.cifNumber } });
    if (existingCif) {
      throw new ConflictError('CIF_ALREADY_EXISTS', 'CIF number is already registered');
    }

    const passwordHash = await hashPassword(dto.password);

    const queryRunner = AppDataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const txUserRepo = queryRunner.manager.getRepository(UserEntity);
      const txNotifRepo = queryRunner.manager.getRepository(NotificationPreferenceEntity);

      const savedUser = await txUserRepo.save(
        txUserRepo.create({
          cifNumber: dto.cifNumber,
          email: normalizedEmail,
          passwordHash,
          fullName: dto.fullName,
          phoneNumber: dto.phoneNumber,
          status: 'ACTIVE',
        })
      );

      await txNotifRepo.save(
        txNotifRepo.create({
          userId: savedUser.userId,
          daysBefore: 3,
          isEnabled: true,
          alertOnPriceHike: true,
        })
      );

      await queryRunner.commitTransaction();
      return { user: toSafeCustomer(savedUser) };
    } catch (err) {
      await queryRunner.rollbackTransaction();
      throw err;
    } finally {
      await queryRunner.release();
    }
  }

  async loginCustomer(dto: CustomerLoginDTO): Promise<{
    accessToken: string;
    refreshToken: string;
    expiresInSeconds: number;
    actorType: 'CUSTOMER';
    user: SafeCustomerDTO;
  }> {
    const normalizedEmail = dto.email.trim().toLowerCase();
    const userRepo = AppDataSource.getRepository(UserEntity);
    const rtRepo = AppDataSource.getRepository(RefreshTokenEntity);

    const user = await userRepo.findOne({ where: { email: normalizedEmail } });
    if (!user) {
      throw new UnauthorizedError('INVALID_CREDENTIALS', 'Invalid email or password');
    }

    const passwordMatches = await comparePassword(dto.password, user.passwordHash);
    if (!passwordMatches) {
      throw new UnauthorizedError('INVALID_CREDENTIALS', 'Invalid email or password');
    }

    if (user.status === 'SUSPENDED') {
      throw new ForbiddenError('ACCOUNT_SUSPENDED', 'Customer account is suspended');
    }

    const refreshDays = getCustomerRefreshDays();
    const accessToken = signAccessToken({
      sub: user.userId,
      actorType: 'CUSTOMER',
      cif: user.cifNumber,
    });
    const refreshToken = signRefreshToken(
      {
        sub: user.userId,
        actorType: 'CUSTOMER',
        cif: user.cifNumber,
      },
      refreshDays
    );

    await rtRepo.save(
      rtRepo.create({
        userId: user.userId,
        adminId: null,
        tokenHash: sha256(refreshToken),
        deviceInfo: dto.deviceInfo ?? null,
        expiresAt: daysFromNow(refreshDays),
        isRevoked: false,
      })
    );

    return {
      accessToken,
      refreshToken,
      expiresInSeconds: ACCESS_EXPIRES_SECONDS,
      actorType: 'CUSTOMER',
      user: toSafeCustomer(user),
    };
  }

  async loginAdmin(dto: AdminLoginDTO): Promise<{
    accessToken: string;
    refreshToken: string;
    expiresInSeconds: number;
    actorType: 'ADMIN';
    admin: SafeAdminDTO;
  }> {
    const adminRepo = AppDataSource.getRepository(AdminUserEntity);
    const rtRepo = AppDataSource.getRepository(RefreshTokenEntity);

    const admin = await adminRepo.findOne({ where: { username: dto.username } });
    if (!admin) {
      throw new UnauthorizedError('INVALID_CREDENTIALS', 'Invalid username or password');
    }

    const passwordMatches = await comparePassword(dto.password, admin.passwordHash);
    if (!passwordMatches) {
      throw new UnauthorizedError('INVALID_CREDENTIALS', 'Invalid username or password');
    }

    if (admin.status === 'SUSPENDED') {
      throw new ForbiddenError('ACCOUNT_SUSPENDED', 'Admin account is suspended');
    }

    const refreshDays = getAdminRefreshDays();
    const accessToken = signAccessToken({
      sub: admin.adminId,
      actorType: 'ADMIN',
      role: admin.role,
    });
    const refreshToken = signRefreshToken(
      {
        sub: admin.adminId,
        actorType: 'ADMIN',
        role: admin.role,
      },
      refreshDays
    );

    await rtRepo.save(
      rtRepo.create({
        userId: null,
        adminId: admin.adminId,
        tokenHash: sha256(refreshToken),
        deviceInfo: dto.deviceInfo ?? null,
        expiresAt: daysFromNow(refreshDays),
        isRevoked: false,
      })
    );

    return {
      accessToken,
      refreshToken,
      expiresInSeconds: ACCESS_EXPIRES_SECONDS,
      actorType: 'ADMIN',
      admin: toSafeAdmin(admin),
    };
  }

  async refreshTokens(refreshToken: string): Promise<{
    accessToken: string;
    refreshToken: string;
    expiresInSeconds: number;
    actorType: 'CUSTOMER' | 'ADMIN';
  }> {
    const decoded = verifyRefreshToken(refreshToken);
    const tokenHash = sha256(refreshToken);
    const rtRepo = AppDataSource.getRepository(RefreshTokenEntity);

    const existing = await rtRepo.findOne({ where: { tokenHash } });
    if (!existing) {
      throw new UnauthorizedError('TOKEN_NOT_FOUND', 'Refresh token session not found');
    }

    if (existing.isRevoked) {
      // Reuse of a revoked token = likely theft: revoke the whole family (same owner + device) so the thief's rotated token dies too.
      await rtRepo.update(
        { userId: existing.userId ?? IsNull(), adminId: existing.adminId ?? IsNull(), deviceInfo: existing.deviceInfo ?? IsNull(), isRevoked: false },
        { isRevoked: true }
      );
      throw new UnauthorizedError('TOKEN_REVOKED', 'Refresh token has been revoked');
    }

    if (existing.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedError('TOKEN_EXPIRED', 'Refresh token has expired');
    }

    const queryRunner = AppDataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const txRtRepo = queryRunner.manager.getRepository(RefreshTokenEntity);
      const txUserRepo = queryRunner.manager.getRepository(UserEntity);
      const txAdminRepo = queryRunner.manager.getRepository(AdminUserEntity);

      // Atomic revoke check prevents concurrent double-refresh race conditions
      const updateResult = await txRtRepo.update(
        { tokenId: existing.tokenId, isRevoked: false },
        { isRevoked: true }
      );
      if (!updateResult.affected) {
        throw new UnauthorizedError('TOKEN_REVOKED', 'Refresh token has already been rotated');
      }

      if (existing.userId !== null && existing.userId !== undefined) {
        const user = await txUserRepo.findOne({ where: { userId: existing.userId } });
        if (!user) {
          throw new UnauthorizedError('TOKEN_NOT_FOUND', 'Session owner not found');
        }
        if (user.status === 'SUSPENDED') {
          throw new ForbiddenError('ACCOUNT_SUSPENDED', 'Customer account is suspended');
        }

        const refreshDays = getCustomerRefreshDays();
        const newAccess = signAccessToken({
          sub: user.userId,
          actorType: 'CUSTOMER',
          cif: user.cifNumber,
        });
        const newRefresh = signRefreshToken(
          {
            sub: user.userId,
            actorType: 'CUSTOMER',
            cif: user.cifNumber,
          },
          refreshDays
        );

        await txRtRepo.save(
          txRtRepo.create({
            userId: user.userId,
            adminId: null,
            tokenHash: sha256(newRefresh),
            deviceInfo: existing.deviceInfo,
            expiresAt: daysFromNow(refreshDays),
            isRevoked: false,
          })
        );

        await queryRunner.commitTransaction();
        return {
          accessToken: newAccess,
          refreshToken: newRefresh,
          expiresInSeconds: ACCESS_EXPIRES_SECONDS,
          actorType: 'CUSTOMER',
        };
      }

      const adminId = existing.adminId ?? (decoded.sub as number);
      const admin = await txAdminRepo.findOne({ where: { adminId } });
      if (!admin) {
        throw new UnauthorizedError('TOKEN_NOT_FOUND', 'Session owner not found');
      }
      if (admin.status === 'SUSPENDED') {
        throw new ForbiddenError('ACCOUNT_SUSPENDED', 'Admin account is suspended');
      }

      const refreshDays = getAdminRefreshDays();
      const newAccess = signAccessToken({
        sub: admin.adminId,
        actorType: 'ADMIN',
        role: admin.role,
      });
      const newRefresh = signRefreshToken(
        {
          sub: admin.adminId,
          actorType: 'ADMIN',
          role: admin.role,
        },
        refreshDays
      );

      await txRtRepo.save(
        txRtRepo.create({
          userId: null,
          adminId: admin.adminId,
          tokenHash: sha256(newRefresh),
          deviceInfo: existing.deviceInfo,
          expiresAt: daysFromNow(refreshDays),
          isRevoked: false,
        })
      );

      await queryRunner.commitTransaction();
      return {
        accessToken: newAccess,
        refreshToken: newRefresh,
        expiresInSeconds: ACCESS_EXPIRES_SECONDS,
        actorType: 'ADMIN',
      };
    } catch (err) {
      await queryRunner.rollbackTransaction();
      throw err;
    } finally {
      await queryRunner.release();
    }
  }

  async logout(refreshToken: string, callerAuth?: Request['auth']): Promise<{ revoked: boolean }> {
    const tokenHash = sha256(refreshToken);
    const rtRepo = AppDataSource.getRepository(RefreshTokenEntity);

    const existing = await rtRepo.findOne({ where: { tokenHash } });
    if (!existing) {
      return { revoked: true };
    }

    if (callerAuth) {
      const ownsToken =
        (callerAuth.actorType === 'CUSTOMER' && existing.userId === callerAuth.sub) ||
        (callerAuth.actorType === 'ADMIN' && existing.adminId === callerAuth.sub);
      if (!ownsToken) {
        throw new ForbiddenError('FORBIDDEN', 'Cannot revoke another user session');
      }
    }

    if (!existing.isRevoked) {
      existing.isRevoked = true;
      await rtRepo.save(existing);
    }

    return { revoked: true };
  }

  async getMe(
    auth: NonNullable<Request['auth']>
  ): Promise<
    | { actorType: 'CUSTOMER'; user: SafeCustomerDTO }
    | { actorType: 'ADMIN'; admin: SafeAdminDTO }
  > {
    if (auth.actorType === 'CUSTOMER') {
      const userRepo = AppDataSource.getRepository(UserEntity);
      const user = await userRepo.findOne({ where: { userId: auth.sub } });
      if (!user) {
        throw new UnauthorizedError('UNAUTHORIZED', 'Customer account not found');
      }
      if (user.status === 'SUSPENDED') {
        throw new ForbiddenError('ACCOUNT_SUSPENDED', 'Customer account is suspended');
      }
      return { actorType: 'CUSTOMER', user: toSafeCustomer(user) };
    }

    const adminRepo = AppDataSource.getRepository(AdminUserEntity);
    const admin = await adminRepo.findOne({ where: { adminId: auth.sub } });
    if (!admin) {
      throw new UnauthorizedError('UNAUTHORIZED', 'Admin account not found');
    }
    if (admin.status === 'SUSPENDED') {
      throw new ForbiddenError('ACCOUNT_SUSPENDED', 'Admin account is suspended');
    }
    return { actorType: 'ADMIN', admin: toSafeAdmin(admin) };
  }

  async enrollBiometric(
    userId: number,
    dto: BiometricEnrollDTO
  ): Promise<{ biometricId: number; deviceId: string; isActive: boolean; created: boolean }> {
    const canonicalPublicKey = normalizePublicKeyToSpkiBase64(dto.publicKey);

    const bioRepo = AppDataSource.getRepository(UserBiometricEntity);
    const existing = await bioRepo.findOne({
      where: { userId, deviceId: dto.deviceId },
    });

    if (existing) {
      existing.publicKey = canonicalPublicKey;
      existing.isActive = true;
      const updated = await bioRepo.save(existing);
      return {
        biometricId: updated.biometricId,
        deviceId: updated.deviceId,
        isActive: updated.isActive,
        created: false,
      };
    }

    const created = await bioRepo.save(
      bioRepo.create({
        userId,
        deviceId: dto.deviceId,
        publicKey: canonicalPublicKey,
        isActive: true,
        lastUsedAt: null,
      })
    );

    return {
      biometricId: created.biometricId,
      deviceId: created.deviceId,
      isActive: created.isActive,
      created: true,
    };
  }

  async issueBiometricChallenge(
    userId: number,
    deviceId: string
  ): Promise<{ challenge: string; expiresInSeconds: number }> {
    const bioRepo = AppDataSource.getRepository(UserBiometricEntity);
    const device = await bioRepo.findOne({
      where: { userId, deviceId, isActive: true },
    });

    if (!device) {
      throw new NotFoundError('BIOMETRIC_DEVICE_NOT_FOUND', 'Active biometric device not found');
    }

    return generateChallengeNonce(userId, deviceId);
  }

  async verifyBiometricChallengeAndSignature(
    userId: number,
    dto: BiometricVerifyDTO
  ): Promise<{ verified: boolean; biometricAssertionToken: string }> {
    const bioRepo = AppDataSource.getRepository(UserBiometricEntity);
    const device = await bioRepo.findOne({
      where: { userId, deviceId: dto.deviceId, isActive: true },
    });

    if (!device) {
      throw new NotFoundError('BIOMETRIC_DEVICE_NOT_FOUND', 'Active biometric device not found');
    }

    const challengeValid = consumeBiometricChallenge(userId, dto.deviceId, dto.challenge);
    if (!challengeValid) {
      throw new UnauthorizedError(
        'INVALID_BIOMETRIC_CHALLENGE',
        'Biometric challenge is invalid, expired, or already used'
      );
    }

    const signatureValid = verifyBiometricSignature(dto.challenge, dto.signature, device.publicKey);
    if (!signatureValid) {
      throw new UnauthorizedError(
        'INVALID_BIOMETRIC_SIGNATURE',
        'Biometric signature verification failed'
      );
    }

    device.lastUsedAt = new Date();
    await bioRepo.save(device);

    const biometricAssertionToken = signBiometricAssertionToken({
      sub: userId,
      deviceId: dto.deviceId,
      challenge: dto.challenge,
    });

    return {
      verified: true,
      biometricAssertionToken,
    };
  }

  async revokeBiometricDevice(userId: number, deviceId: string): Promise<void> {
    const bioRepo = AppDataSource.getRepository(UserBiometricEntity);
    const device = await bioRepo.findOne({
      where: { userId, deviceId, isActive: true },
    });

    if (!device) {
      throw new NotFoundError('BIOMETRIC_DEVICE_NOT_FOUND', 'Active biometric device not found');
    }

    device.isActive = false;
    await bioRepo.save(device);
    invalidateChallengesForDevice(userId, deviceId);
  }
}
