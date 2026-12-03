-- =================================================================
-- WONDR SUBSYNC — ORACLE DATABASE FREE 23.26.4.0-LITE INIT DDL
-- Executed automatically on first boot from /opt/oracle/scripts/setup
-- Runs as SYS AS SYSDBA; creates SUBSYNC in FREEPDB1 idempotently.
-- =================================================================

ALTER SESSION SET CONTAINER = FREEPDB1;

DECLARE
    v_user_exists NUMBER := 0;
BEGIN
    SELECT COUNT(*) INTO v_user_exists FROM dba_users WHERE username = 'SUBSYNC';
    IF v_user_exists = 0 THEN
        EXECUTE IMMEDIATE 'CREATE USER SUBSYNC IDENTIFIED BY "ChangeMeSubSync123!" DEFAULT TABLESPACE USERS TEMPORARY TABLESPACE TEMP QUOTA UNLIMITED ON USERS';
    END IF;
    EXECUTE IMMEDIATE 'GRANT CONNECT, RESOURCE, CREATE SESSION, CREATE TABLE, CREATE VIEW, CREATE SEQUENCE, UNLIMITED TABLESPACE TO SUBSYNC';
END;
/

ALTER SESSION SET CURRENT_SCHEMA = SUBSYNC;

-- 1. DROP EXISTING TABLES (Reverse Dependency Order)
BEGIN
    EXECUTE IMMEDIATE 'DROP TABLE TRANSACTION_LOGS CASCADE CONSTRAINTS';
    EXECUTE IMMEDIATE 'DROP TABLE USER_DEVICE_TOKENS CASCADE CONSTRAINTS';
    EXECUTE IMMEDIATE 'DROP TABLE NOTIFICATIONS CASCADE CONSTRAINTS';
    EXECUTE IMMEDIATE 'DROP TABLE NOTIFICATION_PREFERENCES CASCADE CONSTRAINTS';
    EXECUTE IMMEDIATE 'DROP TABLE SUBSCRIPTION_MANDATES CASCADE CONSTRAINTS';
    EXECUTE IMMEDIATE 'DROP TABLE REFRESH_TOKENS CASCADE CONSTRAINTS';
    EXECUTE IMMEDIATE 'DROP TABLE USER_BIOMETRICS CASCADE CONSTRAINTS';
    EXECUTE IMMEDIATE 'DROP TABLE ACCOUNTS CASCADE CONSTRAINTS';
    EXECUTE IMMEDIATE 'DROP TABLE BILLERS CASCADE CONSTRAINTS';
    EXECUTE IMMEDIATE 'DROP TABLE ADMIN_USERS CASCADE CONSTRAINTS';
    EXECUTE IMMEDIATE 'DROP TABLE USERS CASCADE CONSTRAINTS';
EXCEPTION
    WHEN OTHERS THEN
        NULL;
END;
/

-- 2. CREATE TABLE USERS (Mobile Bank Customers)
CREATE TABLE USERS (
    user_id          NUMBER(10) GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    cif_number       VARCHAR2(15) NOT NULL UNIQUE,
    email            VARCHAR2(100) NOT NULL UNIQUE,
    password_hash    VARCHAR2(255) NOT NULL,
    full_name        VARCHAR2(100) NOT NULL,
    phone_number     VARCHAR2(20) NOT NULL,
    status           VARCHAR2(15) DEFAULT 'ACTIVE' NOT NULL,
    created_at       TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL,
    CONSTRAINT chk_users_status CHECK (status IN ('ACTIVE', 'SUSPENDED'))
);

-- 3. CREATE TABLE ADMIN_USERS (Internal BNI Web Portal Admins)
CREATE TABLE ADMIN_USERS (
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
);

-- 4. CREATE TABLE USER_BIOMETRICS (Device Fingerprint Public Keys)
CREATE TABLE USER_BIOMETRICS (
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
);

-- 5. CREATE TABLE REFRESH_TOKENS (JWT Session Management - Exclusive Arc)
CREATE TABLE REFRESH_TOKENS (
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
);

-- 6. CREATE TABLE ACCOUNTS (Operational Savings Accounts)
CREATE TABLE ACCOUNTS (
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
);

-- 7. CREATE TABLE BILLERS (Direct API Partner Catalog)
CREATE TABLE BILLERS (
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
);

-- 8. CREATE TABLE SUBSCRIPTION_MANDATES (Auto-Debit Mandates & Initial Biometric Consent)
CREATE TABLE SUBSCRIPTION_MANDATES (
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
);

-- 9. CREATE TABLE NOTIFICATION_PREFERENCES (1:1 Customer Subscription Reminder Settings)
CREATE TABLE NOTIFICATION_PREFERENCES (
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
);

-- 10. CREATE TABLE NOTIFICATIONS (General-Purpose Customer & Admin Inbox - Exclusive Arc)
CREATE TABLE NOTIFICATIONS (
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
    CONSTRAINT chk_ntf_category CHECK (category IN ('SUBSCRIPTION', 'TRANSACTION', 'SECURITY', 'OPERATIONS', 'SYSTEM', 'PROMO')),
    CONSTRAINT chk_ntf_channel CHECK (channel IN ('IN_APP', 'PUSH', 'BOTH')),
    CONSTRAINT chk_ntf_delivery CHECK (delivery_status IN ('PENDING', 'SENT', 'FAILED', 'SKIPPED')),
    CONSTRAINT chk_ntf_read CHECK (is_read IN ('Y', 'N'))
);

-- 11. CREATE TABLE USER_DEVICE_TOKENS (Expo Push Tokens for Android & iOS)
CREATE TABLE USER_DEVICE_TOKENS (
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
);

-- 12. CREATE TABLE TRANSACTION_LOGS (Audit Trail & Retry Queue)
CREATE TABLE TRANSACTION_LOGS (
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
);

-- 13. PERFORMANCE INDEXES
CREATE INDEX idx_bio_user_device ON USER_BIOMETRICS(user_id, device_id, is_active);
CREATE INDEX idx_rt_user_id ON REFRESH_TOKENS(user_id);
CREATE INDEX idx_rt_admin_id ON REFRESH_TOKENS(admin_id);
CREATE INDEX idx_mandates_cycle ON SUBSCRIPTION_MANDATES(billing_cycle_day, status);
CREATE INDEX idx_ntf_user_read_created ON NOTIFICATIONS(user_id, is_read, created_at);
CREATE INDEX idx_ntf_admin_read_created ON NOTIFICATIONS(admin_id, is_read, created_at);
CREATE INDEX idx_dev_tokens_user_active ON USER_DEVICE_TOKENS(user_id, is_active);
CREATE INDEX idx_tx_mandate_status ON TRANSACTION_LOGS(mandate_id, status);
CREATE INDEX idx_tx_executed_at ON TRANSACTION_LOGS(executed_at);
