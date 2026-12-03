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

// =============================================================================
// Zod Request Validation Schemas & Safe DTOs
// =============================================================================

import { z } from 'zod';

const moneyInputSchema = z.union([
  z.string().regex(/^\d+(\.\d{1,2})?$/, 'Must be a non-negative decimal with up to 2 places'),
  z
    .number()
    .nonnegative()
    .finite()
    .refine(
      (n) => /^\d+(\.\d{1,2})?$/.test(n.toString()),
      'Numeric value must have at most 2 decimal places'
    ),
]);

const httpUrlSchema = z
  .string()
  .trim()
  .url()
  .max(255)
  .refine((u) => /^https?:\/\//i.test(u), 'URL must use http or https protocol');

export const customerListBillersQuerySchema = z.object({
  category: z.enum(['STREAMING', 'UTILITIES', 'SAAS', 'TELCO']).optional(),
  search: z.string().trim().max(60).optional(),
  status: z.enum(['ACTIVE', 'MAINTENANCE']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const adminListBillersQuerySchema = z.object({
  category: z.enum(['STREAMING', 'UTILITIES', 'SAAS', 'TELCO']).optional(),
  search: z.string().trim().max(60).optional(),
  status: z.enum(['ACTIVE', 'MAINTENANCE', 'INACTIVE']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const billerIdParamSchema = z.object({
  billerId: z.coerce.number().int().positive(),
});

export const inquiryBillBodySchema = z.object({
  customerRefNumber: z.string().trim().min(1).max(100),
});

export const createBillerSchema = z.object({
  billerCode: z
    .string()
    .trim()
    .min(3)
    .max(30)
    .regex(/^[A-Z0-9_]+$/, 'billerCode must contain uppercase letters, numbers, or underscores'),
  displayName: z.string().trim().min(2).max(100),
  category: z.enum(['STREAMING', 'UTILITIES', 'SAAS', 'TELCO']),
  billingNature: z.enum(['FIXED', 'DYNAMIC']),
  fixedAmount: moneyInputSchema.default('0.00'),
  bniFee: moneyInputSchema.default('0.00'),
  merchantFee: moneyInputSchema.default('0.00'),
  regexValidator: z.string().max(150).nullable().optional(),
  endpointUrl: httpUrlSchema,
  logoUrl: httpUrlSchema.nullable().optional(),
});

export const updateBillerSchema = z.object({
  billerCode: z
    .string()
    .trim()
    .min(3)
    .max(30)
    .regex(/^[A-Z0-9_]+$/, 'billerCode must contain uppercase letters, numbers, or underscores')
    .optional(),
  displayName: z.string().trim().min(2).max(100).optional(),
  category: z.enum(['STREAMING', 'UTILITIES', 'SAAS', 'TELCO']).optional(),
  billingNature: z.enum(['FIXED', 'DYNAMIC']).optional(),
  fixedAmount: moneyInputSchema.optional(),
  bniFee: moneyInputSchema.optional(),
  merchantFee: moneyInputSchema.optional(),
  regexValidator: z.string().max(150).nullable().optional(),
  endpointUrl: httpUrlSchema.optional(),
  logoUrl: httpUrlSchema.nullable().optional(),
});

export const updateBillerStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'MAINTENANCE', 'INACTIVE']),
});

export type CustomerListBillersQueryDTO = z.infer<typeof customerListBillersQuerySchema>;
export type AdminListBillersQueryDTO = z.infer<typeof adminListBillersQuerySchema>;
export type CreateBillerDTO = z.infer<typeof createBillerSchema>;
export type UpdateBillerDTO = z.infer<typeof updateBillerSchema>;

export interface CustomerBillerDTO {
  billerId: number;
  billerCode: string;
  displayName: string;
  category: BillerCategory;
  billingNature: BillingNature;
  fixedAmount: string;
  bniFee: string;
  merchantFee: string;
  totalEstimated: string;
  regexValidator: string | null;
  logoUrl: string | null;
  status: BillerStatus;
}

export interface AdminBillerDTO extends CustomerBillerDTO {
  endpointUrl: string;
  createdAt: string;
}

export interface BillInquiryResponseDTO {
  billerId: number;
  billerCode: string;
  customerRefNumber: string;
  billingNature: BillingNature;
  amount: string;
  bniFee: string;
  totalPayable: string;
  currency: 'IDR';
  customerName?: string;
}
