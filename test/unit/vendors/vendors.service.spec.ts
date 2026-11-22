import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { vi } from 'vitest';
import { NotFoundException, ConflictException } from '@nestjs/common';
import { VendorsService } from '../../../src/vendors/vendors.service.js';
import { VendorsRepository } from '../../../src/vendors/vendors.repository.js';
import { AuthService } from '../../../src/auth/auth.service.js';
import { MailService } from '../../../src/common/mail/mail.service.js';
import { Vendors } from '../../../src/entities/table/vendors.entity.js';
import { VendorsAddress } from '../../../src/entities/table/vendors-address.entity.js';

describe('VendorsService', () => {
    let service: VendorsService;

    const mockQueryBuilder = {
        leftJoinAndSelect: vi.fn().mockReturnThis(),
        andWhere: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockReturnThis(),
        skip: vi.fn().mockReturnThis(),
        take: vi.fn().mockReturnThis(),
        getManyAndCount: vi.fn(),
    };

    const mockVendorsRepository = {
        createQueryBuilder: vi.fn(() => mockQueryBuilder),
        findOne: vi.fn(),
        delete: vi.fn(),
    };

    const mockVendorsAddressRepository = {};

    const mockVndRepo = {
        findVendorByCode: vi.fn(),
        createVendor: vi.fn(async (data) => data),
        createAddress: vi.fn(async (data) => data),
        createAddresses: vi.fn(async (data) => data),
        deleteAddressesByVendor: vi.fn(),
        findUserByLogin: vi.fn(),
        saveUser: vi.fn(async (data) => ({ USR_ID: 101, ...data })),
        saveUserPassword: vi.fn(async (data) => data),
    };

    const mockAuthService = {
        hashPassword: vi.fn((pwd: string) => `hashed:${pwd}`),
        generatePasswordSetupToken: vi.fn(async () => ({
            token: 'setup-jwt-token',
            expiresIn: '7d',
        })),
    };

    const mockMailService = {
        sendWelcomeUserEmail: vi.fn(async () => undefined),
    };

    beforeEach(async () => {
        vi.clearAllMocks();

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                VendorsService,
                {
                    provide: getRepositoryToken(Vendors, 'dbConnection'),
                    useValue: mockVendorsRepository,
                },
                {
                    provide: getRepositoryToken(VendorsAddress, 'dbConnection'),
                    useValue: mockVendorsAddressRepository,
                },
                {
                    provide: VendorsRepository,
                    useValue: mockVndRepo,
                },
                {
                    provide: AuthService,
                    useValue: mockAuthService,
                },
                {
                    provide: MailService,
                    useValue: mockMailService,
                },
            ],
        }).compile();

        service = module.get<VendorsService>(VendorsService);
    });

    it('should be defined', () => {
        expect(service).toBeDefined();
    });

    describe('findAll', () => {
        it('should return paginated vendors', async () => {
            const mockList = [{ VND_CODE: 'V0001', VND_NAME: 'Vendor A' }];
            mockQueryBuilder.getManyAndCount.mockResolvedValue([mockList, 1]);

            const res = await service.findAll({ page: 1, limit: 10, search: 'A' });
            expect(res.items).toEqual(mockList);
            expect(res.meta.total).toBe(1);
            expect(res.meta.totalPages).toBe(1);
        });
    });

    describe('findOne', () => {
        it('should return vendor by VND_CODE', async () => {
            const vendor = { VND_CODE: 'V0001', VND_NAME: 'Vendor A' };
            mockVndRepo.findVendorByCode.mockResolvedValue(vendor);

            const res = await service.findOne('V0001');
            expect(res).toEqual(vendor);
        });

        it('should throw NotFoundException if vendor not found', async () => {
            mockVndRepo.findVendorByCode.mockResolvedValue(null);

            await expect(service.findOne('V9999')).rejects.toThrow(
                NotFoundException,
            );
        });
    });

    describe('create', () => {
        it('should throw ConflictException if duplicate VND_CODE exists', async () => {
            mockVendorsRepository.findOne.mockResolvedValue({ VND_CODE: 'V0001' });

            await expect(
                service.create({
                    VND_CODE: 'V0001',
                    VND_NAME: 'Test Vendor',
                }),
            ).rejects.toThrow(ConflictException);
        });

        it('should create vendor with addresses successfully', async () => {
            mockVendorsRepository.findOne.mockResolvedValue(null); // check exists
            mockVndRepo.findVendorByCode.mockResolvedValue({
                VND_CODE: 'V0001',
                VND_NAME: 'Test Vendor',
                addresses: [],
            }); // findOne after creation

            const res = await service.create(
                {
                    VND_CODE: 'V0001',
                    VND_NAME: 'Test Vendor',
                    addresses: [
                        {
                            ADDR_CITY: 'Bangkok',
                        },
                    ],
                },
                'admin',
            );

            expect(mockVndRepo.createVendor).toHaveBeenCalled();
            expect(mockVndRepo.createAddresses).toHaveBeenCalled();
            expect(res.VND_CODE).toBe('V0001');
        });
    });

    describe('remove', () => {
        it('should delete vendor if exists', async () => {
            mockVndRepo.findVendorByCode.mockResolvedValue({ VND_CODE: 'V0001' });
            mockVendorsRepository.delete.mockResolvedValue({ affected: 1 });

            const res = await service.remove('V0001');
            expect(res.message).toContain("ลบข้อมูลคู่ค้า รหัส 'V0001' สำเร็จ");
        });
    });

    describe('syncFromPurVmm', () => {
        it('should create vendor, addresses, and new SCMUSER with password', async () => {
            mockVndRepo.findVendorByCode
                .mockResolvedValueOnce(null)
                .mockResolvedValueOnce({
                    VND_CODE: '60533',
                    VND_NAME: 'ACME Parts',
                    VND_TYPE: 'Direct',
                    VND_STATUS: 1,
                    addresses: [{ ADDR_LINE1: '123 Road', ADDR_COUNTRY: 764 }],
                });
            mockVndRepo.findUserByLogin.mockResolvedValue(null);

            const res = await service.syncFromPurVmm({
                REQTYPE: 'A',
                VENDCODE: '60533',
                VENDNAME: 'ACME Parts',
                VENDGROUPTYPE: 'Direct',
                UPDATED_BY: '08035',
                ADDRESSES: [
                    {
                        ADDRTYPE: 'E',
                        ADDR1: '123 Road',
                        ADDR2: 'Bangna',
                        CITY: 'Bangkok',
                        STATE: 'BKK',
                        COUNTRY: '764',
                        POSTCODE: '10260',
                    },
                ],
                SCMUSER: [
                    {
                        USERNAME: 'acme_user',
                        NAME: 'ACME Contact',
                        EMAIL: 'contact@acme.com',
                    },
                    {
                        USERNAME: 'ACME_USER',
                        NAME: 'Duplicate Entry',
                        EMAIL: 'dup@acme.com',
                    },
                ],
            });

            expect(res.action).toBe('created');
            expect(mockVndRepo.createVendor).toHaveBeenCalledWith(
                expect.objectContaining({
                    VND_CODE: '60533',
                    VND_NAME: 'ACME Parts',
                    VND_TYPE: 'Direct',
                    VND_STATUS: 1,
                    VND_USERUPDATE: '08035',
                }),
            );
            expect(mockVndRepo.deleteAddressesByVendor).toHaveBeenCalledWith(
                '60533',
            );
            expect(mockVndRepo.createAddresses).toHaveBeenCalledWith([
                expect.objectContaining({
                    VENDOR_ID: '60533',
                    ADDR_LINE1: '123 Road',
                    ADDR_LINE2: 'Bangna',
                    ADDR_LINE3: 'BKK',
                    ADDR_CITY: 'Bangkok',
                    ADDR_COUNTRY: 764,
                    ADDR_ZIPCODE: '10260',
                    ADDR_STATUS: 1,
                }),
            ]);
            expect(mockVndRepo.saveUser).toHaveBeenCalledTimes(1);
            expect(mockVndRepo.saveUser).toHaveBeenCalledWith(
                expect.objectContaining({
                    USR_LOGIN: 'acme_user',
                    USR_NAME: 'ACME Contact',
                    USR_EMAIL: 'contact@acme.com',
                    VENDORS: 60533,
                    GROUPS: 16,
                    USR_STATUS: 1,
                }),
            );
            expect(mockVndRepo.saveUserPassword).toHaveBeenCalledWith(
                expect.objectContaining({
                    USERS: 101,
                    PWD_CURRENT: expect.stringMatching(/^hashed:[a-f0-9]{64}$/),
                    PWD_PREVIOUS: null,
                }),
            );
            expect(
                mockAuthService.generatePasswordSetupToken,
            ).toHaveBeenCalledWith(101);
            expect(mockMailService.sendWelcomeUserEmail).toHaveBeenCalledWith({
                to: 'contact@acme.com',
                recipientName: 'ACME Contact',
                username: 'acme_user',
                vendorCode: '60533',
                vendorName: 'ACME Parts',
                setupToken: 'setup-jwt-token',
                expiresIn: '7d',
            });
            expect(res.users.created).toHaveLength(1);
            expect(res.users.updated).toHaveLength(0);
        });

        it('should update existing vendor and existing SCMUSER without overwriting password', async () => {
            const existingVendor = {
                VND_CODE: '60533',
                VND_NAME: 'Old Name',
                VND_LONGNAME: 'Old Long Name',
                VND_TYPE: 'Direct',
                VND_STATUS: 1,
                VND_USERUPDATE: 'admin',
            };
            const existingUser = {
                USR_ID: 55,
                USR_LOGIN: 'acme_user',
                USR_NAME: 'Old Contact',
                USR_EMAIL: 'old@acme.com',
                USR_STATUS: 1,
                GROUPS: 16,
                VENDORS: 60533,
            };

            mockVndRepo.findVendorByCode
                .mockResolvedValueOnce(existingVendor)
                .mockResolvedValueOnce({
                    ...existingVendor,
                    VND_NAME: 'Updated Name',
                    VND_STATUS: 2,
                });
            mockVndRepo.findUserByLogin.mockResolvedValue(existingUser);

            const res = await service.syncFromPurVmm({
                REQTYPE: 'Delete',
                VENDCODE: '60533',
                VENDNAME: 'Updated Name',
                VENDGROUPTYPE: 'Indirect',
                SCMUSER: [
                    {
                        USERNAME: 'acme_user',
                        NAME: 'New Contact',
                        EMAIL: 'new@acme.com',
                    },
                ],
            });

            expect(res.action).toBe('updated');
            expect(mockVndRepo.createVendor).toHaveBeenCalledWith(
                expect.objectContaining({
                    VND_NAME: 'Updated Name',
                    VND_TYPE: 'Indirect',
                    VND_STATUS: 2,
                    VND_USERUPDATE: 'PUR-VMM',
                }),
            );
            expect(mockVndRepo.saveUser).toHaveBeenCalledWith(
                expect.objectContaining({
                    USR_ID: 55,
                    USR_NAME: 'New Contact',
                    USR_EMAIL: 'new@acme.com',
                }),
            );
            expect(mockVndRepo.saveUserPassword).not.toHaveBeenCalled();
            expect(mockMailService.sendWelcomeUserEmail).not.toHaveBeenCalled();
            expect(res.users.created).toHaveLength(0);
            expect(res.users.updated).toHaveLength(1);
        });

        it('should safely store null for non-numeric COUNTRY and non-numeric VENDCODE in USERS.VENDORS', async () => {
            mockVndRepo.findVendorByCode
                .mockResolvedValueOnce(null)
                .mockResolvedValueOnce({
                    VND_CODE: 'V0001',
                    VND_NAME: 'Alpha Vendor',
                    addresses: [],
                });
            mockVndRepo.findUserByLogin.mockResolvedValue(null);

            await service.syncFromPurVmm({
                REQTYPE: 'A',
                VENDCODE: 'V0001',
                VENDNAME: 'Alpha Vendor',
                ADDRESSES: [
                    {
                        ADDR1: '1 Main St',
                        COUNTRY: 'Thailand',
                    },
                ],
                SCMUSER: [
                    {
                        USERNAME: 'alpha_user',
                        EMAIL: 'alpha@vendor.com',
                    },
                ],
            });

            expect(mockVndRepo.createAddresses).toHaveBeenCalledWith([
                expect.objectContaining({
                    ADDR_COUNTRY: null,
                }),
            ]);
            expect(mockVndRepo.saveUser).toHaveBeenCalledWith(
                expect.objectContaining({
                    USR_LOGIN: 'alpha_user',
                    VENDORS: null,
                }),
            );
        });
    });
});
