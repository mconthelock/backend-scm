import {
    Column,
    Entity,
    Index,
    JoinColumn,
    ManyToOne,
    PrimaryGeneratedColumn,
    type Relation,
} from 'typeorm';
import { ClaimMain } from './claim-main.entity.js';

@Entity({ name: 'CLAIM_ITEM' })
@Index('IDX_CLAIM_ITEM_CSID', ['MAIN_CSID'])
@Index('IDX_CLAIM_ITEM_ORDD', ['ORDD_ID'])
export class ClaimItem {
    @PrimaryGeneratedColumn({ name: 'ITEM_ID', type: 'int' })
    ITEM_ID: number;

    @Column({ name: 'MAIN_CSID', type: 'int' })
    MAIN_CSID: number;

    @Column({ name: 'ORDD_ID', type: 'int', nullable: true })
    ORDD_ID: number | null;

    @Column({ name: 'ORDD_LINE', type: 'int', nullable: true })
    ORDD_LINE: number | null;

    @Column({ name: 'ORDD_ITEMCODE', type: 'varchar', length: 50, nullable: true })
    ORDD_ITEMCODE: string | null;

    @Column({ name: 'ORDD_ITEM', type: 'varchar', length: 255, nullable: true })
    ORDD_ITEM: string | null;

    @Column({ name: 'ORDD_DESCRIPTION', type: 'varchar', length: 500, nullable: true })
    ORDD_DESCRIPTION: string | null;

    @Column({ name: 'ORDD_DRAWING', type: 'varchar', length: 100, nullable: true })
    ORDD_DRAWING: string | null;

    @Column({ name: 'ORDD_QTY', type: 'decimal', precision: 18, scale: 4, nullable: true })
    ORDD_QTY: number | null;

    @Column({ name: 'ORDD_UNIT', type: 'varchar', length: 20, nullable: true })
    ORDD_UNIT: string | null;

    @Column({ name: 'ORDD_PRICE', type: 'decimal', precision: 18, scale: 4, nullable: true })
    ORDD_PRICE: number | null;

    @Column({ name: 'ORDD_RECEIVED_QTY', type: 'decimal', precision: 18, scale: 4, nullable: true })
    ORDD_RECEIVED_QTY: number | null;

    @Column({ name: 'ITEM_LINE', type: 'int', default: 1 })
    ITEM_LINE: number;

    @Column({ name: 'ITEM_REJECT_QTY', type: 'decimal', precision: 18, scale: 4, default: 0 })
    ITEM_REJECT_QTY: number;

    @Column({ name: 'ITEM_CLAIMVALUE', type: 'decimal', precision: 18, scale: 4, nullable: true, default: 0 })
    ITEM_CLAIMVALUE: number | null;

    @Column({ name: 'ITEM_INVOICE', type: 'varchar', length: 100, nullable: true })
    ITEM_INVOICE: string | null;

    @Column({ name: 'ITEM_TROUBLE', type: 'varchar', length: 255, nullable: true })
    ITEM_TROUBLE: string | null;

    @Column({ name: 'ITEM_MODEL', type: 'varchar', length: 255, nullable: true })
    ITEM_MODEL: string | null;

    @Column({ name: 'ITEM_BUYERCOMMENT', type: 'text', nullable: true })
    ITEM_BUYERCOMMENT: string | null;

    @Column({ name: 'ITEM_STATUS', type: 'varchar', length: 5, default: '1' })
    ITEM_STATUS: string;

    @Column({ name: 'ITEM_UserDataModifyLast', type: 'int', nullable: true })
    ITEM_UserDataModifyLast: number | null;

    @Column({ name: 'ITEM_DateDataModifyLast', type: 'datetime', nullable: true })
    ITEM_DateDataModifyLast: Date | null;

    @ManyToOne(() => ClaimMain, (main) => main.items)
    @JoinColumn({ name: 'MAIN_CSID', referencedColumnName: 'MAIN_CSID' })
    claimMain: Relation<ClaimMain>;
}
