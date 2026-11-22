import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'PO_APPROVAL_RULES' })
@Index('IDX_PO_RULES_LOOKUP', ['ORD_TYPE', 'IS_ACTIVE', 'PRIORITY'])
export class PoApprovalRule {
    @PrimaryGeneratedColumn({ name: 'RULE_ID', type: 'int' })
    RULE_ID: number;

    @Column({ name: 'ORD_TYPE', type: 'int' })
    ORD_TYPE: number;

    @Column({ name: 'VND_TYPE', type: 'int', nullable: true })
    VND_TYPE: number | null;

    @Column({
        name: 'MIN_AMOUNT',
        type: 'decimal',
        precision: 18,
        scale: 4,
        nullable: true,
    })
    MIN_AMOUNT: number | null;

    @Column({
        name: 'MAX_AMOUNT',
        type: 'decimal',
        precision: 18,
        scale: 4,
        nullable: true,
    })
    MAX_AMOUNT: number | null;

    @Column({ name: 'REQUIRE_APPROVAL', type: 'tinyint', default: 1 })
    REQUIRE_APPROVAL: number;

    @Column({ name: 'PRIORITY', type: 'int', default: 100 })
    PRIORITY: number;

    @Column({
        name: 'DESCRIPTION',
        type: 'varchar',
        length: 255,
        nullable: true,
    })
    DESCRIPTION: string | null;

    @Column({ name: 'IS_ACTIVE', type: 'tinyint', default: 1 })
    IS_ACTIVE: number;

    @Column({
        name: 'UPDATED_AT',
        type: 'datetime',
        default: () => 'CURRENT_TIMESTAMP',
    })
    UPDATED_AT: Date;
}
