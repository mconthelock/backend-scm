import {
    IsEmail,
    IsInt,
    IsNotEmpty,
    IsOptional,
    IsString,
    MaxLength,
} from 'class-validator';
import { Type } from 'class-transformer';

export class SearchInternalUsersDto {
    @IsOptional()
    @IsString()
    search?: string;

    @IsOptional()
    @IsString()
    vendorCode?: string;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    status?: number;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    groups?: number;
}

export class CreateInternalUserDto {
    @IsNotEmpty()
    @IsString()
    @MaxLength(50)
    USR_LOGIN: string;

    @IsNotEmpty()
    @IsString()
    @MaxLength(150)
    USR_NAME: string;

    @IsNotEmpty()
    @IsEmail()
    @MaxLength(150)
    USR_EMAIL: string;

    @IsOptional()
    @IsString()
    @MaxLength(20)
    VND_CODE?: string;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    VENDORS?: number | null;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    USR_STATUS?: number;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    GROUPS?: number;

    @IsOptional()
    @IsString()
    @MaxLength(50)
    PROD_ID?: string | null;

    @IsOptional()
    @IsString()
    @MaxLength(150)
    USR_PIC_EMAIL?: string | null;

    @IsOptional()
    @IsString()
    VND_NAME?: string;
}

export class UpdateInternalUserDto {
    @IsOptional()
    @IsString()
    @MaxLength(50)
    USR_LOGIN?: string;

    @IsOptional()
    @IsString()
    @MaxLength(150)
    USR_NAME?: string;

    @IsOptional()
    @IsEmail()
    @MaxLength(150)
    USR_EMAIL?: string;

    @IsOptional()
    @IsString()
    @MaxLength(20)
    VND_CODE?: string;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    VENDORS?: number | null;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    USR_STATUS?: number;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    GROUPS?: number;

    @IsOptional()
    @IsString()
    @MaxLength(50)
    PROD_ID?: string | null;

    @IsOptional()
    @IsString()
    @MaxLength(150)
    USR_PIC_EMAIL?: string | null;
}
