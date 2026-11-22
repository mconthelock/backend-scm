import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Injectable,
    NotFoundException,
    UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { StringValue } from 'ms';
import type { Request } from 'express';
import { Users } from '../entities/table/users.entity.js';
import { UsersPassword } from '../entities/table/users-password.entity.js';
import {
    ResetTokenType,
    UsersResetToken,
} from '../entities/table/users-reset-token.entity.js';
import { RegisterDto } from './dto/register.dto.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { ForgotPasswordDto } from './dto/forgot-password.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import { JwtPayload } from './interfaces/jwt-payload.interface.js';
import { MailService } from '../common/mail/mail.service.js';
import { AccessLogService } from '../common/access-log/access-log.service.js';

@Injectable()
export class AuthService {
    private readonly revokedTokens = new Map<string, number>();

    constructor(
        @InjectRepository(Users, 'dbConnection')
        private readonly usersRepository: Repository<Users>,
        @InjectRepository(UsersPassword, 'dbConnection')
        private readonly usersPasswordRepository: Repository<UsersPassword>,
        @InjectRepository(UsersResetToken, 'dbConnection')
        private readonly resetTokensRepository: Repository<UsersResetToken>,
        private readonly jwtService: JwtService,
        private readonly configService: ConfigService,
        private readonly mailService: MailService,
        private readonly accessLogService: AccessLogService,
    ) {}

    /**
     * เข้ารหัสรหัสผ่านด้วย MD5, SHA-256 หรือ SHA-512
     */
    hashPassword(
        password: string,
        algorithm?: 'md5' | 'sha256' | 'sha512',
    ): string {
        const envAlgo = this.configService
            .get<string>('PASSWORD_HASH_ALGO')
            ?.toLowerCase();
        const algo: 'md5' | 'sha256' | 'sha512' =
            algorithm ||
            (envAlgo === 'sha512' || envAlgo === 'md5' ? envAlgo : 'sha256');
        return createHash(algo).update(password).digest('hex');
    }

    /**
     * ตรวจสอบรหัสผ่านกับค่า Hash ในตาราง USERS_PASSWORD
     * รองรับทั้ง MD5 (32 ตัวอักษร), SHA-256 (64 ตัวอักษร) และ SHA-512 (128 ตัวอักษร) อัตโนมัติ
     */
    verifyPassword(plainPassword: string, storedHash: string): boolean {
        if (!storedHash) {
            return false;
        }
        const normalizedStored = storedHash.trim().toLowerCase();
        let algo: 'md5' | 'sha256' | 'sha512' = 'sha256';
        if (normalizedStored.length === 32) {
            algo = 'md5';
        } else if (normalizedStored.length === 128) {
            algo = 'sha512';
        }
        const computedHash = this.hashPassword(plainPassword, algo).toLowerCase();

        const bufA = Buffer.from(computedHash, 'utf8');
        const bufB = Buffer.from(normalizedStored, 'utf8');
        if (bufA.length !== bufB.length) {
            return false;
        }
        return timingSafeEqual(bufA, bufB);
    }

    /**
     * ตรวจสอบชื่อผู้ใช้งานและรหัสผ่านสำหรับ LocalStrategy
     */
    async validateUser(
        username: string,
        password: string,
        req?: Request,
    ): Promise<Users | null> {
        const user = await this.usersRepository.findOne({
            where: { USR_LOGIN: username },
        });

        if (!user) {
            await this.accessLogService.log({
                req,
                program: 'LOGIN',
                user: username,
                status: 0,
                reason: 'ไม่พบชื่อผู้ใช้งานในระบบ',
                httpStatus: 401,
            });
            return null;
        }

        if (user.USR_STATUS !== 1) {
            await this.accessLogService.log({
                req,
                program: 'LOGIN',
                user: username,
                status: 0,
                reason: 'บัญชีผู้ใช้งานถูกระงับการใช้งาน',
                httpStatus: 403,
                metadata: { userId: user.USR_ID },
            });
            throw new ForbiddenException('บัญชีผู้ใช้งานถูกระงับการใช้งาน');
        }

        const userPassword = await this.usersPasswordRepository.findOne({
            where: { USERS: user.USR_ID },
        });

        if (
            !userPassword ||
            !this.verifyPassword(password, userPassword.PWD_CURRENT)
        ) {
            await this.accessLogService.log({
                req,
                program: 'LOGIN',
                user: username,
                status: 0,
                reason: 'รหัสผ่านไม่ถูกต้อง',
                httpStatus: 401,
                metadata: { userId: user.USR_ID },
            });
            return null;
        }

        return user;
    }

