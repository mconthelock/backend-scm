import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { BaseRepository } from '../common/helpers/base-repository.js';
import { Orders } from '../entities/table/orders.entity.js';
import { OrdersDetail } from '../entities/table/orders_detail.js';
import { OrdersShipmentSchedule } from '../entities/table/orders-shipment-schedule.entity.js';
import { AdvanceShippingNotice } from '../entities/table/advance-shipping-notice.entity.js';
import { AsnItem } from '../entities/table/asn-item.entity.js';
import { OrdersAuditLog } from '../entities/table/orders-audit-log.entity.js';

@Injectable()
export class OrdersRepository extends BaseRepository {
    constructor(@InjectDataSource('dbConnection') ds: DataSource) {
        super(ds);
    }

    get ordersRepo() {
        return this.getRepository(Orders);
    }

    get ordersDetailRepo() {
        return this.getRepository(OrdersDetail);
    }

    get scheduleRepo() {
        return this.getRepository(OrdersShipmentSchedule);
    }

    get asnRepo() {
        return this.getRepository(AdvanceShippingNotice);
    }

    get asnItemRepo() {
        return this.getRepository(AsnItem);
    }

    get auditLogRepo() {
        return this.getRepository(OrdersAuditLog);
    }

    async findOrderByIdOrPoNo(idOrPoNo: number | string) {
        const qb = this.ordersRepo
            .createQueryBuilder('order')
            .leftJoinAndSelect('order.details', 'details')
            .leftJoinAndSelect('details.shipmentSchedules', 'schedules');

        if (typeof idOrPoNo === 'number' || !isNaN(Number(idOrPoNo))) {
            qb.where('order.ORD_ID = :id', { id: Number(idOrPoNo) });
        } else {
            qb.where('order.ORD_PONO = :poNo', { poNo: idOrPoNo })
                .orderBy('order.ORD_LATEST', 'DESC')
                .addOrderBy('order.ORD_DOCREV', 'DESC');
        }

        return qb.getOne();
    }

    async findDetailById(itemId: number) {
        return this.ordersDetailRepo.findOne({
            where: { ORDD_ID: itemId },
            relations: {
                shipmentSchedules: true,
                order: true,
            },
        });
    }

    async findSchedulesByItemId(itemId: number) {
        return this.scheduleRepo.find({
            where: { PO_ITEM_ID: itemId },
            order: { SPLIT_SEQ: 'ASC' },
        });
    }

    async findScheduleById(scheduleId: number) {
        return this.scheduleRepo.findOne({
            where: { ID: scheduleId },
            relations: { orderDetail: { order: true } },
        });
    }

    async saveSchedule(data: Partial<OrdersShipmentSchedule>) {
        const entity = this.scheduleRepo.create(data);
        return this.scheduleRepo.save(entity);
    }

    async deleteSchedule(scheduleId: number) {
        return this.scheduleRepo.delete({ ID: scheduleId });
    }

    async findAsnByNo(asnNo: string) {
        return this.asnRepo.findOne({
            where: { ASN_NO: asnNo },
            relations: { items: true },
        });
    }

    async findAsnsByPoId(poId: number) {
        return this.asnRepo.find({
            where: { PO_ID: poId },
            relations: { items: true },
            order: { CREATED_AT: 'DESC' },
        });
    }

    async findAsnsPaginated(options: {
        search?: string;
        poId?: number;
        poNo?: string;
        status?: string;
        startDate?: string;
        endDate?: string;
        vendorId?: number | null;
        page: number;
        limit: number;
    }): Promise<{
        asns: AdvanceShippingNotice[];
        ordersById: Map<number, Orders>;
        total: number;
    }> {
        const skip = (options.page - 1) * options.limit;
        const qb = this.asnRepo
            .createQueryBuilder('asn')
            .leftJoinAndSelect('asn.items', 'items')
            .innerJoin(Orders, 'ord', 'ord.ORD_ID = asn.PO_ID');

        if (options.vendorId !== null && options.vendorId !== undefined) {
            qb.andWhere('ord.VENDOR = :vendorId', {
                vendorId: options.vendorId,
            });
        }

        if (options.poId) {
            qb.andWhere('asn.PO_ID = :poId', { poId: options.poId });
        }

        if (options.poNo) {
            qb.andWhere('ord.ORD_PONO LIKE :poNo', {
                poNo: `%${options.poNo.trim()}%`,
            });
        }

        if (options.status) {
            qb.andWhere('asn.STATUS = :status', {
                status: options.status.toUpperCase(),
            });
        }

        if (options.search) {
            const kw = `%${options.search.trim()}%`;
            qb.andWhere(
                '(asn.ASN_NO LIKE :kw OR asn.BARCODE_TOKEN LIKE :kw OR asn.CARRIER_NAME LIKE :kw OR asn.TRUCK_PLATE_NO LIKE :kw OR asn.DRIVER_NAME LIKE :kw OR ord.ORD_PONO LIKE :kw)',
                { kw },
            );
        }

        if (options.startDate) {
            qb.andWhere('asn.DISPATCH_TIME >= :startDate', {
                startDate: new Date(`${options.startDate.slice(0, 10)}T00:00:00`),
            });
        }

        if (options.endDate) {
            qb.andWhere('asn.DISPATCH_TIME <= :endDate', {
                endDate: new Date(`${options.endDate.slice(0, 10)}T23:59:59`),
            });
        }

        qb.orderBy('asn.DISPATCH_TIME', 'DESC')
            .addOrderBy('asn.ASN_ID', 'DESC')
            .skip(skip)
            .take(options.limit);

        const [asns, total] = await qb.getManyAndCount();
        const poIds = [...new Set(asns.map((a) => a.PO_ID))];
        const ordersById = new Map<number, Orders>();

        if (poIds.length > 0) {
            const orders = await this.ordersRepo
                .createQueryBuilder('ord')
                .where('ord.ORD_ID IN (:...poIds)', { poIds })
                .getMany();
            for (const ord of orders) {
                ordersById.set(ord.ORD_ID, ord);
            }
        }

        return { asns, ordersById, total };
    }

    async saveAsn(data: Partial<AdvanceShippingNotice>) {
        const entity = this.asnRepo.create(data);
        return this.asnRepo.save(entity);
    }

    async saveAsnItems(data: Partial<AsnItem>[]) {
        const entities = this.asnItemRepo.create(data);
        return this.asnItemRepo.save(entities);
    }

    async saveAuditLog(data: Partial<OrdersAuditLog>) {
        // Audit log เป็นแบบ Insert-Only ตามกฎ Audit Trail Immutability
        const entity = this.auditLogRepo.create(data);
        return this.auditLogRepo.save(entity);
    }

    async findAuditLogsByPoId(poId: number) {
        return this.auditLogRepo.find({
            where: { PO_ID: poId },
            order: { CREATED_AT: 'DESC' },
        });
    }
}
