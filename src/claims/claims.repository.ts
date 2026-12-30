import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { BaseRepository } from '../common/helpers/base-repository.js';
import { ClaimMain } from '../entities/table/claim-main.entity.js';
import { ClaimItem } from '../entities/table/claim-item.entity.js';
import { ClaimAttachedFile } from '../entities/table/claim-attached-file.entity.js';
import { ClaimTrouble } from '../entities/table/claim-trouble.entity.js';
import { ClaimModel } from '../entities/table/claim-model.entity.js';
import { ClaimAmecOpinion } from '../entities/table/claim-amec-opinion.entity.js';
import { ClaimDocumentStatus } from '../entities/table/claim-document-status.entity.js';
import { Orders } from '../entities/table/orders.entity.js';
import { Vendors } from '../entities/table/vendors.entity.js';

@Injectable()
export class ClaimsRepository extends BaseRepository {
    constructor(@InjectDataSource('dbConnection') ds: DataSource) {
        super(ds);
    }

    get claimMainRepo() {
        return this.getRepository(ClaimMain);
    }

    get claimItemRepo() {
        return this.getRepository(ClaimItem);
    }

    get claimFileRepo() {
        return this.getRepository(ClaimAttachedFile);
    }

    get troubleRepo() {
        return this.getRepository(ClaimTrouble);
    }

    get modelRepo() {
        return this.getRepository(ClaimModel);
    }

    get opinionRepo() {
        return this.getRepository(ClaimAmecOpinion);
    }

    get docStatusRepo() {
        return this.getRepository(ClaimDocumentStatus);
    }

    get ordersRepo() {
        return this.getRepository(Orders);
    }

    get vendorsRepo() {
        return this.getRepository(Vendors);
    }

    async findMasters() {
        const [troubles, models, amecOpinions, documentStatuses] =
            await Promise.all([
                this.troubleRepo.find({
                    where: { TR_STATUS: '1' },
                    order: { TR_DESCRIPTION: 'ASC' },
                }),
                this.modelRepo.find({
                    where: { MD_STATUS: '1' },
                    order: { MD_DESCRIPTION: 'ASC' },
                }),
                this.opinionRepo.find({
                    where: { OP_STATUS: '1' },
                    order: { OP_DESCRIPTION: 'ASC' },
                }),
                this.docStatusRepo.find({
                    order: { DOCST_ID: 'ASC' },
                }),
            ]);

        return {
            troubles,
            models,
            amecOpinions,
            documentStatuses,
        };
    }

    async findByIdWithRelations(mainCsId: number) {
        return this.claimMainRepo.findOne({
            where: { MAIN_CSID: mainCsId },
            relations: { items: true, attachments: true },
        });
    }

    async findBySclNo(sclNo: string) {
        return this.claimMainRepo.findOne({
            where: [{ SCL_NO: sclNo }, { MAIN_CSNUM: sclNo }],
            relations: { items: true, attachments: true },
        });
    }

    async findByOrderId(ordId: number) {
        return this.claimMainRepo.find({
            where: { ORDER_POID: ordId },
            relations: { items: true, attachments: true },
            order: { MAIN_CSID: 'DESC' },
        });
    }

    async findForVendor(vendorId?: number | null, status?: number) {
        const qb = this.claimMainRepo
            .createQueryBuilder('c')
            .leftJoinAndSelect('c.items', 'items', "items.ITEM_STATUS = '1'")
            .leftJoinAndSelect('c.attachments', 'att', "att.CATT_STATUS = '1'")
            .where('c.MAIN_LATEST_FLG = :latest', { latest: 1 })
            .andWhere('c.DOCUMENT_STATUS != :cancelled', { cancelled: 17 });

        if (vendorId) {
            qb.andWhere('c.VENDOR_ID = :vendorId', { vendorId });
        }
        if (status) {
            qb.andWhere('c.DOCUMENT_STATUS = :status', { status });
        }

        return qb.orderBy('c.MAIN_CSID', 'DESC').getMany();
    }

    async findOrderWithDetails(ordId: number) {
        return this.ordersRepo.findOne({
            where: { ORD_ID: ordId },
            relations: { details: true },
        });
    }

    async replaceItems(mainCsId: number, items: Partial<ClaimItem>[]) {
        await this.claimItemRepo.delete({ MAIN_CSID: mainCsId });
        if (!items.length) return [];
        return this.claimItemRepo.save(
            items.map((item) =>
                this.claimItemRepo.create({
                    ...item,
                    MAIN_CSID: mainCsId,
                }),
            ),
        );
    }

    async replaceAttachments(
        mainCsId: number,
        files: Partial<ClaimAttachedFile>[],
    ) {
        await this.claimFileRepo.delete({ MAIN_CSID: mainCsId });
        if (!files.length) return [];
        return this.claimFileRepo.save(
            files.map((file) =>
                this.claimFileRepo.create({
                    ...file,
                    MAIN_CSID: mainCsId,
                }),
            ),
        );
    }
}
