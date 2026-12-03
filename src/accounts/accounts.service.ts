import { QueryRunner } from 'typeorm';
import { AppDataSource } from '../../db/data-source';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  UnprocessableEntityError,
} from '../../lib/errors';
import { Decimal, Money } from '../../lib/money';
import { AccountEntity, AccountResponseDTO, AccountStatus } from './accounts.model';

function toAccountResponseDTO(account: AccountEntity): AccountResponseDTO {
  return {
    accountId: account.accountId,
    accountNumber: account.accountNumber,
    accountType: account.accountType,
    balance: Money.toFixed2(account.balance),
    currency: account.currency,
    status: account.status,
    createdAt:
      account.createdAt instanceof Date
        ? account.createdAt.toISOString()
        : String(account.createdAt),
  };
}

export class AccountsService {
  async listCustomerAccounts(
    userId: number,
    status?: AccountStatus
  ): Promise<AccountResponseDTO[]> {
    const repo = AppDataSource.getRepository(AccountEntity);
    const where = status ? { userId, status } : { userId };
    const accounts = await repo.find({
      where,
      order: { accountId: 'ASC' },
    });

    return accounts.map(toAccountResponseDTO);
  }

  async getCustomerAccountById(userId: number, accountId: number): Promise<AccountResponseDTO> {
    const repo = AppDataSource.getRepository(AccountEntity);
    const account = await repo.findOne({
      where: { accountId, userId },
    });

    if (!account) {
      throw new NotFoundError('ACCOUNT_NOT_FOUND', 'Account not found');
    }

    return toAccountResponseDTO(account);
  }

  async checkBalanceAdequacy(
    accountId: number,
    requiredAmount: Decimal
  ): Promise<{ adequate: boolean; currentBalance: Decimal; accountStatus: string }> {
    if (!Money.isPositive(requiredAmount)) {
      throw new BadRequestError('INVALID_MONEY_VALUE', 'Required amount must be greater than zero');
    }

    const repo = AppDataSource.getRepository(AccountEntity);
    const account = await repo.findOne({
      where: { accountId },
    });

    if (!account) {
      throw new NotFoundError('ACCOUNT_NOT_FOUND', 'Account not found');
    }

    const currentBalance = Money.from(account.balance);
    if (account.status !== 'ACTIVE') {
      return {
        adequate: false,
        currentBalance,
        accountStatus: account.status,
      };
    }

    return {
      adequate: Money.gte(currentBalance, requiredAmount),
      currentBalance,
      accountStatus: account.status,
    };
  }

  async debitAccountAtomic(
    queryRunner: QueryRunner,
    accountId: number,
    totalDebited: Decimal
  ): Promise<{ previousBalance: Decimal; newBalance: Decimal }> {
    if (!Money.isPositive(totalDebited)) {
      throw new BadRequestError('INVALID_MONEY_VALUE', 'Debit amount must be greater than zero');
    }

    const account = await queryRunner.manager
      .createQueryBuilder(AccountEntity, 'a')
      .setLock('pessimistic_write')
      .where('a.accountId = :accountId', { accountId })
      .getOne();

    if (!account) {
      throw new NotFoundError('ACCOUNT_NOT_FOUND', 'Account not found');
    }

    if (account.status !== 'ACTIVE') {
      throw new ConflictError('ACCOUNT_NOT_ELIGIBLE', `Account status is ${account.status}`);
    }

    const previousBalance = Money.from(account.balance);
    if (!Money.gte(previousBalance, totalDebited)) {
      throw new UnprocessableEntityError(
        'INSUFFICIENT_BALANCE',
        'Account balance is insufficient for this debit'
      );
    }

    const newBalance = Money.sub(previousBalance, totalDebited);
    account.balance = newBalance;
    await queryRunner.manager.save(AccountEntity, account);

    return { previousBalance, newBalance };
  }

  async creditAccountAtomic(
    queryRunner: QueryRunner,
    accountId: number,
    refundAmount: Decimal
  ): Promise<{ previousBalance: Decimal; newBalance: Decimal }> {
    if (!Money.isPositive(refundAmount)) {
      throw new BadRequestError('INVALID_MONEY_VALUE', 'Refund amount must be greater than zero');
    }

    const account = await queryRunner.manager
      .createQueryBuilder(AccountEntity, 'a')
      .setLock('pessimistic_write')
      .where('a.accountId = :accountId', { accountId })
      .getOne();

    if (!account) {
      throw new NotFoundError('ACCOUNT_NOT_FOUND', 'Account not found');
    }

    const previousBalance = Money.from(account.balance);
    const newBalance = Money.add(previousBalance, refundAmount);
    account.balance = newBalance;
    await queryRunner.manager.save(AccountEntity, account);

    return { previousBalance, newBalance };
  }

  async assertActiveCustomerAccount(userId: number, accountId: number): Promise<AccountEntity> {
    const repo = AppDataSource.getRepository(AccountEntity);
    const account = await repo.findOne({
      where: { accountId, userId },
    });

    if (!account) {
      throw new NotFoundError('ACCOUNT_NOT_FOUND', 'Account not found');
    }

    if (account.status !== 'ACTIVE') {
      throw new UnprocessableEntityError(
        'ACCOUNT_NOT_ACTIVE',
        `Account status is ${account.status} and cannot fund mandates`
      );
    }

    return account;
  }
}
