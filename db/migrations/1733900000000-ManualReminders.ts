import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Creates MANUAL_REMINDERS table for customers saving manual pay reminders
 * when a biller is unreachable or under maintenance (BE-13).
 */
export class ManualReminders1733900000000 implements MigrationInterface {
  public readonly name = 'ManualReminders1733900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS MANUAL_REMINDERS (
        REMINDER_ID         NUMBER(10)    GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        USER_ID             NUMBER(10)    NOT NULL,
        BILLER_ID           NUMBER(10)    NOT NULL,
        CUSTOMER_REF_NUMBER VARCHAR2(100) NOT NULL,
        DUE_DAY             NUMBER(2)     NOT NULL,
        STATUS              VARCHAR2(12)  DEFAULT 'ACTIVE' NOT NULL,
        CREATED_AT          TIMESTAMP     DEFAULT SYSTIMESTAMP NOT NULL,
        CONSTRAINT fk_mr_user    FOREIGN KEY (USER_ID)   REFERENCES USERS (USER_ID),
        CONSTRAINT fk_mr_biller  FOREIGN KEY (BILLER_ID) REFERENCES BILLERS (BILLER_ID),
        CONSTRAINT chk_mr_day    CHECK (DUE_DAY BETWEEN 1 AND 31),
        CONSTRAINT chk_mr_status CHECK (STATUS IN ('ACTIVE', 'CANCELLED'))
      )
    `);

    await queryRunner.query(
      'CREATE INDEX IF NOT EXISTS idx_mr_user_status ON MANUAL_REMINDERS (USER_ID, STATUS)'
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS MANUAL_REMINDERS CASCADE CONSTRAINTS');
  }
}
