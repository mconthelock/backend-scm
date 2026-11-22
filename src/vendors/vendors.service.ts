import {
    ConflictException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomBytes } from 'node:crypto';
import { Repository } from 'typeorm';
import { Vendors } from '../entities/table/vendors.entity.js';
import { VendorsAddress } from '../entities/table/vendors-address.entity.js';
import { Users } from '../entities/table/users.entity.js';
import { AuthService } from '../auth/auth.service.js';
import { MailService } from '../common/mail/mail.service.js';
import { CreateVendorDto } from './dto/create-vendor.dto.js';
import { UpdateVendorDto } from './dto/update-vendor.dto.js';
import { QueryVendorDto } from './dto/query-vendor.dto.js';
import { SyncVendorDto } from './dto/sync-vendor.dto.js';
import { VendorsRepository } from './vendors.repository.js';

@Injectable()
export class VendorsService {
    constructor(
        @InjectRepository(Vendors, 'dbConnection')
        private readonly vendorsRepository: Repository<Vendors>,
        @InjectRepository(VendorsAddress, 'dbConnection')
        private readonly vendorsAddressRepository: Repository<VendorsAddress>,
        private readonly vndRepo: VendorsRepository,
        private readonly authService: AuthService,
        private readonly mailService: MailService,
    ) {}

    /**
     * ดึงรายการ Vendor ทั้งหมด พร้อม Pagination, Search และ Filter
     */
    async findAll(query: QueryVendorDto) {
        const page = query.page && query.page > 0 ? query.page : 1;
        const limit = query.limit && query.limit > 0 ? query.limit : 20;
        const skip = (page - 1) * limit;

        const qb = this.vendorsRepository
            .createQueryBuilder('vendor')
            .leftJoinAndSelect('vendor.addresses', 'addresses');

        if (query.search) {
            const searchKeyword = `%${query.search.trim()}%`;
            qb.andWhere(
                '(vendor.VND_CODE LIKE :search OR vendor.VND_NAME LIKE :search OR vendor.VND_LONGNAME LIKE :search)',
                { search: searchKeyword },
            );
        }

        if (query.status !== undefined) {
            qb.andWhere('vendor.VND_STATUS = :status', {
                status: query.status,
            });
        }

        if (query.type) {
            qb.andWhere('vendor.VND_TYPE = :type', { type: query.type });
        }

        qb.orderBy('vendor.VND_REGDATE', 'DESC').skip(skip).take(limit);

        const [items, total] = await qb.getManyAndCount();

        return {
            items,
            meta: {
                total,
                page,
                limit,
                totalPages: Math.ceil(total / limit),
            },
        };
    }

    /**
     * ดึงข้อมูล Vendor ตาม VND_CODE พร้อม Relations (addresses)
     */
    async findOne(code: string) {
        const vendor = await this.vndRepo.findVendorByCode(code);

        if (!vendor) {
            throw new NotFoundException(`ไม่พบข้อมูลคู่ค้า รหัส '${code}'`);
        }

        return vendor;
    }

    /**
     * สร้างคู่ค้าใหม่ พร้อมที่อยู่ (addresses)
     */
    async create(createVendorDto: CreateVendorDto, username?: string) {
        const code = createVendorDto.VND_CODE.trim();
        const existing = await this.vendorsRepository.findOne({
            where: { VND_CODE: code },
        });

        if (existing) {
            throw new ConflictException(
                `รหัสคู่ค้า (VND_CODE) '${code}' มีอยู่ในระบบแล้ว`,
            );
        }

        const now = new Date();
        const vendorData: Partial<Vendors> = {
            VND_CODE: code,
            VND_NAME: createVendorDto.VND_NAME.trim(),
            VND_LONGNAME: createVendorDto.VND_LONGNAME?.trim() ?? null,
            VND_TYPE: createVendorDto.VND_TYPE?.trim() ?? null,
            VND_STATUS: createVendorDto.VND_STATUS ?? 1,
            VND_USERUPDATE: username ?? null,
            VND_REGDATE: now,
            VND_LASTUPDATE: now,
        };

        const savedVendor = await this.vndRepo.createVendor(vendorData);

        if (createVendorDto.addresses?.length) {
            const addressEntities = createVendorDto.addresses.map((addrDto) => ({
                VENDOR_ID: savedVendor.VND_CODE,
                ADDR_LINE1: addrDto.ADDR_LINE1 ?? null,
                ADDR_LINE2: addrDto.ADDR_LINE2 ?? null,
                ADDR_LINE3: addrDto.ADDR_LINE3 ?? null,
                ADDR_CITY: addrDto.ADDR_CITY ?? null,
                ADDR_COUNTRY: addrDto.ADDR_COUNTRY ?? null,
                ADDR_ZIPCODE: addrDto.ADDR_ZIPCODE ?? null,
                ADDR_STATUS: addrDto.ADDR_STATUS ?? 1,
            }));
            await this.vndRepo.createAddresses(addressEntities);
        }

        return this.findOne(savedVendor.VND_CODE);
    }

