import { AppDataSource } from '../../db/data-source';
import { directApiClient } from '../../lib/direct-api-client';
import { BadRequestError, ConflictError } from '../../lib/errors';
import { formatWibYearMonth } from '../../lib/formatters';
import { logger } from '../../lib/logger';
import { Decimal, Money } from '../../lib/money';
import { AccountEntity } from '../accounts/accounts.model';
import { AdminUserEntity } from '../auth/auth.model';
import { BillerEntity } from '../billers/billers.model';
import { NotificationPreferenceEntity } from '../notifications/notifications.model';
import { NotificationsService } from '../notifications/notifications.service';
import {
  ManualReminderEntity,
  SubscriptionMandateEntity,
} from '../subscriptions/subscriptions.model';
import { TransactionLogEntity } from '../transactions/transactions.model';
import { TransactionsService } from '../transactions/transactions.service';
import {
  DebitBatchSummaryDTO,
  isValidIsoCalendarDate,
  ReminderBatchSummaryDTO,
  RetryBatchSummaryDTO,
  SchedulerJobName,
  SchedulerStatusDTO,
} from './scheduler.model';

function getWibDateParts(date: Date): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  return {
    year: Number(parts.find((p) => p.type === 'year')!.value),
    month: Number(parts.find((p) => p.type === 'month')!.value),
    day: Number(parts.find((p) => p.type === 'day')!.value),
  };
}

