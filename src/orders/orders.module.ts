import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrdersController } from './orders.controller.js';
import { OrdersInternalController } from './orders-internal.controller.js';
import { OrdersService } from './orders.service.js';
import { OrdersRepository } from './orders.repository.js';
import { PoApprovalRuleService } from './po-approval-rule.service.js';
import { PoApprovalService } from './po-approval.service.js';
import { PoFulfillmentService } from './po-fulfillment.service.js';
import { Orders } from '../entities/table/orders.entity.js';
import { OrdersDetail } from '../entities/table/orders_detail.js';
import { OrdersShipmentSchedule } from '../entities/table/orders-shipment-schedule.entity.js';
import { AdvanceShippingNotice } from '../entities/table/advance-shipping-notice.entity.js';
import { AsnItem } from '../entities/table/asn-item.entity.js';
import { OrdersAuditLog } from '../entities/table/orders-audit-log.entity.js';
import { PoApprovalRule } from '../entities/table/po-approval-rule.entity.js';
import { PoSyncOutbox } from '../entities/table/po-sync-outbox.entity.js';
import { PoApprovalEvent } from '../entities/table/po-approval-event.entity.js';

@Module({
    imports: [
        TypeOrmModule.forFeature(
            [
                Orders,
                OrdersDetail,
                OrdersShipmentSchedule,
                AdvanceShippingNotice,
                AsnItem,
                OrdersAuditLog,
                PoApprovalRule,
                PoSyncOutbox,
                PoApprovalEvent,
            ],
            'dbConnection',
        ),
    ],
    controllers: [OrdersInternalController, OrdersController],
    providers: [
        OrdersService,
        OrdersRepository,
        PoApprovalRuleService,
        PoApprovalService,
        PoFulfillmentService,
    ],
    exports: [
        OrdersService,
        OrdersRepository,
        PoApprovalRuleService,
        PoApprovalService,
        PoFulfillmentService,
    ],
})
export class OrdersModule {}
