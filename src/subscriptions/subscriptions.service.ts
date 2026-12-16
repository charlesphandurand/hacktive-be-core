import { In } from 'typeorm';
import { AppDataSource } from '../../db/data-source';
import { sha256 } from '../../lib/crypto';
import { directApiClient } from '../../lib/direct-api-client';
import { BadRequestError, ConflictError, NotFoundError } from '../../lib/errors';
import {
  formatMandateNumber,
  formatReferenceNumber,
  formatWibYearMonth,
  getCurrentWibYearMonth,
  getPreviousYearMonth,
  shiftYearMonth,
} from '../../lib/formatters';
import { logger } from '../../lib/logger';
import { Decimal, Money } from '../../lib/money';
import { AccountEntity } from '../accounts/accounts.model';
import { AccountsService } from '../accounts/accounts.service';
import { AuthService } from '../auth/auth.service';
import { BillerEntity } from '../billers/billers.model';
import { BillersService } from '../billers/billers.service';
import { TransactionLogEntity } from '../transactions/transactions.model';
import {
  AmountHistoryItemDTO,
  CalendarFundingSummaryDTO,
  CalendarItemDTO,
  CalendarPaymentStatus,
  CreateManualReminderDTO,
  ListMandatesQueryDTO,
  MandateDetailDTO,
  MandateDTO,
  MandatePriceHikeDTO,
  MandateTransactionSummaryDTO,
  ManualReminderDTO,
  ManualReminderEntity,
  RegisterMandateDTO,
  SubscriptionCalendarDTO,
  SubscriptionMandateEntity,
  UpdateMandateStatusDTO,
} from './subscriptions.model';

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function buildPriceHikeDTO(
  mandate: Pick<
    SubscriptionMandateEntity,
    'status' | 'lastDetectedAmount' | 'priceHikeAmount' | 'priceHikeDetectedAt' | 'createdAt'
  >
): MandatePriceHikeDTO | null {
  if (
    mandate.status === 'TERMINATED' ||
    mandate.priceHikeAmount === null ||
    mandate.priceHikeAmount === undefined
  ) {
    return null;
  }

  const previousDec = Money.from(mandate.lastDetectedAmount);
  const currentDec = Money.from(mandate.priceHikeAmount);
  const increasePercent = Money.toFixed2(Money.percentIncrease(previousDec, currentDec));

  return {
    detected: true,
    previousAmount: Money.toFixed2(previousDec),
    currentAmount: Money.toFixed2(currentDec),
    increasePercent,
    detectedAt: toIso(mandate.priceHikeDetectedAt ?? mandate.createdAt),
  };
}

function getEstimatedPrincipal(
  mandate: Pick<
    SubscriptionMandateEntity,
    'status' | 'lastDetectedAmount' | 'priceHikeAmount'
  >,
  biller: Pick<BillerEntity, 'billingNature' | 'fixedAmount'>
): Decimal {
  if (
    mandate.status !== 'TERMINATED' &&
    mandate.priceHikeAmount !== null &&
    mandate.priceHikeAmount !== undefined
  ) {
    return Money.from(mandate.priceHikeAmount);
  }
  return biller.billingNature === 'FIXED'
    ? Money.from(biller.fixedAmount)
    : Money.from(mandate.lastDetectedAmount);
}

function toMandateDTO(mandate: SubscriptionMandateEntity, biller: BillerEntity): MandateDTO {
  const estimatedPrincipal = getEstimatedPrincipal(mandate, biller);
  const bniFee = Money.from(biller.bniFee);
  const estimatedTotal = Money.add(estimatedPrincipal, bniFee);

  return {
    mandateId: mandate.mandateId,
    mandateNumber: formatMandateNumber(mandate.mandateId, mandate.createdAt),
    accountId: mandate.accountId,
    billerId: mandate.billerId,
    billerCode: biller.billerCode,
    billerName: biller.displayName,
    category: biller.category,
    billingNature: biller.billingNature,
    customerRefNumber: mandate.customerRefNumber,
    billingCycleDay: mandate.billingCycleDay,
    isBiometricVerified: mandate.isBiometricVerified,
    status: mandate.status,
    lastDetectedAmount: Money.toFixed2(mandate.lastDetectedAmount),
    bniFee: Money.toFixed2(bniFee),
    estimatedTotal: Money.toFixed2(estimatedTotal),
    priceHike: buildPriceHikeDTO(mandate),
    createdAt: toIso(mandate.createdAt),
  };
}

