import {
    BadRequestException,
    Injectable,
    Logger,
    NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClaimsRepository } from './claims.repository.js';
import { MailService } from '../common/mail/mail.service.js';
import {
    CLAIM_DOC_STATUS,
    ClaimMain,
} from '../entities/table/claim-main.entity.js';
import { PublishClaimDto } from './dto/publish-claim.dto.js';
import { CloseClaimDto } from './dto/close-claim.dto.js';
import { VendorRespondClaimDto } from './dto/vendor-respond-claim.dto.js';

@Injectable()
export class ClaimsService {
    private readonly logger = new Logger(ClaimsService.name);

    constructor(
        private readonly claimsRepo: ClaimsRepository,
        private readonly mailService: MailService,
        private readonly configService: ConfigService,
    ) {}

    private toNum(value: number | string | null | undefined): number {
        return Number(Number(value ?? 0).toFixed(4));
    }

    /**
     * 2A.1: Return CLAIM_TROUBLE, CLAIM_MODEL, CLAIM_AMECOPINION, CLAIM_DOCUMENT_STATUS
     */
    async getMasters() {
        const masters = await this.claimsRepo.findMasters();
        return {
            troubles: masters.troubles.map((t) => ({
                id: t.TR_ID,
                code: t.TR_CODE || t.TR_DESCRIPTION,
                description: t.TR_DESCRIPTION,
                status: t.TR_STATUS,
            })),
            models: masters.models.map((m) => ({
                id: m.MD_ID,
                code: m.MD_CODE || m.MD_DESCRIPTION,
                description: m.MD_DESCRIPTION,
                status: m.MD_STATUS,
            })),
            amecOpinions: masters.amecOpinions.map((o) => ({
                id: o.OP_ID,
                code: o.OP_CODE || o.OP_DESCRIPTION,
                description: o.OP_DESCRIPTION,
                status: o.OP_STATUS,
            })),
            documentStatuses: masters.documentStatuses.map((s) => ({
                id: s.DOCST_ID,
                description: s.DOCST_DESCRIPTION,
            })),
        };
    }

    private formatClaimResponse(
        claim: ClaimMain,
        statusMap?: Map<number, string>,
    ) {
        const activeItems = (claim.items || [])
            .filter((i) => String(i.ITEM_STATUS) === '1')
            .sort((a, b) => (a.ITEM_LINE || 0) - (b.ITEM_LINE || 0));
        const activeAttachments = (claim.attachments || []).filter(
            (f) => String(f.CATT_STATUS) === '1',
        );

        return {
            mainCsId: claim.MAIN_CSID,
            mainCsNum: claim.MAIN_CSNUM,
            revision: claim.MAIN_REVISION,
            sclNo: claim.SCL_NO || claim.MAIN_CSNUM,
            wfFormKey: claim.WF_FORM_KEY,
            ordId: claim.ORDER_POID,
            poNo: claim.ORDER_PONUM,
            vendorId: claim.VENDOR_ID,
            vendorCode: claim.VENDORCODE,
            currency: claim.MAIN_CURRENCY || claim.ORDER_POCURRENCY || 'THB',
            claimValue: this.toNum(claim.MAIN_VALUE),
            documentStatus: claim.DOCUMENT_STATUS,
            documentStatusText:
                statusMap?.get(claim.DOCUMENT_STATUS) ||
                String(claim.DOCUMENT_STATUS),
            amecOpinion: claim.MAIN_AMECOPINION,
            content: claim.MAIN_CONTENT,
            remark: claim.MAIN_REMARK,
            location: claim.MAIN_LOCATION,
            issueDate: claim.MAIN_ISSUEDATE
                ? new Date(claim.MAIN_ISSUEDATE).toISOString()
                : null,
            vendorResponse: {
                supplierStatus: claim.MAIN_SUPPLIER_STATUS,
                resolutionType: claim.MAIN_RESOLUTION_TYPE,
                replacementDate: claim.MAIN_REPLACEMENT_DATE
                    ? new Date(claim.MAIN_REPLACEMENT_DATE).toISOString()
                    : null,
                causeTrouble: claim.MAIN_CAUSE_TROUBLE,
                preventiveMeasures: claim.MAIN_PREVENTIVE_MEASURES,
                reqNgPart: claim.MAIN_REQ_NG_PART,
                rejectOpinion: claim.MAIN_OPINION_REJECT,
            },
            // Flat aliases for backward compatibility with SCM views / roadmap field names
            MAIN_SUPPLIER_STATUS: claim.MAIN_SUPPLIER_STATUS,
            MAIN_REPLACEMENT_DATE: claim.MAIN_REPLACEMENT_DATE
                ? new Date(claim.MAIN_REPLACEMENT_DATE).toISOString()
                : null,
            MAIN_CAUSE_TROUBLE: claim.MAIN_CAUSE_TROUBLE,
            MAIN_PREVENTIVE_MEASURES: claim.MAIN_PREVENTIVE_MEASURES,
            MAIN_RESOLUTION_TYPE: claim.MAIN_RESOLUTION_TYPE,
            items: activeItems.map((item) => ({
                itemId: item.ITEM_ID,
                itemLine: item.ITEM_LINE,
                orddId: item.ORDD_ID,
                poLineNo: item.ORDD_LINE,
                itemCategory:
                    !item.ORDD_ID && item.ORDD_ITEM ? item.ORDD_ITEM : null,
                itemCode: item.ORDD_ITEMCODE,
                itemName: item.ORDD_ITEM,
                description: item.ORDD_DESCRIPTION,
                drawing: item.ORDD_DRAWING,
                orderedQty: this.toNum(item.ORDD_QTY),
                receivedQty: this.toNum(item.ORDD_RECEIVED_QTY),
                rejectQty: this.toNum(item.ITEM_REJECT_QTY),
                unit: item.ORDD_UNIT,
                unitPrice:
                    item.ORDD_PRICE !== null && item.ORDD_PRICE !== undefined
                        ? this.toNum(item.ORDD_PRICE)
                        : null,
                claimValue:
                    item.ITEM_CLAIMVALUE !== null &&
                    item.ITEM_CLAIMVALUE !== undefined
                        ? this.toNum(item.ITEM_CLAIMVALUE)
                        : null,
                invoiceNo: item.ITEM_INVOICE,
                trouble: item.ITEM_TROUBLE,
                model: item.ITEM_MODEL,
                buyerComment: item.ITEM_BUYERCOMMENT,
            })),
            attachments: activeAttachments.map((f) => ({
                id: f.CATT_ID,
                fileName: f.CATT_FNAME,
                originalName: f.CATT_ONAME,
                fileSize: f.CATT_SIZE,
                fileType: f.CATT_TYPE,
            })),
        };
    }

