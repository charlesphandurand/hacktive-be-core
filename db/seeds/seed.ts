import bcrypt from 'bcryptjs';
import { sha256 } from '../../lib/crypto';
import { getCurrentWibYearMonth, shiftYearMonth } from '../../lib/formatters';
import { Money } from '../../lib/money';
import { logger } from '../../lib/logger';
import { closeDatabase, initializeDatabase } from '../data-source';
import {
  AccountEntity,
  AdminUserEntity,
  BillerEntity,
  NotificationEntity,
  NotificationPreferenceEntity,
  RefreshTokenEntity,
  SubscriptionMandateEntity,
  TransactionLogEntity,
  UserBiometricEntity,
  UserDeviceTokenEntity,
  UserEntity,
} from '../entities';

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

function hoursAgo(hours: number): Date {
  return new Date(Date.now() - hours * 60 * 60 * 1000);
}

function wibDueTimestamp(yearMonth: string, billingDay: number): Date {
  const [yearStr, monthStr] = yearMonth.split('-');
  const year = Number(yearStr);
  const monthNum = Number(monthStr);
  const lastDay = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();
  const clampedDay = Math.min(billingDay, lastDay);
  return new Date(`${yearStr}-${monthStr}-${String(clampedDay).padStart(2, '0')}T05:15:00.000+07:00`);
}

function daysFromNow(days: number): Date {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
}

