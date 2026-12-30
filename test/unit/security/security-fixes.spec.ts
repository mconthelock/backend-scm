import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { RolesGuard } from '../../../src/auth/guards/roles.guard.js';
import { UserRole } from '../../../src/auth/decorators/roles.decorator.js';
import { InternalApiKeyGuard } from '../../../src/common/guards/internal-api-key.guard.js';
import { ClaimsController } from '../../../src/claims/claims.controller.js';
import { generateCsv } from '../../../src/common/helpers/export.helper.js';
import { applyDynamicFilters } from '../../../src/common/helpers/query.helper.js';
import {
    isInternalUser,
    isVendorUser,
    resolveVendorScope,
} from '../../../src/common/helpers/vendor-scope.helper.js';

describe('Security Audit Remediation Tests', () => {
    describe('C3: InternalApiKeyGuard (no default fallback + timingSafeEqual)', () => {
        const makeCtx = (headerValue?: string) =>
            ({
                switchToHttp: () => ({
                    getRequest: () => ({
                        headers: headerValue
                            ? { 'x-internal-api-key': headerValue }
                            : {},
                    }),
                }),
            }) as any;

        it('rejects requests when INTERNAL_API_KEY is not configured', () => {
            const prev = process.env.INTERNAL_API_KEY;
            delete process.env.INTERNAL_API_KEY;
            try {
                const guard = new InternalApiKeyGuard();
                expect(() =>
                    guard.canActivate(makeCtx('amec-scm-internal-dev-key')),
                ).toThrow(UnauthorizedException);
            } finally {
                if (prev !== undefined) process.env.INTERNAL_API_KEY = prev;
            }
        });

        it('accepts valid key and rejects wrong key', () => {
            const prev = process.env.INTERNAL_API_KEY;
            process.env.INTERNAL_API_KEY = 'super-strong-test-key-1234567890';
            try {
                const guard = new InternalApiKeyGuard();
                expect(
                    guard.canActivate(
                        makeCtx('super-strong-test-key-1234567890'),
                    ),
                ).toBe(true);
                expect(() => guard.canActivate(makeCtx('wrong-key'))).toThrow(
                    UnauthorizedException,
                );
            } finally {
                if (prev !== undefined) process.env.INTERNAL_API_KEY = prev;
                else delete process.env.INTERNAL_API_KEY;
            }
        });
    });

    describe('C4: ClaimsController vendor scoping (IDOR fix)', () => {
        const makeController = () => {
            const mockClaimsService = {
                getPortalSummary: vi.fn().mockResolvedValue({}),
                searchPortalClaims: vi.fn().mockResolvedValue({
                    data: [],
                    pagination: { page: 1, limit: 10, total: 0, totalPages: 1 },
                }),
                listPortalClaims: vi.fn().mockResolvedValue([]),
                getPortalClaimDetail: vi.fn().mockResolvedValue({}),
                submitVendorResponse: vi.fn().mockResolvedValue({}),
            };
            const controller = new ClaimsController(mockClaimsService as any);
            return { controller, mockClaimsService };
        };

        it('extracts vendorId from Users.VENDORS field', async () => {
            const { controller, mockClaimsService } = makeController();
            const vendorUser = { USR_ID: 10, GROUPS: 16, VENDORS: 501 };

            await controller.listClaims(vendorUser);
            expect(mockClaimsService.listPortalClaims).toHaveBeenCalledWith(
                501,
                undefined,
                null,
            );
        });

        it('throws ForbiddenException if vendor group user has no VENDORS assigned', async () => {
            const { controller } = makeController();
            const misconfiguredVendor = {
                USR_ID: 11,
                GROUPS: 16,
                VENDORS: null,
            };

            await expect(
                controller.listClaims(misconfiguredVendor),
            ).rejects.toThrow(ForbiddenException);
        });

        it('allows internal AMEC user with null vendor scope', async () => {
            const { controller, mockClaimsService } = makeController();
            const internalUser = { USR_ID: 1, GROUPS: 1, VENDORS: null };

            await controller.getSummary(internalUser);
            expect(mockClaimsService.getPortalSummary).toHaveBeenCalledWith(
                null,
                null,
            );
        });
    });

    describe('H1-H3: RolesGuard & vendor-scope helper', () => {
        const makeContext = (user?: any) =>
            ({
                getHandler: () => ({}),
                getClass: () => ({}),
                switchToHttp: () => ({
                    getRequest: () => ({ user }),
                }),
            }) as any;

        it('blocks vendor user from INTERNAL-only routes', () => {
            const reflector = {
                getAllAndOverride: vi
                    .fn()
                    .mockReturnValueOnce(false) // isPublic
                    .mockReturnValueOnce([UserRole.INTERNAL]), // roles
            } as unknown as Reflector;

            const guard = new RolesGuard(reflector);
            expect(() =>
                guard.canActivate(
                    makeContext({ USR_ID: 2, GROUPS: 16, VENDORS: 99 }),
                ),
            ).toThrow(ForbiddenException);
        });

        it('allows internal user on INTERNAL-only routes', () => {
            const reflector = {
                getAllAndOverride: vi
                    .fn()
                    .mockReturnValueOnce(false)
                    .mockReturnValueOnce([UserRole.INTERNAL]),
            } as unknown as Reflector;

            const guard = new RolesGuard(reflector);
            expect(
                guard.canActivate(
                    makeContext({ USR_ID: 1, GROUPS: 1, VENDORS: null }),
                ),
            ).toBe(true);
        });

        it('correctly classifies internal vs vendor users', () => {
            expect(isVendorUser({ GROUPS: 16, VENDORS: 12 })).toBe(true);
            expect(isVendorUser({ GROUPS: 16, VENDORS: null })).toBe(true);
            expect(isVendorUser({ GROUPS: 1, VENDORS: 12 })).toBe(true);
            expect(isInternalUser({ GROUPS: 1, VENDORS: null })).toBe(true);
            expect(resolveVendorScope({ VENDORS: 77 })).toBe(77);
        });
    });

    describe('M2: CSV formula injection protection', () => {
        it('prefixes cells starting with =, +, -, @, tab, or CR with single quote', () => {
            const csv = generateCsv(
                ['Col1', 'Col2', 'Col3', 'Col4', 'Safe'],
                [['=CMD()', '+1+1', '-2+3', '@SUM(A1)', 'normal']],
            );
            expect(csv).toContain(`"'=CMD()","'+1+1","'-2+3","'@SUM(A1)","normal"`);
        });
    });

    describe('M5: applyDynamicFilters field whitelist', () => {
        it('ignores keys not present in allowedFields or containing SQL injection characters', async () => {
            const qb = { andWhere: vi.fn() };
            await applyDynamicFilters(
                qb,
                {
                    ORD_PONO: 'PO-001',
                    '1=1 OR ORD_ID': '999',
                    UNLISTED_COL: 'secret',
                },
                'ord',
                ['ORD_PONO'],
            );

            expect(qb.andWhere).toHaveBeenCalledTimes(1);
            expect(qb.andWhere.mock.calls[0][0]).toContain('ord.ORD_PONO');
        });
    });
});
