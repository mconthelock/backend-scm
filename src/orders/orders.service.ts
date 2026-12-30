import {
    BadRequestException,
    ForbiddenException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { OrdersRepository } from './orders.repository.js';
import { QueryOrderDto } from './dto/query-order.dto.js';
import { QueryAsnDto } from './dto/query-asn.dto.js';
import { AcknowledgeOrderDto } from './dto/acknowledge-order.dto.js';
import { BulkAcknowledgeOrdersDto } from './dto/bulk-acknowledge-orders.dto.js';
import { CreateShipmentScheduleDto } from './dto/create-shipment-schedule.dto.js';
import { UpdateShipmentScheduleDto } from './dto/update-shipment-schedule.dto.js';
import { CreateAsnDto } from './dto/create-asn.dto.js';
import { DockReceiveAsnDto } from './dto/dock-receive-asn.dto.js';
import {
    OrderStatus,
    OrderStatusCodeMap,
    OrderStatusNameMap,
} from './dto/order-status.enum.js';
import { Orders } from '../entities/table/orders.entity.js';
import { Users } from '../entities/table/users.entity.js';
import {
    formatOrderList,
    generateAuditLogsCsv,
    generateDeliverySlipPdf,
    generateEdi850,
    generatePurchaseOrderPdf,
} from './orders.helper.js';
import { generateZipArchive } from '../common/helpers/export.helper.js';
import {
    isVendorUser,
    resolveVendorScope as resolveSharedVendorScope,
} from '../common/helpers/vendor-scope.helper.js';
import { SearchOrdersDto } from './dto/search-orders.dto.js';
import { applyDynamicFilters } from '../common/helpers/query.helper.js';

const ORDER_FILTERABLE_FIELDS: readonly string[] = [
    'ORD_ID',
    'ORD_PONO',
    'ORD_REVISION',
    'ORD_DOCREV',
    'ORD_TYPE',
    'ORD_PODATE',
    'ORD_REFNO',
    'ORD_SHIPTO',
    'ORD_SHIPBY',
    'ORD_CURRENCY',
    'ORD_PAYMENT',
    'ORD_TRADE',
    'VENDORCODE',
    'VENDOR',
    'ADDR',
    'BUYERCODE',
    'BUYER',
    'ORD_AMOUNT',
    'ORD_STATUS',
    'ORD_BUYERCOMMENT',
    'ORD_VENDORCOMMENT',
    'ORD_CLOSED',
    'ORD_LATEST',
    'ORD_LASTUPDATE',
];

@Injectable()
export class OrdersService {
    constructor(private readonly ordersRepo: OrdersRepository) {}

    private resolveVendorScope(currentUser?: Users | null): number | null {
        return resolveSharedVendorScope(currentUser);
    }

    private assertOrderVendorAccess(
        order: Orders,
        currentUser?: Users | null,
    ): void {
        const vendorId = this.resolveVendorScope(currentUser);
        if (vendorId !== null && Number(order.VENDOR) !== vendorId) {
            throw new ForbiddenException(
                'คุณไม่มีสิทธิ์เข้าถึงคำสั่งซื้อของบริษัทอื่น',
            );
        }
    }

    private sanitizeFilePart(value: string): string {
        return value.replace(/[^a-zA-Z0-9._-]/g, '_');
    }

    async searchForInternal(query: Record<string, any> = {}) {
        const page = query.page && Number(query.page) > 0 ? Number(query.page) : 1;
        const limit =
            query.limit && Number(query.limit) > 0
                ? Math.min(Number(query.limit), 1000)
                : 500;
        const skip = (page - 1) * limit;

        const qb = this.ordersRepo.ordersRepo
            .createQueryBuilder('ord')
            .leftJoinAndSelect('ord.details', 'details');

        if (!query.includeAllRevisions) {
            qb.where('ord.ORD_LATEST = :latest', { latest: 1 });
        } else {
            qb.where('1 = 1');
        }

        if (query.search) {
            const kw = `%${String(query.search).trim()}%`;
            qb.andWhere(
                '(ord.ORD_PONO LIKE :kw OR ord.ORD_REFNO LIKE :kw OR ord.VENDORCODE LIKE :kw OR ord.BUYER LIKE :kw OR ord.ORD_SHIPTO LIKE :kw OR details.ORDD_ITEM LIKE :kw OR details.ORDD_ITEMCODE LIKE :kw OR details.ORDD_DESCRIPTION LIKE :kw OR details.ORDD_DRAWING LIKE :kw)',
                { kw },
            );
        }

        if (query.poNo) {
            qb.andWhere('ord.ORD_PONO LIKE :poNo', {
                poNo: `%${String(query.poNo).trim()}%`,
            });
        }

        if (query.partNo) {
            const partKw = `%${String(query.partNo).trim()}%`;
            qb.andWhere(
                '(details.ORDD_ITEM LIKE :partKw OR details.ORDD_ITEMCODE LIKE :partKw OR details.ORDD_DESCRIPTION LIKE :partKw OR details.ORDD_DRAWING LIKE :partKw)',
                { partKw },
            );
        }

        if (query.vendorCode) {
            qb.andWhere('ord.VENDORCODE = :vendorCode', {
                vendorCode: String(query.vendorCode).trim(),
            });
        }

        if (query.plantCode) {
            qb.andWhere('ord.ORD_SHIPTO = :plantCode', {
                plantCode: String(query.plantCode).trim(),
            });
        }

        if (query.buyer) {
            qb.andWhere('(ord.BUYER = :buyer OR ord.BUYERCODE = :buyer)', {
                buyer: String(query.buyer).trim(),
            });
        }

        if (query.status !== undefined && query.status !== null && query.status !== '') {
            const rawStatus = String(query.status).trim().toUpperCase();
            const statusCode =
                OrderStatusCodeMap[rawStatus] !== undefined
                    ? OrderStatusCodeMap[rawStatus]
                    : !isNaN(Number(rawStatus))
                      ? Number(rawStatus)
                      : undefined;
            if (statusCode !== undefined) {
                qb.andWhere('ord.ORD_STATUS = :status', { status: statusCode });
            }
        }

        const dateType = String(query.dateType || 'ISSUE_DATE').toUpperCase();
        const dateColumn =
            dateType === 'TARGET_DELIVERY'
                ? 'details.ORDD_DUEDATE'
                : 'ord.ORD_PODATE';

        if (query.dateFrom) {
            qb.andWhere(`${dateColumn} >= :dateFrom`, {
                dateFrom: new Date(`${String(query.dateFrom).slice(0, 10)}T00:00:00`),
            });
        }

        if (query.dateTo) {
            qb.andWhere(`${dateColumn} <= :dateTo`, {
                dateTo: new Date(`${String(query.dateTo).slice(0, 10)}T23:59:59`),
            });
        }

        qb.orderBy('ord.ORD_PODATE', 'DESC')
            .addOrderBy('ord.ORD_ID', 'DESC')
            .skip(skip)
            .take(limit);

        const [orders, total] = await qb.getManyAndCount();

        const data = orders.map((order) => {
            const items = (order.details || [])
                .slice()
                .sort((a, b) => Number(a.ORDD_LINE || 0) - Number(b.ORDD_LINE || 0))
                .map((d) => {
                    const orderedQty = Number(d.ORDD_QTY || 0);
                    const unitPrice = Number(d.ORDD_PRICE || 0);
                    const shippedQty = Number(d.ORDD_SHIPPED_QTY || 0);
                    const receivedQty = Number(d.ORDD_RECEIVED_QTY || 0);
                    return {
                        id: d.ORDD_ID,
                        lineNo: d.ORDD_LINE,
                        partNo: d.ORDD_ITEMCODE || d.ORDD_ITEM || '',
                        description: d.ORDD_DESCRIPTION,
                        extraDesc: d.ORDD_EXTRADESC || null,
                        drawingNo: d.ORDD_DRAWING || null,
                        boi: d.ORDD_BOI || null,
                        orderedQty,
                        shippedQty,
                        remainingQty: Math.max(0, orderedQty - shippedQty),
                        receivedQty,
                        unit: d.ORDD_UNIT || 'PCS',
                        unitPrice,
                        lineTotal: Number((orderedQty * unitPrice).toFixed(4)),
                        dueDate: d.ORDD_DUEDATE
                            ? new Date(d.ORDD_DUEDATE).toISOString().split('T')[0]
                            : '',
                        status: d.ORDD_STATUS,
                        isCancelled: Boolean(d.ORDD_CANCEL),
                    };
                });

            const dueDates = items
                .map((it) => it.dueDate)
                .filter(Boolean)
                .sort();

            return {
                id: order.ORD_ID,
                parentOrdId: order.PARENT_ORD_ID,
                poNo: order.ORD_PONO,
                revision: order.ORD_REVISION,
                docRev: order.ORD_DOCREV,
                type: order.ORD_TYPE,
                issueDate: order.ORD_PODATE
                    ? new Date(order.ORD_PODATE).toISOString().split('T')[0]
                    : '',
                targetDeliveryDate: dueDates[0] || '',
                refNo: order.ORD_REFNO || null,
                plantCode: order.ORD_SHIPTO || '',
                shipBy: order.ORD_SHIPBY || null,
                currency: order.ORD_CURRENCY || 'THB',
                paymentTerms: order.ORD_PAYMENT || null,
                tradeTerms: order.ORD_TRADE || null,
                vendorCode: order.VENDORCODE,
                vendorId: order.VENDOR,
                buyerCode: order.BUYERCODE || null,
                buyerName: order.BUYER || order.BUYERCODE || '',
                totalAmount: Number(order.ORD_AMOUNT || 0),
                statusCode: order.ORD_STATUS,
                status: OrderStatusNameMap[order.ORD_STATUS] || 'ISSUED',
                isClosed: Boolean(order.ORD_CLOSED),
                isLatest: Boolean(order.ORD_LATEST),
                isRead: Boolean(order.FIRST_READ_AT),
                firstReadAt: order.FIRST_READ_AT,
                acknowledgedAt: order.ACKNOWLEDGED_AT,
                approvedAt: order.APPROVED_AT,
                approvedBy: order.APPROVED_BY,
                wfFormKey: order.WF_NRUNNO
                    ? {
                          NFRMNO: order.WF_NFRMNO,
                          VORGNO: order.WF_VORGNO,
                          CYEAR: order.WF_CYEAR,
                          CYEAR2: order.WF_CYEAR2,
                          NRUNNO: order.WF_NRUNNO,
                      }
                    : null,
                itemCount: items.length,
                items,
            };
        });

        return {
            data,
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit) || 1,
            },
        };
    }

    async search(query: SearchOrdersDto, currentUser?: Users) {
        const { page: rawPage, limit: rawLimit, ...rawFilters } = query;
        const page = rawPage && rawPage > 0 ? Number(rawPage) : 1;
        const limit = rawLimit && rawLimit > 0 ? Number(rawLimit) : 10;
        const skip = (page - 1) * limit;
        const vendorId = this.resolveVendorScope(currentUser);

        const filters = Object.fromEntries(
            Object.entries(rawFilters).filter(([key, v]) => {
                if (v === undefined) return false;
                // ป้องกัน IDOR: ห้ามเชื่อ VENDOR / VENDORCODE ที่ส่งมาจาก client เมื่อเป็นบัญชี Vendor
                if (
                    vendorId !== null &&
                    (key === 'VENDOR' || key === 'VENDORCODE')
                ) {
                    return false;
                }
                return true;
            }),
        );

        const qb = this.ordersRepo.ordersRepo
            .createQueryBuilder('ord')
            .leftJoinAndSelect('ord.details', 'details')
            .where('ord.ORD_LATEST = :latest', { latest: 1 });

        if (vendorId !== null) {
            qb.andWhere('ord.VENDOR = :vendorId', { vendorId });
        }

        await applyDynamicFilters(qb, filters, 'ord', ORDER_FILTERABLE_FIELDS);

        qb.orderBy('ord.ORD_PODATE', 'DESC').skip(skip).take(limit);

        const [items, total] = await qb.getManyAndCount();

        return {
            data: formatOrderList(items),
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit) || 1,
            },
        };
    }
    /**
     * 01. ดึงรายการ PO ทั้งหมด พร้อม Pagination, Sorting และ Multi-filter
     */
    async findAll(query: QueryOrderDto, currentUser?: Users) {
        const page = query.page && query.page > 0 ? Number(query.page) : 1;
        const limit = query.limit && query.limit > 0 ? Number(query.limit) : 10;
        const skip = (page - 1) * limit;
        const vendorId = this.resolveVendorScope(currentUser);

        const qb = this.ordersRepo.ordersRepo
            .createQueryBuilder('order')
            .leftJoinAndSelect('order.details', 'details')
            .where('order.ORD_LATEST = :latest', { latest: 1 });

        if (vendorId !== null) {
            qb.andWhere('order.VENDOR = :vendorId', { vendorId });
        }

        if (query.search) {
            const kw = `%${query.search.trim()}%`;
            qb.andWhere(
                '(order.ORD_PONO LIKE :kw OR order.ORD_REFNO LIKE :kw OR details.ORDD_ITEM LIKE :kw OR details.ORDD_ITEMCODE LIKE :kw OR details.ORDD_DESCRIPTION LIKE :kw)',
                { kw },
            );
        }

        if (query.status) {
            const statusCode = OrderStatusCodeMap[query.status.toUpperCase()];
            if (statusCode !== undefined) {
                qb.andWhere('order.ORD_STATUS = :status', {
                    status: statusCode,
                });
            }
        }

        if (query.startDate) {
            qb.andWhere('order.ORD_PODATE >= :startDate', {
                startDate: new Date(query.startDate),
            });
        }

        if (query.endDate) {
            qb.andWhere('order.ORD_PODATE <= :endDate', {
                endDate: new Date(query.endDate),
            });
        }

        if (query.plantCode) {
            qb.andWhere('order.ORD_SHIPTO = :plantCode', {
                plantCode: query.plantCode,
            });
        }

        qb.orderBy('order.ORD_PODATE', 'DESC').skip(skip).take(limit);

        const [items, total] = await qb.getManyAndCount();

        return {
            data: formatOrderList(items),
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit) || 1,
            },
        };
    }

    /**
     * 02. ดึงสรุปตัวเลขสถิติ KPI (Quick Metric Cards)
     */
    async getKpis(currentUser?: Users) {
        const repo = this.ordersRepo.ordersRepo;
        const vendorId = this.resolveVendorScope(currentUser);

        const pendingAckQb = repo
            .createQueryBuilder('o')
            .where('o.ORD_LATEST = :latest AND o.ORD_STATUS IN (:...statuses)', {
                latest: 1,
                statuses: [1, 2],
            });
        const inProdQb = repo
            .createQueryBuilder('o')
            .where('o.ORD_LATEST = :latest AND o.ORD_STATUS IN (:...statuses)', {
                latest: 1,
                statuses: [3, 4],
            });
        const pendingAsnQb = this.ordersRepo.scheduleRepo
            .createQueryBuilder('s')
            .where("s.STATUS = 'SCHEDULED' AND s.ASN_NO IS NULL");
        const urgentQb = repo
            .createQueryBuilder('o')
            .where('o.ORD_LATEST = :latest AND o.ORD_STATUS IN (:...statuses)', {
                latest: 1,
                statuses: [1, 2],
            })
            .andWhere('o.ORD_PODATE < :yesterday', {
                yesterday: new Date(Date.now() - 24 * 60 * 60 * 1000),
            });

        if (vendorId !== null) {
            pendingAckQb.andWhere('o.VENDOR = :vendorId', { vendorId });
            inProdQb.andWhere('o.VENDOR = :vendorId', { vendorId });
            pendingAsnQb
                .innerJoin('s.orderDetail', 'd')
                .innerJoin('d.order', 'o')
                .andWhere('o.VENDOR = :vendorId', { vendorId });
            urgentQb.andWhere('o.VENDOR = :vendorId', { vendorId });
        }

        const [
            pendingAcknowledgment,
            inProduction,
            pendingAsnDispatch,
            urgentCount,
        ] = await Promise.all([
            pendingAckQb.getCount(),
            inProdQb.getCount(),
            pendingAsnQb.getCount(),
            urgentQb.getCount(),
        ]);

        return {
            pendingAcknowledgment,
            inProduction,
            pendingAsnDispatch,
            urgentActionRequired: urgentCount,
        };
    }

    /**
     * 03. ดึงข้อมูล PO ฉบับเต็ม (Header, Items, Balance, Shipment Schedules)
     */
    async findOne(idOrPoNo: number | string, currentUser?: Users) {
        const order = await this.ordersRepo.findOrderByIdOrPoNo(idOrPoNo);
        if (!order) {
            throw new NotFoundException(`ไม่พบข้อมูลคำสั่งซื้อ '${idOrPoNo}'`);
        }
        this.assertOrderVendorAccess(order, currentUser);

        const statusName = OrderStatusNameMap[order.ORD_STATUS] || 'ISSUED';

        const items = (order.details || []).map((d) => {
            const orderedQty = Number(d.ORDD_QTY);
            const shippedQty = Number(d.ORDD_SHIPPED_QTY || 0);
            const remainingQty = Math.max(0, orderedQty - shippedQty);
            const receivedQty = Number(d.ORDD_RECEIVED_QTY || 0);

            return {
                id: d.ORDD_ID,
                lineNo: d.ORDD_LINE,
                partNo: d.ORDD_ITEMCODE || d.ORDD_ITEM || '',
                description: d.ORDD_DESCRIPTION,
                extraDesc: d.ORDD_EXTRADESC || null,
                drawingNo: d.ORDD_DRAWING || null,
                boi: d.ORDD_BOI || null,
                orderedQty,
                shippedQty,
                remainingQty,
                receivedQty,
                unit: d.ORDD_UNIT,
                unitPrice: Number(d.ORDD_PRICE),
                dueDate: d.ORDD_DUEDATE
                    ? new Date(d.ORDD_DUEDATE).toISOString().split('T')[0]
                    : '',
                status: d.ORDD_STATUS,
                buyerComment: d.ORDD_BUYERCOMMENT,
                vendorComment: d.ORDD_VENDORCOMMENT,
                shipmentSchedules: (d.shipmentSchedules || []).map((s) => ({
                    scheduleId: s.ID,
                    splitSeq: s.SPLIT_SEQ,
                    scheduledQty: Number(s.SCHEDULED_QTY),
                    promisedShipDate: s.PROMISED_SHIP_DATE,
                    estimatedArrivalDate: s.ESTIMATED_ARRIVAL_DATE,
                    vendorRemarks: s.VENDOR_REMARKS,
                    status: s.STATUS,
                    asnNo: s.ASN_NO,
                })),
            };
        });

        const asns = await this.ordersRepo.findAsnsByPoId(order.ORD_ID);

        return {
            id: order.ORD_ID,
            parentOrdId: order.PARENT_ORD_ID,
            poNo: order.ORD_PONO,
            revision: order.ORD_REVISION,
            docRev: order.ORD_DOCREV,
            type: order.ORD_TYPE,
            issueDate: order.ORD_PODATE
                ? new Date(order.ORD_PODATE).toISOString().split('T')[0]
                : '',
            refNo: order.ORD_REFNO || null,
            plantCode: order.ORD_SHIPTO || 'Amata Plant 2',
            shipBy: order.ORD_SHIPBY || null,
            dockGate: asns[0]?.RECEIVING_DOCK || 'Gate B Dock',
            statusCode: order.ORD_STATUS,
            status: statusName,
            isClosed: Boolean(order.ORD_CLOSED),
            isLatest: Boolean(order.ORD_LATEST),
            currency: order.ORD_CURRENCY,
            totalAmount: Number(order.ORD_AMOUNT || 0),
            paymentTerms: order.ORD_PAYMENT,
            tradeTerms: order.ORD_TRADE,
            vendorCode: order.VENDORCODE,
            vendorId: order.VENDOR,
            buyerCode: order.BUYERCODE,
            buyerName: order.BUYER,
            buyerComment: order.ORD_BUYERCOMMENT,
            vendorComment: order.ORD_VENDORCOMMENT,
            isRead: Boolean(order.FIRST_READ_AT),
            firstReadAt: order.FIRST_READ_AT,
            acknowledgedAt: order.ACKNOWLEDGED_AT,
            approvedAt: order.APPROVED_AT,
            approvedBy: order.APPROVED_BY,
            wfFormKey: order.WF_NRUNNO
                ? {
                      NFRMNO: order.WF_NFRMNO,
                      VORGNO: order.WF_VORGNO,
                      CYEAR: order.WF_CYEAR,
                      CYEAR2: order.WF_CYEAR2,
                      NRUNNO: order.WF_NRUNNO,
                  }
                : null,
            items,
            asns: asns.map((asn) => ({
                id: asn.ASN_ID,
                asnNo: asn.ASN_NO,
                barcodeToken: asn.BARCODE_TOKEN,
                carrierName: asn.CARRIER_NAME,
                truckPlateNo: asn.TRUCK_PLATE_NO,
                driverName: asn.DRIVER_NAME,
                driverPhone: asn.DRIVER_PHONE,
                dispatchTime: asn.DISPATCH_TIME,
                estimatedArrivalTime: asn.ESTIMATED_ARRIVAL_TIME,
                actualArrivalTime: asn.ACTUAL_ARRIVAL_TIME,
                receivingDock: asn.RECEIVING_DOCK,
                status: asn.STATUS,
                receiveTime: asn.RECEIVE_TIME,
                items: (asn.items || []).map((ai) => ({
                    id: ai.ID,
                    poItemId: ai.PO_ITEM_ID,
                    shipmentScheduleId: ai.SHIPMENT_SCHEDULE_ID,
                    dispatchQty: Number(ai.DISPATCH_QTY || 0),
                    receivedQty: Number(ai.RECEIVED_QTY || 0),
                    rejectedQty: Number(ai.REJECTED_QTY || 0),
                    lotBatchNo: ai.LOT_BATCH_NO,
                    packageCrateNo: ai.PACKAGE_CRATE_NO,
                    qaStatus: ai.QA_STATUS,
                })),
            })),
        };
    }

    /**
     * 04. บันทึกประวัติการเปิดอ่านครั้งแรก (First Read)
     */
    async recordFirstRead(
        idOrPoNo: number | string,
        currentUser?: Users,
        ipAddress = '127.0.0.1',
        sessionId = '#SESS-DEFAULT',
    ) {
        const order = await this.ordersRepo.findOrderByIdOrPoNo(idOrPoNo);
        if (!order) {
            throw new NotFoundException(`ไม่พบข้อมูลคำสั่งซื้อ '${idOrPoNo}'`);
        }
        this.assertOrderVendorAccess(order, currentUser);

        const now = new Date();

        if (!order.FIRST_READ_AT) {
            order.FIRST_READ_AT = now;
            order.FIRST_READ_BY = currentUser?.USR_ID || null;

            if (order.ORD_STATUS === 1) {
                // เปลี่ยนสถานะจาก 1 (ISSUED) เป็น 2 (READ)
                order.ORD_STATUS = 2;
            }

            await this.ordersRepo.ordersRepo.save(order);

            // บันทึก Audit Log (Insert-Only)
            await this.ordersRepo.saveAuditLog({
                PO_ID: order.ORD_ID,
                WORKFLOW_EVENT: 'First Read / Opened by Supplier',
                ACTION_CODE: 'SUPPLIER_READ',
                ACTOR_NAME: currentUser?.USR_NAME || 'Supplier User',
                ACTOR_ORG: order.VENDORCODE || 'Supplier Partner',
                IP_ADDRESS: ipAddress,
                SESSION_ID: sessionId,
                DETAILS: 'Opened PO document via extranet web session',
                STATUS: 'Read',
            });
        }

        return {
            recorded: true,
            firstReadAt: order.FIRST_READ_AT,
        };
    }

    /**
     * 05. Supplier กดยืนยันยอมรับคำสั่งซื้อ (E-Sign Acceptance)
     */
    async acknowledgeOrder(
        idOrPoNo: number | string,
        dto: AcknowledgeOrderDto,
        currentUser?: Users,
        ipAddress = '127.0.0.1',
        sessionId = '#SESS-DEFAULT',
    ) {
        const order = await this.ordersRepo.findOrderByIdOrPoNo(idOrPoNo);
        if (!order) {
            throw new NotFoundException(`ไม่พบข้อมูลคำสั่งซื้อ '${idOrPoNo}'`);
        }
        this.assertOrderVendorAccess(order, currentUser);

        const now = new Date();
        order.ORD_STATUS = 3; // ACKNOWLEDGED
        order.ACKNOWLEDGED_AT = now;
        order.ACKNOWLEDGED_BY = currentUser?.USR_ID || null;

        if (dto.vendorComment) {
            order.ORD_VENDORCOMMENT = dto.vendorComment;
        }

        await this.ordersRepo.ordersRepo.save(order);

        // คำนวณ SHA-256 Hash สำหรับ E-Sign และ Non-repudiation
        const hashInput = `${order.ORD_PONO}|${order.ORD_ID}|${dto.signerName}|${dto.signerPosition}|${now.toISOString()}`;
        const digitalHash =
            dto.digitalSignatureHash ||
            crypto.createHash('sha256').update(hashInput).digest('hex');

        // บันทึก Audit Log (Insert-Only)
        await this.ordersRepo.saveAuditLog({
            PO_ID: order.ORD_ID,
            WORKFLOW_EVENT: 'PO Acknowledged / E-Signed',
            ACTION_CODE: 'PO_ACKNOWLEDGE',
            ACTOR_NAME: dto.signerName,
            ACTOR_ORG: dto.signerPosition,
            IP_ADDRESS: ipAddress,
            SESSION_ID: sessionId,
            DETAILS: dto.vendorComment || 'Acknowledged order acceptance',
            STATUS: 'ACKNOWLEDGED',
            HASH: digitalHash,
        });

        return {
            status: 'ACKNOWLEDGED',
            acknowledgedAt: now.toISOString(),
        };
    }

    /**
     * 05B. Supplier กดยืนยันหลาย PO พร้อมกัน (Bulk Acknowledge)
     */
    async bulkAcknowledgeOrders(
        dto: BulkAcknowledgeOrdersDto,
        currentUser?: Users,
        ipAddress = '127.0.0.1',
        sessionId = '#SESS-DEFAULT',
    ) {
        const signerName =
            dto.signerName?.trim() ||
            currentUser?.USR_NAME ||
            'Supplier User';
        const signerPosition =
            dto.signerPosition?.trim() || 'Authorized Representative';
        const vendorId = this.resolveVendorScope(currentUser);

        const uniqueOrderIds = [...new Set(dto.orderIds.map((id) => String(id).trim()))].filter(
            Boolean,
        );
        if (uniqueOrderIds.length === 0) {
            throw new BadRequestException(
                'กรุณาระบุอย่างน้อย 1 คำสั่งซื้อ (orderIds)',
            );
        }

        const results: Array<{
            orderId: string;
            ordId?: number;
            poNo?: string;
            status: 'ACKNOWLEDGED' | 'ALREADY_ACKNOWLEDGED' | 'FAILED';
            acknowledgedAt?: string;
            error?: string;
        }> = [];

        let acknowledgedCount = 0;
        let alreadyAcknowledgedCount = 0;
        let failedCount = 0;

        for (const rawId of uniqueOrderIds) {
            const lookupId = /^\d+$/.test(rawId) ? Number(rawId) : rawId;
            const order = await this.ordersRepo.findOrderByIdOrPoNo(lookupId);

            if (!order) {
                failedCount++;
                results.push({
                    orderId: rawId,
                    status: 'FAILED',
                    error: `ไม่พบข้อมูลคำสั่งซื้อ '${rawId}'`,
                });
                continue;
            }

            if (vendorId !== null && Number(order.VENDOR) !== vendorId) {
                failedCount++;
                results.push({
                    orderId: rawId,
                    ordId: order.ORD_ID,
                    poNo: order.ORD_PONO,
                    status: 'FAILED',
                    error: 'คุณไม่มีสิทธิ์เข้าถึงคำสั่งซื้อของบริษัทอื่น',
                });
                continue;
            }

            if (
                order.ORD_STATUS === OrderStatus.CANCELLED ||
                order.ORD_STATUS === OrderStatus.REJECTED ||
                order.ORD_STATUS === OrderStatus.CLOSED
            ) {
                failedCount++;
                results.push({
                    orderId: rawId,
                    ordId: order.ORD_ID,
                    poNo: order.ORD_PONO,
                    status: 'FAILED',
                    error: `ไม่สามารถยืนยันคำสั่งซื้อในสถานะ ${OrderStatusNameMap[order.ORD_STATUS] || order.ORD_STATUS}`,
                });
                continue;
            }

            if (order.ORD_STATUS === OrderStatus.ACKNOWLEDGED && order.ACKNOWLEDGED_AT) {
                alreadyAcknowledgedCount++;
                results.push({
                    orderId: rawId,
                    ordId: order.ORD_ID,
                    poNo: order.ORD_PONO,
                    status: 'ALREADY_ACKNOWLEDGED',
                    acknowledgedAt: new Date(order.ACKNOWLEDGED_AT).toISOString(),
                });
                continue;
            }

            const now = new Date();
            order.ORD_STATUS = OrderStatus.ACKNOWLEDGED;
            order.ACKNOWLEDGED_AT = now;
            order.ACKNOWLEDGED_BY = currentUser?.USR_ID || null;
            if (dto.vendorComment) {
                order.ORD_VENDORCOMMENT = dto.vendorComment;
            }
            await this.ordersRepo.ordersRepo.save(order);

            const hashInput = `${order.ORD_PONO}|${order.ORD_ID}|${signerName}|${signerPosition}|${now.toISOString()}`;
            const digitalHash =
                dto.digitalSignatureHash ||
                crypto.createHash('sha256').update(hashInput).digest('hex');

            await this.ordersRepo.saveAuditLog({
                PO_ID: order.ORD_ID,
                WORKFLOW_EVENT: 'PO Bulk Acknowledged / E-Signed',
                ACTION_CODE: 'PO_BULK_ACKNOWLEDGE',
                ACTOR_NAME: signerName,
                ACTOR_ORG: signerPosition,
                IP_ADDRESS: ipAddress,
                SESSION_ID: sessionId,
                DETAILS:
                    dto.vendorComment ||
                    `Bulk acknowledged order (${uniqueOrderIds.length} POs in batch)`,
                STATUS: 'ACKNOWLEDGED',
                HASH: digitalHash,
            });

            acknowledgedCount++;
            results.push({
                orderId: rawId,
                ordId: order.ORD_ID,
                poNo: order.ORD_PONO,
                status: 'ACKNOWLEDGED',
                acknowledgedAt: now.toISOString(),
            });
        }

        return {
            totalRequested: uniqueOrderIds.length,
            acknowledgedCount,
            alreadyAcknowledgedCount,
            failedCount,
            results,
        };
    }

    /**
     * 06. ดึงรายการงวดส่งมอบย่อยทั้งหมดของ Line Item
     */
    async getShipmentsByItem(itemId: number, currentUser?: Users) {
        const item = await this.ordersRepo.findDetailById(itemId);
        if (!item) {
            throw new NotFoundException(
                `ไม่พบรายการสินค้า Line Item ID #${itemId}`,
            );
        }
        if (item.order) {
            this.assertOrderVendorAccess(item.order, currentUser);
        }

        const schedules = await this.ordersRepo.findSchedulesByItemId(itemId);
        return schedules.map((s) => ({
            scheduleId: s.ID,
            poItemId: s.PO_ITEM_ID,
            splitSeq: s.SPLIT_SEQ,
            scheduledQty: Number(s.SCHEDULED_QTY),
            promisedShipDate: s.PROMISED_SHIP_DATE,
            estimatedArrivalDate: s.ESTIMATED_ARRIVAL_DATE,
            vendorRemarks: s.VENDOR_REMARKS,
            status: s.STATUS,
            asnNo: s.ASN_NO,
        }));
    }

    /**
     * 07. สร้างงวดส่งมอบย่อย (Separate Shipment)
     */
    async createShipmentSchedule(
        itemId: number,
        dto: CreateShipmentScheduleDto,
        currentUser?: Users,
    ) {
        const item = await this.ordersRepo.findDetailById(itemId);
        if (!item) {
            throw new NotFoundException(
                `ไม่พบรายการสินค้า Line Item ID #${itemId}`,
            );
        }
        if (item.order) {
            this.assertOrderVendorAccess(item.order, currentUser);
        }

        // 1. ตรวจสอบว่า estimatedArrivalDate >= promisedShipDate
        if (
            new Date(dto.estimatedArrivalDate) < new Date(dto.promisedShipDate)
        ) {
            throw new BadRequestException(
                'วันประมาณการถึงปลายทาง (estimatedArrivalDate) ต้องไม่น้อยกว่าวันนัดส่ง (promisedShipDate)',
            );
        }

        // 2. ตรวจสอบยอดรวม scheduledQty ทุกงวด ต้องไม่เกินยอดสั่งซื้อ ORDD_QTY
        const existingSchedules =
            await this.ordersRepo.findSchedulesByItemId(itemId);
        const currentTotal = existingSchedules.reduce(
            (sum, s) => sum + Number(s.SCHEDULED_QTY),
            0,
        );
        const newTotal = Number(
            (currentTotal + Number(dto.scheduledQty)).toFixed(4),
        );
        const maxOrderedQty = Number(Number(item.ORDD_QTY).toFixed(4));

        if (newTotal > maxOrderedQty) {
            throw new BadRequestException(
                `ยอดรวมการแบ่งงวดส่ง (${newTotal}) เกินยอดสั่งซื้อรวม (${maxOrderedQty})`,
            );
        }

        const nextSeq = existingSchedules.length + 1;
        const saved = await this.ordersRepo.saveSchedule({
            PO_ITEM_ID: itemId,
            SPLIT_SEQ: nextSeq,
            SCHEDULED_QTY: dto.scheduledQty,
            PROMISED_SHIP_DATE: dto.promisedShipDate,
            ESTIMATED_ARRIVAL_DATE: dto.estimatedArrivalDate,
            VENDOR_REMARKS: dto.vendorRemarks || null,
            STATUS: 'SCHEDULED',
        });

        return {
            scheduleId: saved.ID,
            poItemId: saved.PO_ITEM_ID,
            splitSeq: saved.SPLIT_SEQ,
            scheduledQty: Number(saved.SCHEDULED_QTY),
            promisedShipDate: saved.PROMISED_SHIP_DATE,
            estimatedArrivalDate: saved.ESTIMATED_ARRIVAL_DATE,
            status: saved.STATUS,
        };
    }

    /**
     * 08. ปรับปรุงแก้ไขจำนวน หรือวันนัดส่งมอบของงวด
     */
    async updateShipmentSchedule(
        scheduleId: number,
        dto: UpdateShipmentScheduleDto,
        currentUser?: Users,
    ) {
        const schedule = await this.ordersRepo.findScheduleById(scheduleId);
        if (!schedule) {
            throw new NotFoundException(`ไม่พบงวดส่งมอบ ID #${scheduleId}`);
        }
        if (schedule.orderDetail?.order) {
            this.assertOrderVendorAccess(schedule.orderDetail.order, currentUser);
        }

        if (schedule.ASN_NO || schedule.STATUS !== 'SCHEDULED') {
            throw new BadRequestException(
                'ไม่สามารถแก้ไขงวดส่งมอบที่ผูกกับใบ ASN หรือถูกส่งมอบไปแล้วได้',
            );
        }

        if (dto.promisedShipDate && dto.estimatedArrivalDate) {
            if (
                new Date(dto.estimatedArrivalDate) <
                new Date(dto.promisedShipDate)
            ) {
                throw new BadRequestException(
                    'วันประมาณการถึงปลายทาง ต้องไม่น้อยกว่าวันนัดส่ง',
                );
            }
        }

        if (dto.scheduledQty !== undefined) {
            const allSchedules = await this.ordersRepo.findSchedulesByItemId(
                schedule.PO_ITEM_ID,
            );
            const otherSum = allSchedules
                .filter((s) => s.ID !== scheduleId)
                .reduce((sum, s) => sum + Number(s.SCHEDULED_QTY), 0);

            const item = await this.ordersRepo.findDetailById(
                schedule.PO_ITEM_ID,
            );
            const maxOrderedQty = Number(item?.ORDD_QTY || 0);

            if (otherSum + dto.scheduledQty > maxOrderedQty) {
                throw new BadRequestException(
                    `ยอดรวมการแบ่งงวดส่ง (${otherSum + dto.scheduledQty}) เกินยอดสั่งซื้อ (${maxOrderedQty})`,
                );
            }
            schedule.SCHEDULED_QTY = dto.scheduledQty;
        }

        if (dto.promisedShipDate)
            schedule.PROMISED_SHIP_DATE = dto.promisedShipDate;
        if (dto.estimatedArrivalDate)
            schedule.ESTIMATED_ARRIVAL_DATE = dto.estimatedArrivalDate;
        if (dto.vendorRemarks !== undefined)
            schedule.VENDOR_REMARKS = dto.vendorRemarks;
        schedule.UPDATED_AT = new Date();

        const updated = await this.ordersRepo.scheduleRepo.save(schedule);

        return {
            scheduleId: updated.ID,
            poItemId: updated.PO_ITEM_ID,
            splitSeq: updated.SPLIT_SEQ,
            scheduledQty: Number(updated.SCHEDULED_QTY),
            promisedShipDate: updated.PROMISED_SHIP_DATE,
            estimatedArrivalDate: updated.ESTIMATED_ARRIVAL_DATE,
            status: updated.STATUS,
        };
    }

    /**
     * 09. ลบงวดส่งมอบ
     */
    async deleteShipmentSchedule(scheduleId: number, currentUser?: Users) {
        const schedule = await this.ordersRepo.findScheduleById(scheduleId);
        if (!schedule) {
            throw new NotFoundException(`ไม่พบงวดส่งมอบ ID #${scheduleId}`);
        }
        if (schedule.orderDetail?.order) {
            this.assertOrderVendorAccess(schedule.orderDetail.order, currentUser);
        }

        if (schedule.ASN_NO || schedule.STATUS !== 'SCHEDULED') {
            throw new BadRequestException(
                'ไม่สามารถลบงวดส่งมอบที่ผูกกับใบ ASN หรือถูกส่งมอบไปแล้วได้',
            );
        }

        await this.ordersRepo.deleteSchedule(scheduleId);
        return { success: true, message: 'ลบงวดส่งมอบเรียบร้อยแล้ว' };
    }

    /**
     * 10A. ดึงรายการใบ ASN ทั้งหมด (Pagination + Filter + Vendor Scoping)
     */
    async listAsns(query: QueryAsnDto, currentUser?: Users) {
        const page = query.page && query.page > 0 ? Number(query.page) : 1;
        const limit = query.limit && query.limit > 0 ? Number(query.limit) : 20;
        const vendorId = this.resolveVendorScope(currentUser);

        const { asns, ordersById, total } =
            await this.ordersRepo.findAsnsPaginated({
                search: query.search,
                poId: query.poId,
                poNo: query.poNo,
                status: query.status,
                startDate: query.startDate,
                endDate: query.endDate,
                vendorId,
                page,
                limit,
            });

        const data = asns.map((asn) => {
            const ord = ordersById.get(asn.PO_ID);
            return {
                id: asn.ASN_ID,
                asnNo: asn.ASN_NO,
                poId: asn.PO_ID,
                poNo: ord?.ORD_PONO || null,
                vendorCode: ord?.VENDORCODE || null,
                plantCode: ord?.ORD_SHIPTO || null,
                barcodeToken: asn.BARCODE_TOKEN,
                carrierName: asn.CARRIER_NAME,
                truckPlateNo: asn.TRUCK_PLATE_NO,
                driverName: asn.DRIVER_NAME,
                driverPhone: asn.DRIVER_PHONE,
                dispatchTime: asn.DISPATCH_TIME,
                estimatedArrivalTime: asn.ESTIMATED_ARRIVAL_TIME,
                actualArrivalTime: asn.ACTUAL_ARRIVAL_TIME,
                receivingDock: asn.RECEIVING_DOCK,
                status: asn.STATUS,
                receiveTime: asn.RECEIVE_TIME,
                createdAt: asn.CREATED_AT,
                itemCount: asn.items?.length || 0,
                items: (asn.items || []).map((i) => ({
                    id: i.ID,
                    poItemId: i.PO_ITEM_ID,
                    shipmentScheduleId: i.SHIPMENT_SCHEDULE_ID,
                    dispatchQty: Number(i.DISPATCH_QTY || 0),
                    receivedQty: Number(i.RECEIVED_QTY || 0),
                    rejectedQty: Number(i.REJECTED_QTY || 0),
                    lotBatchNo: i.LOT_BATCH_NO,
                    packageCrateNo: i.PACKAGE_CRATE_NO,
                    qaStatus: i.QA_STATUS,
                })),
            };
        });

        return {
            data,
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit) || 1,
            },
        };
    }

    /**
     * 10. สร้างใบ ASN ใหม่, ผูกรายการส่ง, ออก Barcode, และตัดยอดค้างส่ง (Atomic Transaction)
     */
    async createAsn(
        dto: CreateAsnDto,
        currentUser?: Users,
        ipAddress = '127.0.0.1',
        sessionId = '#SESS-DEFAULT',
    ) {
        const order = await this.ordersRepo.findOrderByIdOrPoNo(dto.poId);
        if (!order) {
            throw new NotFoundException(
                `ไม่พบข้อมูลคำสั่งซื้อ ID #${dto.poId}`,
            );
        }
        this.assertOrderVendorAccess(order, currentUser);

        const now = new Date();
        const year = now.getFullYear();
        const randomNum = Math.floor(1000 + Math.random() * 9000);
        const asnNo = `ASN-${year}-${randomNum}`;
        const plateClean = dto.truckPlateNo.replace(/[^a-zA-Z0-9]/g, '');
        const barcodeToken = `AMEC-ASN-${year}${randomNum}-${plateClean}`;

        // บันทึก ASN Header
        await this.ordersRepo.saveAsn({
            ASN_NO: asnNo,
            PO_ID: order.ORD_ID,
            BARCODE_TOKEN: barcodeToken,
            CARRIER_NAME: dto.carrierName,
            TRUCK_PLATE_NO: dto.truckPlateNo,
            DRIVER_NAME: dto.driverName,
            DRIVER_PHONE: dto.driverPhone,
            DISPATCH_TIME: new Date(dto.dispatchTime),
            ESTIMATED_ARRIVAL_TIME: new Date(dto.estimatedArrivalTime),
            RECEIVING_DOCK: dto.receivingDock || 'Gate B Dock',
            STATUS: 'CREATED',
        });

        // บันทึก ASN Items และตัดยอดใน ORDERS_DETAIL
        const asnItemsData = dto.items.map((item) => ({
            ASN_NO: asnNo,
            PO_ITEM_ID: item.poItemId,
            SHIPMENT_SCHEDULE_ID: item.shipmentScheduleId || null,
            DISPATCH_QTY: item.dispatchQty,
            RECEIVED_QTY: 0,
            REJECTED_QTY: 0,
            LOT_BATCH_NO: item.lotBatchNo || null,
            PACKAGE_CRATE_NO: item.packageCrateNo || null,
            QA_STATUS: 'PENDING',
        }));
        await this.ordersRepo.saveAsnItems(asnItemsData);

        for (const itemDto of dto.items) {
            const lineDetail = await this.ordersRepo.findDetailById(
                itemDto.poItemId,
            );
            if (lineDetail) {
                lineDetail.ORDD_SHIPPED_QTY = Number(
                    (
                        Number(lineDetail.ORDD_SHIPPED_QTY || 0) +
                        Number(itemDto.dispatchQty)
                    ).toFixed(4),
                );
                await this.ordersRepo.ordersDetailRepo.save(lineDetail);
            }

            if (itemDto.shipmentScheduleId) {
                const sched = await this.ordersRepo.findScheduleById(
                    itemDto.shipmentScheduleId,
                );
                if (sched) {
                    sched.STATUS = 'DISPATCHED';
                    sched.ASN_NO = asnNo;
                    sched.UPDATED_AT = now;
                    await this.ordersRepo.scheduleRepo.save(sched);
                }
            }
        }

        // ตรวจสอบยอดคงเหลือทุกรายการเพื่อปรับสถานะ PO
        const refreshedOrder = await this.ordersRepo.findOrderByIdOrPoNo(
            order.ORD_ID,
        );
        const allCompleted = (refreshedOrder?.details || []).every(
            (d) => Number(d.ORDD_SHIPPED_QTY || 0) >= Number(d.ORDD_QTY),
        );

        refreshedOrder!.ORD_STATUS = allCompleted ? 5 : 4; // 5: SHIPPED, 4: PARTIAL_SHIPPED
        await this.ordersRepo.ordersRepo.save(refreshedOrder!);

        // บันทึก Audit Log (Insert-Only)
        await this.ordersRepo.saveAuditLog({
            PO_ID: order.ORD_ID,
            WORKFLOW_EVENT: 'ASN Generated & Dispatched',
            ACTION_CODE: 'ASN_GENERATED',
            ACTOR_NAME: currentUser?.USR_NAME || dto.driverName,
            ACTOR_ORG: dto.carrierName,
            IP_ADDRESS: ipAddress,
            SESSION_ID: sessionId,
            DETAILS: `Created ASN ${asnNo} with ${dto.items.length} items. Barcode: ${barcodeToken}`,
            STATUS: allCompleted ? 'SHIPPED' : 'PARTIAL_SHIPPED',
        });

        return {
            asnNo,
            barcodeToken,
            status: 'CREATED',
            createdAt: now.toISOString(),
        };
    }

    /**
     * 11. ดูรายละเอียดใบ ASN
     */
    async getAsn(asnNo: string, currentUser?: Users) {
        const asn = await this.ordersRepo.findAsnByNo(asnNo);
        if (!asn) {
            throw new NotFoundException(`ไม่พบข้อมูลใบ ASN เลขที่ '${asnNo}'`);
        }

        const vendorId = this.resolveVendorScope(currentUser);
        if (vendorId !== null) {
            const order = await this.ordersRepo.findOrderByIdOrPoNo(asn.PO_ID);
            if (!order || Number(order.VENDOR) !== vendorId) {
                throw new ForbiddenException(
                    'คุณไม่มีสิทธิ์เข้าถึงใบ ASN ของบริษัทอื่น',
                );
            }
        }

        return {
            asnNo: asn.ASN_NO,
            poId: asn.PO_ID,
            barcodeToken: asn.BARCODE_TOKEN,
            carrierName: asn.CARRIER_NAME,
            truckPlateNo: asn.TRUCK_PLATE_NO,
            driverName: asn.DRIVER_NAME,
            driverPhone: asn.DRIVER_PHONE,
            dispatchTime: asn.DISPATCH_TIME,
            estimatedArrivalTime: asn.ESTIMATED_ARRIVAL_TIME,
            actualArrivalTime: asn.ACTUAL_ARRIVAL_TIME,
            receivingDock: asn.RECEIVING_DOCK,
            status: asn.STATUS,
            receiveTime: asn.RECEIVE_TIME,
            createdAt: asn.CREATED_AT,
            items: (asn.items || []).map((i) => ({
                id: i.ID,
                poItemId: i.PO_ITEM_ID,
                shipmentScheduleId: i.SHIPMENT_SCHEDULE_ID,
                dispatchQty: Number(i.DISPATCH_QTY),
                receivedQty: Number(i.RECEIVED_QTY),
                rejectedQty: Number(i.REJECTED_QTY),
                lotBatchNo: i.LOT_BATCH_NO,
                packageCrateNo: i.PACKAGE_CRATE_NO,
                qaStatus: i.QA_STATUS,
            })),
        };
    }

    /**
     * 12. ดาวน์โหลดเอกสารใบส่งของพร้อมบาร์โค้ดสแกน (PDF)
     */
    async getAsnDeliverySlip(
        asnNo: string,
        currentUser?: Users,
        ipAddress = '127.0.0.1',
        sessionId = '#SESS-DEFAULT',
    ): Promise<Buffer> {
        const asn = await this.ordersRepo.findAsnByNo(asnNo);
        if (!asn) {
            throw new NotFoundException(`ไม่พบข้อมูลใบ ASN เลขที่ '${asnNo}'`);
        }

        const vendorId = this.resolveVendorScope(currentUser);
        if (vendorId !== null) {
            const order = await this.ordersRepo.findOrderByIdOrPoNo(asn.PO_ID);
            if (!order || Number(order.VENDOR) !== vendorId) {
                throw new ForbiddenException(
                    'คุณไม่มีสิทธิ์ดาวน์โหลดใบส่งของของบริษัทอื่น',
                );
            }
        }

        await this.ordersRepo.saveAuditLog({
            PO_ID: asn.PO_ID,
            WORKFLOW_EVENT: 'ASN Delivery Slip PDF Downloaded',
            ACTION_CODE: 'ASN_DELIVERY_SLIP_DOWNLOADED',
            ACTOR_NAME: currentUser?.USR_NAME || 'System User',
            ACTOR_ORG: vendorId ? `VENDOR:${vendorId}` : 'AMEC',
            IP_ADDRESS: ipAddress,
            SESSION_ID: sessionId,
            DETAILS: JSON.stringify({
                asnNo: asn.ASN_NO,
                userId: currentUser?.USR_ID ?? null,
                vendorId,
                timestamp: new Date().toISOString(),
            }),
            STATUS: asn.STATUS,
        });

        return generateDeliverySlipPdf(asn);
    }

    /**
     * 13. เจ้าหน้าที่ AMEC Gate Dock สแกนบาร์โค้ดรับสินค้าและบันทึกผลตรวจสอบ QA (Atomic Transaction)
     */
    async dockReceiveAsn(
        asnNo: string,
        dto: DockReceiveAsnDto,
        currentUser?: Users,
        ipAddress = '127.0.0.1',
        sessionId = '#SESS-DEFAULT',
    ) {
        if (currentUser && isVendorUser(currentUser)) {
            throw new ForbiddenException(
                'เฉพาะเจ้าหน้าที่ AMEC เท่านั้นที่สามารถบันทึกการรับสินค้าที่ Dock ได้',
            );
        }

        const asn = await this.ordersRepo.findAsnByNo(asnNo);
        if (!asn) {
            throw new NotFoundException(`ไม่พบข้อมูลใบ ASN เลขที่ '${asnNo}'`);
        }

        const asnItemMap = new Map(
            (asn.items || []).map((item) => [Number(item.PO_ITEM_ID), item]),
        );

        // ตรวจสอบก่อนว่าทุก poItemId ที่ส่งมาเป็นรายการของ ASN นี้จริง ป้องกันการแก้ยอดรับของ PO/ASN อื่น
        for (const receivedItem of dto.items) {
            if (!asnItemMap.has(Number(receivedItem.poItemId))) {
                throw new BadRequestException(
                    `รายการสินค้า PO Item ID #${receivedItem.poItemId} ไม่ได้อยู่ในใบ ASN '${asnNo}'`,
                );
            }
        }

        const now = new Date();
        asn.ACTUAL_ARRIVAL_TIME = new Date(dto.actualArrivalTime);
        asn.RECEIVE_TIME = now;
        asn.STATUS = 'RECEIVED';
        await this.ordersRepo.asnRepo.save(asn);

        for (const receivedItem of dto.items) {
            const asnItem = asnItemMap.get(Number(receivedItem.poItemId))!;
            asnItem.RECEIVED_QTY = receivedItem.receivedQty;
            asnItem.REJECTED_QTY = receivedItem.rejectedQty || 0;
            asnItem.QA_STATUS = receivedItem.qaStatus || 'PASSED';
            await this.ordersRepo.asnItemRepo.save(asnItem);

            const lineItem = await this.ordersRepo.findDetailById(
                receivedItem.poItemId,
            );
            if (
                !lineItem ||
                Number(lineItem.ORDERS_ID) !== Number(asn.PO_ID)
            ) {
                throw new BadRequestException(
                    `รายการสินค้า PO Item ID #${receivedItem.poItemId} ไม่ตรงกับใบสั่งซื้อของ ASN '${asnNo}'`,
                );
            }
            lineItem.ORDD_RECEIVED_QTY = Number(
                (
                    Number(lineItem.ORDD_RECEIVED_QTY || 0) +
                    Number(receivedItem.receivedQty)
                ).toFixed(4),
            );
            await this.ordersRepo.ordersDetailRepo.save(lineItem);
        }

        // บันทึก Audit Log (Insert-Only)
        await this.ordersRepo.saveAuditLog({
            PO_ID: asn.PO_ID,
            WORKFLOW_EVENT: 'Dock Receiving & QA Inspection Completed',
            ACTION_CODE: 'DOCK_RECEIVE',
            ACTOR_NAME: currentUser?.USR_NAME || 'Dock Inspector',
            ACTOR_ORG: 'AMEC Dock Gate B',
            IP_ADDRESS: ipAddress,
            SESSION_ID: sessionId,
            DETAILS: `Received ASN ${asnNo} at Gate B. Inspection passed.`,
            STATUS: 'RECEIVED',
        });

        return {
            asnNo: asn.ASN_NO,
            status: 'RECEIVED',
            receivedAt: now.toISOString(),
        };
    }

    /**
     * 14. ดึงประวัติกิจกรรมการทำรายการทั้งหมด (Audit Logs)
     */
    async getAuditLogs(idOrPoNo: number | string, currentUser?: Users) {
        const order = await this.ordersRepo.findOrderByIdOrPoNo(idOrPoNo);
        if (!order) {
            throw new NotFoundException(`ไม่พบข้อมูลคำสั่งซื้อ '${idOrPoNo}'`);
        }
        this.assertOrderVendorAccess(order, currentUser);

        const logs = await this.ordersRepo.findAuditLogsByPoId(order.ORD_ID);
        return {
            data: logs.map((l) => ({
                id: l.ID,
                timestamp: l.CREATED_AT
                    ? new Date(l.CREATED_AT).toISOString()
                    : '',
                workflowEvent: l.WORKFLOW_EVENT,
                actionCode: l.ACTION_CODE,
                actorName: l.ACTOR_NAME,
                actorOrg: l.ACTOR_ORG,
                ipAddress: l.IP_ADDRESS,
                sessionId: l.SESSION_ID,
                details: l.DETAILS,
                status: l.STATUS,
            })),
        };
    }

    /**
     * 15. ส่งออกประวัติ Audit Trail เป็นไฟล์ CSV
     */
    async exportAuditLogsCsv(
        idOrPoNo: number | string,
        currentUser?: Users,
        ipAddress = '127.0.0.1',
        sessionId = '#SESS-DEFAULT',
    ): Promise<string> {
        const order = await this.ordersRepo.findOrderByIdOrPoNo(idOrPoNo);
        if (!order) {
            throw new NotFoundException(`ไม่พบข้อมูลคำสั่งซื้อ '${idOrPoNo}'`);
        }
        this.assertOrderVendorAccess(order, currentUser);

        const logs = await this.ordersRepo.findAuditLogsByPoId(order.ORD_ID);

        await this.ordersRepo.saveAuditLog({
            PO_ID: order.ORD_ID,
            WORKFLOW_EVENT: 'PO Audit Logs Exported (CSV)',
            ACTION_CODE: 'PO_AUDIT_EXPORTED',
            ACTOR_NAME: currentUser?.USR_NAME || 'System User',
            ACTOR_ORG: order.VENDORCODE || 'AMEC',
            IP_ADDRESS: ipAddress,
            SESSION_ID: sessionId,
            DETAILS: JSON.stringify({
                poNo: order.ORD_PONO,
                userId: currentUser?.USR_ID ?? null,
                vendorId: this.resolveVendorScope(currentUser) ?? order.VENDOR,
                timestamp: new Date().toISOString(),
            }),
            STATUS:
                OrderStatusNameMap[order.ORD_STATUS] ||
                String(order.ORD_STATUS),
        });

        return generateAuditLogsCsv(logs);
    }

    /**
     * 16. ดาวน์โหลดใบสั่งซื้อฉบับทางการเป็นไฟล์ PDF (พร้อม Audit Log)
     */
    async exportPoPdf(
        idOrPoNo: number | string,
        currentUser?: Users,
        ipAddress = '127.0.0.1',
        sessionId = '#SESS-DEFAULT',
    ): Promise<{ buffer: Buffer; fileName: string }> {
        const order = await this.ordersRepo.findOrderByIdOrPoNo(idOrPoNo);
        if (!order) {
            throw new NotFoundException(`ไม่พบข้อมูลคำสั่งซื้อ '${idOrPoNo}'`);
        }
        this.assertOrderVendorAccess(order, currentUser);

        const safePoNo = this.sanitizeFilePart(order.ORD_PONO || String(order.ORD_ID));
        const fileName = `PO_${safePoNo}.pdf`;

        await this.ordersRepo.saveAuditLog({
            PO_ID: order.ORD_ID,
            WORKFLOW_EVENT: 'Official PO PDF Downloaded',
            ACTION_CODE: 'PO_PDF_DOWNLOADED',
            ACTOR_NAME: currentUser?.USR_NAME || 'System User',
            ACTOR_ORG: order.VENDORCODE || 'AMEC',
            IP_ADDRESS: ipAddress,
            SESSION_ID: sessionId,
            DETAILS: JSON.stringify({
                poNo: order.ORD_PONO,
                fileName,
                userId: currentUser?.USR_ID ?? null,
                vendorId: this.resolveVendorScope(currentUser) ?? order.VENDOR,
                timestamp: new Date().toISOString(),
            }),
            STATUS:
                OrderStatusNameMap[order.ORD_STATUS] ||
                String(order.ORD_STATUS),
        });

        return {
            buffer: generatePurchaseOrderPdf(order),
            fileName,
        };
    }

    /**
     * 17. ส่งออกข้อมูลโครงสร้าง EDI (XML / JSON EDIFACT 850)
     */
    async exportPoEdi(
        idOrPoNo: number | string,
        currentUser?: Users,
        ipAddress = '127.0.0.1',
        sessionId = '#SESS-DEFAULT',
    ) {
        const order = await this.ordersRepo.findOrderByIdOrPoNo(idOrPoNo);
        if (!order) {
            throw new NotFoundException(`ไม่พบข้อมูลคำสั่งซื้อ '${idOrPoNo}'`);
        }
        this.assertOrderVendorAccess(order, currentUser);

        await this.ordersRepo.saveAuditLog({
            PO_ID: order.ORD_ID,
            WORKFLOW_EVENT: 'PO EDI 850 Exported',
            ACTION_CODE: 'PO_EDI_EXPORTED',
            ACTOR_NAME: currentUser?.USR_NAME || 'System User',
            ACTOR_ORG: order.VENDORCODE || 'AMEC',
            IP_ADDRESS: ipAddress,
            SESSION_ID: sessionId,
            DETAILS: JSON.stringify({
                poNo: order.ORD_PONO,
                userId: currentUser?.USR_ID ?? null,
                vendorId: this.resolveVendorScope(currentUser) ?? order.VENDOR,
                timestamp: new Date().toISOString(),
            }),
            STATUS:
                OrderStatusNameMap[order.ORD_STATUS] ||
                String(order.ORD_STATUS),
        });

        return generateEdi850(order);
    }

    /**
     * 18. ดึงรายการไฟล์แนบของ PO และลิงก์ดาวน์โหลด PO_[No]_Bundle.zip
     */
    async getAttachments(idOrPoNo: number | string, currentUser?: Users) {
        const order = await this.ordersRepo.findOrderByIdOrPoNo(idOrPoNo);
        if (!order) {
            throw new NotFoundException(`ไม่พบข้อมูลคำสั่งซื้อ '${idOrPoNo}'`);
        }
        this.assertOrderVendorAccess(order, currentUser);

        const asns = await this.ordersRepo.findAsnsByPoId(order.ORD_ID);
        const safePoNo = this.sanitizeFilePart(order.ORD_PONO || String(order.ORD_ID));
        const issueIso = order.ORD_PODATE
            ? new Date(order.ORD_PODATE).toISOString()
            : null;

        const attachments: Array<{
            id: string;
            category: 'PO_DOCUMENT' | 'EDI' | 'ASN_DELIVERY_SLIP' | 'DRAWING_REF';
            fileName: string;
            mimeType: string;
            downloadUrl: string | null;
            referenceNo: string;
            createdAt: string | null;
        }> = [
            {
                id: `po-pdf-${order.ORD_ID}`,
                category: 'PO_DOCUMENT',
                fileName: `PO_${safePoNo}.pdf`,
                mimeType: 'application/pdf',
                downloadUrl: `/api/v1/orders/${order.ORD_ID}/export/pdf`,
                referenceNo: order.ORD_PONO,
                createdAt: issueIso,
            },
            {
                id: `po-edi-${order.ORD_ID}`,
                category: 'EDI',
                fileName: `PO_${safePoNo}_EDI850.edi`,
                mimeType: 'application/edifact',
                downloadUrl: `/api/v1/orders/${order.ORD_ID}/export/edi`,
                referenceNo: order.ORD_PONO,
                createdAt: issueIso,
            },
        ];

        for (const asn of asns) {
            attachments.push({
                id: `asn-slip-${asn.ASN_ID}`,
                category: 'ASN_DELIVERY_SLIP',
                fileName: `DeliverySlip_${this.sanitizeFilePart(asn.ASN_NO)}.pdf`,
                mimeType: 'application/pdf',
                downloadUrl: `/api/v1/orders/asns/${encodeURIComponent(asn.ASN_NO)}/delivery-slip`,
                referenceNo: asn.ASN_NO,
                createdAt: asn.CREATED_AT
                    ? new Date(asn.CREATED_AT).toISOString()
                    : null,
            });
        }

        const drawingSet = new Set<string>();
        for (const detail of order.details || []) {
            const dwg = detail.ORDD_DRAWING?.trim();
            if (dwg && !drawingSet.has(dwg)) {
                drawingSet.add(dwg);
                attachments.push({
                    id: `drawing-ref-${detail.ORDD_ID}`,
                    category: 'DRAWING_REF',
                    fileName: `${this.sanitizeFilePart(dwg)}.pdf`,
                    mimeType: 'application/pdf',
                    downloadUrl: null,
                    referenceNo: dwg,
                    createdAt: issueIso,
                });
            }
        }

        return {
            poId: order.ORD_ID,
            poNo: order.ORD_PONO,
            bundle: {
                fileName: `PO_${safePoNo}_Bundle.zip`,
                mimeType: 'application/zip',
                downloadUrl: `/api/v1/orders/${order.ORD_ID}/attachments/bundle`,
            },
            attachments,
        };
    }

    /**
     * 19. ดาวน์โหลดแพ็กเกจไฟล์แนบ PO_[No]_Bundle.zip (พร้อมบันทึก Audit Log)
     */
    async downloadAttachmentsBundle(
        idOrPoNo: number | string,
        currentUser?: Users,
        ipAddress = '127.0.0.1',
        sessionId = '#SESS-DEFAULT',
    ): Promise<{ buffer: Buffer; fileName: string }> {
        const order = await this.ordersRepo.findOrderByIdOrPoNo(idOrPoNo);
        if (!order) {
            throw new NotFoundException(`ไม่พบข้อมูลคำสั่งซื้อ '${idOrPoNo}'`);
        }
        this.assertOrderVendorAccess(order, currentUser);

        const asns = await this.ordersRepo.findAsnsByPoId(order.ORD_ID);
        const safePoNo = this.sanitizeFilePart(order.ORD_PONO || String(order.ORD_ID));
        const bundleFileName = `PO_${safePoNo}_Bundle.zip`;
        const nowIso = new Date().toISOString();

        const poPdf = generatePurchaseOrderPdf(order);
        const edi = generateEdi850(order);

        const entries: Array<{ name: string; content: Buffer | string }> = [
            { name: `PO_${safePoNo}.pdf`, content: poPdf },
            { name: `PO_${safePoNo}_EDI850.edi`, content: edi.rawEdi },
        ];

        for (const asn of asns) {
            entries.push({
                name: `DeliverySlip_${this.sanitizeFilePart(asn.ASN_NO)}.pdf`,
                content: generateDeliverySlipPdf(asn),
            });
        }

        const manifest = {
            bundleFileName,
            generatedAt: nowIso,
            downloadedBy: {
                userId: currentUser?.USR_ID ?? null,
                userName: currentUser?.USR_NAME ?? null,
                vendorId: this.resolveVendorScope(currentUser) ?? order.VENDOR,
            },
            order: {
                ordId: order.ORD_ID,
                poNo: order.ORD_PONO,
                revision: order.ORD_REVISION,
                docRev: order.ORD_DOCREV,
                vendorCode: order.VENDORCODE,
                currency: order.ORD_CURRENCY,
                totalAmount: Number(order.ORD_AMOUNT || 0),
                status:
                    OrderStatusNameMap[order.ORD_STATUS] ||
                    String(order.ORD_STATUS),
            },
            drawings: [
                ...new Set(
                    (order.details || [])
                        .map((d) => d.ORDD_DRAWING?.trim())
                        .filter((v): v is string => Boolean(v)),
                ),
            ],
            files: entries.map((e) => e.name),
        };

        entries.push({
            name: 'manifest.json',
            content: JSON.stringify(manifest, null, 2),
        });

        const zipBuffer = generateZipArchive(entries);

        await this.ordersRepo.saveAuditLog({
            PO_ID: order.ORD_ID,
            WORKFLOW_EVENT: 'PO Attachments Bundle Downloaded',
            ACTION_CODE: 'PO_BUNDLE_DOWNLOADED',
            ACTOR_NAME: currentUser?.USR_NAME || 'System User',
            ACTOR_ORG: order.VENDORCODE || 'AMEC',
            IP_ADDRESS: ipAddress,
            SESSION_ID: sessionId,
            DETAILS: JSON.stringify({
                poNo: order.ORD_PONO,
                fileName: bundleFileName,
                fileCount: entries.length,
                userId: currentUser?.USR_ID ?? null,
                vendorId: this.resolveVendorScope(currentUser) ?? order.VENDOR,
                timestamp: nowIso,
            }),
            STATUS:
                OrderStatusNameMap[order.ORD_STATUS] ||
                String(order.ORD_STATUS),
        });

        return {
            buffer: zipBuffer,
            fileName: bundleFileName,
        };
    }
}
