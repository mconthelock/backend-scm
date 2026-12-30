-- ============================================================================
-- Phase 2A — SCM Claim Tables for Local Dev MySQL (mirrors Production MSSQL)
-- Tables: CLAIM_TROUBLE, CLAIM_MODEL, CLAIM_AMECOPINION, CLAIM_DOCUMENT_STATUS,
--         CLAIM_MAIN, CLAIM_ITEM, CLAIM_ATTACHED_FILE
-- ============================================================================

CREATE TABLE IF NOT EXISTS CLAIM_TROUBLE (
    TR_ID          INT AUTO_INCREMENT PRIMARY KEY,
    TR_CODE        VARCHAR(50)  NULL,
    TR_DESCRIPTION VARCHAR(255) NOT NULL,
    TR_STATUS      VARCHAR(5)   NOT NULL DEFAULT '1'
);

CREATE TABLE IF NOT EXISTS CLAIM_MODEL (
    MD_ID          INT AUTO_INCREMENT PRIMARY KEY,
    MD_CODE        VARCHAR(50)  NULL,
    MD_DESCRIPTION VARCHAR(255) NOT NULL,
    MD_STATUS      VARCHAR(5)   NOT NULL DEFAULT '1'
);

CREATE TABLE IF NOT EXISTS CLAIM_AMECOPINION (
    OP_ID          INT AUTO_INCREMENT PRIMARY KEY,
    OP_CODE        VARCHAR(50)  NULL,
    OP_DESCRIPTION VARCHAR(255) NOT NULL,
    OP_STATUS      VARCHAR(5)   NOT NULL DEFAULT '1'
);

CREATE TABLE IF NOT EXISTS CLAIM_DOCUMENT_STATUS (
    DOCST_ID          INT          NOT NULL PRIMARY KEY,
    DOCST_DESCRIPTION VARCHAR(255) NOT NULL
);

CREATE TABLE IF NOT EXISTS CLAIM_MAIN (
    MAIN_CSID                INT AUTO_INCREMENT PRIMARY KEY,
    MAIN_CSNUM               VARCHAR(50)    NOT NULL,
    MAIN_REVISION            VARCHAR(10)    NULL,
    ORDER_POID               INT            NULL,
    ORDER_PONUM              VARCHAR(32)    NULL,
    ORDER_PODATE             DATETIME       NULL,
    ORDER_POCURRENCY         VARCHAR(10)    NULL,
    MAIN_CURRENCY            VARCHAR(10)    NULL DEFAULT 'THB',
    MAIN_VALUE               DECIMAL(18,4)  NULL DEFAULT 0,
    VENDORCODE               VARCHAR(20)    NULL,
    VENDOR_ID                INT            NULL,
    ADDR                     INT            NULL,
    QCREPORTER_ID            INT            NULL,
    QCINCHARGE_ID            INT            NULL,
    QCENGINEER_ID            INT            NULL,
    QCMANAGER_ID             INT            NULL,
    PUR_ID                   INT            NULL,
    PURMANAGER_ID            INT            NULL,
    MAIN_CONTENT             TEXT           NULL,
    MAIN_REMARK              TEXT           NULL,
    MAIN_AMECOPINION         VARCHAR(500)   NULL,
    MAIN_LOCATION            VARCHAR(100)   NULL,
    MAIN_ISSUEDATE           DATETIME       NULL,
    MAIN_LATEST_FLG          INT            NOT NULL DEFAULT 1,
    DOCUMENT_STATUS          INT            NOT NULL DEFAULT 10,
    MAIN_AMEC_STATUS         INT            NULL,
    MAIN_SUPPLIER_STATUS     INT            NULL,
    MAIN_RESOLUTION_TYPE     VARCHAR(30)    NULL,
    MAIN_REQ_NG_PART         VARCHAR(100)   NULL,
    MAIN_REPLACEMENT_DATE    DATETIME       NULL,
    MAIN_CAUSE_TROUBLE       TEXT           NULL,
    MAIN_PREVENTIVE_MEASURES TEXT           NULL,
    MAIN_OPINION_REJECT      TEXT           NULL,
    MAIN_QCMANAGER_COMMENT   TEXT           NULL,
    MAIN_BUYER_COMMENT       TEXT           NULL,
    MAIN_PURMANAGER_COMMENT  TEXT           NULL,
    WF_FORM_KEY              VARCHAR(80)    NULL,
    SCL_NO                   VARCHAR(50)    NULL,
    USER_LASTUPDATE          INT            NULL,
    MAIN_DATELASTUPDATE      DATETIME       NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX IDX_CLAIM_MAIN_CSNUM (MAIN_CSNUM),
    INDEX IDX_CLAIM_MAIN_POID (ORDER_POID),
    INDEX IDX_CLAIM_MAIN_VENDOR (VENDOR_ID, DOCUMENT_STATUS)
);

