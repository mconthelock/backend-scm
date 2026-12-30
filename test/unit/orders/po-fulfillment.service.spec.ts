import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException, ValidationPipe, VersioningType } from '@nestjs/common';
import request from 'supertest';
import { vi } from 'vitest';
import { PoFulfillmentService } from '../../../src/orders/po-fulfillment.service.js';
import { OrdersRepository } from '../../../src/orders/orders.repository.js';
import { OrdersInternalController } from '../../../src/orders/orders-internal.controller.js';
import { OrdersService } from '../../../src/orders/orders.service.js';
import { PoApprovalService } from '../../../src/orders/po-approval.service.js';
import { PoApprovalRuleService } from '../../../src/orders/po-approval-rule.service.js';
import { OrdersCsvImportService } from '../../../src/orders/orders-csv-import.service.js';
import { OrderStatus } from '../../../src/orders/dto/order-status.enum.js';
import { InternalApiKeyGuard } from '../../../src/common/guards/internal-api-key.guard.js';

function createOrderFixture(overrides: Partial<any> = {}) {
    return {
        ORD_ID: 1001,
        ORD_PONO: 'AMEC26000001',
        ORD_STATUS: OrderStatus.ACKNOWLEDGED,
        ORD_AMOUNT: 15000,
        ORD_CLOSED: 0,
        CLOSED_AT: null,
        CLOSED_BY: null,
        ORD_LASTUPDATE: new Date('2026-01-01T00:00:00.000Z'),
        details: [
            {
                ORDD_ID: 10,
                ORDD_LINE: 1,
                ORDD_ITEMCODE: 'PART-A',
                ORDD_QTY: 100,
                ORDD_PRICE: 100,
                ORDD_RECEIVED_QTY: 0,
                ORDD_CANCEL: 0,
            },
            {
                ORDD_ID: 11,
                ORDD_LINE: 2,
                ORDD_ITEMCODE: 'PART-B',
                ORDD_QTY: 50,
                ORDD_PRICE: 100,
                ORDD_RECEIVED_QTY: 0,
                ORDD_CANCEL: 0,
            },
            {
                ORDD_ID: 12,
                ORDD_LINE: 3,
                ORDD_ITEMCODE: 'PART-CANCELLED',
                ORDD_QTY: 20,
                ORDD_PRICE: 500,
                ORDD_RECEIVED_QTY: 0,
                ORDD_CANCEL: 1,
            },
        ],
        ...overrides,
    };
}

