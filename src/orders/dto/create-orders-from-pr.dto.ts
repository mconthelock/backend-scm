import { Type } from 'class-transformer';
import {
    ArrayMinSize,
    IsArray,
    IsDateString,
    IsInt,
    IsNotEmpty,
    IsNumber,
    IsOptional,
    IsString,
    Min,
    ValidateNested,
} from 'class-validator';

export class CreateOrdersFromPrItemDto {
    @Type(() => Number)
    @IsInt()
    @Min(1)
    line: number;

    @IsOptional()
    @IsString()
    item?: string | null;

    @IsOptional()
    @IsString()
    itemCode?: string | null;

    @IsString()
    @IsNotEmpty()
    description: string;

    @Type(() => Number)
    @IsNumber()
    @Min(0.0001)
    qty: number;

    @IsOptional()
    @IsString()
    unit?: string;

    @Type(() => Number)
    @IsNumber()
    @Min(0)
    price: number;

    @IsDateString()
    dueDate: string;

    @IsOptional()
    @IsString()
    buyerComment?: string | null;
}

export class CreateOrdersFromPrVendorGroupDto {
    @IsString()
    @IsNotEmpty()
    vendorCode: string;

    @IsOptional()
    @IsString()
    vendorName?: string | null;

    @IsOptional()
    @IsString()
    currency?: string;

    @IsArray()
    @ArrayMinSize(1)
    @ValidateNested({ each: true })
    @Type(() => CreateOrdersFromPrItemDto)
    items: CreateOrdersFromPrItemDto[];
}

export class CreateOrdersFromPrDto {
    @IsString()
    @IsNotEmpty()
    prNo: string;

    @IsDateString()
    poDate: string;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    ordType?: number;

    @IsOptional()
    @IsString()
    buyerEmpNo?: string | null;

    @IsOptional()
    @IsString()
    buyerComment?: string | null;

    @IsArray()
    @ArrayMinSize(1)
    @ValidateNested({ each: true })
    @Type(() => CreateOrdersFromPrVendorGroupDto)
    groups: CreateOrdersFromPrVendorGroupDto[];
}
