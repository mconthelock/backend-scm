import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    UnauthorizedException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../../src/auth/auth.service.js';
import { MailService } from '../../../src/common/mail/mail.service.js';
import { AccessLogService } from '../../../src/common/access-log/access-log.service.js';
import { Users } from '../../../src/entities/table/users.entity.js';
import { UsersPassword } from '../../../src/entities/table/users-password.entity.js';
import { UsersResetToken } from '../../../src/entities/table/users-reset-token.entity.js';

describe('AuthService', () => {
    let service: AuthService;

    const mockUsersRepository = {
        findOne: vi.fn(),
        create: vi.fn(),
        save: vi.fn(),
        update: vi.fn(),
    };

    const mockUsersPasswordRepository = {
        findOne: vi.fn(),
        create: vi.fn(),
        save: vi.fn(),
    };

    const mockResetTokensRepository = {
        findOne: vi.fn().mockResolvedValue(null),
        create: vi.fn((data) => data),
        save: vi.fn(async (data) => data),
        update: vi.fn().mockResolvedValue({ affected: 1 }),
    };

    const mockJwtService = {
        signAsync: vi.fn().mockResolvedValue('mock-jwt-access-token'),
        decode: vi.fn().mockReturnValue({
            sub: 1,
            exp: Math.floor(Date.now() / 1000) + 3600,
        }),
    };

    const mockConfigService = {
        get: vi.fn((key: string) => {
            if (key === 'PASSWORD_HASH_ALGO') return 'sha256';
            if (key === 'JWT_EXPIRES_IN') return '1d';
            if (key === 'JWT_SECRET') return 'test-secret';
            return undefined;
        }),
    };

    const mockMailService = {
        sendMail: vi.fn().mockResolvedValue(undefined),
        sendPasswordResetEmail: vi.fn().mockResolvedValue(undefined),
    };

    const mockAccessLogService = {
        log: vi.fn().mockResolvedValue(null),
    };

    const sampleUser: Users = {
        USR_ID: 1,
        USR_LOGIN: 'tester',
        USR_NAME: 'Test User',
        USR_EMAIL: 'tester@example.com',
        USR_REGISTDATE: new Date('2026-01-01T00:00:00Z'),
        USR_RESETDATE: null,
        USR_PIC: null,
        USR_PIC_EMAIL: null,
        USR_STATUS: 1,
        GROUPS: 16,
        VENDORS: null,
        PROD_ID: null,
        USR_PDPA: 0,
        USR_LASTLOGIN: null,
        USR_LASTUPDATE: new Date('2026-01-01T00:00:00Z'),
    };

    beforeEach(async () => {
        vi.clearAllMocks();

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                AuthService,
                {
                    provide: getRepositoryToken(Users, 'dbConnection'),
                    useValue: mockUsersRepository,
                },
                {
                    provide: getRepositoryToken(UsersPassword, 'dbConnection'),
                    useValue: mockUsersPasswordRepository,
                },
                {
                    provide: getRepositoryToken(
                        UsersResetToken,
                        'dbConnection',
                    ),
                    useValue: mockResetTokensRepository,
                },
                {
                    provide: JwtService,
                    useValue: mockJwtService,
                },
                {
                    provide: ConfigService,
                    useValue: mockConfigService,
                },
                {
                    provide: MailService,
                    useValue: mockMailService,
                },
                {
                    provide: AccessLogService,
                    useValue: mockAccessLogService,
                },
            ],
        }).compile();

        service = module.get<AuthService>(AuthService);
    });

    it('should be defined', () => {
        expect(service).toBeDefined();
    });

    describe('hashPassword & verifyPassword', () => {
        it('should verify MD5 hashed password accurately (legacy 32 chars)', () => {
            const hashMd5 = createHash('md5')
                .update('Secret123!')
                .digest('hex');
            expect(service.verifyPassword('Secret123!', hashMd5)).toBe(true);
            expect(service.verifyPassword('WrongPass', hashMd5)).toBe(false);
        });

        it('should verify SHA-256 hashed password accurately', () => {
            const hash256 = createHash('sha256')
                .update('Secret123!')
                .digest('hex');
            expect(service.verifyPassword('Secret123!', hash256)).toBe(true);
            expect(service.verifyPassword('WrongPass', hash256)).toBe(false);
        });

        it('should verify SHA-512 hashed password accurately', () => {
            const hash512 = createHash('sha512')
                .update('Secret123!')
                .digest('hex');
            expect(service.verifyPassword('Secret123!', hash512)).toBe(true);
            expect(service.verifyPassword('WrongPass', hash512)).toBe(false);
        });
    });

    describe('validateUser', () => {
        it('should return user when credentials are valid', async () => {
            const hashedPwd = service.hashPassword('Secret123!');
            mockUsersRepository.findOne.mockResolvedValue({ ...sampleUser });
            mockUsersPasswordRepository.findOne.mockResolvedValue({
                USERS: 1,
                PWD_CURRENT: hashedPwd,
                PWD_PREVIOUS: null,
                PWD_UPDATEDATE: new Date(),
            });

            const result = await service.validateUser('tester', 'Secret123!');
            expect(result).toBeDefined();
            expect(result?.USR_LOGIN).toBe('tester');
        });

        it('should return null when user is inactive (USR_STATUS !== 1) to prevent username enumeration', async () => {
            mockUsersRepository.findOne.mockResolvedValue({
                ...sampleUser,
                USR_STATUS: 0,
            });
            mockUsersPasswordRepository.findOne.mockResolvedValue({
                USERS: 1,
                PWD_CURRENT: service.hashPassword('Secret123!'),
                PWD_PREVIOUS: null,
                PWD_UPDATEDATE: new Date(),
            });

            const result = await service.validateUser('tester', 'Secret123!');
            expect(result).toBeNull();
        });

        it('should auto-rehash legacy SHA-256 password to scrypt on successful login', async () => {
            const legacyHash = createHash('sha256')
                .update('Secret123!')
                .digest('hex');
            mockUsersRepository.findOne.mockResolvedValue({ ...sampleUser });
            mockUsersPasswordRepository.findOne.mockResolvedValue({
                USERS: 1,
                PWD_CURRENT: legacyHash,
                PWD_PREVIOUS: null,
                PWD_UPDATEDATE: new Date(),
            });
            mockUsersPasswordRepository.save.mockImplementation(async (p) => p);

            const result = await service.validateUser('tester', 'Secret123!');
            expect(result).toBeDefined();
            expect(mockUsersPasswordRepository.save).toHaveBeenCalledWith(
                expect.objectContaining({
                    USERS: 1,
                    PWD_CURRENT: expect.stringMatching(/^scrypt\$/),
                }),
            );
        });

        it('should lock account temporarily after 5 consecutive failed logins', async () => {
            mockUsersRepository.findOne.mockResolvedValue({ ...sampleUser });
            mockUsersPasswordRepository.findOne.mockResolvedValue({
                USERS: 1,
                PWD_CURRENT: service.hashPassword('Secret123!'),
                PWD_PREVIOUS: null,
                PWD_UPDATEDATE: new Date(),
            });

            for (let i = 0; i < 5; i++) {
                const res = await service.validateUser('locktest', 'WrongPass');
                expect(res).toBeNull();
            }

            await expect(
                service.validateUser('locktest', 'Secret123!'),
            ).rejects.toThrow();
        });

        it('should return null when password does not match', async () => {
            mockUsersRepository.findOne.mockResolvedValue({ ...sampleUser });
            mockUsersPasswordRepository.findOne.mockResolvedValue({
                USERS: 1,
                PWD_CURRENT: service.hashPassword('Secret123!'),
                PWD_PREVIOUS: null,
                PWD_UPDATEDATE: new Date(),
            });

            const result = await service.validateUser('tester', 'WrongPass');
            expect(result).toBeNull();
        });
    });

    describe('login', () => {
        it('should update USR_LASTLOGIN and return JWT access token', async () => {
            mockUsersRepository.update.mockResolvedValue({ affected: 1 });
            const result = await service.login({ ...sampleUser });

            expect(mockUsersRepository.update).toHaveBeenCalledWith(
                { USR_ID: 1 },
                { USR_LASTLOGIN: expect.any(Date) },
            );
            expect(result.access_token).toBe('mock-jwt-access-token');
            expect(result.token_type).toBe('Bearer');
            expect(result.user.USR_LOGIN).toBe('tester');
        });
    });

    describe('register', () => {
        it('should create user and password record when USR_LOGIN is unique', async () => {
            mockUsersRepository.findOne.mockResolvedValue(null);
            mockUsersRepository.create.mockImplementation((dto) => ({
                ...dto,
                USR_ID: 2,
            }));
            mockUsersRepository.save.mockImplementation(async (u) => u);
            mockUsersPasswordRepository.create.mockImplementation((p) => p);
            mockUsersPasswordRepository.save.mockImplementation(async (p) => p);

            const res = await service.register({
                USR_LOGIN: 'newuser',
                password: 'Password123',
                USR_NAME: 'New User',
                USR_EMAIL: 'new@example.com',
            });

            expect(res.user.USR_LOGIN).toBe('newuser');
            expect(mockUsersPasswordRepository.save).toHaveBeenCalledWith(
                expect.objectContaining({
                    USERS: 2,
                    PWD_CURRENT: expect.stringMatching(/^scrypt\$/),
                    PWD_PREVIOUS: null,
                }),
            );
            const savedPwd = mockUsersPasswordRepository.save.mock.calls[0][0];
            expect(service.verifyPassword('Password123', savedPwd.PWD_CURRENT)).toBe(true);
        });

        it('should throw ForbiddenException if a vendor user attempts to register a user', async () => {
            await expect(
                service.register(
                    {
                        USR_LOGIN: 'escalated',
                        password: 'Password1234',
                        USR_NAME: 'Escalated',
                        USR_EMAIL: 'esc@example.com',
                    },
                    undefined,
                    { ...sampleUser, GROUPS: 16, VENDORS: 42 },
                ),
            ).rejects.toThrow(ForbiddenException);
        });

        it('should throw ConflictException if USR_LOGIN already exists', async () => {
            mockUsersRepository.findOne.mockResolvedValue(sampleUser);

            await expect(
                service.register({
                    USR_LOGIN: 'tester',
                    password: 'Password123',
                    USR_NAME: 'Tester',
                    USR_EMAIL: 'tester@example.com',
                }),
            ).rejects.toThrow(ConflictException);
        });
    });

    describe('changePassword', () => {
        it('should move current password to PWD_PREVIOUS and update PWD_CURRENT', async () => {
            const oldHash = service.hashPassword('OldPass123');

            mockUsersRepository.findOne.mockResolvedValue({ ...sampleUser });
            mockUsersPasswordRepository.findOne.mockResolvedValue({
                USERS: 1,
                PWD_CURRENT: oldHash,
                PWD_PREVIOUS: null,
                PWD_UPDATEDATE: new Date(),
            });
            mockUsersPasswordRepository.save.mockImplementation(async (p) => p);
            mockUsersRepository.update.mockResolvedValue({ affected: 1 });

            const res = await service.changePassword(1, {
                currentPassword: 'OldPass123',
                newPassword: 'NewPass45678',
            });

            expect(res.message).toBe('เปลี่ยนรหัสผ่านสำเร็จ');
            expect(mockUsersPasswordRepository.save).toHaveBeenCalledWith(
                expect.objectContaining({
                    USERS: 1,
                    PWD_PREVIOUS: oldHash,
                    PWD_CURRENT: expect.stringMatching(/^scrypt\$/),
                }),
            );
            const savedPwd = mockUsersPasswordRepository.save.mock.calls[0][0];
            expect(
                service.verifyPassword('NewPass45678', savedPwd.PWD_CURRENT),
            ).toBe(true);
        });

        it('should throw UnauthorizedException when currentPassword is wrong', async () => {
            mockUsersRepository.findOne.mockResolvedValue({ ...sampleUser });
            mockUsersPasswordRepository.findOne.mockResolvedValue({
                USERS: 1,
                PWD_CURRENT: service.hashPassword('OldPass123'),
                PWD_PREVIOUS: null,
                PWD_UPDATEDATE: new Date(),
            });

            await expect(
                service.changePassword(1, {
                    currentPassword: 'WrongCurrentPassword',
                    newPassword: 'NewPass456',
                }),
            ).rejects.toThrow(UnauthorizedException);
        });

        it('should throw BadRequestException when newPassword equals currentPassword', async () => {
            mockUsersRepository.findOne.mockResolvedValue({ ...sampleUser });
            mockUsersPasswordRepository.findOne.mockResolvedValue({
                USERS: 1,
                PWD_CURRENT: service.hashPassword('SamePass123'),
                PWD_PREVIOUS: null,
                PWD_UPDATEDATE: new Date(),
            });

            await expect(
                service.changePassword(1, {
                    currentPassword: 'SamePass123',
                    newPassword: 'SamePass123',
                }),
            ).rejects.toThrow(BadRequestException);
        });
    });

    describe('logout', () => {
        it('should revoke token on logout', () => {
            expect(service.isTokenRevoked('sample-token')).toBe(false);
            service.logout('sample-token');
            expect(service.isTokenRevoked('sample-token')).toBe(true);
        });
    });

    describe('forgotPassword & resetPassword', () => {
        it('should return safe message when identifier does not exist', async () => {
            mockUsersRepository.findOne.mockResolvedValue(null);
            const res = await service.forgotPassword({
                identifier: 'unknown_user',
            });
            expect(res.message).toContain('หากข้อมูลผู้ใช้งานถูกต้อง');
            expect(res.reset_token).toBeUndefined();
        });

        it('should not expose reset_token in response when identifier exists', async () => {
            mockUsersRepository.findOne.mockResolvedValue({ ...sampleUser });
            const res = await service.forgotPassword({
                identifier: 'tester',
            });
            expect(res.message).toContain('หากข้อมูลผู้ใช้งานถูกต้อง');
            expect((res as any).reset_token).toBeUndefined();
            expect(mockMailService.sendPasswordResetEmail).toHaveBeenCalledWith(
                sampleUser.USR_EMAIL,
                sampleUser.USR_NAME,
                'mock-jwt-access-token',
            );
        });

        it('should successfully reset password with valid token and revoke the token', async () => {
            const oldHash = service.hashPassword('OldPass123');
            (mockJwtService as any).verifyAsync = vi.fn().mockResolvedValue({
                sub: 1,
                type: 'reset_password',
            });

            mockUsersRepository.findOne.mockResolvedValue({ ...sampleUser });
            mockUsersPasswordRepository.findOne.mockResolvedValue({
                USERS: 1,
                PWD_CURRENT: oldHash,
                PWD_PREVIOUS: null,
                PWD_UPDATEDATE: new Date(),
            });
            mockUsersPasswordRepository.save.mockImplementation(async (p) => p);
            mockUsersRepository.update.mockResolvedValue({ affected: 1 });

            const res = await service.resetPassword({
                token: 'valid-reset-token',
                newPassword: 'BrandNewPassword123',
            });

            expect(res.message).toContain('ตั้งรหัสผ่านใหม่สำเร็จ');
            expect(service.isTokenRevoked('valid-reset-token')).toBe(true);
        });
    });

    describe('verifyResetToken', () => {
        it('should throw BadRequestException if token is missing or empty', async () => {
            await expect(service.verifyResetToken('')).rejects.toThrow(
                BadRequestException,
            );
        });

        it('should return valid: false with reason REVOKED if token has been revoked', async () => {
            service.logout('revoked-token');
            const res = await service.verifyResetToken('revoked-token');
            expect(res.valid).toBe(false);
            expect(res.reason).toBe('REVOKED');
        });

        it('should return valid: false with reason EXPIRED when token is expired', async () => {
            const expiredError = new Error('jwt expired');
            expiredError.name = 'TokenExpiredError';
            (mockJwtService as any).verifyAsync = vi
                .fn()
                .mockRejectedValue(expiredError);

            const res = await service.verifyResetToken('expired-token');
            expect(res.valid).toBe(false);
            expect(res.reason).toBe('EXPIRED');
            expect(res.message).toContain('หมดอายุแล้ว');
        });

        it('should return valid: false with reason INVALID when token is invalid', async () => {
            const invalidError = new Error('invalid signature');
            invalidError.name = 'JsonWebTokenError';
            (mockJwtService as any).verifyAsync = vi
                .fn()
                .mockRejectedValue(invalidError);

            const res = await service.verifyResetToken('invalid-token');
            expect(res.valid).toBe(false);
            expect(res.reason).toBe('INVALID');
        });

        it('should return valid: false with reason INVALID_TYPE if payload type is not reset_password', async () => {
            (mockJwtService as any).verifyAsync = vi.fn().mockResolvedValue({
                sub: 1,
                type: 'access_token',
            });

            const res = await service.verifyResetToken('access-token');
            expect(res.valid).toBe(false);
            expect(res.reason).toBe('INVALID_TYPE');
        });

        it('should return valid: false if user does not exist or is inactive', async () => {
            (mockJwtService as any).verifyAsync = vi.fn().mockResolvedValue({
                sub: 999,
                type: 'reset_password',
            });
            mockUsersRepository.findOne.mockResolvedValue(null);

            const res = await service.verifyResetToken('valid-token-no-user');
            expect(res.valid).toBe(false);
            expect(res.reason).toBe('USER_INACTIVE');
        });

        it('should return valid: true without leaking PII if token is valid and user is active', async () => {
            const exp = Math.floor(Date.now() / 1000) + 900;
            (mockJwtService as any).verifyAsync = vi.fn().mockResolvedValue({
                sub: 1,
                type: 'reset_password',
                exp,
            });
            mockUsersRepository.findOne.mockResolvedValue({ ...sampleUser });

            const res = await service.verifyResetToken('valid-active-token');
            expect(res.valid).toBe(true);
            expect((res as any).userId).toBeUndefined();
            expect((res as any).username).toBeUndefined();
            expect((res as any).email).toBeUndefined();
            expect(res.expiresAt).toBeDefined();
        });

        it('should invalidate JWT in validateJwtPayload if password was changed after token issuance', async () => {
            const resetDate = new Date('2026-12-30T10:00:00Z');
            mockUsersRepository.findOne.mockResolvedValue({
                ...sampleUser,
                USR_RESETDATE: resetDate,
            });

            const stale = await service.validateJwtPayload({
                sub: 1,
                username: 'tester',
                name: 'Test User',
                email: 'tester@example.com',
                groups: 16,
                pwdChangedAt: resetDate.getTime() - 60_000,
            });
            expect(stale).toBeNull();

            const fresh = await service.validateJwtPayload({
                sub: 1,
                username: 'tester',
                name: 'Test User',
                email: 'tester@example.com',
                groups: 16,
                pwdChangedAt: resetDate.getTime(),
            });
            expect(fresh).toBeDefined();
        });

        it('should return REVOKED if token is marked TKN_USED_AT in database (survives restart)', async () => {
            (mockJwtService as any).verifyAsync = vi.fn().mockResolvedValue({
                sub: 1,
                type: 'reset_password',
                exp: Math.floor(Date.now() / 1000) + 3600,
            });
            mockUsersRepository.findOne.mockResolvedValue({ ...sampleUser });
            mockResetTokensRepository.findOne.mockResolvedValueOnce({
                TKN_ID: 10,
                USR_ID: 1,
                TKN_USED_AT: new Date('2026-11-22T12:00:00.000Z'),
            });

            const res = await service.verifyResetToken('used-token-in-db');
            expect(res.valid).toBe(false);
            expect(res.reason).toBe('REVOKED');
        });

        it('should return valid: true if token is unused in database even if USR_RESETDATE was updated by another token', async () => {
            (mockJwtService as any).verifyAsync = vi.fn().mockResolvedValue({
                sub: 1,
                type: 'reset_password',
                iat: Math.floor(Date.now() / 1000) - 300,
                exp: Math.floor(Date.now() / 1000) + 3600,
            });
            mockUsersRepository.findOne.mockResolvedValue({
                ...sampleUser,
                USR_RESETDATE: new Date(),
            });
            mockResetTokensRepository.findOne.mockResolvedValueOnce({
                TKN_ID: 11,
                USR_ID: 1,
                TKN_USED_AT: null,
            });

            const res = await service.verifyResetToken('another-unused-token');
            expect(res.valid).toBe(true);
        });

        it('should reject resetPassword if token is already marked TKN_USED_AT in database', async () => {
            (mockJwtService as any).verifyAsync = vi.fn().mockResolvedValue({
                sub: 1,
                type: 'reset_password',
                exp: Math.floor(Date.now() / 1000) + 3600,
            });
            mockUsersRepository.findOne.mockResolvedValue({ ...sampleUser });
            mockResetTokensRepository.findOne.mockResolvedValueOnce({
                TKN_ID: 10,
                USR_ID: 1,
                TKN_USED_AT: new Date('2026-11-22T12:00:00.000Z'),
            });

            await expect(
                service.resetPassword({
                    token: 'used-token-in-db',
                    newPassword: 'NewStrongPassword#2026',
                }),
            ).rejects.toThrow(BadRequestException);
        });

        it('should record WELCOME token hash in USERS_RESET_TOKENS on generatePasswordSetupToken', async () => {
            const res = await service.generatePasswordSetupToken(1);
            expect(res.token).toBe('mock-jwt-access-token');
            expect(res.expiresIn).toBe('7d');
            expect(mockResetTokensRepository.save).toHaveBeenCalledWith(
                expect.objectContaining({
                    USR_ID: 1,
                    TKN_TYPE: 'WELCOME',
                    TKN_USED_AT: null,
                    TKN_HASH: createHash('sha256')
                        .update('mock-jwt-access-token')
                        .digest('hex'),
                }),
            );
        });
    });
});
