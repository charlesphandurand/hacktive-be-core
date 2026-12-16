import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { z } from 'zod';
import { Decimal } from '../../lib/money';
import { decimalTransformer, oracleBooleanTransformer } from '../../lib/oracle-transformers';
import { AccountEntity, AccountStatus } from '../accounts/accounts.model';
import { UserEntity } from '../auth/auth.model';
import {
  BillerCategory,
  BillerEntity,
  BillerStatus,
  BillingNature,
} from '../billers/billers.model';
import { TransactionFailureCode, TransactionStatus } from '../transactions/transactions.model';

export const MANDATE_STATUSES = ['ACTIVE', 'PAUSED', 'TERMINATED'] as const;
export type MandateStatus = (typeof MANDATE_STATUSES)[number];

export const MANUAL_REMINDER_STATUSES = ['ACTIVE', 'CANCELLED'] as const;
export type ManualReminderStatus = (typeof MANUAL_REMINDER_STATUSES)[number];

@Entity({ name: 'SUBSCRIPTION_MANDATES' })
export class SubscriptionMandateEntity {
  @PrimaryGeneratedColumn({ name: 'MANDATE_ID', type: 'number' })
  mandateId!: number;

  @Column({ name: 'USER_ID', type: 'number', precision: 10, scale: 0 })
  userId!: number;

  @Column({ name: 'ACCOUNT_ID', type: 'number', precision: 10, scale: 0 })
  accountId!: number;

  @Column({ name: 'BILLER_ID', type: 'number', precision: 10, scale: 0 })
  billerId!: number;

  @Column({ name: 'CUSTOMER_REF_NUMBER', type: 'varchar2', length: 100 })
  customerRefNumber!: string;

  @Column({ name: 'BILLING_CYCLE_DAY', type: 'number', precision: 2, scale: 0 })
  billingCycleDay!: number;

  @Column({ name: 'BIOMETRIC_TOKEN', type: 'varchar2', length: 100 })
  biometricToken!: string;

  @Column({
    name: 'IS_BIOMETRIC_VERIFIED',
    type: 'char',
    length: 1,
    default: 'Y',
    transformer: oracleBooleanTransformer,
  })
  isBiometricVerified!: boolean;

  @Column({ name: 'STATUS', type: 'varchar2', length: 15, default: 'ACTIVE' })
  status!: MandateStatus;

  @Column({
    name: 'LAST_DETECTED_AMOUNT',
    type: 'number',
    precision: 15,
    scale: 2,
    default: 0,
    transformer: decimalTransformer,
  })
  lastDetectedAmount!: Decimal;

  @Column({
    name: 'PRICE_HIKE_AMOUNT',
    type: 'number',
    precision: 15,
    scale: 2,
    nullable: true,
    transformer: decimalTransformer,
  })
  priceHikeAmount!: Decimal | null;

  @Column({ name: 'PRICE_HIKE_DETECTED_AT', type: 'timestamp', nullable: true })
  priceHikeDetectedAt!: Date | null;

  @Column({ name: 'PRICE_HIKE_ACK_AT', type: 'timestamp', nullable: true })
  priceHikeAckAt!: Date | null;

  @CreateDateColumn({ name: 'CREATED_AT', type: 'timestamp' })
  createdAt!: Date;

  @ManyToOne(() => UserEntity)
  @JoinColumn({ name: 'USER_ID', referencedColumnName: 'userId' })
  user?: UserEntity;

  @ManyToOne(() => AccountEntity)
  @JoinColumn({ name: 'ACCOUNT_ID', referencedColumnName: 'accountId' })
  account?: AccountEntity;

  @ManyToOne(() => BillerEntity)
  @JoinColumn({ name: 'BILLER_ID', referencedColumnName: 'billerId' })
  biller?: BillerEntity;
}

@Entity({ name: 'MANUAL_REMINDERS' })
export class ManualReminderEntity {
  @PrimaryGeneratedColumn({ name: 'REMINDER_ID', type: 'number' })
  reminderId!: number;

  @Column({ name: 'USER_ID', type: 'number', precision: 10, scale: 0 })
  userId!: number;

  @Column({ name: 'BILLER_ID', type: 'number', precision: 10, scale: 0 })
  billerId!: number;

  @Column({ name: 'CUSTOMER_REF_NUMBER', type: 'varchar2', length: 100 })
  customerRefNumber!: string;

  @Column({ name: 'DUE_DAY', type: 'number', precision: 2, scale: 0 })
  dueDay!: number;

  @Column({ name: 'STATUS', type: 'varchar2', length: 12, default: 'ACTIVE' })
  status!: ManualReminderStatus;

  @CreateDateColumn({ name: 'CREATED_AT', type: 'timestamp' })
  createdAt!: Date;

  @ManyToOne(() => UserEntity)
  @JoinColumn({ name: 'USER_ID', referencedColumnName: 'userId' })
  user?: UserEntity;

  @ManyToOne(() => BillerEntity)
  @JoinColumn({ name: 'BILLER_ID', referencedColumnName: 'billerId' })
  biller?: BillerEntity;
}

// =============================================================================
// Zod Request Validation Schemas & DTOs
// =============================================================================

