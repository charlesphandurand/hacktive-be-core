import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Initial 9-table normalized Oracle Database 23ai / 23.26.4.0-lite schema.
 * Uses Oracle 23 native IF NOT EXISTS / DROP IF EXISTS so it remains safe alongside Docker init scripts.
 */
export class InitialSchema1733100000000 implements MigrationInterface {
  public readonly name = 'InitialSchema1733100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS USERS (
        user_id          NUMBER(10) GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        cif_number       VARCHAR2(15) NOT NULL UNIQUE,
        email            VARCHAR2(100) NOT NULL UNIQUE,
        password_hash    VARCHAR2(255) NOT NULL,
        full_name        VARCHAR2(100) NOT NULL,
        phone_number     VARCHAR2(20) NOT NULL,
        status           VARCHAR2(15) DEFAULT 'ACTIVE' NOT NULL,
        created_at       TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
        CONSTRAINT chk_users_status CHECK (status IN ('ACTIVE', 'SUSPENDED'))
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS ADMIN_USERS (
        admin_id         NUMBER(10) GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        username         VARCHAR2(50) NOT NULL UNIQUE,
        email            VARCHAR2(100) NOT NULL UNIQUE,
        password_hash    VARCHAR2(255) NOT NULL,
        full_name        VARCHAR2(100) NOT NULL,
        role             VARCHAR2(20) NOT NULL,
        status           VARCHAR2(15) DEFAULT 'ACTIVE' NOT NULL,
        created_at       TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
        CONSTRAINT chk_admin_role CHECK (role IN ('ADMIN_OPS', 'ADMIN_BIZ', 'SUPER_ADMIN')),
        CONSTRAINT chk_admin_status CHECK (status IN ('ACTIVE', 'SUSPENDED'))
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS USER_BIOMETRICS (
        biometric_id     NUMBER(10) GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        user_id          NUMBER(10) NOT NULL,
        device_id        VARCHAR2(100) NOT NULL,
        public_key       VARCHAR2(1000) NOT NULL,
        is_active        CHAR(1) DEFAULT 'Y' NOT NULL,
        created_at       TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
        last_used_at     TIMESTAMP,
        CONSTRAINT fk_bio_user FOREIGN KEY (user_id) REFERENCES USERS(user_id),
        CONSTRAINT chk_bio_active CHECK (is_active IN ('Y', 'N')),
        CONSTRAINT uq_user_device UNIQUE (user_id, device_id)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS REFRESH_TOKENS (
        token_id         NUMBER(10) GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        user_id          NUMBER(10),
        admin_id         NUMBER(10),
        token_hash       VARCHAR2(255) NOT NULL UNIQUE,
        device_info      VARCHAR2(150),
        expires_at       TIMESTAMP NOT NULL,
        is_revoked       CHAR(1) DEFAULT 'N' NOT NULL,
        created_at       TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
        CONSTRAINT fk_rt_user FOREIGN KEY (user_id) REFERENCES USERS(user_id),
        CONSTRAINT fk_rt_admin FOREIGN KEY (admin_id) REFERENCES ADMIN_USERS(admin_id),
        CONSTRAINT chk_rt_revoked CHECK (is_revoked IN ('Y', 'N')),
        CONSTRAINT chk_rt_owner CHECK (
          (user_id IS NOT NULL AND admin_id IS NULL) OR
          (user_id IS NULL AND admin_id IS NOT NULL)
        )
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS ACCOUNTS (
        account_id       NUMBER(10) GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        user_id          NUMBER(10) NOT NULL,
        account_number   VARCHAR2(20) NOT NULL UNIQUE,
        account_type     VARCHAR2(30) DEFAULT 'TAPLUS' NOT NULL,
        balance          NUMBER(15, 2) DEFAULT 0.00 NOT NULL,
        currency         VARCHAR2(3) DEFAULT 'IDR' NOT NULL,
        status           VARCHAR2(15) DEFAULT 'ACTIVE' NOT NULL,
        created_at       TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
        CONSTRAINT fk_accounts_user FOREIGN KEY (user_id) REFERENCES USERS(user_id),
        CONSTRAINT chk_accounts_balance CHECK (balance >= 0),
        CONSTRAINT chk_accounts_status CHECK (status IN ('ACTIVE', 'DORMANT', 'BLOCKED'))
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS BILLERS (
        biller_id        NUMBER(10) GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        biller_code      VARCHAR2(30) NOT NULL UNIQUE,
        display_name     VARCHAR2(100) NOT NULL,
        category         VARCHAR2(30) NOT NULL,
        billing_nature   VARCHAR2(10) NOT NULL,
        fixed_amount     NUMBER(15, 2) DEFAULT 0.00 NOT NULL,
        bni_fee          NUMBER(8, 2) DEFAULT 0.00 NOT NULL,
        merchant_fee     NUMBER(8, 2) DEFAULT 0.00 NOT NULL,
        regex_validator  VARCHAR2(150),
        endpoint_url     VARCHAR2(255) NOT NULL,
        logo_url         VARCHAR2(255),
        status           VARCHAR2(15) DEFAULT 'ACTIVE' NOT NULL,
        created_at       TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
        CONSTRAINT chk_billers_category CHECK (category IN ('STREAMING', 'UTILITIES', 'SAAS', 'TELCO')),
        CONSTRAINT chk_billers_nature CHECK (billing_nature IN ('FIXED', 'DYNAMIC')),
        CONSTRAINT chk_billers_status CHECK (status IN ('ACTIVE', 'MAINTENANCE', 'INACTIVE'))
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS SUBSCRIPTION_MANDATES (
        mandate_id              NUMBER(10) GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        user_id                 NUMBER(10) NOT NULL,
        account_id              NUMBER(10) NOT NULL,
        biller_id               NUMBER(10) NOT NULL,
        customer_ref_number     VARCHAR2(100) NOT NULL,
        billing_cycle_day       NUMBER(2) NOT NULL,
        biometric_token         VARCHAR2(100) NOT NULL,
        is_biometric_verified   CHAR(1) DEFAULT 'Y' NOT NULL,
        status                  VARCHAR2(15) DEFAULT 'ACTIVE' NOT NULL,
        last_detected_amount    NUMBER(15, 2) DEFAULT 0.00 NOT NULL,
        last_activity_date      DATE,
        is_inactivity_flagged   CHAR(1) DEFAULT 'N' NOT NULL,
        created_at              TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
        CONSTRAINT fk_mandates_user FOREIGN KEY (user_id) REFERENCES USERS(user_id),
        CONSTRAINT fk_mandates_account FOREIGN KEY (account_id) REFERENCES ACCOUNTS(account_id),
        CONSTRAINT fk_mandates_biller FOREIGN KEY (biller_id) REFERENCES BILLERS(biller_id),
        CONSTRAINT chk_mandates_cycle CHECK (billing_cycle_day BETWEEN 1 AND 31),
        CONSTRAINT chk_mandates_biometric CHECK (is_biometric_verified IN ('Y', 'N')),
        CONSTRAINT chk_mandates_status CHECK (status IN ('ACTIVE', 'PAUSED', 'TERMINATED')),
        CONSTRAINT chk_mandates_inactivity CHECK (is_inactivity_flagged IN ('Y', 'N')),
        CONSTRAINT uq_user_biller_ref UNIQUE (user_id, biller_id, customer_ref_number)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS NOTIFICATION_PREFERENCES (
        pref_id             NUMBER(10) GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        user_id             NUMBER(10) NOT NULL UNIQUE,
        days_before         NUMBER(2) DEFAULT 3 NOT NULL,
        is_enabled          CHAR(1) DEFAULT 'Y' NOT NULL,
        alert_on_price_hike CHAR(1) DEFAULT 'Y' NOT NULL,
        alert_on_inactivity CHAR(1) DEFAULT 'Y' NOT NULL,
        updated_at          TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
        CONSTRAINT fk_notif_user FOREIGN KEY (user_id) REFERENCES USERS(user_id),
        CONSTRAINT chk_notif_days CHECK (days_before BETWEEN 0 AND 14),
        CONSTRAINT chk_notif_enabled CHECK (is_enabled IN ('Y', 'N')),
        CONSTRAINT chk_notif_hike CHECK (alert_on_price_hike IN ('Y', 'N')),
        CONSTRAINT chk_notif_inactivity CHECK (alert_on_inactivity IN ('Y', 'N'))
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS TRANSACTION_LOGS (
        transaction_id      NUMBER(10) GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        mandate_id          NUMBER(10) NOT NULL,
        amount              NUMBER(15, 2) NOT NULL,
        fee_amount          NUMBER(8, 2) DEFAULT 0.00 NOT NULL,
        total_debited       NUMBER(15, 2) NOT NULL,
        status              VARCHAR2(20) DEFAULT 'PENDING' NOT NULL,
        response_code       VARCHAR2(10),
        failure_reason      VARCHAR2(255),
        retry_count         NUMBER(2) DEFAULT 0 NOT NULL,
        idempotency_key     VARCHAR2(64) NOT NULL UNIQUE,
        executed_at         TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
        CONSTRAINT fk_tx_mandate FOREIGN KEY (mandate_id) REFERENCES SUBSCRIPTION_MANDATES(mandate_id),
        CONSTRAINT chk_tx_status CHECK (status IN ('PENDING', 'SUCCESS', 'FAILED', 'RETRY_QUEUE'))
      )
    `);

    await queryRunner.query(
      'CREATE INDEX IF NOT EXISTS idx_bio_user_device ON USER_BIOMETRICS(user_id, device_id, is_active)'
    );
    await queryRunner.query('CREATE INDEX IF NOT EXISTS idx_rt_user_id ON REFRESH_TOKENS(user_id)');
    await queryRunner.query('CREATE INDEX IF NOT EXISTS idx_rt_admin_id ON REFRESH_TOKENS(admin_id)');
    await queryRunner.query(
      'CREATE INDEX IF NOT EXISTS idx_mandates_cycle ON SUBSCRIPTION_MANDATES(billing_cycle_day, status)'
    );
    await queryRunner.query(
      'CREATE INDEX IF NOT EXISTS idx_tx_mandate_status ON TRANSACTION_LOGS(mandate_id, status)'
    );
    await queryRunner.query(
      'CREATE INDEX IF NOT EXISTS idx_tx_executed_at ON TRANSACTION_LOGS(executed_at)'
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS TRANSACTION_LOGS CASCADE CONSTRAINTS');
    await queryRunner.query('DROP TABLE IF EXISTS NOTIFICATION_PREFERENCES CASCADE CONSTRAINTS');
    await queryRunner.query('DROP TABLE IF EXISTS SUBSCRIPTION_MANDATES CASCADE CONSTRAINTS');
    await queryRunner.query('DROP TABLE IF EXISTS REFRESH_TOKENS CASCADE CONSTRAINTS');
    await queryRunner.query('DROP TABLE IF EXISTS USER_BIOMETRICS CASCADE CONSTRAINTS');
    await queryRunner.query('DROP TABLE IF EXISTS ACCOUNTS CASCADE CONSTRAINTS');
    await queryRunner.query('DROP TABLE IF EXISTS BILLERS CASCADE CONSTRAINTS');
    await queryRunner.query('DROP TABLE IF EXISTS ADMIN_USERS CASCADE CONSTRAINTS');
    await queryRunner.query('DROP TABLE IF EXISTS USERS CASCADE CONSTRAINTS');
  }
}
