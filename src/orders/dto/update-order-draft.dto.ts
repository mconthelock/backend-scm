import {
    IsArray,
    IsDateString,
    IsInt,
    IsNumber,
    IsOptional,
    IsString,
    Min,
    ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class UpdateOrderDraftItemDto {
    @Type(() => Number)
    @IsInt()
    orddId: number;

    @IsOptional()
    @IsString()
    description?: string;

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

    @IsOptional()
    @Type(() => Number)
    @IsNumber()
    @Min(0)
    qty?: number;

    @IsOptional()
    @IsString()
    unit?: string;

    @IsOptional()
    @Type(() => Number)
    @IsNumber()
    @Min(0)
    price?: number;

    @IsOptional()
    @IsDateString()
    dueDate?: string;

    @IsOptional()
    @IsString()
    buyerComment?: string | null;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    cancel?: number;
}

export class UpdateOrderDraftDto {
    @IsOptional()
    @IsString()
    buyerComment?: string | null;

    @IsOptional()
    @IsString()
    shipTo?: string | null;

    @IsOptional()
    @IsString()
    shipBy?: string | null;

    @IsOptional()
    @IsString()
    payment?: string | null;

    @IsOptional()
    @IsString()
    trade?: string | null;

    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => UpdateOrderDraftItemDto)
    items?: UpdateOrderDraftItemDto[];
}
