import {
    ConflictException,
    Injectable,
    Logger,
    NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { AuthService } from '../auth/auth.service.js';
import { MailService } from '../common/mail/mail.service.js';
import { Users } from '../entities/table/users.entity.js';
import { Vendors } from '../entities/table/vendors.entity.js';
import {
    CreateInternalUserDto,
    SearchInternalUsersDto,
    UpdateInternalUserDto,
} from './dto/internal-users.dto.js';
import { UsersRepository } from './users.repository.js';

@Injectable()
export class UsersService {
    private readonly logger = new Logger(UsersService.name);

    constructor(
        private readonly usersRepo: UsersRepository,
        private readonly authService: AuthService,
        private readonly mailService: MailService,
    ) {}

    private parseVendorInt(
        vndCode?: string | null,
        vendors?: number | null,
    ): number | null {
        if (vendors !== undefined && vendors !== null) {
            return vendors;
        }
        if (vndCode === undefined || vndCode === null) {
            return null;
        }
        const trimmed = String(vndCode).trim();
        if (!/^\d+$/.test(trimmed)) {
            return null;
        }
        const parsed = Number.parseInt(trimmed, 10);
        return Number.isSafeInteger(parsed) ? parsed : null;
    }

    private formatVendorCode(vendors?: number | null): string {
        if (vendors === null || vendors === undefined) return '';
        return String(vendors);
    }

    private toSummary(user: Users, vendorMap?: Map<string, Vendors>) {
        const vndCode = this.formatVendorCode(user.VENDORS);
        const vendor = vndCode ? vendorMap?.get(vndCode) : undefined;
        return {
            USR_ID: user.USR_ID,
            USR_LOGIN: user.USR_LOGIN,
            USR_NAME: user.USR_NAME,
            USR_EMAIL: user.USR_EMAIL,
            USR_STATUS: user.USR_STATUS,
            GROUPS: user.GROUPS,
            VENDORS: user.VENDORS,
            VND_CODE: vndCode,
            VND_NAME: vendor?.VND_NAME || null,
            PROD_ID: user.PROD_ID,
            USR_PIC: user.USR_PIC,
            USR_PIC_EMAIL: user.USR_PIC_EMAIL,
            USR_PDPA: user.USR_PDPA,
            USR_REGISTDATE: user.USR_REGISTDATE,
            USR_LASTLOGIN: user.USR_LASTLOGIN,
            USR_LASTUPDATE: user.USR_LASTUPDATE,
        };
    }

    async search(dto: SearchInternalUsersDto = {}) {
        const [users, vendors] = await Promise.all([
            this.usersRepo.searchVendorUsers(dto),
            this.usersRepo.findAllVendors(),
        ]);

        const vendorMap = new Map<string, Vendors>();
        for (const v of vendors) {
            const rawCode = String(v.VND_CODE || '').trim();
            if (!rawCode) continue;
            vendorMap.set(rawCode, v);
            const numericKey = String(Number.parseInt(rawCode, 10));
            if (numericKey !== 'NaN' && !vendorMap.has(numericKey)) {
                vendorMap.set(numericKey, v);
            }
        }

        return users.map((u) => this.toSummary(u, vendorMap));
    }

    async findOne(id: number) {
        const user = await this.usersRepo.findById(id);
        if (!user) {
            throw new NotFoundException(`ไม่พบผู้ใช้งานรหัส ${id}`);
        }
        const vndCode = this.formatVendorCode(user.VENDORS);
        const vendor = vndCode
            ? await this.usersRepo.findVendorByCode(vndCode)
            : null;
        const map = new Map<string, Vendors>();
        if (vendor && vndCode) {
            map.set(vndCode, vendor);
        }
        return this.toSummary(user, map);
    }

    async create(dto: CreateInternalUserDto) {
        const login = dto.USR_LOGIN.trim();
        const existing = await this.usersRepo.findByLogin(login);
        if (existing) {
            throw new ConflictException(
                `ชื่อผู้ใช้งาน (USR_LOGIN) '${login}' มีอยู่ในระบบแล้ว`,
            );
        }

        const now = new Date();
        const numericVendor = this.parseVendorInt(dto.VND_CODE, dto.VENDORS);
        const savedUser = await this.usersRepo.saveUser({
            USR_LOGIN: login,
            USR_NAME: dto.USR_NAME.trim(),
            USR_EMAIL: dto.USR_EMAIL.trim(),
            USR_STATUS: dto.USR_STATUS ?? 1,
            GROUPS: dto.GROUPS ?? 16,
            VENDORS: numericVendor,
            PROD_ID: dto.PROD_ID?.trim() || null,
            USR_PIC_EMAIL: dto.USR_PIC_EMAIL?.trim() || null,
            USR_PDPA: 0,
            USR_REGISTDATE: now,
            USR_LASTUPDATE: now,
        });

        const rawPassword = randomBytes(32).toString('hex');
        await this.usersRepo.saveUserPassword({
            USERS: savedUser.USR_ID,
            PWD_CURRENT: this.authService.hashPassword(rawPassword),
            PWD_PREVIOUS: null,
            PWD_UPDATEDATE: now,
        });

        if (savedUser.USR_EMAIL) {
            try {
                const { token, expiresIn } =
                    await this.authService.generatePasswordSetupToken(
                        savedUser.USR_ID,
                    );
                await this.mailService.sendWelcomeUserEmail({
                    to: savedUser.USR_EMAIL,
                    recipientName: savedUser.USR_NAME || savedUser.USR_LOGIN,
                    username: savedUser.USR_LOGIN,
                    vendorCode:
                        dto.VND_CODE?.trim() ||
                        this.formatVendorCode(savedUser.VENDORS),
                    vendorName: dto.VND_NAME?.trim() || '',
                    setupToken: token,
                    expiresIn,
                });
            } catch (err: any) {
                this.logger.warn(
                    `User ${savedUser.USR_LOGIN} created, but welcome email failed: ${err?.message || err}`,
                );
            }
        }

        return this.findOne(savedUser.USR_ID);
    }

    async update(id: number, dto: UpdateInternalUserDto) {
        const user = await this.usersRepo.findById(id);
        if (!user) {
            throw new NotFoundException(`ไม่พบผู้ใช้งานรหัส ${id}`);
        }

        if (dto.USR_LOGIN !== undefined) {
            const nextLogin = dto.USR_LOGIN.trim();
            if (nextLogin !== user.USR_LOGIN) {
                const duplicate = await this.usersRepo.findByLogin(nextLogin);
                if (duplicate && duplicate.USR_ID !== user.USR_ID) {
                    throw new ConflictException(
                        `ชื่อผู้ใช้งาน (USR_LOGIN) '${nextLogin}' มีอยู่ในระบบแล้ว`,
                    );
                }
                user.USR_LOGIN = nextLogin;
            }
        }

        if (dto.USR_NAME !== undefined) {
            user.USR_NAME = dto.USR_NAME.trim();
        }
        if (dto.USR_EMAIL !== undefined) {
            user.USR_EMAIL = dto.USR_EMAIL.trim();
        }
        if (dto.VND_CODE !== undefined || dto.VENDORS !== undefined) {
            user.VENDORS = this.parseVendorInt(dto.VND_CODE, dto.VENDORS);
        }
        if (dto.USR_STATUS !== undefined) {
            user.USR_STATUS = dto.USR_STATUS;
        }
        if (dto.GROUPS !== undefined) {
            user.GROUPS = dto.GROUPS;
        }
        if (dto.PROD_ID !== undefined) {
            user.PROD_ID = dto.PROD_ID?.trim() || null;
        }
        if (dto.USR_PIC_EMAIL !== undefined) {
            user.USR_PIC_EMAIL = dto.USR_PIC_EMAIL?.trim() || null;
        }
        user.USR_LASTUPDATE = new Date();

        await this.usersRepo.saveUser(user);
        return this.findOne(user.USR_ID);
    }

    async deactivate(id: number) {
        const user = await this.usersRepo.findById(id);
        if (!user) {
            throw new NotFoundException(`ไม่พบผู้ใช้งานรหัส ${id}`);
        }
        user.USR_STATUS = 2; // Locked / Inactive (Soft Delete)
        user.USR_LASTUPDATE = new Date();
        await this.usersRepo.saveUser(user);
        return this.findOne(user.USR_ID);
    }

    async resetPassword(id: number) {
        const user = await this.usersRepo.findById(id);
        if (!user) {
            throw new NotFoundException(`ไม่พบผู้ใช้งานรหัส ${id}`);
        }
        if (!user.USR_EMAIL) {
            throw new NotFoundException(
                `ผู้ใช้งาน '${user.USR_LOGIN}' ไม่มีอีเมลในระบบ`,
            );
        }

        const { token, expiresIn } =
            await this.authService.generatePasswordSetupToken(user.USR_ID);
        await this.mailService.sendPasswordResetEmail(
            user.USR_EMAIL,
            user.USR_NAME || user.USR_LOGIN,
            token,
        );
        return {
            USR_ID: user.USR_ID,
            USR_LOGIN: user.USR_LOGIN,
            USR_EMAIL: user.USR_EMAIL,
            expiresIn,
            message: 'Password reset email dispatched',
        };
    }
}