    /**
     * 2A.2: Publish approved QA-SCL claim to SCM (CLAIM_MAIN + CLAIM_ITEM + CLAIM_ATTACHED_FILE)
     * with DOCUMENT_STATUS = 10 (Issued to Vendor) & vendor notification.
     */
    async publishClaim(dto: PublishClaimDto) {
        let order: any = null;
        if (dto.ordId) {
            order = await this.claimsRepo.findOrderWithDetails(dto.ordId);
            if (!order) {
                throw new NotFoundException(`Order '${dto.ordId}' not found`);
            }
        }

        const detailMap = new Map(
            ((order?.details as any[]) || []).map((d: any) => [d.ORDD_ID, d]),
        );

        let existing: ClaimMain | null = null;
        if (dto.mainCsId) {
            existing = await this.claimsRepo.findByIdWithRelations(dto.mainCsId);
        }
        if (!existing && dto.sclNo) {
            existing = await this.claimsRepo.findBySclNo(dto.sclNo);
        }

        let totalClaimValue = 0;
        const normalizedItems = dto.items.map((item, idx) => {
            const poDetail = item.orddId ? detailMap.get(item.orddId) : null;
            const hasExplicitPrice =
                item.unitPrice !== undefined && item.unitPrice !== null;
            const unitPrice = hasExplicitPrice
                ? this.toNum(item.unitPrice)
                : poDetail
                  ? this.toNum(poDetail.ORDD_PRICE)
                  : null;
            const claimValue =
                item.claimValue !== undefined && item.claimValue !== null
                    ? this.toNum(item.claimValue)
                    : unitPrice !== null
                      ? this.toNum(item.rejectQty * unitPrice)
                      : null;
            totalClaimValue += claimValue ?? 0;

            return {
                ORDD_ID: item.orddId ?? null,
                ORDD_LINE: item.lineNo ?? poDetail?.ORDD_LINE ?? idx + 1,
                ORDD_ITEMCODE: item.itemCode ?? poDetail?.ORDD_ITEMCODE ?? null,
                ORDD_ITEM:
                    item.itemName ??
                    item.itemCategory ??
                    poDetail?.ORDD_ITEM ??
                    null,
                ORDD_DESCRIPTION:
                    item.description ?? poDetail?.ORDD_DESCRIPTION ?? null,
                ORDD_DRAWING: item.drawing ?? poDetail?.ORDD_DRAWING ?? null,
                ORDD_QTY:
                    item.orderedQty ?? (poDetail ? this.toNum(poDetail.ORDD_QTY) : 0),
                ORDD_UNIT: item.unit ?? poDetail?.ORDD_UNIT ?? null,
                ORDD_PRICE: unitPrice,
                ORDD_RECEIVED_QTY:
                    item.receivedQty ??
                    (poDetail ? this.toNum(poDetail.ORDD_RECEIVED_QTY) : 0),
                ITEM_LINE: idx + 1,
                ITEM_REJECT_QTY: this.toNum(item.rejectQty),
                ITEM_CLAIMVALUE: claimValue,
                ITEM_INVOICE: item.invoiceNo ?? null,
                ITEM_TROUBLE: item.troubleCode ?? null,
                ITEM_MODEL: item.modelCode ?? null,
                ITEM_BUYERCOMMENT: item.defectDetail ?? null,
                ITEM_STATUS: '1',
                ITEM_DateDataModifyLast: new Date(),
            };
        });

        const now = new Date();
        const mainCsNum = existing?.MAIN_CSNUM || dto.sclNo;

        const claimMainEntity = existing
            ? Object.assign(existing, {
                  ORDER_POID: order?.ORD_ID ?? null,
                  ORDER_PONUM: dto.poNo || order?.ORD_PONO || null,
                  ORDER_PODATE: order?.ORD_PODATE ?? null,
                  ORDER_POCURRENCY: order?.ORD_CURRENCY ?? null,
                  MAIN_CURRENCY: dto.currency || order?.ORD_CURRENCY || 'THB',
                  MAIN_VALUE: this.toNum(totalClaimValue),
                  VENDORCODE: dto.vendorCode || order?.VENDORCODE || null,
                  VENDOR_ID: order?.VENDOR ?? existing.VENDOR_ID ?? null,
                  ADDR: order?.ADDR ?? existing.ADDR ?? null,
                  MAIN_AMECOPINION: dto.amecOpinion ?? existing.MAIN_AMECOPINION,
                  MAIN_CONTENT: dto.content ?? existing.MAIN_CONTENT,
                  MAIN_REMARK: dto.remark ?? existing.MAIN_REMARK,
                  MAIN_LOCATION: dto.location ?? existing.MAIN_LOCATION ?? (!order ? 'AMEC' : null),
                  MAIN_ISSUEDATE: dto.issueDate
                      ? new Date(dto.issueDate)
                      : existing.MAIN_ISSUEDATE || now,
                  DOCUMENT_STATUS:
                      existing.DOCUMENT_STATUS === CLAIM_DOC_STATUS.CLOSED_REPLACEMENT ||
                      existing.DOCUMENT_STATUS === CLAIM_DOC_STATUS.CLOSED_DEBIT_NOTE
                          ? existing.DOCUMENT_STATUS
                          : CLAIM_DOC_STATUS.ISSUED_TO_VENDOR,
                  MAIN_AMEC_STATUS: CLAIM_DOC_STATUS.ISSUED_TO_VENDOR,
                  MAIN_LATEST_FLG: 1,
                  WF_FORM_KEY: dto.wfFormKey ?? existing.WF_FORM_KEY,
                  SCL_NO: dto.sclNo,
                  MAIN_DATELASTUPDATE: now,
              })
            : this.claimsRepo.claimMainRepo.create({
                  MAIN_CSNUM: mainCsNum,
                  MAIN_REVISION: null,
                  ORDER_POID: order?.ORD_ID ?? null,
                  ORDER_PONUM: dto.poNo || order?.ORD_PONO || null,
                  ORDER_PODATE: order?.ORD_PODATE ?? null,
                  ORDER_POCURRENCY: order?.ORD_CURRENCY ?? null,
                  MAIN_CURRENCY: dto.currency || order?.ORD_CURRENCY || 'THB',
                  MAIN_VALUE: this.toNum(totalClaimValue),
                  VENDORCODE: dto.vendorCode || order?.VENDORCODE || null,
                  VENDOR_ID: order?.VENDOR ?? null,
                  ADDR: order?.ADDR ?? null,
                  MAIN_AMECOPINION: dto.amecOpinion ?? null,
                  MAIN_CONTENT: dto.content ?? null,
                  MAIN_REMARK: dto.remark ?? null,
                  MAIN_LOCATION: dto.location ?? (!order ? 'AMEC' : null),
                  MAIN_ISSUEDATE: dto.issueDate ? new Date(dto.issueDate) : now,
                  MAIN_LATEST_FLG: 1,
                  DOCUMENT_STATUS: CLAIM_DOC_STATUS.ISSUED_TO_VENDOR,
                  MAIN_AMEC_STATUS: CLAIM_DOC_STATUS.ISSUED_TO_VENDOR,
                  WF_FORM_KEY: dto.wfFormKey ?? null,
                  SCL_NO: dto.sclNo,
                  MAIN_DATELASTUPDATE: now,
              });

        const savedMain = await this.claimsRepo.claimMainRepo.save(claimMainEntity);
        await this.claimsRepo.replaceItems(savedMain.MAIN_CSID, normalizedItems);

        if (dto.attachments !== undefined) {
            await this.claimsRepo.replaceAttachments(
                savedMain.MAIN_CSID,
                dto.attachments.map((f) => ({
                    CATT_FNAME: f.fileName,
                    CATT_ONAME: f.originalName,
                    CATT_SIZE: f.fileSize ?? null,
                    CATT_TYPE: f.fileType ?? null,
                    CATT_STATUS: '1',
                    CATT_DATELASTUPDATE: now,
                })),
            );
        }

        // Best-effort vendor notification email (non-blocking)
        await this.notifyVendorClaimIssued(savedMain).catch((err) => {
            this.logger.warn(
                `Vendor claim notification skipped/failed for ${savedMain.MAIN_CSNUM}: ${(err as Error).message}`,
            );
        });

        return {
            mainCsId: savedMain.MAIN_CSID,
            mainCsNum: savedMain.MAIN_CSNUM,
            documentStatus: savedMain.DOCUMENT_STATUS,
            ordId: savedMain.ORDER_POID,
            poNo: savedMain.ORDER_PONUM,
            itemCount: normalizedItems.length,
            isUpdate: Boolean(existing),
        };
    }

