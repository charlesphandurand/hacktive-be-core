import crypto from 'crypto';
import { DataSource, EntityManager, EntityTarget, ObjectLiteral, QueryRunner } from 'typeorm';
import { Decimal, Money } from '../../lib/money';
import { AccountEntity, AccountStatus } from '../../src/accounts/accounts.model';

function makeOracleError(errorNum: number, message: string): Error & { errorNum: number } {
  const err = new Error(`ORA-${String(errorNum).padStart(5, '0')}: ${message}`) as Error & {
    errorNum: number;
  };
  err.errorNum = errorNum;
  return err;
}

interface AccountsStoreSnapshot {
  accounts: AccountEntity[];
  nextAccountId: number;
}

/**
 * Deterministic in-memory store simulating Oracle 23ai ACCOUNTS constraints,
 * decimal.js balances, transaction snapshots, and per-row pessimistic_write locks.
 */
export class InMemoryAccountsStore {
  public accounts: AccountEntity[] = [];
  public nextAccountId = 1;
  private rowLocks = new Map<number, string>();
  private lockWaiters = new Map<number, Array<() => void>>();

  reset(): void {
    this.accounts = [];
    this.nextAccountId = 1;
    this.rowLocks.clear();
    this.lockWaiters.clear();
  }

  snapshot(): AccountsStoreSnapshot {
    return {
      accounts: this.accounts.map((a) =>
        Object.assign(new AccountEntity(), {
          ...a,
          balance: Money.from(a.balance),
          createdAt: new Date(a.createdAt.getTime()),
        })
      ),
      nextAccountId: this.nextAccountId,
    };
  }

  restore(snap: AccountsStoreSnapshot): void {
    this.accounts = snap.accounts.map((a) =>
      Object.assign(new AccountEntity(), {
        ...a,
        balance: Money.from(a.balance),
        createdAt: new Date(a.createdAt.getTime()),
      })
    );
    this.nextAccountId = snap.nextAccountId;
  }

  async acquireRowLock(accountId: number, ownerToken: string): Promise<void> {
    while (this.rowLocks.has(accountId) && this.rowLocks.get(accountId) !== ownerToken) {
      await new Promise<void>((resolve) => {
        const queue = this.lockWaiters.get(accountId) ?? [];
        queue.push(resolve);
        this.lockWaiters.set(accountId, queue);
      });
    }
    this.rowLocks.set(accountId, ownerToken);
  }

  releaseRowLocks(ownerToken: string): void {
    for (const [accountId, lockOwner] of Array.from(this.rowLocks.entries())) {
      if (lockOwner === ownerToken) {
        this.rowLocks.delete(accountId);
        const queue = this.lockWaiters.get(accountId);
        if (queue && queue.length > 0) {
          const next = queue.shift()!;
          if (queue.length === 0) {
            this.lockWaiters.delete(accountId);
          }
          next();
        }
      }
    }
  }

  insertAccount(input: {
    userId: number;
    accountNumber: string;
    accountType?: string;
    balance: Decimal.Value;
    currency?: string;
    status?: AccountStatus;
    createdAt?: Date;
  }): AccountEntity {
    const status = (input.status ?? 'ACTIVE') as AccountStatus;
    if (!['ACTIVE', 'DORMANT', 'BLOCKED'].includes(status)) {
      throw makeOracleError(2290, 'check constraint (chk_accounts_status) violated');
    }
    const parsedBalance = Money.from(input.balance);
    if (Money.lt(parsedBalance, 0)) {
      throw makeOracleError(2290, 'check constraint (chk_accounts_balance) violated');
    }
    if (this.accounts.some((a) => a.accountNumber === input.accountNumber)) {
      throw makeOracleError(1, 'unique constraint violated on ACCOUNTS.ACCOUNT_NUMBER');
    }

    const entity = Object.assign(new AccountEntity(), {
      accountId: this.nextAccountId++,
      userId: input.userId,
      accountNumber: input.accountNumber,
      accountType: input.accountType ?? 'TAPLUS',
      balance: parsedBalance,
      currency: input.currency ?? 'IDR',
      status,
      createdAt: input.createdAt ?? new Date('2026-12-01T00:00:00.000Z'),
    });
    this.accounts.push(entity);
    return entity;
  }