    /**
     * ตรวจสอบข้อมูลผู้ใช้งานจาก JWT Payload สำหรับ JwtStrategy
     */
    async validateJwtPayload(payload: JwtPayload): Promise<Users | null> {
        const user = await this.usersRepository.findOne({
            where: { USR_ID: payload.sub },
        });

        if (!user || user.USR_STATUS !== 1) {
            return null;
        }

        return user;
    }

    /**
     * สร้าง JWT Access Token และอัปเดตเวลาเข้าสู่ระบบล่าสุด (USR_LASTLOGIN)
     */
    async login(user: Users, req?: Request) {
        const now = new Date();
        await this.usersRepository.update(
            { USR_ID: user.USR_ID },
            { USR_LASTLOGIN: now },
        );
        user.USR_LASTLOGIN = now;

        const payload: JwtPayload = {
            sub: user.USR_ID,
            username: user.USR_LOGIN,
            name: user.USR_NAME,
            email: user.USR_EMAIL,
            groups: user.GROUPS,
            vendors: user.VENDORS,
            type: 'access_token',
        };

        const expiresIn =
            this.configService.get<string>('JWT_EXPIRES_IN') || '1d';
        const accessToken = await this.jwtService.signAsync(payload);

        await this.accessLogService.log({
            req,
            program: 'LOGIN',
            user: user.USR_LOGIN,
            status: 1,
            reason: 'เข้าสู่ระบบสำเร็จ',
            httpStatus: 200,
            metadata: {
                userId: user.USR_ID,
                groups: user.GROUPS,
                vendors: user.VENDORS,
            },
        });

        return {
            access_token: accessToken,
            token_type: 'Bearer',
            expires_in: expiresIn,
            user: this.sanitizeUser(user),
        };
    }

    /**
     * ลงทะเบียนผู้ใช้งานใหม่ลงในตาราง USERS และ USERS_PASSWORD
     */
    async register(registerDto: RegisterDto, req?: Request, currentUser?: Users) {
        const existingUser = await this.usersRepository.findOne({
            where: { USR_LOGIN: registerDto.USR_LOGIN },
        });

        if (existingUser) {
            await this.accessLogService.log({
                req,
                program: 'REGISTER',
                user: registerDto.USR_LOGIN,
                status: 0,
                reason: 'ชื่อผู้ใช้งาน (USR_LOGIN) นี้มีอยู่ในระบบแล้ว',
                httpStatus: 409,
                metadata: {
                    registeredBy: currentUser?.USR_LOGIN ?? null,
                },
            });
            throw new ConflictException(
                'ชื่อผู้ใช้งาน (USR_LOGIN) นี้มีอยู่ในระบบแล้ว',
            );
        }

        const now = new Date();
        const newUser = this.usersRepository.create({
            USR_LOGIN: registerDto.USR_LOGIN,
            USR_NAME: registerDto.USR_NAME,
            USR_EMAIL: registerDto.USR_EMAIL,
            USR_PIC: registerDto.USR_PIC ?? null,
            USR_PIC_EMAIL: registerDto.USR_PIC_EMAIL ?? null,
            GROUPS: registerDto.GROUPS ?? 16,
            VENDORS: registerDto.VENDORS ?? null,
            PROD_ID: registerDto.PROD_ID ?? null,
            USR_STATUS: 1,
            USR_PDPA: 0,
            USR_REGISTDATE: now,
            USR_LASTUPDATE: now,
        });

        const savedUser = await this.usersRepository.save(newUser);

        const userPassword = this.usersPasswordRepository.create({
            USERS: savedUser.USR_ID,
            PWD_CURRENT: this.hashPassword(registerDto.password),
            PWD_PREVIOUS: null,
            PWD_UPDATEDATE: now,
        });

        await this.usersPasswordRepository.save(userPassword);

        await this.accessLogService.log({
            req,
            program: 'REGISTER',
            user: registerDto.USR_LOGIN,
            status: 1,
            reason: 'สร้างบัญชีผู้ใช้งานสำเร็จ',
            httpStatus: 201,
            metadata: {
                newUserId: savedUser.USR_ID,
                registeredBy: currentUser?.USR_LOGIN ?? null,
            },
        });

        return {
            message: 'สร้างบัญชีผู้ใช้งานสำเร็จ',
            user: this.sanitizeUser(savedUser),
        };
    }