    private async notifyVendorClaimIssued(claim: ClaimMain) {
        if (!claim.VENDOR_ID) return;
        const vendor = await this.claimsRepo.vendorsRepo.findOne({
            where: { VND_ID: claim.VENDOR_ID } as any,
        });
        const vendorEmail = (vendor as any)?.VND_EMAIL;
        if (!vendorEmail) return;

        const portalUrl =
            this.configService.get<string>('FRONTEND_URL') ||
            'http://localhost:8080/scm';
        const poLabel = claim.ORDER_PONUM || 'MANUAL';
        await this.mailService.sendMail({
            to: vendorEmail,
            subject: `[AMEC SCM] New Quality Claim Slip Issued: ${claim.MAIN_CSNUM} (PO ${poLabel})`,
            text:
                `Dear Supplier,\n\nA Quality Claim Slip (${claim.MAIN_CSNUM}) has been issued for PO ${poLabel}.\n` +
                `Please log in to the Mitsubishi Electric Supplier Portal to review the defect details and submit your response (Replacement or Debit Note):\n` +
                `${portalUrl}/claim/order/detail/${claim.MAIN_CSID}\n\nAMEC Quality Control & Procurement`,
        });
    }

    /**
     * Save DRAFT (1) or PENDING_APPROVAL (2) directly in SCM.CLAIM_MAIN / CLAIM_ITEM
     * (Hidden from Vendor Portal until DOCUMENT_STATUS = 10)
     */
    async saveDraftClaim(
        dto: PublishClaimDto & { documentStatus?: number },
    ) {
        let order: any = null;
        if (dto.ordId) {
            order = await this.claimsRepo.findOrderWithDetails(dto.ordId);
            if (!order) {
                throw new NotFoundException(`Order '${dto.ordId}' not found`);
            }
        }

        const detailMap = new Map(
            ((order?.details as any[]) || []).map((d: any) => [d.ORDD_ID, d]),
        );

        let existing: ClaimMain | null = null;
        if (dto.mainCsId) {
            existing = await this.claimsRepo.findByIdWithRelations(dto.mainCsId);
        }
        if (!existing && dto.wfFormKey) {
            existing = await this.claimsRepo.findByWfFormKey(dto.wfFormKey);
        }
        if (!existing && dto.sclNo) {
            existing = await this.claimsRepo.findBySclNo(dto.sclNo);
        }

        const targetDocStatus =
            dto.documentStatus === CLAIM_DOC_STATUS.DRAFT
                ? CLAIM_DOC_STATUS.DRAFT
                : CLAIM_DOC_STATUS.PENDING_APPROVAL;

        let totalClaimValue = 0;
        const normalizedItems = dto.items.map((item, idx) => {
            const poDetail = item.orddId ? detailMap.get(item.orddId) : null;
            const hasExplicitPrice =
                item.unitPrice !== undefined && item.unitPrice !== null;
            const unitPrice = hasExplicitPrice
                ? this.toNum(item.unitPrice)
                : poDetail
                  ? this.toNum(poDetail.ORDD_PRICE)
                  : null;
            const claimValue =
                item.claimValue !== undefined && item.claimValue !== null
                    ? this.toNum(item.claimValue)
                    : unitPrice !== null
                      ? this.toNum(item.rejectQty * unitPrice)
                      : null;
            totalClaimValue += claimValue ?? 0;

            return {
                ORDD_ID: item.orddId ?? null,
                ORDD_LINE: item.lineNo ?? poDetail?.ORDD_LINE ?? idx + 1,
                ORDD_ITEMCODE: item.itemCode ?? poDetail?.ORDD_ITEMCODE ?? null,
                ORDD_ITEM:
                    item.itemName ??
                    item.itemCategory ??
                    poDetail?.ORDD_ITEM ??
                    null,
                ORDD_DESCRIPTION:
                    item.description ?? poDetail?.ORDD_DESCRIPTION ?? null,
                ORDD_DRAWING: item.drawing ?? poDetail?.ORDD_DRAWING ?? null,
                ORDD_QTY:
                    item.orderedQty ??
                    (poDetail ? this.toNum(poDetail.ORDD_QTY) : 0),
                ORDD_UNIT: item.unit ?? poDetail?.ORDD_UNIT ?? null,
                ORDD_PRICE: unitPrice,
                ORDD_RECEIVED_QTY:
                    item.receivedQty ??
                    (poDetail ? this.toNum(poDetail.ORDD_RECEIVED_QTY) : 0),
                ITEM_LINE: idx + 1,
                ITEM_REJECT_QTY: this.toNum(item.rejectQty),
                ITEM_CLAIMVALUE: claimValue,
                ITEM_INVOICE: item.invoiceNo ?? null,
                ITEM_TROUBLE: item.troubleCode ?? null,
                ITEM_MODEL: item.modelCode ?? null,
                ITEM_BUYERCOMMENT: item.defectDetail ?? null,
                ITEM_STATUS: '1',
                ITEM_DateDataModifyLast: new Date(),
            };
        });

        const now = new Date();
        const mainCsNum = existing?.MAIN_CSNUM || dto.sclNo;

        const claimMainEntity = existing
            ? Object.assign(existing, {
                  ORDER_POID: order?.ORD_ID ?? null,
                  ORDER_PONUM: dto.poNo || order?.ORD_PONO || null,
                  ORDER_PODATE: order?.ORD_PODATE ?? null,
                  ORDER_POCURRENCY: order?.ORD_CURRENCY ?? null,
                  MAIN_CURRENCY: dto.currency || order?.ORD_CURRENCY || 'THB',
                  MAIN_VALUE: this.toNum(totalClaimValue),
                  VENDORCODE: dto.vendorCode || order?.VENDORCODE || null,
                  VENDOR_ID: order?.VENDOR ?? existing.VENDOR_ID ?? null,
                  ADDR: order?.ADDR ?? existing.ADDR ?? null,
                  MAIN_AMECOPINION: dto.amecOpinion ?? existing.MAIN_AMECOPINION,
                  MAIN_CONTENT: dto.content ?? existing.MAIN_CONTENT,
                  MAIN_REMARK: dto.remark ?? existing.MAIN_REMARK,
                  MAIN_LOCATION:
                      dto.location ?? existing.MAIN_LOCATION ?? (!order ? 'AMEC' : null),
                  MAIN_ISSUEDATE: dto.issueDate
                      ? new Date(dto.issueDate)
                      : existing.MAIN_ISSUEDATE || now,
                  DOCUMENT_STATUS: targetDocStatus,
                  MAIN_AMEC_STATUS: targetDocStatus,
                  MAIN_LATEST_FLG: 1,
                  WF_FORM_KEY: dto.wfFormKey ?? existing.WF_FORM_KEY,
                  SCL_NO: dto.sclNo || existing.SCL_NO,
                  MAIN_DATELASTUPDATE: now,
              })
            : this.claimsRepo.claimMainRepo.create({
                  MAIN_CSNUM: mainCsNum,
                  MAIN_REVISION: null,
                  ORDER_POID: order?.ORD_ID ?? null,
                  ORDER_PONUM: dto.poNo || order?.ORD_PONO || null,
                  ORDER_PODATE: order?.ORD_PODATE ?? null,
                  ORDER_POCURRENCY: order?.ORD_CURRENCY ?? null,
                  MAIN_CURRENCY: dto.currency || order?.ORD_CURRENCY || 'THB',
                  MAIN_VALUE: this.toNum(totalClaimValue),
                  VENDORCODE: dto.vendorCode || order?.VENDORCODE || null,
                  VENDOR_ID: order?.VENDOR ?? null,
                  ADDR: order?.ADDR ?? null,
                  MAIN_AMECOPINION: dto.amecOpinion ?? null,
                  MAIN_CONTENT: dto.content ?? null,
                  MAIN_REMARK: dto.remark ?? null,
                  MAIN_LOCATION: dto.location ?? (!order ? 'AMEC' : null),
                  MAIN_ISSUEDATE: dto.issueDate ? new Date(dto.issueDate) : now,
                  MAIN_LATEST_FLG: 1,
                  DOCUMENT_STATUS: targetDocStatus,
                  MAIN_AMEC_STATUS: targetDocStatus,
                  WF_FORM_KEY: dto.wfFormKey ?? null,
                  SCL_NO: dto.sclNo,
                  MAIN_DATELASTUPDATE: now,
              });

        const savedMain = await this.claimsRepo.claimMainRepo.save(claimMainEntity);
        await this.claimsRepo.replaceItems(savedMain.MAIN_CSID, normalizedItems);

        return this.getClaimDetail(savedMain.MAIN_CSID);
    }