  saveAccount(entity: Partial<AccountEntity>): AccountEntity {
    if (entity.accountId) {
      const idx = this.accounts.findIndex((a) => a.accountId === entity.accountId);
      if (idx >= 0) {
        const nextStatus = (entity.status ?? this.accounts[idx].status) as AccountStatus;
        if (!['ACTIVE', 'DORMANT', 'BLOCKED'].includes(nextStatus)) {
          throw makeOracleError(2290, 'check constraint (chk_accounts_status) violated');
        }
        const nextBalance =
          entity.balance !== undefined
            ? Money.from(entity.balance)
            : Money.from(this.accounts[idx].balance);
        if (Money.lt(nextBalance, 0)) {
          throw makeOracleError(2290, 'check constraint (chk_accounts_balance) violated');
        }
        const updated = Object.assign(this.accounts[idx], entity, {
          balance: nextBalance,
          status: nextStatus,
        });
        this.accounts[idx] = updated;
        return updated;
      }
    }
    return this.insertAccount({
      userId: entity.userId!,
      accountNumber: entity.accountNumber!,
      accountType: entity.accountType,
      balance: entity.balance ?? '0.00',
      currency: entity.currency,
      status: entity.status,
      createdAt: entity.createdAt,
    });
  }

  seedDefaults(): {
    dimasActive: AccountEntity;
    ratnaActive: AccountEntity;
    dimasDormant: AccountEntity;
    dimasBlocked: AccountEntity;
    dimasExact: AccountEntity;
    dimasZero: AccountEntity;
    dimasMax: AccountEntity;
  } {
    this.reset();

    const dimasActive = this.insertAccount({
      userId: 1,
      accountNumber: '0987654321',
      accountType: 'BNI TAPLUS MUDA',
      balance: '8500000.00',
      currency: 'IDR',
      status: 'ACTIVE',
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
    });

    const ratnaActive = this.insertAccount({
      userId: 2,
      accountNumber: '0123456789',
      accountType: 'BNI TAPLUS BISNIS',
      balance: '18250000.00',
      currency: 'IDR',
      status: 'ACTIVE',
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
    });

    const dimasDormant = this.insertAccount({
      userId: 1,
      accountNumber: '0987654322',
      accountType: 'BNI TAPLUS',
      balance: '500000.00',
      currency: 'IDR',
      status: 'DORMANT',
      createdAt: new Date('2026-12-01T01:00:00.000Z'),
    });

    const dimasBlocked = this.insertAccount({
      userId: 1,
      accountNumber: '0987654323',
      accountType: 'BNI TAPLUS',
      balance: '250000.00',
      currency: 'IDR',
      status: 'BLOCKED',
      createdAt: new Date('2026-12-01T02:00:00.000Z'),
    });

    const dimasExact = this.insertAccount({
      userId: 1,
      accountNumber: '0987654324',
      accountType: 'BNI TAPLUS',
      balance: '56490.00',
      currency: 'IDR',
      status: 'ACTIVE',
      createdAt: new Date('2026-12-01T03:00:00.000Z'),
    });

    const dimasZero = this.insertAccount({
      userId: 1,
      accountNumber: '0987654325',
      accountType: 'BNI TAPLUS',
      balance: '0.00',
      currency: 'IDR',
      status: 'ACTIVE',
      createdAt: new Date('2026-12-01T04:00:00.000Z'),
    });

    const dimasMax = this.insertAccount({
      userId: 1,
      accountNumber: '0987654326',
      accountType: 'BNI TAPLUS BISNIS',
      balance: '9999999999999.99',
      currency: 'IDR',
      status: 'ACTIVE',
      createdAt: new Date('2026-12-01T05:00:00.000Z'),
    });

    return {
      dimasActive,
      ratnaActive,
      dimasDormant,
      dimasBlocked,
      dimasExact,
      dimasZero,
      dimasMax,
    };
  }
}

function matchesWhere(row: AccountEntity, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (expected === undefined) {
      return true;
    }
    return (row as unknown as Record<string, unknown>)[key] === expected;
  });
}

function cloneAccount(row: AccountEntity): AccountEntity {
  return Object.assign(new AccountEntity(), {
    ...row,
    balance: Money.from(row.balance),
    createdAt: new Date(row.createdAt.getTime()),
  });
}

export interface MockAccountsDataSourceBundle {
  dataSource: DataSource;
  setLockSpy: jest.Mock<void, [string]>;
}

interface TxUndoLog {
  isActive: () => boolean;
  recordBeforeUpdate: (accountId: number) => void;
  recordAfterInsert: (accountId: number) => void;
}

/**
 * Creates a mocked TypeORM DataSource & QueryRunner for AccountEntity tests,
 * supporting pessimistic_write per-row locking and row-scoped rollback isolation.
 */
