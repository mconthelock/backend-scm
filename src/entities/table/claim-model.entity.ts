import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'CLAIM_MODEL' })
export class ClaimModel {
    @PrimaryGeneratedColumn({ name: 'MD_ID', type: 'int' })
    MD_ID: number;

    @Column({ name: 'MD_CODE', type: 'varchar', length: 50, nullable: true })
    MD_CODE: string | null;

    @Column({ name: 'MD_DESCRIPTION', type: 'varchar', length: 255 })
    MD_DESCRIPTION: string;

    @Column({ name: 'MD_STATUS', type: 'varchar', length: 5, default: '1' })
    MD_STATUS: string;
}
