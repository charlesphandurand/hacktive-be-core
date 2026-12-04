import bcrypt from 'bcryptjs';
import { TEST_DEFAULT_PASSWORD } from './auth-test-helpers';
import {
  createMockDirectApiClient,
  createMockTransactionsDataSource,
  ensureTestTransactionsEnv,
  InMemoryTransactionsStore,
} from './transactions-test-helpers';

export {
  createMockDirectApiClient,
  createMockTransactionsDataSource,
  ensureTestTransactionsEnv,
  InMemoryTransactionsStore,
};

/**
 * Seeds deterministic executive analytics fixtures across multiple categories,
 * decimal fractions, WIB boundary timestamps, >3 mandate adoption thresholds,
 * and CSV formula-injection test cases.
 */
export function seedAnalyticsDefaults(store: InMemoryTransactionsStore) {
  store.reset();
  const passwordHash = bcrypt.hashSync(TEST_DEFAULT_PASSWORD, 10);

  // Users: 4 ACTIVE + 1 SUSPENDED
  const u1Over3 = store.insertUser({
    cifNumber: 'CIFANA001',
    email: 'ana.user1@gmail.com',
    passwordHash,
    fullName: 'Power Subscriber',
    phoneNumber: '08111000001',
    status: 'ACTIVE',
  });
  const u2Exact3 = store.insertUser({
    cifNumber: 'CIFANA002',
    email: 'ana.user2@gmail.com',
    passwordHash,
    fullName: 'Boundary Three User',
    phoneNumber: '08111000002',
    status: 'ACTIVE',
  });
  const u3Mixed = store.insertUser({
    cifNumber: 'CIFANA003',
    email: 'ana.user3@gmail.com',
    passwordHash,
    fullName: 'Mixed Status User',
    phoneNumber: '08111000003',
    status: 'ACTIVE',
  });
  const u4Zero = store.insertUser({
    cifNumber: 'CIFANA004',
    email: 'ana.user4@gmail.com',
    passwordHash,
    fullName: 'Zero Mandates User',
    phoneNumber: '08111000004',
    status: 'ACTIVE',
  });
  const u5Suspended = store.insertUser({
    cifNumber: 'CIFANA005',
    email: 'ana.user5@gmail.com',
    passwordHash,
    fullName: 'Suspended User',
    phoneNumber: '08111000005',
    status: 'SUSPENDED',
  });

  const acc1 = store.saveAccount({ userId: u1Over3.userId, accountNumber: '1100000001', balance: '9000000.00' });
  const acc2 = store.saveAccount({ userId: u2Exact3.userId, accountNumber: '1100000002', balance: '9000000.00' });
  const acc3 = store.saveAccount({ userId: u3Mixed.userId, accountNumber: '1100000003', balance: '9000000.00' });
  const acc5 = store.saveAccount({ userId: u5Suspended.userId, accountNumber: '1100000005', balance: '9000000.00' });

  // Billers across all 4 categories
  const spotify = store.insertBiller({
    billerCode: 'SPOTIFY_PREM',
    displayName: 'Spotify Premium',
    category: 'STREAMING',
    billingNature: 'FIXED',
    fixedAmount: '54990.33',
    bniFee: '1500.67',
    endpointUrl: 'https://mock.bni.internal/spotify',
    status: 'ACTIVE',
  });
  const netflix = store.insertBiller({
    billerCode: 'NETFLIX_STD',
    displayName: 'Netflix Standard',
    category: 'STREAMING',
    billingNature: 'FIXED',
    fixedAmount: '186000.00',
    bniFee: '2000.00',
    endpointUrl: 'https://mock.bni.internal/netflix',
    status: 'ACTIVE',
  });
  const pln = store.insertBiller({
    billerCode: 'PLN_POST',
    displayName: 'PLN Pascabayar',
    category: 'UTILITIES',
    billingNature: 'DYNAMIC',
    fixedAmount: '0.00',
    bniFee: '2500.00',
    endpointUrl: 'https://mock.bni.internal/pln',
    status: 'ACTIVE',
  });
  const notion = store.insertBiller({
    billerCode: 'NOTION_PRO',
    displayName: 'Notion Pro',
    category: 'SAAS',
    billingNature: 'FIXED',
    fixedAmount: '150000.00',
    bniFee: '1000.00',
    endpointUrl: 'https://mock.bni.internal/notion',
    status: 'ACTIVE',
  });
  const telkom = store.insertBiller({
    billerCode: 'TELKOM_INDI',
    displayName: 'Telkom IndiHome',
    category: 'TELCO',
    billingNature: 'DYNAMIC',
    fixedAmount: '0.00',
    bniFee: '3000.00',
    endpointUrl: 'https://mock.bni.internal/telkom',
    status: 'ACTIVE',
  });

  // u1Over3: 4 ACTIVE mandates + 1 PAUSED mandate
  const m1Spotify = store.saveMandate({ userId: u1Over3.userId, accountId: acc1.accountId, billerId: spotify.billerId, customerRefNumber: 'u1-spot', status: 'ACTIVE', isBiometricVerified: true });
  const m1Netflix = store.saveMandate({ userId: u1Over3.userId, accountId: acc1.accountId, billerId: netflix.billerId, customerRefNumber: 'u1-netf', status: 'ACTIVE', isBiometricVerified: true });
  const m1Pln = store.saveMandate({ userId: u1Over3.userId, accountId: acc1.accountId, billerId: pln.billerId, customerRefNumber: 'u1-pln', status: 'ACTIVE', isBiometricVerified: true });
  const m1Notion = store.saveMandate({ userId: u1Over3.userId, accountId: acc1.accountId, billerId: notion.billerId, customerRefNumber: 'u1-not', status: 'ACTIVE', isBiometricVerified: true });
  store.saveMandate({ userId: u1Over3.userId, accountId: acc1.accountId, billerId: telkom.billerId, customerRefNumber: 'u1-tel-paused', status: 'PAUSED', isBiometricVerified: true });

  // u2Exact3: exactly 3 ACTIVE mandates (must NOT qualify for > 3)
  const m2Spotify = store.saveMandate({ userId: u2Exact3.userId, accountId: acc2.accountId, billerId: spotify.billerId, customerRefNumber: 'u2-spot', status: 'ACTIVE', isBiometricVerified: true });
  store.saveMandate({ userId: u2Exact3.userId, accountId: acc2.accountId, billerId: netflix.billerId, customerRefNumber: 'u2-netf', status: 'ACTIVE', isBiometricVerified: true });
  store.saveMandate({ userId: u2Exact3.userId, accountId: acc2.accountId, billerId: pln.billerId, customerRefNumber: 'u2-pln', status: 'ACTIVE', isBiometricVerified: true });

  // u3Mixed: 1 ACTIVE + 1 PAUSED + 1 TERMINATED
  store.saveMandate({ userId: u3Mixed.userId, accountId: acc3.accountId, billerId: telkom.billerId, customerRefNumber: 'u3-tel', status: 'ACTIVE', isBiometricVerified: true });
  store.saveMandate({ userId: u3Mixed.userId, accountId: acc3.accountId, billerId: notion.billerId, customerRefNumber: 'u3-not-paused', status: 'PAUSED', isBiometricVerified: true });
  store.saveMandate({ userId: u3Mixed.userId, accountId: acc3.accountId, billerId: spotify.billerId, customerRefNumber: 'u3-spot-term', status: 'TERMINATED', isBiometricVerified: true });

  // u5Suspended: 4 ACTIVE mandates (must be excluded because user is SUSPENDED)
  store.saveMandate({ userId: u5Suspended.userId, accountId: acc5.accountId, billerId: spotify.billerId, customerRefNumber: 'u5-1', status: 'ACTIVE', isBiometricVerified: true });
  store.saveMandate({ userId: u5Suspended.userId, accountId: acc5.accountId, billerId: netflix.billerId, customerRefNumber: 'u5-2', status: 'ACTIVE', isBiometricVerified: true });
  store.saveMandate({ userId: u5Suspended.userId, accountId: acc5.accountId, billerId: pln.billerId, customerRefNumber: 'u5-3', status: 'ACTIVE', isBiometricVerified: true });
  store.saveMandate({ userId: u5Suspended.userId, accountId: acc5.accountId, billerId: notion.billerId, customerRefNumber: 'u5-4', status: 'ACTIVE', isBiometricVerified: true });

  // Transactions in Nov & Dec 2026 (WIB boundaries explicitly tested)
  // Nov 2026
  store.saveTransaction({
    mandateId: m1Spotify.mandateId,
    amount: '54990.00',
    feeAmount: '1500.00',
    totalDebited: '56490.00',
    status: 'SUCCESS',
    responseCode: '200',
    idempotencyKey: 'ana-nov-spot-1',
    executedAt: new Date('2026-11-25T05:15:00.000+07:00'),
  });

  // Dec 01, 2026 WIB: 23:30 WIB (2026-12-01T16:30:00Z)
  store.saveTransaction({
    mandateId: m1Spotify.mandateId,
    amount: '54990.33',
    feeAmount: '1500.67',
    totalDebited: '56491.00',
    status: 'SUCCESS',
    responseCode: '200',
    idempotencyKey: 'ana-dec01-spot-1',
    executedAt: new Date('2026-12-01T16:30:00.000Z'), // 2026-12-01 23:30:00 WIB
  });

  // Dec 02, 2026 WIB: 00:15 WIB (2026-12-01T17:15:00Z) -> belongs to 2026-12-02 WIB!
  store.saveTransaction({
    mandateId: m1Netflix.mandateId,
    amount: '186000.00',
    feeAmount: '2000.00',
    totalDebited: '188000.00',
    status: 'SUCCESS',
    responseCode: '200',
    idempotencyKey: 'ana-dec02-netf-1',
    executedAt: new Date('2026-12-01T17:15:00.000Z'), // 2026-12-02 00:15:00 WIB
  });

  // Dec 10, 2026 WIB: PLN SUCCESS + FAILED + RETRY_QUEUE + PENDING
  store.saveTransaction({
    mandateId: m1Pln.mandateId,
    amount: '1850000.00',
    feeAmount: '2500.00',
    totalDebited: '1852500.00',
    status: 'SUCCESS',
    responseCode: '200',
    idempotencyKey: 'ana-dec10-pln-ok',
    executedAt: new Date('2026-12-10T05:15:00.000+07:00'),
  });
  store.saveTransaction({
    mandateId: m2Spotify.mandateId,
    amount: '54990.33',
    feeAmount: '1500.67',
    totalDebited: '56491.00',
    status: 'FAILED',
    responseCode: '422',
    failureReason: 'Insufficient Balance',
    idempotencyKey: 'ana-dec10-spot-fail',
    executedAt: new Date('2026-12-10T05:20:00.000+07:00'),
  });
  store.saveTransaction({
    mandateId: m1Notion.mandateId,
    amount: '150000.00',
    feeAmount: '1000.00',
    totalDebited: '151000.00',
    status: 'RETRY_QUEUE',
    responseCode: '504',
    failureReason: 'Partner Timeout',
    idempotencyKey: 'ana-dec10-not-retry',
    executedAt: new Date('2026-12-10T05:25:00.000+07:00'),
  });

  // Admins
  const sariBiz = store.insertAdmin({
    username: 'sari.biz',
    email: 'sari.biz@bni.co.id',
    passwordHash,
    fullName: 'Sari Kusuma',
    role: 'ADMIN_BIZ',
    status: 'ACTIVE',
  });
  const budiOps = store.insertAdmin({
    username: 'budi.ops',
    email: 'budi.ops@bni.co.id',
    passwordHash,
    fullName: 'Budi Hartanto',
    role: 'ADMIN_OPS',
    status: 'ACTIVE',
  });
  const rakaSuper = store.insertAdmin({
    username: 'raka.super',
    email: 'raka.super@bni.co.id',
    passwordHash,
    fullName: 'Raka Super',
    role: 'SUPER_ADMIN',
    status: 'ACTIVE',
  });

  return {
    u1Over3,
    u2Exact3,
    u3Mixed,
    u4Zero,
    u5Suspended,
    spotify,
    netflix,
    pln,
    notion,
    telkom,
    m1Spotify,
    m1Netflix,
    m1Pln,
    m1Notion,
    sariBiz,
    budiOps,
    rakaSuper,
  };
}
