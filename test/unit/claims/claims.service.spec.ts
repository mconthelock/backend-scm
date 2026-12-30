import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { vi } from 'vitest';
import { ClaimsService } from '../../../src/claims/claims.service.js';
import { ClaimsRepository } from '../../../src/claims/claims.repository.js';
import { MailService } from '../../../src/common/mail/mail.service.js';
import { CLAIM_DOC_STATUS } from '../../../src/entities/table/claim-main.entity.js';

describe('ClaimsService (Phase 2A)', () => {
    let service: ClaimsService;

    const mockClaimMainRepo = {
        create: vi.fn((data) => ({ ...data })),
        save: vi.fn(async (entity) => ({
            MAIN_CSID: entity.MAIN_CSID ?? 501,
            ...entity,
        })),
    };
    const mockDocStatusRepo = {
        find: vi.fn(async () => [
            { DOCST_ID: 10, DOCST_DESCRIPTION: 'Issued to Vendor' },
            { DOCST_ID: 12, DOCST_DESCRIPTION: 'Vendor Accepted' },
            { DOCST_ID: 20, DOCST_DESCRIPTION: 'Closed (Replacement Completed)' },
            { DOCST_ID: 21, DOCST_DESCRIPTION: 'Closed (Debit Note Completed)' },
        ]),
    };
    const mockVendorsRepo = {
        findOne: vi.fn(async () => ({
            VND_ID: 88,
            VND_EMAIL: 'qa@vendor.test',
        })),
    };

    const mockClaimsRepo = {
        claimMainRepo: mockClaimMainRepo,
        docStatusRepo: mockDocStatusRepo,
        vendorsRepo: mockVendorsRepo,
        findMasters: vi.fn(async () => ({
            troubles: [{ TR_ID: 1, TR_CODE: 'DIM', TR_DESCRIPTION: 'Dimension Out of Spec', TR_STATUS: '1' }],
            models: [{ MD_ID: 1, MD_CODE: 'NEXIEZ-MR', MD_DESCRIPTION: 'NEXIEZ-MR', MD_STATUS: '1' }],
            amecOpinions: [{ OP_ID: 1, OP_CODE: 'REPLACE', OP_DESCRIPTION: 'Request Replacement Part', OP_STATUS: '1' }],
            documentStatuses: [{ DOCST_ID: 10, DOCST_DESCRIPTION: 'Issued to Vendor' }],
        })),
        findOrderWithDetails: vi.fn(async () => ({
            ORD_ID: 1001,
            ORD_PONO: 'AMEC26000001',
            ORD_PODATE: new Date('2026-01-10T00:00:00.000Z'),
            ORD_CURRENCY: 'THB',
            VENDOR: 88,
            VENDORCODE: 'V0088',
            ADDR: 1,
            details: [
                {
                    ORDD_ID: 10,
                    ORDD_LINE: 1,
                    ORDD_ITEMCODE: 'PART-A',
                    ORDD_ITEM: 'FACE PLATE',
                    ORDD_DESCRIPTION: 'Face Plate SS',
                    ORDD_DRAWING: 'KA517B647G04',
                    ORDD_QTY: 100,
                    ORDD_UNIT: 'PCS',
                    ORDD_PRICE: 150,
                    ORDD_RECEIVED_QTY: 100,
                },
            ],
        })),
        findByIdWithRelations: vi.fn(),
        findBySclNo: vi.fn(async () => null),
        findByOrderId: vi.fn(async () => []),
        replaceItems: vi.fn(async (_id, items) => items),
        replaceAttachments: vi.fn(async (_id, files) => files),
    };

    const mockMailService = {
        sendMail: vi.fn(async () => undefined),
    };

    const mockConfigService = {
        get: vi.fn((key: string) => {
            if (key === 'FRONTEND_URL') return 'http://localhost:8080/scm';
            return undefined;
        }),
    };

    beforeEach(async () => {
        vi.clearAllMocks();
        const module: TestingModule = await Test.createTestingModule({
            providers: [
                ClaimsService,
                { provide: ClaimsRepository, useValue: mockClaimsRepo },
                { provide: MailService, useValue: mockMailService },
                { provide: ConfigService, useValue: mockConfigService },
            ],
        }).compile();

        service = module.get(ClaimsService);
    });

    it('2A.1 getMasters returns troubles, models, amecOpinions, and documentStatuses', async () => {
        const res = await service.getMasters();
        expect(res.troubles).toHaveLength(1);
        expect(res.models[0].code).toBe('NEXIEZ-MR');
        expect(res.amecOpinions[0].code).toBe('REPLACE');
        expect(res.documentStatuses[0].id).toBe(10);
    });

    it('2A.2 publishClaim creates CLAIM_MAIN with DOCUMENT_STATUS=10, items, attachments, and notifies vendor', async () => {
        const res = await service.publishClaim({
            sclNo: 'QA-SCL26-000001',
            wfFormKey: '28-000401-26-2026-1',
            ordId: 1001,
            amecOpinion: 'Request Replacement Part',
            items: [
                {
                    orddId: 10,
                    rejectQty: 10,
                    troubleCode: 'DIM',
                    modelCode: 'NEXIEZ-MR',
                    invoiceNo: 'INV-001',
                },
            ],
            attachments: [
                {
                    fileName: 'defect_1.jpg',
                    originalName: 'defect.jpg',
                    fileSize: '120KB',
                    fileType: 'image/jpeg',
                },
            ],
        });

        expect(res.mainCsId).toBe(501);
        expect(res.mainCsNum).toBe('QA-SCL26-000001');
        expect(res.documentStatus).toBe(CLAIM_DOC_STATUS.ISSUED_TO_VENDOR);
        expect(mockClaimsRepo.replaceItems).toHaveBeenCalledWith(
            501,
            expect.arrayContaining([
                expect.objectContaining({
                    ORDD_ID: 10,
                    ITEM_REJECT_QTY: 10,
                    ITEM_CLAIMVALUE: 1500,
                }),
            ]),
        );
        expect(mockClaimsRepo.replaceAttachments).toHaveBeenCalledTimes(1);
        expect(mockMailService.sendMail).toHaveBeenCalledTimes(1);
    });

    it('2A.3 getClaimDetail returns claim with vendor response fields', async () => {
        mockClaimsRepo.findByIdWithRelations.mockResolvedValueOnce({
            MAIN_CSID: 501,
            MAIN_CSNUM: 'QA-SCL26-000001',
            SCL_NO: 'QA-SCL26-000001',
            ORDER_POID: 1001,
            ORDER_PONUM: 'AMEC26000001',
            VENDOR_ID: 88,
            VENDORCODE: 'V0088',
            DOCUMENT_STATUS: 12,
            MAIN_SUPPLIER_STATUS: 12,
            MAIN_RESOLUTION_TYPE: 'REPLACEMENT',
            MAIN_REPLACEMENT_DATE: new Date('2026-02-01T00:00:00.000Z'),
            MAIN_CAUSE_TROUBLE: 'Jig misalignment',
            MAIN_PREVENTIVE_MEASURES: 'Recalibrate jig daily',
            items: [{ ITEM_ID: 1, ITEM_LINE: 1, ORDD_ID: 10, ITEM_REJECT_QTY: 10, ITEM_STATUS: '1' }],
            attachments: [],
        });

        const detail = await service.getClaimDetail(501);
        expect(detail.mainCsId).toBe(501);
        expect(detail.MAIN_SUPPLIER_STATUS).toBe(12);
        expect(detail.MAIN_CAUSE_TROUBLE).toBe('Jig misalignment');
        expect(detail.MAIN_PREVENTIVE_MEASURES).toBe('Recalibrate jig daily');
        expect(detail.vendorResponse.resolutionType).toBe('REPLACEMENT');
    });

    it('2A.3 getClaimDetail throws NotFoundException for unknown id', async () => {
        mockClaimsRepo.findByIdWithRelations.mockResolvedValueOnce(null);
        await expect(service.getClaimDetail(9999)).rejects.toThrow(NotFoundException);
    });

    it('2A.4 closeClaim sets DOCUMENT_STATUS to 20 (REPLACEMENT) or 21 (DEBIT_NOTE) idempotently', async () => {
        const claim = {
            MAIN_CSID: 501,
            MAIN_CSNUM: 'QA-SCL26-000001',
            DOCUMENT_STATUS: 12,
            MAIN_AMEC_STATUS: 10,
            MAIN_RESOLUTION_TYPE: null,
            MAIN_REMARK: null,
            items: [],
            attachments: [],
        };
        mockClaimsRepo.findByIdWithRelations.mockResolvedValueOnce(claim);

        const first = await service.closeClaim(501, {
            resolutionType: 'DEBIT_NOTE',
            remark: 'Closed by PUR-DBN26-000001',
        });
        expect(first.documentStatus).toBe(CLAIM_DOC_STATUS.CLOSED_DEBIT_NOTE);
        expect(first.alreadyClosed).toBe(false);

        mockClaimsRepo.findByIdWithRelations.mockResolvedValueOnce(claim);
        const second = await service.closeClaim(501, { resolutionType: 'DEBIT_NOTE' });
        expect(second.alreadyClosed).toBe(true);
    });

    it('2A.5 publishClaim supports MANUAL mode without ordId/orddId', async () => {
        mockClaimsRepo.findBySclNo.mockResolvedValueOnce(null);
        mockClaimsRepo.claimMainRepo.save.mockResolvedValueOnce({
            MAIN_CSID: 601,
            MAIN_CSNUM: 'QA-SCL26-000099',
            DOCUMENT_STATUS: CLAIM_DOC_STATUS.ISSUED_TO_VENDOR,
            ORDER_POID: null,
            ORDER_PONUM: null,
            VENDOR_ID: null,
        });

        const res = await service.publishClaim({
            sclNo: 'QA-SCL26-000099',
            claimMode: 'MANUAL',
            vendorCode: 'V0088',
            currency: 'THB',
            amecOpinion: 'Charge Labor Cost',
            items: [
                {
                    itemCategory: 'LABOR',
                    itemCode: 'LABOR',
                    description: 'Rework labor 4 hrs',
                    rejectQty: 4,
                    unit: 'HRS',
                    unitPrice: 500,
                    claimValue: 2000,
                },
            ],
        });

        expect(mockClaimsRepo.findOrderWithDetails).not.toHaveBeenCalled();
        expect(mockClaimsRepo.replaceItems).toHaveBeenCalledWith(
            601,
            expect.arrayContaining([
                expect.objectContaining({
                    ORDD_ID: null,
                    ORDD_ITEMCODE: 'LABOR',
                    ORDD_PRICE: 500,
                    ITEM_CLAIMVALUE: 2000,
                }),
            ]),
        );
        expect(res.mainCsId).toBe(601);
        expect(res.ordId).toBeNull();
    });
});