    /**
     * เปลี่ยนรหัสผ่านและบันทึกรหัสผ่านเดิมไว้ใน PWD_PREVIOUS
     */
    async changePassword(
        userId: number,
        changePasswordDto: ChangePasswordDto,
        req?: Request,
    ) {
        const user = await this.usersRepository.findOne({
            where: { USR_ID: userId },
        });

        if (!user) {
            await this.accessLogService.log({
                req,
                program: 'CHANGE_PASSWORD',
                user: `ID:${userId}`,
                status: 0,
                reason: 'ไม่พบข้อมูลผู้ใช้งาน',
                httpStatus: 404,
            });
            throw new NotFoundException('ไม่พบข้อมูลผู้ใช้งาน');
        }

        const userPassword = await this.usersPasswordRepository.findOne({
            where: { USERS: userId },
        });

        if (
            !userPassword ||
            !this.verifyPassword(
                changePasswordDto.currentPassword,
                userPassword.PWD_CURRENT,
            )
        ) {
            await this.accessLogService.log({
                req,
                program: 'CHANGE_PASSWORD',
                user: user.USR_LOGIN,
                status: 0,
                reason: 'รหัสผ่านปัจจุบันไม่ถูกต้อง',
                httpStatus: 401,
                metadata: { userId },
            });
            throw new UnauthorizedException('รหัสผ่านปัจจุบันไม่ถูกต้อง');
        }

        if (
            this.verifyPassword(
                changePasswordDto.newPassword,
                userPassword.PWD_CURRENT,
            )
        ) {
            await this.accessLogService.log({
                req,
                program: 'CHANGE_PASSWORD',
                user: user.USR_LOGIN,
                status: 0,
                reason: 'รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านปัจจุบัน',
                httpStatus: 400,
                metadata: { userId },
            });
            throw new BadRequestException(
                'รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านปัจจุบัน',
            );
        }

        const now = new Date();
        const newHashedPassword = this.hashPassword(
            changePasswordDto.newPassword,
        );

        userPassword.PWD_PREVIOUS = userPassword.PWD_CURRENT;
        userPassword.PWD_CURRENT = newHashedPassword;
        userPassword.PWD_UPDATEDATE = now;
        await this.usersPasswordRepository.save(userPassword);

        await this.usersRepository.update(
            { USR_ID: userId },
            {
                USR_RESETDATE: now,
                USR_LASTUPDATE: now,
            },
        );

        await this.accessLogService.log({
            req,
            program: 'CHANGE_PASSWORD',
            user: user.USR_LOGIN,
            status: 1,
            reason: 'เปลี่ยนรหัสผ่านสำเร็จ',
            httpStatus: 200,
            metadata: { userId },
        });

        return {
            message: 'เปลี่ยนรหัสผ่านสำเร็จ',
        };
    }

    /**
     * ดึงข้อมูลโปรไฟล์ของผู้ใช้งานปัจจุบัน
     */
    async getProfile(userId: number) {
        const user = await this.usersRepository.findOne({
            where: { USR_ID: userId },
        });

        if (!user) {
            throw new NotFoundException('ไม่พบข้อมูลผู้ใช้งาน');
        }

        return this.sanitizeUser(user);
    }

