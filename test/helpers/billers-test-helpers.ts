import { DataSource, EntityManager, EntityTarget, ObjectLiteral, QueryRunner } from 'typeorm';
import { Decimal, Money } from '../../lib/money';
import {
  BillerCategory,
  BillerEntity,
  BillerStatus,
  BillingNature,
} from '../../src/billers/billers.model';

function makeOracleError(errorNum: number, message: string): Error & { errorNum: number } {
  const err = new Error(`ORA-${String(errorNum).padStart(5, '0')}: ${message}`) as Error & {
    errorNum: number;
  };
  err.errorNum = errorNum;
  return err;
}

const VALID_CATEGORIES: BillerCategory[] = ['STREAMING', 'UTILITIES', 'SAAS', 'TELCO'];
const VALID_NATURES: BillingNature[] = ['FIXED', 'DYNAMIC'];
const VALID_STATUSES: BillerStatus[] = ['ACTIVE', 'MAINTENANCE', 'INACTIVE'];

function validateBillerConstraints(input: {
  category: BillerCategory;
  billingNature: BillingNature;
  status: BillerStatus;
  fixedAmount: Decimal;
  bniFee: Decimal;
  merchantFee: Decimal;
}): void {
  if (!VALID_CATEGORIES.includes(input.category)) {
    throw makeOracleError(2290, 'check constraint (chk_billers_category) violated');
  }
  if (!VALID_NATURES.includes(input.billingNature)) {
    throw makeOracleError(2290, 'check constraint (chk_billers_nature) violated');
  }
  if (!VALID_STATUSES.includes(input.status)) {
    throw makeOracleError(2290, 'check constraint (chk_billers_status) violated');
  }
  if (
    Money.lt(input.fixedAmount, 0) ||
    Money.lt(input.bniFee, 0) ||
    Money.lt(input.merchantFee, 0) ||
    Money.gt(input.bniFee, '999999.99') ||
    Money.gt(input.merchantFee, '999999.99')
  ) {
    throw makeOracleError(1438, 'value larger than specified precision allowed for this column');
  }
}

interface BillersStoreSnapshot {
  billers: BillerEntity[];
  nextBillerId: number;
}

function cloneBiller(row: BillerEntity): BillerEntity {
  return Object.assign(new BillerEntity(), {
    ...row,
    fixedAmount: Money.from(row.fixedAmount),
    bniFee: Money.from(row.bniFee),
    merchantFee: Money.from(row.merchantFee),
    createdAt: new Date(row.createdAt.getTime()),
  });
}

/**
 * Deterministic in-memory store mirroring Oracle 23ai BILLERS table & constraints.
 */
export class InMemoryBillersStore {
  public billers: BillerEntity[] = [];
  public nextBillerId = 1;

  reset(): void {
    this.billers = [];
    this.nextBillerId = 1;
  }

  snapshot(): BillersStoreSnapshot {
    return {
      billers: this.billers.map(cloneBiller),
      nextBillerId: this.nextBillerId,
    };
  }

  restore(snap: BillersStoreSnapshot): void {
    this.billers = snap.billers.map(cloneBiller);
    this.nextBillerId = snap.nextBillerId;
  }

  insertBiller(input: {
    billerCode: string;
    displayName: string;
    category: BillerCategory;
    billingNature: BillingNature;
    fixedAmount?: Decimal.Value;
    bniFee?: Decimal.Value;
    merchantFee?: Decimal.Value;
    regexValidator?: string | null;
    endpointUrl: string;
    logoUrl?: string | null;
    status?: BillerStatus;
    defaultBillingDay?: number | null;
    createdAt?: Date;
  }): BillerEntity {
    const status = (input.status ?? 'ACTIVE') as BillerStatus;
    const fixedAmount = Money.from(input.fixedAmount ?? '0.00');
    const bniFee = Money.from(input.bniFee ?? '0.00');
    const merchantFee = Money.from(input.merchantFee ?? '0.00');

    validateBillerConstraints({
      category: input.category,
      billingNature: input.billingNature,
      status,
      fixedAmount,
      bniFee,
      merchantFee,
    });

    if (this.billers.some((b) => b.billerCode === input.billerCode)) {
      throw makeOracleError(1, 'unique constraint violated on BILLERS.BILLER_CODE');
    }

    const entity = Object.assign(new BillerEntity(), {
      billerId: this.nextBillerId++,
      billerCode: input.billerCode,
      displayName: input.displayName,
      category: input.category,
      billingNature: input.billingNature,
      fixedAmount,
      bniFee,
      merchantFee,
      regexValidator: input.regexValidator ?? null,
      endpointUrl: input.endpointUrl,
      logoUrl: input.logoUrl ?? null,
      status,
      defaultBillingDay: input.defaultBillingDay ?? null,
      createdAt: input.createdAt ?? new Date('2026-12-01T00:00:00.000Z'),
    });
    this.billers.push(entity);
    return entity;
  }

