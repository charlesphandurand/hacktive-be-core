import { z } from 'zod';

export type SchedulerJobName = 'DAILY_REMINDERS' | 'DAILY_AUTO_DEBIT' | 'DAILY_RETRY_QUEUE';

export function isValidIsoCalendarDate(value: string): boolean {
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

export const calendarDateSchema = z
  .string()
  .trim()
  .refine(isValidIsoCalendarDate, 'targetDate must be a valid YYYY-MM-DD calendar date');

export const runBatchBodySchema = z
  .object({
    targetDate: calendarDateSchema.optional(),
  })
  .optional()
  .default({});

export type RunBatchBodyDTO = z.infer<typeof runBatchBodySchema>;

export interface ReminderBatchSummaryDTO {
  jobName: 'DAILY_REMINDERS';
  businessDateWib: string;
  matchedMandates: number;
  notificationsSent: number;
  skippedSilentMode: number;
  priceHikeWarnings: number;
  failures: number;
  executedAt: string;
}

export interface DebitBatchSummaryDTO {
  jobName: 'DAILY_AUTO_DEBIT';
  businessDateWib: string;
  eligibleMandates: number;
  succeeded: number;
  failed: number;
  queuedForRetry: number;
  skippedAlreadySettled: number;
  totalVolumeSettled: string;
  totalBniFeeCollected: string;
  executedAt: string;
}

export interface RetryBatchSummaryDTO {
  jobName: 'DAILY_RETRY_QUEUE';
  processedCount: number;
  succeededCount: number;
  requeuedCount: number;
  failedCount: number;
  executedAt: string;
}

export interface SchedulerStatusDTO {
  cronEnabled: boolean;
  timezone: string;
  activeLocks: SchedulerJobName[];
  lastRuns: {
    DAILY_REMINDERS: ReminderBatchSummaryDTO | null;
    DAILY_AUTO_DEBIT: DebitBatchSummaryDTO | null;
    DAILY_RETRY_QUEUE: RetryBatchSummaryDTO | null;
  };
}
