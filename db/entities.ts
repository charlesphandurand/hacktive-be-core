import { AccountEntity } from '../src/accounts/accounts.model';
import {
  AdminUserEntity,
  RefreshTokenEntity,
  UserBiometricEntity,
  UserEntity,
} from '../src/auth/auth.model';
import { BillerEntity } from '../src/billers/billers.model';
import {
  NotificationEntity,
  NotificationPreferenceEntity,
  UserDeviceTokenEntity,
} from '../src/notifications/notifications.model';
import { ManualReminderEntity, SubscriptionMandateEntity } from '../src/subscriptions/subscriptions.model';
import { TransactionLogEntity } from '../src/transactions/transactions.model';

export {
  UserEntity,
  AdminUserEntity,
  UserBiometricEntity,
  RefreshTokenEntity,
  AccountEntity,
  BillerEntity,
  SubscriptionMandateEntity,
  ManualReminderEntity,
  NotificationPreferenceEntity,
  NotificationEntity,
  UserDeviceTokenEntity,
  TransactionLogEntity,
};

export const ALL_ENTITIES = [
  UserEntity,
  AdminUserEntity,
  UserBiometricEntity,
  RefreshTokenEntity,
  AccountEntity,
  BillerEntity,
  SubscriptionMandateEntity,
  ManualReminderEntity,
  NotificationPreferenceEntity,
  NotificationEntity,
  UserDeviceTokenEntity,
  TransactionLogEntity,
] as const;