    /**
     * อัปเดตข้อมูลคู่ค้า
     */
    async update(
        code: string,
        updateVendorDto: UpdateVendorDto,
        username?: string,
    ) {
        const vendor = await this.findOne(code);
        const now = new Date();

        if (updateVendorDto.VND_NAME !== undefined) {
            vendor.VND_NAME = updateVendorDto.VND_NAME.trim();
        }
        if (updateVendorDto.VND_LONGNAME !== undefined) {
            vendor.VND_LONGNAME = updateVendorDto.VND_LONGNAME?.trim() ?? null;
        }
        if (updateVendorDto.VND_TYPE !== undefined) {
            vendor.VND_TYPE = updateVendorDto.VND_TYPE?.trim() ?? null;
        }
        if (updateVendorDto.VND_STATUS !== undefined) {
            vendor.VND_STATUS = updateVendorDto.VND_STATUS;
        }
        vendor.VND_USERUPDATE = username ?? vendor.VND_USERUPDATE;
        vendor.VND_LASTUPDATE = now;

        await this.vndRepo.createVendor(vendor);

        // หากมีการส่ง addresses มาทดแทน
        if (updateVendorDto.addresses !== undefined) {
            await this.vndRepo.deleteAddressesByVendor(code);

            if (updateVendorDto.addresses.length > 0) {
                const addressEntities = updateVendorDto.addresses.map((a) => ({
                    VENDOR_ID: code,
                    ADDR_LINE1: a.ADDR_LINE1 ?? null,
                    ADDR_LINE2: a.ADDR_LINE2 ?? null,
                    ADDR_LINE3: a.ADDR_LINE3 ?? null,
                    ADDR_CITY: a.ADDR_CITY ?? null,
                    ADDR_COUNTRY: a.ADDR_COUNTRY ?? null,
                    ADDR_ZIPCODE: a.ADDR_ZIPCODE ?? null,
                    ADDR_STATUS: a.ADDR_STATUS ?? 1,
                }));
                await this.vndRepo.createAddresses(addressEntities);
            }
        }

        return this.findOne(code);
    }

    /**
     * ลบคู่ค้า (Cascade ลบ addresses โดย Database Constraint)
     */
    async remove(code: string) {
        await this.findOne(code);
        await this.vendorsRepository.delete({ VND_CODE: code });
        return {
            message: `ลบข้อมูลคู่ค้า รหัส '${code}' สำเร็จ`,
        };
    }

