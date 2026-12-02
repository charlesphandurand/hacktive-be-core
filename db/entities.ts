import { AccountEntity } from '../src/accounts/accounts.model';
import {
  AdminUserEntity,
  RefreshTokenEntity,
  UserBiometricEntity,
  UserEntity,
} from '../src/auth/auth.model';
import { BillerEntity } from '../src/billers/billers.model';
import { NotificationPreferenceEntity } from '../src/notifications/notifications.model';
import { SubscriptionMandateEntity } from '../src/subscriptions/subscriptions.model';
import { TransactionLogEntity } from '../src/transactions/transactions.model';

export {
  UserEntity,
  AdminUserEntity,
  UserBiometricEntity,
  RefreshTokenEntity,
  AccountEntity,
  BillerEntity,
  SubscriptionMandateEntity,
  NotificationPreferenceEntity,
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
  NotificationPreferenceEntity,
  TransactionLogEntity,
] as const;