function toTransactionSummaryDTO(
  tx: TransactionLogEntity,
  billerCode: string
): MandateTransactionSummaryDTO {
  return {
    transactionId: tx.transactionId,
    amount: Money.toFixed2(tx.amount),
    feeAmount: Money.toFixed2(tx.feeAmount),
    totalDebited: Money.toFixed2(tx.totalDebited),
    status: tx.status,
    responseCode: tx.responseCode,
    failureReason: tx.failureReason,
    failureCode:
      tx.status === 'SUCCESS' || tx.status === 'PENDING' ? null : (tx.failureCode ?? null),
    referenceNumber: formatReferenceNumber(billerCode, tx.transactionId, tx.executedAt),
    retryCount: tx.retryCount,
    idempotencyKey: tx.idempotencyKey,
    executedAt: toIso(tx.executedAt),
  };
}

function toManualReminderDTO(
  reminder: ManualReminderEntity,
  biller: BillerEntity
): ManualReminderDTO {
  return {
    reminderId: reminder.reminderId,
    billerId: reminder.billerId,
    billerCode: biller.billerCode,
    billerName: biller.displayName,
    category: biller.category,
    customerRefNumber: reminder.customerRefNumber,
    dueDay: reminder.dueDay,
    status: reminder.status,
    createdAt: toIso(reminder.createdAt),
  };
}

/**
 * Core service managing biometric-authorized subscription mandates,
 * monthly calendar commitment views, and lifecycle transitions.
 */
export class SubscriptionsService {
  constructor(
    private readonly authService = new AuthService(),
    private readonly accountsService = new AccountsService(),
    private readonly billersService = new BillersService()
  ) {}

  private async resolveBiller(mandate: SubscriptionMandateEntity): Promise<BillerEntity> {
    if (mandate.biller) {
      return mandate.biller;
    }
    const biller = await AppDataSource.getRepository(BillerEntity).findOne({
      where: { billerId: mandate.billerId },
    });
    if (!biller) {
      throw new NotFoundError('BILLER_NOT_FOUND', 'Linked biller not found');
    }
    return biller;
  }

  private async resolveAccount(mandate: SubscriptionMandateEntity): Promise<AccountEntity> {
    if (mandate.account) {
      return mandate.account;
    }
    const account = await AppDataSource.getRepository(AccountEntity).findOne({
      where: { accountId: mandate.accountId },
    });
    if (!account) {
      throw new NotFoundError('ACCOUNT_NOT_FOUND', 'Linked funding account not found');
    }
    return account;
  }

