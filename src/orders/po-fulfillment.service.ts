import {
    BadRequestException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import { OrdersRepository } from './orders.repository.js';
import { OrderStatus, OrderStatusNameMap } from './dto/order-status.enum.js';
import { ReceiveSyncOrderDto } from './dto/receive-sync-order.dto.js';
import { CloseOrderDto } from './dto/close-order.dto.js';
import { ReopenOrderDto } from './dto/reopen-order.dto.js';
import { DebitNoteAdjustOrderDto } from './dto/debit-note-adjust-order.dto.js';
import { OrdersDetail } from '../entities/table/orders_detail.js';

const CLOSE_ACTION_CODES = new Set([
    'PO_AUTO_CLOSED',
    'PO_CLOSED',
    'PO_MANUAL_CLOSED',
]);

@Injectable()
export class PoFulfillmentService {
    constructor(private readonly ordersRepo: OrdersRepository) {}

    private toQty(value: number | string | null | undefined): number {
        return Number(Number(value ?? 0).toFixed(4));
    }

    private formatLineStatus(detail: OrdersDetail) {
        const orderedQty = this.toQty(detail.ORDD_QTY);
        const receivedQty = this.toQty(detail.ORDD_RECEIVED_QTY);
        const isCancelled = Number(detail.ORDD_CANCEL || 0) === 1;
        const remainingQty = isCancelled
            ? 0
            : this.toQty(Math.max(0, orderedQty - receivedQty));
        const isFulfilled = isCancelled || receivedQty >= orderedQty;

        return {
            orddId: detail.ORDD_ID,
            lineNo: detail.ORDD_LINE,
            itemCode: detail.ORDD_ITEMCODE,
            orderedQty,
            receivedQty,
            remainingQty,
            isCancelled,
            isFulfilled,
        };
    }

    /**
     * 1A.1: Sync ยอดรับสะสม (ORDD_RECEIVED_QTY) แบบ Transactional และ Idempotent
     */
    async syncReceivedQuantities(
        idOrPoNo: number | string,
        dto: ReceiveSyncOrderDto,
        ipAddress = '127.0.0.1',
    ) {
        const order = await this.ordersRepo.findOrderByIdOrPoNo(idOrPoNo);
        if (!order) {
            throw new NotFoundException(`Order '${idOrPoNo}' not found`);
        }

        if (
            order.ORD_STATUS === OrderStatus.CANCELLED ||
            order.ORD_STATUS === OrderStatus.REJECTED
        ) {
            throw new BadRequestException(
                `Cannot sync receiving for PO '${order.ORD_PONO}' in status ${OrderStatusNameMap[order.ORD_STATUS] || order.ORD_STATUS}`,
            );
        }

        const details = order.details || [];
        const detailMap = new Map<number, OrdersDetail>(
            details.map((d) => [d.ORDD_ID, d]),
        );

        const seenOrddIds = new Set<number>();
        const changedDetails: OrdersDetail[] = [];
        const changeSummary: Array<{
            orddId: number;
            lineNo: number;
            previousQty: number;
            newQty: number;
            totalReceivedQty?: number;
            openRejectQty?: number;
        }> = [];

        for (const item of dto.items) {
            if (seenOrddIds.has(item.orddId)) {
                throw new BadRequestException(
                    `Duplicate orddId '${item.orddId}' in receive-sync payload`,
                );
            }
            seenOrddIds.add(item.orddId);

            const detail = detailMap.get(item.orddId);
            if (!detail) {
                throw new BadRequestException(
                    `Order line '${item.orddId}' does not belong to PO '${order.ORD_PONO}'`,
                );
            }

            const previousQty = this.toQty(detail.ORDD_RECEIVED_QTY);
            const nextQty = this.toQty(item.netGoodQty);

            if (previousQty !== nextQty) {
                detail.ORDD_RECEIVED_QTY = nextQty;
                changedDetails.push(detail);
                changeSummary.push({
                    orddId: detail.ORDD_ID,
                    lineNo: detail.ORDD_LINE,
                    previousQty,
                    newQty: nextQty,
                    totalReceivedQty:
                        item.totalReceivedQty !== undefined
                            ? this.toQty(item.totalReceivedQty)
                            : undefined,
                    openRejectQty:
                        item.openRejectQty !== undefined
                            ? this.toQty(item.openRejectQty)
                            : undefined,
                });
            }
        }

        if (changedDetails.length > 0) {
            await this.ordersRepo.ordersDetailRepo.save(changedDetails);

            order.ORD_LASTUPDATE = new Date();
            await this.ordersRepo.ordersRepo.save(order);

            await this.ordersRepo.saveAuditLog({
                PO_ID: order.ORD_ID,
                WORKFLOW_EVENT: 'PO Receiving Quantities Synced',
                ACTION_CODE: 'PO_RECEIVE_SYNCED',
                ACTOR_NAME: dto.actorEmpNo || 'SYSTEM',
                ACTOR_ORG: dto.sourceSystem,
                IP_ADDRESS: ipAddress,
                SESSION_ID: dto.latestDocNo || null,
                DETAILS: JSON.stringify({
                    sourceSystem: dto.sourceSystem,
                    latestDocNo: dto.latestDocNo || null,
                    changes: changeSummary,
                }),
                STATUS:
                    OrderStatusNameMap[order.ORD_STATUS] ||
                    String(order.ORD_STATUS),
            });
        }

        const formattedItems = details
            .slice()
            .sort((a, b) => a.ORDD_LINE - b.ORDD_LINE)
            .map((d) => this.formatLineStatus(d));
        const activeItems = formattedItems.filter((i) => !i.isCancelled);
        const allActiveLinesFulfilled =
            activeItems.length > 0 && activeItems.every((i) => i.isFulfilled);

        return {
            ordId: order.ORD_ID,
            poNo: order.ORD_PONO,
            status: order.ORD_STATUS,
            statusName:
                OrderStatusNameMap[order.ORD_STATUS] ||
                String(order.ORD_STATUS),
            isClosed: Boolean(order.ORD_CLOSED),
            changed: changedDetails.length > 0,
            allActiveLinesFulfilled,
            items: formattedItems,
        };
    }

    /**
     * 1A.2: Auto-Close PO เมื่อทุก Active Line (ORDD_CANCEL = 0) รับครบ 100%
     */
    async closeOrder(
        idOrPoNo: number | string,
        dto: CloseOrderDto = {},
        ipAddress = '127.0.0.1',
    ) {
        const order = await this.ordersRepo.findOrderByIdOrPoNo(idOrPoNo);
        if (!order) {
            throw new NotFoundException(`Order '${idOrPoNo}' not found`);
        }

        // Idempotent retry: หากปิดไปแล้วให้คืนสถานะเดิมโดยไม่เขียน Audit Log ซ้ำ
        if (
            order.ORD_STATUS === OrderStatus.CLOSED &&
            Number(order.ORD_CLOSED) === 1
        ) {
            return {
                ordId: order.ORD_ID,
                poNo: order.ORD_PONO,
                status: order.ORD_STATUS,
                statusName: OrderStatusNameMap[OrderStatus.CLOSED],
                isClosed: true,
                alreadyClosed: true,
                closedAt: order.CLOSED_AT
                    ? new Date(order.CLOSED_AT).toISOString()
                    : null,
                closedBy: order.CLOSED_BY ?? null,
            };
        }

        if (
            order.ORD_STATUS === OrderStatus.CANCELLED ||
            order.ORD_STATUS === OrderStatus.REJECTED
        ) {
            throw new BadRequestException(
                `Cannot close PO '${order.ORD_PONO}' in status ${OrderStatusNameMap[order.ORD_STATUS] || order.ORD_STATUS}`,
            );
        }

        const activeLines = (order.details || []).filter(
            (d) => Number(d.ORDD_CANCEL || 0) === 0,
        );
        if (activeLines.length === 0) {
            throw new BadRequestException(
                `Cannot close PO '${order.ORD_PONO}': no active order lines found`,
            );
        }

        const incompleteLines = activeLines
            .filter(
                (d) =>
                    this.toQty(d.ORDD_RECEIVED_QTY) < this.toQty(d.ORDD_QTY),
            )
            .map((d) => ({
                orddId: d.ORDD_ID,
                lineNo: d.ORDD_LINE,
                orderedQty: this.toQty(d.ORDD_QTY),
                receivedQty: this.toQty(d.ORDD_RECEIVED_QTY),
            }));

        if (incompleteLines.length > 0) {
            throw new BadRequestException({
                message: `Cannot close PO '${order.ORD_PONO}': ${incompleteLines.length} active line(s) have not reached 100% received quantity`,
                incompleteLines,
            });
        }

        const now = new Date();
        const sourceSystem = dto.sourceSystem || 'SYSTEM';
        const closedBy = dto.actorEmpNo || 'AUTO_CLOSE';

        order.ORD_STATUS = OrderStatus.CLOSED;
        order.ORD_CLOSED = 1;
        order.CLOSED_AT = now;
        order.CLOSED_BY = closedBy;
        order.ORD_LASTUPDATE = now;
        await this.ordersRepo.ordersRepo.save(order);

        await this.ordersRepo.saveAuditLog({
            PO_ID: order.ORD_ID,
            WORKFLOW_EVENT: 'PO Auto-Closed (100% Good Qty Received)',
            ACTION_CODE: 'PO_AUTO_CLOSED',
            ACTOR_NAME: dto.actorEmpNo || 'SYSTEM',
            ACTOR_ORG: sourceSystem,
            IP_ADDRESS: ipAddress,
            SESSION_ID: dto.latestDocNo || null,
            DETAILS: JSON.stringify({
                closeMode: 'AUTO_CLOSE',
                sourceSystem,
                latestDocNo: dto.latestDocNo || null,
                reason:
                    dto.reason ||
                    'All active order lines received 100% good quantity',
                activeLineCount: activeLines.length,
            }),
            STATUS: OrderStatusNameMap[OrderStatus.CLOSED],
        });

        return {
            ordId: order.ORD_ID,
            poNo: order.ORD_PONO,
            status: OrderStatus.CLOSED,
            statusName: OrderStatusNameMap[OrderStatus.CLOSED],
            isClosed: true,
            alreadyClosed: false,
            closedAt: now.toISOString(),
            closedBy,
        };
    }

    /**
     * 1A.3: Reopen PO ที่ปิดด้วย AUTO_CLOSE กลับเป็น PARTIAL_SHIPPED (4)
     */
    async reopenOrder(
        idOrPoNo: number | string,
        dto: ReopenOrderDto = {},
        ipAddress = '127.0.0.1',
    ) {
        const order = await this.ordersRepo.findOrderByIdOrPoNo(idOrPoNo);
        if (!order) {
            throw new NotFoundException(`Order '${idOrPoNo}' not found`);
        }

        const auditLogs = await this.ordersRepo.findAuditLogsByPoId(
            order.ORD_ID,
        );
        const latestCloseOrReopenLog = auditLogs.find(
            (l) =>
                CLOSE_ACTION_CODES.has(l.ACTION_CODE) ||
                l.ACTION_CODE === 'PO_REOPENED',
        );

        // Idempotent retry: หากเพิ่ง Reopen ไปแล้วและสถานะยังเป็น PARTIAL_SHIPPED
        if (
            order.ORD_STATUS === OrderStatus.PARTIAL_SHIPPED &&
            Number(order.ORD_CLOSED) === 0 &&
            latestCloseOrReopenLog?.ACTION_CODE === 'PO_REOPENED'
        ) {
            return {
                ordId: order.ORD_ID,
                poNo: order.ORD_PONO,
                status: order.ORD_STATUS,
                statusName: OrderStatusNameMap[OrderStatus.PARTIAL_SHIPPED],
                isClosed: false,
                alreadyReopened: true,
                reopenedAt: latestCloseOrReopenLog.CREATED_AT
                    ? new Date(latestCloseOrReopenLog.CREATED_AT).toISOString()
                    : null,
            };
        }

        if (
            order.ORD_STATUS !== OrderStatus.CLOSED ||
            Number(order.ORD_CLOSED) !== 1
        ) {
            throw new BadRequestException(
                `Cannot reopen PO '${order.ORD_PONO}': PO is not currently closed`,
            );
        }

        const wasAutoClosed =
            latestCloseOrReopenLog?.ACTION_CODE === 'PO_AUTO_CLOSED';
        if (!wasAutoClosed) {
            throw new BadRequestException(
                `Cannot reopen PO '${order.ORD_PONO}': only POs closed by AUTO_CLOSE can be reopened`,
            );
        }

        const now = new Date();
        const sourceSystem = dto.sourceSystem || 'SYSTEM';

        order.ORD_STATUS = OrderStatus.PARTIAL_SHIPPED;
        order.ORD_CLOSED = 0;
        order.CLOSED_AT = null;
        order.CLOSED_BY = null;
        order.ORD_LASTUPDATE = now;
        await this.ordersRepo.ordersRepo.save(order);

        await this.ordersRepo.saveAuditLog({
            PO_ID: order.ORD_ID,
            WORKFLOW_EVENT: 'PO Reopened from Auto-Close',
            ACTION_CODE: 'PO_REOPENED',
            ACTOR_NAME: dto.actorEmpNo || 'SYSTEM',
            ACTOR_ORG: sourceSystem,
            IP_ADDRESS: ipAddress,
            SESSION_ID: dto.latestDocNo || null,
            DETAILS: JSON.stringify({
                previousStatus: OrderStatus.CLOSED,
                newStatus: OrderStatus.PARTIAL_SHIPPED,
                sourceSystem,
                latestDocNo: dto.latestDocNo || null,
                reason:
                    dto.reason ||
                    'Reverse receiving transaction or QC claim reject after auto-close',
            }),
            STATUS: OrderStatusNameMap[OrderStatus.PARTIAL_SHIPPED],
        });

        return {
            ordId: order.ORD_ID,
            poNo: order.ORD_PONO,
            status: OrderStatus.PARTIAL_SHIPPED,
            statusName: OrderStatusNameMap[OrderStatus.PARTIAL_SHIPPED],
            isClosed: false,
            alreadyReopened: false,
            reopenedAt: now.toISOString(),
        };
    }

    /**
     * 3A.1: ปรับลดจำนวนสั่งซื้อ (ORDD_QTY) จากใบลดหนี้ (PUR-DBN) แบบ Transactional & Idempotent
     */
    async adjustQuantityByDebitNote(
        idOrPoNo: number | string,
        dto: DebitNoteAdjustOrderDto,
        ipAddress = '127.0.0.1',
    ) {
        const order = await this.ordersRepo.findOrderByIdOrPoNo(idOrPoNo);
        if (!order) {
            throw new NotFoundException(`Order '${idOrPoNo}' not found`);
        }

        const normalizedDbnNo = dto.dbnNo.trim();
        if (!normalizedDbnNo) {
            throw new BadRequestException('dbnNo must not be empty');
        }

        const details = order.details || [];
        const auditLogs = await this.ordersRepo.findAuditLogsByPoId(
            order.ORD_ID,
        );
        const existingDbnLog = auditLogs.find((log) => {
            if (log.ACTION_CODE !== 'PO_QTY_ADJUSTED_BY_DBN') return false;
            if (log.SESSION_ID === normalizedDbnNo) return true;
            if (!log.DETAILS) return false;
            try {
                const parsed = JSON.parse(log.DETAILS);
                return parsed?.dbnNo === normalizedDbnNo;
            } catch {
                return false;
            }
        });

        // Idempotent retry: ห้ามลดยอดซ้ำด้วย dbnNo เดิม
        if (existingDbnLog) {
            const formattedItems = details
                .slice()
                .sort((a, b) => a.ORDD_LINE - b.ORDD_LINE)
                .map((d) => this.formatLineStatus(d));
            const activeItems = formattedItems.filter((i) => !i.isCancelled);
            const allActiveLinesFulfilled =
                activeItems.length > 0 &&
                activeItems.every((i) => i.isFulfilled);
            const currentAmount = this.toQty(order.ORD_AMOUNT);

            return {
                ordId: order.ORD_ID,
                poNo: order.ORD_PONO,
                dbnNo: normalizedDbnNo,
                wfFormKey: dto.wfFormKey || null,
                sclNo: dto.sclNo || null,
                status: order.ORD_STATUS,
                statusName:
                    OrderStatusNameMap[order.ORD_STATUS] ||
                    String(order.ORD_STATUS),
                isClosed: Boolean(order.ORD_CLOSED),
                alreadyAdjusted: true,
                previousAmount: currentAmount,
                totalAmount: currentAmount,
                allActiveLinesFulfilled,
                adjustments: [],
                items: formattedItems,
            };
        }

        if (
            order.ORD_STATUS === OrderStatus.CANCELLED ||
            order.ORD_STATUS === OrderStatus.REJECTED ||
            order.ORD_STATUS === OrderStatus.CLOSED ||
            Number(order.ORD_CLOSED) === 1
        ) {
            throw new BadRequestException(
                `Cannot adjust quantity by debit note for PO '${order.ORD_PONO}' in status ${OrderStatusNameMap[order.ORD_STATUS] || order.ORD_STATUS}`,
            );
        }

        const detailMap = new Map<number, OrdersDetail>(
            details.map((d) => [d.ORDD_ID, d]),
        );

        const seenOrddIds = new Set<number>();
        const pendingUpdates: Array<{
            detail: OrdersDetail;
            previousQty: number;
            reduceQty: number;
            newQty: number;
            receivedQty: number;
            unitPrice: number;
        }> = [];

        for (const item of dto.items) {
            if (seenOrddIds.has(item.orddId)) {
                throw new BadRequestException(
                    `Duplicate orddId '${item.orddId}' in debit-note-adjust payload`,
                );
            }
            seenOrddIds.add(item.orddId);

            const reduceQty = this.toQty(item.reduceQty);
            if (reduceQty <= 0) {
                throw new BadRequestException(
                    `reduceQty must be greater than 0 for order line '${item.orddId}'`,
                );
            }

            const detail = detailMap.get(item.orddId);
            if (!detail) {
                throw new BadRequestException(
                    `Order line '${item.orddId}' does not belong to PO '${order.ORD_PONO}'`,
                );
            }

            if (Number(detail.ORDD_CANCEL || 0) === 1) {
                throw new BadRequestException(
                    `Cannot adjust cancelled order line '${item.orddId}' on PO '${order.ORD_PONO}'`,
                );
            }

            const previousQty = this.toQty(detail.ORDD_QTY);
            const receivedQty = this.toQty(detail.ORDD_RECEIVED_QTY);
            const newQty = this.toQty(previousQty - reduceQty);

            if (newQty < receivedQty) {
                throw new BadRequestException({
                    message: `Cannot reduce order line ${detail.ORDD_LINE} (orddId=${detail.ORDD_ID}) below received quantity: ${previousQty} - ${reduceQty} = ${newQty} < receivedQty ${receivedQty}`,
                    orddId: detail.ORDD_ID,
                    lineNo: detail.ORDD_LINE,
                    orderedQty: previousQty,
                    receivedQty,
                    reduceQty,
                    resultingQty: newQty,
                });
            }

            pendingUpdates.push({
                detail,
                previousQty,
                reduceQty,
                newQty,
                receivedQty,
                unitPrice: this.toQty(detail.ORDD_PRICE),
            });
        }

        const previousAmount = this.toQty(order.ORD_AMOUNT);
        const changedDetails: OrdersDetail[] = [];
        const adjustments: Array<{
            orddId: number;
            lineNo: number;
            itemCode: string | null;
            previousQty: number;
            reduceQty: number;
            newQty: number;
            receivedQty: number;
            unitPrice: number;
        }> = [];

        for (const update of pendingUpdates) {
            update.detail.ORDD_QTY = update.newQty;
            changedDetails.push(update.detail);
            adjustments.push({
                orddId: update.detail.ORDD_ID,
                lineNo: update.detail.ORDD_LINE,
                itemCode: update.detail.ORDD_ITEMCODE,
                previousQty: update.previousQty,
                reduceQty: update.reduceQty,
                newQty: update.newQty,
                receivedQty: update.receivedQty,
                unitPrice: update.unitPrice,
            });
        }

        await this.ordersRepo.ordersDetailRepo.save(changedDetails);

        const newAmount = this.toQty(
            details
                .filter((d) => Number(d.ORDD_CANCEL || 0) !== 1)
                .reduce(
                    (sum, d) =>
                        sum + Number(d.ORDD_QTY || 0) * Number(d.ORDD_PRICE || 0),
                    0,
                ),
        );

        const now = new Date();
        order.ORD_AMOUNT = newAmount;
        order.ORD_LASTUPDATE = now;
        await this.ordersRepo.ordersRepo.save(order);

        await this.ordersRepo.saveAuditLog({
            PO_ID: order.ORD_ID,
            WORKFLOW_EVENT: 'PO Quantity Adjusted by Debit Note',
            ACTION_CODE: 'PO_QTY_ADJUSTED_BY_DBN',
            ACTOR_NAME: dto.actorEmpNo || 'SYSTEM',
            ACTOR_ORG: 'PUR_DBN',
            IP_ADDRESS: ipAddress,
            SESSION_ID: normalizedDbnNo,
            DETAILS: JSON.stringify({
                dbnNo: normalizedDbnNo,
                wfFormKey: dto.wfFormKey || null,
                sclNo: dto.sclNo || null,
                previousAmount,
                newAmount,
                adjustments,
            }),
            STATUS:
                OrderStatusNameMap[order.ORD_STATUS] ||
                String(order.ORD_STATUS),
        });

        const formattedItems = details
            .slice()
            .sort((a, b) => a.ORDD_LINE - b.ORDD_LINE)
            .map((d) => this.formatLineStatus(d));
        const activeItems = formattedItems.filter((i) => !i.isCancelled);
        const allActiveLinesFulfilled =
            activeItems.length > 0 && activeItems.every((i) => i.isFulfilled);

        return {
            ordId: order.ORD_ID,
            poNo: order.ORD_PONO,
            dbnNo: normalizedDbnNo,
            wfFormKey: dto.wfFormKey || null,
            sclNo: dto.sclNo || null,
            status: order.ORD_STATUS,
            statusName:
                OrderStatusNameMap[order.ORD_STATUS] ||
                String(order.ORD_STATUS),
            isClosed: Boolean(order.ORD_CLOSED),
            alreadyAdjusted: false,
            previousAmount,
            totalAmount: newAmount,
            allActiveLinesFulfilled,
            adjustments,
            items: formattedItems,
        };
    }
}
