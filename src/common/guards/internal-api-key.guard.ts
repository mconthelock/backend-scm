import {
    CanActivate,
    ExecutionContext,
    Injectable,
    UnauthorizedException,
} from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';

@Injectable()
export class InternalApiKeyGuard implements CanActivate {
    canActivate(context: ExecutionContext): boolean {
        const expected = process.env.INTERNAL_API_KEY?.trim();
        if (!expected) {
            throw new UnauthorizedException(
                'INTERNAL_API_KEY is not configured',
            );
        }

        const req = context.switchToHttp().getRequest<Request>();
        const headerVal = req.headers['x-internal-api-key'];
        const provided = (
            Array.isArray(headerVal) ? headerVal[0] : headerVal
        )?.trim();

        if (!provided) {
            throw new UnauthorizedException('Invalid internal API key');
        }

        const bufExpected = Buffer.from(expected, 'utf8');
        const bufProvided = Buffer.from(provided, 'utf8');
        if (
            bufExpected.length !== bufProvided.length ||
            !timingSafeEqual(bufExpected, bufProvided)
        ) {
            throw new UnauthorizedException('Invalid internal API key');
        }
        return true;
    }
}
