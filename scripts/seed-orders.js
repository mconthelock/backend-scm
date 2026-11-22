import 'dotenv/config';
import crypto from 'crypto';
import mysql from 'mysql2/promise';

const RESET = process.argv.includes('--reset');

function daysFromNow(days, hoursOffset = 0) {
    const d = new Date(
        Date.now() + days * 24 * 60 * 60 * 1000 + hoursOffset * 60 * 60 * 1000,
    );
    return d;
}

function formatDate(d) {
    return d.toISOString().slice(0, 10);
}

function formatDateTime(d) {
    return d.toISOString().slice(0, 19).replace('T', ' ');
}

function sha256(text) {
    return crypto.createHash('sha256').update(text).digest('hex');
}

async function ensureSchema(conn) {
    const dbName = process.env.DB_DATABASE;

    // 1. Add missing columns to ORDERS
    const [orderCols] = await conn.query(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'ORDERS'`,
        [dbName],
    );
    const existingOrderCols = new Set(orderCols.map((c) => c.COLUMN_NAME));

    const orderAlters = [];
    if (!existingOrderCols.has('FIRST_READ_AT')) {
        orderAlters.push('ADD COLUMN `FIRST_READ_AT` datetime DEFAULT NULL');
    }
    if (!existingOrderCols.has('FIRST_READ_BY')) {
        orderAlters.push('ADD COLUMN `FIRST_READ_BY` int DEFAULT NULL');
    }
    if (!existingOrderCols.has('ACKNOWLEDGED_AT')) {
        orderAlters.push('ADD COLUMN `ACKNOWLEDGED_AT` datetime DEFAULT NULL');
    }
    if (!existingOrderCols.has('ACKNOWLEDGED_BY')) {
        orderAlters.push('ADD COLUMN `ACKNOWLEDGED_BY` int DEFAULT NULL');
    }
    if (orderAlters.length > 0) {
        await conn.query(`ALTER TABLE \`ORDERS\` ${orderAlters.join(', ')}`);
        console.log('✓ Updated ORDERS table with missing columns');
    }

    // 2. Add missing column to ORDERS_DETAIL
    const [detailCols] = await conn.query(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'ORDERS_DETAIL'`,
        [dbName],
    );
    const existingDetailCols = new Set(detailCols.map((c) => c.COLUMN_NAME));
    if (!existingDetailCols.has('ORDD_SHIPPED_QTY')) {
        await conn.query(
            `ALTER TABLE \`ORDERS_DETAIL\` ADD COLUMN \`ORDD_SHIPPED_QTY\` decimal(18,4) NOT NULL DEFAULT '0.0000' AFTER \`ORDD_RESPONDBY\``,
        );
        console.log('✓ Added ORDD_SHIPPED_QTY to ORDERS_DETAIL');
    }

    // 3. Create ORDERS_SHIPMENT_SCHEDULE if not exists
    await conn.query(`
        CREATE TABLE IF NOT EXISTS \`ORDERS_SHIPMENT_SCHEDULE\` (
            \`ID\` int NOT NULL AUTO_INCREMENT,
            \`PO_ITEM_ID\` int NOT NULL,
            \`SPLIT_SEQ\` int NOT NULL DEFAULT '1',
            \`SCHEDULED_QTY\` decimal(18,4) NOT NULL DEFAULT '0.0000',
            \`PROMISED_SHIP_DATE\` date NOT NULL,
            \`ESTIMATED_ARRIVAL_DATE\` date NOT NULL,
            \`VENDOR_REMARKS\` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
            \`STATUS\` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'SCHEDULED',
            \`ASN_NO\` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
            \`CREATED_AT\` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
            \`UPDATED_AT\` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (\`ID\`),
            KEY \`IDX_SCHED_PO_ITEM\` (\`PO_ITEM_ID\`),
            KEY \`IDX_SCHED_STATUS\` (\`STATUS\`),
            KEY \`IDX_SCHED_ASN_NO\` (\`ASN_NO\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 4. Create ADVANCE_SHIPPING_NOTICES if not exists
    await conn.query(`
        CREATE TABLE IF NOT EXISTS \`ADVANCE_SHIPPING_NOTICES\` (
            \`ASN_ID\` int NOT NULL AUTO_INCREMENT,
            \`ASN_NO\` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
            \`PO_ID\` int NOT NULL,
            \`BARCODE_TOKEN\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
            \`CARRIER_NAME\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
            \`TRUCK_PLATE_NO\` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
            \`DRIVER_NAME\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
            \`DRIVER_PHONE\` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
            \`DISPATCH_TIME\` datetime NOT NULL,
            \`ESTIMATED_ARRIVAL_TIME\` datetime NOT NULL,
            \`ACTUAL_ARRIVAL_TIME\` datetime DEFAULT NULL,
            \`RECEIVING_DOCK\` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'Gate B Dock',
            \`STATUS\` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'CREATED',
            \`RECEIVE_TIME\` datetime DEFAULT NULL,
            \`CREATED_AT\` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (\`ASN_ID\`),
            UNIQUE KEY \`IDX_ASN_NO\` (\`ASN_NO\`),
            KEY \`IDX_ASN_PO_ID\` (\`PO_ID\`),
            KEY \`IDX_ASN_STATUS\` (\`STATUS\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 5. Create ASN_ITEMS if not exists
    await conn.query(`
        CREATE TABLE IF NOT EXISTS \`ASN_ITEMS\` (
            \`ID\` int NOT NULL AUTO_INCREMENT,
            \`ASN_NO\` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
            \`PO_ITEM_ID\` int NOT NULL,
            \`SHIPMENT_SCHEDULE_ID\` int DEFAULT NULL,
            \`DISPATCH_QTY\` decimal(18,4) NOT NULL DEFAULT '0.0000',
            \`RECEIVED_QTY\` decimal(18,4) NOT NULL DEFAULT '0.0000',
            \`REJECTED_QTY\` decimal(18,4) NOT NULL DEFAULT '0.0000',
            \`LOT_BATCH_NO\` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
            \`PACKAGE_CRATE_NO\` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
            \`QA_STATUS\` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'PENDING',
            \`CREATED_AT\` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (\`ID\`),
            KEY \`IDX_ASN_ITEMS_ASN_NO\` (\`ASN_NO\`),
            KEY \`IDX_ASN_ITEMS_PO_ITEM_ID\` (\`PO_ITEM_ID\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 6. Create PO_AUDIT_LOGS if not exists
    await conn.query(`
        CREATE TABLE IF NOT EXISTS \`PO_AUDIT_LOGS\` (
            \`ID\` int NOT NULL AUTO_INCREMENT,
            \`PO_ID\` int NOT NULL,
            \`WORKFLOW_EVENT\` varchar(150) COLLATE utf8mb4_unicode_ci NOT NULL,
            \`ACTION_CODE\` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
            \`ACTOR_NAME\` varchar(150) COLLATE utf8mb4_unicode_ci NOT NULL,
            \`ACTOR_ORG\` varchar(150) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
            \`IP_ADDRESS\` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
            \`SESSION_ID\` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
            \`DETAILS\` text COLLATE utf8mb4_unicode_ci,
            \`STATUS\` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
            \`HASH\` varchar(128) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
            \`CREATED_AT\` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (\`ID\`),
            KEY \`IDX_AUDIT_PO_ID\` (\`PO_ID\`),
            KEY \`IDX_AUDIT_CREATED_AT\` (\`CREATED_AT\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    console.log('✓ Verified all Orders/ASN/Schedule/Audit tables exist');
}

function buildSeedOrders() {
    return [
        // 1. ISSUED (Recent - within 24h SLA, unread)
        {
            poNo: 'PO-2026-0001',
            revision: 0,
            docRev: 1,
            type: 1,
            poDate: daysFromNow(0, -4),
            refNo: 'PR-2026-8801',
            shipTo: 'Amata Plant 2',
            shipBy: 'Truck 6-Wheel',
            currency: 'THB',
            payment: 'Net 30 Days',
            trade: 'DDP Amata City',
            vendorCode: '800101',
            vendor: 101,
            buyerCode: 'BY-001',
            buyer: 'Somchai K.',
            status: 1,
            buyerComment:
                'กรุณายืนยันใบสั่งซื้อภายใน 24 ชม. และแนบ Mill Certificate ทุก Lot',
            vendorComment: null,
            closed: 0,
            firstReadAt: null,
            acknowledgedAt: null,
            items: [
                {
                    line: 1,
                    item: 'ELV-RAIL-001',
                    itemCode: 'AMEC-GR-T89B',
                    description: 'Elevator Guide Rail T89/B Machined 5000mm',
                    extraDesc: 'JIS G3101 SS400, Straightness <= 0.5mm/m',
                    drawing: 'DWG-GR-89B-R03',
                    boi: 'BOI-2026-A01',
                    qty: 120,
                    unit: 'PCS',
                    price: 2450.0,
                    dueDate: daysFromNow(14),
                    shippedQty: 0,
                    receivedQty: 0,
                    buyerComment: 'ตรวจสอบความตรงก่อนจัดส่ง',
                },
                {
                    line: 2,
                    item: 'ELV-FISH-002',
                    itemCode: 'AMEC-FP-T89B',
                    description: 'Guide Rail Fishplate T89/B with 8-Bolt Set',
                    extraDesc: 'Hot-dip Galvanized, Grade 8.8 Bolts',
                    drawing: 'DWG-FP-89B-R01',
                    boi: 'BOI-2026-A01',
                    qty: 240,
                    unit: 'SET',
                    price: 380.0,
                    dueDate: daysFromNow(14),
                    shippedQty: 0,
                    receivedQty: 0,
                },
            ],
            auditLogs: [
                {
                    event: 'PO Issued & Published to Extranet',
                    actionCode: 'PO_ISSUED',
                    actorName: 'Somchai K.',
                    actorOrg: 'AMEC Procurement Dept.',
                    ip: '10.20.1.15',
                    sessionId: '#SESS-ERP-001',
                    details: 'Published PO-2026-0001 from ERP system',
                    status: 'ISSUED',
                    createdAt: daysFromNow(0, -4),
                },
            ],
        },

        // 2. ISSUED (Urgent - > 24h ago, unread -> counts toward urgentActionRequired KPI)
        {
            poNo: 'PO-2026-0002',
            revision: 1,
            docRev: 2,
            type: 1,
            poDate: daysFromNow(-2, -3),
            refNo: 'PR-2026-8790',
            shipTo: 'Amata Plant 1',
            shipBy: 'Express Truck',
            currency: 'THB',
            payment: 'Net 45 Days',
            trade: 'DAP Amata Plant 1',
            vendorCode: '800101',
            vendor: 101,
            buyerCode: 'BY-002',
            buyer: 'Siriporn W.',
            status: 1,
            buyerComment: 'งานด่วนสำหรับสายการผลิต Line 3 กรุณารีบ Acknowledge',
            vendorComment: null,
            closed: 0,
            firstReadAt: null,
            acknowledgedAt: null,
            items: [
                {
                    line: 1,
                    item: 'MTR-BRK-010',
                    itemCode: 'AMEC-BK-220V',
                    description: 'Electromagnetic Traction Brake Assembly 220VDC',
                    extraDesc: 'IP54 Protection, Dual Coil Safety',
                    drawing: 'DWG-BK-220-R05',
                    boi: 'BOI-2026-B02',
                    qty: 40,
                    unit: 'SET',
                    price: 8900.0,
                    dueDate: daysFromNow(7),
                    shippedQty: 0,
                    receivedQty: 0,
                    buyerComment: 'ต้องมีใบ Test Report แรงเบรกทุกชุด',
                },
            ],
            auditLogs: [
                {
                    event: 'PO Issued & Published to Extranet',
                    actionCode: 'PO_ISSUED',
                    actorName: 'Siriporn W.',
                    actorOrg: 'AMEC Procurement Dept.',
                    ip: '10.20.1.22',
                    sessionId: '#SESS-ERP-002',
                    details: 'Published PO-2026-0002 Rev.1 (Urgent order)',
                    status: 'ISSUED',
                    createdAt: daysFromNow(-2, -3),
                },
            ],
        },

        // 3. ISSUED (USD currency, recent)
        {
            poNo: 'PO-2026-0003',
            revision: 0,
            docRev: 1,
            type: 2,
            poDate: daysFromNow(0, -10),
            refNo: 'PR-2026-8812',
            shipTo: 'Chonburi Plant',
            shipBy: 'Air Freight',
            currency: 'USD',
            payment: 'T/T 30 Days',
            trade: 'CIF Laem Chabang',
            vendorCode: '800205',
            vendor: 205,
            buyerCode: 'BY-003',
            buyer: 'Nattapong T.',
            status: 1,
            buyerComment: 'Please pack in anti-static ESD moisture barrier bags.',
            vendorComment: null,
            closed: 0,
            firstReadAt: null,
            acknowledgedAt: null,
            items: [
                {
                    line: 1,
                    item: 'PCB-INV-400',
                    itemCode: 'AMEC-PCB-VFD4',
                    description: 'Main Inverter Control PCB Module 15kW',
                    extraDesc: 'RoHS Compliant, Conformal Coated',
                    drawing: 'DWG-PCB-400-R02',
                    boi: 'BOI-2026-C03',
                    qty: 60,
                    unit: 'PCS',
                    price: 185.5,
                    dueDate: daysFromNow(21),
                    shippedQty: 0,
                    receivedQty: 0,
                },
                {
                    line: 2,
                    item: 'ENC-OPT-2048',
                    itemCode: 'AMEC-ENC-2048',
                    description: 'Rotary Optical Encoder 2048 PPR Hollow Shaft',
                    extraDesc: '5V Line Driver, Cable 3m',
                    drawing: 'DWG-ENC-2048-R01',
                    boi: 'BOI-2026-C03',
                    qty: 60,
                    unit: 'PCS',
                    price: 72.0,
                    dueDate: daysFromNow(21),
                    shippedQty: 0,
                    receivedQty: 0,
                },
            ],
            auditLogs: [
                {
                    event: 'PO Issued & Published to Extranet',
                    actionCode: 'PO_ISSUED',
                    actorName: 'Nattapong T.',
                    actorOrg: 'AMEC Global Sourcing',
                    ip: '10.20.1.31',
                    sessionId: '#SESS-ERP-003',
                    details: 'Published PO-2026-0003 (USD Import)',
                    status: 'ISSUED',
                    createdAt: daysFromNow(0, -10),
                },
            ],
        },

        // 4. READ (Opened by Supplier, waiting for E-Sign Acknowledge - recent)
        {
            poNo: 'PO-2026-0004',
            revision: 0,
            docRev: 1,
            type: 1,
            poDate: daysFromNow(0, -16),
            refNo: 'PR-2026-8795',
            shipTo: 'Amata Plant 2',
            shipBy: 'Truck 10-Wheel',
            currency: 'THB',
            payment: 'Net 30 Days',
            trade: 'DDP Amata City',
            vendorCode: '800101',
            vendor: 101,
            buyerCode: 'BY-001',
            buyer: 'Somchai K.',
            status: 2,
            buyerComment: 'จัดส่งพร้อม Pallet ไม้ที่ผ่านการอบความร้อน IPPC',
            vendorComment: null,
            closed: 0,
            firstReadAt: daysFromNow(0, -12),
            acknowledgedAt: null,
            items: [
                {
                    line: 1,
                    item: 'CAB-PNL-SS304',
                    itemCode: 'AMEC-CP-304HL',
                    description:
                        'Car Wall Panel Stainless Steel 304 Hairline 1.5mm',
                    extraDesc: 'PVC Protective Film Laser Grade',
                    drawing: 'DWG-CP-304-R04',
                    boi: 'BOI-2026-A05',
                    qty: 200,
                    unit: 'SHEET',
                    price: 1650.0,
                    dueDate: daysFromNow(10),
                    shippedQty: 0,
                    receivedQty: 0,
                },
                {
                    line: 2,
                    item: 'CAB-DOOR-SS304',
                    itemCode: 'AMEC-CD-304MR',
                    description:
                        'Landing Door Panel SUS304 Mirror Finish 900x2100mm',
                    extraDesc: 'Zero scratch tolerance on front face',
                    drawing: 'DWG-CD-304-R02',
                    boi: 'BOI-2026-A05',
                    qty: 80,
                    unit: 'PCS',
                    price: 3200.0,
                    dueDate: daysFromNow(12),
                    shippedQty: 0,
                    receivedQty: 0,
                },
            ],
            auditLogs: [
                {
                    event: 'PO Issued & Published to Extranet',
                    actionCode: 'PO_ISSUED',
                    actorName: 'Somchai K.',
                    actorOrg: 'AMEC Procurement Dept.',
                    ip: '10.20.1.15',
                    sessionId: '#SESS-ERP-004',
                    details: 'Published PO-2026-0004',
                    status: 'ISSUED',
                    createdAt: daysFromNow(0, -16),
                },
                {
                    event: 'First Read / Opened by Supplier',
                    actionCode: 'SUPPLIER_READ',
                    actorName: 'Prasert V.',
                    actorOrg: '800101',
                    ip: '203.154.88.12',
                    sessionId: '#SESS-SUP-104',
                    details: 'Opened PO document via extranet web session',
                    status: 'Read',
                    createdAt: daysFromNow(0, -12),
                },
            ],
        },

        // 5. READ (Urgent - > 24h ago, read but still not acknowledged)
        {
            poNo: 'PO-2026-0005',
            revision: 0,
            docRev: 1,
            type: 1,
            poDate: daysFromNow(-3, -2),
            refNo: 'PR-2026-8760',
            shipTo: 'Amata Plant 1',
            shipBy: 'Truck 6-Wheel',
            currency: 'THB',
            payment: 'Net 30 Days',
            trade: 'DDP Amata Plant 1',
            vendorCode: '800312',
            vendor: 312,
            buyerCode: 'BY-002',
            buyer: 'Siriporn W.',
            status: 2,
            buyerComment: 'รอการยืนยันกำหนดส่งมอบด่วน',
            vendorComment: null,
            closed: 0,
            firstReadAt: daysFromNow(-2, -18),
            acknowledgedAt: null,
            items: [
                {
                    line: 1,
                    item: 'WIR-ROP-10MM',
                    itemCode: 'AMEC-WR-8X19S',
                    description: 'Hoisting Steel Wire Rope 10mm 8x19S+FC',
                    extraDesc: 'Tensile Strength 1770 N/mm2, Reel 1000m',
                    drawing: 'DWG-WR-10-R01',
                    boi: null,
                    qty: 15,
                    unit: 'REEL',
                    price: 18500.0,
                    dueDate: daysFromNow(5),
                    shippedQty: 0,
                    receivedQty: 0,
                },
            ],
            auditLogs: [
                {
                    event: 'PO Issued & Published to Extranet',
                    actionCode: 'PO_ISSUED',
                    actorName: 'Siriporn W.',
                    actorOrg: 'AMEC Procurement Dept.',
                    ip: '10.20.1.22',
                    sessionId: '#SESS-ERP-005',
                    details: 'Published PO-2026-0005',
                    status: 'ISSUED',
                    createdAt: daysFromNow(-3, -2),
                },
                {
                    event: 'First Read / Opened by Supplier',
                    actionCode: 'SUPPLIER_READ',
                    actorName: 'Kanya S.',
                    actorOrg: '800312',
                    ip: '118.172.44.91',
                    sessionId: '#SESS-SUP-105',
                    details: 'Opened PO document via extranet web session',
                    status: 'Read',
                    createdAt: daysFromNow(-2, -18),
                },
            ],
        },

        // 6. ACKNOWLEDGED (In Production - with Shipment Schedules ready for ASN creation!)
        {
            poNo: 'PO-2026-0006',
            revision: 0,
            docRev: 1,
            type: 1,
            poDate: daysFromNow(-5),
            refNo: 'PR-2026-8741',
            shipTo: 'Amata Plant 2',
            shipBy: 'Truck 6-Wheel',
            currency: 'THB',
            payment: 'Net 30 Days',
            trade: 'DDP Amata City',
            vendorCode: '800101',
            vendor: 101,
            buyerCode: 'BY-001',
            buyer: 'Somchai K.',
            status: 3,
            buyerComment: 'อนุญาตให้แบ่งส่งได้ 2 งวดตามแผนการผลิต',
            vendorComment: 'รับทราบและยืนยันแผนการแบ่งส่ง 2 งวดครับ',
            closed: 0,
            firstReadAt: daysFromNow(-5, 2),
            acknowledgedAt: daysFromNow(-5, 4),
            items: [
                {
                    line: 1,
                    item: 'DRV-SHV-400',
                    itemCode: 'AMEC-SHV-400D',
                    description: 'Traction Sheave Cast Iron 400mm 5-Groove',
                    extraDesc: 'Hardness HB210-250, Dynamic Balanced G6.3',
                    drawing: 'DWG-SHV-400-R06',
                    boi: 'BOI-2026-A02',
                    qty: 50,
                    unit: 'PCS',
                    price: 5400.0,
                    dueDate: daysFromNow(8),
                    shippedQty: 0,
                    receivedQty: 0,
                    schedules: [
                        {
                            splitSeq: 1,
                            scheduledQty: 30,
                            promisedShipDate: formatDate(daysFromNow(2)),
                            estimatedArrivalDate: formatDate(daysFromNow(3)),
                            vendorRemarks: 'งวดที่ 1 พร้อมส่งจากโรงงานบางปู',
                            status: 'SCHEDULED',
                            asnNo: null,
                        },
                        {
                            splitSeq: 2,
                            scheduledQty: 20,
                            promisedShipDate: formatDate(daysFromNow(7)),
                            estimatedArrivalDate: formatDate(daysFromNow(8)),
                            vendorRemarks: 'งวดที่ 2 รอ QC รอบสุดท้าย',
                            status: 'SCHEDULED',
                            asnNo: null,
                        },
                    ],
                },
                {
                    line: 2,
                    item: 'DEF-SHV-320',
                    itemCode: 'AMEC-DSV-320D',
                    description: 'Deflector Sheave Assembly 320mm with Bearing',
                    extraDesc: 'SKF 6310-2RS1 Pre-installed',
                    drawing: 'DWG-DSV-320-R02',
                    boi: 'BOI-2026-A02',
                    qty: 50,
                    unit: 'SET',
                    price: 3100.0,
                    dueDate: daysFromNow(8),
                    shippedQty: 0,
                    receivedQty: 0,
                    schedules: [
                        {
                            splitSeq: 1,
                            scheduledQty: 50,
                            promisedShipDate: formatDate(daysFromNow(3)),
                            estimatedArrivalDate: formatDate(daysFromNow(4)),
                            vendorRemarks: 'ส่งครบจำนวนในงวดเดียว',
                            status: 'SCHEDULED',
                            asnNo: null,
                        },
                    ],
                },
            ],
            auditLogs: [
                {
                    event: 'PO Issued & Published to Extranet',
                    actionCode: 'PO_ISSUED',
                    actorName: 'Somchai K.',
                    actorOrg: 'AMEC Procurement Dept.',
                    ip: '10.20.1.15',
                    sessionId: '#SESS-ERP-006',
                    details: 'Published PO-2026-0006',
                    status: 'ISSUED',
                    createdAt: daysFromNow(-5),
                },
                {
                    event: 'First Read / Opened by Supplier',
                    actionCode: 'SUPPLIER_READ',
                    actorName: 'Prasert V.',
                    actorOrg: '800101',
                    ip: '203.154.88.12',
                    sessionId: '#SESS-SUP-106',
                    details: 'Opened PO document via extranet web session',
                    status: 'Read',
                    createdAt: daysFromNow(-5, 2),
                },
                {
                    event: 'PO Acknowledged / E-Signed',
                    actionCode: 'PO_ACKNOWLEDGE',
                    actorName: 'Prasert Vongchai',
                    actorOrg: 'Sales Director - Siam Precision Parts',
                    ip: '203.154.88.12',
                    sessionId: '#SESS-SUP-106',
                    details: 'รับทราบและยืนยันแผนการแบ่งส่ง 2 งวดครับ',
                    status: 'ACKNOWLEDGED',
                    hash: sha256('PO-2026-0006|Prasert Vongchai|ACKNOWLEDGED'),
                    createdAt: daysFromNow(-5, 4),
                },
            ],
        },

        // 7. ACKNOWLEDGED (No shipment schedules yet - ready for frontend to test creating split shipments!)
        {
            poNo: 'PO-2026-0007',
            revision: 0,
            docRev: 1,
            type: 1,
            poDate: daysFromNow(-4),
            refNo: 'PR-2026-8752',
            shipTo: 'Amata Plant 1',
            shipBy: 'Truck 4-Wheel',
            currency: 'THB',
            payment: 'Net 30 Days',
            trade: 'DDP Amata Plant 1',
            vendorCode: '800205',
            vendor: 205,
            buyerCode: 'BY-003',
            buyer: 'Nattapong T.',
            status: 3,
            buyerComment: 'กรุณาแจ้งกำหนดการแบ่งส่งมอบในระบบ',
            vendorComment: 'ยืนยันคำสั่งซื้อ กำลังจัดทำแผนจัดส่ง',
            closed: 0,
            firstReadAt: daysFromNow(-4, 1),
            acknowledgedAt: daysFromNow(-4, 3),
            items: [
                {
                    line: 1,
                    item: 'BTN-COP-LED',
                    itemCode: 'AMEC-BTN-24V',
                    description:
                        'Car Operating Panel Push Button Braille LED White',
                    extraDesc: '24VDC, Micro-switch 3M cycles',
                    drawing: 'DWG-BTN-01-R04',
                    boi: 'BOI-2026-B09',
                    qty: 1000,
                    unit: 'PCS',
                    price: 145.0,
                    dueDate: daysFromNow(15),
                    shippedQty: 0,
                    receivedQty: 0,
                },
                {
                    line: 2,
                    item: 'DSP-TFT-7IN',
                    itemCode: 'AMEC-TFT-070',
                    description: 'Elevator Position Indicator 7-inch TFT Display',
                    extraDesc: 'CAN-Bus Interface, High Brightness 500 nits',
                    drawing: 'DWG-TFT-07-R02',
                    boi: 'BOI-2026-B09',
                    qty: 100,
                    unit: 'PCS',
                    price: 2250.0,
                    dueDate: daysFromNow(18),
                    shippedQty: 0,
                    receivedQty: 0,
                },
            ],
            auditLogs: [
                {
                    event: 'PO Issued & Published to Extranet',
                    actionCode: 'PO_ISSUED',
                    actorName: 'Nattapong T.',
                    actorOrg: 'AMEC Procurement Dept.',
                    ip: '10.20.1.31',
                    sessionId: '#SESS-ERP-007',
                    details: 'Published PO-2026-0007',
                    status: 'ISSUED',
                    createdAt: daysFromNow(-4),
                },
                {
                    event: 'PO Acknowledged / E-Signed',
                    actionCode: 'PO_ACKNOWLEDGE',
                    actorName: 'Wichai Tech',
                    actorOrg: 'Operations Manager - Thai Electronics Co.',
                    ip: '171.96.22.10',
                    sessionId: '#SESS-SUP-107',
                    details: 'ยืนยันคำสั่งซื้อ กำลังจัดทำแผนจัดส่ง',
                    status: 'ACKNOWLEDGED',
                    hash: sha256('PO-2026-0007|Wichai Tech|ACKNOWLEDGED'),
                    createdAt: daysFromNow(-4, 3),
                },
            ],
        },

        // 8. PARTIAL_SHIPPED (Has 1 Dispatched ASN + 1 Remaining Scheduled Split!)
        {
            poNo: 'PO-2026-0008',
            revision: 0,
            docRev: 1,
            type: 1,
            poDate: daysFromNow(-10),
            refNo: 'PR-2026-8690',
            shipTo: 'Amata Plant 2',
            shipBy: 'Truck 10-Wheel',
            currency: 'THB',
            payment: 'Net 30 Days',
            trade: 'DDP Amata City',
            vendorCode: '800101',
            vendor: 101,
            buyerCode: 'BY-001',
            buyer: 'Somchai K.',
            status: 4,
            buyerComment: 'จัดส่งเข้า Gate B Dock ช่วงเวลา 08:30 - 15:30 น.',
            vendorComment: 'จัดส่งงวดแรกเรียบร้อยแล้ว งวดที่สองส่งสัปดาห์หน้า',
            closed: 0,
            firstReadAt: daysFromNow(-10, 2),
            acknowledgedAt: daysFromNow(-10, 5),
            items: [
                {
                    line: 1,
                    item: 'SAF-GER-PRG',
                    itemCode: 'AMEC-SG-2500',
                    description: 'Progressive Safety Gear Block 2500kg Rated',
                    extraDesc: 'EN81-20 Certified, Matched Pair L/R',
                    drawing: 'DWG-SG-2500-R03',
                    boi: 'BOI-2026-A01',
                    qty: 100,
                    unit: 'PAIR',
                    price: 4800.0,
                    dueDate: daysFromNow(6),
                    shippedQty: 60,
                    receivedQty: 60,
                    schedules: [
                        {
                            splitSeq: 1,
                            scheduledQty: 60,
                            promisedShipDate: formatDate(daysFromNow(-3)),
                            estimatedArrivalDate: formatDate(daysFromNow(-2)),
                            vendorRemarks: 'งวดที่ 1 ส่งมอบแล้ว',
                            status: 'DISPATCHED',
                            asnNo: 'ASN-2026-1001',
                        },
                        {
                            splitSeq: 2,
                            scheduledQty: 40,
                            promisedShipDate: formatDate(daysFromNow(4)),
                            estimatedArrivalDate: formatDate(daysFromNow(5)),
                            vendorRemarks: 'งวดที่ 2 อยู่ระหว่างชุบแข็ง',
                            status: 'SCHEDULED',
                            asnNo: null,
                        },
                    ],
                },
                {
                    line: 2,
                    item: 'GOV-OVS-175',
                    itemCode: 'AMEC-OSG-175',
                    description:
                        'Overspeed Governor Assembly 1.75 m/s with Switch',
                    extraDesc: 'Sealed Calibration Certificate Included',
                    drawing: 'DWG-OSG-175-R02',
                    boi: 'BOI-2026-A01',
                    qty: 50,
                    unit: 'SET',
                    price: 6200.0,
                    dueDate: daysFromNow(6),
                    shippedQty: 25,
                    receivedQty: 25,
                    schedules: [
                        {
                            splitSeq: 1,
                            scheduledQty: 25,
                            promisedShipDate: formatDate(daysFromNow(-3)),
                            estimatedArrivalDate: formatDate(daysFromNow(-2)),
                            vendorRemarks: 'ส่งพร้อม Safety Gear งวด 1',
                            status: 'DISPATCHED',
                            asnNo: 'ASN-2026-1001',
                        },
                        {
                            splitSeq: 2,
                            scheduledQty: 25,
                            promisedShipDate: formatDate(daysFromNow(4)),
                            estimatedArrivalDate: formatDate(daysFromNow(5)),
                            vendorRemarks: 'งวดที่ 2 ส่งพร้อมกัน',
                            status: 'SCHEDULED',
                            asnNo: null,
                        },
                    ],
                },
            ],
            asns: [
                {
                    asnNo: 'ASN-2026-1001',
                    barcodeToken: 'AMEC-ASN-20261001-708841',
                    carrierName: 'Kerry Logistics Thailand',
                    truckPlateNo: '70-8841 ชลบุรี',
                    driverName: 'สมหมาย ใจดี',
                    driverPhone: '081-234-5678',
                    dispatchTime: daysFromNow(-3, 8),
                    estimatedArrivalTime: daysFromNow(-2, 10),
                    actualArrivalTime: daysFromNow(-2, 9),
                    receivingDock: 'Gate B Dock',
                    status: 'RECEIVED',
                    receiveTime: daysFromNow(-2, 11),
                    asnItems: [
                        {
                            line: 1,
                            splitSeq: 1,
                            dispatchQty: 60,
                            receivedQty: 60,
                            rejectedQty: 0,
                            lotBatchNo: 'LOT-2611-SG01',
                            packageCrateNo: 'CRATE-A01~A06',
                            qaStatus: 'PASSED',
                        },
                        {
                            line: 2,
                            splitSeq: 1,
                            dispatchQty: 25,
                            receivedQty: 25,
                            rejectedQty: 0,
                            lotBatchNo: 'LOT-2611-GV01',
                            packageCrateNo: 'CRATE-B01~B03',
                            qaStatus: 'PASSED',
                        },
                    ],
                },
            ],
            auditLogs: [
                {
                    event: 'PO Issued & Published to Extranet',
                    actionCode: 'PO_ISSUED',
                    actorName: 'Somchai K.',
                    actorOrg: 'AMEC Procurement Dept.',
                    ip: '10.20.1.15',
                    sessionId: '#SESS-ERP-008',
                    details: 'Published PO-2026-0008',
                    status: 'ISSUED',
                    createdAt: daysFromNow(-10),
                },
                {
                    event: 'PO Acknowledged / E-Signed',
                    actionCode: 'PO_ACKNOWLEDGE',
                    actorName: 'Prasert Vongchai',
                    actorOrg: 'Sales Director - Siam Precision Parts',
                    ip: '203.154.88.12',
                    sessionId: '#SESS-SUP-108',
                    details: 'Acknowledged PO-2026-0008',
                    status: 'ACKNOWLEDGED',
                    hash: sha256('PO-2026-0008|Prasert Vongchai|ACKNOWLEDGED'),
                    createdAt: daysFromNow(-10, 5),
                },
                {
                    event: 'ASN Generated & Dispatched',
                    actionCode: 'ASN_GENERATED',
                    actorName: 'Prasert Vongchai',
                    actorOrg: 'Kerry Logistics Thailand',
                    ip: '203.154.88.12',
                    sessionId: '#SESS-SUP-118',
                    details:
                        'Created ASN ASN-2026-1001 with 2 items. Barcode: AMEC-ASN-20261001-708841',
                    status: 'PARTIAL_SHIPPED',
                    createdAt: daysFromNow(-3, 8),
                },
                {
                    event: 'Dock Receiving & QA Inspection Completed',
                    actionCode: 'DOCK_RECEIVE',
                    actorName: 'Anucha QC',
                    actorOrg: 'AMEC Dock Gate B',
                    ip: '10.20.5.101',
                    sessionId: '#SESS-DOCK-001',
                    details:
                        'Received ASN ASN-2026-1001 at Gate B. Inspection passed.',
                    status: 'RECEIVED',
                    createdAt: daysFromNow(-2, 11),
                },
            ],
        },

        // 9. PARTIAL_SHIPPED (ASN in CREATED status - ready for Dock Receive testing!)
        {
            poNo: 'PO-2026-0009',
            revision: 0,
            docRev: 1,
            type: 1,
            poDate: daysFromNow(-8),
            refNo: 'PR-2026-8710',
            shipTo: 'Amata Plant 2',
            shipBy: 'Truck 6-Wheel',
            currency: 'THB',
            payment: 'Net 45 Days',
            trade: 'DDP Amata City',
            vendorCode: '800312',
            vendor: 312,
            buyerCode: 'BY-002',
            buyer: 'Siriporn W.',
            status: 4,
            buyerComment: 'ตรวจสอบขนาดรูเจาะตามแบบ Drawing ล่าสุด',
            vendorComment: 'ส่งงวดแรกออกรถแล้ว ถึงพรุ่งนี้เช้าครับ',
            closed: 0,
            firstReadAt: daysFromNow(-8, 1),
            acknowledgedAt: daysFromNow(-8, 3),
            items: [
                {
                    line: 1,
                    item: 'BRK-RGD-T89',
                    itemCode: 'AMEC-BRK-T89HD',
                    description:
                        'Heavy Duty Guide Rail Wall Bracket T89 Galvanized',
                    extraDesc: 'Thickness 8mm, Hot-dip Galvanized 85 microns',
                    drawing: 'DWG-BRK-89-R02',
                    boi: null,
                    qty: 500,
                    unit: 'PCS',
                    price: 295.0,
                    dueDate: daysFromNow(3),
                    shippedQty: 300,
                    receivedQty: 0,
                    schedules: [
                        {
                            splitSeq: 1,
                            scheduledQty: 300,
                            promisedShipDate: formatDate(daysFromNow(-1)),
                            estimatedArrivalDate: formatDate(daysFromNow(0)),
                            vendorRemarks: 'กำลังเดินทางถึง Gate B',
                            status: 'DISPATCHED',
                            asnNo: 'ASN-2026-1002',
                        },
                        {
                            splitSeq: 2,
                            scheduledQty: 200,
                            promisedShipDate: formatDate(daysFromNow(2)),
                            estimatedArrivalDate: formatDate(daysFromNow(3)),
                            vendorRemarks: 'รอจัดส่งงวดที่ 2',
                            status: 'SCHEDULED',
                            asnNo: null,
                        },
                    ],
                },
            ],
            asns: [
                {
                    asnNo: 'ASN-2026-1002',
                    barcodeToken: 'AMEC-ASN-20261002-824519',
                    carrierName: 'SCG Logistics',
                    truckPlateNo: '82-4519 กรุงเทพมหานคร',
                    driverName: 'วิชัย ขับดี',
                    driverPhone: '089-876-5432',
                    dispatchTime: daysFromNow(-1, 6),
                    estimatedArrivalTime: daysFromNow(0, 2),
                    actualArrivalTime: null,
                    receivingDock: 'Gate B Dock',
                    status: 'CREATED',
                    receiveTime: null,
                    asnItems: [
                        {
                            line: 1,
                            splitSeq: 1,
                            dispatchQty: 300,
                            receivedQty: 0,
                            rejectedQty: 0,
                            lotBatchNo: 'LOT-2611-BK02',
                            packageCrateNo: 'PALLET-01~03',
                            qaStatus: 'PENDING',
                        },
                    ],
                },
            ],
            auditLogs: [
                {
                    event: 'PO Issued & Published to Extranet',
                    actionCode: 'PO_ISSUED',
                    actorName: 'Siriporn W.',
                    actorOrg: 'AMEC Procurement Dept.',
                    ip: '10.20.1.22',
                    sessionId: '#SESS-ERP-009',
                    details: 'Published PO-2026-0009',
                    status: 'ISSUED',
                    createdAt: daysFromNow(-8),
                },
                {
                    event: 'PO Acknowledged / E-Signed',
                    actionCode: 'PO_ACKNOWLEDGE',
                    actorName: 'Kanya Srisuk',
                    actorOrg: 'Sales Manager - Eastern Metal Works',
                    ip: '118.172.44.91',
                    sessionId: '#SESS-SUP-109',
                    details: 'Acknowledged PO-2026-0009',
                    status: 'ACKNOWLEDGED',
                    hash: sha256('PO-2026-0009|Kanya Srisuk|ACKNOWLEDGED'),
                    createdAt: daysFromNow(-8, 3),
                },
                {
                    event: 'ASN Generated & Dispatched',
                    actionCode: 'ASN_GENERATED',
                    actorName: 'Kanya Srisuk',
                    actorOrg: 'SCG Logistics',
                    ip: '118.172.44.91',
                    sessionId: '#SESS-SUP-129',
                    details:
                        'Created ASN ASN-2026-1002 with 1 items. Barcode: AMEC-ASN-20261002-824519',
                    status: 'PARTIAL_SHIPPED',
                    createdAt: daysFromNow(-1, 6),
                },
            ],
        },

        // 10. SHIPPED (Fully dispatched, ASN pending dock receive!)
        {
            poNo: 'PO-2026-0010',
            revision: 0,
            docRev: 1,
            type: 1,
            poDate: daysFromNow(-12),
            refNo: 'PR-2026-8655',
            shipTo: 'Amata Plant 1',
            shipBy: 'Truck 6-Wheel',
            currency: 'THB',
            payment: 'Net 30 Days',
            trade: 'DDP Amata Plant 1',
            vendorCode: '800205',
            vendor: 205,
            buyerCode: 'BY-003',
            buyer: 'Nattapong T.',
            status: 5,
            buyerComment: 'จัดส่งครบตามจำนวน พร้อมเอกสาร COA',
            vendorComment: 'จัดส่งครบทุกรายการเรียบร้อยแล้วครับ',
            closed: 0,
            firstReadAt: daysFromNow(-12, 1),
            acknowledgedAt: daysFromNow(-12, 4),
            items: [
                {
                    line: 1,
                    item: 'SEN-LGT-CRT',
                    itemCode: 'AMEC-LC-192B',
                    description: 'Elevator Door Light Curtain 192 Beams 2000mm',
                    extraDesc: 'IP65 Waterproof, 12-30VDC, EN81-20',
                    drawing: 'DWG-LC-192-R03',
                    boi: 'BOI-2026-C01',
                    qty: 80,
                    unit: 'SET',
                    price: 3450.0,
                    dueDate: daysFromNow(1),
                    shippedQty: 80,
                    receivedQty: 0,
                    schedules: [
                        {
                            splitSeq: 1,
                            scheduledQty: 80,
                            promisedShipDate: formatDate(daysFromNow(-1)),
                            estimatedArrivalDate: formatDate(daysFromNow(0)),
                            vendorRemarks: 'จัดส่งครบ 80 ชุด',
                            status: 'DISPATCHED',
                            asnNo: 'ASN-2026-1003',
                        },
                    ],
                },
            ],
            asns: [
                {
                    asnNo: 'ASN-2026-1003',
                    barcodeToken: 'AMEC-ASN-20261003-612090',
                    carrierName: 'DHL Supply Chain Thailand',
                    truckPlateNo: '61-2090 สมุทรปราการ',
                    driverName: 'สุรชัย มั่นคง',
                    driverPhone: '086-555-1234',
                    dispatchTime: daysFromNow(-1, 9),
                    estimatedArrivalTime: daysFromNow(0, 1),
                    actualArrivalTime: null,
                    receivingDock: 'Gate B Dock',
                    status: 'CREATED',
                    receiveTime: null,
                    asnItems: [
                        {
                            line: 1,
                            splitSeq: 1,
                            dispatchQty: 80,
                            receivedQty: 0,
                            rejectedQty: 0,
                            lotBatchNo: 'LOT-2611-LC03',
                            packageCrateNo: 'BOX-01~08',
                            qaStatus: 'PENDING',
                        },
                    ],
                },
            ],
            auditLogs: [
                {
                    event: 'PO Issued & Published to Extranet',
                    actionCode: 'PO_ISSUED',
                    actorName: 'Nattapong T.',
                    actorOrg: 'AMEC Procurement Dept.',
                    ip: '10.20.1.31',
                    sessionId: '#SESS-ERP-010',
                    details: 'Published PO-2026-0010',
                    status: 'ISSUED',
                    createdAt: daysFromNow(-12),
                },
                {
                    event: 'PO Acknowledged / E-Signed',
                    actionCode: 'PO_ACKNOWLEDGE',
                    actorName: 'Wichai Tech',
                    actorOrg: 'Operations Manager - Thai Electronics Co.',
                    ip: '171.96.22.10',
                    sessionId: '#SESS-SUP-110',
                    details: 'Acknowledged PO-2026-0010',
                    status: 'ACKNOWLEDGED',
                    hash: sha256('PO-2026-0010|Wichai Tech|ACKNOWLEDGED'),
                    createdAt: daysFromNow(-12, 4),
                },
                {
                    event: 'ASN Generated & Dispatched',
                    actionCode: 'ASN_GENERATED',
                    actorName: 'Wichai Tech',
                    actorOrg: 'DHL Supply Chain Thailand',
                    ip: '171.96.22.10',
                    sessionId: '#SESS-SUP-130',
                    details:
                        'Created ASN ASN-2026-1003 with 1 items. Barcode: AMEC-ASN-20261003-612090',
                    status: 'SHIPPED',
                    createdAt: daysFromNow(-1, 9),
                },
            ],
        },

        // 11. CLOSED (Completed end-to-end lifecycle with full audit trail)
        {
            poNo: 'PO-2026-0011',
            revision: 0,
            docRev: 1,
            type: 1,
            poDate: daysFromNow(-20),
            refNo: 'PR-2026-8510',
            shipTo: 'Amata Plant 2',
            shipBy: 'Truck 10-Wheel',
            currency: 'THB',
            payment: 'Net 30 Days',
            trade: 'DDP Amata City',
            vendorCode: '800101',
            vendor: 101,
            buyerCode: 'BY-001',
            buyer: 'Somchai K.',
            status: 6,
            buyerComment: 'ตรวจรับเรียบร้อยครบถ้วนตามมาตรฐาน QA',
            vendorComment: 'ขอบคุณที่ใช้บริการครับ',
            closed: 1,
            firstReadAt: daysFromNow(-20, 1),
            acknowledgedAt: daysFromNow(-20, 3),
            items: [
                {
                    line: 1,
                    item: 'BUF-HYD-175',
                    itemCode: 'AMEC-OB-175S',
                    description: 'Oil Buffer Hydraulic Stroke 275mm 1.75 m/s',
                    extraDesc: 'Filled with ISO VG46 Hydraulic Oil',
                    drawing: 'DWG-OB-175-R04',
                    boi: 'BOI-2026-A01',
                    qty: 60,
                    unit: 'PCS',
                    price: 4200.0,
                    dueDate: daysFromNow(-7),
                    shippedQty: 60,
                    receivedQty: 60,
                    schedules: [
                        {
                            splitSeq: 1,
                            scheduledQty: 60,
                            promisedShipDate: formatDate(daysFromNow(-9)),
                            estimatedArrivalDate: formatDate(daysFromNow(-8)),
                            vendorRemarks: 'ส่งครบจำนวน',
                            status: 'DISPATCHED',
                            asnNo: 'ASN-2026-0995',
                        },
                    ],
                },
            ],
            asns: [
                {
                    asnNo: 'ASN-2026-0995',
                    barcodeToken: 'AMEC-ASN-20260995-701122',
                    carrierName: 'Kerry Logistics Thailand',
                    truckPlateNo: '70-1122 ชลบุรี',
                    driverName: 'ประยุทธ์ ส่งไว',
                    driverPhone: '081-999-8877',
                    dispatchTime: daysFromNow(-9, 7),
                    estimatedArrivalTime: daysFromNow(-8, 10),
                    actualArrivalTime: daysFromNow(-8, 9),
                    receivingDock: 'Gate B Dock',
                    status: 'RECEIVED',
                    receiveTime: daysFromNow(-8, 11),
                    asnItems: [
                        {
                            line: 1,
                            splitSeq: 1,
                            dispatchQty: 60,
                            receivedQty: 60,
                            rejectedQty: 0,
                            lotBatchNo: 'LOT-2610-OB95',
                            packageCrateNo: 'CRATE-01~06',
                            qaStatus: 'PASSED',
                        },
                    ],
                },
            ],
            auditLogs: [
                {
                    event: 'PO Issued & Published to Extranet',
                    actionCode: 'PO_ISSUED',
                    actorName: 'Somchai K.',
                    actorOrg: 'AMEC Procurement Dept.',
                    ip: '10.20.1.15',
                    sessionId: '#SESS-ERP-011',
                    details: 'Published PO-2026-0011',
                    status: 'ISSUED',
                    createdAt: daysFromNow(-20),
                },
                {
                    event: 'PO Acknowledged / E-Signed',
                    actionCode: 'PO_ACKNOWLEDGE',
                    actorName: 'Prasert Vongchai',
                    actorOrg: 'Sales Director - Siam Precision Parts',
                    ip: '203.154.88.12',
                    sessionId: '#SESS-SUP-111',
                    details: 'Acknowledged PO-2026-0011',
                    status: 'ACKNOWLEDGED',
                    hash: sha256('PO-2026-0011|Prasert Vongchai|ACKNOWLEDGED'),
                    createdAt: daysFromNow(-20, 3),
                },
                {
                    event: 'ASN Generated & Dispatched',
                    actionCode: 'ASN_GENERATED',
                    actorName: 'Prasert Vongchai',
                    actorOrg: 'Kerry Logistics Thailand',
                    ip: '203.154.88.12',
                    sessionId: '#SESS-SUP-141',
                    details: 'Created ASN ASN-2026-0995 with 1 items.',
                    status: 'SHIPPED',
                    createdAt: daysFromNow(-9, 7),
                },
                {
                    event: 'Dock Receiving & QA Inspection Completed',
                    actionCode: 'DOCK_RECEIVE',
                    actorName: 'Anucha QC',
                    actorOrg: 'AMEC Dock Gate B',
                    ip: '10.20.5.101',
                    sessionId: '#SESS-DOCK-009',
                    details:
                        'Received ASN ASN-2026-0995 at Gate B. Inspection passed.',
                    status: 'RECEIVED',
                    createdAt: daysFromNow(-8, 11),
                },
                {
                    event: 'PO Closed',
                    actionCode: 'PO_CLOSED',
                    actorName: 'Somchai K.',
                    actorOrg: 'AMEC Procurement Dept.',
                    ip: '10.20.1.15',
                    sessionId: '#SESS-ERP-099',
                    details: 'All items received and matched with GRN',
                    status: 'CLOSED',
                    createdAt: daysFromNow(-7, 14),
                },
            ],
        },

        // 12. ISSUED (JPY Currency - extra item for pagination page 2)
        {
            poNo: 'PO-2026-0012',
            revision: 0,
            docRev: 1,
            type: 2,
            poDate: daysFromNow(-1, -2),
            refNo: 'PR-2026-8799',
            shipTo: 'Chonburi Plant',
            shipBy: 'Sea Freight',
            currency: 'JPY',
            payment: 'T/T 60 Days',
            trade: 'FOB Nagoya',
            vendorCode: '800410',
            vendor: 410,
            buyerCode: 'BY-003',
            buyer: 'Nattapong T.',
            status: 1,
            buyerComment: 'Please include Certificate of Origin (Form JTEPA).',
            vendorComment: null,
            closed: 0,
            firstReadAt: null,
            acknowledgedAt: null,
            items: [
                {
                    line: 1,
                    item: 'IGBT-MOD-150A',
                    itemCode: 'MIT-CM150DY-24A',
                    description: 'Dual IGBT Power Module 1200V 150A',
                    extraDesc: 'Original Mitsubishi Electric Japan',
                    drawing: 'DWG-IGBT-150-R01',
                    boi: 'BOI-2026-J01',
                    qty: 300,
                    unit: 'PCS',
                    price: 6800.0,
                    dueDate: daysFromNow(30),
                    shippedQty: 0,
                    receivedQty: 0,
                },
            ],
            auditLogs: [
                {
                    event: 'PO Issued & Published to Extranet',
                    actionCode: 'PO_ISSUED',
                    actorName: 'Nattapong T.',
                    actorOrg: 'AMEC Global Sourcing',
                    ip: '10.20.1.31',
                    sessionId: '#SESS-ERP-012',
                    details: 'Published PO-2026-0012 (JPY)',
                    status: 'ISSUED',
                    createdAt: daysFromNow(-1, -2),
                },
            ],
        },

        // 13. ACKNOWLEDGED (Page 2 pagination test)
        {
            poNo: 'PO-2026-0013',
            revision: 0,
            docRev: 1,
            type: 1,
            poDate: daysFromNow(-6),
            refNo: 'PR-2026-8730',
            shipTo: 'Amata Plant 2',
            shipBy: 'Truck 6-Wheel',
            currency: 'THB',
            payment: 'Net 30 Days',
            trade: 'DDP Amata City',
            vendorCode: '800312',
            vendor: 312,
            buyerCode: 'BY-001',
            buyer: 'Somchai K.',
            status: 3,
            buyerComment: 'พ่นสีฝุ่น Powder Coating RAL7035',
            vendorComment: 'รับทราบ กำลังดำเนินการพ่นสีครับ',
            closed: 0,
            firstReadAt: daysFromNow(-6, 2),
            acknowledgedAt: daysFromNow(-6, 5),
            items: [
                {
                    line: 1,
                    item: 'CTL-CAB-STD',
                    itemCode: 'AMEC-CC-1800',
                    description:
                        'Control Panel Steel Enclosure 800x400x1800mm IP42',
                    extraDesc: 'Powder Coated RAL7035, 2.0mm SECC Steel',
                    drawing: 'DWG-CC-1800-R03',
                    boi: null,
                    qty: 35,
                    unit: 'UNIT',
                    price: 7850.0,
                    dueDate: daysFromNow(9),
                    shippedQty: 0,
                    receivedQty: 0,
                    schedules: [
                        {
                            splitSeq: 1,
                            scheduledQty: 35,
                            promisedShipDate: formatDate(daysFromNow(7)),
                            estimatedArrivalDate: formatDate(daysFromNow(8)),
                            vendorRemarks: 'พร้อมส่งมอบทั้งหมดในงวดเดียว',
                            status: 'SCHEDULED',
                            asnNo: null,
                        },
                    ],
                },
            ],
            auditLogs: [
                {
                    event: 'PO Issued & Published to Extranet',
                    actionCode: 'PO_ISSUED',
                    actorName: 'Somchai K.',
                    actorOrg: 'AMEC Procurement Dept.',
                    ip: '10.20.1.15',
                    sessionId: '#SESS-ERP-013',
                    details: 'Published PO-2026-0013',
                    status: 'ISSUED',
                    createdAt: daysFromNow(-6),
                },
                {
                    event: 'PO Acknowledged / E-Signed',
                    actionCode: 'PO_ACKNOWLEDGE',
                    actorName: 'Kanya Srisuk',
                    actorOrg: 'Sales Manager - Eastern Metal Works',
                    ip: '118.172.44.91',
                    sessionId: '#SESS-SUP-113',
                    details: 'รับทราบ กำลังดำเนินการพ่นสีครับ',
                    status: 'ACKNOWLEDGED',
                    hash: sha256('PO-2026-0013|Kanya Srisuk|ACKNOWLEDGED'),
                    createdAt: daysFromNow(-6, 5),
                },
            ],
        },

        // 14. CLOSED (Page 2 pagination test)
        {
            poNo: 'PO-2026-0014',
            revision: 0,
            docRev: 1,
            type: 1,
            poDate: daysFromNow(-25),
            refNo: 'PR-2026-8450',
            shipTo: 'Amata Plant 1',
            shipBy: 'Truck 4-Wheel',
            currency: 'THB',
            payment: 'Net 30 Days',
            trade: 'DDP Amata Plant 1',
            vendorCode: '800205',
            vendor: 205,
            buyerCode: 'BY-002',
            buyer: 'Siriporn W.',
            status: 6,
            buyerComment: 'จัดส่งเรียบร้อยแล้ว',
            vendorComment: 'ส่งมอบครบถ้วน',
            closed: 1,
            firstReadAt: daysFromNow(-25, 2),
            acknowledgedAt: daysFromNow(-25, 4),
            items: [
                {
                    line: 1,
                    item: 'CBL-TRV-24C',
                    itemCode: 'AMEC-TC-24C075',
                    description:
                        'Elevator Flat Traveling Cable 24-Core 0.75sqmm',
                    extraDesc: 'Flame Retardant PVC, 100m/Coil',
                    drawing: 'DWG-TC-24C-R01',
                    boi: 'BOI-2026-B05',
                    qty: 40,
                    unit: 'COIL',
                    price: 5600.0,
                    dueDate: daysFromNow(-14),
                    shippedQty: 40,
                    receivedQty: 40,
                },
            ],
            auditLogs: [
                {
                    event: 'PO Issued & Published to Extranet',
                    actionCode: 'PO_ISSUED',
                    actorName: 'Siriporn W.',
                    actorOrg: 'AMEC Procurement Dept.',
                    ip: '10.20.1.22',
                    sessionId: '#SESS-ERP-014',
                    details: 'Published PO-2026-0014',
                    status: 'ISSUED',
                    createdAt: daysFromNow(-25),
                },
                {
                    event: 'PO Closed',
                    actionCode: 'PO_CLOSED',
                    actorName: 'Siriporn W.',
                    actorOrg: 'AMEC Procurement Dept.',
                    ip: '10.20.1.22',
                    sessionId: '#SESS-ERP-094',
                    details: 'Order closed after full delivery',
                    status: 'CLOSED',
                    createdAt: daysFromNow(-13),
                },
            ],
        },

        // 15. SHIPPED (Page 2 pagination test)
        {
            poNo: 'PO-2026-0015',
            revision: 0,
            docRev: 1,
            type: 1,
            poDate: daysFromNow(-14),
            refNo: 'PR-2026-8620',
            shipTo: 'Chonburi Plant',
            shipBy: 'Truck 6-Wheel',
            currency: 'THB',
            payment: 'Net 30 Days',
            trade: 'DDP Chonburi Plant',
            vendorCode: '800101',
            vendor: 101,
            buyerCode: 'BY-001',
            buyer: 'Somchai K.',
            status: 5,
            buyerComment: 'แนบใบรับรองวัสดุ SUS304 ด้วยครับ',
            vendorComment: 'จัดส่งเรียบร้อยแล้ว',
            closed: 0,
            firstReadAt: daysFromNow(-14, 1),
            acknowledgedAt: daysFromNow(-14, 3),
            items: [
                {
                    line: 1,
                    item: 'DR-OPR-PM',
                    itemCode: 'AMEC-DO-PM900',
                    description:
                        'PM Synchronous Door Operator Center Opening 900mm',
                    extraDesc: 'VVVF Closed-Loop Controller Included',
                    drawing: 'DWG-DO-900-R04',
                    boi: 'BOI-2026-A08',
                    qty: 25,
                    unit: 'SET',
                    price: 12800.0,
                    dueDate: daysFromNow(-1),
                    shippedQty: 25,
                    receivedQty: 25,
                    schedules: [
                        {
                            splitSeq: 1,
                            scheduledQty: 25,
                            promisedShipDate: formatDate(daysFromNow(-3)),
                            estimatedArrivalDate: formatDate(daysFromNow(-2)),
                            vendorRemarks: 'ส่งมอบครบ 25 ชุด',
                            status: 'DISPATCHED',
                            asnNo: 'ASN-2026-1004',
                        },
                    ],
                },
            ],
            asns: [
                {
                    asnNo: 'ASN-2026-1004',
                    barcodeToken: 'AMEC-ASN-20261004-705566',
                    carrierName: 'Nim Express Logistics',
                    truckPlateNo: '70-5566 ชลบุรี',
                    driverName: 'เกรียงไกร ส่งตรง',
                    driverPhone: '084-321-9876',
                    dispatchTime: daysFromNow(-3, 7),
                    estimatedArrivalTime: daysFromNow(-2, 10),
                    actualArrivalTime: daysFromNow(-2, 9),
                    receivingDock: 'Gate A Dock',
                    status: 'RECEIVED',
                    receiveTime: daysFromNow(-2, 12),
                    asnItems: [
                        {
                            line: 1,
                            splitSeq: 1,
                            dispatchQty: 25,
                            receivedQty: 25,
                            rejectedQty: 0,
                            lotBatchNo: 'LOT-2611-DO04',
                            packageCrateNo: 'CRATE-D01~D05',
                            qaStatus: 'PASSED',
                        },
                    ],
                },
            ],
            auditLogs: [
                {
                    event: 'PO Issued & Published to Extranet',
                    actionCode: 'PO_ISSUED',
                    actorName: 'Somchai K.',
                    actorOrg: 'AMEC Procurement Dept.',
                    ip: '10.20.1.15',
                    sessionId: '#SESS-ERP-015',
                    details: 'Published PO-2026-0015',
                    status: 'ISSUED',
                    createdAt: daysFromNow(-14),
                },
                {
                    event: 'ASN Generated & Dispatched',
                    actionCode: 'ASN_GENERATED',
                    actorName: 'Prasert Vongchai',
                    actorOrg: 'Nim Express Logistics',
                    ip: '203.154.88.12',
                    sessionId: '#SESS-SUP-150',
                    details: 'Created ASN ASN-2026-1004 with 1 items.',
                    status: 'SHIPPED',
                    createdAt: daysFromNow(-3, 7),
                },
            ],
        },
    ];
}

async function main() {
    const conn = await mysql.createConnection({
        host: process.env.DB_HOST,
        port: Number(process.env.DB_PORT),
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_DATABASE,
    });

    try {
        await ensureSchema(conn);

        const seedOrders = buildSeedOrders();
        const poNos = seedOrders.map((o) => o.poNo);

        if (RESET) {
            const [existing] = await conn.query(
                `SELECT ORD_ID FROM ORDERS WHERE ORD_PONO IN (?)`,
                [poNos],
            );
            const existingIds = existing.map((r) => r.ORD_ID);
            if (existingIds.length > 0) {
                const [detailRows] = await conn.query(
                    `SELECT ORDD_ID FROM ORDERS_DETAIL WHERE ORDERS_ID IN (?)`,
                    [existingIds],
                );
                const detailIds = detailRows.map((r) => r.ORDD_ID);
                if (detailIds.length > 0) {
                    await conn.query(
                        `DELETE FROM ORDERS_SHIPMENT_SCHEDULE WHERE PO_ITEM_ID IN (?)`,
                        [detailIds],
                    );
                    await conn.query(
                        `DELETE FROM ASN_ITEMS WHERE PO_ITEM_ID IN (?)`,
                        [detailIds],
                    );
                }
                await conn.query(
                    `DELETE FROM ADVANCE_SHIPPING_NOTICES WHERE PO_ID IN (?)`,
                    [existingIds],
                );
                await conn.query(
                    `DELETE FROM PO_AUDIT_LOGS WHERE PO_ID IN (?)`,
                    [existingIds],
                );
                await conn.query(
                    `DELETE FROM ORDERS_DETAIL WHERE ORDERS_ID IN (?)`,
                    [existingIds],
                );
                await conn.query(`DELETE FROM ORDERS WHERE ORD_ID IN (?)`, [
                    existingIds,
                ]);
                console.log(
                    `✓ Cleaned ${existingIds.length} existing seeded orders (--reset)`,
                );
            }
        }

        await conn.beginTransaction();

        let insertedOrders = 0;
        let insertedItems = 0;
        let insertedSchedules = 0;
        let insertedAsns = 0;
        let insertedLogs = 0;

        for (const o of seedOrders) {
            const [exists] = await conn.query(
                `SELECT ORD_ID FROM ORDERS WHERE ORD_PONO = ? AND ORD_DOCREV = ?`,
                [o.poNo, o.docRev],
            );
            if (exists.length > 0) {
                console.log(`- Skipped ${o.poNo} (already exists)`);
                continue;
            }

            const totalAmount = o.items.reduce(
                (sum, item) => sum + item.qty * item.price,
                0,
            );

            const [orderRes] = await conn.query(
                `INSERT INTO ORDERS (
                    ORD_PONO, ORD_REVISION, ORD_DOCREV, ORD_TYPE, ORD_PODATE,
                    ORD_REFNO, ORD_SHIPTO, ORD_SHIPBY, ORD_CURRENCY, ORD_PAYMENT,
                    ORD_TRADE, VENDORCODE, VENDOR, ADDR, BUYERCODE, BUYER,
                    ORD_AMOUNT, ORD_STATUS, ORD_BUYERCOMMENT, ORD_VENDORCOMMENT,
                    ORD_CLOSED, ORD_LATEST, FIRST_READ_AT, FIRST_READ_BY,
                    ACKNOWLEDGED_AT, ACKNOWLEDGED_BY
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    o.poNo,
                    o.revision,
                    o.docRev,
                    o.type,
                    formatDateTime(o.poDate),
                    o.refNo,
                    o.shipTo,
                    o.shipBy,
                    o.currency,
                    o.payment,
                    o.trade,
                    o.vendorCode,
                    o.vendor,
                    1,
                    o.buyerCode,
                    o.buyer,
                    totalAmount.toFixed(4),
                    o.status,
                    o.buyerComment,
                    o.vendorComment,
                    o.closed,
                    1,
                    o.firstReadAt ? formatDateTime(o.firstReadAt) : null,
                    o.firstReadAt ? 1 : null,
                    o.acknowledgedAt ? formatDateTime(o.acknowledgedAt) : null,
                    o.acknowledgedAt ? 1 : null,
                ],
            );
            const poId = orderRes.insertId;
            insertedOrders++;

            const lineToItemId = new Map();
            const lineSplitToScheduleId = new Map();

            for (const item of o.items) {
                const [itemRes] = await conn.query(
                    `INSERT INTO ORDERS_DETAIL (
                        ORDD_LINE, ORDD_ITEM, ORDD_ITEMCODE, ORDD_DESCRIPTION,
                        ORDD_EXTRADESC, ORDD_DRAWING, ORDD_BOI, ORDD_QTY,
                        ORDD_UNIT, ORDD_PRICE, ORDD_DUEDATE, ORDD_SHIPPED_QTY,
                        ORDD_RECEIVED_QTY, ORDD_STATUS, ORDD_CANCEL,
                        ORDD_BUYERCOMMENT, ORDERS_ID
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        item.line,
                        item.item,
                        item.itemCode,
                        item.description,
                        item.extraDesc || null,
                        item.drawing || null,
                        item.boi || null,
                        item.qty,
                        item.unit,
                        item.price,
                        formatDateTime(item.dueDate),
                        item.shippedQty || 0,
                        item.receivedQty || 0,
                        1,
                        0,
                        item.buyerComment || null,
                        poId,
                    ],
                );
                const poItemId = itemRes.insertId;
                lineToItemId.set(item.line, poItemId);
                insertedItems++;

                if (item.schedules) {
                    for (const sched of item.schedules) {
                        const [schedRes] = await conn.query(
                            `INSERT INTO ORDERS_SHIPMENT_SCHEDULE (
                                PO_ITEM_ID, SPLIT_SEQ, SCHEDULED_QTY,
                                PROMISED_SHIP_DATE, ESTIMATED_ARRIVAL_DATE,
                                VENDOR_REMARKS, STATUS, ASN_NO
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                            [
                                poItemId,
                                sched.splitSeq,
                                sched.scheduledQty,
                                sched.promisedShipDate,
                                sched.estimatedArrivalDate,
                                sched.vendorRemarks || null,
                                sched.status,
                                sched.asnNo || null,
                            ],
                        );
                        lineSplitToScheduleId.set(
                            `${item.line}:${sched.splitSeq}`,
                            schedRes.insertId,
                        );
                        insertedSchedules++;
                    }
                }
            }

            if (o.asns) {
                for (const asn of o.asns) {
                    await conn.query(
                        `INSERT INTO ADVANCE_SHIPPING_NOTICES (
                            ASN_NO, PO_ID, BARCODE_TOKEN, CARRIER_NAME,
                            TRUCK_PLATE_NO, DRIVER_NAME, DRIVER_PHONE,
                            DISPATCH_TIME, ESTIMATED_ARRIVAL_TIME,
                            ACTUAL_ARRIVAL_TIME, RECEIVING_DOCK, STATUS,
                            RECEIVE_TIME
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                        [
                            asn.asnNo,
                            poId,
                            asn.barcodeToken,
                            asn.carrierName,
                            asn.truckPlateNo,
                            asn.driverName,
                            asn.driverPhone,
                            formatDateTime(asn.dispatchTime),
                            formatDateTime(asn.estimatedArrivalTime),
                            asn.actualArrivalTime
                                ? formatDateTime(asn.actualArrivalTime)
                                : null,
                            asn.receivingDock,
                            asn.status,
                            asn.receiveTime
                                ? formatDateTime(asn.receiveTime)
                                : null,
                        ],
                    );
                    insertedAsns++;

                    for (const ai of asn.asnItems) {
                        const poItemId = lineToItemId.get(ai.line);
                        const schedId =
                            lineSplitToScheduleId.get(
                                `${ai.line}:${ai.splitSeq}`,
                            ) || null;
                        await conn.query(
                            `INSERT INTO ASN_ITEMS (
                                ASN_NO, PO_ITEM_ID, SHIPMENT_SCHEDULE_ID,
                                DISPATCH_QTY, RECEIVED_QTY, REJECTED_QTY,
                                LOT_BATCH_NO, PACKAGE_CRATE_NO, QA_STATUS
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                            [
                                asn.asnNo,
                                poItemId,
                                schedId,
                                ai.dispatchQty,
                                ai.receivedQty,
                                ai.rejectedQty,
                                ai.lotBatchNo || null,
                                ai.packageCrateNo || null,
                                ai.qaStatus,
                            ],
                        );
                    }
                }
            }

            if (o.auditLogs) {
                for (const log of o.auditLogs) {
                    await conn.query(
                        `INSERT INTO PO_AUDIT_LOGS (
                            PO_ID, WORKFLOW_EVENT, ACTION_CODE, ACTOR_NAME,
                            ACTOR_ORG, IP_ADDRESS, SESSION_ID, DETAILS,
                            STATUS, HASH, CREATED_AT
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                        [
                            poId,
                            log.event,
                            log.actionCode,
                            log.actorName,
                            log.actorOrg || null,
                            log.ip,
                            log.sessionId || null,
                            log.details || null,
                            log.status || null,
                            log.hash || null,
                            formatDateTime(log.createdAt),
                        ],
                    );
                    insertedLogs++;
                }
            }
        }

        await conn.commit();

        console.log('\n=== Seed Summary ===');
        console.log(`Orders inserted:             ${insertedOrders}`);
        console.log(`Order line items inserted:   ${insertedItems}`);
        console.log(`Shipment schedules inserted: ${insertedSchedules}`);
        console.log(`ASNs inserted:               ${insertedAsns}`);
        console.log(`Audit logs inserted:         ${insertedLogs}`);
    } catch (err) {
        await conn.rollback();
        console.error('Seed failed:', err);
        process.exitCode = 1;
    } finally {
        await conn.end();
    }
}

main();
