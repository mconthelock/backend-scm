import { Type } from 'class-transformer';
import {
    ArrayMinSize,
    IsArray,
    IsInt,
    IsNotEmpty,
    IsNumber,
    IsOptional,
    IsString,
    Min,
    ValidateNested,
} from 'class-validator';

export class ReceiveSyncOrderItemDto {
    @Type(() => Number)
    @IsInt()
    @Min(1)
    orddId: number;

    @Type(() => Number)
    @IsNumber()
    @Min(0)
    netGoodQty: number;

    @IsOptional()
    @Type(() => Number)
    @IsNumber()
    @Min(0)
    totalReceivedQty?: number;

    @IsOptional()
    @Type(() => Number)
    @IsNumber()
    @Min(0)
    openRejectQty?: number;
}

export class ReceiveSyncOrderDto {
    @IsArray()
    @ArrayMinSize(1)
    @ValidateNested({ each: true })
    @Type(() => ReceiveSyncOrderItemDto)
    items: ReceiveSyncOrderItemDto[];

    @IsString()
    @IsNotEmpty()
    sourceSystem: string;

    @IsOptional()
    @IsString()
    latestDocNo?: string | null;

    @IsOptional()
    @IsString()
    actorEmpNo?: string | null;
}
