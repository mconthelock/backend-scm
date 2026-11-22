-- ============================================================================
-- ตารางเก็บสถานะ Token สำหรับตั้งรหัสผ่านครั้งแรก (WELCOME) และรีเซ็ตรหัสผ่าน (RESET_PASSWORD)
-- เก็บเป็น SHA-256 Hash (TKN_HASH) เพื่อไม่เก็บ Raw Token ลงฐานข้อมูล
-- และใช้ TKN_USED_AT ระบุว่า Token ถูกใช้งานไปแล้วหรือไม่ (รองรับ One-Time Use ข้าม Server Restart)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. SQL Server (MSSQL / AMEC Production)
-- ----------------------------------------------------------------------------
CREATE TABLE dbo.USERS_RESET_TOKENS (
    TKN_ID          INT           IDENTITY(1,1) NOT NULL,
    USR_ID          INT           NOT NULL,
    TKN_HASH        VARCHAR(64)   NOT NULL,
    TKN_TYPE        VARCHAR(20)   NOT NULL CONSTRAINT DF_USERS_RESET_TOKENS_TYPE DEFAULT ('RESET_PASSWORD'),
    TKN_EXPIRES_AT  DATETIME      NOT NULL,
    TKN_USED_AT     DATETIME      NULL,
    TKN_CREATED_AT  DATETIME      NOT NULL CONSTRAINT DF_USERS_RESET_TOKENS_CREATED DEFAULT (GETDATE()),

    CONSTRAINT PK_USERS_RESET_TOKENS PRIMARY KEY CLUSTERED (TKN_ID ASC),
    CONSTRAINT UQ_USERS_RESET_TOKENS_HASH UNIQUE (TKN_HASH),
    CONSTRAINT FK_USERS_RESET_TOKENS_USER FOREIGN KEY (USR_ID) REFERENCES dbo.USERS (USR_ID) ON DELETE CASCADE
);
GO

CREATE NONCLUSTERED INDEX IX_USERS_RESET_TOKENS_USER
    ON dbo.USERS_RESET_TOKENS (USR_ID, TKN_USED_AT);
GO

CREATE NONCLUSTERED INDEX IX_USERS_RESET_TOKENS_EXPIRES
    ON dbo.USERS_RESET_TOKENS (TKN_EXPIRES_AT);
GO

-- ----------------------------------------------------------------------------
-- 2. MySQL / MariaDB (Local Development)
-- ----------------------------------------------------------------------------
/*
CREATE TABLE `USERS_RESET_TOKENS` (
    `TKN_ID`          INT          NOT NULL AUTO_INCREMENT COMMENT 'Primary Key',
    `USR_ID`          INT          NOT NULL COMMENT 'FK อ้างอิง USERS.USR_ID',
    `TKN_HASH`        VARCHAR(64)  NOT NULL COMMENT 'SHA-256 Hash ของ Reset/Welcome Token',
    `TKN_TYPE`        VARCHAR(20)  NOT NULL DEFAULT 'RESET_PASSWORD' COMMENT 'WELCOME | RESET_PASSWORD',
    `TKN_EXPIRES_AT`  DATETIME     NOT NULL COMMENT 'วันเวลาหมดอายุของ Token',
    `TKN_USED_AT`     DATETIME     NULL DEFAULT NULL COMMENT 'วันเวลาที่ถูกใช้งานแล้ว (NULL = ยังไม่ถูกใช้)',
    `TKN_CREATED_AT`  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT 'วันเวลาที่สร้าง Token',
    PRIMARY KEY (`TKN_ID`),
    UNIQUE KEY `UQ_USERS_RESET_TOKENS_HASH` (`TKN_HASH`),
    KEY `IX_USERS_RESET_TOKENS_USER` (`USR_ID`, `TKN_USED_AT`),
    KEY `IX_USERS_RESET_TOKENS_EXPIRES` (`TKN_EXPIRES_AT`),
    CONSTRAINT `FK_USERS_RESET_TOKENS_USER`
        FOREIGN KEY (`USR_ID`) REFERENCES `USERS` (`USR_ID`)
        ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='ตารางเก็บสถานะ Token สำหรับตั้ง/รีเซ็ตรหัสผ่านรายรายการ';
*/
