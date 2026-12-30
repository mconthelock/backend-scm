import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Orders } from '../../../src/entities/table/orders.entity.js';
import { Users } from '../../../src/entities/table/users.entity.js';
import { Vendors } from '../../../src/entities/table/vendors.entity.js';
import { OrdersCsvImportScheduler } from '../../../src/orders/orders-csv-import.scheduler.js';
import { OrdersCsvImportService } from '../../../src/orders/orders-csv-import.service.js';

function formatCompactDate(date: Date): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}${m}${d}`;
}

function buildHeaderLine(overrides: Record<number, string> = {}): string {
    const today = formatCompactDate(new Date());
    const cols = new Array(16).fill('');
    cols[0] = 'H';
    cols[1] = 'PO20260001';
    cols[2] = '';
    cols[3] = '1'; // ORD_TYPE
    cols[4] = today; // PO_DATE
    cols[5] = 'V0001'; // VENDORCODE
    cols[6] = 'REF-100'; // REFNO
    cols[7] = 'AMATA PLANT'; // SHIPTO
    cols[8] = 'TRUCK'; // SHIPBY
    cols[9] = '30 DAYS'; // PAYMENT
    cols[10] = 'FOB'; // TRADE
    cols[11] = 'BUY01'; // BUYERCODE
    cols[14] = today; // HEADER DUE DATE
    cols[15] = 'THB'; // CURRENCY

    for (const [idx, val] of Object.entries(overrides)) {
        cols[Number(idx)] = val;
    }
    return cols.join('|');
}

function buildDetailLine(overrides: Record<number, string> = {}): string {
    const today = formatCompactDate(new Date());
    const cols = new Array(19).fill('');
    cols[0] = 'L';
    cols[1] = 'PO20260001';
    cols[2] = '1'; // LINE
    cols[5] = 'ITM-001'; // ITEMCODE
    cols[6] = 'Steel Plate 8mm'; // DESCRIPTION
    cols[7] = 'STEEL-8MM'; // ITEM
    cols[8] = 'Hot-dip galvanized'; // EXTRADESC
    cols[9] = 'REF-DESC'; // REFDESC
    cols[10] = 'DWG-001'; // DRAWING
    cols[11] = 'BOI-1'; // BOI
    cols[12] = 'BOI Desc'; // BOIDESC
    cols[13] = '10'; // QTY
    cols[14] = 'PCS'; // UNIT
    cols[15] = '250.5'; // PRICE
    cols[18] = today; // DUEDATE

    for (const [idx, val] of Object.entries(overrides)) {
        cols[Number(idx)] = val;
    }
    return cols.join('|');
}

describe('OrdersCsvImportService', () => {
    let tempDir: string;
    let mockDataSource: any;
    let mockPoApprovalService: any;
    let mockMailService: any;
    let existingOrdersMap: Map<string, Partial<Orders>>;
    let usersMap: Map<string, Partial<Users>>;
    let vendorsMap: Map<string, Partial<Vendors>>;
    let service: OrdersCsvImportService;

    beforeEach(async () => {
        tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'scm-csv-import-'));
        existingOrdersMap = new Map();
        usersMap = new Map([
            [
                'BUY01',
                {
                    USR_ID: 10,
                    USR_LOGIN: 'BUY01',
                    USR_NAME: 'Buyer One',
                    USR_EMAIL: 'buyer1@amec.co.th',
                    USR_STATUS: 1,
                },
            ],
        ]);
        vendorsMap = new Map([
            [
                'V0001',
                {
                    VND_CODE: 'V0001',
                    VND_NAME: 'Test Vendor Co.',
                    VND_TYPE: '1',
                    VND_STATUS: 1,
                    addresses: [{ ADDR_ID: 77, ADDR_STATUS: 1 } as any],
                },
            ],
            [
                'V0002',
                {
                    VND_CODE: 'V0002',
                    VND_NAME: 'Overseas Vendor Co.',
                    VND_TYPE: '2',
                    VND_STATUS: 1,
                    addresses: [{ ADDR_ID: 88, ADDR_STATUS: 1 } as any],
                },
            ],
        ]);

        const mockOrdersRepo = {
            findOne: vi.fn(async ({ where }: any) => {
                return existingOrdersMap.get(where.ORD_PONO) ?? null;
            }),
        };

        const mockUsersRepo = {
            createQueryBuilder: vi.fn(() => {
                let code = '';
                const qb = {
                    where: vi.fn((_sql: string, params: any) => {
                        code = params.code;
                        return qb;
                    }),
                    andWhere: vi.fn(() => qb),
                    getOne: vi.fn(async () => usersMap.get(code) ?? null),
                };
                return qb;
            }),
        };

        const mockVendorsRepo = {
            createQueryBuilder: vi.fn(() => {
                let code = '';
                const qb = {
                    leftJoinAndSelect: vi.fn(() => qb),
                    where: vi.fn((_sql: string, params: any) => {
                        code = params.code;
                        return qb;
                    }),
                    andWhere: vi.fn(() => qb),
                    getOne: vi.fn(async () => vendorsMap.get(code) ?? null),
                };
                return qb;
            }),
        };

        mockDataSource = {
            query: vi.fn(async () => {
                throw new Error('Table does not exist in Home MySQL');
            }),
            getRepository: vi.fn((entity: any) => {
                if (entity === Orders) return mockOrdersRepo;
                if (entity === Users) return mockUsersRepo;
                if (entity === Vendors) return mockVendorsRepo;
                throw new Error(`Unexpected entity: ${entity?.name}`);
            }),
            transaction: vi.fn(async (cb: (manager: any) => Promise<any>) => {
                return cb({ queryRunner: { isReleased: false } });
            }),
        };

        mockPoApprovalService = {
            importOrder: vi.fn(async (dto: any) => ({
                ordId: 500,
                poNo: dto.poNo,
                status: 1,
                autoReleased: true,
            })),
        };

        mockMailService = {
            sendMail: vi.fn(async () => undefined),
        };

        service = new OrdersCsvImportService(
            mockDataSource,
            mockPoApprovalService,
            mockMailService,
        );
    });

    afterEach(async () => {
        await fs.rm(tempDir, { recursive: true, force: true });
        delete process.env.SCM_CSV_IMPORT_ENABLED;
        delete process.env.SCM_CSV_NOTIFY_MAIL_ENABLED;
    });

    it('parses pipe-delimited H/L records with BOM and ignores orphan L lines', () => {
        const content = [
            `\uFEFF${buildHeaderLine({ 1: 'PO-1' })}`,
            buildDetailLine({ 1: 'PO-1', 2: '1' }),
            buildDetailLine({ 1: 'PO-OTHER', 2: '2' }),
            '',
            buildHeaderLine({ 1: 'PO-2' }),
            buildDetailLine({ 1: 'PO-2', 2: '1' }),
        ].join('\r\n');

        const parsed = service.parsePipeDelimitedContent(content);
        expect(parsed.headCount).toBe(2);
        expect(parsed.totalLines).toBe(5);
        expect(parsed.blocks).toHaveLength(2);
        expect(parsed.blocks[0].poNo).toBe('PO-1');
        expect(parsed.blocks[0].lines).toHaveLength(1);
        expect(parsed.blocks[1].poNo).toBe('PO-2');
        expect(parsed.blocks[1].lines).toHaveLength(1);
    });

    it('parses AS400 compact dates and ISO dates safely', () => {
        expect(service.parseAs400Date('20261230')).toBe('2026-12-30');
        expect(service.parseAs400Date('2026-12-30')).toBe('2026-12-30');
        expect(service.parseAs400Date('20260230')).toBeNull();
        expect(service.parseAs400Date('')).toBeNull();
    });

    it('imports valid POs, applies AMEC ordType override, archives file, and sends success email', async () => {
        const csvContent = [
            buildHeaderLine({ 1: 'AMEC00000001', 3: '2', 5: 'V0001' }),
            buildDetailLine({ 1: 'AMEC00000001', 2: '1', 13: '5', 15: '100' }),
            buildHeaderLine({ 1: 'AMEC00000002', 3: '2', 5: 'V0002' }),
            buildDetailLine({ 1: 'AMEC00000002', 2: '1', 13: '2', 15: '300' }),
        ].join('\n');

        const csvPath = path.join(tempDir, 'po_batch_01.csv');
        await fs.writeFile(csvPath, csvContent, 'utf-8');

        const result = await service.processDirectory(tempDir);

        expect(result.filesFound).toBe(1);
        expect(result.filesProcessed).toBe(1);
        expect(result.totalOrdersSuccess).toBe(2);
        expect(result.totalOrdersError).toBe(0);

        expect(mockPoApprovalService.importOrder).toHaveBeenCalledTimes(2);
        const firstDto = mockPoApprovalService.importOrder.mock.calls[0][0];
        const secondDto = mockPoApprovalService.importOrder.mock.calls[1][0];
        expect(firstDto.ordType).toBe(8); // AMEC + VND_TYPE 1 => 8
        expect(firstDto.addrId).toBe(77);
        expect(secondDto.ordType).toBe(9); // AMEC + VND_TYPE 2 => 9
        expect(secondDto.addrId).toBe(88);

        // Original file moved into backup/<YYYY>/
        await expect(fs.access(csvPath)).rejects.toThrow();
        const archivedPath = result.files[0].archivedTo!;
        expect(archivedPath).toContain(
            path.join('backup', String(new Date().getFullYear())),
        );
        await expect(fs.access(archivedPath)).resolves.toBeUndefined();

        // Success mail sent
        expect(mockMailService.sendMail).toHaveBeenCalledTimes(1);
        expect(mockMailService.sendMail.mock.calls[0][0].subject).toBe(
            'SCM Notification: PO File Processing Successful',
        );
    });

    it('records validation errors per PO without blocking valid POs in the same file', async () => {
        existingOrdersMap.set('PO-DUP', { ORD_PONO: 'PO-DUP' });

        const csvContent = [
            // Invalid buyer
            buildHeaderLine({ 1: 'PO-BAD-BUYER', 11: 'UNKNOWN' }),
            buildDetailLine({ 1: 'PO-BAD-BUYER' }),
            // Duplicate PO
            buildHeaderLine({ 1: 'PO-DUP' }),
            buildDetailLine({ 1: 'PO-DUP' }),
            // Invalid vendor
            buildHeaderLine({ 1: 'PO-BAD-VND', 5: 'V9999' }),
            buildDetailLine({ 1: 'PO-BAD-VND' }),
            // Valid PO
            buildHeaderLine({ 1: 'PO-OK-01' }),
            buildDetailLine({ 1: 'PO-OK-01' }),
        ].join('\n');

        await fs.writeFile(
            path.join(tempDir, 'mixed_batch.txt'),
            csvContent,
            'utf-8',
        );

        const result = await service.processDirectory(tempDir);

        expect(result.totalOrdersSuccess).toBe(1);
        expect(result.totalOrdersError).toBe(3);
        expect(result.files[0].messages.map((m) => m.message)).toEqual([
            'Invalid person incharge',
            'Duplicate order number',
            'Invalid vendor code',
        ]);
        expect(mockPoApprovalService.importOrder).toHaveBeenCalledTimes(1);
        expect(mockMailService.sendMail).toHaveBeenCalledTimes(1);
        expect(mockMailService.sendMail.mock.calls[0][0].subject).toBe(
            'SCM Notification: PO File Processing Failure',
        );
    });

    it('returns empty summary gracefully when root directory does not exist', async () => {
        const missingDir = path.join(tempDir, 'does-not-exist');
        const result = await service.processDirectory(missingDir);
        expect(result.filesFound).toBe(0);
        expect(result.filesProcessed).toBe(0);
    });
});

describe('OrdersCsvImportScheduler', () => {
    let watchDir: string;

    beforeEach(async () => {
        watchDir = await fs.mkdtemp(path.join(os.tmpdir(), 'scm-csv-watch-'));
    });

    afterEach(async () => {
        await fs.rm(watchDir, { recursive: true, force: true });
        delete process.env.SCM_CSV_IMPORT_ENABLED;
        delete process.env.SCM_CSV_WATCH_ENABLED;
        delete process.env.SCM_CSV_WATCH_DEBOUNCE_MS;
        delete process.env.SCM_CSV_STARTUP_SCAN;
    });

    it('skips execution when SCM_CSV_IMPORT_ENABLED=false', async () => {
        process.env.SCM_CSV_IMPORT_ENABLED = 'false';
        const mockService = {
            getRootDir: vi.fn(() => watchDir),
            processDirectory: vi.fn(),
        } as any;
        const scheduler = new OrdersCsvImportScheduler(mockService);

        scheduler.onModuleInit();
        await scheduler.handleScheduledCsvImport();
        expect(mockService.processDirectory).not.toHaveBeenCalled();
        scheduler.onModuleDestroy();
    });

    it('queues a rerun when a second trigger arrives while a run is already in progress', async () => {
        let resolveFirstRun!: () => void;
        let callCount = 0;
        const mockService = {
            getRootDir: vi.fn(() => watchDir),
            processDirectory: vi.fn(() => {
                callCount += 1;
                if (callCount === 1) {
                    return new Promise((resolve) => {
                        resolveFirstRun = () =>
                            resolve({
                                rootDir: watchDir,
                                filesFound: 0,
                                filesProcessed: 0,
                                totalOrdersSuccess: 0,
                                totalOrdersError: 0,
                                files: [],
                            });
                    });
                }
                return Promise.resolve({
                    rootDir: watchDir,
                    filesFound: 0,
                    filesProcessed: 0,
                    totalOrdersSuccess: 0,
                    totalOrdersError: 0,
                    files: [],
                });
            }),
        } as any;
        const scheduler = new OrdersCsvImportScheduler(mockService);

        const first = scheduler.triggerImport('watcher');
        const second = scheduler.triggerImport('watcher');
        resolveFirstRun();
        await Promise.all([first, second]);

        expect(mockService.processDirectory).toHaveBeenCalledTimes(2);
        scheduler.onModuleDestroy();
    });

    it('triggers processDirectory automatically when a new .csv file is dropped into watched folder', async () => {
        process.env.SCM_CSV_WATCH_DEBOUNCE_MS = '50';
        process.env.SCM_CSV_STARTUP_SCAN = 'false';

        let resolveProcessed!: () => void;
        const processedPromise = new Promise<void>((resolve) => {
            resolveProcessed = resolve;
        });

        const mockService = {
            getRootDir: vi.fn(() => watchDir),
            processDirectory: vi.fn(async () => {
                resolveProcessed();
                return {
                    rootDir: watchDir,
                    filesFound: 1,
                    filesProcessed: 1,
                    totalOrdersSuccess: 1,
                    totalOrdersError: 0,
                    files: [],
                };
            }),
        } as any;

        const scheduler = new OrdersCsvImportScheduler(mockService);
        scheduler.onModuleInit();

        try {
            await fs.writeFile(
                path.join(watchDir, 'incoming.csv'),
                'H|PO-TEST\n',
                'utf-8',
            );
            await Promise.race([
                processedPromise,
                new Promise((_, reject) =>
                    setTimeout(
                        () => reject(new Error('Watcher did not trigger in time')),
                        2000,
                    ),
                ),
            ]);
            expect(mockService.processDirectory).toHaveBeenCalledTimes(1);
        } finally {
            scheduler.onModuleDestroy();
        }
    });
});