    /**
     * Buyer updates unitPrice on CLAIM_ITEM and recalculates MAIN_VALUE
     */
    async updateItemPricing(
        mainCsId: number,
        items: Array<{ itemId: number; unitPrice: number; currency?: string }>,
    ) {
        const claim = await this.claimsRepo.findByIdWithRelations(mainCsId);
        if (!claim) {
            throw new NotFoundException(`Claim '${mainCsId}' not found`);
        }
        if (
            claim.DOCUMENT_STATUS !== CLAIM_DOC_STATUS.DRAFT &&
            claim.DOCUMENT_STATUS !== CLAIM_DOC_STATUS.PENDING_APPROVAL
        ) {
            throw new BadRequestException(
                `Cannot update pricing when claim is in status '${claim.DOCUMENT_STATUS}'`,
            );
        }

        const priceMap = new Map(items.map((p) => [Number(p.itemId), p]));
        let totalValue = 0;
        let nextCurrency = claim.MAIN_CURRENCY;

        for (const item of claim.items || []) {
            const p = priceMap.get(Number(item.ITEM_ID));
            if (p) {
                const unitPrice = this.toNum(p.unitPrice);
                item.ORDD_PRICE = unitPrice;
                item.ITEM_CLAIMVALUE = this.toNum(
                    this.toNum(item.ITEM_REJECT_QTY) * unitPrice,
                );
                item.ITEM_DateDataModifyLast = new Date();
                if (p.currency) nextCurrency = p.currency;
                await this.claimsRepo.claimItemRepo.save(item);
            }
            totalValue += this.toNum(item.ITEM_CLAIMVALUE);
        }

        claim.MAIN_VALUE = this.toNum(totalValue);
        claim.MAIN_CURRENCY = nextCurrency;
        claim.MAIN_DATELASTUPDATE = new Date();
        await this.claimsRepo.claimMainRepo.save(claim);

        return this.getClaimDetail(mainCsId);
    }

