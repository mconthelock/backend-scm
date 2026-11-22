import {
    Column,
    Entity,
    JoinColumn,
    ManyToOne,
    PrimaryGeneratedColumn,
    type Relation,
} from 'typeorm';
import { Users } from './users.entity.js';

export type ResetTokenType = 'WELCOME' | 'RESET_PASSWORD';

@Entity({ name: 'USERS_RESET_TOKENS' })
export class UsersResetToken {
    @PrimaryGeneratedColumn({ name: 'TKN_ID', type: 'int' })
    TKN_ID: number;

    @Column({ name: 'USR_ID', type: 'int' })
    USR_ID: number;

    @Column({ name: 'TKN_HASH', type: 'varchar', length: 64, unique: true })
    TKN_HASH: string;

    @Column({
        name: 'TKN_TYPE',
        type: 'varchar',
        length: 20,
        default: 'RESET_PASSWORD',
    })
    TKN_TYPE: ResetTokenType;

    @Column({ name: 'TKN_EXPIRES_AT', type: 'datetime' })
    TKN_EXPIRES_AT: Date;

    @Column({ name: 'TKN_USED_AT', type: 'datetime', nullable: true })
    TKN_USED_AT: Date | null;

    @Column({
        name: 'TKN_CREATED_AT',
        type: 'datetime',
        default: () => 'CURRENT_TIMESTAMP',
    })
    TKN_CREATED_AT: Date;

    @ManyToOne(() => Users, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'USR_ID', referencedColumnName: 'USR_ID' })
    user?: Relation<Users>;
}
