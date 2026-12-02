import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Decimal } from '../../lib/money';
import { decimalTransformer, oracleBooleanTransformer } from '../../lib/oracle-transformers';
import { AccountEntity } from '../accounts/accounts.model';
import { UserEntity } from '../auth/auth.model';
import { BillerEntity } from '../billers/billers.model';

export type MandateStatus = 'ACTIVE' | 'PAUSED' | 'TERMINATED';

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

  @Column({ name: 'LAST_ACTIVITY_DATE', type: 'date', nullable: true })
  lastActivityDate!: Date | null;

  @Column({
    name: 'IS_INACTIVITY_FLAGGED',
    type: 'char',
    length: 1,
    default: 'N',
    transformer: oracleBooleanTransformer,
  })
  isInactivityFlagged!: boolean;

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
