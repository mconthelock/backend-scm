import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

@Entity({ name: 'PO_SYNC_OUTBOX' })
@Index('IDX_PO_OUTBOX_STATUS', ['STATUS', 'CREATED_AT'])
@Index('IDX_PO_OUTBOX_ORD_ID', ['ORD_ID'])
export class PoSyncOutbox {
    @PrimaryColumn({ name: 'EVENT_ID', type: 'varchar', length: 64 })
    EVENT_ID: string;

    @Column({ name: 'ORD_ID', type: 'int' })
    ORD_ID: number;

    @Column({ name: 'ACTION_TYPE', type: 'varchar', length: 40 })
    ACTION_TYPE: string;

    @Column({ name: 'PAYLOAD_JSON', type: 'text' })
    PAYLOAD_JSON: string;

    @Column({
        name: 'STATUS',
        type: 'varchar',
        length: 20,
        default: 'PENDING',
    })
    STATUS: string;

    @Column({ name: 'RETRY_COUNT', type: 'int', default: 0 })
    RETRY_COUNT: number;

    @Column({
        name: 'LAST_ERROR',
        type: 'varchar',
        length: 1000,
        nullable: true,
    })
    LAST_ERROR: string | null;

    @Column({
        name: 'CREATED_AT',
        type: 'datetime',
        default: () => 'CURRENT_TIMESTAMP',
    })
    CREATED_AT: Date;

    @Column({ name: 'SYNCED_AT', type: 'datetime', nullable: true })
    SYNCED_AT: Date | null;
}
