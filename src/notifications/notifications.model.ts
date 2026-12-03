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

  @Column({
    name: 'ALERT_ON_INACTIVITY',
    type: 'char',
    length: 1,
    default: 'Y',
    transformer: oracleBooleanTransformer,
  })
  alertOnInactivity!: boolean;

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
