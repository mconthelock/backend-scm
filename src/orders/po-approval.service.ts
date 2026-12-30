import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Injectable,
    Logger,
    NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';
import { BaseRepository } from '../common/helpers/base-repository.js';
import { Orders } from '../entities/table/orders.entity.js';
import { OrdersDetail } from '../entities/table/orders_detail.js';
import { OrdersAuditLog } from '../entities/table/orders-audit-log.entity.js';
import { PoSyncOutbox } from '../entities/table/po-sync-outbox.entity.js';
import { PoApprovalEvent } from '../entities/table/po-approval-event.entity.js';
import { PoApprovalRuleService } from './po-approval-rule.service.js';
import { OrderStatus, OrderStatusNameMap } from './dto/order-status.enum.js';
import { ImportOrderDto } from './dto/import-order.dto.js';
import { CreateOrdersFromPrDto } from './dto/create-orders-from-pr.dto.js';
import { UpdateOrderDraftDto } from './dto/update-order-draft.dto.js';
import { ApprovalCallbackDto } from './dto/approval-callback.dto.js';
import { Users } from '../entities/table/users.entity.js';
import { isVendorUser } from '../common/helpers/vendor-scope.helper.js';

const EDITABLE_DRAFT_STATUSES = [
    OrderStatus.DRAFT_APPROVAL,
    OrderStatus.RETURNED,
    OrderStatus.REJECTED,
];

const IN_FLIGHT_APPROVAL_STATUSES = [
    OrderStatus.DRAFT_APPROVAL,
    OrderStatus.PENDING_APPROVAL,
    OrderStatus.RETURNED,
];

@Injectable()
export class PoApprovalService extends BaseRepository {
    private readonly logger = new Logger(PoApprovalService.name);

    constructor(
        @InjectDataSource('dbConnection') ds: DataSource,
        private readonly ruleService: PoApprovalRuleService,
    ) {
        super(ds);
    }

    /**
     * สร้างเลขที่ PO อัตโนมัติรูปแบบ AMEC + running 8 หลัก (เช่น AMEC00000001)
     */
    private async generateNextAmecPoNo(): Promise<string> {
        const rows = await this.ordersRepo
            .createQueryBuilder('o')
            .select('MAX(o.ORD_PONO)', 'maxPoNo')
            .where("o.ORD_PONO REGEXP '^AMEC[0-9]{8}$'")
            .getRawOne<{ maxPoNo?: string | null }>();

        const maxPoNo = String(rows?.maxPoNo ?? '').trim();
        const currentSeq = /^AMEC(\d{8})$/.test(maxPoNo)
            ? Number.parseInt(maxPoNo.slice(4), 10)
            : 0;
        const nextSeq = currentSeq + 1;
        return `AMEC${String(nextSeq).padStart(8, '0')}`;
    }

