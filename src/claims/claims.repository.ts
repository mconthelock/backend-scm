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

    async findByWfFormKey(wfFormKey: string) {
        return this.claimMainRepo.findOne({
            where: { WF_FORM_KEY: wfFormKey },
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

    async findByOrderIds(ordIds: number[], openOnly = false) {
        if (!ordIds.length) return [];
        const qb = this.claimMainRepo
            .createQueryBuilder('c')
            .leftJoinAndSelect('c.items', 'items', "items.ITEM_STATUS = '1'")
            .leftJoinAndSelect('c.attachments', 'att', "att.CATT_STATUS = '1'")
            .where('c.ORDER_POID IN (:...ordIds)', { ordIds })
            .andWhere('c.MAIN_LATEST_FLG = :latest', { latest: 1 });
        if (openOnly) {
            qb.andWhere('c.DOCUMENT_STATUS IN (:...openStatuses)', {
                openStatuses: [10, 12, 13],
            });
        }
        return qb.orderBy('c.MAIN_CSID', 'DESC').getMany();
    }

    async countOpenClaims(): Promise<number> {
        return this.claimMainRepo
            .createQueryBuilder('c')
            .where('c.MAIN_LATEST_FLG = :latest', { latest: 1 })
            .andWhere('c.DOCUMENT_STATUS IN (:...openStatuses)', {
                openStatuses: [10, 12, 13],
            })
            .getCount();
    }

    async searchInternal(filter: {
        status?: string;
        poNo?: string;
        ordId?: number;
        keyword?: string;
        page?: number;
        limit?: number;
    }) {
        const page = Math.max(1, Number(filter.page) || 1);
        const limit = Math.min(200, Math.max(1, Number(filter.limit) || 50));

        const qb = this.claimMainRepo
            .createQueryBuilder('c')
            .leftJoinAndSelect('c.items', 'items')
            .leftJoinAndSelect('c.attachments', 'att')
            .where('c.MAIN_LATEST_FLG = :latest', { latest: 1 })
            .orderBy('c.MAIN_CSID', 'DESC');

        if (filter.poNo) {
            qb.andWhere('c.ORDER_PONUM = :poNo', { poNo: filter.poNo });
        }
        if (filter.ordId) {
            qb.andWhere('c.ORDER_POID = :ordId', {
                ordId: Number(filter.ordId),
            });
        }
        if (filter.keyword && filter.keyword.trim()) {
            const kw = `%${filter.keyword.trim().toUpperCase()}%`;
            qb.andWhere(
                '(UPPER(c.SCL_NO) LIKE :kw OR UPPER(c.MAIN_CSNUM) LIKE :kw OR UPPER(c.ORDER_PONUM) LIKE :kw OR UPPER(c.VENDORCODE) LIKE :kw)',
                { kw },
            );
        }

        const [rows, total] = await qb
            .skip((page - 1) * limit)
            .take(limit)
            .getManyAndCount();

        return {
            rows,
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit) || 1,
            },
        };
    }

    async findForVendor(
        vendorId?: number | null,
        status?: number,
        vendorCode?: string | null,
    ) {
        const qb = this.claimMainRepo
            .createQueryBuilder('c')
            .leftJoinAndSelect('c.items', 'items', "items.ITEM_STATUS = '1'")
            .leftJoinAndSelect('c.attachments', 'att', "att.CATT_STATUS = '1'")
            .where('c.MAIN_LATEST_FLG = :latest', { latest: 1 })
            .andWhere('c.DOCUMENT_STATUS >= :issued', { issued: 10 })
            .andWhere('c.DOCUMENT_STATUS NOT IN (:...excluded)', {
                excluded: [15, 17],
            });

        if (vendorId && vendorCode) {
            qb.andWhere(
                '(c.VENDOR_ID = :vendorId OR c.VENDORCODE = :vendorCode)',
                { vendorId, vendorCode },
            );
        } else if (vendorId) {
            qb.andWhere('c.VENDOR_ID = :vendorId', { vendorId });
        } else if (vendorCode) {
            qb.andWhere('c.VENDORCODE = :vendorCode', { vendorCode });
        }
        if (status) {
            qb.andWhere('c.DOCUMENT_STATUS = :status', { status });
        }

        return qb.orderBy('c.MAIN_CSID', 'DESC').getMany();
    }

    async searchForPortal(filter: {
        vendorId?: number | null;
        vendorCode?: string | null;
        statusTab?: string;
        keyword?: string;
        trouble?: string;
        page?: number;
        limit?: number;
    }) {
        const page = Math.max(1, Number(filter.page) || 1);
        const limit = Math.min(200, Math.max(1, Number(filter.limit) || 50));

        const qb = this.claimMainRepo
            .createQueryBuilder('c')
            .leftJoinAndSelect('c.items', 'items', "items.ITEM_STATUS = '1'")
            .leftJoinAndSelect('c.attachments', 'att', "att.CATT_STATUS = '1'")
            .where('c.MAIN_LATEST_FLG = :latest', { latest: 1 })
            .andWhere('c.DOCUMENT_STATUS >= :issued', { issued: 10 })
            .andWhere('c.DOCUMENT_STATUS NOT IN (:...excluded)', {
                excluded: [15, 17],
            })
            .orderBy('c.MAIN_CSID', 'DESC');

        if (filter.vendorId && filter.vendorCode) {
            qb.andWhere(
                '(c.VENDOR_ID = :vendorId OR c.VENDORCODE = :vendorCode)',
                {
                    vendorId: filter.vendorId,
                    vendorCode: filter.vendorCode,
                },
            );
        } else if (filter.vendorId) {
            qb.andWhere('c.VENDOR_ID = :vendorId', {
                vendorId: filter.vendorId,
            });
        } else if (filter.vendorCode) {
            qb.andWhere('c.VENDORCODE = :vendorCode', {
                vendorCode: filter.vendorCode,
            });
        }

        const tab = (filter.statusTab || '').toUpperCase();
        if (tab === 'QC_ASSIGNED') {
            qb.andWhere('c.DOCUMENT_STATUS = :docStatus', { docStatus: 10 });
        } else if (tab === 'VENDOR_ACKNOWLEDGED' || tab === '8D_SUBMITTED') {
            qb.andWhere('c.DOCUMENT_STATUS IN (:...ackStatuses)', {
                ackStatuses: [12, 13],
            });
        } else if (tab === 'CLOSED') {
            qb.andWhere('c.DOCUMENT_STATUS IN (:...closedStatuses)', {
                closedStatuses: [20, 21],
            });
        }

        if (filter.keyword && filter.keyword.trim()) {
            const kw = `%${filter.keyword.trim().toUpperCase()}%`;
            qb.andWhere(
                '(UPPER(c.MAIN_CSNUM) LIKE :kw OR UPPER(c.SCL_NO) LIKE :kw OR UPPER(c.ORDER_PONUM) LIKE :kw OR UPPER(c.VENDORCODE) LIKE :kw OR UPPER(c.MAIN_AMECOPINION) LIKE :kw)',
                { kw },
            );
        }

        const [rows, total] = await qb
            .skip((page - 1) * limit)
            .take(limit)
            .getManyAndCount();

        return {
            rows,
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit) || 1,
            },
        };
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
