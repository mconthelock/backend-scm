import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { BaseRepository } from '../common/helpers/base-repository.js';
import { Users } from '../entities/table/users.entity.js';
import { UsersPassword } from '../entities/table/users-password.entity.js';
import { Vendors } from '../entities/table/vendors.entity.js';

@Injectable()
export class UsersRepository extends BaseRepository {
    constructor(@InjectDataSource('dbConnection') ds: DataSource) {
        super(ds);
    }

    async findById(id: number): Promise<Users | null> {
        return this.getRepository(Users).findOne({
            where: { USR_ID: id },
        });
    }

    async findByLogin(login: string): Promise<Users | null> {
        return this.getRepository(Users).findOne({
            where: { USR_LOGIN: login },
        });
    }

    async findVendorByCode(code: string): Promise<Vendors | null> {
        return this.getRepository(Vendors).findOne({
            where: { VND_CODE: code },
        });
    }

    async findAllVendors(): Promise<Vendors[]> {
        return this.getRepository(Vendors).find();
    }

    async searchVendorUsers(filters: {
        search?: string;
        vendorCode?: string;
        status?: number;
        groups?: number;
    }): Promise<Users[]> {
        const qb = this.getRepository(Users).createQueryBuilder('u');

        if (filters.groups !== undefined) {
            qb.andWhere('u.GROUPS = :groups', { groups: filters.groups });
        } else {
            qb.andWhere('(u.GROUPS = :vendorGroup OR u.VENDORS IS NOT NULL)', {
                vendorGroup: 16,
            });
        }

        if (filters.status !== undefined) {
            qb.andWhere('u.USR_STATUS = :status', { status: filters.status });
        }

        if (filters.vendorCode) {
            const parsed = Number.parseInt(filters.vendorCode.trim(), 10);
            if (!Number.isNaN(parsed)) {
                qb.andWhere('u.VENDORS = :vnd', { vnd: parsed });
            }
        }

        if (filters.search?.trim()) {
            const kw = `%${filters.search.trim()}%`;
            qb.andWhere(
                '(u.USR_NAME LIKE :kw OR u.USR_LOGIN LIKE :kw OR u.USR_EMAIL LIKE :kw OR CAST(u.VENDORS AS CHAR) LIKE :kw)',
                { kw },
            );
        }

        qb.orderBy('u.USR_ID', 'DESC');
        return qb.getMany();
    }

    async saveUser(data: Partial<Users>): Promise<Users> {
        const repo = this.getRepository(Users);
        const entity = repo.create(data);
        return repo.save(entity);
    }

    async saveUserPassword(data: Partial<UsersPassword>): Promise<UsersPassword> {
        const repo = this.getRepository(UsersPassword);
        const entity = repo.create(data);
        return repo.save(entity);
    }
}
