import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { z } from 'zod';
import { Decimal } from '../../lib/money';
import { oracleBooleanTransformer } from '../../lib/oracle-transformers';
import { AdminUserEntity, UserEntity } from '../auth/auth.model';

export const NOTIFICATION_CATEGORIES = [
  'SUBSCRIPTION',
  'TRANSACTION',
  'SECURITY',
  'OPERATIONS',
  'SYSTEM',
  'PROMO',
] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export const NOTIFICATION_CHANNELS = ['IN_APP', 'PUSH', 'BOTH'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export const NOTIFICATION_DELIVERY_STATUSES = [
  'PENDING',
  'SENT',
  'FAILED',
  'SKIPPED',
] as const;
export type NotificationDeliveryStatus = (typeof NOTIFICATION_DELIVERY_STATUSES)[number];

export const DEVICE_PLATFORMS = ['ANDROID', 'IOS'] as const;
export type DevicePlatform = (typeof DEVICE_PLATFORMS)[number];

export const REMINDER_DAYS = [1, 2, 3, 5, 7] as const;
export type ReminderDay = (typeof REMINDER_DAYS)[number];

@Entity({ name: 'NOTIFICATION_PREFERENCES' })
export class NotificationPreferenceEntity {
  @PrimaryGeneratedColumn({ name: 'PREF_ID', type: 'number' })
  prefId!: number;

  @Column({ name: 'USER_ID', type: 'number', precision: 10, scale: 0, unique: true })
  userId!: number;

  @Column({ name: 'DAYS_BEFORE', type: 'number', precision: 2, scale: 0, default: 3 })
  daysBefore!: number;

  @Column({
    name: 'IS_ENABLED',
    type: 'char',
    length: 1,
    default: 'Y',
    transformer: oracleBooleanTransformer,
  })
  isEnabled!: boolean;

  @Column({
    name: 'ALERT_ON_PRICE_HIKE',
    type: 'char',
    length: 1,
    default: 'Y',
    transformer: oracleBooleanTransformer,
  })
  alertOnPriceHike!: boolean;

  @UpdateDateColumn({ name: 'UPDATED_AT', type: 'timestamp' })
  updatedAt!: Date;

  @OneToOne(() => UserEntity)
  @JoinColumn({ name: 'USER_ID', referencedColumnName: 'userId' })
  user?: UserEntity;
}

@Entity({ name: 'NOTIFICATIONS' })
export class NotificationEntity {
  @PrimaryGeneratedColumn({ name: 'NOTIFICATION_ID', type: 'number' })
  notificationId!: number;

  @Column({ name: 'USER_ID', type: 'number', precision: 10, scale: 0, nullable: true })
  userId!: number | null;

  @Column({ name: 'ADMIN_ID', type: 'number', precision: 10, scale: 0, nullable: true })
  adminId!: number | null;

  @Column({ name: 'CATEGORY', type: 'varchar2', length: 30 })
  category!: NotificationCategory;

  @Column({ name: 'EVENT_TYPE', type: 'varchar2', length: 50 })
  eventType!: string;

  @Column({ name: 'TITLE', type: 'varchar2', length: 150 })
  title!: string;

  @Column({ name: 'BODY', type: 'varchar2', length: 500 })
  body!: string;

  @Column({ name: 'REFERENCE_TYPE', type: 'varchar2', length: 30, nullable: true })
  referenceType!: string | null;

  @Column({ name: 'REFERENCE_ID', type: 'varchar2', length: 64, nullable: true })
  referenceId!: string | null;

  @Column({ name: 'METADATA_JSON', type: 'clob', nullable: true })
  metadataJson!: string | null;

  @Column({ name: 'CHANNEL', type: 'varchar2', length: 20, default: 'BOTH' })
  channel!: NotificationChannel;

  @Column({ name: 'DELIVERY_STATUS', type: 'varchar2', length: 20, default: 'SENT' })
  deliveryStatus!: NotificationDeliveryStatus;

  @Column({
    name: 'IS_READ',
    type: 'char',
    length: 1,
    default: 'N',
    transformer: oracleBooleanTransformer,
  })
  isRead!: boolean;

  @Column({ name: 'READ_AT', type: 'timestamp', nullable: true })
  readAt!: Date | null;

  @Column({ name: 'DEDUP_KEY', type: 'varchar2', length: 100, unique: true, nullable: true })
  dedupKey!: string | null;

  @CreateDateColumn({ name: 'CREATED_AT', type: 'timestamp' })
  createdAt!: Date;

  @ManyToOne(() => UserEntity, { nullable: true })
  @JoinColumn({ name: 'USER_ID', referencedColumnName: 'userId' })
  user?: UserEntity | null;

  @ManyToOne(() => AdminUserEntity, { nullable: true })
  @JoinColumn({ name: 'ADMIN_ID', referencedColumnName: 'adminId' })
  admin?: AdminUserEntity | null;
}

@Entity({ name: 'USER_DEVICE_TOKENS' })
export class UserDeviceTokenEntity {
  @PrimaryGeneratedColumn({ name: 'DEVICE_TOKEN_ID', type: 'number' })
  deviceTokenId!: number;

  @Column({ name: 'USER_ID', type: 'number', precision: 10, scale: 0 })
  userId!: number;

  @Column({ name: 'DEVICE_ID', type: 'varchar2', length: 100 })
  deviceId!: string;

  @Column({ name: 'EXPO_PUSH_TOKEN', type: 'varchar2', length: 255, unique: true })
  expoPushToken!: string;

  @Column({ name: 'PLATFORM', type: 'varchar2', length: 10 })
  platform!: DevicePlatform;

  @Column({ name: 'DEVICE_NAME', type: 'varchar2', length: 100, nullable: true })
  deviceName!: string | null;

  @Column({
    name: 'IS_ACTIVE',
    type: 'char',
    length: 1,
    default: 'Y',
    transformer: oracleBooleanTransformer,
  })
  isActive!: boolean;

  @Column({ name: 'LAST_USED_AT', type: 'timestamp', nullable: true })
  lastUsedAt!: Date | null;

  @CreateDateColumn({ name: 'CREATED_AT', type: 'timestamp' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'UPDATED_AT', type: 'timestamp' })
  updatedAt!: Date;

  @ManyToOne(() => UserEntity)
  @JoinColumn({ name: 'USER_ID', referencedColumnName: 'userId' })
  user?: UserEntity;
}

// =============================================================================
// Zod Request Validation Schemas & DTOs
// =============================================================================

export const ADMIN_SEND_TARGET_TYPES = [
  'CUSTOMER',
  'ADMIN',
  'ALL_CUSTOMERS',
  'ALL_ADMINS',
] as const;
export type AdminSendTargetType = (typeof ADMIN_SEND_TARGET_TYPES)[number];

export const notificationIdParamSchema = z.object({
  notificationId: z
    .string()
    .regex(/^[1-9]\d*$/, 'notificationId must be a positive integer')
    .transform(Number),
});

export const deviceTokenIdParamSchema = z.object({
  deviceTokenId: z
    .string()
    .regex(/^[1-9]\d*$/, 'deviceTokenId must be a positive integer')
    .transform(Number),
});

export const listNotificationsQuerySchema = z.object({
  category: z.enum(NOTIFICATION_CATEGORIES).optional(),
  isRead: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const readAllBodySchema = z
  .object({
    category: z.enum(NOTIFICATION_CATEGORIES).optional(),
  })
  .optional()
  .default({});

export const updatePreferencesSchema = z.object({
  daysBefore: z
    .number()
    .int()
    .refine((v): v is ReminderDay => (REMINDER_DAYS as readonly number[]).includes(v), {
      message: 'daysBefore must be one of 1, 2, 3, 5, 7',
    }),
  isEnabled: z.boolean(),
  alertOnPriceHike: z.boolean(),
});

export const registerDeviceTokenSchema = z.object({
  deviceId: z.string().trim().min(3).max(100),
  expoPushToken: z
    .string()
    .trim()
    .regex(/^Expo(nent)?PushToken\[[A-Za-z0-9\-_]+\]$/, 'Invalid Expo Push Token format'),
  platform: z.enum(DEVICE_PLATFORMS),
  deviceName: z.string().trim().min(1).max(100).optional(),
});

export const adminSendNotificationSchema = z
  .object({
    targetType: z.enum(ADMIN_SEND_TARGET_TYPES),
    userId: z.number().int().positive().optional(),
    adminId: z.number().int().positive().optional(),
    category: z.enum(NOTIFICATION_CATEGORIES),
    eventType: z
      .string()
      .trim()
      .min(2)
      .max(50)
      .regex(/^[A-Z0-9_]+$/, 'eventType must be uppercase alphanumeric with underscores'),
    title: z.string().trim().min(1).max(150),
    body: z.string().trim().min(1).max(500),
    referenceType: z.string().trim().max(30).optional(),
    referenceId: z.string().trim().max(64).optional(),
    metadata: z.record(z.unknown()).optional(),
    channel: z.enum(NOTIFICATION_CHANNELS).default('BOTH'),
    dedupKey: z.string().trim().min(1).max(100).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.targetType === 'CUSTOMER' && !val.userId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['userId'],
        message: 'userId is required when targetType is CUSTOMER',
      });
    }
    if (val.targetType === 'ADMIN' && !val.adminId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['adminId'],
        message: 'adminId is required when targetType is ADMIN',
      });
    }
  });

