import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'CLAIM_AMECOPINION' })
export class ClaimAmecOpinion {
    @PrimaryGeneratedColumn({ name: 'OP_ID', type: 'int' })
    OP_ID: number;

    @Column({ name: 'OP_CODE', type: 'varchar', length: 50, nullable: true })
    OP_CODE: string | null;

    @Column({ name: 'OP_DESCRIPTION', type: 'varchar', length: 255 })
    OP_DESCRIPTION: string;

    @Column({ name: 'OP_STATUS', type: 'varchar', length: 5, default: '1' })
    OP_STATUS: string;
}