function getTodayWibString(referenceDate: Date = new Date()): string {
  const { year, month, day } = getWibDateParts(referenceDate);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function resolveBusinessDateWib(targetDate?: string): string {
  if (!targetDate) {
    return getTodayWibString();
  }
  if (!isValidIsoCalendarDate(targetDate)) {
    throw new BadRequestError(
      'VALIDATION_ERROR',
      'targetDate must be a valid YYYY-MM-DD calendar date'
    );
  }
  return targetDate;
}

/**
 * Matches a mandate's billingCycleDay (1..31) against targetDate in Asia/Jakarta (UTC+7),
 * clamping days 29/30/31 to the final calendar day of shorter months (e.g. Feb 28/29, Apr 30).
 */
export function isBillingDayMatch(billingCycleDay: number, targetDate: Date): boolean {
  const { year, month, day } = getWibDateParts(targetDate);
  const lastDayOfMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return billingCycleDay === day || (day === lastDayOfMonth && billingCycleDay > lastDayOfMonth);
}

/**
 * Generates a deterministic monthly Day-H idempotency key (<= 64 chars):
 * `subsync-m{mandateId}-{YYYY-MM}`.
 */
export function buildMonthlyIdempotencyKey(mandateId: number, targetDate: Date | string): string {
  let periodKey: string;
  if (typeof targetDate === 'string') {
    if (/^\d{4}-\d{2}/.test(targetDate)) {
      periodKey = targetDate.slice(0, 7);
    } else {
      const parsed = new Date(targetDate);
      const { year, month } = getWibDateParts(parsed);
      periodKey = `${year}-${String(month).padStart(2, '0')}`;
    }
  } else {
    const { year, month } = getWibDateParts(targetDate);
    periodKey = `${year}-${String(month).padStart(2, '0')}`;
  }
  return `subsync-m${mandateId}-${periodKey}`;
}

/**
 * Orchestrates Asia/Jakarta daily early-warning H-X notifications (05:00 WIB),
 * automated Day-H direct debit runs (05:15 WIB), and daily retry-queue sweeps (05:30 WIB)
 * with in-process overlap locks.
 */
export class SchedulerService {
  private readonly activeLocks = new Set<SchedulerJobName>();
  private readonly lastRuns: SchedulerStatusDTO['lastRuns'] = {
    DAILY_REMINDERS: null,
    DAILY_AUTO_DEBIT: null,
    DAILY_RETRY_QUEUE: null,
  };

  constructor(
    private readonly transactionsService = new TransactionsService(),
    private readonly notificationsService = new NotificationsService()
  ) {}

  private acquireLock(jobName: SchedulerJobName): void {
    if (this.activeLocks.has(jobName)) {
      throw new ConflictError('JOB_ALREADY_RUNNING', `Scheduler job ${jobName} is already running`);
    }
    this.activeLocks.add(jobName);
  }

  private async resolveMandateBiller(mandate: SubscriptionMandateEntity): Promise<BillerEntity | null> {
    if (mandate.biller) {
      return mandate.biller;
    }
    return AppDataSource.getRepository(BillerEntity).findOne({
      where: { billerId: mandate.billerId },
    });
  }

  private async resolveMandateAccount(
    mandate: SubscriptionMandateEntity
  ): Promise<AccountEntity | null> {
    if (mandate.account) {
      return mandate.account;
    }
    return AppDataSource.getRepository(AccountEntity).findOne({
      where: { accountId: mandate.accountId },
    });
  }

  private async notifyOpsBatchIssues(summary: DebitBatchSummaryDTO): Promise<void> {
    try {
      const activeOpsAdmins = await AppDataSource.getRepository(AdminUserEntity).find({
        where: { role: 'ADMIN_OPS', status: 'ACTIVE' },
      });

      for (const admin of activeOpsAdmins) {
        try {
          await this.notificationsService.send({
            adminId: admin.adminId,
            category: 'OPERATIONS',
            eventType: 'BATCH_DEBIT_ALERT',
            title: `Day-H Batch Alert (${summary.businessDateWib})`,
            body: `Batch completed with ${summary.failed} failed and ${summary.queuedForRetry} retry-queued debits (${summary.succeeded}/${summary.eligibleMandates} succeeded).`,
            referenceType: 'SCHEDULER_BATCH',
            referenceId: summary.businessDateWib,
            channel: 'IN_APP',
            metadata: { ...summary },
          });
        } catch (err) {
          logger.warn('Non-blocking admin batch alert failed', {
            adminId: admin.adminId,
            businessDateWib: summary.businessDateWib,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    } catch (err) {
      logger.warn('Failed querying active ADMIN_OPS users for batch alert', {
        businessDateWib: summary.businessDateWib,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /** Returns live scheduler status, timezone, active job locks, and last run summaries. */
  getStatus(): SchedulerStatusDTO {
    return {
      cronEnabled: process.env.NODE_ENV !== 'test' && process.env.SCHEDULER_ENABLED === 'true',
      timezone: process.env.TZ || 'Asia/Jakarta',
      activeLocks: Array.from(this.activeLocks),
      lastRuns: {
        DAILY_REMINDERS: this.lastRuns.DAILY_REMINDERS,
        DAILY_AUTO_DEBIT: this.lastRuns.DAILY_AUTO_DEBIT,
        DAILY_RETRY_QUEUE: this.lastRuns.DAILY_RETRY_QUEUE,
      },
    };
  }

  /** Executes the 05:00 WIB H-X early-warning notification batch for eligible ACTIVE mandates. */
  async runReminderBatch(targetDate?: string): Promise<ReminderBatchSummaryDTO> {
    const businessDateWib = resolveBusinessDateWib(targetDate);
    this.acquireLock('DAILY_REMINDERS');

    try {
      const [activeMandates, prefs] = await Promise.all([
        AppDataSource.getRepository(SubscriptionMandateEntity).find({
          where: { status: 'ACTIVE' },
          relations: ['biller', 'account', 'user'],
          order: { mandateId: 'ASC' },
        }),
        AppDataSource.getRepository(NotificationPreferenceEntity).find(),
      ]);

      const prefByUserId = new Map<number, NotificationPreferenceEntity>();
      for (const p of prefs) {
        prefByUserId.set(p.userId, p);
      }

      const [baseYear, baseMonth, baseDay] = businessDateWib.split('-').map(Number);

      let matchedMandates = 0;
      let notificationsSent = 0;
      let skippedSilentMode = 0;
      let priceHikeWarnings = 0;
      let failures = 0;

      for (const mandate of activeMandates) {
        if (!mandate.isBiometricVerified) {
          continue;
        }

        const [biller, account] = await Promise.all([
          this.resolveMandateBiller(mandate),
          this.resolveMandateAccount(mandate),
        ]);

        if (!biller || biller.status !== 'ACTIVE' || !account || account.status !== 'ACTIVE') {
          continue;
        }

        const pref = prefByUserId.get(mandate.userId);
        const daysBefore = pref?.daysBefore ?? 3;
        const isEnabled = pref?.isEnabled ?? true;
        const alertOnPriceHike = pref?.alertOnPriceHike ?? true;

        const targetUtc = new Date(Date.UTC(baseYear, baseMonth - 1, baseDay + daysBefore));
        const dueDateWibStr = `${targetUtc.getUTCFullYear()}-${String(targetUtc.getUTCMonth() + 1).padStart(2, '0')}-${String(targetUtc.getUTCDate()).padStart(2, '0')}`;
        const dueDateWib = new Date(`${dueDateWibStr}T05:00:00.000+07:00`);

        if (!isBillingDayMatch(mandate.billingCycleDay, dueDateWib)) {
          continue;
        }

        matchedMandates += 1;

        if (!isEnabled) {
          skippedSilentMode += 1;
          continue;
        }

        try {
          const upcomingAmount = await (async (): Promise<Decimal> => {
            if (biller.billingNature === 'FIXED') {
              return Money.from(biller.fixedAmount);
            }
            const inquiry = await directApiClient.inquiryBill(biller.endpointUrl, {
              billerCode: biller.billerCode,
              customerRefNumber: mandate.customerRefNumber,
            });
            return Money.from(inquiry.amount);
          })();

          // BE-06: Always persist or clear detected price hike regardless of alertOnPriceHike
          const hikeEval = this.notificationsService.evaluatePriceHike(
            Money.from(mandate.lastDetectedAmount),
            upcomingAmount
          );
          const mandateRepo = AppDataSource.getRepository(SubscriptionMandateEntity);
          if (hikeEval.isPriceHike) {
            if (
              mandate.priceHikeAmount === null ||
              mandate.priceHikeAmount === undefined ||
              !Money.eq(mandate.priceHikeAmount, upcomingAmount)
            ) {
              mandate.priceHikeAmount = upcomingAmount;
              mandate.priceHikeDetectedAt = new Date();
              await mandateRepo.save(mandate);
            }
          } else if (mandate.priceHikeAmount !== null && mandate.priceHikeAmount !== undefined) {
            mandate.priceHikeAmount = null;
            mandate.priceHikeDetectedAt = null;
            await mandateRepo.save(mandate);
          }

          const payload = this.notificationsService.buildReminderPayload({
            userId: mandate.userId,
            mandateId: mandate.mandateId,
            billerDisplayName: biller.displayName,
            previousAmount: mandate.lastDetectedAmount,
            upcomingAmount,
            bniFee: biller.bniFee,
            accountBalance: account.balance,
            daysBefore,
            isEnabled,
            alertOnPriceHike,
            businessDateWib,
            dueDate: dueDateWibStr,
          });

          if (payload) {
            const result = await this.notificationsService.send(payload);
            if (!result.deduplicated) {
              notificationsSent += 1;
              if (payload.eventType === 'PRICE_HIKE_ALERT') {
                priceHikeWarnings += 1;
              }
            }
          }
        } catch (err) {
          failures += 1;
          logger.warn('Reminder processing failed for mandate', {
            mandateId: mandate.mandateId,
            businessDateWib,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      // BE-13: Dispatch MANUAL_REMINDER notifications for ACTIVE manual reminders (no inquiry, no debit)
      const activeManualReminders = await AppDataSource.getRepository(ManualReminderEntity).find({
        where: { status: 'ACTIVE' },
        relations: ['biller'],
        order: { reminderId: 'ASC' },
      });
      const billerRepo = AppDataSource.getRepository(BillerEntity);

      for (const reminder of activeManualReminders) {
        const biller =
          reminder.biller ??
          (await billerRepo.findOne({ where: { billerId: reminder.billerId } }));
        if (!biller || biller.status === 'INACTIVE') {
          continue;
        }

        const pref = prefByUserId.get(reminder.userId);
        const daysBefore = pref?.daysBefore ?? 3;
        const isEnabled = pref?.isEnabled ?? true;

        const targetUtc = new Date(Date.UTC(baseYear, baseMonth - 1, baseDay + daysBefore));
        const dueDateWibStr = `${targetUtc.getUTCFullYear()}-${String(targetUtc.getUTCMonth() + 1).padStart(2, '0')}-${String(targetUtc.getUTCDate()).padStart(2, '0')}`;
        const dueDateWib = new Date(`${dueDateWibStr}T05:00:00.000+07:00`);

        if (!isBillingDayMatch(reminder.dueDay, dueDateWib) || !isEnabled) {
          continue;
        }

        try {
          const result = await this.notificationsService.send({
            userId: reminder.userId,
            category: 'SUBSCRIPTION',
            eventType: 'MANUAL_REMINDER',
            title: `Pengingat bayar: ${biller.displayName}`,
            body: `Tagihan ${biller.displayName} (${reminder.customerRefNumber}) jatuh tempo tanggal ${reminder.dueDay}. Bayar manual lewat wondr, ya.`,
            referenceType: 'MANUAL_REMINDER',
            referenceId: String(reminder.reminderId),
            channel: 'BOTH',
            dedupKey: `manual-reminder:r${reminder.reminderId}:${businessDateWib}`,
            metadata: {
              reminderId: reminder.reminderId,
              billerId: biller.billerId,
              billerCode: biller.billerCode,
              customerRefNumber: reminder.customerRefNumber,
              dueDate: dueDateWibStr,
            },
          });
          if (!result.deduplicated) {
            notificationsSent += 1;
          }
        } catch (err) {
          failures += 1;
          logger.warn('Manual reminder dispatch failed', {
            reminderId: reminder.reminderId,
            businessDateWib,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      const summary: ReminderBatchSummaryDTO = {
        jobName: 'DAILY_REMINDERS',
        businessDateWib,
        matchedMandates,
        notificationsSent,
        skippedSilentMode,
        priceHikeWarnings,
        failures,
        executedAt: new Date().toISOString(),
      };
      this.lastRuns.DAILY_REMINDERS = summary;
      return summary;
    } finally {
      this.activeLocks.delete('DAILY_REMINDERS');
    }
  }

  /** Executes the 05:15 WIB Day-H automated debit batch with circuit-breaker & idempotency checks. */
  async runDailyDebitBatch(targetDate?: string): Promise<DebitBatchSummaryDTO> {
    const businessDateWib = resolveBusinessDateWib(targetDate);
    this.acquireLock('DAILY_AUTO_DEBIT');

    try {
      const targetDateWib = new Date(`${businessDateWib}T05:00:00.000+07:00`);
      const activeMandates = await AppDataSource.getRepository(SubscriptionMandateEntity).find({
        where: { status: 'ACTIVE' },
        relations: ['biller', 'account', 'user'],
        order: { mandateId: 'ASC' },
      });

      const txRepo = AppDataSource.getRepository(TransactionLogEntity);

      let eligibleMandates = 0;
      let succeeded = 0;
      let failed = 0;
      let queuedForRetry = 0;
      let skippedAlreadySettled = 0;
      const settledVolumes: Decimal[] = [];
      const settledFees: Decimal[] = [];

      for (const mandate of activeMandates) {
        if (!mandate.isBiometricVerified) {
          continue;
        }
        if (!isBillingDayMatch(mandate.billingCycleDay, targetDateWib)) {
          continue;
        }

        const [biller, account] = await Promise.all([
          this.resolveMandateBiller(mandate),
          this.resolveMandateAccount(mandate),
        ]);

        if (!biller || biller.status !== 'ACTIVE' || !account || account.status !== 'ACTIVE') {
          continue;
        }

        eligibleMandates += 1;

        const targetMonth = businessDateWib.slice(0, 7);
        const idempotencyKey = buildMonthlyIdempotencyKey(mandate.mandateId, businessDateWib);
        const existingTx = await txRepo.findOne({ where: { idempotencyKey } });
        if (existingTx?.status === 'SUCCESS' || existingTx?.status === 'PENDING') {
          skippedAlreadySettled += 1;
          continue;
        }
        const mandateTxs = await txRepo.find({
          where: { mandateId: mandate.mandateId },
        });
        const hasBlockingMonthTx = mandateTxs.some((t) => {
          if (formatWibYearMonth(t.executedAt) !== targetMonth) {
            return false;
          }
          if (t.status === 'SUCCESS' || t.status === 'PENDING') {
            return true;
          }
          // Guard against double-debit when a RETRY_QUEUE row with a different key already covers this month (#26)
          return t.status === 'RETRY_QUEUE' && t.idempotencyKey !== idempotencyKey;
        });
        if (hasBlockingMonthTx) {
          skippedAlreadySettled += 1;
          continue;
        }

        try {
          const txResult = await this.transactionsService.executeMandateDebit({
            mandateId: mandate.mandateId,
            idempotencyKey,
          });

          if (txResult.status === 'SUCCESS') {
            succeeded += 1;
            settledVolumes.push(Money.from(txResult.amount));
            settledFees.push(Money.from(txResult.feeAmount));
          } else if (txResult.status === 'RETRY_QUEUE') {
            queuedForRetry += 1;
          } else {
            failed += 1;
          }
        } catch (err) {
          failed += 1;
          logger.error('Unexpected error during Day-H mandate debit', {
            mandateId: mandate.mandateId,
            businessDateWib,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      const summary: DebitBatchSummaryDTO = {
        jobName: 'DAILY_AUTO_DEBIT',
        businessDateWib,
        eligibleMandates,
        succeeded,
        failed,
        queuedForRetry,
        skippedAlreadySettled,
        totalVolumeSettled: Money.toFixed2(Money.sum(settledVolumes)),
        totalBniFeeCollected: Money.toFixed2(Money.sum(settledFees)),
        executedAt: new Date().toISOString(),
      };

      if (failed > 0 || queuedForRetry > 0) {
        await this.notifyOpsBatchIssues(summary);
      }

      this.lastRuns.DAILY_AUTO_DEBIT = summary;
      return summary;
    } finally {
      this.activeLocks.delete('DAILY_AUTO_DEBIT');
    }
  }

  /** Executes the 05:30 WIB daily sweep over eligible RETRY_QUEUE transactions. */
  async runRetryQueueBatch(): Promise<RetryBatchSummaryDTO> {
    this.acquireLock('DAILY_RETRY_QUEUE');

    try {
      const result = await this.transactionsService.processRetryQueue();
      const summary: RetryBatchSummaryDTO = {
        jobName: 'DAILY_RETRY_QUEUE',
        processedCount: result.processedCount,
        succeededCount: result.succeededCount,
        requeuedCount: result.requeuedCount,
        failedCount: result.failedCount,
        executedAt: new Date().toISOString(),
      };
      this.lastRuns.DAILY_RETRY_QUEUE = summary;
      return summary;
    } finally {
      this.activeLocks.delete('DAILY_RETRY_QUEUE');
    }
  }
}

export const schedulerService = new SchedulerService();