    /**
     * Update internal claim status (RETURNED -> 1, REJECTED -> 15, CANCELLED -> 17)
     */
    async updateClaimStatus(
        mainCsId: number,
        action: 'RETURNED' | 'REJECTED' | 'CANCELLED',
        remark?: string,
    ) {
        const claim = await this.claimsRepo.findByIdWithRelations(mainCsId);
        if (!claim) {
            throw new NotFoundException(`Claim '${mainCsId}' not found`);
        }

        const nextStatus =
            action === 'RETURNED'
                ? CLAIM_DOC_STATUS.DRAFT
                : action === 'REJECTED'
                  ? CLAIM_DOC_STATUS.REJECTED
                  : CLAIM_DOC_STATUS.CANCELLED;

        claim.DOCUMENT_STATUS = nextStatus;
        claim.MAIN_AMEC_STATUS = nextStatus;
        if (remark) {
            claim.MAIN_REMARK = remark;
        }
        claim.MAIN_DATELASTUPDATE = new Date();
        await this.claimsRepo.claimMainRepo.save(claim);

        return this.getClaimDetail(mainCsId);
    }

    async searchInternalClaims(filter: {
        status?: string;
        poNo?: string;
        ordId?: number;
        keyword?: string;
        page?: number;
        limit?: number;
    }) {
        const { rows, pagination } =
            await this.claimsRepo.searchInternal(filter);
        const statuses = await this.claimsRepo.docStatusRepo.find();
        const statusMap = new Map(
            statuses.map((s) => [s.DOCST_ID, s.DOCST_DESCRIPTION]),
        );
        return {
            data: rows.map((c) => this.formatClaimResponse(c, statusMap)),
            pagination,
        };
    }

