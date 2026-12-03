import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds general-purpose customer/admin NOTIFICATIONS inbox & delivery log
 * and USER_DEVICE_TOKENS for Expo Push (Android FCM / iOS APNs).
 */
export class NotificationsAndDeviceTokens1733200000000 implements MigrationInterface {
  public readonly name = 'NotificationsAndDeviceTokens1733200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS NOTIFICATIONS (
        notification_id     NUMBER(10) GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        user_id             NUMBER(10),
        admin_id            NUMBER(10),
        category            VARCHAR2(30) NOT NULL,
        event_type          VARCHAR2(50) NOT NULL,
        title               VARCHAR2(150) NOT NULL,
        body                VARCHAR2(500) NOT NULL,
        reference_type      VARCHAR2(30),
        reference_id        VARCHAR2(64),
        metadata_json       CLOB,
        channel             VARCHAR2(20) DEFAULT 'BOTH' NOT NULL,
        delivery_status     VARCHAR2(20) DEFAULT 'SENT' NOT NULL,
        is_read             CHAR(1) DEFAULT 'N' NOT NULL,
        read_at             TIMESTAMP,
        dedup_key           VARCHAR2(100) UNIQUE,
        created_at          TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
        CONSTRAINT fk_ntf_user FOREIGN KEY (user_id) REFERENCES USERS(user_id),
        CONSTRAINT fk_ntf_admin FOREIGN KEY (admin_id) REFERENCES ADMIN_USERS(admin_id),
        CONSTRAINT chk_ntf_owner CHECK (
          (user_id IS NOT NULL AND admin_id IS NULL) OR
          (user_id IS NULL AND admin_id IS NOT NULL)
        ),
        CONSTRAINT chk_ntf_category CHECK (
          category IN ('SUBSCRIPTION', 'TRANSACTION', 'SECURITY', 'OPERATIONS', 'SYSTEM', 'PROMO')
        ),
        CONSTRAINT chk_ntf_channel CHECK (channel IN ('IN_APP', 'PUSH', 'BOTH')),
        CONSTRAINT chk_ntf_delivery CHECK (delivery_status IN ('PENDING', 'SENT', 'FAILED', 'SKIPPED')),
        CONSTRAINT chk_ntf_read CHECK (is_read IN ('Y', 'N'))
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS USER_DEVICE_TOKENS (
        device_token_id     NUMBER(10) GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        user_id             NUMBER(10) NOT NULL,
        device_id           VARCHAR2(100) NOT NULL,
        expo_push_token     VARCHAR2(255) NOT NULL UNIQUE,
        platform            VARCHAR2(10) NOT NULL,
        device_name         VARCHAR2(100),
        is_active           CHAR(1) DEFAULT 'Y' NOT NULL,
        last_used_at        TIMESTAMP,
        created_at          TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
        updated_at          TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
        CONSTRAINT fk_dev_tokens_user FOREIGN KEY (user_id) REFERENCES USERS(user_id),
        CONSTRAINT chk_dev_tokens_platform CHECK (platform IN ('ANDROID', 'IOS')),
        CONSTRAINT chk_dev_tokens_active CHECK (is_active IN ('Y', 'N'))
      )
    `);

    await queryRunner.query(
      'CREATE INDEX IF NOT EXISTS idx_ntf_user_read_created ON NOTIFICATIONS(user_id, is_read, created_at)'
    );
    await queryRunner.query(
      'CREATE INDEX IF NOT EXISTS idx_ntf_admin_read_created ON NOTIFICATIONS(admin_id, is_read, created_at)'
    );
    await queryRunner.query(
      'CREATE INDEX IF NOT EXISTS idx_dev_tokens_user_active ON USER_DEVICE_TOKENS(user_id, is_active)'
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS USER_DEVICE_TOKENS CASCADE CONSTRAINTS');
    await queryRunner.query('DROP TABLE IF EXISTS NOTIFICATIONS CASCADE CONSTRAINTS');
  }
}
