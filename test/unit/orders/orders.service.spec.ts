import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OrdersService } from '../../../src/orders/orders.service.js';
import { OrderStatus } from '../../../src/orders/dto/order-status.enum.js';
import { Orders } from '../../../src/entities/table/orders.entity.js';
import { Users } from '../../../src/entities/table/users.entity.js';

function makeOrder(overrides: Partial<Orders> = {}): Orders {
    return {
        ORD_ID: 101,
        PARENT_ORD_ID: null,
        ORD_PONO: 'PO-2026-0001',
        ORD_REVISION: 0,
        ORD_DOCREV: 1,
        ORD_TYPE: 1,
        ORD_PODATE: new Date('2026-12-20T00:00:00Z'),
        ORD_REFNO: 'REF-001',
        ORD_SHIPTO: 'Amata Plant 2',
        ORD_SHIPBY: 'TRUCK',
        ORD_CURRENCY: 'THB',
        ORD_PAYMENT: '30 DAYS',
        ORD_TRADE: 'FOB',
        VENDORCODE: 'V001',
        VENDOR: 10,
        ADDR: 1,
        BUYERCODE: 'B01',
        BUYER: 'Buyer A',
        ORD_AMOUNT: 50000,
        ORD_STATUS: OrderStatus.ISSUED,
        ORD_BUYERCOMMENT: null,
        ORD_VENDORCOMMENT: null,
        ORD_CLOSED: 0,
        ORD_LATEST: 1,
        ORD_LASTUPDATE: new Date('2026-12-20T00:00:00Z'),
        FIRST_READ_AT: null,
        FIRST_READ_BY: null,
        ACKNOWLEDGED_AT: null,
        ACKNOWLEDGED_BY: null,
        WF_NFRMNO: null,
        WF_VORGNO: null,
        WF_CYEAR: null,
        WF_CYEAR2: null,
        WF_NRUNNO: null,
        APPROVED_AT: null,
        APPROVED_BY: null,
        CLOSED_AT: null,
        CLOSED_BY: null,
        details: [
            {
                ORDD_ID: 1001,
                ORD_ID: 101,
                ORDD_LINE: 1,
                ORDD_ITEM: 'PART-001',
                ORDD_ITEMCODE: 'PART-001',
                ORDD_DESCRIPTION: 'Steel Bracket',
                ORDD_EXTRADESC: null,
                ORDD_DRAWING: 'DWG-A100-R1',
                ORDD_BOI: null,
                ORDD_QTY: 100,
                ORDD_SHIPPED_QTY: 0,
                ORDD_RECEIVED_QTY: 0,
                ORDD_UNIT: 'PCS',
                ORDD_PRICE: 500,
                ORDD_DUEDATE: new Date('2026-12-31T00:00:00Z'),
                ORDD_STATUS: 1,
                ORDD_CANCEL: 0,
                ORDD_BUYERCOMMENT: null,
                ORDD_VENDORCOMMENT: null,
                shipmentSchedules: [],
            } as any,
        ],
        ...overrides,
    };
}

function makeVendorUser(vendorId = 10): Users {
    return {
        USR_ID: 77,
        USR_LOGIN: 'supplier01',
        USR_NAME: 'Supplier Manager',
        USR_EMAIL: 'supplier01@example.com',
        GROUPS: 16,
        VENDORS: vendorId,
        USR_STATUS: 1,
    } as Users;
}

function makeInternalUser(): Users {
    return {
        USR_ID: 1,
        USR_LOGIN: 'buyer01',
        USR_NAME: 'AMEC Buyer',
        USR_EMAIL: 'buyer@amec.co.th',
        GROUPS: 1,
        VENDORS: null,
        USR_STATUS: 1,
    } as Users;
}

function createMockQb(countResult = 0, listResult: any[] = []) {
    const qb: any = {
        leftJoinAndSelect: vi.fn().mockReturnThis(),
        innerJoin: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        andWhere: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockReturnThis(),
        addOrderBy: vi.fn().mockReturnThis(),
        skip: vi.fn().mockReturnThis(),
        take: vi.fn().mockReturnThis(),
        getCount: vi.fn().mockResolvedValue(countResult),
        getManyAndCount: vi.fn().mockResolvedValue([listResult, listResult.length]),
    };
    return qb;
}