    /**
     * Auto-Create PO จาก PR ที่ผ่านการอนุมัติ (แบ่ง PO แยกตาม Vendor อัตโนมัติ)
     */
    async createOrdersFromPr(dto: CreateOrdersFromPrDto) {
        const prNo = dto.prNo.trim();
        if (!dto.groups || dto.groups.length === 0) {
            throw new BadRequestException(
                'ต้องมีรายการสินค้าอย่างน้อย 1 Vendor Group สำหรับสร้าง PO',
            );
        }

        // Idempotency: หาก PR นี้เคยสร้าง AMEC PO ไปแล้ว ให้คืนรายการเดิม
        const existingOrders = await this.ordersRepo
            .createQueryBuilder('o')
            .where('o.ORD_REFNO = :prNo', { prNo })
            .andWhere("o.ORD_PONO LIKE 'AMEC%'")
            .orderBy('o.ORD_ID', 'ASC')
            .getMany();

        if (existingOrders.length > 0) {
            return {
                prNo,
                idempotent: true,
                createdCount: existingOrders.length,
                orders: existingOrders.map((o) => ({
                    ordId: o.ORD_ID,
                    poNo: o.ORD_PONO,
                    vendorCode: o.VENDORCODE,
                    totalAmount: Number(o.ORD_AMOUNT ?? 0),
                    status: o.ORD_STATUS,
                })),
            };
        }

        const createdOrders: Array<{
            ordId: number;
            poNo: string;
            vendorCode: string;
            totalAmount: number;
            status: string | number;
        }> = [];

        for (const group of dto.groups) {
            const vendorCode = group.vendorCode.trim();
            const poNo = await this.generateNextAmecPoNo();
            const vendorId =
                Number.parseInt(vendorCode.replace(/\D/g, ''), 10) || 0;

            const imported = await this.importOrder({
                poNo,
                ordType: dto.ordType ?? 2,
                poDate: dto.poDate,
                refNo: prNo,
                currency: group.currency || 'THB',
                vendorCode,
                vendorId,
                vendorName: group.vendorName ?? null,
                buyerEmpNo: dto.buyerEmpNo ?? null,
                buyerComment: dto.buyerComment ?? null,
                items: group.items.map((item, idx) => ({
                    line: item.line || idx + 1,
                    item: item.item ?? null,
                    itemCode: item.itemCode ?? null,
                    description: item.description,
                    qty: Number(item.qty),
                    unit: item.unit || 'PCS',
                    price: Number(item.price),
                    dueDate: item.dueDate,
                    buyerComment: item.buyerComment ?? null,
                })),
            });

            const groupTotal = Number(
                group.items
                    .reduce(
                        (sum, it) => sum + Number(it.qty) * Number(it.price),
                        0,
                    )
                    .toFixed(4),
            );

            createdOrders.push({
                ordId: imported.ordId,
                poNo: imported.poNo,
                vendorCode,
                totalAmount: groupTotal,
                status: imported.status,
            });
        }

        return {
            prNo,
            idempotent: false,
            createdCount: createdOrders.length,
            orders: createdOrders,
        };
    }

    private get ordersRepo() {
        return this.getRepository(Orders);
    }

    private get detailRepo() {
        return this.getRepository(OrdersDetail);
    }

    private get auditRepo() {
        return this.getRepository(OrdersAuditLog);
    }

    private get outboxRepo() {
        return this.getRepository(PoSyncOutbox);
    }

    private get eventRepo() {
        return this.getRepository(PoApprovalEvent);
    }