    /**
     * ร้องขอการรีเซ็ตรหัสผ่าน (Forgot Password)
     * สร้าง Token สำหรับนำไปเปลี่ยนรหัสผ่าน (มีอายุสั้น เช่น 15 นาที)
     */
    async forgotPassword(forgotPasswordDto: ForgotPasswordDto, req?: Request) {
        const identifier = forgotPasswordDto.identifier.trim();
        const user = await this.usersRepository.findOne({
            where: [{ USR_LOGIN: identifier }, { USR_EMAIL: identifier }],
        });

        // เพื่อความปลอดภัย: ไม่ควรบอกผู้ใช้ว่าพบหรือไม่พบบัญชีในระบบ (ป้องกันการ enumerate username/email)
        if (!user || user.USR_STATUS !== 1) {
            await this.accessLogService.log({
                req,
                program: 'FORGOT_PASSWORD',
                user: identifier,
                status: 0,
                reason: 'ร้องขอการรีเซ็ตรหัสผ่านแต่ไม่พบบัญชีผู้ใช้งานหรือบัญชีถูกระงับ',
                httpStatus: 200,
            });
            return {
                message:
                    'หากข้อมูลผู้ใช้งานถูกต้อง ระบบได้ดำเนินการส่งคำแนะนำการรีเซ็ตรหัสผ่านแล้ว',
            };
        }

        const resetExpiresIn = (this.configService.get<string>(
            'RESET_PASSWORD_EXPIRES_IN',
        ) || '15m') as StringValue;

        const payload = {
            sub: user.USR_ID,
            type: 'reset_password',
        };

        const resetToken = await this.jwtService.signAsync(payload, {
            expiresIn: resetExpiresIn,
        });

        await this.recordResetToken(user.USR_ID, resetToken, 'RESET_PASSWORD');

        // ส่งอีเมลสำหรับรีเซ็ตรหัสผ่านไปยังอีเมลของผู้ใช้ (ผ่าน Mail Service -> Mailpit / SMTP)
        if (user.USR_EMAIL) {
            await this.mailService.sendPasswordResetEmail(
                user.USR_EMAIL,
                user.USR_NAME || user.USR_LOGIN,
                resetToken,
            );
        }

        await this.accessLogService.log({
            req,
            program: 'FORGOT_PASSWORD',
            user: user.USR_LOGIN,
            status: 1,
            reason: 'ส่งคำขอรีเซ็ตรหัสผ่านไปยังอีเมลสำเร็จ',
            httpStatus: 200,
            metadata: {
                userId: user.USR_ID,
                email: user.USR_EMAIL,
            },
        });

        return {
            message:
                'หากข้อมูลผู้ใช้งานถูกต้อง ระบบได้ดำเนินการส่งคำแนะนำการรีเซ็ตรหัสผ่านแล้ว',
            // ส่ง reset_token กลับไปด้วยเพื่ออำนวยความสะดวกในการทดสอบ/พัฒนา (ใน Production สามารถปิดได้)
            reset_token: resetToken,
        };
    }

    /**
     * สร้าง Token สำหรับตั้งรหัสผ่านครั้งแรก (Welcome / Invite)
     * ใช้ flow เดียวกับ reset_password แต่กำหนดอายุได้ยาวกว่าผ่าน WELCOME_PASSWORD_EXPIRES_IN (default: 7d)
     */
    async generatePasswordSetupToken(
        userId: number,
        expiresInOverride?: string,
    ): Promise<{ token: string; expiresIn: string }> {
        const expiresIn = (expiresInOverride ||
            this.configService.get<string>('WELCOME_PASSWORD_EXPIRES_IN') ||
            '7d') as StringValue;

        const token = await this.jwtService.signAsync(
            {
                sub: userId,
                type: 'reset_password',
            },
            { expiresIn },
        );

        await this.recordResetToken(userId, token, 'WELCOME');

        return { token, expiresIn };
    }