CREATE TABLE IF NOT EXISTS CLAIM_ITEM (
    ITEM_ID                 INT AUTO_INCREMENT PRIMARY KEY,
    MAIN_CSID               INT            NOT NULL,
    ORDD_ID                 INT            NULL,
    ORDD_LINE               INT            NULL,
    ORDD_ITEMCODE           VARCHAR(50)    NULL,
    ORDD_ITEM               VARCHAR(255)   NULL,
    ORDD_DESCRIPTION        VARCHAR(500)   NULL,
    ORDD_DRAWING            VARCHAR(100)   NULL,
    ORDD_QTY                DECIMAL(18,4)  NULL,
    ORDD_UNIT               VARCHAR(20)    NULL,
    ORDD_PRICE              DECIMAL(18,4)  NULL,
    ORDD_RECEIVED_QTY       DECIMAL(18,4)  NULL,
    ITEM_LINE               INT            NOT NULL DEFAULT 1,
    ITEM_REJECT_QTY         DECIMAL(18,4)  NOT NULL DEFAULT 0,
    ITEM_CLAIMVALUE         DECIMAL(18,4)  NULL DEFAULT 0,
    ITEM_INVOICE            VARCHAR(100)   NULL,
    ITEM_TROUBLE            VARCHAR(255)   NULL,
    ITEM_MODEL              VARCHAR(255)   NULL,
    ITEM_BUYERCOMMENT       TEXT           NULL,
    ITEM_STATUS             VARCHAR(5)     NOT NULL DEFAULT '1',
    ITEM_UserDataModifyLast INT            NULL,
    ITEM_DateDataModifyLast DATETIME       NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX IDX_CLAIM_ITEM_CSID (MAIN_CSID),
    INDEX IDX_CLAIM_ITEM_ORDD (ORDD_ID)
);

CREATE TABLE IF NOT EXISTS CLAIM_ATTACHED_FILE (
    CATT_ID             INT AUTO_INCREMENT PRIMARY KEY,
    MAIN_CSID           INT          NOT NULL,
    CATT_FNAME          VARCHAR(255) NOT NULL,
    CATT_ONAME          VARCHAR(255) NOT NULL,
    CATT_SIZE           VARCHAR(50)  NULL,
    CATT_TYPE           VARCHAR(100) NULL,
    CATT_STATUS         VARCHAR(5)   NOT NULL DEFAULT '1',
    CATT_USERUPLOAD     INT          NULL,
    CATT_USERLASTUPDATE INT          NULL,
    CATT_DATELASTUPDATE DATETIME     NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX IDX_CLAIM_ATT_CSID (MAIN_CSID)
);

-- Seed standard master records (idempotent)
INSERT IGNORE INTO CLAIM_DOCUMENT_STATUS (DOCST_ID, DOCST_DESCRIPTION) VALUES
(1,  'Draft'),
(2,  'Submitted to QC In-charge'),
(3,  'Assigned to QC Engineer'),
(5,  'Submitted to QC Manager'),
(6,  'Submitted to Purchaser'),
(10, 'Issued to Vendor'),
(12, 'Vendor Accepted'),
(13, 'Vendor Rejected'),
(17, 'Cancelled'),
(20, 'Closed (Replacement Completed)'),
(21, 'Closed (Debit Note Completed)');

INSERT INTO CLAIM_TROUBLE (TR_CODE, TR_DESCRIPTION, TR_STATUS)
SELECT * FROM (
    SELECT 'DIM', 'Dimension Out of Spec', '1' UNION ALL
    SELECT 'DMG', 'Damaged / Scratched Surface', '1' UNION ALL
    SELECT 'QTY', 'Quantity Shortage / Wrong Part', '1' UNION ALL
    SELECT 'MAT', 'Material / Chemical Defect', '1' UNION ALL
    SELECT 'PKG', 'Packaging / Rust / Contamination', '1'
) AS tmp
WHERE NOT EXISTS (SELECT 1 FROM CLAIM_TROUBLE LIMIT 1);

INSERT INTO CLAIM_MODEL (MD_CODE, MD_DESCRIPTION, MD_STATUS)
SELECT * FROM (
    SELECT 'NEXIEZ-MR' AS MD_CODE,  'NEXIEZ-MR' AS MD_DESCRIPTION,  '1' AS MD_STATUS UNION ALL
    SELECT 'NEXIEZ-MRL', 'NEXIEZ-MRL', '1' UNION ALL
    SELECT 'ELENESSA',   'ELENESSA',   '1' UNION ALL
    SELECT 'GPS-III',    'GPS-III',    '1' UNION ALL
    SELECT 'GENERAL',    'General / Common Part', '1'
) AS tmp
WHERE NOT EXISTS (SELECT 1 FROM CLAIM_MODEL LIMIT 1);

INSERT INTO CLAIM_AMECOPINION (OP_CODE, OP_DESCRIPTION, OP_STATUS)
SELECT * FROM (
    SELECT 'REPLACE', 'Request Replacement Part', '1' UNION ALL
    SELECT 'DEBIT',   'Request Debit Note / Credit Note', '1' UNION ALL
    SELECT 'SORT',    'Request Supplier Sorting / Rework', '1' UNION ALL
    SELECT 'RETURN',  'Return NG Part to Supplier', '1'
) AS tmp
WHERE NOT EXISTS (SELECT 1 FROM CLAIM_AMECOPINION LIMIT 1);
