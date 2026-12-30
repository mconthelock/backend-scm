import { Type } from 'class-transformer';
import {
    ArrayMinSize,
    IsArray,
    IsInt,
    IsNotEmpty,
    IsNumber,
    IsOptional,
    IsPositive,
    IsString,
    Min,
    ValidateNested,
} from 'class-validator';

export class DebitNoteAdjustItemDto {
    @Type(() => Number)
    @IsInt()
    @Min(1)
    orddId: number;

    @Type(() => Number)
    @IsNumber()
    @IsPositive()
    reduceQty: number;
}

export class DebitNoteAdjustOrderDto {
    @IsString()
    @IsNotEmpty()
    dbnNo: string;

    @IsOptional()
    @IsString()
    wfFormKey?: string | null;

    @IsOptional()
    @IsString()
    sclNo?: string | null;

    @IsOptional()
    @IsString()
    actorEmpNo?: string | null;

    @IsArray()
    @ArrayMinSize(1)
    @ValidateNested({ each: true })
    @Type(() => DebitNoteAdjustItemDto)
    items: DebitNoteAdjustItemDto[];
}