export type ListNotificationsQueryDTO = z.infer<typeof listNotificationsQuerySchema>;
export type UpdatePreferencesDTO = z.infer<typeof updatePreferencesSchema>;
export type RegisterDeviceTokenDTO = z.infer<typeof registerDeviceTokenSchema>;
export type AdminSendNotificationDTO = z.infer<typeof adminSendNotificationSchema>;

export interface SendNotificationInput {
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

export interface BuildReminderInput {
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
  /** Billing due date being reminded (WIB, YYYY-MM-DD). */
  dueDate: string;
}

export interface NotificationDTO {
  notificationId: number;
  userId: number | null;
  adminId: number | null;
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
  readAt: string | null;
  createdAt: string;
}

export interface NotificationPreferenceDTO {
  prefId: number;
  userId: number;
  daysBefore: number;
  isEnabled: boolean;
  alertOnPriceHike: boolean;
  updatedAt: string;
}

export interface UserDeviceTokenDTO {
  deviceTokenId: number;
  userId: number;
  deviceId: string;
  expoPushToken: string;
  platform: DevicePlatform;
  deviceName: string | null;
  isActive: boolean;
  lastUsedAt: string | null;
}

export interface NotificationInboxResult {
  data: {
    unreadCount: number;
    items: NotificationDTO[];
  };
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface ReadAllResultDTO {
  updatedCount: number;
  unreadCount: number;
}

export interface UpcomingPreviewItemDTO {
  mandateId: number;
  billerId: number;
  billerCode: string;
  billerName: string;
  billingCycleDay: number;
  estimatedAmount: string;
  bniFee: string;
  totalEstimated: string;
  priceHikeDetected: boolean;
  increasePercent: string;
  balanceSufficient: boolean;
}

export interface UpcomingPreviewDTO {
  preferences: NotificationPreferenceDTO;
  items: UpcomingPreviewItemDTO[];
}

export interface AdminSendResultDTO {
  targetType: AdminSendTargetType;
  recipientCount: number;
  sentCount: number;
  deduplicatedCount: number;
  notification?: NotificationDTO;
}
