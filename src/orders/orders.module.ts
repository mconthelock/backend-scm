import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrdersController } from './orders.controller.js';
import { OrdersInternalController } from './orders-internal.controller.js';
import { OrdersService } from './orders.service.js';
import { OrdersRepository } from './orders.repository.js';
import { PoApprovalRuleService } from './po-approval-rule.service.js';
import { PoApprovalService } from './po-approval.service.js';
import { PoFulfillmentService } from './po-fulfillment.service.js';
import { OrdersCsvImportService } from './orders-csv-import.service.js';
import { OrdersCsvImportScheduler } from './orders-csv-import.scheduler.js';
import { MailModule } from '../common/mail/mail.module.js';
import { Orders } from '../entities/table/orders.entity.js';
import { OrdersDetail } from '../entities/table/orders_detail.js';
import { OrdersShipmentSchedule } from '../entities/table/orders-shipment-schedule.entity.js';
import { AdvanceShippingNotice } from '../entities/table/advance-shipping-notice.entity.js';
import { AsnItem } from '../entities/table/asn-item.entity.js';
import { OrdersAuditLog } from '../entities/table/orders-audit-log.entity.js';
import { PoApprovalRule } from '../entities/table/po-approval-rule.entity.js';
import { PoSyncOutbox } from '../entities/table/po-sync-outbox.entity.js';
import { PoApprovalEvent } from '../entities/table/po-approval-event.entity.js';
import { Users } from '../entities/table/users.entity.js';
import { Vendors } from '../entities/table/vendors.entity.js';
import { VendorsAddress } from '../entities/table/vendors-address.entity.js';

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
                Users,
                Vendors,
                VendorsAddress,
            ],
            'dbConnection',
        ),
        MailModule,
    ],
    controllers: [OrdersInternalController, OrdersController],
    providers: [
        OrdersService,
        OrdersRepository,
        PoApprovalRuleService,
        PoApprovalService,
        PoFulfillmentService,
        OrdersCsvImportService,
        OrdersCsvImportScheduler,
    ],
    exports: [
        OrdersService,
        OrdersRepository,
        PoApprovalRuleService,
        PoApprovalService,
        PoFulfillmentService,
        OrdersCsvImportService,
    ],
})
export class OrdersModule {}
