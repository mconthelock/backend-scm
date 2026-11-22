import {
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
import { Type } from 'class-transformer';

export class ImportOrderItemDto {
    @Type(() => Number)
    @IsInt()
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

    @IsOptional()
    @IsString()
    extraDesc?: string | null;

    @IsOptional()
    @IsString()
    refDesc?: string | null;

    @IsOptional()
    @IsString()
    drawing?: string | null;

    @IsOptional()
    @IsString()
    boi?: string | null;

    @IsOptional()
    @IsString()
    boiDesc?: string | null;

    @Type(() => Number)
    @IsNumber()
    @Min(0)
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

export class ImportOrderDto {
    @IsString()
    @IsNotEmpty()
    poNo: string;

    @Type(() => Number)
    @IsInt()
    ordType: number;

    @IsDateString()
    poDate: string;

    @IsOptional()
    @IsString()
    refNo?: string | null;

    @IsOptional()
    @IsString()
    shipTo?: string | null;

    @IsOptional()
    @IsString()
    shipBy?: string | null;

    @IsOptional()
    @IsString()
    currency?: string;

    @IsOptional()
    @IsString()
    payment?: string | null;

    @IsOptional()
    @IsString()
    trade?: string | null;

    @IsString()
    @IsNotEmpty()
    vendorCode: string;

    @Type(() => Number)
    @IsInt()
    vendorId: number;

    @IsOptional()
    @IsString()
    vendorName?: string | null;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    vendorType?: number | null;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    addrId?: number | null;

    @IsOptional()
    @IsString()
    buyerCode?: string | null;

    @IsOptional()
    @IsString()
    buyerEmpNo?: string | null;

    @IsOptional()
    @IsString()
    buyerComment?: string | null;

    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => ImportOrderItemDto)
    items: ImportOrderItemDto[];
}
