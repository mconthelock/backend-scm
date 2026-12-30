import { Users } from '../../entities/table/users.entity.js';

export const VENDOR_GROUP_ID = 16;

export type ScopedUser = Partial<Users> & {
    vendorId?: number | null;
    VENDOR_ID?: number | null;
    vendorCode?: string | null;
    VENDORCODE?: string | null;
    vendor?: {
        VND_ID?: number | null;
        VND_CODE?: string | null;
    } | null;
};

/**
 * ตรวจสอบว่าผู้ใช้งานเป็นบัญชีฝั่ง Vendor หรือไม่
 * - มี VENDORS ผูกอยู่ หรืออยู่กลุ่ม GROUPS = 16 (Vendor)
 */
export function isVendorUser(user?: ScopedUser | null): boolean {
    if (!user) return false;
    if (user.VENDORS !== null && user.VENDORS !== undefined) {
        const parsed = Number(user.VENDORS);
        if (Number.isFinite(parsed) && parsed > 0) {
            return true;
        }
    }
    return Number(user.GROUPS) === VENDOR_GROUP_ID;
}

/**
 * ตรวจสอบว่าผู้ใช้งานเป็นเจ้าหน้าที่ภายใน AMEC หรือไม่
 */
export function isInternalUser(user?: ScopedUser | null): boolean {
    if (!user) return false;
    return !isVendorUser(user);
}

/**
 * ดึง Vendor ID ของผู้ใช้งาน (ใช้เป็นแหล่งเดียวทั้ง Orders และ Claims เพื่อป้องกัน IDOR)
 */
export function resolveVendorScope(user?: ScopedUser | null): number | null {
    if (!user) return null;
    const raw =
        user.VENDORS ??
        user.vendorId ??
        user.VENDOR_ID ??
        user.vendor?.VND_ID ??
        null;
    if (raw === null || raw === undefined) return null;
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? num : null;
}

/**
 * ดึง Vendor Code (ถ้ามี) ของผู้ใช้งาน
 */
export function resolveVendorCodeScope(
    user?: ScopedUser | null,
): string | null {
    if (!user) return null;
    const rawCode =
        user.vendorCode ?? user.VENDORCODE ?? user.vendor?.VND_CODE ?? null;
    if (!rawCode) return null;
    const trimmed = String(rawCode).trim();
    return trimmed.length > 0 ? trimmed : null;
}