    /**
     * นำเข้าใบสั่งซื้อจาก AS400 CSV และแยกเส้นทางตาม PO_APPROVAL_RULES
     */
    async importOrder(dto: ImportOrderDto) {
        const existing = await this.ordersRepo.findOne({
            where: { ORD_PONO: dto.poNo.trim() },
        });
        if (existing) {
            throw new ConflictException(
                `ใบสั่งซื้อเลขที่ '${dto.poNo}' มีอยู่ในระบบแล้ว`,
            );
        }

        if (!dto.items || dto.items.length === 0) {
            throw new BadRequestException(
                'ใบสั่งซื้อต้องมีรายการสินค้าอย่างน้อย 1 รายการ',
            );
        }

        const totalAmount = Number(
            dto.items
                .reduce(
                    (sum, item) => sum + Number(item.qty) * Number(item.price),
                    0,
                )
                .toFixed(4),
        );

        const evaluation = await this.ruleService.evaluate({
            ordType: dto.ordType,
            vendorType: dto.vendorType ?? null,
            amount: totalAmount,
        });

        const now = new Date();
        const isAutoRelease = !evaluation.requireApproval;

        const orderEntity = this.ordersRepo.create({
            PARENT_ORD_ID: null,
            ORD_PONO: dto.poNo.trim(),
            ORD_REVISION: isAutoRelease ? 1 : 0,
            ORD_DOCREV: 1,
            ORD_TYPE: dto.ordType,
            ORD_PODATE: new Date(dto.poDate),
            ORD_REFNO: dto.refNo ?? null,
            ORD_SHIPTO: dto.shipTo ?? null,
            ORD_SHIPBY: dto.shipBy ?? null,
            ORD_CURRENCY: dto.currency || 'THB',
            ORD_PAYMENT: dto.payment ?? null,
            ORD_TRADE: dto.trade ?? null,
            VENDORCODE: dto.vendorCode.trim(),
            VENDOR: dto.vendorId,
            ADDR: dto.addrId ?? null,
            BUYERCODE: dto.buyerCode ?? null,
            BUYER: dto.buyerEmpNo ? dto.buyerEmpNo.slice(0, 20) : null,
            ORD_AMOUNT: totalAmount,
            ORD_STATUS: isAutoRelease
                ? OrderStatus.ISSUED
                : OrderStatus.DRAFT_APPROVAL,
            ORD_BUYERCOMMENT: dto.buyerComment ?? null,
            ORD_VENDORCOMMENT: null,
            ORD_CLOSED: 0,
            ORD_LATEST: isAutoRelease ? 1 : 0,
            ORD_LASTUPDATE: now,
            APPROVED_AT: isAutoRelease ? now : null,
            APPROVED_BY: isAutoRelease ? 'SYSTEM' : null,
        });

        const savedOrder = await this.ordersRepo.save(orderEntity);

        const details = dto.items.map((item) =>
            this.detailRepo.create({
                ORDERS_ID: savedOrder.ORD_ID,
                ORDD_LINE: item.line,
                ORDD_ITEM: item.item ?? null,
                ORDD_ITEMCODE: item.itemCode ?? null,
                ORDD_DESCRIPTION: item.description,
                ORDD_EXTRADESC: item.extraDesc ?? null,
                ORDD_REFDESC: item.refDesc ?? null,
                ORDD_DRAWING: item.drawing ?? null,
                ORDD_BOI: item.boi ?? null,
                ORDD_BOIDESC: item.boiDesc ?? null,
                ORDD_QTY: item.qty,
                ORDD_UNIT: item.unit || 'PCS',
                ORDD_PRICE: item.price,
                ORDD_DUEDATE: new Date(item.dueDate),
                ORDD_SHIPPED_QTY: 0,
                ORDD_RECEIVED_QTY: 0,
                ORDD_STATUS: 1,
                ORDD_CANCEL: 0,
                ORDD_BUYERCOMMENT: item.buyerComment ?? null,
            }),
        );
        await this.detailRepo.save(details);

        await this.auditRepo.save(
            this.auditRepo.create({
                PO_ID: savedOrder.ORD_ID,
                WORKFLOW_EVENT: isAutoRelease
                    ? 'PO Imported & Auto-Released to Vendor'
                    : 'PO Imported as Draft for Webform Approval',
                ACTION_CODE: isAutoRelease
                    ? 'PO_AUTO_RELEASED'
                    : 'PO_IMPORTED_DRAFT',
                ACTOR_NAME: 'AS400 Import Job',
                ACTOR_ORG: 'SYSTEM',
                IP_ADDRESS: '127.0.0.1',
                SESSION_ID: '#SESS-AS400-IMPORT',
                DETAILS: evaluation.reason,
                STATUS: OrderStatusNameMap[savedOrder.ORD_STATUS],
                CREATED_AT: now,
            }),
        );

        let webformSync: {
            synced: boolean;
            eventId?: string;
            formKey?: Record<string, unknown>;
            formUrl?: string;
            error?: string;
        } = { synced: true };

        if (!isAutoRelease) {
            const eventId = uuidv4();
            const payload = {
                eventId,
                ordId: savedOrder.ORD_ID,
                ordPoNo: savedOrder.ORD_PONO,
                ordDocRev: savedOrder.ORD_DOCREV,
                ordRevision: savedOrder.ORD_REVISION,
                ordType: savedOrder.ORD_TYPE,
                vendorCode: savedOrder.VENDORCODE,
                vendorName: dto.vendorName || savedOrder.VENDORCODE,
                ordAmount: totalAmount,
                ordCurrency: savedOrder.ORD_CURRENCY,
                buyerEmpNo: dto.buyerEmpNo || dto.buyerCode || '',
                isRevise: false,
                remark: dto.buyerComment || '',
            };

            await this.outboxRepo.save(
                this.outboxRepo.create({
                    EVENT_ID: eventId,
                    ORD_ID: savedOrder.ORD_ID,
                    ACTION_TYPE: 'CREATE_DRAFT_FORM',
                    PAYLOAD_JSON: JSON.stringify(payload),
                    STATUS: 'PENDING',
                    RETRY_COUNT: 0,
                    CREATED_AT: now,
                }),
            );

            // Fast-path dispatch; failures remain PENDING for retry worker
            webformSync = await this.dispatchOutboxEvent(eventId);
        }

        return {
            ordId: savedOrder.ORD_ID,
            poNo: savedOrder.ORD_PONO,
            docRev: savedOrder.ORD_DOCREV,
            revision: savedOrder.ORD_REVISION,
            status: OrderStatusNameMap[savedOrder.ORD_STATUS],
            requireApproval: evaluation.requireApproval,
            matchedRuleId: evaluation.matchedRuleId,
            webformSync,
        };
    }

