import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds DEFAULT_BILLING_DAY column and check constraint to BILLERS and seeds
 * default billing days for SPOTIFY_PREM (25) and NETFLIX_STD (28) (BE-12).
 */
export class BillerDefaultBillingDay1733800000000 implements MigrationInterface {
  public readonly name = 'BillerDefaultBillingDay1733800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DECLARE
        v_cnt NUMBER := 0;
      BEGIN
        SELECT COUNT(*) INTO v_cnt FROM user_tab_cols
        WHERE table_name = 'BILLERS' AND column_name = 'DEFAULT_BILLING_DAY';
        IF v_cnt = 0 THEN
          EXECUTE IMMEDIATE 'ALTER TABLE BILLERS ADD (DEFAULT_BILLING_DAY NUMBER(2) NULL)';
        END IF;

        SELECT COUNT(*) INTO v_cnt FROM user_constraints
        WHERE table_name = 'BILLERS' AND constraint_name = 'CHK_BILLER_BILLING_DAY';
        IF v_cnt = 0 THEN
          EXECUTE IMMEDIATE 'ALTER TABLE BILLERS ADD CONSTRAINT chk_biller_billing_day CHECK (DEFAULT_BILLING_DAY BETWEEN 1 AND 31)';
        END IF;
      END;
    `);

    await queryRunner.query(
      `UPDATE BILLERS SET DEFAULT_BILLING_DAY = 25 WHERE BILLER_CODE = 'SPOTIFY_PREM' AND DEFAULT_BILLING_DAY IS NULL`
    );
    await queryRunner.query(
      `UPDATE BILLERS SET DEFAULT_BILLING_DAY = 28 WHERE BILLER_CODE = 'NETFLIX_STD' AND DEFAULT_BILLING_DAY IS NULL`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      BEGIN
        FOR c IN (
          SELECT constraint_name FROM user_constraints
          WHERE table_name = 'BILLERS' AND constraint_name = 'CHK_BILLER_BILLING_DAY'
        ) LOOP
          EXECUTE IMMEDIATE 'ALTER TABLE BILLERS DROP CONSTRAINT ' || c.constraint_name;
        END LOOP;

        FOR col IN (
          SELECT column_name FROM user_tab_cols
          WHERE table_name = 'BILLERS' AND column_name = 'DEFAULT_BILLING_DAY'
        ) LOOP
          EXECUTE IMMEDIATE 'ALTER TABLE BILLERS DROP COLUMN ' || col.column_name;
        END LOOP;
      END;
    `);
  }
}
