import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Removes MVP Zombie Subscription / inactivity tracking columns and check constraints
 * from SUBSCRIPTION_MANDATES and NOTIFICATION_PREFERENCES idempotently.
 */
export class RemoveZombieInactivityTracking1733300000000 implements MigrationInterface {
  public readonly name = 'RemoveZombieInactivityTracking1733300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      BEGIN
        FOR c IN (
          SELECT constraint_name FROM user_constraints
          WHERE table_name = 'SUBSCRIPTION_MANDATES'
            AND constraint_name = 'CHK_MANDATES_INACTIVITY'
        ) LOOP
          EXECUTE IMMEDIATE 'ALTER TABLE SUBSCRIPTION_MANDATES DROP CONSTRAINT ' || c.constraint_name;
        END LOOP;
        FOR col IN (
          SELECT column_name FROM user_tab_cols
          WHERE table_name = 'SUBSCRIPTION_MANDATES'
            AND column_name IN ('LAST_ACTIVITY_DATE', 'IS_INACTIVITY_FLAGGED')
        ) LOOP
          EXECUTE IMMEDIATE 'ALTER TABLE SUBSCRIPTION_MANDATES DROP COLUMN ' || col.column_name;
        END LOOP;
      END;
    `);

    await queryRunner.query(`
      BEGIN
        FOR c IN (
          SELECT constraint_name FROM user_constraints
          WHERE table_name = 'NOTIFICATION_PREFERENCES'
            AND constraint_name = 'CHK_NOTIF_INACTIVITY'
        ) LOOP
          EXECUTE IMMEDIATE 'ALTER TABLE NOTIFICATION_PREFERENCES DROP CONSTRAINT ' || c.constraint_name;
        END LOOP;
        FOR col IN (
          SELECT column_name FROM user_tab_cols
          WHERE table_name = 'NOTIFICATION_PREFERENCES'
            AND column_name = 'ALERT_ON_INACTIVITY'
        ) LOOP
          EXECUTE IMMEDIATE 'ALTER TABLE NOTIFICATION_PREFERENCES DROP COLUMN ' || col.column_name;
        END LOOP;
      END;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DECLARE
        v_cnt NUMBER := 0;
      BEGIN
        SELECT COUNT(*) INTO v_cnt FROM user_tab_cols
        WHERE table_name = 'SUBSCRIPTION_MANDATES' AND column_name = 'LAST_ACTIVITY_DATE';
        IF v_cnt = 0 THEN
          EXECUTE IMMEDIATE 'ALTER TABLE SUBSCRIPTION_MANDATES ADD (last_activity_date DATE)';
        END IF;

        SELECT COUNT(*) INTO v_cnt FROM user_tab_cols
        WHERE table_name = 'SUBSCRIPTION_MANDATES' AND column_name = 'IS_INACTIVITY_FLAGGED';
        IF v_cnt = 0 THEN
          EXECUTE IMMEDIATE 'ALTER TABLE SUBSCRIPTION_MANDATES ADD (is_inactivity_flagged CHAR(1) DEFAULT ''N'' NOT NULL)';
        END IF;

        SELECT COUNT(*) INTO v_cnt FROM user_constraints
        WHERE table_name = 'SUBSCRIPTION_MANDATES' AND constraint_name = 'CHK_MANDATES_INACTIVITY';
        IF v_cnt = 0 THEN
          EXECUTE IMMEDIATE 'ALTER TABLE SUBSCRIPTION_MANDATES ADD CONSTRAINT chk_mandates_inactivity CHECK (is_inactivity_flagged IN (''Y'', ''N''))';
        END IF;
      END;
    `);

    await queryRunner.query(`
      DECLARE
        v_cnt NUMBER := 0;
      BEGIN
        SELECT COUNT(*) INTO v_cnt FROM user_tab_cols
        WHERE table_name = 'NOTIFICATION_PREFERENCES' AND column_name = 'ALERT_ON_INACTIVITY';
        IF v_cnt = 0 THEN
          EXECUTE IMMEDIATE 'ALTER TABLE NOTIFICATION_PREFERENCES ADD (alert_on_inactivity CHAR(1) DEFAULT ''Y'' NOT NULL)';
        END IF;

        SELECT COUNT(*) INTO v_cnt FROM user_constraints
        WHERE table_name = 'NOTIFICATION_PREFERENCES' AND constraint_name = 'CHK_NOTIF_INACTIVITY';
        IF v_cnt = 0 THEN
          EXECUTE IMMEDIATE 'ALTER TABLE NOTIFICATION_PREFERENCES ADD CONSTRAINT chk_notif_inactivity CHECK (alert_on_inactivity IN (''Y'', ''N''))';
        END IF;
      END;
    `);
  }
}
