import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { oracleBooleanTransformer } from '../../lib/oracle-transformers';

export type UserStatus = 'ACTIVE' | 'SUSPENDED';
export type AdminRole = 'ADMIN_OPS' | 'ADMIN_BIZ' | 'SUPER_ADMIN';
export type AdminStatus = 'ACTIVE' | 'SUSPENDED';

@Entity({ name: 'USERS' })
export class UserEntity {
  @PrimaryGeneratedColumn({ name: 'USER_ID', type: 'number' })
  userId!: number;

  @Column({ name: 'CIF_NUMBER', type: 'varchar2', length: 15, unique: true })
  cifNumber!: string;

  @Column({ name: 'EMAIL', type: 'varchar2', length: 100, unique: true })
  email!: string;

  @Column({ name: 'PASSWORD_HASH', type: 'varchar2', length: 255 })
  passwordHash!: string;

  @Column({ name: 'FULL_NAME', type: 'varchar2', length: 100 })
  fullName!: string;

  @Column({ name: 'PHONE_NUMBER', type: 'varchar2', length: 20 })
  phoneNumber!: string;

  @Column({ name: 'STATUS', type: 'varchar2', length: 15, default: 'ACTIVE' })
  status!: UserStatus;

  @CreateDateColumn({ name: 'CREATED_AT', type: 'timestamp' })
  createdAt!: Date;
}

@Entity({ name: 'ADMIN_USERS' })
export class AdminUserEntity {
  @PrimaryGeneratedColumn({ name: 'ADMIN_ID', type: 'number' })
  adminId!: number;

  @Column({ name: 'USERNAME', type: 'varchar2', length: 50, unique: true })
  username!: string;

  @Column({ name: 'EMAIL', type: 'varchar2', length: 100, unique: true })
  email!: string;

  @Column({ name: 'PASSWORD_HASH', type: 'varchar2', length: 255 })
  passwordHash!: string;

  @Column({ name: 'FULL_NAME', type: 'varchar2', length: 100 })
  fullName!: string;

  @Column({ name: 'ROLE', type: 'varchar2', length: 20 })
  role!: AdminRole;

  @Column({ name: 'STATUS', type: 'varchar2', length: 15, default: 'ACTIVE' })
  status!: AdminStatus;

  @CreateDateColumn({ name: 'CREATED_AT', type: 'timestamp' })
  createdAt!: Date;
}

@Entity({ name: 'USER_BIOMETRICS' })
export class UserBiometricEntity {
  @PrimaryGeneratedColumn({ name: 'BIOMETRIC_ID', type: 'number' })
  biometricId!: number;

  @Column({ name: 'USER_ID', type: 'number', precision: 10, scale: 0 })
  userId!: number;

  @Column({ name: 'DEVICE_ID', type: 'varchar2', length: 100 })
  deviceId!: string;

  @Column({ name: 'PUBLIC_KEY', type: 'varchar2', length: 1000 })
  publicKey!: string;

  @Column({
    name: 'IS_ACTIVE',
    type: 'char',
    length: 1,
    default: 'Y',
    transformer: oracleBooleanTransformer,
  })
  isActive!: boolean;

  @CreateDateColumn({ name: 'CREATED_AT', type: 'timestamp' })
  createdAt!: Date;

  @Column({ name: 'LAST_USED_AT', type: 'timestamp', nullable: true })
  lastUsedAt!: Date | null;

  @ManyToOne(() => UserEntity)
  @JoinColumn({ name: 'USER_ID', referencedColumnName: 'userId' })
  user?: UserEntity;
}

@Entity({ name: 'REFRESH_TOKENS' })
export class RefreshTokenEntity {
  @PrimaryGeneratedColumn({ name: 'TOKEN_ID', type: 'number' })
  tokenId!: number;

  @Column({ name: 'USER_ID', type: 'number', precision: 10, scale: 0, nullable: true })
  userId!: number | null;

  @Column({ name: 'ADMIN_ID', type: 'number', precision: 10, scale: 0, nullable: true })
  adminId!: number | null;

  @Column({ name: 'TOKEN_HASH', type: 'varchar2', length: 255, unique: true })
  tokenHash!: string;

  @Column({ name: 'DEVICE_INFO', type: 'varchar2', length: 150, nullable: true })
  deviceInfo!: string | null;

  @Column({ name: 'EXPIRES_AT', type: 'timestamp' })
  expiresAt!: Date;

  @Column({
    name: 'IS_REVOKED',
    type: 'char',
    length: 1,
    default: 'N',
    transformer: oracleBooleanTransformer,
  })
  isRevoked!: boolean;

  @CreateDateColumn({ name: 'CREATED_AT', type: 'timestamp' })
  createdAt!: Date;

  @ManyToOne(() => UserEntity, { nullable: true })
  @JoinColumn({ name: 'USER_ID', referencedColumnName: 'userId' })
  user?: UserEntity | null;

  @ManyToOne(() => AdminUserEntity, { nullable: true })
  @JoinColumn({ name: 'ADMIN_ID', referencedColumnName: 'adminId' })
  admin?: AdminUserEntity | null;
}

// =============================================================================
// Zod Request Validation Schemas & Safe DTOs
// =============================================================================

import { z } from 'zod';

export const customerRegisterSchema = z.object({
  cifNumber: z.string().trim().min(1).max(15),
  email: z.string().trim().toLowerCase().email().max(100),
  password: z.string().min(8).max(128),
  fullName: z.string().trim().min(1).max(100),
  phoneNumber: z
    .string()
    .trim()
    .min(7)
    .max(20)
    .regex(/^(\+62|08)[0-9]{5,18}$/, 'Invalid Indonesian phone number format'),
});

export const customerLoginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(100),
  password: z.string().min(8).max(128),
  deviceInfo: z.string().max(150).optional(),
});

export const adminLoginSchema = z.object({
  username: z.string().trim().min(3).max(50),
  password: z.string().min(8).max(128),
  deviceInfo: z.string().max(150).optional(),
});

// Optional: the web admin sends it as an httpOnly cookie instead of the body.
export const refreshTokenSchema = z.object({
  refreshToken: z.string().min(20).optional(),
});

export const logoutSchema = z.object({
  refreshToken: z.string().min(20).optional(),
});

export const biometricEnrollSchema = z.object({
  deviceId: z.string().trim().min(3).max(100),
  publicKey: z.string().trim().min(32).max(1000),
});

export const biometricChallengeSchema = z.object({
  deviceId: z.string().trim().min(3).max(100),
});

export const biometricVerifySchema = z.object({
  deviceId: z.string().trim().min(3).max(100),
  challenge: z.string().min(16),
  signature: z.string().min(16),
});

export const biometricRevokeParamsSchema = z.object({
  deviceId: z.string().trim().min(3).max(100),
});

export type CustomerRegisterDTO = z.infer<typeof customerRegisterSchema>;
export type CustomerLoginDTO = z.infer<typeof customerLoginSchema>;
export type AdminLoginDTO = z.infer<typeof adminLoginSchema>;
export type BiometricEnrollDTO = z.infer<typeof biometricEnrollSchema>;
export type BiometricVerifyDTO = z.infer<typeof biometricVerifySchema>;

export interface SafeCustomerDTO {
  userId: number;
  cifNumber: string;
  email: string;
  fullName: string;
  phoneNumber: string;
  status: UserStatus;
}

export interface SafeAdminDTO {
  adminId: number;
  username: string;
  email: string;
  fullName: string;
  role: AdminRole;
  status: AdminStatus;
}