export function createMockAccountsDataSource(
  store: InMemoryAccountsStore
): MockAccountsDataSourceBundle {
  const setLockSpy = jest.fn<void, [string]>();

  const makeRepo = (lockOwnerToken?: string, txUndo?: TxUndoLog) => ({
    create(data: Partial<AccountEntity>): AccountEntity {
      return Object.assign(new AccountEntity(), data);
    },
    async findOne(options: {
      where?: Record<string, unknown> | Record<string, unknown>[];
    }): Promise<AccountEntity | null> {
      if (!options?.where) {
        return store.accounts[0] ? cloneAccount(store.accounts[0]) : null;
      }
      const clauses = Array.isArray(options.where) ? options.where : [options.where];
      const found = store.accounts.find((row) =>
        clauses.some((clause) => matchesWhere(row, clause))
      );
      return found ? cloneAccount(found) : null;
    },
    async findOneBy(where: Record<string, unknown>): Promise<AccountEntity | null> {
      const found = store.accounts.find((row) => matchesWhere(row, where));
      return found ? cloneAccount(found) : null;
    },
    async find(options?: {
      where?: Record<string, unknown>;
      order?: Record<string, 'ASC' | 'DESC'>;
    }): Promise<AccountEntity[]> {
      let rows = options?.where
        ? store.accounts.filter((row) => matchesWhere(row, options.where!))
        : [...store.accounts];

      if (options?.order) {
        const [sortKey, sortDir] = Object.entries(options.order)[0] ?? ['accountId', 'ASC'];
        rows = [...rows].sort((a, b) => {
          const av = (a as unknown as Record<string, number>)[sortKey] ?? a.accountId;
          const bv = (b as unknown as Record<string, number>)[sortKey] ?? b.accountId;
          return sortDir === 'DESC' ? bv - av : av - bv;
        });
      } else {
        rows = [...rows].sort((a, b) => a.accountId - b.accountId);
      }

      return rows.map(cloneAccount);
    },
    async save(entity: Partial<AccountEntity>): Promise<AccountEntity> {
      if (txUndo?.isActive()) {
        if (entity.accountId && store.accounts.some((a) => a.accountId === entity.accountId)) {
          txUndo.recordBeforeUpdate(entity.accountId);
          return cloneAccount(store.saveAccount(entity));
        }
        const saved = store.saveAccount(entity);
        txUndo.recordAfterInsert(saved.accountId);
        return cloneAccount(saved);
      }
      return cloneAccount(store.saveAccount(entity));
    },
    async update(
      criteria: Record<string, unknown>,
      partial: Partial<AccountEntity>
    ): Promise<{ affected: number }> {
      let affected = 0;
      for (const row of store.accounts) {
        if (matchesWhere(row, criteria)) {
          if (txUndo?.isActive()) {
            txUndo.recordBeforeUpdate(row.accountId);
          }
          store.saveAccount({ ...row, ...partial, accountId: row.accountId });
          affected += 1;
        }
      }
      return { affected };
    },
    createQueryBuilder() {
      const predicates: Array<(row: AccountEntity) => boolean> = [];
      let lockMode: string | null = null;
      let orderDir: 'ASC' | 'DESC' = 'ASC';

      const builder = {
        setLock(mode: string) {
          lockMode = mode;
          setLockSpy(mode);
          return builder;
        },
        where(clause: string, params?: Record<string, unknown>) {
          if (params) {
            predicates.push((row) =>
              Object.entries(params).every(([k, v]) => {
                if (clause.includes(`.${k}`) || clause.includes(k)) {
                  return (row as unknown as Record<string, unknown>)[k] === v;
                }
                return true;
              })
            );
          }
          return builder;
        },
        andWhere(clause: string, params?: Record<string, unknown>) {
          return builder.where(clause, params);
        },
        orderBy(_col: string, dir: 'ASC' | 'DESC' = 'ASC') {
          orderDir = dir;
          return builder;
        },
        async getOne(): Promise<AccountEntity | null> {
          const found = store.accounts.find((r) => predicates.every((fn) => fn(r))) ?? null;
          if (!found) {
            return null;
          }
          if (lockMode === 'pessimistic_write' && lockOwnerToken) {
            await store.acquireRowLock(found.accountId, lockOwnerToken);
            const latest = store.accounts.find((r) => r.accountId === found.accountId) ?? null;
            return latest ? cloneAccount(latest) : null;
          }
          return cloneAccount(found);
        },
        async getMany(): Promise<AccountEntity[]> {
          const matched = store.accounts.filter((r) => predicates.every((fn) => fn(r)));
          matched.sort((a, b) =>
            orderDir === 'DESC' ? b.accountId - a.accountId : a.accountId - b.accountId
          );
          return matched.map(cloneAccount);
        },
      };
      return builder;
    },
  });

  const createManager = (lockOwnerToken?: string, txUndo?: TxUndoLog): EntityManager =>
    ({
      getRepository: <T extends ObjectLiteral>(entity: EntityTarget<T>) => {
        if (entity === AccountEntity) {
          return makeRepo(lockOwnerToken, txUndo);
        }
        return makeRepo(lockOwnerToken, txUndo);
      },
      createQueryBuilder: <T extends ObjectLiteral>(
        entityClass?: EntityTarget<T>,
        _alias?: string
      ) => {
        void entityClass;
        return makeRepo(lockOwnerToken, txUndo).createQueryBuilder();
      },
      save: async <T extends ObjectLiteral>(
        entityOrTarget: EntityTarget<T> | T,
        maybeEntity?: T
      ) => {
        const target = typeof entityOrTarget === 'function' ? maybeEntity : entityOrTarget;
        return makeRepo(lockOwnerToken, txUndo).save(target as Partial<AccountEntity>);
      },
      findOne: async <T extends ObjectLiteral>(
        _entity: EntityTarget<T>,
        options: { where?: Record<string, unknown> }
      ) => makeRepo(lockOwnerToken, txUndo).findOne(options),
    }) as unknown as EntityManager;

  const createQueryRunner = (): QueryRunner => {
    const ownerToken = crypto.randomUUID();
    const modifiedRows = new Map<number, AccountEntity | null>();
    let active = false;

    const txUndo: TxUndoLog = {
      isActive: () => active,
      recordBeforeUpdate: (accountId: number) => {
        if (!modifiedRows.has(accountId)) {
          const existing = store.accounts.find((a) => a.accountId === accountId);
          if (existing) {
            modifiedRows.set(accountId, cloneAccount(existing));
          }
        }
      },
      recordAfterInsert: (accountId: number) => {
        if (!modifiedRows.has(accountId)) {
          modifiedRows.set(accountId, null);
        }
      },
    };

    const manager = createManager(ownerToken, txUndo);

    const applyRollback = () => {
      for (const [accountId, prior] of modifiedRows.entries()) {
        const idx = store.accounts.findIndex((a) => a.accountId === accountId);
        if (prior === null) {
          if (idx >= 0) {
            store.accounts.splice(idx, 1);
          }
        } else if (idx >= 0) {
          store.accounts[idx] = cloneAccount(prior);
        } else {
          store.accounts.push(cloneAccount(prior));
        }
      }
      modifiedRows.clear();
    };

    const runner = {
      manager,
      isTransactionActive: false,
      connect: jest.fn(async () => undefined),
      startTransaction: jest.fn(async () => {
        modifiedRows.clear();
        active = true;
        runner.isTransactionActive = true;
      }),
      commitTransaction: jest.fn(async () => {
        modifiedRows.clear();
        active = false;
        runner.isTransactionActive = false;
        store.releaseRowLocks(ownerToken);
      }),
      rollbackTransaction: jest.fn(async () => {
        if (active) {
          applyRollback();
        }
        active = false;
        runner.isTransactionActive = false;
        store.releaseRowLocks(ownerToken);
      }),
      release: jest.fn(async () => {
        if (active) {
          applyRollback();
        }
        active = false;
        runner.isTransactionActive = false;
        store.releaseRowLocks(ownerToken);
      }),
    };

    return runner as unknown as QueryRunner;
  };

  const dataSource = {
    isInitialized: true,
    options: { type: 'oracle', synchronize: false },
    getRepository: <T extends ObjectLiteral>(_entity: EntityTarget<T>) => makeRepo(),
    createQueryRunner,
    transaction: async <R>(cb: (em: EntityManager) => Promise<R>): Promise<R> => {
      const ownerToken = crypto.randomUUID();
      const snap = store.snapshot();
      try {
        const result = await cb(createManager(ownerToken));
        store.releaseRowLocks(ownerToken);
        return result;
      } catch (err) {
        store.restore(snap);
        store.releaseRowLocks(ownerToken);
        throw err;
      }
    },
    query: jest.fn(async () => [{ OK: 1 }]),
  } as unknown as DataSource;

  return { dataSource, setLockSpy };
}
