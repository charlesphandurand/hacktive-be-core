import bcrypt from 'bcryptjs';
import { Money } from '../../lib/money';
import { logger } from '../../lib/logger';
import { closeDatabase, initializeDatabase } from '../data-source';
import {
  AccountEntity,
  AdminUserEntity,
  BillerEntity,
  NotificationPreferenceEntity,
  RefreshTokenEntity,
  SubscriptionMandateEntity,
  TransactionLogEntity,
  UserBiometricEntity,
  UserEntity,
} from '../entities';

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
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
    const notifRepo = manager.getRepository(NotificationPreferenceEntity);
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

    // 6. Seed Billers (with fixed valid PLN & Indihome regexes)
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
      },
    ];

    const billerMap = new Map<string, BillerEntity>();
    for (const seed of billerSeeds) {
      let existing = await billerRepo.findOne({ where: { billerCode: seed.billerCode } });
      if (!existing) {
        existing = await billerRepo.save(billerRepo.create({ ...seed, status: 'ACTIVE' }));
      }
      billerMap.set(seed.billerCode, existing);
    }

    const spotify = billerMap.get('SPOTIFY_PREM')!;
    const netflix = billerMap.get('NETFLIX_STD')!;
    const pln = billerMap.get('PLN_POST')!;

    // 7. Seed Notification Preferences (1:1 per customer)
    if (!(await notifRepo.findOne({ where: { userId: dimas.userId } }))) {
      await notifRepo.save(
        notifRepo.create({
          userId: dimas.userId,
          daysBefore: 3,
          isEnabled: true,
          alertOnPriceHike: true,
          alertOnInactivity: true,
        })
      );
    }

    if (!(await notifRepo.findOne({ where: { userId: ratna.userId } }))) {
      await notifRepo.save(
        notifRepo.create({
          userId: ratna.userId,
          daysBefore: 2,
          isEnabled: true,
          alertOnPriceHike: true,
          alertOnInactivity: false,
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
          lastActivityDate: daysAgo(10),
          isInactivityFlagged: false,
        })
      );
    }

    const mNetflix = await mandateRepo.findOne({
      where: {
        userId: dimas.userId,
        billerId: netflix.billerId,
        customerRefNumber: 'dimas.aditya@gmail.com',
      },
    });
    if (!mNetflix) {
      await mandateRepo.save(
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
          lastActivityDate: daysAgo(50),
          isInactivityFlagged: true,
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
          lastActivityDate: daysAgo(2),
          isInactivityFlagged: false,
        })
      );
    }

    // 9. Seed Sample Transaction Logs
    if (!(await txRepo.findOne({ where: { idempotencyKey: 'seed-subsync-m1-2026-11' } }))) {
      await txRepo.save(
        txRepo.create({
          mandateId: mSpotify.mandateId,
          amount: Money.from('54990.00'),
          feeAmount: Money.from('1500.00'),
          totalDebited: Money.add('54990.00', '1500.00'),
          status: 'SUCCESS',
          responseCode: '200',
          failureReason: null,
          retryCount: 0,
          idempotencyKey: 'seed-subsync-m1-2026-11',
          executedAt: daysAgo(7),
        })
      );
    }

    if (!(await txRepo.findOne({ where: { idempotencyKey: 'seed-subsync-m3-2026-11' } }))) {
      await txRepo.save(
        txRepo.create({
          mandateId: mPln.mandateId,
          amount: Money.from('1850000.00'),
          feeAmount: Money.from('2500.00'),
          totalDebited: Money.add('1850000.00', '2500.00'),
          status: 'RETRY_QUEUE',
          responseCode: '504',
          failureReason: 'Partner Direct API Gateway Timeout',
          retryCount: 1,
          idempotencyKey: 'seed-subsync-m3-2026-11',
          executedAt: daysAgo(1),
        })
      );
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
