import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { Decimal } from '../../lib/money';
import { decimalTransformer } from '../../lib/oracle-transformers';

export type BillerCategory = 'STREAMING' | 'UTILITIES' | 'SAAS' | 'TELCO';
export type BillingNature = 'FIXED' | 'DYNAMIC';
export type BillerStatus = 'ACTIVE' | 'MAINTENANCE' | 'INACTIVE';

@Entity({ name: 'BILLERS' })
export class BillerEntity {
  @PrimaryGeneratedColumn({ name: 'BILLER_ID', type: 'number' })
  billerId!: number;

  @Column({ name: 'BILLER_CODE', type: 'varchar2', length: 30, unique: true })
  billerCode!: string;

  @Column({ name: 'DISPLAY_NAME', type: 'varchar2', length: 100 })
  displayName!: string;

  @Column({ name: 'CATEGORY', type: 'varchar2', length: 30 })
  category!: BillerCategory;

  @Column({ name: 'BILLING_NATURE', type: 'varchar2', length: 10 })
  billingNature!: BillingNature;

  @Column({
    name: 'FIXED_AMOUNT',
    type: 'number',
    precision: 15,
    scale: 2,
    default: 0,
    transformer: decimalTransformer,
  })
  fixedAmount!: Decimal;

  @Column({
    name: 'BNI_FEE',
    type: 'number',
    precision: 8,
    scale: 2,
    default: 0,
    transformer: decimalTransformer,
  })
  bniFee!: Decimal;

  @Column({
    name: 'MERCHANT_FEE',
    type: 'number',
    precision: 8,
    scale: 2,
    default: 0,
    transformer: decimalTransformer,
  })
  merchantFee!: Decimal;

  @Column({ name: 'REGEX_VALIDATOR', type: 'varchar2', length: 150, nullable: true })
  regexValidator!: string | null;

  @Column({ name: 'ENDPOINT_URL', type: 'varchar2', length: 255 })
  endpointUrl!: string;

  @Column({ name: 'LOGO_URL', type: 'varchar2', length: 255, nullable: true })
  logoUrl!: string | null;

  @Column({ name: 'STATUS', type: 'varchar2', length: 15, default: 'ACTIVE' })
  status!: BillerStatus;

  @CreateDateColumn({ name: 'CREATED_AT', type: 'timestamp' })
  createdAt!: Date;
}
