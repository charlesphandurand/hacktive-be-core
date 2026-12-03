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
import { TransactionStatus } from '../transactions/transactions.model';

export const MANDATE_STATUSES = ['ACTIVE', 'PAUSED', 'TERMINATED'] as const;
export type MandateStatus = (typeof MANDATE_STATUSES)[number];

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

// =============================================================================
// Zod Request Validation Schemas & DTOs
// =============================================================================

export const mandateIdParamSchema = z.object({
  mandateId: z
    .string()
    .regex(/^[1-9]\d*$/, 'mandateId must be a positive integer')
    .transform(Number),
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

export interface MandateDTO {
  mandateId: number;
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
  retryCount: number;
  idempotencyKey: string;
  executedAt: string;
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
}

export interface SubscriptionCalendarDTO {
  month: string;
  currency: 'IDR';
  totalEstimatedCommitment: string;
  totalEstimatedFees: string;
  totalEstimatedWithFees: string;
  activeCount: number;
  items: CalendarItemDTO[];
}