describe('PoFulfillmentService', () => {
    let service: PoFulfillmentService;

    const mockOrdersRepoInner = {
        save: vi.fn(async (entity) => entity),
    };
    const mockOrdersDetailRepoInner = {
        save: vi.fn(async (entities) => entities),
    };

    const mockOrdersRepo = {
        ordersRepo: mockOrdersRepoInner,
        ordersDetailRepo: mockOrdersDetailRepoInner,
        findOrderByIdOrPoNo: vi.fn(),
        saveAuditLog: vi.fn(async (log) => ({ ID: 1, ...log })),
        findAuditLogsByPoId: vi.fn(async () => []),
    };

    beforeEach(async () => {
        vi.clearAllMocks();

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                PoFulfillmentService,
                {
                    provide: OrdersRepository,
                    useValue: mockOrdersRepo,
                },
            ],
        }).compile();

        service = module.get<PoFulfillmentService>(PoFulfillmentService);
    });

    describe('syncReceivedQuantities (1A.1)', () => {
        it('should sync partial receiving quantities and report not yet 100% fulfilled', async () => {
            const order = createOrderFixture();
            mockOrdersRepo.findOrderByIdOrPoNo.mockResolvedValue(order);

            const res = await service.syncReceivedQuantities(1001, {
                items: [
                    {
                        orddId: 10,
                        netGoodQty: 60,
                        totalReceivedQty: 60,
                        openRejectQty: 0,
                    },
                ],
                sourceSystem: 'AS400_ITH',
                latestDocNo: 'INV-2026-001',
                actorEmpNo: '08035',
            });

            expect(res.ordId).toBe(1001);
            expect(res.poNo).toBe('AMEC26000001');
            expect(res.status).toBe(OrderStatus.ACKNOWLEDGED);
            expect(res.isClosed).toBe(false);
            expect(res.changed).toBe(true);
            expect(res.allActiveLinesFulfilled).toBe(false);

            const line1 = res.items.find((i) => i.orddId === 10);
            expect(line1).toMatchObject({
                orderedQty: 100,
                receivedQty: 60,
                remainingQty: 40,
                isFulfilled: false,
            });

            expect(mockOrdersDetailRepoInner.save).toHaveBeenCalledTimes(1);
            expect(mockOrdersRepoInner.save).toHaveBeenCalledTimes(1);
            expect(mockOrdersRepo.saveAuditLog).toHaveBeenCalledWith(
                expect.objectContaining({
                    PO_ID: 1001,
                    ACTION_CODE: 'PO_RECEIVE_SYNCED',
                    ACTOR_NAME: '08035',
                    ACTOR_ORG: 'AS400_ITH',
                    SESSION_ID: 'INV-2026-001',
                }),
            );
        });

        it('should mark allActiveLinesFulfilled true when all non-cancelled lines reach 100%', async () => {
            const order = createOrderFixture();
            mockOrdersRepo.findOrderByIdOrPoNo.mockResolvedValue(order);

            const res = await service.syncReceivedQuantities(1001, {
                items: [
                    { orddId: 10, netGoodQty: 100 },
                    { orddId: 11, netGoodQty: 50 },
                ],
                sourceSystem: 'AS400_ITH',
                latestDocNo: 'INV-2026-002',
            });

            expect(res.allActiveLinesFulfilled).toBe(true);
            expect(res.changed).toBe(true);
        });

        it('should be idempotent when retried with identical netGoodQty values', async () => {
            const order = createOrderFixture();
            order.details[0].ORDD_RECEIVED_QTY = 60;
            mockOrdersRepo.findOrderByIdOrPoNo.mockResolvedValue(order);

            const res = await service.syncReceivedQuantities(1001, {
                items: [{ orddId: 10, netGoodQty: 60 }],
                sourceSystem: 'AS400_ITH',
                latestDocNo: 'INV-2026-001',
            });

            expect(res.changed).toBe(false);
            expect(mockOrdersDetailRepoInner.save).not.toHaveBeenCalled();
            expect(mockOrdersRepoInner.save).not.toHaveBeenCalled();
            expect(mockOrdersRepo.saveAuditLog).not.toHaveBeenCalled();
        });

        it('should throw NotFoundException if order does not exist', async () => {
            mockOrdersRepo.findOrderByIdOrPoNo.mockResolvedValue(null);

            await expect(
                service.syncReceivedQuantities(9999, {
                    items: [{ orddId: 10, netGoodQty: 10 }],
                    sourceSystem: 'AS400_ITH',
                }),
            ).rejects.toThrow(NotFoundException);
        });

        it('should throw BadRequestException if an orddId does not belong to the order', async () => {
            mockOrdersRepo.findOrderByIdOrPoNo.mockResolvedValue(
                createOrderFixture(),
            );

            await expect(
                service.syncReceivedQuantities(1001, {
                    items: [{ orddId: 999, netGoodQty: 10 }],
                    sourceSystem: 'AS400_ITH',
                }),
            ).rejects.toThrow(BadRequestException);
        });

        it('should throw BadRequestException on duplicate orddId in payload', async () => {
            mockOrdersRepo.findOrderByIdOrPoNo.mockResolvedValue(
                createOrderFixture(),
            );

            await expect(
                service.syncReceivedQuantities(1001, {
                    items: [
                        { orddId: 10, netGoodQty: 10 },
                        { orddId: 10, netGoodQty: 20 },
                    ],
                    sourceSystem: 'AS400_ITH',
                }),
            ).rejects.toThrow(BadRequestException);
        });

        it('should throw BadRequestException when PO is CANCELLED or REJECTED', async () => {
            mockOrdersRepo.findOrderByIdOrPoNo.mockResolvedValue(
                createOrderFixture({ ORD_STATUS: OrderStatus.CANCELLED }),
            );

            await expect(
                service.syncReceivedQuantities(1001, {
                    items: [{ orddId: 10, netGoodQty: 10 }],
                    sourceSystem: 'AS400_ITH',
                }),
            ).rejects.toThrow(BadRequestException);
        });
    });

    describe('closeOrder (1A.2)', () => {
        it('should reject closing when any active line is below 100% received', async () => {
            const order = createOrderFixture();
            order.details[0].ORDD_RECEIVED_QTY = 99;
            order.details[1].ORDD_RECEIVED_QTY = 50;
            mockOrdersRepo.findOrderByIdOrPoNo.mockResolvedValue(order);

            await expect(
                service.closeOrder(1001, { sourceSystem: 'AS400_ITH' }),
            ).rejects.toThrow(BadRequestException);
            expect(mockOrdersRepoInner.save).not.toHaveBeenCalled();
            expect(mockOrdersRepo.saveAuditLog).not.toHaveBeenCalled();
        });

        it('should close PO when all active lines (ORDD_CANCEL = 0) are 100% received', async () => {
            const order = createOrderFixture();
            order.details[0].ORDD_RECEIVED_QTY = 100;
            order.details[1].ORDD_RECEIVED_QTY = 50;
            // Line 3 is cancelled (ORDD_CANCEL = 1) with 0 received — must be ignored
            mockOrdersRepo.findOrderByIdOrPoNo.mockResolvedValue(order);

            const res = await service.closeOrder(1001, {
                sourceSystem: 'AS400_ITH',
                latestDocNo: 'INV-2026-FINAL',
                actorEmpNo: 'SYSTEM_SYNC',
            });

            expect(res.status).toBe(OrderStatus.CLOSED);
            expect(res.isClosed).toBe(true);
            expect(res.alreadyClosed).toBe(false);
            expect(res.closedBy).toBe('SYSTEM_SYNC');
            expect(res.closedAt).toBeTruthy();

            expect(order.ORD_STATUS).toBe(OrderStatus.CLOSED);
            expect(order.ORD_CLOSED).toBe(1);
            expect(order.CLOSED_AT).toBeInstanceOf(Date);
            expect(order.CLOSED_BY).toBe('SYSTEM_SYNC');

            expect(mockOrdersRepoInner.save).toHaveBeenCalledTimes(1);
            expect(mockOrdersRepo.saveAuditLog).toHaveBeenCalledWith(
                expect.objectContaining({
                    PO_ID: 1001,
                    ACTION_CODE: 'PO_AUTO_CLOSED',
                    ACTOR_ORG: 'AS400_ITH',
                    SESSION_ID: 'INV-2026-FINAL',
                    STATUS: 'CLOSED',
                }),
            );
        });

        it('should be idempotent when closing an already-closed PO', async () => {
            const closedAt = new Date('2026-06-01T10:00:00.000Z');
            const order = createOrderFixture({
                ORD_STATUS: OrderStatus.CLOSED,
                ORD_CLOSED: 1,
                CLOSED_AT: closedAt,
                CLOSED_BY: 'AUTO_CLOSE',
            });
            mockOrdersRepo.findOrderByIdOrPoNo.mockResolvedValue(order);

            const res = await service.closeOrder(1001, {
                sourceSystem: 'AS400_ITH',
            });

            expect(res.isClosed).toBe(true);
            expect(res.alreadyClosed).toBe(true);
            expect(res.closedAt).toBe(closedAt.toISOString());
            expect(mockOrdersRepoInner.save).not.toHaveBeenCalled();
            expect(mockOrdersRepo.saveAuditLog).not.toHaveBeenCalled();
        });

        it('should reject closing when PO has no active lines', async () => {
            const order = createOrderFixture({
                details: [
                    {
                        ORDD_ID: 12,
                        ORDD_LINE: 1,
                        ORDD_QTY: 20,
                        ORDD_RECEIVED_QTY: 0,
                        ORDD_CANCEL: 1,
                    },
                ],
            });
            mockOrdersRepo.findOrderByIdOrPoNo.mockResolvedValue(order);

            await expect(service.closeOrder(1001)).rejects.toThrow(
                BadRequestException,
            );
        });
    });

    describe('reopenOrder (1A.3)', () => {
        it('should reopen an auto-closed PO back to PARTIAL_SHIPPED (4) and log PO_REOPENED', async () => {
            const order = createOrderFixture({
                ORD_STATUS: OrderStatus.CLOSED,
                ORD_CLOSED: 1,
                CLOSED_AT: new Date('2026-06-01T10:00:00.000Z'),
                CLOSED_BY: 'AUTO_CLOSE',
            });
            mockOrdersRepo.findOrderByIdOrPoNo.mockResolvedValue(order);
            mockOrdersRepo.findAuditLogsByPoId.mockResolvedValue([
                {
                    ID: 50,
                    PO_ID: 1001,
                    ACTION_CODE: 'PO_AUTO_CLOSED',
                    CREATED_AT: new Date('2026-06-01T10:00:00.000Z'),
                },
            ]);

            const res = await service.reopenOrder(1001, {
                sourceSystem: 'AS400_ITH',
                latestDocNo: 'REV-2026-009',
                actorEmpNo: 'SYSTEM_SYNC',
                reason: 'Reverse ITH TQTY < 0',
            });

            expect(res.status).toBe(OrderStatus.PARTIAL_SHIPPED);
            expect(res.isClosed).toBe(false);
            expect(res.alreadyReopened).toBe(false);
            expect(order.ORD_STATUS).toBe(OrderStatus.PARTIAL_SHIPPED);
            expect(order.ORD_CLOSED).toBe(0);
            expect(order.CLOSED_AT).toBeNull();
            expect(order.CLOSED_BY).toBeNull();

            expect(mockOrdersRepoInner.save).toHaveBeenCalledTimes(1);
            expect(mockOrdersRepo.saveAuditLog).toHaveBeenCalledWith(
                expect.objectContaining({
                    PO_ID: 1001,
                    ACTION_CODE: 'PO_REOPENED',
                    ACTOR_ORG: 'AS400_ITH',
                    SESSION_ID: 'REV-2026-009',
                    STATUS: 'PARTIAL_SHIPPED',
                }),
            );
        });

        it('should reject reopening a PO that was NOT closed by AUTO_CLOSE', async () => {
            const order = createOrderFixture({
                ORD_STATUS: OrderStatus.CLOSED,
                ORD_CLOSED: 1,
                CLOSED_AT: new Date('2026-06-01T10:00:00.000Z'),
                CLOSED_BY: '08035',
            });
            mockOrdersRepo.findOrderByIdOrPoNo.mockResolvedValue(order);
            mockOrdersRepo.findAuditLogsByPoId.mockResolvedValue([
                {
                    ID: 50,
                    PO_ID: 1001,
                    ACTION_CODE: 'PO_MANUAL_CLOSED',
                    CREATED_AT: new Date('2026-06-01T10:00:00.000Z'),
                },
            ]);

            await expect(service.reopenOrder(1001)).rejects.toThrow(
                BadRequestException,
            );
            expect(mockOrdersRepoInner.save).not.toHaveBeenCalled();
            expect(mockOrdersRepo.saveAuditLog).not.toHaveBeenCalled();
        });

        it('should reject reopening a PO that is not closed', async () => {
            const order = createOrderFixture({
                ORD_STATUS: OrderStatus.ACKNOWLEDGED,
                ORD_CLOSED: 0,
            });
            mockOrdersRepo.findOrderByIdOrPoNo.mockResolvedValue(order);
            mockOrdersRepo.findAuditLogsByPoId.mockResolvedValue([]);

            await expect(service.reopenOrder(1001)).rejects.toThrow(
                BadRequestException,
            );
        });

        it('should be idempotent when retried after already reopened', async () => {
            const reopenedAt = new Date('2026-06-02T08:00:00.000Z');
            const order = createOrderFixture({
                ORD_STATUS: OrderStatus.PARTIAL_SHIPPED,
                ORD_CLOSED: 0,
            });
            mockOrdersRepo.findOrderByIdOrPoNo.mockResolvedValue(order);
            mockOrdersRepo.findAuditLogsByPoId.mockResolvedValue([
                {
                    ID: 51,
                    PO_ID: 1001,
                    ACTION_CODE: 'PO_REOPENED',
                    CREATED_AT: reopenedAt,
                },
                {
                    ID: 50,
                    PO_ID: 1001,
                    ACTION_CODE: 'PO_AUTO_CLOSED',
                    CREATED_AT: new Date('2026-06-01T10:00:00.000Z'),
                },
            ]);

            const res = await service.reopenOrder(1001, {
                sourceSystem: 'AS400_ITH',
            });

            expect(res.status).toBe(OrderStatus.PARTIAL_SHIPPED);
            expect(res.isClosed).toBe(false);
            expect(res.alreadyReopened).toBe(true);
            expect(res.reopenedAt).toBe(reopenedAt.toISOString());
            expect(mockOrdersRepoInner.save).not.toHaveBeenCalled();
            expect(mockOrdersRepo.saveAuditLog).not.toHaveBeenCalled();
        });
    });

    describe('adjustQuantityByDebitNote (3A.1)', () => {
        it('should reduce ORDD_QTY, recalculate ORD_AMOUNT excluding cancelled lines, and write PO_QTY_ADJUSTED_BY_DBN audit log', async () => {
            const order = createOrderFixture({
                ORD_STATUS: OrderStatus.PARTIAL_SHIPPED,
            });
            // Line 1: ordered 100 @ 100, received 90 (10 rejected)
            // Line 2: ordered 50 @ 100, received 50
            // Line 3: cancelled 20 @ 500 (must be excluded from ORD_AMOUNT)
            order.details[0].ORDD_RECEIVED_QTY = 90;
            order.details[1].ORDD_RECEIVED_QTY = 50;
            mockOrdersRepo.findOrderByIdOrPoNo.mockResolvedValue(order);
            mockOrdersRepo.findAuditLogsByPoId.mockResolvedValue([]);

            const res = await service.adjustQuantityByDebitNote(1001, {
                dbnNo: 'DBN-26-0001',
                wfFormKey: '29-090601-26-2026-1',
                sclNo: 'SCL-26-0001',
                actorEmpNo: '08035',
                items: [{ orddId: 10, reduceQty: 10 }],
            });

            expect(res.alreadyAdjusted).toBe(false);
            expect(res.dbnNo).toBe('DBN-26-0001');
            expect(res.sclNo).toBe('SCL-26-0001');
            expect(res.previousAmount).toBe(15000);
            // New amount: (90 * 100) + (50 * 100) = 14000
            expect(res.totalAmount).toBe(14000);
            expect(order.ORD_AMOUNT).toBe(14000);
            expect(order.details[0].ORDD_QTY).toBe(90);
            expect(res.allActiveLinesFulfilled).toBe(true);
            expect(res.adjustments).toEqual([
                expect.objectContaining({
                    orddId: 10,
                    lineNo: 1,
                    previousQty: 100,
                    reduceQty: 10,
                    newQty: 90,
                    receivedQty: 90,
                }),
            ]);

            expect(mockOrdersDetailRepoInner.save).toHaveBeenCalledTimes(1);
            expect(mockOrdersRepoInner.save).toHaveBeenCalledTimes(1);
            expect(mockOrdersRepo.saveAuditLog).toHaveBeenCalledWith(
                expect.objectContaining({
                    PO_ID: 1001,
                    ACTION_CODE: 'PO_QTY_ADJUSTED_BY_DBN',
                    ACTOR_NAME: '08035',
                    ACTOR_ORG: 'PUR_DBN',
                    SESSION_ID: 'DBN-26-0001',
                }),
            );
            const savedLogArg = mockOrdersRepo.saveAuditLog.mock.calls[0][0];
            expect(JSON.parse(savedLogArg.DETAILS)).toMatchObject({
                dbnNo: 'DBN-26-0001',
                wfFormKey: '29-090601-26-2026-1',
                sclNo: 'SCL-26-0001',
                previousAmount: 15000,
                newAmount: 14000,
            });
        });

        it('should be idempotent and not reduce ORDD_QTY twice when retried with the same dbnNo', async () => {
            const order = createOrderFixture({
                ORD_STATUS: OrderStatus.PARTIAL_SHIPPED,
                ORD_AMOUNT: 14000,
            });
            order.details[0].ORDD_QTY = 90;
            order.details[0].ORDD_RECEIVED_QTY = 90;
            order.details[1].ORDD_RECEIVED_QTY = 50;
            mockOrdersRepo.findOrderByIdOrPoNo.mockResolvedValue(order);
            mockOrdersRepo.findAuditLogsByPoId.mockResolvedValue([
                {
                    ID: 88,
                    PO_ID: 1001,
                    ACTION_CODE: 'PO_QTY_ADJUSTED_BY_DBN',
                    SESSION_ID: 'DBN-26-0001',
                    DETAILS: JSON.stringify({ dbnNo: 'DBN-26-0001' }),
                },
            ]);

            const res = await service.adjustQuantityByDebitNote(1001, {
                dbnNo: 'DBN-26-0001',
                sclNo: 'SCL-26-0001',
                items: [{ orddId: 10, reduceQty: 10 }],
            });

            expect(res.alreadyAdjusted).toBe(true);
            expect(res.totalAmount).toBe(14000);
            expect(order.details[0].ORDD_QTY).toBe(90);
            expect(mockOrdersDetailRepoInner.save).not.toHaveBeenCalled();
            expect(mockOrdersRepoInner.save).not.toHaveBeenCalled();
            expect(mockOrdersRepo.saveAuditLog).not.toHaveBeenCalled();
        });

        it('should reject when ORDD_QTY - reduceQty < ORDD_RECEIVED_QTY without mutating any line', async () => {
            const order = createOrderFixture({
                ORD_STATUS: OrderStatus.PARTIAL_SHIPPED,
            });
            order.details[0].ORDD_RECEIVED_QTY = 90;
            order.details[1].ORDD_RECEIVED_QTY = 45;
            mockOrdersRepo.findOrderByIdOrPoNo.mockResolvedValue(order);
            mockOrdersRepo.findAuditLogsByPoId.mockResolvedValue([]);

            await expect(
                service.adjustQuantityByDebitNote(1001, {
                    dbnNo: 'DBN-26-0002',
                    sclNo: 'SCL-26-0002',
                    items: [
                        { orddId: 10, reduceQty: 5 }, // valid (100 - 5 = 95 >= 90)
                        { orddId: 11, reduceQty: 10 }, // invalid (50 - 10 = 40 < 45)
                    ],
                }),
            ).rejects.toThrow(BadRequestException);

            // Atomic validation: line 1 must not have been mutated either
            expect(order.details[0].ORDD_QTY).toBe(100);
            expect(order.details[1].ORDD_QTY).toBe(50);
            expect(mockOrdersDetailRepoInner.save).not.toHaveBeenCalled();
            expect(mockOrdersRepoInner.save).not.toHaveBeenCalled();
            expect(mockOrdersRepo.saveAuditLog).not.toHaveBeenCalled();
        });

        it('should reject adjusting a cancelled order line, duplicate orddId, unknown orddId, or closed PO', async () => {
            const order = createOrderFixture();
            mockOrdersRepo.findOrderByIdOrPoNo.mockResolvedValue(order);
            mockOrdersRepo.findAuditLogsByPoId.mockResolvedValue([]);

            // Cancelled line
            await expect(
                service.adjustQuantityByDebitNote(1001, {
                    dbnNo: 'DBN-26-0003',
                    items: [{ orddId: 12, reduceQty: 5 }],
                }),
            ).rejects.toThrow(BadRequestException);

            // Duplicate orddId
            await expect(
                service.adjustQuantityByDebitNote(1001, {
                    dbnNo: 'DBN-26-0003',
                    items: [
                        { orddId: 10, reduceQty: 5 },
                        { orddId: 10, reduceQty: 5 },
                    ],
                }),
            ).rejects.toThrow(BadRequestException);

            // Unknown orddId
            await expect(
                service.adjustQuantityByDebitNote(1001, {
                    dbnNo: 'DBN-26-0003',
                    items: [{ orddId: 999, reduceQty: 5 }],
                }),
            ).rejects.toThrow(BadRequestException);

            // Closed PO
            mockOrdersRepo.findOrderByIdOrPoNo.mockResolvedValue(
                createOrderFixture({
                    ORD_STATUS: OrderStatus.CLOSED,
                    ORD_CLOSED: 1,
                }),
            );
            await expect(
                service.adjustQuantityByDebitNote(1001, {
                    dbnNo: 'DBN-26-0003',
                    items: [{ orddId: 10, reduceQty: 5 }],
                }),
            ).rejects.toThrow(BadRequestException);

            // Missing PO
            mockOrdersRepo.findOrderByIdOrPoNo.mockResolvedValue(null);
            await expect(
                service.adjustQuantityByDebitNote(9999, {
                    dbnNo: 'DBN-26-0003',
                    items: [{ orddId: 10, reduceQty: 5 }],
                }),
            ).rejects.toThrow(NotFoundException);
        });
    });
});