  saveBiller(entity: Partial<BillerEntity>): BillerEntity {
    if (entity.billerId) {
      const idx = this.billers.findIndex((b) => b.billerId === entity.billerId);
      if (idx >= 0) {
        const current = this.billers[idx];
        const nextCode = entity.billerCode ?? current.billerCode;
        if (this.billers.some((b) => b.billerCode === nextCode && b.billerId !== current.billerId)) {
          throw makeOracleError(1, 'unique constraint violated on BILLERS.BILLER_CODE');
        }
        const nextCategory = (entity.category ?? current.category) as BillerCategory;
        const nextNature = (entity.billingNature ?? current.billingNature) as BillingNature;
        const nextStatus = (entity.status ?? current.status) as BillerStatus;
        const nextFixed =
          entity.fixedAmount !== undefined ? Money.from(entity.fixedAmount) : current.fixedAmount;
        const nextBni = entity.bniFee !== undefined ? Money.from(entity.bniFee) : current.bniFee;
        const nextMerch =
          entity.merchantFee !== undefined ? Money.from(entity.merchantFee) : current.merchantFee;

        validateBillerConstraints({
          category: nextCategory,
          billingNature: nextNature,
          status: nextStatus,
          fixedAmount: nextFixed,
          bniFee: nextBni,
          merchantFee: nextMerch,
        });

        const updated = Object.assign(current, entity, {
          billerCode: nextCode,
          category: nextCategory,
          billingNature: nextNature,
          status: nextStatus,
          fixedAmount: nextFixed,
          bniFee: nextBni,
          merchantFee: nextMerch,
        });
        this.billers[idx] = updated;
        return updated;
      }
    }

    return this.insertBiller({
      billerCode: entity.billerCode!,
      displayName: entity.displayName!,
      category: entity.category!,
      billingNature: entity.billingNature!,
      fixedAmount: entity.fixedAmount ?? '0.00',
      bniFee: entity.bniFee ?? '0.00',
      merchantFee: entity.merchantFee ?? '0.00',
      regexValidator: entity.regexValidator ?? null,
      endpointUrl: entity.endpointUrl!,
      logoUrl: entity.logoUrl ?? null,
      status: entity.status ?? 'ACTIVE',
      createdAt: entity.createdAt,
    });
  }

