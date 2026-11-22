import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { vi } from 'vitest';
import { ApiKeyGuard } from '../../../src/auth/guards/api-key.guard.js';

describe('ApiKeyGuard', () => {
    const createContext = (headers: Record<string, string | string[] | undefined>) =>
        ({
            switchToHttp: () => ({
                getRequest: () => ({ headers }),
            }),
        }) as unknown as ExecutionContext;

    it('should allow request when x-api-key matches INTERNAL_API_KEY', () => {
        const configService = {
            get: vi.fn().mockReturnValue('secret-internal-key'),
        } as unknown as ConfigService;
        const guard = new ApiKeyGuard(configService);

        const result = guard.canActivate(
            createContext({ 'x-api-key': 'secret-internal-key' }),
        );
        expect(result).toBe(true);
    });

    it('should throw UnauthorizedException when INTERNAL_API_KEY is not configured', () => {
        const configService = {
            get: vi.fn().mockReturnValue(undefined),
        } as unknown as ConfigService;
        const guard = new ApiKeyGuard(configService);

        expect(() =>
            guard.canActivate(createContext({ 'x-api-key': 'any-key' })),
        ).toThrow(UnauthorizedException);
    });

    it('should throw UnauthorizedException when x-api-key header is missing', () => {
        const configService = {
            get: vi.fn().mockReturnValue('secret-internal-key'),
        } as unknown as ConfigService;
        const guard = new ApiKeyGuard(configService);

        expect(() => guard.canActivate(createContext({}))).toThrow(
            UnauthorizedException,
        );
    });

    it('should throw UnauthorizedException when x-api-key does not match', () => {
        const configService = {
            get: vi.fn().mockReturnValue('secret-internal-key'),
        } as unknown as ConfigService;
        const guard = new ApiKeyGuard(configService);

        expect(() =>
            guard.canActivate(createContext({ 'x-api-key': 'wrong-key' })),
        ).toThrow(UnauthorizedException);
    });
});
