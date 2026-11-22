import { Transform, Type } from 'class-transformer';
import {
    IsArray,
    IsInt,
    IsNotEmpty,
    IsOptional,
    IsString,
    MaxLength,
    ValidateNested,
} from 'class-validator';

export class SyncVendorAddressDto {
    @IsOptional()
    @IsString()
    @MaxLength(10)
    ADDRTYPE?: string;

    @IsOptional()
    @IsString()
    @MaxLength(255)
    ADDR1?: string;

    @IsOptional()
    @IsString()
    @MaxLength(255)
    ADDR2?: string;

    @IsOptional()
    @IsString()
    @MaxLength(100)
    CITY?: string;

    @IsOptional()
    @IsString()
    @MaxLength(255)
    STATE?: string;

    @IsOptional()
    @Transform(({ value }) =>
        value === null || value === undefined ? undefined : String(value),
    )
    @IsString()
    @MaxLength(100)
    COUNTRY?: string;

    @IsOptional()
    @IsString()
    @MaxLength(20)
    POSTCODE?: string;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    ADDR_STATUS?: number;
}

export class SyncVendorScmUserDto {
    @IsNotEmpty({ message: 'กรุณาระบุ USERNAME ของผู้ใช้งาน SCM' })
    @IsString()
    @MaxLength(50)
    USERNAME: string;

    @IsOptional()
    @IsString()
    @MaxLength(150)
    NAME?: string;

    @IsNotEmpty({ message: 'กรุณาระบุ EMAIL ของผู้ใช้งาน SCM' })
    @IsString()
    @MaxLength(150)
    EMAIL: string;

    @IsOptional()
    @IsString()
    @MaxLength(128)
    PASSWORD?: string;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    GROUPS?: number;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    USR_STATUS?: number;
}

export class SyncVendorDto {
    @IsOptional()
    @IsString()
    @MaxLength(20)
    REQTYPE?: string;

    @IsNotEmpty({ message: 'กรุณาระบุรหัสคู่ค้า (VENDCODE)' })
    @IsString()
    @MaxLength(6, { message: 'รหัสคู่ค้าต้องมีความยาวไม่เกิน 6 ตัวอักษร' })
    VENDCODE: string;

    @IsNotEmpty({ message: 'กรุณาระบุชื่อคู่ค้า (VENDNAME)' })
    @IsString()
    @MaxLength(150)
    VENDNAME: string;

    @IsOptional()
    @IsString()
    @MaxLength(255)
    VND_LONGNAME?: string;

    @IsOptional()
    @IsString()
    @MaxLength(50)
    VENDGROUPTYPE?: string;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    VND_STATUS?: number;

    @IsOptional()
    @IsString()
    @MaxLength(50)
    UPDATED_BY?: string;

    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => SyncVendorAddressDto)
    ADDRESSES?: SyncVendorAddressDto[];

    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => SyncVendorScmUserDto)
    SCMUSER?: SyncVendorScmUserDto[];
}
