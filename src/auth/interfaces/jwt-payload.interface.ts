export interface JwtPayload {
    sub: number;
    username: string;
    name: string;
    email: string;
    groups: number;
    vendors?: number | null;
    type?: string;
    sid?: string;
    jti?: string;
    pwdChangedAt?: number;
    iat?: number;
    exp?: number;
}

