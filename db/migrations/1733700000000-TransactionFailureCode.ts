import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds structured FAILURE_CODE column to TRANSACTION_LOGS with best-effort backfill
 * for existing FAILED and RETRY_QUEUE rows (BE-10).
 */
export class TransactionFailureCode1733700000000 implements MigrationInterface {
  public readonly name = 'TransactionFailureCode1733700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DECLARE
        v_cnt NUMBER := 0;
      BEGIN
        SELECT COUNT(*) INTO v_cnt FROM user_tab_cols
        WHERE table_name = 'TRANSACTION_LOGS' AND column_name = 'FAILURE_CODE';
        IF v_cnt = 0 THEN
          EXECUTE IMMEDIATE 'ALTER TABLE TRANSACTION_LOGS ADD (FAILURE_CODE VARCHAR2(40) NULL)';
        END IF;
      END;
    `);

    await queryRunner.query(`
      UPDATE TRANSACTION_LOGS
      SET FAILURE_CODE = CASE
        WHEN LOWER(FAILURE_REASON) LIKE '%insufficient%' THEN 'INSUFFICIENT_BALANCE'
        WHEN LOWER(FAILURE_REASON) LIKE '%max retry%'    THEN 'MAX_RETRY_EXCEEDED'
        WHEN LOWER(FAILURE_REASON) LIKE '%timeout%'      THEN 'PARTNER_TIMEOUT'
        ELSE 'UNKNOWN'
      END
      WHERE STATUS IN ('FAILED', 'RETRY_QUEUE')
        AND FAILURE_CODE IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      BEGIN
        FOR col IN (
          SELECT column_name FROM user_tab_cols
          WHERE table_name = 'TRANSACTION_LOGS' AND column_name = 'FAILURE_CODE'
        ) LOOP
          EXECUTE IMMEDIATE 'ALTER TABLE TRANSACTION_LOGS DROP COLUMN ' || col.column_name;
        END LOOP;
      END;
    `);
  }
}
