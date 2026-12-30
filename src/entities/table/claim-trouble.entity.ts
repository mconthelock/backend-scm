import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'CLAIM_TROUBLE' })
export class ClaimTrouble {
    @PrimaryGeneratedColumn({ name: 'TR_ID', type: 'int' })
    TR_ID: number;

    @Column({ name: 'TR_CODE', type: 'varchar', length: 50, nullable: true })
    TR_CODE: string | null;

    @Column({ name: 'TR_DESCRIPTION', type: 'varchar', length: 255 })
    TR_DESCRIPTION: string;

    @Column({ name: 'TR_STATUS', type: 'varchar', length: 5, default: '1' })
    TR_STATUS: string;
}