    /**
     * หน้า /form/purform/pur-po แก้ไขข้อมูล PO ระหว่าง Draft / Return / Reject
     */
    async updateDraft(ordId: number, dto: UpdateOrderDraftDto) {
        const order = await this.ordersRepo.findOne({
            where: { ORD_ID: ordId },
            relations: { details: true },
        });
        if (!order) {
            throw new NotFoundException(`ไม่พบข้อมูลคำสั่งซื้อ ID #${ordId}`);
        }

        if (!EDITABLE_DRAFT_STATUSES.includes(order.ORD_STATUS as OrderStatus)) {
            throw new BadRequestException(
                `ไม่สามารถแก้ไข PO สถานะ '${OrderStatusNameMap[order.ORD_STATUS]}' ได้ (แก้ไขได้เฉพาะ DRAFT_APPROVAL, RETURNED, REJECTED)`,
            );
        }

        if (dto.buyerComment !== undefined)
            order.ORD_BUYERCOMMENT = dto.buyerComment;
        if (dto.shipTo !== undefined) order.ORD_SHIPTO = dto.shipTo;
        if (dto.shipBy !== undefined) order.ORD_SHIPBY = dto.shipBy;
        if (dto.payment !== undefined) order.ORD_PAYMENT = dto.payment;
        if (dto.trade !== undefined) order.ORD_TRADE = dto.trade;

        const detailMap = new Map(
            (order.details || []).map((d) => [d.ORDD_ID, d]),
        );

        if (dto.items && dto.items.length > 0) {
            for (const itemDto of dto.items) {
                const detail = detailMap.get(itemDto.orddId);
                if (!detail) {
                    throw new NotFoundException(
                        `ไม่พบรายการสินค้า ORDD_ID #${itemDto.orddId} ใน PO #${ordId}`,
                    );
                }
                if (itemDto.description !== undefined)
                    detail.ORDD_DESCRIPTION = itemDto.description;
                if (itemDto.extraDesc !== undefined)
                    detail.ORDD_EXTRADESC = itemDto.extraDesc;
                if (itemDto.refDesc !== undefined)
                    detail.ORDD_REFDESC = itemDto.refDesc;
                if (itemDto.drawing !== undefined)
                    detail.ORDD_DRAWING = itemDto.drawing;
                if (itemDto.boi !== undefined) detail.ORDD_BOI = itemDto.boi;
                if (itemDto.boiDesc !== undefined)
                    detail.ORDD_BOIDESC = itemDto.boiDesc;
                if (itemDto.qty !== undefined) detail.ORDD_QTY = itemDto.qty;
                if (itemDto.unit !== undefined) detail.ORDD_UNIT = itemDto.unit;
                if (itemDto.price !== undefined)
                    detail.ORDD_PRICE = itemDto.price;
                if (itemDto.dueDate !== undefined)
                    detail.ORDD_DUEDATE = new Date(itemDto.dueDate);
                if (itemDto.buyerComment !== undefined)
                    detail.ORDD_BUYERCOMMENT = itemDto.buyerComment;
                if (itemDto.cancel !== undefined)
                    detail.ORDD_CANCEL = itemDto.cancel;

                await this.detailRepo.save(detail);
            }
        }

        // Recalculate ORD_AMOUNT from non-cancelled details
        const refreshedDetails = await this.detailRepo.find({
            where: { ORDERS_ID: ordId },
        });
        const newAmount = Number(
            refreshedDetails
                .filter((d) => Number(d.ORDD_CANCEL) !== 1)
                .reduce(
                    (sum, d) => sum + Number(d.ORDD_QTY) * Number(d.ORDD_PRICE),
                    0,
                )
                .toFixed(4),
        );

        order.ORD_AMOUNT = newAmount;
        order.ORD_LASTUPDATE = new Date();
        await this.ordersRepo.save(order);

        return {
            ordId: order.ORD_ID,
            poNo: order.ORD_PONO,
            docRev: order.ORD_DOCREV,
            revision: order.ORD_REVISION,
            totalAmount: newAmount,
            currency: order.ORD_CURRENCY,
            status: OrderStatusNameMap[order.ORD_STATUS],
        };
    }