  seedDefaults(): {
    spotify: BillerEntity;
    netflix: BillerEntity;
    pln: BillerEntity;
    indihome: BillerEntity;
    notionSaas: BillerEntity;
    maintBiller: BillerEntity;
    inactiveBiller: BillerEntity;
  } {
    this.reset();

    const spotify = this.insertBiller({
      billerCode: 'SPOTIFY_PREM',
      displayName: 'Spotify Premium',
      category: 'STREAMING',
      billingNature: 'FIXED',
      fixedAmount: '54990.00',
      bniFee: '1500.00',
      merchantFee: '0.00',
      regexValidator: '^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$',
      endpointUrl: 'https://api.partner.mock/v1/spotify/charge',
      logoUrl: null,
      status: 'ACTIVE',
      defaultBillingDay: 25,
    });

    const netflix = this.insertBiller({
      billerCode: 'NETFLIX_STD',
      displayName: 'Netflix Standard',
      category: 'STREAMING',
      billingNature: 'FIXED',
      fixedAmount: '186000.00',
      bniFee: '2000.00',
      merchantFee: '0.00',
      regexValidator: '^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$',
      endpointUrl: 'https://api.partner.mock/v1/netflix/charge',
      logoUrl: null,
      status: 'ACTIVE',
      defaultBillingDay: 28,
    });

    const pln = this.insertBiller({
      billerCode: 'PLN_POST',
      displayName: 'PLN Pascabayar',
      category: 'UTILITIES',
      billingNature: 'DYNAMIC',
      fixedAmount: '0.00',
      bniFee: '2500.00',
      merchantFee: '1000.00',
      regexValidator: '^[0-9]{11,12}$',
      endpointUrl: 'https://api.partner.mock/v1/pln/inquiry',
      logoUrl: null,
      status: 'ACTIVE',
    });

    const indihome = this.insertBiller({
      billerCode: 'TELKOM_INDI',
      displayName: 'Indihome Fiber',
      category: 'TELCO',
      billingNature: 'DYNAMIC',
      fixedAmount: '0.00',
      bniFee: '2500.00',
      merchantFee: '1500.00',
      regexValidator: '^[0-9]{12}$',
      endpointUrl: 'https://api.partner.mock/v1/indihome/inquiry',
      logoUrl: null,
      status: 'ACTIVE',
    });

    const notionSaas = this.insertBiller({
      billerCode: 'NOTION_PRO',
      displayName: 'Notion Plus',
      category: 'SAAS',
      billingNature: 'FIXED',
      fixedAmount: '150000.00',
      bniFee: '1500.00',
      merchantFee: '500.00',
      regexValidator: null,
      endpointUrl: 'https://api.partner.mock/v1/notion/charge',
      logoUrl: null,
      status: 'ACTIVE',
    });

    const maintBiller = this.insertBiller({
      billerCode: 'VIDIO_PREM',
      displayName: 'Vidio Premier',
      category: 'STREAMING',
      billingNature: 'FIXED',
      fixedAmount: '39000.00',
      bniFee: '1000.00',
      merchantFee: '0.00',
      regexValidator: '^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$',
      endpointUrl: 'https://api.partner.mock/v1/vidio/charge',
      logoUrl: null,
      status: 'MAINTENANCE',
    });

    const inactiveBiller = this.insertBiller({
      billerCode: 'LEGACY_TV',
      displayName: 'Legacy Cable TV',
      category: 'STREAMING',
      billingNature: 'FIXED',
      fixedAmount: '99000.00',
      bniFee: '1500.00',
      merchantFee: '0.00',
      regexValidator: '^[0-9]{8}$',
      endpointUrl: 'https://api.partner.mock/v1/legacy/charge',
      logoUrl: null,
      status: 'INACTIVE',
    });

    return {
      spotify,
      netflix,
      pln,
      indihome,
      notionSaas,
      maintBiller,
      inactiveBiller,
    };
  }
}

function matchesCondition(row: BillerEntity, key: string, expected: unknown): boolean {
  if (expected === undefined) {
    return true;
  }
  const actual = (row as unknown as Record<string, unknown>)[key];
  if (expected && typeof expected === 'object' && '_type' in expected) {
    const op = expected as { _type: string; _value: unknown };
    if (op._type === 'in' && Array.isArray(op._value)) {
      return op._value.includes(actual);
    }
  }
  return actual === expected;
}

function matchesWhere(row: BillerEntity, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, expected]) => matchesCondition(row, key, expected));
}

function evaluateQbClause(
  row: BillerEntity,
  clause: string,
  params?: Record<string, unknown>
): boolean {
  if (!params || Object.keys(params).length === 0) {
    return true;
  }
  const lowerClause = clause.toLowerCase();
  if (lowerClause.includes('like') && Object.values(params).some((v) => typeof v === 'string')) {
    const rawSearch = String(Object.values(params)[0]).replace(/%/g, '').toLowerCase();
    return (
      row.displayName.toLowerCase().includes(rawSearch) ||
      row.billerCode.toLowerCase().includes(rawSearch)
    );
  }
  if (lowerClause.includes('in (')) {
    for (const [k, v] of Object.entries(params)) {
      if (Array.isArray(v)) {
        const field = k.replace(/statuses?/i, 'status');
        const actual = (row as unknown as Record<string, unknown>)[field] ?? row.status;
        if (!v.includes(actual)) {
          return false;
        }
      }
    }
    return true;
  }
  return Object.entries(params).every(([k, v]) => {
    if (v === undefined) return true;
    const field = k in row ? k : k.replace(/.*_/, '');
    if (field in row) {
      return (row as unknown as Record<string, unknown>)[field] === v;
    }
    return true;
  });
}

/**
 * Creates a mocked TypeORM DataSource & QueryRunner backed by InMemoryBillersStore.
 */