    /**
     * ตรวจสอบว่า Reset Password Token ยังใช้งานได้หรือไม่ (ยังไม่หมดอายุและยังไม่ถูกใช้งาน)
     */
    async verifyResetToken(token: string) {
        if (!token || typeof token !== 'string' || !token.trim()) {
            throw new BadRequestException('กรุณาระบุ Token สำหรับตรวจสอบ');
        }

        const trimmedToken = token.trim();

        if (this.isTokenRevoked(trimmedToken)) {
            return {
                valid: false,
                message: 'ลิงก์รีเซ็ตรหัสผ่านนี้ถูกใช้งานไปแล้ว หรือหมดอายุการใช้งาน',
                reason: 'REVOKED',
            };
        }

        let decoded: any;
        try {
            decoded = await this.jwtService.verifyAsync(trimmedToken);
        } catch (error: any) {
            const isExpired = error?.name === 'TokenExpiredError';
            return {
                valid: false,
                message: isExpired
                    ? 'ลิงก์รีเซ็ตรหัสผ่านหมดอายุแล้ว กรุณาทำรายการใหม่อีกครั้ง'
                    : 'ลิงก์รีเซ็ตรหัสผ่านไม่ถูกต้อง หรือรูปแบบไม่สมบูรณ์',
                reason: isExpired ? 'EXPIRED' : 'INVALID',
            };
        }

        if (decoded?.type !== 'reset_password') {
            return {
                valid: false,
                message: 'ประเภทของ Token ไม่ถูกต้องสำหรับการรีเซ็ตรหัสผ่าน',
                reason: 'INVALID_TYPE',
            };
        }

        const userId = decoded.sub;
        const user = await this.usersRepository.findOne({
            where: { USR_ID: userId },
        });

        if (!user || user.USR_STATUS !== 1) {
            return {
                valid: false,
                message: 'ไม่พบข้อมูลผู้ใช้งาน หรือบัญชีผู้ใช้งานถูกระงับ',
                reason: 'USER_INACTIVE',
            };
        }

        const tokenRecord = await this.resetTokensRepository.findOne({
            where: { TKN_HASH: this.hashToken(trimmedToken) },
        });
        if (tokenRecord?.TKN_USED_AT) {
            return {
                valid: false,
                message: 'ลิงก์รีเซ็ตรหัสผ่านนี้ถูกใช้งานไปแล้ว หรือหมดอายุการใช้งาน',
                reason: 'REVOKED',
            };
        }

        return {
            valid: true,
            message: 'Token ถูกต้องและยังไม่หมดอายุ สามารถใช้ตั้งรหัสผ่านใหม่ได้',
            userId: user.USR_ID,
            username: user.USR_LOGIN,
            email: user.USR_EMAIL,
            expiresAt: decoded.exp
                ? new Date(decoded.exp * 1000).toISOString()
                : undefined,
        };
    }