    async getClaimByWfFormKey(wfFormKey: string) {
        const claim = await this.claimsRepo.findByWfFormKey(wfFormKey);
        if (!claim) return null;
        const statuses = await this.claimsRepo.docStatusRepo.find();
        const statusMap = new Map(
            statuses.map((s) => [s.DOCST_ID, s.DOCST_DESCRIPTION]),
        );
        return this.formatClaimResponse(claim, statusMap);
    }

    async getClaimBySclNo(sclNo: string) {
        const claim = await this.claimsRepo.findBySclNo(sclNo);
        if (!claim) return null;
        const statuses = await this.claimsRepo.docStatusRepo.find();
        const statusMap = new Map(
            statuses.map((s) => [s.DOCST_ID, s.DOCST_DESCRIPTION]),
        );
        return this.formatClaimResponse(claim, statusMap);
    }

    async getClaimsByOrderIds(ordIds: number[], openOnly = false) {
        const claims = await this.claimsRepo.findByOrderIds(ordIds, openOnly);
        const statuses = await this.claimsRepo.docStatusRepo.find();
        const statusMap = new Map(
            statuses.map((s) => [s.DOCST_ID, s.DOCST_DESCRIPTION]),
        );
        return claims.map((c) => this.formatClaimResponse(c, statusMap));
    }

    async countOpenClaims() {
        const count = await this.claimsRepo.countOpenClaims();
        return { count };
    }

    /**
     * 2A.3a: Get Claim Detail + Vendor Response by MAIN_CSID
     */
    async getClaimDetail(mainCsId: number) {
        const claim = await this.claimsRepo.findByIdWithRelations(mainCsId);
        if (!claim) {
            throw new NotFoundException(`Claim '${mainCsId}' not found`);
        }
        const statuses = await this.claimsRepo.docStatusRepo.find();
        const statusMap = new Map(
            statuses.map((s) => [s.DOCST_ID, s.DOCST_DESCRIPTION]),
        );
        return this.formatClaimResponse(claim, statusMap);
    }

    /**
     * 2A.3b: Get all Claims for an Order (by ORD_ID)
     */
    async getClaimsByOrder(ordId: number) {
        const claims = await this.claimsRepo.findByOrderId(ordId);
        const statuses = await this.claimsRepo.docStatusRepo.find();
        const statusMap = new Map(
            statuses.map((s) => [s.DOCST_ID, s.DOCST_DESCRIPTION]),
        );
        return claims.map((c) => this.formatClaimResponse(c, statusMap));
    }

