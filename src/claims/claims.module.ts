import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ClaimMain } from '../entities/table/claim-main.entity.js';
import { ClaimItem } from '../entities/table/claim-item.entity.js';
import { ClaimAttachedFile } from '../entities/table/claim-attached-file.entity.js';
import { ClaimTrouble } from '../entities/table/claim-trouble.entity.js';
import { ClaimModel } from '../entities/table/claim-model.entity.js';
import { ClaimAmecOpinion } from '../entities/table/claim-amec-opinion.entity.js';
import { ClaimDocumentStatus } from '../entities/table/claim-document-status.entity.js';
import { Orders } from '../entities/table/orders.entity.js';
import { Vendors } from '../entities/table/vendors.entity.js';
import { MailModule } from '../common/mail/mail.module.js';
import { ClaimsRepository } from './claims.repository.js';
import { ClaimsService } from './claims.service.js';
import {
    ClaimsInternalController,
    OrderClaimsInternalController,
} from './claims-internal.controller.js';
import { ClaimsController } from './claims.controller.js';

@Module({
    imports: [
        TypeOrmModule.forFeature(
            [
                ClaimMain,
                ClaimItem,
                ClaimAttachedFile,
                ClaimTrouble,
                ClaimModel,
                ClaimAmecOpinion,
                ClaimDocumentStatus,
                Orders,
                Vendors,
            ],
            'dbConnection',
        ),
        MailModule,
    ],
    controllers: [
        ClaimsInternalController,
        OrderClaimsInternalController,
        ClaimsController,
    ],
    providers: [ClaimsRepository, ClaimsService],
    exports: [ClaimsService, ClaimsRepository],
})
export class ClaimsModule {}
