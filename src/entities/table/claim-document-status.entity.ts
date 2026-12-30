import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity({ name: 'CLAIM_DOCUMENT_STATUS' })
export class ClaimDocumentStatus {
    @PrimaryColumn({ name: 'DOCST_ID', type: 'int' })
    DOCST_ID: number;

    @Column({ name: 'DOCST_DESCRIPTION', type: 'varchar', length: 255 })
    DOCST_DESCRIPTION: string;
}