    /**
     * 2A.4: Close Claim when Replacement is fully received or PUR-DBN is approved
     */
    async closeClaim(mainCsId: number, dto: CloseClaimDto = {}) {
        const claim = await this.claimsRepo.findByIdWithRelations(mainCsId);
        if (!claim) {
            throw new NotFoundException(`Claim '${mainCsId}' not found`);
        }

        const targetStatus =
            dto.resolutionType === 'DEBIT_NOTE'
                ? CLAIM_DOC_STATUS.CLOSED_DEBIT_NOTE
                : CLAIM_DOC_STATUS.CLOSED_REPLACEMENT;

        const alreadyClosed =
            claim.DOCUMENT_STATUS === CLAIM_DOC_STATUS.CLOSED_REPLACEMENT ||
            claim.DOCUMENT_STATUS === CLAIM_DOC_STATUS.CLOSED_DEBIT_NOTE;

        if (!alreadyClosed) {
            claim.DOCUMENT_STATUS = targetStatus;
            claim.MAIN_AMEC_STATUS = targetStatus;
            if (dto.resolutionType) {
                claim.MAIN_RESOLUTION_TYPE = dto.resolutionType;
            }
            if (dto.remark) {
                claim.MAIN_REMARK = claim.MAIN_REMARK
                    ? `${claim.MAIN_REMARK}\n[Closed] ${dto.remark}`
                    : `[Closed] ${dto.remark}`;
            }
            claim.MAIN_DATELASTUPDATE = new Date();
            await this.claimsRepo.claimMainRepo.save(claim);
        }

        return {
            mainCsId: claim.MAIN_CSID,
            mainCsNum: claim.MAIN_CSNUM,
            documentStatus: claim.DOCUMENT_STATUS,
            resolutionType: claim.MAIN_RESOLUTION_TYPE || dto.resolutionType || null,
            alreadyClosed,
        };
    }

    /**
     * Portal API: List claims for Vendor / Internal users
     */
    async listPortalClaims(
        vendorId?: number | null,
        status?: number,
        vendorCode?: string | null,
    ) {
        const claims = await this.claimsRepo.findForVendor(
            vendorId,
            status,
            vendorCode,
        );
        const statuses = await this.claimsRepo.docStatusRepo.find();
        const statusMap = new Map(
            statuses.map((s) => [s.DOCST_ID, s.DOCST_DESCRIPTION]),
        );
        return claims.map((c) => this.formatClaimResponse(c, statusMap));
    }

    /**
     * Portal API: KPI summary for /claim page
     */
    async getPortalSummary(
        vendorId?: number | null,
        vendorCode?: string | null,
    ) {
        const claims = await this.claimsRepo.findForVendor(
            vendorId,
            undefined,
            vendorCode,
        );
        let qcAssigned = 0;
        let submitted8d = 0;
        let closed = 0;
        for (const c of claims) {
            const st = Number(c.DOCUMENT_STATUS);
            if (st === CLAIM_DOC_STATUS.ISSUED_TO_VENDOR) {
                qcAssigned++;
            } else if (
                st === CLAIM_DOC_STATUS.VENDOR_ACCEPTED ||
                st === CLAIM_DOC_STATUS.VENDOR_REJECTED
            ) {
                submitted8d++;
            } else if (
                st === CLAIM_DOC_STATUS.CLOSED_REPLACEMENT ||
                st === CLAIM_DOC_STATUS.CLOSED_DEBIT_NOTE
            ) {
                closed++;
            }
        }
        return {
            total: claims.length,
            qcAssigned,
            vendorAcknowledged: submitted8d,
            submitted8d,
            closed,
        };
    }

    /**
     * Portal API: Search claims for /claim DataTable
     */
    async searchPortalClaims(filter: {
        vendorId?: number | null;
        vendorCode?: string | null;
        statusTab?: string;
        keyword?: string;
        trouble?: string;
        page?: number;
        limit?: number;
    }) {
        const { rows, pagination } =
            await this.claimsRepo.searchForPortal(filter);
        const statuses = await this.claimsRepo.docStatusRepo.find();
        const statusMap = new Map(
            statuses.map((s) => [s.DOCST_ID, s.DOCST_DESCRIPTION]),
        );
        return {
            data: rows.map((c) => this.formatClaimResponse(c, statusMap)),
            pagination,
        };
    }

    /**
     * Portal API: Detail with vendor IDOR & visibility guard
     */
    async getPortalClaimDetail(
        mainCsId: number,
        vendorId?: number | null,
        vendorCode?: string | null,
    ) {
        const claim = await this.claimsRepo.findByIdWithRelations(mainCsId);
        if (!claim) {
            throw new NotFoundException(`Claim '${mainCsId}' not found`);
        }
        const isVendorScope = Boolean(vendorId || vendorCode);
        if (isVendorScope) {
            if (claim.DOCUMENT_STATUS < CLAIM_DOC_STATUS.ISSUED_TO_VENDOR) {
                throw new NotFoundException(`Claim '${mainCsId}' not found`);
            }
            const ownsById = Boolean(
                vendorId && claim.VENDOR_ID && claim.VENDOR_ID === vendorId,
            );
            const ownsByCode = Boolean(
                vendorCode &&
                    claim.VENDORCODE &&
                    claim.VENDORCODE.toUpperCase() === vendorCode.toUpperCase(),
            );
            if (!ownsById && !ownsByCode) {
                throw new NotFoundException(`Claim '${mainCsId}' not found`);
            }
        }
        const statuses = await this.claimsRepo.docStatusRepo.find();
        const statusMap = new Map(
            statuses.map((s) => [s.DOCST_ID, s.DOCST_DESCRIPTION]),
        );
        return this.formatClaimResponse(claim, statusMap);
    }

