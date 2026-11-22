import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { BaseRepository } from '../common/helpers/base-repository.js';
import { Vendors } from '../entities/table/vendors.entity.js';
import { VendorsAddress } from '../entities/table/vendors-address.entity.js';
import { Users } from '../entities/table/users.entity.js';
import { UsersPassword } from '../entities/table/users-password.entity.js';

@Injectable()
export class VendorsRepository extends BaseRepository {
    constructor(@InjectDataSource('dbConnection') ds: DataSource) {
        super(ds);
    }

    async findVendorByCode(code: string) {
        return this.getRepository(Vendors).findOne({
            where: { VND_CODE: code },
            relations: {
                addresses: true,
            },
        });
    }

    async createVendor(data: Partial<Vendors>) {
        const repo = this.getRepository(Vendors);
        const entity = repo.create(data);
        return repo.save(entity);
    }

    async createAddress(data: Partial<VendorsAddress>) {
        const repo = this.getRepository(VendorsAddress);
        const entity = repo.create(data);
        return repo.save(entity);
    }

    async createAddresses(data: Partial<VendorsAddress>[]) {
        const repo = this.getRepository(VendorsAddress);
        const entities = repo.create(data);
        return repo.save(entities);
    }

    async deleteAddressesByVendor(vendorCode: string) {
        return this.getRepository(VendorsAddress).delete({ VENDOR_ID: vendorCode });
    }

    async findUserByLogin(login: string) {
        return this.getRepository(Users).findOne({
            where: { USR_LOGIN: login },
        });
    }

    async saveUser(data: Partial<Users>) {
        const repo = this.getRepository(Users);
        const entity = repo.create(data);
        return repo.save(entity);
    }

    async saveUserPassword(data: Partial<UsersPassword>) {
        const repo = this.getRepository(UsersPassword);
        const entity = repo.create(data);
        return repo.save(entity);
    }
}
