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
import { UserEntity } from '../auth/auth.model';

export type AccountStatus = 'ACTIVE' | 'DORMANT' | 'BLOCKED';

@Entity({ name: 'ACCOUNTS' })
export class AccountEntity {
  @PrimaryGeneratedColumn({ name: 'ACCOUNT_ID', type: 'number' })
  accountId!: number;

  @Column({ name: 'USER_ID', type: 'number', precision: 10, scale: 0 })
  userId!: number;

  @Column({ name: 'ACCOUNT_NUMBER', type: 'varchar2', length: 20, unique: true })
  accountNumber!: string;

  @Column({ name: 'ACCOUNT_TYPE', type: 'varchar2', length: 30, default: 'TAPLUS' })
  accountType!: string;

  @Column({
    name: 'BALANCE',
    type: 'number',
    precision: 15,
    scale: 2,
    default: 0,
    transformer: decimalTransformer,
  })
  balance!: Decimal;

  @Column({ name: 'CURRENCY', type: 'varchar2', length: 3, default: 'IDR' })
  currency!: string;

  @Column({ name: 'STATUS', type: 'varchar2', length: 15, default: 'ACTIVE' })
  status!: AccountStatus;

  @CreateDateColumn({ name: 'CREATED_AT', type: 'timestamp' })
  createdAt!: Date;

  @ManyToOne(() => UserEntity)
  @JoinColumn({ name: 'USER_ID', referencedColumnName: 'userId' })
  user?: UserEntity;
}

// =============================================================================
// Zod Request Validation Schemas & Safe DTOs
// =============================================================================

import { z } from 'zod';

export const listAccountsQuerySchema = z.object({
  status: z.enum(['ACTIVE', 'DORMANT', 'BLOCKED']).optional(),
});

export const accountIdParamSchema = z.object({
  accountId: z.coerce.number().int().positive(),
});

export type ListAccountsQueryDTO = z.infer<typeof listAccountsQuerySchema>;

export interface AccountResponseDTO {
  accountId: number;
  accountNumber: string;
  accountType: string;
  balance: string;
  currency: string;
  status: AccountStatus;
  createdAt: string;
}
