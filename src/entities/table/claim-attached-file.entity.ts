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

@Entity({ name: 'CLAIM_ATTACHED_FILE' })
@Index('IDX_CLAIM_ATT_CSID', ['MAIN_CSID'])
export class ClaimAttachedFile {
    @PrimaryGeneratedColumn({ name: 'CATT_ID', type: 'int' })
    CATT_ID: number;

    @Column({ name: 'MAIN_CSID', type: 'int' })
    MAIN_CSID: number;

    @Column({ name: 'CATT_FNAME', type: 'varchar', length: 255 })
    CATT_FNAME: string;

    @Column({ name: 'CATT_ONAME', type: 'varchar', length: 255 })
    CATT_ONAME: string;

    @Column({ name: 'CATT_SIZE', type: 'varchar', length: 50, nullable: true })
    CATT_SIZE: string | null;

    @Column({ name: 'CATT_TYPE', type: 'varchar', length: 100, nullable: true })
    CATT_TYPE: string | null;

    @Column({ name: 'CATT_STATUS', type: 'varchar', length: 5, default: '1' })
    CATT_STATUS: string;

    @Column({ name: 'CATT_USERUPLOAD', type: 'int', nullable: true })
    CATT_USERUPLOAD: number | null;

    @Column({ name: 'CATT_USERLASTUPDATE', type: 'int', nullable: true })
    CATT_USERLASTUPDATE: number | null;

    @Column({ name: 'CATT_DATELASTUPDATE', type: 'datetime', nullable: true })
    CATT_DATELASTUPDATE: Date | null;

    @ManyToOne(() => ClaimMain, (main) => main.attachments)
    @JoinColumn({ name: 'MAIN_CSID', referencedColumnName: 'MAIN_CSID' })
    claimMain: Relation<ClaimMain>;
}