export function createMockBillersDataSource(store: InMemoryBillersStore): DataSource {
  const makeRepo = () => ({
    create(data: Partial<BillerEntity>): BillerEntity {
      return Object.assign(new BillerEntity(), data);
    },
    async findOne(options: {
      where?: Record<string, unknown> | Record<string, unknown>[];
    }): Promise<BillerEntity | null> {
      if (!options?.where) {
        return store.billers[0] ? cloneBiller(store.billers[0]) : null;
      }
      const clauses = Array.isArray(options.where) ? options.where : [options.where];
      const found = store.billers.find((row) =>
        clauses.some((clause) => matchesWhere(row, clause))
      );
      return found ? cloneBiller(found) : null;
    },
    async findOneBy(where: Record<string, unknown>): Promise<BillerEntity | null> {
      const found = store.billers.find((row) => matchesWhere(row, where));
      return found ? cloneBiller(found) : null;
    },
    async find(options?: {
      where?: Record<string, unknown> | Record<string, unknown>[];
      order?: Record<string, 'ASC' | 'DESC'>;
      skip?: number;
      take?: number;
    }): Promise<BillerEntity[]> {
      let rows = [...store.billers];
      if (options?.where) {
        const clauses = Array.isArray(options.where) ? options.where : [options.where];
        rows = rows.filter((row) => clauses.some((clause) => matchesWhere(row, clause)));
      }
      rows.sort((a, b) => a.billerId - b.billerId);
      if (options?.skip !== undefined && options?.take !== undefined) {
        rows = rows.slice(options.skip, options.skip + options.take);
      }
      return rows.map(cloneBiller);
    },
    async findAndCount(options?: {
      where?: Record<string, unknown> | Record<string, unknown>[];
      order?: Record<string, 'ASC' | 'DESC'>;
      skip?: number;
      take?: number;
    }): Promise<[BillerEntity[], number]> {
      let rows = [...store.billers];
      if (options?.where) {
        const clauses = Array.isArray(options.where) ? options.where : [options.where];
        rows = rows.filter((row) => clauses.some((clause) => matchesWhere(row, clause)));
      }
      rows.sort((a, b) => a.billerId - b.billerId);
      const total = rows.length;
      if (options?.skip !== undefined || options?.take !== undefined) {
        const start = options?.skip ?? 0;
        const end = options?.take !== undefined ? start + options.take : undefined;
        rows = rows.slice(start, end);
      }
      return [rows.map(cloneBiller), total];
    },
    async save(entity: Partial<BillerEntity>): Promise<BillerEntity> {
      return cloneBiller(store.saveBiller(entity));
    },
    async update(
      criteria: Record<string, unknown>,
      partial: Partial<BillerEntity>
    ): Promise<{ affected: number }> {
      let affected = 0;
      for (const row of store.billers) {
        if (matchesWhere(row, criteria)) {
          store.saveBiller({ ...row, ...partial, billerId: row.billerId });
          affected += 1;
        }
      }
      return { affected };
    },
    async delete(criteria: Record<string, unknown>): Promise<{ affected: number }> {
      const before = store.billers.length;
      store.billers = store.billers.filter((r) => !matchesWhere(r, criteria));
      return { affected: before - store.billers.length };
    },
    async count(options?: { where?: Record<string, unknown> }): Promise<number> {
      if (!options?.where) return store.billers.length;
      return store.billers.filter((r) => matchesWhere(r, options.where!)).length;
    },
    createQueryBuilder() {
      const predicates: Array<(row: BillerEntity) => boolean> = [];
      let skipVal = 0;
      let takeVal: number | undefined;
      let orderDir: 'ASC' | 'DESC' = 'ASC';

      const builder = {
        where(clause: string, params?: Record<string, unknown>) {
          predicates.push((row) => evaluateQbClause(row, clause, params));
          return builder;
        },
        andWhere(clause: string, params?: Record<string, unknown>) {
          predicates.push((row) => evaluateQbClause(row, clause, params));
          return builder;
        },
        orderBy(_col: string, dir: 'ASC' | 'DESC' = 'ASC') {
          orderDir = dir;
          return builder;
        },
        skip(offset: number) {
          skipVal = offset;
          return builder;
        },
        take(limit: number) {
          takeVal = limit;
          return builder;
        },
        async getOne(): Promise<BillerEntity | null> {
          const found = store.billers.find((r) => predicates.every((fn) => fn(r))) ?? null;
          return found ? cloneBiller(found) : null;
        },
        async getMany(): Promise<BillerEntity[]> {
          const matched = store.billers.filter((r) => predicates.every((fn) => fn(r)));
          matched.sort((a, b) =>
            orderDir === 'DESC' ? b.billerId - a.billerId : a.billerId - b.billerId
          );
          const sliced =
            takeVal !== undefined ? matched.slice(skipVal, skipVal + takeVal) : matched.slice(skipVal);
          return sliced.map(cloneBiller);
        },
        async getManyAndCount(): Promise<[BillerEntity[], number]> {
          const matched = store.billers.filter((r) => predicates.every((fn) => fn(r)));
          matched.sort((a, b) =>
            orderDir === 'DESC' ? b.billerId - a.billerId : a.billerId - b.billerId
          );
          const sliced =
            takeVal !== undefined ? matched.slice(skipVal, skipVal + takeVal) : matched.slice(skipVal);
          return [sliced.map(cloneBiller), matched.length];
        },
      };
      return builder;
    },
  });

  const manager = {
    getRepository: <T extends ObjectLiteral>(_entity: EntityTarget<T>) => makeRepo(),
    save: async <T extends ObjectLiteral>(entityOrTarget: EntityTarget<T> | T, maybeEntity?: T) => {
      const target = typeof entityOrTarget === 'function' ? maybeEntity : entityOrTarget;
      return makeRepo().save(target as Partial<BillerEntity>);
    },
  } as unknown as EntityManager;

  return {
    isInitialized: true,
    options: { type: 'oracle', synchronize: false },
    getRepository: <T extends ObjectLiteral>(_entity: EntityTarget<T>) => makeRepo(),
    createQueryRunner: () =>
      ({
        manager,
        connect: jest.fn(async () => undefined),
        startTransaction: jest.fn(async () => undefined),
        commitTransaction: jest.fn(async () => undefined),
        rollbackTransaction: jest.fn(async () => undefined),
        release: jest.fn(async () => undefined),
      }) as unknown as QueryRunner,
    query: jest.fn(async () => [{ OK: 1 }]),
  } as unknown as DataSource;
}