describe('OrdersInternalController — Fulfillment Endpoints (HTTP + API Key Guard)', () => {
    const TEST_API_KEY = 'test-internal-api-key-1a';
    const mockPoFulfillmentService = {
        syncReceivedQuantities: vi.fn(),
        closeOrder: vi.fn(),
        reopenOrder: vi.fn(),
        adjustQuantityByDebitNote: vi.fn(),
    };

    let app: any;

    beforeAll(async () => {
        process.env.INTERNAL_API_KEY = TEST_API_KEY;

        const module: TestingModule = await Test.createTestingModule({
            controllers: [OrdersInternalController],
            providers: [
                InternalApiKeyGuard,
                { provide: OrdersService, useValue: {} },
                { provide: PoApprovalService, useValue: {} },
                { provide: PoApprovalRuleService, useValue: {} },
                {
                    provide: PoFulfillmentService,
                    useValue: mockPoFulfillmentService,
                },
                { provide: OrdersCsvImportService, useValue: {} },
            ],
        }).compile();

        app = module.createNestApplication();
        app.setGlobalPrefix('api');
        app.enableVersioning({
            type: VersioningType.URI,
            defaultVersion: '1',
        });
        app.useGlobalPipes(
            new ValidationPipe({
                transform: true,
                whitelist: true,
            }),
        );
        await app.init();
    });

    afterAll(async () => {
        await app.close();
    });

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('should reject requests without valid x-internal-api-key', async () => {
        await request(app.getHttpServer())
            .post('/api/v1/internal/orders/1001/receive-sync')
            .send({
                items: [{ orddId: 10, netGoodQty: 50 }],
                sourceSystem: 'AS400_ITH',
            })
            .expect(401);
    });

    it('should accept POST /api/v1/internal/orders/:id/receive-sync with valid API key', async () => {
        mockPoFulfillmentService.syncReceivedQuantities.mockResolvedValue({
            ordId: 1001,
            poNo: 'AMEC26000001',
            status: OrderStatus.ACKNOWLEDGED,
            isClosed: false,
            items: [],
        });

        const res = await request(app.getHttpServer())
            .post('/api/v1/internal/orders/1001/receive-sync')
            .set('x-internal-api-key', TEST_API_KEY)
            .send({
                items: [
                    {
                        orddId: 10,
                        netGoodQty: 50,
                        totalReceivedQty: 50,
                        openRejectQty: 0,
                    },
                ],
                sourceSystem: 'AS400_ITH',
                latestDocNo: 'INV-001',
                actorEmpNo: '08035',
            })
            .expect(200);

        expect(res.body.data.ordId).toBe(1001);
        expect(
            mockPoFulfillmentService.syncReceivedQuantities,
        ).toHaveBeenCalledWith(
            '1001',
            expect.objectContaining({
                sourceSystem: 'AS400_ITH',
                latestDocNo: 'INV-001',
                actorEmpNo: '08035',
            }),
            expect.any(String),
        );
    });

    it('should accept POST /api/v1/internal/orders/:id/close and /reopen with valid API key', async () => {
        mockPoFulfillmentService.closeOrder.mockResolvedValue({
            ordId: 1001,
            poNo: 'AMEC26000001',
            status: OrderStatus.CLOSED,
            isClosed: true,
        });
        mockPoFulfillmentService.reopenOrder.mockResolvedValue({
            ordId: 1001,
            poNo: 'AMEC26000001',
            status: OrderStatus.PARTIAL_SHIPPED,
            isClosed: false,
        });

        const closeRes = await request(app.getHttpServer())
            .post('/api/v1/internal/orders/1001/close')
            .set('x-internal-api-key', TEST_API_KEY)
            .send({ sourceSystem: 'AS400_ITH', latestDocNo: 'INV-002' })
            .expect(200);
        expect(closeRes.body.data.status).toBe(OrderStatus.CLOSED);

        const reopenRes = await request(app.getHttpServer())
            .post('/api/v1/internal/orders/1001/reopen')
            .set('x-internal-api-key', TEST_API_KEY)
            .send({ sourceSystem: 'AS400_ITH', reason: 'Reverse Tx' })
            .expect(200);
        expect(reopenRes.body.data.status).toBe(OrderStatus.PARTIAL_SHIPPED);
    });

    it('should protect and validate POST /api/v1/internal/orders/:id/debit-note-adjust', async () => {
        // Missing API key -> 401
        await request(app.getHttpServer())
            .post('/api/v1/internal/orders/1001/debit-note-adjust')
            .send({
                dbnNo: 'DBN-26-0001',
                items: [{ orddId: 10, reduceQty: 10 }],
            })
            .expect(401);

        // Invalid reduceQty (<= 0) -> 400
        await request(app.getHttpServer())
            .post('/api/v1/internal/orders/1001/debit-note-adjust')
            .set('x-internal-api-key', TEST_API_KEY)
            .send({
                dbnNo: 'DBN-26-0001',
                items: [{ orddId: 10, reduceQty: 0 }],
            })
            .expect(400);

        mockPoFulfillmentService.adjustQuantityByDebitNote.mockResolvedValue({
            ordId: 1001,
            poNo: 'AMEC26000001',
            dbnNo: 'DBN-26-0001',
            totalAmount: 14000,
            alreadyAdjusted: false,
            allActiveLinesFulfilled: true,
        });

        const res = await request(app.getHttpServer())
            .post('/api/v1/internal/orders/1001/debit-note-adjust')
            .set('x-internal-api-key', TEST_API_KEY)
            .send({
                dbnNo: 'DBN-26-0001',
                wfFormKey: '29-090601-26-2026-1',
                sclNo: 'SCL-26-0001',
                actorEmpNo: '08035',
                items: [{ orddId: 10, reduceQty: 10 }],
            })
            .expect(200);

        expect(res.body.data.totalAmount).toBe(14000);
        expect(
            mockPoFulfillmentService.adjustQuantityByDebitNote,
        ).toHaveBeenCalledWith(
            '1001',
            expect.objectContaining({
                dbnNo: 'DBN-26-0001',
                wfFormKey: '29-090601-26-2026-1',
                sclNo: 'SCL-26-0001',
                actorEmpNo: '08035',
            }),
            expect.any(String),
        );
    });
});
