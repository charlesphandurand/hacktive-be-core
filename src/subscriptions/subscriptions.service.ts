import { AppDataSource } from '../../db/data-source';
import { sha256 } from '../../lib/crypto';
import { BadRequestError, ConflictError, NotFoundError } from '../../lib/errors';
import { Decimal, Money } from '../../lib/money';
import { AccountEntity } from '../accounts/accounts.model';
import { AccountsService } from '../accounts/accounts.service';
import { AuthService } from '../auth/auth.service';
import { BillerEntity } from '../billers/billers.model';
import { BillersService } from '../billers/billers.service';
import { TransactionLogEntity } from '../transactions/transactions.model';
import {
  CalendarItemDTO,
  ListMandatesQueryDTO,
  MandateDetailDTO,
  MandateDTO,
  MandateTransactionSummaryDTO,
  RegisterMandateDTO,
  SubscriptionCalendarDTO,
  SubscriptionMandateEntity,
  UpdateMandateStatusDTO,
} from './subscriptions.model';

function getCurrentWibMonth(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(new Date());
  const year = parts.find((p) => p.type === 'year')!.value;
  const month = parts.find((p) => p.type === 'month')!.value;
  return `${year}-${month}`;
}

function getEstimatedPrincipal(
  mandate: Pick<SubscriptionMandateEntity, 'lastDetectedAmount'>,
  biller: Pick<BillerEntity, 'billingNature' | 'fixedAmount'>
): Decimal {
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
    createdAt:
      mandate.createdAt instanceof Date
        ? mandate.createdAt.toISOString()
        : new Date(mandate.createdAt).toISOString(),
  };
}

function toTransactionSummaryDTO(tx: TransactionLogEntity): MandateTransactionSummaryDTO {
  return {
    transactionId: tx.transactionId,
    amount: Money.toFixed2(tx.amount),
    feeAmount: Money.toFixed2(tx.feeAmount),
    totalDebited: Money.toFixed2(tx.totalDebited),
    status: tx.status,
    responseCode: tx.responseCode,
    failureReason: tx.failureReason,
    retryCount: tx.retryCount,
    idempotencyKey: tx.idempotencyKey,
    executedAt:
      tx.executedAt instanceof Date
        ? tx.executedAt.toISOString()
        : new Date(tx.executedAt).toISOString(),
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
    const lastDetectedAmount =
      biller.billingNature === 'FIXED' ? Money.from(biller.fixedAmount) : Money.from('0.00');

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
              })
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

  /** Builds a monthly subscription calendar for YYYY-MM with month-end clamping and exact decimal.js totals. */
  async getCalendar(userId: number, month?: string): Promise<SubscriptionCalendarDTO> {
    const targetMonth = month ?? getCurrentWibMonth();
    const [yearStr, monthStr] = targetMonth.split('-');
    const year = Number(yearStr);
    const monthNum = Number(monthStr);
    const lastDayOfMonth = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();

    const activeMandates = await AppDataSource.getRepository(SubscriptionMandateEntity)
      .createQueryBuilder('m')
      .leftJoinAndSelect('m.biller', 'biller')
      .where('m.userId = :userId', { userId })
      .andWhere('m.status = :status', { status: 'ACTIVE' })
      .orderBy('m.mandateId', 'ASC')
      .getMany();

    const principalAmounts: Decimal[] = [];
    const feeAmounts: Decimal[] = [];
    const items: CalendarItemDTO[] = [];

    for (const mandate of activeMandates) {
      const biller = await this.resolveBiller(mandate);
      const effectiveDueDay = Math.min(mandate.billingCycleDay, lastDayOfMonth);
      const effectiveDueDate = `${yearStr}-${monthStr}-${String(effectiveDueDay).padStart(2, '0')}`;

      const estimatedPrincipal = getEstimatedPrincipal(mandate, biller);
      const bniFee = Money.from(biller.bniFee);
      const estimatedTotal = Money.add(estimatedPrincipal, bniFee);

      principalAmounts.push(estimatedPrincipal);
      feeAmounts.push(bniFee);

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
      });
    }

    items.sort((a, b) => {
      const dateCmp = a.effectiveDueDate.localeCompare(b.effectiveDueDate);
      return dateCmp !== 0 ? dateCmp : a.mandateId - b.mandateId;
    });

    const totalCommitment = Money.sum(principalAmounts);
    const totalFees = Money.sum(feeAmounts);
    const totalWithFees = Money.add(totalCommitment, totalFees);

    return {
      month: targetMonth,
      currency: 'IDR',
      totalEstimatedCommitment: Money.toFixed2(totalCommitment),
      totalEstimatedFees: Money.toFixed2(totalFees),
      totalEstimatedWithFees: Money.toFixed2(totalWithFees),
      activeCount: items.length,
      items,
    };
  }

  /** Retrieves full detail of an owned mandate, including linked biller, funding account, and recent transactions. */
  async getMandateDetail(userId: number, mandateId: number): Promise<MandateDetailDTO> {
    const mandate = await AppDataSource.getRepository(SubscriptionMandateEntity).findOne({
      where: { mandateId, userId },
      relations: ['biller', 'account'],
    });

    if (!mandate) {
      throw new NotFoundError('MANDATE_NOT_FOUND', 'Subscription mandate not found');
    }

    const [biller, account, recentLogs] = await Promise.all([
      this.resolveBiller(mandate),
      this.resolveAccount(mandate),
      AppDataSource.getRepository(TransactionLogEntity).find({
        where: { mandateId },
        order: { executedAt: 'DESC', transactionId: 'DESC' },
        take: 10,
      }),
    ]);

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
      recentTransactions: recentLogs.map(toTransactionSummaryDTO),
    };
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
