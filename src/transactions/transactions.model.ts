import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Decimal } from '../../lib/money';
import { decimalTransformer } from '../../lib/oracle-transformers';
import { SubscriptionMandateEntity } from '../subscriptions/subscriptions.model';

export type TransactionStatus = 'PENDING' | 'SUCCESS' | 'FAILED' | 'RETRY_QUEUE';

@Entity({ name: 'TRANSACTION_LOGS' })
export class TransactionLogEntity {
  @PrimaryGeneratedColumn({ name: 'TRANSACTION_ID', type: 'number' })
  transactionId!: number;

  @Column({ name: 'MANDATE_ID', type: 'number', precision: 10, scale: 0 })
  mandateId!: number;

  @Column({
    name: 'AMOUNT',
    type: 'number',
    precision: 15,
    scale: 2,
    transformer: decimalTransformer,
  })
  amount!: Decimal;

  @Column({
    name: 'FEE_AMOUNT',
    type: 'number',
    precision: 8,
    scale: 2,
    default: 0,
    transformer: decimalTransformer,
  })
  feeAmount!: Decimal;

  @Column({
    name: 'TOTAL_DEBITED',
    type: 'number',
    precision: 15,
    scale: 2,
    transformer: decimalTransformer,
  })
  totalDebited!: Decimal;

  @Column({ name: 'STATUS', type: 'varchar2', length: 20, default: 'PENDING' })
  status!: TransactionStatus;

  @Column({ name: 'RESPONSE_CODE', type: 'varchar2', length: 10, nullable: true })
  responseCode!: string | null;

  @Column({ name: 'FAILURE_REASON', type: 'varchar2', length: 255, nullable: true })
  failureReason!: string | null;

  @Column({ name: 'RETRY_COUNT', type: 'number', precision: 2, scale: 0, default: 0 })
  retryCount!: number;

  @Column({ name: 'IDEMPOTENCY_KEY', type: 'varchar2', length: 64, unique: true })
  idempotencyKey!: string;

  @CreateDateColumn({ name: 'EXECUTED_AT', type: 'timestamp' })
  executedAt!: Date;

  @ManyToOne(() => SubscriptionMandateEntity)
  @JoinColumn({ name: 'MANDATE_ID', referencedColumnName: 'mandateId' })
  mandate?: SubscriptionMandateEntity;
}