export async function runSeed(): Promise<void> {
  const dataSource = await initializeDatabase();
  const defaultPasswordHash = await bcrypt.hash('Password123!', 10);

  await dataSource.transaction(async (manager) => {
    const userRepo = manager.getRepository(UserEntity);
    const adminRepo = manager.getRepository(AdminUserEntity);
    const bioRepo = manager.getRepository(UserBiometricEntity);
    const rtRepo = manager.getRepository(RefreshTokenEntity);
    const accountRepo = manager.getRepository(AccountEntity);
    const billerRepo = manager.getRepository(BillerEntity);
    const notifPrefRepo = manager.getRepository(NotificationPreferenceEntity);
    const notificationRepo = manager.getRepository(NotificationEntity);
    const deviceTokenRepo = manager.getRepository(UserDeviceTokenEntity);
    const mandateRepo = manager.getRepository(SubscriptionMandateEntity);
    const txRepo = manager.getRepository(TransactionLogEntity);

    // 1. Seed Customers (Dimas & Ratna)
    let dimas = await userRepo.findOne({ where: { email: 'dimas.aditya@gmail.com' } });
    if (!dimas) {
      dimas = await userRepo.save(
        userRepo.create({
          cifNumber: 'CIF991001',
          email: 'dimas.aditya@gmail.com',
          passwordHash: defaultPasswordHash,
          fullName: 'Dimas Aditya',
          phoneNumber: '081298765432',
          status: 'ACTIVE',
        })
      );
    }

    let ratna = await userRepo.findOne({ where: { email: 'ratna.sari@gmail.com' } });
    if (!ratna) {
      ratna = await userRepo.save(
        userRepo.create({
          cifNumber: 'CIF991002',
          email: 'ratna.sari@gmail.com',
          passwordHash: defaultPasswordHash,
          fullName: 'Ratna Sari',
          phoneNumber: '081387654321',
          status: 'ACTIVE',
        })
      );
    }

    // 2. Seed Admins (Budi & Sari)
    let budi = await adminRepo.findOne({ where: { username: 'budi.ops' } });
    if (!budi) {
      budi = await adminRepo.save(
        adminRepo.create({
          username: 'budi.ops',
          email: 'budi.ops@bni.co.id',
          passwordHash: defaultPasswordHash,
          fullName: 'Budi Hartanto',
          role: 'ADMIN_OPS',
          status: 'ACTIVE',
        })
      );
    }

    let sari = await adminRepo.findOne({ where: { username: 'sari.biz' } });
    if (!sari) {
      sari = await adminRepo.save(
        adminRepo.create({
          username: 'sari.biz',
          email: 'sari.biz@bni.co.id',
          passwordHash: defaultPasswordHash,
          fullName: 'Sari Kusuma',
          role: 'ADMIN_BIZ',
          status: 'ACTIVE',
        })
      );
    }

    // 3. Seed Device Biometrics
    const dimasBio = await bioRepo.findOne({
      where: { userId: dimas.userId, deviceId: 'device-ios-dimas-001' },
    });
    if (!dimasBio) {
      await bioRepo.save(
        bioRepo.create({
          userId: dimas.userId,
          deviceId: 'device-ios-dimas-001',
          publicKey: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA_MOCK_PUBKEY_DIMAS',
          isActive: true,
          lastUsedAt: new Date(),
        })
      );
    }

    const ratnaBio = await bioRepo.findOne({
      where: { userId: ratna.userId, deviceId: 'device-android-ratna-001' },
    });
    if (!ratnaBio) {
      await bioRepo.save(
        bioRepo.create({
          userId: ratna.userId,
          deviceId: 'device-android-ratna-001',
          publicKey: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA_MOCK_PUBKEY_RATNA',
          isActive: true,
          lastUsedAt: new Date(),
        })
      );
    }

    // 4. Seed Sample Refresh Tokens (Exclusive Arc)
    const custRt = await rtRepo.findOne({ where: { tokenHash: 'sha256_mock_customer_rt_001' } });
    if (!custRt) {
      await rtRepo.save(
        rtRepo.create({
          userId: dimas.userId,
          adminId: null,
          tokenHash: 'sha256_mock_customer_rt_001',
          deviceInfo: 'wondr-iOS/17.4 (iPhone 15)',
          expiresAt: daysFromNow(7),
          isRevoked: false,
        })
      );
    }

    const adminRt = await rtRepo.findOne({ where: { tokenHash: 'sha256_mock_admin_rt_001' } });
    if (!adminRt) {
      await rtRepo.save(
        rtRepo.create({
          userId: null,
          adminId: budi.adminId,
          tokenHash: 'sha256_mock_admin_rt_001',
          deviceInfo: 'Chrome/130.0 (BNI Ops Portal)',
          expiresAt: daysFromNow(1),
          isRevoked: false,
        })
      );
    }

    // 5. Seed Accounts
    let dimasAcc = await accountRepo.findOne({ where: { accountNumber: '0987654321' } });
    if (!dimasAcc) {
      dimasAcc = await accountRepo.save(
        accountRepo.create({
          userId: dimas.userId,
          accountNumber: '0987654321',
          accountType: 'BNI TAPLUS MUDA',
          balance: Money.from('8500000.00'),
          currency: 'IDR',
          status: 'ACTIVE',
        })
      );
    }

    let dimasAcc2 = await accountRepo.findOne({ where: { accountNumber: '0987650012' } });
    if (!dimasAcc2) {
      dimasAcc2 = await accountRepo.save(
        accountRepo.create({
          userId: dimas.userId,
          accountNumber: '0987650012',
          accountType: 'BNI TAPLUS',
          balance: Money.from('4200000.00'),
          currency: 'IDR',
          status: 'ACTIVE',
        })
      );
    }

    let ratnaAcc = await accountRepo.findOne({ where: { accountNumber: '0123456789' } });
    if (!ratnaAcc) {
      ratnaAcc = await accountRepo.save(
        accountRepo.create({
          userId: ratna.userId,
          accountNumber: '0123456789',
          accountType: 'BNI TAPLUS BISNIS',
          balance: Money.from('18250000.00'),
          currency: 'IDR',
          status: 'ACTIVE',
        })
      );
    }

    // 6. Seed Billers (with fixed valid PLN & Indihome regexes + SEED.md demo billers)
    const billerSeeds = [
      {
        billerCode: 'SPOTIFY_PREM',
        displayName: 'Spotify Premium',
        category: 'STREAMING' as const,
        billingNature: 'FIXED' as const,
        fixedAmount: Money.from('54990.00'),
        bniFee: Money.from('1500.00'),
        merchantFee: Money.from('0.00'),
        regexValidator: '^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$',
        endpointUrl: 'https://api.partner.mock/v1/spotify/charge',
        defaultBillingDay: 25,
        status: 'ACTIVE' as const,
      },
      {
        billerCode: 'NETFLIX_STD',
        displayName: 'Netflix Standard',
        category: 'STREAMING' as const,
        billingNature: 'FIXED' as const,
        fixedAmount: Money.from('186000.00'),
        bniFee: Money.from('2000.00'),
        merchantFee: Money.from('0.00'),
        regexValidator: '^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$',
        endpointUrl: 'https://api.partner.mock/v1/netflix/charge',
        defaultBillingDay: 28,
        status: 'ACTIVE' as const,
      },
      {
        billerCode: 'PLN_POST',
        displayName: 'PLN Pascabayar',
        category: 'UTILITIES' as const,
        billingNature: 'DYNAMIC' as const,
        fixedAmount: Money.from('0.00'),
        bniFee: Money.from('2500.00'),
        merchantFee: Money.from('1000.00'),
        regexValidator: '^[0-9]{11,12}$',
        endpointUrl: 'https://api.partner.mock/v1/pln/inquiry',
        defaultBillingDay: null,
        status: 'ACTIVE' as const,
      },
      {
        billerCode: 'TELKOM_INDI',
        displayName: 'Indihome Fiber',
        category: 'TELCO' as const,
        billingNature: 'DYNAMIC' as const,
        fixedAmount: Money.from('0.00'),
        bniFee: Money.from('2500.00'),
        merchantFee: Money.from('1500.00'),
        regexValidator: '^[0-9]{12}$',
        endpointUrl: 'https://api.partner.mock/v1/indihome/inquiry',
        defaultBillingDay: null,
        status: 'ACTIVE' as const,
      },
      {
        billerCode: 'YOUTUBE_PREM',
        displayName: 'YouTube Premium',
        category: 'STREAMING' as const,
        billingNature: 'FIXED' as const,
        fixedAmount: Money.from('71000.00'),
        bniFee: Money.from('1500.00'),
        merchantFee: Money.from('0.00'),
        regexValidator: '^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$',
        endpointUrl: 'https://api.partner.mock/v1/youtube/charge',
        defaultBillingDay: 12,
        status: 'ACTIVE' as const,
      },
      {
        billerCode: 'VIDIO_PLAT',
        displayName: 'Vidio Platinum',
        category: 'STREAMING' as const,
        billingNature: 'FIXED' as const,
        fixedAmount: Money.from('39000.00'),
        bniFee: Money.from('1500.00'),
        merchantFee: Money.from('0.00'),
        regexValidator: '^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$',
        endpointUrl: 'https://api.partner.mock/v1/vidio/charge',
        defaultBillingDay: 5,
        status: 'MAINTENANCE' as const,
        maintenanceReason: 'Scheduled Partner Maintenance',
        maintenanceAt: new Date(),
      },
    ];

    const billerMap = new Map<string, BillerEntity>();
    for (const seed of billerSeeds) {
      let existing = await billerRepo.findOne({ where: { billerCode: seed.billerCode } });
      if (!existing) {
        existing = await billerRepo.save(billerRepo.create(seed));
      } else if (existing.defaultBillingDay == null && seed.defaultBillingDay != null) {
        existing.defaultBillingDay = seed.defaultBillingDay;
        existing = await billerRepo.save(existing);
      }
      billerMap.set(seed.billerCode, existing);
    }

    const spotify = billerMap.get('SPOTIFY_PREM')!;
    const netflix = billerMap.get('NETFLIX_STD')!;
    const pln = billerMap.get('PLN_POST')!;
    const telkom = billerMap.get('TELKOM_INDI')!;
    const youtube = billerMap.get('YOUTUBE_PREM')!;

    // 7. Seed Notification Preferences (1:1 per customer)
    if (!(await notifPrefRepo.findOne({ where: { userId: dimas.userId } }))) {
      await notifPrefRepo.save(
        notifPrefRepo.create({
          userId: dimas.userId,
          daysBefore: 3,
          isEnabled: true,
          alertOnPriceHike: true,
        })
      );
    }

    if (!(await notifPrefRepo.findOne({ where: { userId: ratna.userId } }))) {
      await notifPrefRepo.save(
        notifPrefRepo.create({
          userId: ratna.userId,
          daysBefore: 2,
          isEnabled: true,
          alertOnPriceHike: true,
        })
      );
    }

    // 7b. Seed Customer Expo Device Push Tokens (iOS & Android)
    const dimasToken = await deviceTokenRepo.findOne({
      where: { expoPushToken: 'ExponentPushToken[mockDimasIosToken0001]' },
    });
    if (!dimasToken) {
      await deviceTokenRepo.save(
        deviceTokenRepo.create({
          userId: dimas.userId,
          deviceId: 'device-ios-dimas-001',
          expoPushToken: 'ExponentPushToken[mockDimasIosToken0001]',
          platform: 'IOS',
          deviceName: 'iPhone 15',
          isActive: true,
          lastUsedAt: new Date(),
        })
      );
    }

    const ratnaToken = await deviceTokenRepo.findOne({
      where: { expoPushToken: 'ExponentPushToken[mockRatnaAndroidToken0002]' },
    });
    if (!ratnaToken) {
      await deviceTokenRepo.save(
        deviceTokenRepo.create({
          userId: ratna.userId,
          deviceId: 'device-android-ratna-001',
          expoPushToken: 'ExponentPushToken[mockRatnaAndroidToken0002]',
          platform: 'ANDROID',
          deviceName: 'Samsung Galaxy S24',
          isActive: true,
          lastUsedAt: new Date(),
        })
      );
    }

    // 8. Seed Subscription Mandates
    let mSpotify = await mandateRepo.findOne({
      where: {
        userId: dimas.userId,
        billerId: spotify.billerId,
        customerRefNumber: 'dimas.aditya@gmail.com',
      },
    });
    if (!mSpotify) {
      mSpotify = await mandateRepo.save(
        mandateRepo.create({
          userId: dimas.userId,
          accountId: dimasAcc.accountId,
          billerId: spotify.billerId,
          customerRefNumber: 'dimas.aditya@gmail.com',
          billingCycleDay: 25,
          biometricToken: 'BIO-TOK-987123-XF9',
          isBiometricVerified: true,
          status: 'ACTIVE',
          lastDetectedAmount: Money.from('54990.00'),
        })
      );
    }

    let mNetflix = await mandateRepo.findOne({
      where: {
        userId: dimas.userId,
        billerId: netflix.billerId,
        customerRefNumber: 'dimas.aditya@gmail.com',
      },
    });
    if (!mNetflix) {
      mNetflix = await mandateRepo.save(
        mandateRepo.create({
          userId: dimas.userId,
          accountId: dimasAcc.accountId,
          billerId: netflix.billerId,
          customerRefNumber: 'dimas.aditya@gmail.com',
          billingCycleDay: 28,
          biometricToken: 'BIO-TOK-456789-QA2',
          isBiometricVerified: true,
          status: 'ACTIVE',
          lastDetectedAmount: Money.from('186000.00'),
        })
      );
    }

    let mPln = await mandateRepo.findOne({
      where: {
        userId: ratna.userId,
        billerId: pln.billerId,
        customerRefNumber: '512345678901',
      },
    });
    if (!mPln) {
      mPln = await mandateRepo.save(
        mandateRepo.create({
          userId: ratna.userId,
          accountId: ratnaAcc.accountId,
          billerId: pln.billerId,
          customerRefNumber: '512345678901',
          billingCycleDay: 20,
          biometricToken: 'BIO-TOK-112233-MM1',
          isBiometricVerified: true,
          status: 'ACTIVE',
          lastDetectedAmount: Money.from('1850000.00'),
        })
      );
    }

    // Additional demo mandates (Dimas total = 5 > 4 per user request; Ratna +1 PAUSED)
    let mYoutube = await mandateRepo.findOne({
      where: {
        userId: dimas.userId,
        billerId: youtube.billerId,
        customerRefNumber: 'dimas.aditya@gmail.com',
      },
    });
    if (!mYoutube) {
      mYoutube = await mandateRepo.save(
        mandateRepo.create({
          userId: dimas.userId,
          accountId: dimasAcc.accountId,
          billerId: youtube.billerId,
          customerRefNumber: 'dimas.aditya@gmail.com',
          billingCycleDay: 12,
          biometricToken: sha256('seed-bio-dimas-youtube'),
          isBiometricVerified: true,
          status: 'ACTIVE',
          lastDetectedAmount: Money.from('59000.00'),
          priceHikeAmount: Money.from('71000.00'),
          priceHikeDetectedAt: hoursAgo(3),
          priceHikeAckAt: null,
        })
      );
    } else {
      // Pulihkan kondisi demo kenaikan tarif setiap kali seed dijalankan (#21).
      mYoutube.status = 'ACTIVE';
      mYoutube.lastDetectedAmount = Money.from('59000.00');
      mYoutube.priceHikeAmount = Money.from('71000.00');
      mYoutube.priceHikeDetectedAt = hoursAgo(3);
      mYoutube.priceHikeAckAt = null;
      mYoutube = await mandateRepo.save(mYoutube);
    }

    let mDimasIndi = await mandateRepo.findOne({
      where: {
        userId: dimas.userId,
        billerId: telkom.billerId,
        customerRefNumber: '112233445599',
      },
    });
    if (!mDimasIndi) {
      mDimasIndi = await mandateRepo.save(
        mandateRepo.create({
          userId: dimas.userId,
          accountId: dimasAcc2.accountId,
          billerId: telkom.billerId,
          customerRefNumber: '112233445599',
          billingCycleDay: 15,
          biometricToken: sha256('seed-bio-dimas-indihome'),
          isBiometricVerified: true,
          status: 'PAUSED',
          lastDetectedAmount: Money.from('425000.00'),
        })
      );
    }

    let mDimasPln = await mandateRepo.findOne({
      where: {
        userId: dimas.userId,
        billerId: pln.billerId,
        customerRefNumber: '512345678990',
      },
    });
    if (!mDimasPln) {
      mDimasPln = await mandateRepo.save(
        mandateRepo.create({
          userId: dimas.userId,
          accountId: dimasAcc.accountId,
          billerId: pln.billerId,
          customerRefNumber: '512345678990',
          billingCycleDay: 20,
          biometricToken: sha256('seed-bio-dimas-pln'),
          isBiometricVerified: true,
          status: 'ACTIVE',
          lastDetectedAmount: Money.from('650000.00'),
        })
      );
    }

    let mRatnaIndi = await mandateRepo.findOne({
      where: {
        userId: ratna.userId,
        billerId: telkom.billerId,
        customerRefNumber: '112233445566',
      },
    });
    if (!mRatnaIndi) {
      mRatnaIndi = await mandateRepo.save(
        mandateRepo.create({
          userId: ratna.userId,
          accountId: ratnaAcc.accountId,
          billerId: telkom.billerId,
          customerRefNumber: '112233445566',
          billingCycleDay: 15,
          biometricToken: sha256('seed-bio-ratna-indihome'),
          isBiometricVerified: true,
          status: 'PAUSED',
          lastDetectedAmount: Money.from('425000.00'),
        })
      );
    }

    // 9. Seed Sample Transaction Logs
    // Transaksi contoh lama (#23) dihapus: riwayat 6 bulan Spotify sudah dibuat saveHistoricalSuccess().
    await txRepo.delete({ idempotencyKey: 'seed-subsync-m1-2026-11' });

    // Relative 6-month history & current-month demo transactions (SEED.md §4)
    const currentMonthWib = getCurrentWibYearMonth();
    const saveHistoricalSuccess = async (
      mandate: SubscriptionMandateEntity,
      monthOffset: number,
      amountStr: string,
      feeStr: string,
      billingDay: number
    ) => {
      const ym = shiftYearMonth(currentMonthWib, monthOffset);
      const key = `seed-hist-m${mandate.mandateId}-${ym}`;
      if (!(await txRepo.findOne({ where: { idempotencyKey: key } }))) {
        await txRepo.save(
          txRepo.create({
            mandateId: mandate.mandateId,
            amount: Money.from(amountStr),
            feeAmount: Money.from(feeStr),
            totalDebited: Money.add(amountStr, feeStr),
            status: 'SUCCESS',
            responseCode: '200',
            failureReason: null,
            failureCode: null,
            retryCount: 0,
            idempotencyKey: key,
            executedAt: wibDueTimestamp(ym, billingDay),
          })
        );
      }
    };

    for (let i = 6; i >= 1; i -= 1) {
      await saveHistoricalSuccess(mSpotify, -i, '54990.00', '1500.00', mSpotify.billingCycleDay);
      await saveHistoricalSuccess(mNetflix, -i, '186000.00', '2000.00', mNetflix.billingCycleDay);
      const plnHistAmount = `${1782000 + 11350 * (6 - i)}.00`;
      await saveHistoricalSuccess(mPln, -i, plnHistAmount, '2500.00', mPln.billingCycleDay);
    }

    for (let i = 3; i >= 1; i -= 1) {
      await saveHistoricalSuccess(mYoutube, -i, '59000.00', '1500.00', mYoutube.billingCycleDay);
    }

    // Kunci sama dengan buildMonthlyIdempotencyKey() di scheduler, supaya batch hari H
    // memakai baris ini dan tidak membuat debet kedua (#26, pola sama dengan Netflix #24).
    const plnRetryKey = `subsync-m${mPln.mandateId}-${currentMonthWib}`;
    const plnRetryExecutedAt = wibDueTimestamp(currentMonthWib, mPln.billingCycleDay);

    // Bersihkan baris lama dari seed sebelumnya (kunci format lama).
    await txRepo.delete({ idempotencyKey: 'seed-subsync-m3-2026-11' });

    let plnRetryTx = await txRepo.findOne({ where: { idempotencyKey: plnRetryKey } });
    if (!plnRetryTx) {
      plnRetryTx = await txRepo.save(
        txRepo.create({
          mandateId: mPln.mandateId,
          amount: Money.from('1850000.00'),
          feeAmount: Money.from('2500.00'),
          totalDebited: Money.add('1850000.00', '2500.00'),
          status: 'RETRY_QUEUE',
          responseCode: '504',
          failureReason: 'Partner Direct API Gateway Timeout',
          failureCode: 'PARTNER_TIMEOUT',
          retryCount: 1,
          idempotencyKey: plnRetryKey,
          executedAt: plnRetryExecutedAt,
        })
      );
    } else {
      // Pulihkan kondisi demo bila sempat berubah saat gladi (sama seperti Netflix #24).
      plnRetryTx.status = 'RETRY_QUEUE';
      plnRetryTx.responseCode = '504';
      plnRetryTx.failureReason = 'Partner Direct API Gateway Timeout';
      plnRetryTx.failureCode = 'PARTNER_TIMEOUT';
      plnRetryTx.retryCount = 1;
      plnRetryTx.executedAt = plnRetryExecutedAt;
      plnRetryTx = await txRepo.save(plnRetryTx);
    }

    // Kunci sama dengan buildMonthlyIdempotencyKey() di scheduler, supaya batch hari H memakai baris ini (#24).
    const failedNetflixKey = `subsync-m${mNetflix.mandateId}-${currentMonthWib}`;
    const failedNetflixExecutedAt = wibDueTimestamp(currentMonthWib, mNetflix.billingCycleDay);

    // Bersihkan baris lama dari seed sebelumnya (kunci format lama).
    await txRepo.delete({ idempotencyKey: `seed-failed-m${mNetflix.mandateId}-${currentMonthWib}` });

    let failedNetflixTx = await txRepo.findOne({ where: { idempotencyKey: failedNetflixKey } });
    if (!failedNetflixTx) {
      failedNetflixTx = await txRepo.save(
        txRepo.create({
          mandateId: mNetflix.mandateId,
          amount: Money.from('186000.00'),
          feeAmount: Money.from('2000.00'),
          totalDebited: Money.add('186000.00', '2000.00'),
          status: 'FAILED',
          responseCode: '422',
          failureReason: 'Account balance is insufficient for this debit',
          failureCode: 'INSUFFICIENT_BALANCE',
          retryCount: 0,
          idempotencyKey: failedNetflixKey,
          executedAt: failedNetflixExecutedAt,
        })
      );
    } else {
      // Pulihkan kondisi demo gagal debet Netflix jika sebelumnya sempat berubah saat gladi.
      failedNetflixTx.status = 'FAILED';
      failedNetflixTx.responseCode = '422';
      failedNetflixTx.failureReason = 'Account balance is insufficient for this debit';
      failedNetflixTx.failureCode = 'INSUFFICIENT_BALANCE';
      failedNetflixTx.retryCount = 0;
      failedNetflixTx.executedAt = failedNetflixExecutedAt;
      failedNetflixTx = await txRepo.save(failedNetflixTx);
    }

    // 10. Seed General Notifications (Customer & Admin Inbox - Exclusive Arc)
    const netflixDueDateStr = `${currentMonthWib}-${String(mNetflix.billingCycleDay).padStart(2, '0')}`;
    const existingCustM2Notif = await notificationRepo.findOne({
      where: { dedupKey: 'seed-ntf-cust-m2-2026-11' },
    });
    const custM2Title = 'Pengingat debet: Netflix Standard';
    const custM2Body =
      'Autodebet Netflix Standard dijalankan 3 hari lagi. Pastikan saldo cukup, ya.';
    const custM2Metadata = JSON.stringify({
      estimatedAmount: '186000.00',
      bniFee: '2000.00',
      totalEstimated: '188000.00',
      daysBefore: 3,
      actions: ['PAUSE_MANDATE', 'CANCEL_MANDATE'],
      billerName: 'Netflix Standard',
      dueDate: netflixDueDateStr,
    });
    if (!existingCustM2Notif) {
      await notificationRepo.save(
        notificationRepo.create({
          userId: dimas.userId,
          adminId: null,
          category: 'SUBSCRIPTION',
          eventType: 'MANDATE_REMINDER',
          title: custM2Title,
          body: custM2Body,
          referenceType: 'MANDATE',
          referenceId: String(mNetflix.mandateId),
          metadataJson: custM2Metadata,
          channel: 'BOTH',
          deliveryStatus: 'SENT',
          isRead: false,
          readAt: null,
          dedupKey: 'seed-ntf-cust-m2-2026-11',
        })
      );
    } else {
      existingCustM2Notif.title = custM2Title;
      existingCustM2Notif.body = custM2Body;
      existingCustM2Notif.metadataJson = custM2Metadata;
      await notificationRepo.save(existingCustM2Notif);
    }

    const existingAdminRetryNotif = await notificationRepo.findOne({
      where: { dedupKey: 'seed-ntf-admin-tx2-2026-11' },
    });
    const adminRetryBody = `Transaction #${plnRetryTx.transactionId} for PLN Pascabayar timed out (504) and moved to RETRY_QUEUE.`;
    const adminRetryRefId = String(plnRetryTx.transactionId);
    if (!existingAdminRetryNotif) {
      await notificationRepo.save(
        notificationRepo.create({
          userId: null,
          adminId: budi.adminId,
          category: 'OPERATIONS',
          eventType: 'RETRY_QUEUE_ALERT',
          title: 'Direct API Timeout Queued for Retry',
          body: adminRetryBody,
          referenceType: 'TRANSACTION',
          referenceId: adminRetryRefId,
          metadataJson: JSON.stringify({
            responseCode: '504',
            billerCode: 'PLN_POST',
            retryCount: 1,
          }),
          channel: 'IN_APP',
          deliveryStatus: 'SENT',
          isRead: false,
          readAt: null,
          dedupKey: 'seed-ntf-admin-tx2-2026-11',
        })
      );
    } else {
      existingAdminRetryNotif.body = adminRetryBody;
      existingAdminRetryNotif.referenceId = adminRetryRefId;
      await notificationRepo.save(existingAdminRetryNotif);
    }

    // Demo Indonesian notifications (SEED.md §5)
    const lastMonthWib = shiftYearMonth(currentMonthWib, -1);
    const spotifyLastMonthTx = await txRepo.findOne({
      where: { idempotencyKey: `seed-hist-m${mSpotify.mandateId}-${lastMonthWib}` },
    });

    const demoNotifications = [
      {
        userId: dimas.userId,
        category: 'SUBSCRIPTION' as const,
        eventType: 'MANDATE_REMINDER',
        title: 'Pengingat debet: Netflix Standard',
        body: 'Netflix Standard (Rp186.000) akan didebet tanggal 28. Saldo kamu mencukupi.',
        referenceType: 'MANDATE',
        referenceId: String(mNetflix.mandateId),
        metadataJson: JSON.stringify({
          flags: { priceHikeDetected: false, balanceSufficient: true },
          estimatedAmount: '186000.00',
          bniFee: '2000.00',
          totalEstimated: '188000.00',
          daysBefore: 3,
          actions: ['PAUSE_MANDATE', 'CANCEL_MANDATE'],
        }),
        isRead: false,
        readAt: null,
        createdAt: hoursAgo(5),
        dedupKey: 'seed-ntf-dimas-reminder-netflix',
      },
      {
        userId: dimas.userId,
        category: 'TRANSACTION' as const,
        eventType: 'DEBIT_SUCCESS',
        title: 'Debet berhasil: Spotify Premium',
        body: 'Spotify Premium Rp56.490 (termasuk biaya admin Rp1.500) berhasil didebet dari rekening BNI Taplus Muda •••4321.',
        referenceType: 'TRANSACTION',
        referenceId: String(spotifyLastMonthTx?.transactionId ?? mSpotify.mandateId),
        metadataJson: JSON.stringify({
          transactionId: spotifyLastMonthTx?.transactionId ?? null,
          mandateId: mSpotify.mandateId,
          billerCode: 'SPOTIFY_PREM',
          totalDebited: '56490.00',
          status: 'SUCCESS',
          responseCode: '200',
          failureCode: null,
        }),
        isRead: true,
        readAt: daysAgo(7),
        createdAt: daysAgo(7),
        dedupKey: 'seed-ntf-dimas-success-spotify',
      },
      {
        userId: dimas.userId,
        category: 'SUBSCRIPTION' as const,
        eventType: 'PRICE_HIKE_ALERT',
        title: 'Lonjakan tagihan: YouTube Premium',
        body: 'Tarif YouTube Premium naik 20,34% (Rp59.000 → Rp71.000). Cek rincian sebelum tanggal 12.',
        referenceType: 'MANDATE',
        referenceId: String(mYoutube.mandateId),
        metadataJson: JSON.stringify({
          flags: { priceHikeDetected: true, balanceSufficient: true },
          estimatedAmount: '71000.00',
          bniFee: '1500.00',
          totalEstimated: '72500.00',
          daysBefore: 3,
          actions: ['PAUSE_MANDATE', 'CANCEL_MANDATE'],
        }),
        isRead: false,
        readAt: null,
        createdAt: hoursAgo(3),
        dedupKey: 'seed-ntf-dimas-hike-youtube',
      },
      {
        userId: dimas.userId,
        category: 'TRANSACTION' as const,
        eventType: 'DEBIT_FAILED',
        title: 'Debet gagal: Netflix Standard',
        body: 'Saldo rekening tidak mencukupi sehingga debet dibatalkan.',
        referenceType: 'TRANSACTION',
        referenceId: String(failedNetflixTx.transactionId),
        metadataJson: JSON.stringify({
          transactionId: failedNetflixTx.transactionId,
          mandateId: mNetflix.mandateId,
          billerCode: 'NETFLIX_STD',
          totalDebited: '188000.00',
          status: 'FAILED',
          responseCode: '422',
          failureCode: 'INSUFFICIENT_BALANCE',
        }),
        isRead: false,
        readAt: null,
        createdAt: daysAgo(2),
        dedupKey: 'seed-ntf-dimas-failed-netflix',
      },
      {
        userId: ratna.userId,
        category: 'SUBSCRIPTION' as const,
        eventType: 'MANDATE_REMINDER',
        title: 'Pengingat debet: PLN Pascabayar',
        body: 'Tagihan PLN Pascabayar jatuh tempo tanggal 20. Saldo kamu mencukupi.',
        referenceType: 'MANDATE',
        referenceId: String(mPln.mandateId),
        metadataJson: JSON.stringify({
          flags: { priceHikeDetected: false, balanceSufficient: true },
          estimatedAmount: '1850000.00',
          bniFee: '2500.00',
          totalEstimated: '1852500.00',
          daysBefore: 2,
          actions: ['PAUSE_MANDATE', 'CANCEL_MANDATE'],
        }),
        isRead: false,
        readAt: null,
        createdAt: hoursAgo(20),
        dedupKey: 'seed-ntf-ratna-reminder-pln',
      },
      {
        userId: ratna.userId,
        category: 'TRANSACTION' as const,
        eventType: 'DEBIT_FAILED',
        title: 'Pembayaran PLN tertunda',
        body: 'Penagihan PLN Pascabayar gagal karena gangguan mitra dan akan dicoba ulang.',
        referenceType: 'TRANSACTION',
        referenceId: String(plnRetryTx.transactionId),
        metadataJson: JSON.stringify({
          transactionId: plnRetryTx.transactionId,
          mandateId: mPln.mandateId,
          billerCode: 'PLN_POST',
          totalDebited: '1852500.00',
          status: 'RETRY_QUEUE',
          responseCode: '504',
          failureCode: 'PARTNER_TIMEOUT',
        }),
        isRead: true,
        readAt: daysAgo(1),
        createdAt: daysAgo(1),
        dedupKey: 'seed-ntf-ratna-retry-pln',
      },
    ];

    for (const ntf of demoNotifications) {
      const existingNtf = await notificationRepo.findOne({ where: { dedupKey: ntf.dedupKey } });
      if (!existingNtf) {
        await notificationRepo.save(
          notificationRepo.create({
            ...ntf,
            adminId: null,
            channel: 'IN_APP',
            deliveryStatus: 'SENT',
          })
        );
      } else if (
        ntf.dedupKey === 'seed-ntf-dimas-failed-netflix' ||
        ntf.dedupKey === 'seed-ntf-ratna-retry-pln'
      ) {
        existingNtf.referenceId = ntf.referenceId;
        existingNtf.metadataJson = ntf.metadataJson;
        await notificationRepo.save(existingNtf);
      }
    }
  });

  logger.info('Database seed completed idempotently');
}

if (require.main === module) {
  runSeed()
    .then(async () => {
      await closeDatabase();
      process.exit(0);
    })
    .catch(async (err) => {
      logger.error('Database seed failed', {
        error: err instanceof Error ? err.message : String(err),
      });
      await closeDatabase();
      process.exit(1);
    });
}