    /**
     * Sync (Insert / Update) ข้อมูล Vendor, Address และผู้ใช้งาน SCM จากระบบ PUR-VMM
     * เรียกใช้เมื่อคนสุดท้ายใน Flow อนุมัติเอกสาร (cst == '2')
     */
    async syncFromPurVmm(dto: SyncVendorDto) {
        const code = dto.VENDCODE.trim();
        const name = dto.VENDNAME.trim();
        const now = new Date();
        const updatedBy = dto.UPDATED_BY?.trim() || 'PUR-VMM';

        const reqTypeUpper = dto.REQTYPE?.trim().toUpperCase() ?? '';
        const resolvedStatus =
            dto.VND_STATUS !== undefined
                ? dto.VND_STATUS
                : reqTypeUpper.startsWith('D')
                  ? 2
                  : 1;

        const existingVendor = await this.vndRepo.findVendorByCode(code);
        let action: 'created' | 'updated';

        if (existingVendor) {
            action = 'updated';
            existingVendor.VND_NAME = name;
            if (dto.VND_LONGNAME !== undefined) {
                existingVendor.VND_LONGNAME = dto.VND_LONGNAME.trim() || null;
            }
            if (dto.VENDGROUPTYPE !== undefined) {
                existingVendor.VND_TYPE = dto.VENDGROUPTYPE.trim() || null;
            }
            existingVendor.VND_STATUS = resolvedStatus;
            existingVendor.VND_USERUPDATE = updatedBy;
            existingVendor.VND_LASTUPDATE = now;

            await this.vndRepo.createVendor(existingVendor);
        } else {
            action = 'created';
            const vendorData: Partial<Vendors> = {
                VND_CODE: code,
                VND_NAME: name,
                VND_LONGNAME: dto.VND_LONGNAME?.trim() || name,
                VND_TYPE: dto.VENDGROUPTYPE?.trim() || null,
                VND_STATUS: resolvedStatus,
                VND_USERUPDATE: updatedBy,
                VND_REGDATE: now,
                VND_LASTUPDATE: now,
            };

            await this.vndRepo.createVendor(vendorData);
        }

        if (dto.ADDRESSES !== undefined) {
            await this.vndRepo.deleteAddressesByVendor(code);

            if (dto.ADDRESSES.length > 0) {
                const addressEntities = dto.ADDRESSES.map((addr) => ({
                    VENDOR_ID: code,
                    ADDR_LINE1: addr.ADDR1?.trim() || null,
                    ADDR_LINE2: addr.ADDR2?.trim() || null,
                    ADDR_LINE3: addr.STATE?.trim() || null,
                    ADDR_CITY: addr.CITY?.trim() || null,
                    ADDR_COUNTRY: this.parseNullableInt(addr.COUNTRY),
                    ADDR_ZIPCODE: addr.POSTCODE?.trim() || null,
                    ADDR_STATUS: addr.ADDR_STATUS ?? 1,
                }));
                await this.vndRepo.createAddresses(addressEntities);
            }
        }

        const numericVendorCode = this.parseNullableInt(code);
        const createdUsers: Array<Partial<Users>> = [];
        const updatedUsers: Array<Partial<Users>> = [];

        if (dto.SCMUSER?.length) {
            const seenLogins = new Set<string>();

            for (const scmUser of dto.SCMUSER) {
                const login = scmUser.USERNAME.trim();
                const loginKey = login.toLowerCase();
                if (!login || seenLogins.has(loginKey)) {
                    continue;
                }
                seenLogins.add(loginKey);

                const userEmail = scmUser.EMAIL.trim();
                const userName = scmUser.NAME?.trim() || login;
                const existingUser = await this.vndRepo.findUserByLogin(login);

                if (existingUser) {
                    if (scmUser.NAME?.trim()) {
                        existingUser.USR_NAME = scmUser.NAME.trim();
                    }
                    existingUser.USR_EMAIL = userEmail;
                    if (numericVendorCode !== null) {
                        existingUser.VENDORS = numericVendorCode;
                    }
                    if (scmUser.GROUPS !== undefined) {
                        existingUser.GROUPS = scmUser.GROUPS;
                    }
                    if (scmUser.USR_STATUS !== undefined) {
                        existingUser.USR_STATUS = scmUser.USR_STATUS;
                    }
                    existingUser.USR_LASTUPDATE = now;

                    const saved = await this.vndRepo.saveUser(existingUser);
                    updatedUsers.push(this.pickUserSummary(saved));
                } else {
                    const savedUser = await this.vndRepo.saveUser({
                        USR_LOGIN: login,
                        USR_NAME: userName,
                        USR_EMAIL: userEmail,
                        USR_STATUS: scmUser.USR_STATUS ?? 1,
                        GROUPS: scmUser.GROUPS ?? 16,
                        VENDORS: numericVendorCode,
                        USR_PDPA: 0,
                        USR_REGISTDATE: now,
                        USR_LASTUPDATE: now,
                    });

                    // สุ่มรหัสผ่านที่เดาไม่ได้สำหรับผู้ใช้ใหม่ (ผู้ใช้จะตั้งรหัสผ่านเองผ่านลิงก์ในอีเมล)
                    const rawPassword =
                        scmUser.PASSWORD?.trim() ||
                        randomBytes(32).toString('hex');
                    await this.vndRepo.saveUserPassword({
                        USERS: savedUser.USR_ID,
                        PWD_CURRENT: this.authService.hashPassword(rawPassword),
                        PWD_PREVIOUS: null,
                        PWD_UPDATEDATE: now,
                    });

                    if (savedUser.USR_EMAIL) {
                        const { token, expiresIn } =
                            await this.authService.generatePasswordSetupToken(
                                savedUser.USR_ID,
                            );
                        await this.mailService.sendWelcomeUserEmail({
                            to: savedUser.USR_EMAIL,
                            recipientName: savedUser.USR_NAME || savedUser.USR_LOGIN,
                            username: savedUser.USR_LOGIN,
                            vendorCode: code,
                            vendorName: name,
                            setupToken: token,
                            expiresIn,
                        });
                    }

                    createdUsers.push(this.pickUserSummary(savedUser));
                }
            }
        }

        const vendor = await this.findOne(code);
        return {
            action,
            vendor,
            users: {
                created: createdUsers,
                updated: updatedUsers,
            },
        };
    }

    private parseNullableInt(value?: string | number | null): number | null {
        if (value === null || value === undefined) {
            return null;
        }
        const str = String(value).trim();
        if (!/^\d+$/.test(str)) {
            return null;
        }
        const parsed = Number.parseInt(str, 10);
        return Number.isSafeInteger(parsed) ? parsed : null;
    }

    private pickUserSummary(user: Users) {
        return {
            USR_ID: user.USR_ID,
            USR_LOGIN: user.USR_LOGIN,
            USR_NAME: user.USR_NAME,
            USR_EMAIL: user.USR_EMAIL,
            USR_STATUS: user.USR_STATUS,
            GROUPS: user.GROUPS,
            VENDORS: user.VENDORS,
        };
    }
}
