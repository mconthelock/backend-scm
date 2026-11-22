import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

@Entity({ name: 'PO_APPROVAL_EVENTS' })
@Index('IDX_PO_APV_EVENTS_ORD', ['ORD_ID'])
export class PoApprovalEvent {
    @PrimaryColumn({ name: 'EVENT_ID', type: 'varchar', length: 64 })
    EVENT_ID: string;

    @Column({ name: 'ORD_ID', type: 'int' })
    ORD_ID: number;

    @Column({ name: 'FORM_KEY', type: 'varchar', length: 64 })
    FORM_KEY: string;

    @Column({ name: 'EVENT_TYPE', type: 'varchar', length: 30 })
    EVENT_TYPE: string;

    @Column({ name: 'ACTOR_EMPNO', type: 'varchar', length: 20, nullable: true })
    ACTOR_EMPNO: string | null;

    @Column({ name: 'PAYLOAD_JSON', type: 'text', nullable: true })
    PAYLOAD_JSON: string | null;

    @Column({
        name: 'PROCESSED_AT',
        type: 'datetime',
        default: () => 'CURRENT_TIMESTAMP',
    })
    PROCESSED_AT: Date;
}
