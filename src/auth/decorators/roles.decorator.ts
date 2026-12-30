import { SetMetadata } from '@nestjs/common';

export enum UserRole {
    INTERNAL = 'INTERNAL',
    VENDOR = 'VENDOR',
}

export const ROLES_KEY = 'roles';

/**
 * กำหนดบทบาทที่อนุญาตให้เข้าถึง Route/Controller
 * เช่น @Roles(UserRole.INTERNAL) สำหรับ endpoint ฝั่ง AMEC เท่านั้น
 */
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);