    /**
     * Portal API (Phase 2D): Vendor submits Accept/Reject + Replacement/Debit Note response
     * and dispatches callback to api POST /pursys/claims/scm-vendor-response.
     */
    async submitVendorResponse(
        mainCsId: number,
        dto: VendorRespondClaimDto,
        vendorId?: number | null,
        vendorCode?: string | null,
    ) {
        const claim = await this.claimsRepo.findByIdWithRelations(mainCsId);
        if (!claim) {
            throw new NotFoundException(`Claim '${mainCsId}' not found`);
        }

        const isVendorScope = Boolean(vendorId || vendorCode);
        if (isVendorScope) {
            const ownsById = Boolean(
                vendorId && claim.VENDOR_ID && claim.VENDOR_ID === vendorId,
            );
            const ownsByCode = Boolean(
                vendorCode &&
                    claim.VENDORCODE &&
                    claim.VENDORCODE.toUpperCase() === vendorCode.toUpperCase(),
            );
            if (!ownsById && !ownsByCode) {
                throw new BadRequestException(
                    'You do not have permission to respond to this claim',
                );
            }
        }

        const supplierStatus =
            dto.decision === 'ACCEPT'
                ? CLAIM_DOC_STATUS.VENDOR_ACCEPTED
                : CLAIM_DOC_STATUS.VENDOR_REJECTED;

        const resolutionType =
            dto.decision === 'ACCEPT'
                ? dto.resolutionType ||
                  (dto.replacementDate ? 'REPLACEMENT' : 'DEBIT_NOTE')
                : null;

        claim.DOCUMENT_STATUS = supplierStatus;
        claim.MAIN_SUPPLIER_STATUS = supplierStatus;
        claim.MAIN_RESOLUTION_TYPE = resolutionType;
        claim.MAIN_REPLACEMENT_DATE = dto.replacementDate
            ? new Date(dto.replacementDate)
            : null;
        claim.MAIN_CAUSE_TROUBLE = dto.causeTrouble ?? null;
        claim.MAIN_PREVENTIVE_MEASURES = dto.preventiveMeasures ?? null;
        claim.MAIN_REQ_NG_PART = dto.reqNgPart ?? null;
        claim.MAIN_OPINION_REJECT = dto.rejectOpinion ?? null;
        claim.MAIN_DATELASTUPDATE = new Date();

        await this.claimsRepo.claimMainRepo.save(claim);

        // Fire callback to AMEC API (best-effort)
        const callbackResult = await this.dispatchVendorResponseCallback(claim, dto);

        return {
            mainCsId: claim.MAIN_CSID,
            mainCsNum: claim.MAIN_CSNUM,
            documentStatus: claim.DOCUMENT_STATUS,
            supplierStatus: claim.MAIN_SUPPLIER_STATUS,
            resolutionType: claim.MAIN_RESOLUTION_TYPE,
            callbackDelivered: callbackResult,
        };
    }

    private async dispatchVendorResponseCallback(
        claim: ClaimMain,
        dto: VendorRespondClaimDto,
    ): Promise<boolean> {
        const apiBase =
            this.configService.get<string>('AMEC_API_URL') ||
            this.configService.get<string>('PURSYS_API_URL');
        if (!apiBase) return false;

        const apiKey =
            this.configService.get<string>('INTERNAL_API_KEY') || '';
        const url = `${apiBase.replace(/\/$/, '')}/pursys/claims/scm-vendor-response`;

        try {
            const res = await fetch(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-internal-api-key': apiKey,
                },
                body: JSON.stringify({
                    mainCsId: claim.MAIN_CSID,
                    mainCsNum: claim.MAIN_CSNUM,
                    sclNo: claim.SCL_NO || claim.MAIN_CSNUM,
                    decision: dto.decision,
                    supplierStatus: claim.MAIN_SUPPLIER_STATUS,
                    resolutionType: claim.MAIN_RESOLUTION_TYPE,
                    replacementDate: claim.MAIN_REPLACEMENT_DATE
                        ? new Date(claim.MAIN_REPLACEMENT_DATE).toISOString()
                        : null,
                    causeTrouble: claim.MAIN_CAUSE_TROUBLE,
                    preventiveMeasures: claim.MAIN_PREVENTIVE_MEASURES,
                    rejectOpinion: claim.MAIN_OPINION_REJECT,
                }),
            });
            return res.ok;
        } catch (err) {
            this.logger.warn(
                `Failed to dispatch vendor response callback to ${url}: ${(err as Error).message}`,
            );
            return false;
        }
    }
}