  /**
   * Registers a new auto-debit mandate after verifying account eligibility, biller rules,
   * duplicate constraints, and a one-time cryptographic biometric challenge assertion.
   */
  async registerMandate(userId: number, dto: RegisterMandateDTO): Promise<MandateDTO> {
    // Steps 1-3 MUST run before verifying biometrics so failed prechecks do not burn the single-use challenge.
    await this.accountsService.assertActiveCustomerAccount(userId, dto.accountId);
    const biller = await this.billersService.validateBillerForMandate(
      dto.billerId,
      dto.customerRefNumber
    );

    const mandateRepo = AppDataSource.getRepository(SubscriptionMandateEntity);
    const existing = await mandateRepo.findOne({
      where: {
        userId,
        billerId: dto.billerId,
        customerRefNumber: dto.customerRefNumber,
      },
    });

    if (existing && existing.status !== 'TERMINATED') {
      throw new ConflictError(
        'MANDATE_ALREADY_EXISTS',
        'An active or paused mandate already exists for this biller and customer reference'
      );
    }

    await this.authService.verifyBiometricChallengeAndSignature(userId, dto.biometricAuth);

    const biometricToken = sha256(
      `${userId}:${dto.billerId}:${dto.customerRefNumber}:${dto.biometricAuth.challenge}:${Date.now()}`
    );

    let lastDetectedAmount: Decimal;
    if (biller.billingNature === 'FIXED') {
      lastDetectedAmount = Money.from(biller.fixedAmount);
    } else {
      try {
        const inquiry = await directApiClient.inquiryBill(biller.endpointUrl, {
          billerCode: biller.billerCode,
          customerRefNumber: dto.customerRefNumber,
        });
        lastDetectedAmount = Money.from(inquiry.amount);
      } catch (err) {
        logger.warn('Initial DYNAMIC inquiry failed during mandate registration; defaulting to 0.00', {
          billerCode: biller.billerCode,
          error: err instanceof Error ? err.message : String(err),
        });
        lastDetectedAmount = Money.from('0.00');
      }
    }

    const queryRunner = AppDataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const txMandateRepo = queryRunner.manager.getRepository(SubscriptionMandateEntity);
      const saved =
        existing && existing.status === 'TERMINATED'
          ? await txMandateRepo.save(
              Object.assign(existing, {
                accountId: dto.accountId,
                billingCycleDay: dto.billingCycleDay,
                biometricToken,
                isBiometricVerified: true,
                status: 'ACTIVE' as const,
                lastDetectedAmount,
                priceHikeAmount: null,
                priceHikeDetectedAt: null,
                priceHikeAckAt: null,
                createdAt: new Date(),
              })
            )
          : await txMandateRepo.save(
              txMandateRepo.create({
                userId,
                accountId: dto.accountId,
                billerId: dto.billerId,
                customerRefNumber: dto.customerRefNumber,
                billingCycleDay: dto.billingCycleDay,
                biometricToken,
                isBiometricVerified: true,
                status: 'ACTIVE',
                lastDetectedAmount,
                priceHikeAmount: null,
                priceHikeDetectedAt: null,
                priceHikeAckAt: null,
                createdAt: new Date(),
              })
            );

      await queryRunner.manager.getRepository(ManualReminderEntity).update(
        {
          userId,
          billerId: dto.billerId,
          customerRefNumber: dto.customerRefNumber,
          status: 'ACTIVE',
        },
        { status: 'CANCELLED' }
      );

      await queryRunner.commitTransaction();
      return toMandateDTO(saved, biller);
    } catch (err) {
      await queryRunner.rollbackTransaction();
      throw err;
    } finally {
      await queryRunner.release();
    }
  }

  /** Lists all mandates owned by the authenticated customer with optional status and category filters. */
  async listMandates(userId: number, query?: ListMandatesQueryDTO): Promise<MandateDTO[]> {
    const qb = AppDataSource.getRepository(SubscriptionMandateEntity)
      .createQueryBuilder('m')
      .leftJoinAndSelect('m.biller', 'biller')
      .where('m.userId = :userId', { userId });

    if (query?.status) {
      qb.andWhere('m.status = :status', { status: query.status });
    }
    if (query?.category) {
      qb.andWhere('biller.category = :category', { category: query.category });
    }

    const mandates = await qb.orderBy('m.mandateId', 'ASC').getMany();
    return Promise.all(
      mandates.map(async (mandate) => {
        const biller = await this.resolveBiller(mandate);
        return toMandateDTO(mandate, biller);
      })
    );
  }

  /** Builds a monthly subscription calendar for YYYY-MM with payment statuses, totals, and funding sufficiency. */
  async getCalendar(userId: number, month?: string): Promise<SubscriptionCalendarDTO> {
    const targetMonth = month ?? getCurrentWibYearMonth();
    const previousMonth = getPreviousYearMonth(targetMonth);
    const [yearStr, monthStr] = targetMonth.split('-');
    const year = Number(yearStr);
    const monthNum = Number(monthStr);
    const lastDayOfMonth = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();

    const [allUserMandates, activeAccounts] = await Promise.all([
      AppDataSource.getRepository(SubscriptionMandateEntity).find({
        where: { userId },
        relations: ['biller'],
        order: { mandateId: 'ASC' },
      }),
      AppDataSource.getRepository(AccountEntity).find({
        where: { userId, status: 'ACTIVE' },
        order: { accountId: 'ASC' },
      }),
    ]);

    const visibleMandates = allUserMandates.filter(
      (m) => m.status === 'ACTIVE' || m.status === 'PAUSED'
    );
    const allMandateIds = allUserMandates.map((m) => m.mandateId);

    const allLogs =
      allMandateIds.length > 0
        ? await AppDataSource.getRepository(TransactionLogEntity).find({
            where: { mandateId: In(allMandateIds) },
            order: { executedAt: 'DESC', transactionId: 'DESC' },
          })
        : [];

    // Pick latest transaction per mandate within targetMonth (WIB), and sum previousMonth SUCCESS debits
    const latestTxByMandateInTargetMonth = new Map<number, TransactionLogEntity>();
    const prevMonthPaidAmounts: Decimal[] = [];

    for (const tx of allLogs) {
      const txMonth = formatWibYearMonth(tx.executedAt);
      if (txMonth === targetMonth) {
        if (!latestTxByMandateInTargetMonth.has(tx.mandateId)) {
          latestTxByMandateInTargetMonth.set(tx.mandateId, tx);
        }
      } else if (txMonth === previousMonth && tx.status === 'SUCCESS') {
        prevMonthPaidAmounts.push(Money.from(tx.totalDebited));
      }
    }

    const principalAmounts: Decimal[] = [];
    const feeAmounts: Decimal[] = [];
    const paidAmounts: Decimal[] = [];
    const upcomingAmounts: Decimal[] = [];
    const items: CalendarItemDTO[] = [];

    for (const mandate of visibleMandates) {
      const biller = await this.resolveBiller(mandate);
      const effectiveDueDay = Math.min(mandate.billingCycleDay, lastDayOfMonth);
      const effectiveDueDate = `${yearStr}-${monthStr}-${String(effectiveDueDay).padStart(2, '0')}`;

      const estimatedPrincipal = getEstimatedPrincipal(mandate, biller);
      const bniFee = Money.from(biller.bniFee);
      const estimatedTotal = Money.add(estimatedPrincipal, bniFee);

      const latestTx = latestTxByMandateInTargetMonth.get(mandate.mandateId);
      let paymentStatus: CalendarPaymentStatus;
      let transactionId: number | null = latestTx?.transactionId ?? null;

      if (latestTx?.status === 'SUCCESS') {
        paymentStatus = 'PAID';
        paidAmounts.push(Money.from(latestTx.totalDebited));
      } else if (mandate.status === 'PAUSED') {
        paymentStatus = 'PAUSED';
      } else if (latestTx?.status === 'FAILED') {
        paymentStatus = 'FAILED';
      } else if (latestTx?.status === 'RETRY_QUEUE') {
        paymentStatus = 'RETRY_QUEUE';
      } else {
        paymentStatus = 'UPCOMING';
      }

      if (mandate.status === 'ACTIVE') {
        principalAmounts.push(estimatedPrincipal);
        feeAmounts.push(bniFee);
        if (
          paymentStatus === 'UPCOMING' ||
          paymentStatus === 'FAILED' ||
          paymentStatus === 'RETRY_QUEUE'
        ) {
          upcomingAmounts.push(estimatedTotal);
        }
      }

      items.push({
        mandateId: mandate.mandateId,
        billerId: mandate.billerId,
        billerCode: biller.billerCode,
        displayName: biller.displayName,
        category: biller.category,
        billingNature: biller.billingNature,
        billingCycleDay: mandate.billingCycleDay,
        effectiveDueDate,
        estimatedAmount: Money.toFixed2(estimatedPrincipal),
        bniFee: Money.toFixed2(bniFee),
        estimatedTotal: Money.toFixed2(estimatedTotal),
        status: mandate.status,
        paymentStatus,
        transactionId,
        priceHike: buildPriceHikeDTO(mandate),
      });
    }

    items.sort((a, b) => {
      const dateCmp = a.effectiveDueDate.localeCompare(b.effectiveDueDate);
      return dateCmp !== 0 ? dateCmp : a.mandateId - b.mandateId;
    });

    const totalCommitment = Money.sum(principalAmounts);
    const totalFees = Money.sum(feeAmounts);
    const totalWithFees = Money.add(totalCommitment, totalFees);
    const totalPaidDec = Money.sum(paidAmounts);
    const totalUpcomingDec = Money.sum(upcomingAmounts);
    const paidPlusUpcoming = Money.add(totalPaidDec, totalUpcomingDec);
    const paidPercent = Money.lte(paidPlusUpcoming, 0)
      ? 0
      : Math.round(Money.div(totalPaidDec, paidPlusUpcoming).times(100).toNumber());
    const previousMonthTotalDec = Money.sum(prevMonthPaidAmounts);
    const deltaFromPreviousMonthDec = Money.sub(totalWithFees, previousMonthTotalDec);

    let fundingSummary: CalendarFundingSummaryDTO | null = null;
    if (activeAccounts.length > 0) {
      const activeMandateCountByAccountId = new Map<number, number>();
      for (const m of visibleMandates) {
        if (m.status === 'ACTIVE') {
          activeMandateCountByAccountId.set(
            m.accountId,
            (activeMandateCountByAccountId.get(m.accountId) ?? 0) + 1
          );
        }
      }

      // Select ACTIVE account with the most ACTIVE mandates (tie-break smallest accountId)
      const selectedAccount = [...activeAccounts].sort((a, b) => {
        const countDiff =
          (activeMandateCountByAccountId.get(b.accountId) ?? 0) -
          (activeMandateCountByAccountId.get(a.accountId) ?? 0);
        return countDiff !== 0 ? countDiff : a.accountId - b.accountId;
      })[0];

      const balanceDec = Money.from(selectedAccount.balance);
      const isSufficient = Money.gte(balanceDec, totalUpcomingDec);
      const shortfallDec = isSufficient
        ? Money.from('0.00')
        : Money.sub(totalUpcomingDec, balanceDec);

      fundingSummary = {
        accountId: selectedAccount.accountId,
        accountNumber: selectedAccount.accountNumber,
        accountType: selectedAccount.accountType,
        balance: Money.toFixed2(balanceDec),
        isSufficient,
        shortfall: Money.toFixed2(shortfallDec),
      };
    }

    return {
      month: targetMonth,
      currency: 'IDR',
      totalEstimatedCommitment: Money.toFixed2(totalCommitment),
      totalEstimatedFees: Money.toFixed2(totalFees),
      totalEstimatedWithFees: Money.toFixed2(totalWithFees),
      totalPaid: Money.toFixed2(totalPaidDec),
      totalUpcoming: Money.toFixed2(totalUpcomingDec),
      paidPercent,
      previousMonthTotal: Money.toFixed2(previousMonthTotalDec),
      deltaFromPreviousMonth: Money.toFixed2(deltaFromPreviousMonthDec),
      fundingSummary,
      activeCount: visibleMandates.filter((m) => m.status === 'ACTIVE').length,
      items,
    };
  }

  /** Retrieves full detail of an owned mandate, including linked biller, funding account, recent txs, and 6-month history. */
  async getMandateDetail(userId: number, mandateId: number): Promise<MandateDetailDTO> {
    const mandate = await AppDataSource.getRepository(SubscriptionMandateEntity).findOne({
      where: { mandateId, userId },
      relations: ['biller', 'account'],
    });

    if (!mandate) {
      throw new NotFoundError('MANDATE_NOT_FOUND', 'Subscription mandate not found');
    }

    const txRepo = AppDataSource.getRepository(TransactionLogEntity);
    const [biller, account, recentLogs, successLogs] = await Promise.all([
      this.resolveBiller(mandate),
      this.resolveAccount(mandate),
      txRepo.find({
        where: { mandateId },
        order: { executedAt: 'DESC', transactionId: 'DESC' },
        take: 10,
      }),
      txRepo.find({
        where: { mandateId, status: 'SUCCESS' },
        order: { executedAt: 'DESC', transactionId: 'DESC' },
      }),
    ]);

    const currentWibMonth = getCurrentWibYearMonth();
    const minWibMonth = shiftYearMonth(currentWibMonth, -5);
    const amountByMonth = new Map<string, Decimal>();

    for (const tx of successLogs) {
      const txMonth = formatWibYearMonth(tx.executedAt);
      if (txMonth >= minWibMonth && txMonth <= currentWibMonth && !amountByMonth.has(txMonth)) {
        amountByMonth.set(txMonth, Money.from(tx.amount));
      }
    }

    const amountHistory: AmountHistoryItemDTO[] = Array.from(amountByMonth.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([m, amt]) => ({
        month: m,
        amount: Money.toFixed2(amt),
      }));

    return {
      ...toMandateDTO(mandate, biller),
      account: {
        accountId: account.accountId,
        accountNumber: account.accountNumber,
        accountType: account.accountType,
        currency: account.currency,
        status: account.status,
      },
      biller: {
        billerId: biller.billerId,
        billerCode: biller.billerCode,
        displayName: biller.displayName,
        category: biller.category,
        billingNature: biller.billingNature,
        fixedAmount: Money.toFixed2(biller.fixedAmount),
        bniFee: Money.toFixed2(biller.bniFee),
        status: biller.status,
      },
      recentTransactions: recentLogs.map((tx) => toTransactionSummaryDTO(tx, biller.billerCode)),
      amountHistory,
    };
  }

  /** Acknowledges an active price hike ("Tetap Lanjutkan"), promoting priceHikeAmount to lastDetectedAmount. */
  async acknowledgePriceHike(userId: number, mandateId: number): Promise<MandateDTO> {
    const mandateRepo = AppDataSource.getRepository(SubscriptionMandateEntity);
    const mandate = await mandateRepo.findOne({
      where: { mandateId, userId },
      relations: ['biller'],
    });

    if (!mandate) {
      throw new NotFoundError('MANDATE_NOT_FOUND', 'Subscription mandate not found');
    }

    if (mandate.status === 'TERMINATED') {
      throw new ConflictError(
        'MANDATE_TERMINATED_IRREVERSIBLE',
        'Terminated mandates cannot acknowledge price changes'
      );
    }

    if (mandate.priceHikeAmount === null || mandate.priceHikeAmount === undefined) {
      throw new ConflictError(
        'PRICE_HIKE_NOT_ACTIVE',
        'No active price hike detected for this mandate'
      );
    }

    const biller = await this.resolveBiller(mandate);
    mandate.lastDetectedAmount = Money.from(mandate.priceHikeAmount);
    mandate.priceHikeAmount = null;
    mandate.priceHikeDetectedAt = null;
    mandate.priceHikeAckAt = new Date();

    const saved = await mandateRepo.save(mandate);
    return toMandateDTO(saved, biller);
  }

  /** Creates a manual payment reminder when a biller is unreachable or under maintenance (BE-13). */
  async createManualReminder(
    userId: number,
    dto: CreateManualReminderDTO
  ): Promise<ManualReminderDTO> {
    const biller = await this.billersService.validateBillerForManualReminder(
      dto.billerId,
      dto.customerRefNumber
    );

    const existingMandate = await AppDataSource.getRepository(SubscriptionMandateEntity).findOne({
      where: {
        userId,
        billerId: dto.billerId,
        customerRefNumber: dto.customerRefNumber,
      },
    });
    if (existingMandate && existingMandate.status !== 'TERMINATED') {
      throw new ConflictError(
        'MANDATE_ALREADY_EXISTS',
        'An active or paused mandate already exists for this biller and customer reference'
      );
    }

    const reminderRepo = AppDataSource.getRepository(ManualReminderEntity);
    const existingReminder = await reminderRepo.findOne({
      where: {
        userId,
        billerId: dto.billerId,
        customerRefNumber: dto.customerRefNumber,
        status: 'ACTIVE',
      },
    });
    if (existingReminder) {
      throw new ConflictError(
        'MANUAL_REMINDER_ALREADY_EXISTS',
        'An active manual reminder already exists for this biller and customer reference'
      );
    }

    const saved = await reminderRepo.save(
      reminderRepo.create({
        userId,
        billerId: dto.billerId,
        customerRefNumber: dto.customerRefNumber,
        dueDay: dto.dueDay,
        status: 'ACTIVE',
        createdAt: new Date(),
      })
    );

    return toManualReminderDTO(saved, biller);
  }

  /** Lists ACTIVE manual reminders for the authenticated customer, sorted by dueDay ascending. */
  async listManualReminders(userId: number): Promise<ManualReminderDTO[]> {
    const reminders = await AppDataSource.getRepository(ManualReminderEntity).find({
      where: { userId, status: 'ACTIVE' },
      relations: ['biller'],
      order: { dueDay: 'ASC', reminderId: 'ASC' },
    });

    const billerRepo = AppDataSource.getRepository(BillerEntity);
    return Promise.all(
      reminders.map(async (r) => {
        const biller =
          r.biller ?? (await billerRepo.findOne({ where: { billerId: r.billerId } }));
        if (!biller) {
          throw new NotFoundError('BILLER_NOT_FOUND', 'Linked biller not found');
        }
        return toManualReminderDTO(r, biller);
      })
    );
  }

  /** Soft-cancels an owned manual reminder by setting STATUS = 'CANCELLED'. */
  async cancelManualReminder(userId: number, reminderId: number): Promise<ManualReminderDTO> {
    const reminderRepo = AppDataSource.getRepository(ManualReminderEntity);
    const reminder = await reminderRepo.findOne({
      where: { reminderId, userId },
      relations: ['biller'],
    });

    if (!reminder) {
      throw new NotFoundError('MANUAL_REMINDER_NOT_FOUND', 'Manual reminder not found');
    }

    const biller =
      reminder.biller ??
      (await AppDataSource.getRepository(BillerEntity).findOne({
        where: { billerId: reminder.billerId },
      }));
    if (!biller) {
      throw new NotFoundError('BILLER_NOT_FOUND', 'Linked biller not found');
    }

    reminder.status = 'CANCELLED';
    const saved = await reminderRepo.save(reminder);
    return toManualReminderDTO(saved, biller);
  }

  /** Transitions an owned mandate status (ACTIVE <-> PAUSED -> TERMINATED) while rejecting irreversible edits. */
  async updateMandateStatus(
    userId: number,
    mandateId: number,
    dto: UpdateMandateStatusDTO
  ): Promise<MandateDTO> {
    const mandateRepo = AppDataSource.getRepository(SubscriptionMandateEntity);
    const mandate = await mandateRepo.findOne({
      where: { mandateId, userId },
      relations: ['biller'],
    });

    if (!mandate) {
      throw new NotFoundError('MANDATE_NOT_FOUND', 'Subscription mandate not found');
    }

    if (mandate.status === 'TERMINATED' && dto.status !== 'TERMINATED') {
      throw new ConflictError(
        'MANDATE_TERMINATED_IRREVERSIBLE',
        'Terminated mandates cannot be resumed or paused; please register a new mandate'
      );
    }

    const biller = await this.resolveBiller(mandate);

    if (mandate.status === 'PAUSED' && dto.status === 'ACTIVE' && biller.status === 'INACTIVE') {
      throw new BadRequestError(
        'BILLER_INACTIVE',
        'Cannot resume mandate because the linked biller is inactive'
      );
    }

    if (mandate.status === dto.status) {
      return toMandateDTO(mandate, biller);
    }

    mandate.status = dto.status;
    const saved = await mandateRepo.save(mandate);
    return toMandateDTO(saved, biller);
  }
}

export const subscriptionsService = new SubscriptionsService();
