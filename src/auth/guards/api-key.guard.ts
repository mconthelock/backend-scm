import {
    CanActivate,
    ExecutionContext,
    Injectable,
    UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';

@Injectable()
export class ApiKeyGuard implements CanActivate {
    constructor(private readonly configService: ConfigService) {}

    canActivate(context: ExecutionContext): boolean {
        const expectedKey = this.configService
            .get<string>('INTERNAL_API_KEY')
            ?.trim();

        if (!expectedKey) {
            throw new UnauthorizedException(
                'ระบบยังไม่ได้ตั้งค่า INTERNAL_API_KEY',
            );
        }

        const request = context.switchToHttp().getRequest<Request>();
        const headerVal = request.headers['x-api-key'];
        const providedKey = (
            Array.isArray(headerVal) ? headerVal[0] : headerVal
        )?.trim();

        if (!providedKey) {
            throw new UnauthorizedException('กรุณาระบุ x-api-key ใน Header');
        }

        const bufExpected = Buffer.from(expectedKey, 'utf8');
        const bufProvided = Buffer.from(providedKey, 'utf8');

        if (
            bufExpected.length !== bufProvided.length ||
            !timingSafeEqual(bufExpected, bufProvided)
        ) {
            throw new UnauthorizedException('API Key ไม่ถูกต้อง');
        }

        return true;
    }
}
