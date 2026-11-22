-- Phase 1.2 (SQL Server - Office): Create PO_APPROVAL_RULES table
-- Target DB: AMECSCM (Microsoft SQL Server)
-- Note: Verify rules against existing SP ORDERS_CREATE_APPROVE before running seed!

IF OBJECT_ID('PO_APPROVAL_RULES', 'U') IS NULL
BEGIN
    CREATE TABLE PO_APPROVAL_RULES (
        RULE_ID          INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        ORD_TYPE         INT NOT NULL,
        VND_TYPE         INT NULL,
        MIN_AMOUNT       DECIMAL(18, 4) NULL,
        MAX_AMOUNT       DECIMAL(18, 4) NULL,
        REQUIRE_APPROVAL TINYINT NOT NULL DEFAULT 1, -- 0 = Auto-Release, 1 = Webform Draft
        PRIORITY         INT NOT NULL DEFAULT 100,
        DESCRIPTION      NVARCHAR(255) NULL,
        IS_ACTIVE        TINYINT NOT NULL DEFAULT 1,
        UPDATED_AT       DATETIME NOT NULL DEFAULT GETDATE()
    );

    CREATE NONCLUSTERED INDEX IDX_PO_RULES_LOOKUP ON PO_APPROVAL_RULES (ORD_TYPE, IS_ACTIVE, PRIORITY);
END
GO

IF NOT EXISTS (SELECT 1 FROM PO_APPROVAL_RULES)
BEGIN
    INSERT INTO PO_APPROVAL_RULES (ORD_TYPE, VND_TYPE, MIN_AMOUNT, MAX_AMOUNT, REQUIRE_APPROVAL, PRIORITY, DESCRIPTION, IS_ACTIVE)
    VALUES
        (1, NULL, NULL, NULL, 1, 10, N'Standard PO - Require Webform Approval', 1),
        (2, NULL, NULL, NULL, 1, 20, N'Import/Overseas PO - Require Webform Approval', 1),
        (8, 1,    NULL, NULL, 0, 30, N'AMEC Domestic Auto-Release PO (No Approval)', 1),
        (9, 2,    NULL, NULL, 1, 40, N'AMEC Overseas PO - Require Webform Approval', 1);
END
GO
