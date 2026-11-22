import {
    IsDateString,
    IsIn,
    IsInt,
    IsNotEmpty,
    IsOptional,
    IsString,
} from 'class-validator';
import { Type } from 'class-transformer';

export type ApprovalCallbackEventType =
    | 'SUBMITTED'
    | 'APPROVED'
    | 'RETURNED'
    | 'REJECTED';

export class ApprovalCallbackDto {
    @IsString()
    @IsNotEmpty()
    eventId: string;

    @Type(() => Number)
    @IsInt()
    ordId: number;

    @IsString()
    @IsNotEmpty()
    formKey: string;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    nfrmno?: number;

    @IsOptional()
    @IsString()
    vorgno?: string;

    @IsOptional()
    @IsString()
    cyear?: string;

    @IsOptional()
    @IsString()
    cyear2?: string;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    nrunno?: number;

    @IsIn(['SUBMITTED', 'APPROVED', 'RETURNED', 'REJECTED'])
    eventType: ApprovalCallbackEventType;

    @IsOptional()
    @IsString()
    actorEmpNo?: string;

    @IsOptional()
    @IsString()
    actorName?: string;

    @IsOptional()
    @IsString()
    remark?: string;

    @IsOptional()
    @IsDateString()
    actionAt?: string;
}
