import { z } from 'zod';
import { BillerCategory } from '../billers/billers.model';
import { TransactionStatus } from '../transactions/transactions.model';

function isValidCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [year, month, day] = value.split('-').map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day
  );
}

export const analyticsDateSchema = z
  .string()
  .trim()
  .refine(isValidCalendarDate, 'Date must be a valid YYYY-MM-DD calendar date');

export const fbiSummaryQuerySchema = z.object({
  fromDate: analyticsDateSchema.optional(),
  toDate: analyticsDateSchema.optional(),
  granularity: z.enum(['daily', 'monthly']).default('daily'),
});

export const billerAnalyticsQuerySchema = z.object({
  fromDate: analyticsDateSchema.optional(),
  toDate: analyticsDateSchema.optional(),
  category: z.enum(['STREAMING', 'UTILITIES', 'SAAS', 'TELCO']).optional(),
});

export const exportFbiQuerySchema = z.object({
  fromDate: analyticsDateSchema.optional(),
  toDate: analyticsDateSchema.optional(),
  format: z.enum(['csv']).default('csv'),
});

export type FbiGranularity = 'daily' | 'monthly';
export type FbiSummaryQueryDTO = z.infer<typeof fbiSummaryQuerySchema>;
export type BillerAnalyticsQueryDTO = z.infer<typeof billerAnalyticsQuerySchema>;
export type ExportFbiQueryDTO = z.infer<typeof exportFbiQuerySchema>;

export interface FbiSeriesBucketDTO {
  period: string;
  successfulDebits: number;
  volumeRupiah: string;
  feeBasedIncome: string;
}

export interface FbiSummaryDTO {
  fromDate: string;
  toDate: string;
  granularity: FbiGranularity;
  currency: string;
  summary: {
    totalTransactions: number;
    successfulDebits: number;
    failedDebits: number;
    retryQueueDebits: number;
    successRatePercent: string;
    totalVolumeRupiah: string;
    totalFeeBasedIncome: string;
  };
  series: FbiSeriesBucketDTO[];
}

export interface BillerPerformanceDTO {
  billerId: number;
  billerCode: string;
  displayName: string;
  category: BillerCategory;
  activeMandatesCount: number;
  totalTransactions: number;
  successfulDebits: number;
  failedDebits: number;
  successRatePercent: string;
  totalVolumeRupiah: string;
  bniFeeBasedIncome: string;
}

export interface CategoryPerformanceDTO {
  category: BillerCategory;
  totalTransactions: number;
  totalVolumeRupiah: string;
  bniFeeBasedIncome: string;
}

export interface BillerAnalyticsDTO {
  currency: string;
  byBiller: BillerPerformanceDTO[];
  byCategory: CategoryPerformanceDTO[];
}

export interface MandateKpisDTO {
  totalActiveCustomers: number;
  customersWithOver3Mandates: number;
  over3MandatesAdoptionPercent: string;
  mandatesByStatus: {
    active: number;
    paused: number;
    terminated: number;
  };
  biometricVerifiedPercent: string;
}

export interface CsvExportResult {
  filename: string;
  csvContent: string;
}

export interface ExportCsvTransactionRow {
  transactionId: number;
  executedAt: Date;
  billerCode: string;
  billerName: string;
  category: string;
  status: TransactionStatus;
  amount: string;
  feeAmount: string;
  totalDebited: string;
  idempotencyKey: string;
}
