import {
    Column,
    Entity,
    Index,
    OneToMany,
    PrimaryGeneratedColumn,
    type Relation,
} from 'typeorm';
import { ClaimItem } from './claim-item.entity.js';
import { ClaimAttachedFile } from './claim-attached-file.entity.js';

export const CLAIM_DOC_STATUS = {
    DRAFT: 1,
    PENDING_APPROVAL: 2,
    ISSUED_TO_VENDOR: 10,
    VENDOR_ACCEPTED: 12,
    VENDOR_REJECTED: 13,
    REJECTED: 15,
    CANCELLED: 17,
    CLOSED_REPLACEMENT: 20,
    CLOSED_DEBIT_NOTE: 21,
} as const;

@Entity({ name: 'CLAIM_MAIN' })
@Index('IDX_CLAIM_MAIN_CSNUM', ['MAIN_CSNUM'])
@Index('IDX_CLAIM_MAIN_POID', ['ORDER_POID'])
@Index('IDX_CLAIM_MAIN_VENDOR', ['VENDOR_ID', 'DOCUMENT_STATUS'])
export class ClaimMain {
    @PrimaryGeneratedColumn({ name: 'MAIN_CSID', type: 'int' })
    MAIN_CSID: number;

    @Column({ name: 'MAIN_CSNUM', type: 'varchar', length: 50 })
    MAIN_CSNUM: string;

    @Column({ name: 'MAIN_REVISION', type: 'varchar', length: 10, nullable: true })
    MAIN_REVISION: string | null;

    @Column({ name: 'ORDER_POID', type: 'int', nullable: true })
    ORDER_POID: number | null;

    @Column({ name: 'ORDER_PONUM', type: 'varchar', length: 32, nullable: true })
    ORDER_PONUM: string | null;

    @Column({ name: 'ORDER_PODATE', type: 'datetime', nullable: true })
    ORDER_PODATE: Date | null;

    @Column({ name: 'ORDER_POCURRENCY', type: 'varchar', length: 10, nullable: true })
    ORDER_POCURRENCY: string | null;

    @Column({ name: 'MAIN_CURRENCY', type: 'varchar', length: 10, nullable: true, default: 'THB' })
    MAIN_CURRENCY: string | null;

    @Column({ name: 'MAIN_VALUE', type: 'decimal', precision: 18, scale: 4, nullable: true, default: 0 })
    MAIN_VALUE: number | null;

    @Column({ name: 'VENDORCODE', type: 'varchar', length: 20, nullable: true })
    VENDORCODE: string | null;

    @Column({ name: 'VENDOR_ID', type: 'int', nullable: true })
    VENDOR_ID: number | null;

    @Column({ name: 'ADDR', type: 'int', nullable: true })
    ADDR: number | null;

    @Column({ name: 'QCREPORTER_ID', type: 'int', nullable: true })
    QCREPORTER_ID: number | null;

    @Column({ name: 'QCINCHARGE_ID', type: 'int', nullable: true })
    QCINCHARGE_ID: number | null;

    @Column({ name: 'QCENGINEER_ID', type: 'int', nullable: true })
    QCENGINEER_ID: number | null;

    @Column({ name: 'QCMANAGER_ID', type: 'int', nullable: true })
    QCMANAGER_ID: number | null;

    @Column({ name: 'PUR_ID', type: 'int', nullable: true })
    PUR_ID: number | null;

    @Column({ name: 'PURMANAGER_ID', type: 'int', nullable: true })
    PURMANAGER_ID: number | null;

    @Column({ name: 'MAIN_CONTENT', type: 'text', nullable: true })
    MAIN_CONTENT: string | null;

    @Column({ name: 'MAIN_REMARK', type: 'text', nullable: true })
    MAIN_REMARK: string | null;

    @Column({ name: 'MAIN_AMECOPINION', type: 'varchar', length: 500, nullable: true })
    MAIN_AMECOPINION: string | null;

    @Column({ name: 'MAIN_LOCATION', type: 'varchar', length: 100, nullable: true })
    MAIN_LOCATION: string | null;

    @Column({ name: 'MAIN_ISSUEDATE', type: 'datetime', nullable: true })
    MAIN_ISSUEDATE: Date | null;

    @Column({ name: 'MAIN_LATEST_FLG', type: 'int', default: 1 })
    MAIN_LATEST_FLG: number;

    @Column({ name: 'DOCUMENT_STATUS', type: 'int', default: CLAIM_DOC_STATUS.ISSUED_TO_VENDOR })
    DOCUMENT_STATUS: number;

    @Column({ name: 'MAIN_AMEC_STATUS', type: 'int', nullable: true })
    MAIN_AMEC_STATUS: number | null;

    @Column({ name: 'MAIN_SUPPLIER_STATUS', type: 'int', nullable: true })
    MAIN_SUPPLIER_STATUS: number | null;

    @Column({ name: 'MAIN_RESOLUTION_TYPE', type: 'varchar', length: 30, nullable: true })
    MAIN_RESOLUTION_TYPE: string | null;

    @Column({ name: 'MAIN_REQ_NG_PART', type: 'varchar', length: 100, nullable: true })
    MAIN_REQ_NG_PART: string | null;

    @Column({ name: 'MAIN_REPLACEMENT_DATE', type: 'datetime', nullable: true })
    MAIN_REPLACEMENT_DATE: Date | null;

    @Column({ name: 'MAIN_CAUSE_TROUBLE', type: 'text', nullable: true })
    MAIN_CAUSE_TROUBLE: string | null;

    @Column({ name: 'MAIN_PREVENTIVE_MEASURES', type: 'text', nullable: true })
    MAIN_PREVENTIVE_MEASURES: string | null;

    @Column({ name: 'MAIN_OPINION_REJECT', type: 'text', nullable: true })
    MAIN_OPINION_REJECT: string | null;

    @Column({ name: 'MAIN_QCMANAGER_COMMENT', type: 'text', nullable: true })
    MAIN_QCMANAGER_COMMENT: string | null;

    @Column({ name: 'MAIN_BUYER_COMMENT', type: 'text', nullable: true })
    MAIN_BUYER_COMMENT: string | null;

    @Column({ name: 'MAIN_PURMANAGER_COMMENT', type: 'text', nullable: true })
    MAIN_PURMANAGER_COMMENT: string | null;

    @Column({ name: 'WF_FORM_KEY', type: 'varchar', length: 80, nullable: true })
    WF_FORM_KEY: string | null;

    @Column({ name: 'SCL_NO', type: 'varchar', length: 50, nullable: true })
    SCL_NO: string | null;

    @Column({ name: 'USER_LASTUPDATE', type: 'int', nullable: true })
    USER_LASTUPDATE: number | null;

    @Column({ name: 'MAIN_DATELASTUPDATE', type: 'datetime', nullable: true })
    MAIN_DATELASTUPDATE: Date | null;

    @OneToMany(() => ClaimItem, (item) => item.claimMain)
    items: Relation<ClaimItem[]>;

    @OneToMany(() => ClaimAttachedFile, (file) => file.claimMain)
    attachments: Relation<ClaimAttachedFile[]>;
}
