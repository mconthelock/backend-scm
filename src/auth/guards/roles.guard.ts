import {
    CanActivate,
    ExecutionContext,
    ForbiddenException,
    Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import { ROLES_KEY, UserRole } from '../decorators/roles.decorator.js';
import {
    isInternalUser,
    isVendorUser,
    ScopedUser,
} from '../../common/helpers/vendor-scope.helper.js';

@Injectable()
export class RolesGuard implements CanActivate {
    constructor(private readonly reflector: Reflector) {}

    canActivate(context: ExecutionContext): boolean {
        const isPublic = this.reflector.getAllAndOverride<boolean>(
            IS_PUBLIC_KEY,
            [context.getHandler(), context.getClass()],
        );
        if (isPublic) {
            return true;
        }

        const requiredRoles = this.reflector.getAllAndOverride<UserRole[]>(
            ROLES_KEY,
            [context.getHandler(), context.getClass()],
        );
        if (!requiredRoles || requiredRoles.length === 0) {
            return true;
        }

        const request = context.switchToHttp().getRequest<{ user?: ScopedUser }>();
        const user = request?.user;
        if (!user) {
            throw new ForbiddenException('ไม่มีสิทธิ์เข้าถึงทรัพยากรนี้');
        }

        const hasRole = requiredRoles.some((role) => {
            if (role === UserRole.INTERNAL) {
                return isInternalUser(user);
            }
            if (role === UserRole.VENDOR) {
                return isVendorUser(user);
            }
            return false;
        });

        if (!hasRole) {
            throw new ForbiddenException(
                'บัญชีผู้ใช้งานของคุณไม่มีสิทธิ์เข้าถึงส่วนงานนี้',
            );
        }

        return true;
    }
}
