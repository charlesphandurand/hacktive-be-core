import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Normalizes NOTIFICATION_PREFERENCES.DAYS_BEFORE and tightens CHK_NOTIF_DAYS
 * to the PRD enum {1, 2, 3, 5, 7} (BE-09).
 */
export class ReminderDaysEnum1733600000000 implements MigrationInterface {
  public readonly name = 'ReminderDaysEnum1733600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE NOTIFICATION_PREFERENCES
      SET DAYS_BEFORE = CASE
        WHEN DAYS_BEFORE <= 1 THEN 1
        WHEN DAYS_BEFORE = 4  THEN 3
        WHEN DAYS_BEFORE = 6  THEN 5
        WHEN DAYS_BEFORE >= 8 THEN 7
        ELSE DAYS_BEFORE
      END
      WHERE DAYS_BEFORE NOT IN (1, 2, 3, 5, 7)
    `);

    await queryRunner.query(`
      BEGIN
        FOR c IN (
          SELECT constraint_name FROM user_constraints
          WHERE table_name = 'NOTIFICATION_PREFERENCES'
            AND constraint_name = 'CHK_NOTIF_DAYS'
        ) LOOP
          EXECUTE IMMEDIATE 'ALTER TABLE NOTIFICATION_PREFERENCES DROP CONSTRAINT ' || c.constraint_name;
        END LOOP;
        EXECUTE IMMEDIATE 'ALTER TABLE NOTIFICATION_PREFERENCES ADD CONSTRAINT chk_notif_days CHECK (days_before IN (1, 2, 3, 5, 7))';
      END;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      BEGIN
        FOR c IN (
          SELECT constraint_name FROM user_constraints
          WHERE table_name = 'NOTIFICATION_PREFERENCES'
            AND constraint_name = 'CHK_NOTIF_DAYS'
        ) LOOP
          EXECUTE IMMEDIATE 'ALTER TABLE NOTIFICATION_PREFERENCES DROP CONSTRAINT ' || c.constraint_name;
        END LOOP;
        EXECUTE IMMEDIATE 'ALTER TABLE NOTIFICATION_PREFERENCES ADD CONSTRAINT chk_notif_days CHECK (days_before BETWEEN 0 AND 14)';
      END;
    `);
  }
}