    /**
     * รับ Callback จาก Oracle Webform Outbox (Idempotent by eventId)
     */
    async handleApprovalCallback(dto: ApprovalCallbackDto) {
        // 1. Idempotency check
        const alreadyProcessed = await this.eventRepo.findOne({
            where: { EVENT_ID: dto.eventId },
        });
        if (alreadyProcessed) {
            return {
                processed: true,
                duplicate: true,
                eventId: dto.eventId,
                ordId: alreadyProcessed.ORD_ID,
            };
        }

        const order = await this.ordersRepo.findOne({
            where: { ORD_ID: dto.ordId },
        });
        if (!order) {
            throw new NotFoundException(
                `ไม่พบข้อมูลคำสั่งซื้อ ID #${dto.ordId}`,
            );
        }

        const now = dto.actionAt ? new Date(dto.actionAt) : new Date();

        // Sync Webform reference key if provided
        if (dto.nfrmno !== undefined) order.WF_NFRMNO = dto.nfrmno;
        if (dto.vorgno !== undefined) order.WF_VORGNO = dto.vorgno;
        if (dto.cyear !== undefined) order.WF_CYEAR = dto.cyear;
        if (dto.cyear2 !== undefined) order.WF_CYEAR2 = dto.cyear2;
        if (dto.nrunno !== undefined) order.WF_NRUNNO = dto.nrunno;

        let auditEvent = '';
        let auditCode = '';

        switch (dto.eventType) {
            case 'SUBMITTED': {
                order.ORD_STATUS = OrderStatus.PENDING_APPROVAL;
                auditEvent = 'PO Submitted to Webform Approval';
                auditCode = 'PO_WEBFORM_SUBMITTED';
                break;
            }
            case 'RETURNED': {
                order.ORD_STATUS = OrderStatus.RETURNED;
                auditEvent = 'PO Returned by Approver';
                auditCode = 'PO_WEBFORM_RETURNED';
                break;
            }
            case 'REJECTED': {
                order.ORD_STATUS = OrderStatus.REJECTED;
                auditEvent = 'PO Rejected by Approver';
                auditCode = 'PO_WEBFORM_REJECTED';
                break;
            }
            case 'APPROVED': {
                // Find previous active revision for the same PO number
                const prevActiveOrders = await this.ordersRepo.find({
                    where: {
                        ORD_PONO: order.ORD_PONO,
                        ORD_LATEST: 1,
                    },
                });

                let maxPrevRev = 0;
                for (const prev of prevActiveOrders) {
                    if (prev.ORD_ID !== order.ORD_ID) {
                        if (Number(prev.ORD_REVISION) > maxPrevRev) {
                            maxPrevRev = Number(prev.ORD_REVISION);
                        }
                        prev.ORD_LATEST = 0;
                        prev.ORD_LASTUPDATE = now;
                        await this.ordersRepo.save(prev);
                    }
                }

                // Increment ORD_REVISION ONLY on Manager Approved!
                order.ORD_REVISION = maxPrevRev + 1;
                order.ORD_LATEST = 1;
                order.ORD_STATUS = OrderStatus.ISSUED;
                order.APPROVED_AT = now;
                order.APPROVED_BY = dto.actorEmpNo || null;

                auditEvent = `PO Approved on Webform (Rev.${order.ORD_REVISION})`;
                auditCode = 'PO_APPROVED_WEBFORM';
                break;
            }
        }

        order.ORD_LASTUPDATE = now;
        await this.ordersRepo.save(order);

        await this.eventRepo.save(
            this.eventRepo.create({
                EVENT_ID: dto.eventId,
                ORD_ID: order.ORD_ID,
                FORM_KEY: dto.formKey,
                EVENT_TYPE: dto.eventType,
                ACTOR_EMPNO: dto.actorEmpNo ?? null,
                PAYLOAD_JSON: JSON.stringify(dto),
                PROCESSED_AT: now,
            }),
        );

        await this.auditRepo.save(
            this.auditRepo.create({
                PO_ID: order.ORD_ID,
                WORKFLOW_EVENT: auditEvent,
                ACTION_CODE: auditCode,
                ACTOR_NAME: dto.actorName || dto.actorEmpNo || 'Webform Approver',
                ACTOR_ORG: `Webform ${dto.formKey}`,
                IP_ADDRESS: '127.0.0.1',
                SESSION_ID: `#WF-${dto.formKey}`,
                DETAILS: dto.remark || `Event ${dto.eventType} synced from Webform`,
                STATUS: OrderStatusNameMap[order.ORD_STATUS],
                CREATED_AT: now,
            }),
        );

        return {
            processed: true,
            duplicate: false,
            eventId: dto.eventId,
            ordId: order.ORD_ID,
            poNo: order.ORD_PONO,
            revision: order.ORD_REVISION,
            docRev: order.ORD_DOCREV,
            latest: order.ORD_LATEST,
            status: OrderStatusNameMap[order.ORD_STATUS],
            approvedAt: order.APPROVED_AT,
        };
    }

