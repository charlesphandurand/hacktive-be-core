import { MigrationInterface, QueryRunner } from 'typeorm';

const COLUMNS: Array<[string, string]> = [
  ['PRICE_HIKE_AMOUNT', 'NUMBER(15, 2) NULL'],
  ['PRICE_HIKE_DETECTED_AT', 'TIMESTAMP NULL'],
  ['PRICE_HIKE_ACK_AT', 'TIMESTAMP NULL'],
];

/**
 * Adds persisted price-hike tracking columns to SUBSCRIPTION_MANDATES (BE-06)
 * and a composite index on TRANSACTION_LOGS (MANDATE_ID, EXECUTED_AT) for calendar/history queries (BE-08/BE-07).
 */
export class MandatePriceHike1733500000000 implements MigrationInterface {
  public readonly name = 'MandatePriceHike1733500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const [column, definition] of COLUMNS) {
      await queryRunner.query(`
        DECLARE
          v_cnt NUMBER := 0;
        BEGIN
          SELECT COUNT(*) INTO v_cnt FROM user_tab_cols
          WHERE table_name = 'SUBSCRIPTION_MANDATES' AND column_name = '${column}';
          IF v_cnt = 0 THEN
            EXECUTE IMMEDIATE 'ALTER TABLE SUBSCRIPTION_MANDATES ADD (${column} ${definition})';
          END IF;
        END;
      `);
    }

    await queryRunner.query(
      'CREATE INDEX IF NOT EXISTS idx_tx_mandate_executed ON TRANSACTION_LOGS (MANDATE_ID, EXECUTED_AT)'
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS idx_tx_mandate_executed');

    for (const [column] of COLUMNS) {
      await queryRunner.query(`
        BEGIN
          FOR col IN (
            SELECT column_name FROM user_tab_cols
            WHERE table_name = 'SUBSCRIPTION_MANDATES' AND column_name = '${column}'
          ) LOOP
            EXECUTE IMMEDIATE 'ALTER TABLE SUBSCRIPTION_MANDATES DROP COLUMN ' || col.column_name;
          END LOOP;
        END;
      `);
    }
  }
}