    /**
     * ตั้งรหัสผ่านใหม่ด้วย Reset Token
     */
    async resetPassword(resetPasswordDto: ResetPasswordDto, req?: Request) {
        const { token, newPassword } = resetPasswordDto;

        if (this.isTokenRevoked(token)) {
            await this.accessLogService.log({
                req,
                program: 'RESET_PASSWORD',
                user: 'UNKNOWN',
                status: 0,
                reason: 'Token นี้ถูกใช้งานแล้ว หรือหมดอายุการใช้งาน',
                httpStatus: 400,
            });
            throw new BadRequestException(
                'Token นี้ถูกใช้งานแล้ว หรือหมดอายุการใช้งาน',
            );
        }

        let decoded: any;
        try {
            decoded = await this.jwtService.verifyAsync(token);
        } catch {
            await this.accessLogService.log({
                req,
                program: 'RESET_PASSWORD',
                user: 'UNKNOWN',
                status: 0,
                reason: 'Token สำหรับรีเซ็ตรหัสผ่านไม่ถูกต้อง หรือหมดอายุแล้ว',
                httpStatus: 400,
            });
            throw new BadRequestException(
                'Token สำหรับรีเซ็ตรหัสผ่านไม่ถูกต้อง หรือหมดอายุแล้ว',
            );
        }

        if (decoded.type !== 'reset_password') {
            await this.accessLogService.log({
                req,
                program: 'RESET_PASSWORD',
                user: 'UNKNOWN',
                status: 0,
                reason: 'ประเภทของ Token ไม่ถูกต้องสำหรับการรีเซ็ตรหัสผ่าน',
                httpStatus: 400,
            });
            throw new BadRequestException(
                'ประเภทของ Token ไม่ถูกต้องสำหรับการรีเซ็ตรหัสผ่าน',
            );
        }

        const userId = decoded.sub;
        const user = await this.usersRepository.findOne({
            where: { USR_ID: userId },
        });

        if (!user || user.USR_STATUS !== 1) {
            await this.accessLogService.log({
                req,
                program: 'RESET_PASSWORD',
                user: `ID:${userId}`,
                status: 0,
                reason: 'ไม่พบข้อมูลผู้ใช้งาน หรือบัญชีถูกระงับ',
                httpStatus: 404,
            });
            throw new NotFoundException(
                'ไม่พบข้อมูลผู้ใช้งาน หรือบัญชีถูกระงับ',
            );
        }

        const tokenHash = this.hashToken(token);
        const tokenRecord = await this.resetTokensRepository.findOne({
            where: { TKN_HASH: tokenHash },
        });

        if (tokenRecord?.TKN_USED_AT) {
            await this.accessLogService.log({
                req,
                program: 'RESET_PASSWORD',
                user: user.USR_LOGIN,
                status: 0,
                reason: 'Token นี้ถูกใช้งานแล้ว หรือหมดอายุการใช้งาน',
                httpStatus: 400,
                metadata: { userId: user.USR_ID },
            });
            throw new BadRequestException(
                'Token นี้ถูกใช้งานแล้ว หรือหมดอายุการใช้งาน',
            );
        }

        const userPassword = await this.usersPasswordRepository.findOne({
            where: { USERS: userId },
        });

        if (!userPassword) {
            throw new NotFoundException('ไม่พบข้อมูลรหัสผ่านในระบบ');
        }

        if (this.verifyPassword(newPassword, userPassword.PWD_CURRENT)) {
            await this.accessLogService.log({
                req,
                program: 'RESET_PASSWORD',
                user: user.USR_LOGIN,
                status: 0,
                reason: 'รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านเดิม',
                httpStatus: 400,
                metadata: { userId: user.USR_ID },
            });
            throw new BadRequestException(
                'รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านเดิม',
            );
        }

        const now = new Date();
        const newHashed = this.hashPassword(newPassword);

        userPassword.PWD_PREVIOUS = userPassword.PWD_CURRENT;
        userPassword.PWD_CURRENT = newHashed;
        userPassword.PWD_UPDATEDATE = now;
        await this.usersPasswordRepository.save(userPassword);

        await this.usersRepository.update(
            { USR_ID: userId },
            {
                USR_RESETDATE: now,
                USR_LASTUPDATE: now,
            },
        );

        // บันทึก TKN_USED_AT ลงฐานข้อมูลสำหรับ Token นี้ (จำสถานะข้าม Server Restart โดยไม่กระทบ Token อื่นที่ยังไม่ถูกใช้)
        if (tokenRecord) {
            await this.resetTokensRepository.update(
                { TKN_ID: tokenRecord.TKN_ID },
                { TKN_USED_AT: now },
            );
        } else {
            const expiresAt = decoded?.exp
                ? new Date(decoded.exp * 1000)
                : now;
            await this.resetTokensRepository.save(
                this.resetTokensRepository.create({
                    USR_ID: userId,
                    TKN_HASH: tokenHash,
                    TKN_TYPE: 'RESET_PASSWORD',
                    TKN_EXPIRES_AT: expiresAt,
                    TKN_USED_AT: now,
                    TKN_CREATED_AT: now,
                }),
            );
        }

        // เพิกถอน resetToken ใน Memory เพิ่มเติมเพื่อป้องกันการใช้ซ้ำทันที
        await this.logout(token, req, user);

        await this.accessLogService.log({
            req,
            program: 'RESET_PASSWORD',
            user: user.USR_LOGIN,
            status: 1,
            reason: 'ตั้งรหัสผ่านใหม่สำเร็จ',
            httpStatus: 200,
            metadata: { userId: user.USR_ID },
        });

        return {
            message: 'ตั้งรหัสผ่านใหม่สำเร็จ สามารถเข้าสู่ระบบด้วยรหัสผ่านใหม่ได้ทันที',
        };
    }