    /**
     * Post-Approval Revise: Clone PO ที่ Approved แล้วเป็น ORD_ID ใหม่ (ORD_DOCREV + 1) และสร้าง Webform ใบใหม่
     */
    async reviseApprovedOrder(ordId: number, currentUser?: Users) {
        if (currentUser && isVendorUser(currentUser)) {
            throw new ForbiddenException(
                'เฉพาะเจ้าหน้าที่ AMEC เท่านั้นที่สามารถสร้างใบ Revise PO ได้',
            );
        }

        const sourceOrder = await this.ordersRepo.findOne({
            where: { ORD_ID: ordId },
            relations: { details: true },
        });
        if (!sourceOrder) {
            throw new NotFoundException(`ไม่พบข้อมูลคำสั่งซื้อ ID #${ordId}`);
        }

        if (
            sourceOrder.ORD_STATUS < OrderStatus.ISSUED ||
            sourceOrder.ORD_STATUS > OrderStatus.CLOSED
        ) {
            throw new BadRequestException(
                `สามารถ Revise สร้างฟอร์มใหม่ได้เฉพาะ PO ที่ผ่านการอนุมัติแล้วเท่านั้น (สถานะปัจจุบัน: ${OrderStatusNameMap[sourceOrder.ORD_STATUS]})`,
            );
        }

        // Prevent parallel draft revisions for the same PO number
        const existingInFlight = await this.ordersRepo.findOne({
            where: {
                ORD_PONO: sourceOrder.ORD_PONO,
                ORD_STATUS: In(IN_FLIGHT_APPROVAL_STATUSES),
            },
        });
        if (existingInFlight) {
            throw new ConflictException(
                `ใบสั่งซื้อ '${sourceOrder.ORD_PONO}' มีรายการ Revise ค้างรออนุมัติอยู่แล้ว (ORD_ID #${existingInFlight.ORD_ID})`,
            );
        }

        // Compute next ORD_DOCREV
        const allRevs = await this.ordersRepo.find({
            where: { ORD_PONO: sourceOrder.ORD_PONO },
            select: { ORD_ID: true, ORD_DOCREV: true },
        });
        const maxDocRev = allRevs.reduce(
            (max, r) => Math.max(max, Number(r.ORD_DOCREV || 0)),
            0,
        );
        const now = new Date();

        // Clone header (keep ORD_REVISION unchanged until Manager Approved; ORD_LATEST = 0)
        const clonedOrder = this.ordersRepo.create({
            PARENT_ORD_ID: sourceOrder.ORD_ID,
            ORD_PONO: sourceOrder.ORD_PONO,
            ORD_REVISION: sourceOrder.ORD_REVISION,
            ORD_DOCREV: maxDocRev + 1,
            ORD_TYPE: sourceOrder.ORD_TYPE,
            ORD_PODATE: sourceOrder.ORD_PODATE,
            ORD_REFNO: sourceOrder.ORD_REFNO,
            ORD_SHIPTO: sourceOrder.ORD_SHIPTO,
            ORD_SHIPBY: sourceOrder.ORD_SHIPBY,
            ORD_CURRENCY: sourceOrder.ORD_CURRENCY,
            ORD_PAYMENT: sourceOrder.ORD_PAYMENT,
            ORD_TRADE: sourceOrder.ORD_TRADE,
            VENDORCODE: sourceOrder.VENDORCODE,
            VENDOR: sourceOrder.VENDOR,
            ADDR: sourceOrder.ADDR,
            BUYERCODE: sourceOrder.BUYERCODE,
            BUYER: sourceOrder.BUYER,
            ORD_AMOUNT: sourceOrder.ORD_AMOUNT,
            ORD_STATUS: OrderStatus.DRAFT_APPROVAL,
            ORD_BUYERCOMMENT: sourceOrder.ORD_BUYERCOMMENT,
            ORD_VENDORCOMMENT: null,
            ORD_CLOSED: 0,
            ORD_LATEST: 0,
            ORD_LASTUPDATE: now,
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
        });

        const savedClone = await this.ordersRepo.save(clonedOrder);

        // Clone line items
        const clonedDetails = (sourceOrder.details || []).map((d) =>
            this.detailRepo.create({
                ORDERS_ID: savedClone.ORD_ID,
                ORDD_LINE: d.ORDD_LINE,
                ORDD_ITEM: d.ORDD_ITEM,
                ORDD_ITEMCODE: d.ORDD_ITEMCODE,
                ORDD_DESCRIPTION: d.ORDD_DESCRIPTION,
                ORDD_EXTRADESC: d.ORDD_EXTRADESC,
                ORDD_REFDESC: d.ORDD_REFDESC,
                ORDD_DRAWING: d.ORDD_DRAWING,
                ORDD_BOI: d.ORDD_BOI,
                ORDD_BOIDESC: d.ORDD_BOIDESC,
                ORDD_QTY: d.ORDD_QTY,
                ORDD_UNIT: d.ORDD_UNIT,
                ORDD_PRICE: d.ORDD_PRICE,
                ORDD_DUEDATE: d.ORDD_DUEDATE,
                ORDD_SHIPPED_QTY: d.ORDD_SHIPPED_QTY,
                ORDD_RECEIVED_QTY: d.ORDD_RECEIVED_QTY,
                ORDD_STATUS: d.ORDD_STATUS,
                ORDD_CANCEL: d.ORDD_CANCEL,
                ORDD_BUYERCOMMENT: d.ORDD_BUYERCOMMENT,
                ORDD_VENDORCOMMENT: d.ORDD_VENDORCOMMENT,
            }),
        );
        if (clonedDetails.length > 0) {
            await this.detailRepo.save(clonedDetails);
        }

        await this.auditRepo.save(
            this.auditRepo.create({
                PO_ID: savedClone.ORD_ID,
                WORKFLOW_EVENT: `Created Revision Draft from ORD_ID #${sourceOrder.ORD_ID}`,
                ACTION_CODE: 'PO_REVISE_DRAFT_CREATED',
                ACTOR_NAME: currentUser?.USR_NAME || sourceOrder.BUYER || 'Buyer',
                ACTOR_ORG: 'AMEC Procurement',
                IP_ADDRESS: '127.0.0.1',
                SESSION_ID: '#SESS-REVISE',
                DETAILS: `Cloned PO ${sourceOrder.ORD_PONO} (Rev.${sourceOrder.ORD_REVISION}) into DOCREV ${savedClone.ORD_DOCREV}`,
                STATUS: 'DRAFT_APPROVAL',
                CREATED_AT: now,
            }),
        );

        const eventId = uuidv4();
        const payload = {
            eventId,
            ordId: savedClone.ORD_ID,
            ordPoNo: savedClone.ORD_PONO,
            ordDocRev: savedClone.ORD_DOCREV,
            ordRevision: savedClone.ORD_REVISION,
            ordType: savedClone.ORD_TYPE,
            vendorCode: savedClone.VENDORCODE,
            vendorName: savedClone.VENDORCODE,
            ordAmount: Number(savedClone.ORD_AMOUNT || 0),
            ordCurrency: savedClone.ORD_CURRENCY,
            buyerEmpNo: savedClone.BUYER || savedClone.BUYERCODE || '',
            isRevise: true,
            remark: savedClone.ORD_BUYERCOMMENT || '',
        };

        await this.outboxRepo.save(
            this.outboxRepo.create({
                EVENT_ID: eventId,
                ORD_ID: savedClone.ORD_ID,
                ACTION_TYPE: 'CREATE_DRAFT_FORM',
                PAYLOAD_JSON: JSON.stringify(payload),
                STATUS: 'PENDING',
                RETRY_COUNT: 0,
                CREATED_AT: now,
            }),
        );

        const webformSync = await this.dispatchOutboxEvent(eventId);

        return {
            parentOrdId: sourceOrder.ORD_ID,
            ordId: savedClone.ORD_ID,
            poNo: savedClone.ORD_PONO,
            docRev: savedClone.ORD_DOCREV,
            revision: savedClone.ORD_REVISION,
            status: OrderStatusNameMap[savedClone.ORD_STATUS],
            webformSync,
        };
    }

