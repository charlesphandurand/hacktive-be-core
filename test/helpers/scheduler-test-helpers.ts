import bcrypt from 'bcryptjs';
import { NotificationPreferenceEntity } from '../../src/notifications/notifications.model';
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

function addPref(
  store: InMemoryTransactionsStore,
  input: {
    userId: number;
    daysBefore?: number;
    isEnabled?: boolean;
    alertOnPriceHike?: boolean;
  }
): NotificationPreferenceEntity {
  const pref = Object.assign(new NotificationPreferenceEntity(), {
    prefId: store.seq.prefId++,
    userId: input.userId,
    daysBefore: input.daysBefore ?? 3,
    isEnabled: input.isEnabled ?? true,
    alertOnPriceHike: input.alertOnPriceHike ?? true,
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
  });
  store.preferences.push(pref);
  return pref;
}

/**
 * Seeds deterministic fixtures covering MOD-06 Scheduler H-X reminders,
 * price-hike detection, month-end clamping (day 31), Day-H debits, silent mode,
 * missing preference defaults, circuit breakers, and RBAC actors.
 */
export function seedSchedulerDefaults(store: InMemoryTransactionsStore) {
  store.reset();
  const passwordHash = bcrypt.hashSync(TEST_DEFAULT_PASSWORD, 10);

  const dimas = store.insertUser({
    cifNumber: 'CIF991001',
    email: 'dimas.aditya@gmail.com',
    passwordHash,
    fullName: 'Dimas Aditya',
    phoneNumber: '081298765432',
    status: 'ACTIVE',
  });
  const silentUser = store.insertUser({
    cifNumber: 'CIF991002',
    email: 'silent.user@gmail.com',
    passwordHash,
    fullName: 'Silent Customer',
    phoneNumber: '081387654321',
    status: 'ACTIVE',
  });
  const ratna = store.insertUser({
    cifNumber: 'CIF991003',
    email: 'ratna.sari@gmail.com',
    passwordHash,
    fullName: 'Ratna Sari',
    phoneNumber: '081311112222',
    status: 'ACTIVE',
  });
  const lowBalUser = store.insertUser({
    cifNumber: 'CIF991004',
    email: 'lowbal.user@gmail.com',
    passwordHash,
    fullName: 'Low Balance User',
    phoneNumber: '081322223333',
    status: 'ACTIVE',
  });
  const noPrefUser = store.insertUser({
    cifNumber: 'CIF991005',
    email: 'nopref.user@gmail.com',
    passwordHash,
    fullName: 'Default Pref User',
    phoneNumber: '081333334444',
    status: 'ACTIVE',
  });

  const dimasAccount = store.saveAccount({
    userId: dimas.userId,
    accountNumber: '0987654321',
    balance: '8500000.00',
    status: 'ACTIVE',
  });
  const dimasDormantAccount = store.saveAccount({
    userId: dimas.userId,
    accountNumber: '0987659999',
    balance: '1000000.00',
    status: 'DORMANT',
  });
  const silentAccount = store.saveAccount({
    userId: silentUser.userId,
    accountNumber: '0123456789',
    balance: '2000000.00',
    status: 'ACTIVE',
  });
  const ratnaAccount = store.saveAccount({
    userId: ratna.userId,
    accountNumber: '0123458888',
    balance: '5000000.00',
    status: 'ACTIVE',
  });
  const lowBalAccount = store.saveAccount({
    userId: lowBalUser.userId,
    accountNumber: '0111222333',
    balance: '10000.00',
    status: 'ACTIVE',
  });
  const noPrefAccount = store.saveAccount({
    userId: noPrefUser.userId,
    accountNumber: '0444555666',
    balance: '3000000.00',
    status: 'ACTIVE',
  });

  const spotifyBiller = store.insertBiller({
    billerCode: 'SPOTIFY_PREM',
    displayName: 'Spotify Premium',
    category: 'STREAMING',
    billingNature: 'FIXED',
    fixedAmount: '54990.00',
    bniFee: '1500.00',
    merchantFee: '500.00',
    regexValidator: '^.+@.+$',
    endpointUrl: 'https://mock.bni.internal/spotify',
    status: 'ACTIVE',
  });
  const netflixBiller = store.insertBiller({
    billerCode: 'NETFLIX_STD',
    displayName: 'Netflix Standard',
    category: 'STREAMING',
    billingNature: 'FIXED',
    fixedAmount: '186000.00',
    bniFee: '2000.00',
    regexValidator: '^.+@.+$',
    endpointUrl: 'https://mock.bni.internal/netflix',
    status: 'ACTIVE',
  });
  const plnBiller = store.insertBiller({
    billerCode: 'PLN_POST',
    displayName: 'PLN Pascabayar',
    category: 'UTILITIES',
    billingNature: 'DYNAMIC',
    fixedAmount: '0.00',
    bniFee: '2500.00',
    regexValidator: '^[0-9]{11,12}$',
    endpointUrl: 'https://mock.bni.internal/pln',
    status: 'ACTIVE',
  });
  const maintBiller = store.insertBiller({
    billerCode: 'MAINT_TELCO',
    displayName: 'Maintenance Telco',
    category: 'TELCO',
    billingNature: 'FIXED',
    fixedAmount: '100000.00',
    bniFee: '1000.00',
    endpointUrl: 'https://mock.bni.internal/maint',
    status: 'MAINTENANCE',
  });
  const inactiveBiller = store.insertBiller({
    billerCode: 'LEGACY_TV',
    displayName: 'Legacy TV',
    category: 'STREAMING',
    billingNature: 'FIXED',
    fixedAmount: '99000.00',
    bniFee: '1000.00',
    endpointUrl: 'https://mock.bni.internal/legacy',
    status: 'INACTIVE',
  });

  // Notification preferences
  addPref(store, { userId: dimas.userId, daysBefore: 3, isEnabled: true, alertOnPriceHike: true });
  addPref(store, { userId: silentUser.userId, daysBefore: 3, isEnabled: false, alertOnPriceHike: true });
  addPref(store, { userId: ratna.userId, daysBefore: 3, isEnabled: true, alertOnPriceHike: true });
  addPref(store, { userId: lowBalUser.userId, daysBefore: 3, isEnabled: true, alertOnPriceHike: true });
  // Note: noPrefUser intentionally has NO NOTIFICATION_PREFERENCES row!

  // Mandates due day 25 (eligible vs filtered/circuit-broken)
  const dimasSpotifyMandate = store.saveMandate({
    userId: dimas.userId,
    accountId: dimasAccount.accountId,
    billerId: spotifyBiller.billerId,
    customerRefNumber: 'dimas.aditya@gmail.com',
    billingCycleDay: 25,
    isBiometricVerified: true,
    status: 'ACTIVE',
    lastDetectedAmount: '54990.00',
  });
  // Month-end clamping mandate: billingCycleDay = 31
  const dimasNetflix31Mandate = store.saveMandate({
    userId: dimas.userId,
    accountId: dimasAccount.accountId,
    billerId: netflixBiller.billerId,
    customerRefNumber: 'dimas.aditya@gmail.com',
    billingCycleDay: 31,
    isBiometricVerified: true,
    status: 'ACTIVE',
    lastDetectedAmount: '186000.00',
  });
  const silentMandate = store.saveMandate({
    userId: silentUser.userId,
    accountId: silentAccount.accountId,
    billerId: spotifyBiller.billerId,
    customerRefNumber: 'silent.user@gmail.com',
    billingCycleDay: 25,
    isBiometricVerified: true,
    status: 'ACTIVE',
    lastDetectedAmount: '54990.00',
  });
  const ratnaDynMandate = store.saveMandate({
    userId: ratna.userId,
    accountId: ratnaAccount.accountId,
    billerId: plnBiller.billerId,
    customerRefNumber: '512345678901',
    billingCycleDay: 25,
    isBiometricVerified: true,
    status: 'ACTIVE',
    lastDetectedAmount: '1000000.00', // For +30% price hike test when inquiry returns 1300000.00
  });
  const lowBalMandate = store.saveMandate({
    userId: lowBalUser.userId,
    accountId: lowBalAccount.accountId,
    billerId: spotifyBiller.billerId,
    customerRefNumber: 'lowbal@gmail.com',
    billingCycleDay: 25,
    isBiometricVerified: true,
    status: 'ACTIVE',
    lastDetectedAmount: '54990.00',
  });
  const noPrefMandate = store.saveMandate({
    userId: noPrefUser.userId,
    accountId: noPrefAccount.accountId,
    billerId: spotifyBiller.billerId,
    customerRefNumber: 'nopref@gmail.com',
    billingCycleDay: 25,
    isBiometricVerified: true,
    status: 'ACTIVE',
    lastDetectedAmount: '54990.00',
  });
  // Blocked / Circuit-breaker mandates due day 25
  const maintMandate = store.saveMandate({
    userId: dimas.userId,
    accountId: dimasAccount.accountId,
    billerId: maintBiller.billerId,
    customerRefNumber: '0812345678',
    billingCycleDay: 25,
    isBiometricVerified: true,
    status: 'ACTIVE',
    lastDetectedAmount: '100000.00',
  });
  const inactiveMandate = store.saveMandate({
    userId: dimas.userId,
    accountId: dimasAccount.accountId,
    billerId: inactiveBiller.billerId,
    customerRefNumber: 'legacy-ref-01',
    billingCycleDay: 25,
    isBiometricVerified: true,
    status: 'ACTIVE',
    lastDetectedAmount: '99000.00',
  });
  const pausedMandate = store.saveMandate({
    userId: dimas.userId,
    accountId: dimasAccount.accountId,
    billerId: spotifyBiller.billerId,
    customerRefNumber: 'dimas.paused@gmail.com',
    billingCycleDay: 25,
    isBiometricVerified: true,
    status: 'PAUSED',
    lastDetectedAmount: '54990.00',
  });
  const unverifiedMandate = store.saveMandate({
    userId: dimas.userId,
    accountId: dimasAccount.accountId,
    billerId: spotifyBiller.billerId,
    customerRefNumber: 'dimas.unverified@gmail.com',
    billingCycleDay: 25,
    isBiometricVerified: false,
    status: 'ACTIVE',
    lastDetectedAmount: '54990.00',
  });
  const dormantMandate = store.saveMandate({
    userId: dimas.userId,
    accountId: dimasDormantAccount.accountId,
    billerId: spotifyBiller.billerId,
    customerRefNumber: 'dimas.dormant@gmail.com',
    billingCycleDay: 25,
    isBiometricVerified: true,
    status: 'ACTIVE',
    lastDetectedAmount: '54990.00',
  });

  // Admin portal actors
  const budiOps = store.insertAdmin({
    username: 'budi.ops',
    email: 'budi.ops@bni.co.id',
    passwordHash,
    fullName: 'Budi Hartanto',
    role: 'ADMIN_OPS',
    status: 'ACTIVE',
  });
  const sariBiz = store.insertAdmin({
    username: 'sari.biz',
    email: 'sari.biz@bni.co.id',
    passwordHash,
    fullName: 'Sari Kusuma',
    role: 'ADMIN_BIZ',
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
  const suspendedOps = store.insertAdmin({
    username: 'suspended.ops',
    email: 'suspended.ops@bni.co.id',
    passwordHash,
    fullName: 'Suspended Ops',
    role: 'ADMIN_OPS',
    status: 'SUSPENDED',
  });

  return {
    dimas,
    silentUser,
    ratna,
    lowBalUser,
    noPrefUser,
    dimasAccount,
    dimasDormantAccount,
    silentAccount,
    ratnaAccount,
    lowBalAccount,
    noPrefAccount,
    spotifyBiller,
    netflixBiller,
    plnBiller,
    maintBiller,
    inactiveBiller,
    dimasSpotifyMandate,
    dimasNetflix31Mandate,
    silentMandate,
    ratnaDynMandate,
    lowBalMandate,
    noPrefMandate,
    maintMandate,
    inactiveMandate,
    pausedMandate,
    unverifiedMandate,
    dormantMandate,
    budiOps,
    sariBiz,
    rakaSuper,
    suspendedOps,
  };
}
