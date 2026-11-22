import {
    CanActivate,
    ExecutionContext,
    Injectable,
    UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';

@Injectable()
export class InternalApiKeyGuard implements CanActivate {
    canActivate(context: ExecutionContext): boolean {
        const expected =
            process.env.INTERNAL_API_KEY || 'amec-scm-internal-dev-key';
        const req = context.switchToHttp().getRequest<Request>();
        const provided = req.headers['x-internal-api-key'];

        if (!provided || provided !== expected) {
            throw new UnauthorizedException('Invalid internal API key');
        }
        return true;
    }
}