    /**
     * ออกจากระบบและเพิกถอน JWT Token ปัจจุบัน
     */
    async logout(token?: string, req?: Request, currentUser?: Users) {
        let username = currentUser?.USR_LOGIN;
        if (token) {
            this.cleanupExpiredTokens();
            const decoded = this.jwtService.decode(token) as JwtPayload | null;
            if (!username && decoded?.username) {
                username = decoded.username;
            }
            const expMs = decoded?.exp
                ? decoded.exp * 1000
                : Date.now() + 24 * 60 * 60 * 1000;
            this.revokedTokens.set(token, expMs);
        }

        await this.accessLogService.log({
            req,
            program: 'LOGOUT',
            user: username || 'ANONYMOUS',
            status: 1,
            reason: 'ออกจากระบบสำเร็จ',
            httpStatus: 200,
            metadata: currentUser ? { userId: currentUser.USR_ID } : null,
        });

        return {
            message: 'ออกจากระบบสำเร็จ',
        };
    }

    /**
     * ตรวจสอบว่า Token ถูกเพิกถอนแล้วหรือไม่
     */
    isTokenRevoked(token: string): boolean {
        this.cleanupExpiredTokens();
        return this.revokedTokens.has(token);
    }

    private hashToken(token: string): string {
        return createHash('sha256').update(token).digest('hex');
    }

    private async recordResetToken(
        userId: number,
        token: string,
        type: ResetTokenType,
    ): Promise<void> {
        const now = new Date();
        const decoded = this.jwtService.decode(token) as { exp?: number } | null;
        const fallbackMs =
            type === 'WELCOME'
                ? 7 * 24 * 60 * 60 * 1000
                : 15 * 60 * 1000;
        const expiresAt = decoded?.exp
            ? new Date(decoded.exp * 1000)
            : new Date(now.getTime() + fallbackMs);

        const record = this.resetTokensRepository.create({
            USR_ID: userId,
            TKN_HASH: this.hashToken(token),
            TKN_TYPE: type,
            TKN_EXPIRES_AT: expiresAt,
            TKN_USED_AT: null,
            TKN_CREATED_AT: now,
        });
        await this.resetTokensRepository.save(record);
    }

    private cleanupExpiredTokens() {
        const now = Date.now();
        for (const [token, expMs] of this.revokedTokens.entries()) {
            if (expMs <= now) {
                this.revokedTokens.delete(token);
            }
        }
    }

    private sanitizeUser(user: Users) {
        return {
            USR_ID: user.USR_ID,
            USR_LOGIN: user.USR_LOGIN,
            USR_NAME: user.USR_NAME,
            USR_EMAIL: user.USR_EMAIL,
            USR_STATUS: user.USR_STATUS,
            GROUPS: user.GROUPS,
            VENDORS: user.VENDORS,
            PROD_ID: user.PROD_ID,
            USR_PIC: user.USR_PIC,
            USR_PIC_EMAIL: user.USR_PIC_EMAIL,
            USR_PDPA: user.USR_PDPA,
            USR_REGISTDATE: user.USR_REGISTDATE,
            USR_RESETDATE: user.USR_RESETDATE,
            USR_LASTLOGIN: user.USR_LASTLOGIN,
            USR_LASTUPDATE: user.USR_LASTUPDATE,
        };
    }
}