    /**
     * ส่ง Outbox Event ไปยัง Webform API (POST /purform/pur-po/draft)
     */
    async dispatchOutboxEvent(eventId: string) {
        const record = await this.outboxRepo.findOne({
            where: { EVENT_ID: eventId },
        });
        if (!record || record.STATUS === 'SYNCED') {
            return { synced: true, eventId };
        }

        const webformApiUrl = (
            process.env.WEBFORM_API_URL || 'http://localhost:3001'
        ).replace(/\/$/, '');
        const internalKey = process.env.INTERNAL_API_KEY?.trim();
        if (!internalKey) {
            throw new Error(
                'INTERNAL_API_KEY environment variable is required to dispatch outbox events',
            );
        }

        try {
            const payload = JSON.parse(record.PAYLOAD_JSON);
            const res = await fetch(`${webformApiUrl}/purform/pur-po/draft`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-internal-api-key': internalKey,
                    'Idempotency-Key': `PO-${payload.ordId}-REV-${payload.ordDocRev}`,
                },
                body: JSON.stringify(payload),
            });

            if (!res.ok) {
                const errText = await res.text();
                throw new Error(`HTTP ${res.status}: ${errText.slice(0, 500)}`);
            }

            const result: any = await res.json();
            const formKey = result?.data?.formKey || result?.formKey;
            const formUrl = result?.data?.formUrl || result?.formUrl;