describe('OrdersService (Phase 1 Orders Lifecycle, ASN, Attachments & IDOR)', () => {
    let service: OrdersService;
    let mockRepo: any;

    beforeEach(() => {
        mockRepo = {
            ordersRepo: {
                save: vi.fn().mockImplementation(async (o) => o),
                createQueryBuilder: vi.fn(),
            },
            ordersDetailRepo: {
                save: vi.fn().mockImplementation(async (d) => d),
            },
            scheduleRepo: {
                save: vi.fn().mockImplementation(async (s) => s),
                createQueryBuilder: vi.fn(),
            },
            asnRepo: {
                save: vi.fn().mockImplementation(async (a) => a),
            },
            asnItemRepo: {
                save: vi.fn().mockImplementation(async (i) => i),
            },
            findOrderByIdOrPoNo: vi.fn(),
            findAsnsByPoId: vi.fn().mockResolvedValue([]),
            findAsnsPaginated: vi.fn(),
            findAsnByNo: vi.fn(),
            findAuditLogsByPoId: vi.fn().mockResolvedValue([]),
            saveAuditLog: vi.fn().mockResolvedValue({}),
        };

        service = new OrdersService(mockRepo);
    });

    describe('Vendor / Tenant IDOR isolation', () => {
        it('blocks vendor user from viewing another vendor PO in findOne', async () => {
            mockRepo.findOrderByIdOrPoNo.mockResolvedValue(
                makeOrder({ ORD_ID: 202, VENDOR: 99 }),
            );

            await expect(
                service.findOne(202, makeVendorUser(10)),
            ).rejects.toThrow(ForbiddenException);
        });

        it('allows internal buyer (VENDORS = null) to view any PO', async () => {
            mockRepo.findOrderByIdOrPoNo.mockResolvedValue(
                makeOrder({ ORD_ID: 202, VENDOR: 99 }),
            );

            const res = await service.findOne(202, makeInternalUser());
            expect(res.id).toBe(202);
            expect(res.poNo).toBe('PO-2026-0001');
        });

        it('scopes KPIs by vendorId for vendor users', async () => {
            const ordQb = createMockQb(3);
            const schedQb = createMockQb(2);
            mockRepo.ordersRepo.createQueryBuilder.mockReturnValue(ordQb);
            mockRepo.scheduleRepo.createQueryBuilder.mockReturnValue(schedQb);

            const kpis = await service.getKpis(makeVendorUser(10));

            expect(kpis).toEqual({
                pendingAcknowledgment: 3,
                inProduction: 3,
                pendingAsnDispatch: 2,
                urgentActionRequired: 3,
            });
            expect(ordQb.andWhere).toHaveBeenCalledWith('o.VENDOR = :vendorId', {
                vendorId: 10,
            });
            expect(schedQb.andWhere).toHaveBeenCalledWith(
                'o.VENDOR = :vendorId',
                { vendorId: 10 },
            );
        });

        it('forces server-side vendorId in search() and ignores client-supplied VENDOR', async () => {
            const ordQb = createMockQb(0, [makeOrder({ VENDOR: 10 })]);
            mockRepo.ordersRepo.createQueryBuilder.mockReturnValue(ordQb);

            const res = await service.search(
                { VENDOR: 999, page: 1, limit: 10 } as any,
                makeVendorUser(10),
            );

            expect(res.data).toHaveLength(1);
            expect(ordQb.andWhere).toHaveBeenCalledWith(
                'ord.VENDOR = :vendorId',
                { vendorId: 10 },
            );
            // Must not filter by spoofed VENDOR 999
            const calls = ordQb.andWhere.mock.calls;
            expect(
                calls.some(
                    ([, params]: [string, any]) =>
                        params && Object.values(params).includes(999),
                ),
            ).toBe(false);
        });
    });

    describe('bulkAcknowledgeOrders', () => {
        it('acknowledges valid POs, skips already acknowledged, and rejects cross-vendor or closed POs', async () => {
            const po1 = makeOrder({
                ORD_ID: 101,
                ORD_PONO: 'PO-001',
                VENDOR: 10,
                ORD_STATUS: OrderStatus.ISSUED,
            });
            const po2 = makeOrder({
                ORD_ID: 102,
                ORD_PONO: 'PO-002',
                VENDOR: 10,
                ORD_STATUS: OrderStatus.ACKNOWLEDGED,
                ACKNOWLEDGED_AT: new Date('2026-12-21T00:00:00Z'),
            });
            const poOtherVendor = makeOrder({
                ORD_ID: 103,
                ORD_PONO: 'PO-003',
                VENDOR: 99,
                ORD_STATUS: OrderStatus.ISSUED,
            });
            const poClosed = makeOrder({
                ORD_ID: 104,
                ORD_PONO: 'PO-004',
                VENDOR: 10,
                ORD_STATUS: OrderStatus.CLOSED,
            });

            mockRepo.findOrderByIdOrPoNo.mockImplementation(async (id: any) => {
                const map: Record<number, Orders> = {
                    101: po1,
                    102: po2,
                    103: poOtherVendor,
                    104: poClosed,
                };
                return map[Number(id)] ?? null;
            });

            const res = await service.bulkAcknowledgeOrders(
                {
                    orderIds: [101, 102, 103, 104, 999],
                    signerName: 'Somchai',
                    signerPosition: 'Sales Director',
                    vendorComment: 'Confirmed',
                },
                makeVendorUser(10),
                '10.0.0.5',
                '#SESS-1',
            );

            expect(res.totalRequested).toBe(5);
            expect(res.acknowledgedCount).toBe(1);
            expect(res.alreadyAcknowledgedCount).toBe(1);
            expect(res.failedCount).toBe(3);

            expect(po1.ORD_STATUS).toBe(OrderStatus.ACKNOWLEDGED);
            expect(po1.ORD_VENDORCOMMENT).toBe('Confirmed');
            expect(mockRepo.ordersRepo.save).toHaveBeenCalledTimes(1);
            expect(mockRepo.saveAuditLog).toHaveBeenCalledTimes(1);
            expect(mockRepo.saveAuditLog).toHaveBeenCalledWith(
                expect.objectContaining({
                    PO_ID: 101,
                    ACTION_CODE: 'PO_BULK_ACKNOWLEDGE',
                    ACTOR_NAME: 'Somchai',
                    IP_ADDRESS: '10.0.0.5',
                }),
            );
        });
    });

    describe('listAsns', () => {
        it('returns paginated ASNs scoped to the authenticated vendor', async () => {
            const ord = makeOrder({ ORD_ID: 101, ORD_PONO: 'PO-2026-0001' });
            mockRepo.findAsnsPaginated.mockResolvedValue({
                asns: [
                    {
                        ASN_ID: 55,
                        ASN_NO: 'ASN-2026-1234',
                        PO_ID: 101,
                        BARCODE_TOKEN: 'AMEC-ASN-20261234-701234',
                        CARRIER_NAME: 'Kerry Logistics',
                        TRUCK_PLATE_NO: '70-1234',
                        DRIVER_NAME: 'Driver A',
                        DRIVER_PHONE: '0812345678',
                        DISPATCH_TIME: new Date('2026-12-28T08:00:00Z'),
                        ESTIMATED_ARRIVAL_TIME: new Date('2026-12-28T14:00:00Z'),
                        ACTUAL_ARRIVAL_TIME: null,
                        RECEIVING_DOCK: 'Gate B Dock',
                        STATUS: 'CREATED',
                        RECEIVE_TIME: null,
                        CREATED_AT: new Date('2026-12-28T07:00:00Z'),
                        items: [
                            {
                                ID: 1,
                                PO_ITEM_ID: 1001,
                                SHIPMENT_SCHEDULE_ID: null,
                                DISPATCH_QTY: 50,
                                RECEIVED_QTY: 0,
                                REJECTED_QTY: 0,
                                LOT_BATCH_NO: 'LOT-01',
                                PACKAGE_CRATE_NO: 'CR-01',
                                QA_STATUS: 'PENDING',
                            },
                        ],
                    },
                ],
                ordersById: new Map([[101, ord]]),
                total: 1,
            });

            const res = await service.listAsns(
                { status: 'CREATED', page: 1, limit: 20 },
                makeVendorUser(10),
            );

            expect(mockRepo.findAsnsPaginated).toHaveBeenCalledWith(
                expect.objectContaining({
                    vendorId: 10,
                    status: 'CREATED',
                    page: 1,
                    limit: 20,
                }),
            );
            expect(res.data).toHaveLength(1);
            expect(res.data[0].asnNo).toBe('ASN-2026-1234');
            expect(res.data[0].poNo).toBe('PO-2026-0001');
            expect(res.pagination.total).toBe(1);
        });
    });

    describe('attachments & bundle download', () => {
        it('lists PO PDF, EDI, ASN delivery slips, drawings, and bundle link', async () => {
            mockRepo.findOrderByIdOrPoNo.mockResolvedValue(makeOrder());
            mockRepo.findAsnsByPoId.mockResolvedValue([
                {
                    ASN_ID: 55,
                    ASN_NO: 'ASN-2026-1234',
                    PO_ID: 101,
                    BARCODE_TOKEN: 'TOK-1',
                    CARRIER_NAME: 'DHL',
                    TRUCK_PLATE_NO: '1AB-234',
                    DRIVER_NAME: 'Driver',
                    DRIVER_PHONE: '0800000000',
                    DISPATCH_TIME: new Date('2026-12-28T08:00:00Z'),
                    ESTIMATED_ARRIVAL_TIME: new Date('2026-12-28T12:00:00Z'),
                    RECEIVING_DOCK: 'Gate B Dock',
                    STATUS: 'CREATED',
                    CREATED_AT: new Date('2026-12-28T07:00:00Z'),
                    items: [],
                },
            ]);

            const res = await service.getAttachments(101, makeVendorUser(10));

            expect(res.poNo).toBe('PO-2026-0001');
            expect(res.bundle.fileName).toBe('PO_PO-2026-0001_Bundle.zip');
            expect(res.bundle.downloadUrl).toBe(
                '/api/v1/orders/101/attachments/bundle',
            );
            expect(res.attachments.map((a) => a.category)).toEqual([
                'PO_DOCUMENT',
                'EDI',
                'ASN_DELIVERY_SLIP',
                'DRAWING_REF',
            ]);
        });

        it('generates valid ZIP bundle and writes audit log with user/vendor/ip/timestamp', async () => {
            mockRepo.findOrderByIdOrPoNo.mockResolvedValue(makeOrder());
            mockRepo.findAsnsByPoId.mockResolvedValue([]);

            const { buffer, fileName } =
                await service.downloadAttachmentsBundle(
                    101,
                    makeVendorUser(10),
                    '203.0.113.10',
                    '#SESS-ZIP',
                );

            expect(fileName).toBe('PO_PO-2026-0001_Bundle.zip');
            // PKZIP local header magic bytes: 50 4B 03 04
            expect(buffer.subarray(0, 4).toString('hex')).toBe('504b0304');
            expect(mockRepo.saveAuditLog).toHaveBeenCalledWith(
                expect.objectContaining({
                    PO_ID: 101,
                    ACTION_CODE: 'PO_BUNDLE_DOWNLOADED',
                    IP_ADDRESS: '203.0.113.10',
                    SESSION_ID: '#SESS-ZIP',
                }),
            );
        });

        it('throws NotFoundException when order does not exist', async () => {
            mockRepo.findOrderByIdOrPoNo.mockResolvedValue(null);

            await expect(
                service.getAttachments(9999, makeVendorUser(10)),
            ).rejects.toThrow(NotFoundException);
        });
    });

    describe('exportPoPdf with audit log', () => {
        it('returns PDF buffer and writes PO_PDF_DOWNLOADED audit log', async () => {
            mockRepo.findOrderByIdOrPoNo.mockResolvedValue(makeOrder());

            const { buffer, fileName } = await service.exportPoPdf(
                101,
                makeVendorUser(10),
                '198.51.100.2',
                '#SESS-PDF',
            );

            expect(fileName).toBe('PO_PO-2026-0001.pdf');
            expect(buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');
            expect(mockRepo.saveAuditLog).toHaveBeenCalledWith(
                expect.objectContaining({
                    PO_ID: 101,
                    ACTION_CODE: 'PO_PDF_DOWNLOADED',
                    IP_ADDRESS: '198.51.100.2',
                    SESSION_ID: '#SESS-PDF',
                }),
            );
        });
    });
});