export interface MockDirectApiClient {
  inquiryBill: jest.Mock<
    Promise<{
      amount: string;
      customerName?: string;
      responseCode: string;
      billingCycleDay?: number;
    }>,
    [string, { billerCode: string; customerRefNumber: string }]
  >;
  chargeBill: jest.Mock<
    Promise<{ responseCode: string; partnerRef: string }>,
    [string, { idempotencyKey: string; customerRefNumber: string; amount: string }]
  >;
  resetDefaults: () => void;
}

/**
 * Deterministic mock for lib/direct-api-client.ts used by Billers unit & integration tests.
 */
export function createMockDirectApiClient(): MockDirectApiClient {
  const defaultInquiryImpl = async (
    _endpointUrl: string,
    payload: { billerCode: string; customerRefNumber: string }
  ) => {
    if (payload.billerCode === 'PLN_POST') {
      return {
        amount: '1850000.00',
        customerName: 'RATNA SARI',
        responseCode: '200',
        billingCycleDay: 20,
      };
    }
    if (payload.billerCode === 'TELKOM_INDI') {
      return {
        amount: '425000.00',
        customerName: 'DIMAS ADITYA',
        responseCode: '200',
        billingCycleDay: 15,
      };
    }
    return {
      amount: '100000.00',
      customerName: 'SUBSCRIBER',
      responseCode: '200',
    };
  };

  const defaultChargeImpl = async (
    _endpointUrl: string,
    _payload: { idempotencyKey: string; customerRefNumber: string; amount: string }
  ) => ({
    responseCode: '200',
    partnerRef: 'MOCK-PARTNER-REF-001',
  });

  const inquiryBill = jest.fn(defaultInquiryImpl);
  const chargeBill = jest.fn(defaultChargeImpl);

  return {
    inquiryBill,
    chargeBill,
    resetDefaults() {
      inquiryBill.mockReset();
      inquiryBill.mockImplementation(defaultInquiryImpl);
      chargeBill.mockReset();
      chargeBill.mockImplementation(defaultChargeImpl);
    },
  };
}