            if (formKey) {
                await this.ordersRepo.update(
                    { ORD_ID: record.ORD_ID },
                    {
                        WF_NFRMNO: formKey.NFRMNO ?? null,
                        WF_VORGNO: formKey.VORGNO ?? null,
                        WF_CYEAR: formKey.CYEAR ?? null,
                        WF_CYEAR2: formKey.CYEAR2 ?? null,
                        WF_NRUNNO: formKey.NRUNNO ?? null,
                        ORD_LASTUPDATE: new Date(),
                    },
                );
            }

            record.STATUS = 'SYNCED';
            record.SYNCED_AT = new Date();
            record.LAST_ERROR = null;
            await this.outboxRepo.save(record);

            return {
                synced: true,
                eventId,
                formKey,
                formUrl,
            };
        } catch (err: any) {
            record.RETRY_COUNT = Number(record.RETRY_COUNT || 0) + 1;
            record.LAST_ERROR = String(err?.message || err).slice(0, 1000);
            if (record.RETRY_COUNT >= 20) {
                record.STATUS = 'FAILED';
            }
            await this.outboxRepo.save(record);
            this.logger.warn(
                `Failed to dispatch outbox ${eventId} (retry #${record.RETRY_COUNT}): ${record.LAST_ERROR}`,
            );
            return {
                synced: false,
                eventId,
                error: record.LAST_ERROR,
            };
        }
    }

    /**
     * Worker: Retry PENDING outbox records
     */
    async processPendingOutbox(limit = 20) {
        const pending = await this.outboxRepo.find({
            where: { STATUS: 'PENDING' },
            order: { CREATED_AT: 'ASC' },
            take: limit,
        });

        const results: Array<{ eventId: string; synced: boolean; error?: string }> =
            [];
        for (const item of pending) {
            const res = await this.dispatchOutboxEvent(item.EVENT_ID);
            results.push({
                eventId: item.EVENT_ID,
                synced: res.synced,
                error: res.error,
            });
        }
        return {
            checked: pending.length,
            results,
        };
    }
}