export const mandateIdParamSchema = z.object({
  mandateId: z
    .string()
    .regex(/^[1-9]\d*$/, 'mandateId must be a positive integer')
    .transform(Number),
});

export const reminderIdParamSchema = z.object({
  reminderId: z
    .string()
    .regex(/^[1-9]\d*$/, 'reminderId must be a positive integer')
    .transform(Number),
});

export const createManualReminderSchema = z.object({
  billerId: z.number().int().positive(),
  customerRefNumber: z.string().trim().min(1).max(100),
  dueDay: z.number().int().min(1).max(31),
});

export const registerMandateSchema = z.object({
  accountId: z.number().int().positive(),
  billerId: z.number().int().positive(),
  customerRefNumber: z.string().trim().min(1).max(100),
  billingCycleDay: z.number().int().min(1).max(31),
  biometricAuth: z.object({
    deviceId: z.string().trim().min(3).max(100),
    challenge: z.string().min(16),
    signature: z.string().min(16),
  }),
});

export const listMandatesQuerySchema = z.object({
  status: z.enum(MANDATE_STATUSES).optional(),
  category: z.enum(['STREAMING', 'UTILITIES', 'SAAS', 'TELCO']).optional(),
});

export const calendarQuerySchema = z.object({
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'month must be YYYY-MM')
    .optional(),
});

export const updateMandateStatusSchema = z.object({
  status: z.enum(MANDATE_STATUSES),
  reason: z.string().trim().max(200).optional(),
});

export type RegisterMandateDTO = z.infer<typeof registerMandateSchema>;
export type ListMandatesQueryDTO = z.infer<typeof listMandatesQuerySchema>;
export type CalendarQueryDTO = z.infer<typeof calendarQuerySchema>;
export type UpdateMandateStatusDTO = z.infer<typeof updateMandateStatusSchema>;
export type CreateManualReminderDTO = z.infer<typeof createManualReminderSchema>;

export interface MandatePriceHikeDTO {
  detected: boolean;
  previousAmount: string;
  currentAmount: string;
  increasePercent: string;
  detectedAt: string;
}

export interface MandateDTO {
  mandateId: number;
  mandateNumber: string;
  accountId: number;
  billerId: number;
  billerCode: string;
  billerName: string;
  category: BillerCategory;
  billingNature: BillingNature;
  customerRefNumber: string;
  billingCycleDay: number;
  isBiometricVerified: boolean;
  status: MandateStatus;
  lastDetectedAmount: string;
  bniFee: string;
  estimatedTotal: string;
  priceHike: MandatePriceHikeDTO | null;
  createdAt: string;
}

export interface MandateTransactionSummaryDTO {
  transactionId: number;
  amount: string;
  feeAmount: string;
  totalDebited: string;
  status: TransactionStatus;
  responseCode: string | null;
  failureReason: string | null;
  failureCode: TransactionFailureCode | null;
  referenceNumber: string;
  retryCount: number;
  idempotencyKey: string;
  executedAt: string;
}

export interface AmountHistoryItemDTO {
  month: string;
  amount: string;
}

export interface MandateDetailDTO extends MandateDTO {
  account: {
    accountId: number;
    accountNumber: string;
    accountType: string;
    currency: string;
    status: AccountStatus;
  };
  biller: {
    billerId: number;
    billerCode: string;
    displayName: string;
    category: BillerCategory;
    billingNature: BillingNature;
    fixedAmount: string;
    bniFee: string;
    status: BillerStatus;
  };
  recentTransactions: MandateTransactionSummaryDTO[];
  amountHistory: AmountHistoryItemDTO[];
}

export type CalendarPaymentStatus = 'PAID' | 'UPCOMING' | 'FAILED' | 'RETRY_QUEUE' | 'PAUSED';

export interface CalendarFundingSummaryDTO {
  accountId: number;
  accountNumber: string;
  accountType: string;
  balance: string;
  isSufficient: boolean;
  shortfall: string;
}

export interface CalendarItemDTO {
  mandateId: number;
  billerId: number;
  billerCode: string;
  displayName: string;
  category: BillerCategory;
  billingNature: BillingNature;
  billingCycleDay: number;
  effectiveDueDate: string;
  estimatedAmount: string;
  bniFee: string;
  estimatedTotal: string;
  status: MandateStatus;
  paymentStatus: CalendarPaymentStatus;
  transactionId: number | null;
  priceHike: MandatePriceHikeDTO | null;
}

export interface SubscriptionCalendarDTO {
  month: string;
  currency: 'IDR';
  totalEstimatedCommitment: string;
  totalEstimatedFees: string;
  totalEstimatedWithFees: string;
  totalPaid: string;
  totalUpcoming: string;
  paidPercent: number;
  previousMonthTotal: string;
  deltaFromPreviousMonth: string;
  fundingSummary: CalendarFundingSummaryDTO | null;
  activeCount: number;
  items: CalendarItemDTO[];
}

export interface ManualReminderDTO {
  reminderId: number;
  billerId: number;
  billerCode: string;
  billerName: string;
  category: BillerCategory;
  customerRefNumber: string;
  dueDay: number;
  status: ManualReminderStatus;
  createdAt: string;
}
