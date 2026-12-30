import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class CloseClaimDto {
    @IsOptional()
    @IsIn(['REPLACEMENT', 'DEBIT_NOTE'])
    resolutionType?: 'REPLACEMENT' | 'DEBIT_NOTE';

    @IsOptional()
    @IsString()
    @MaxLength(50)
    referenceNo?: string;

    @IsOptional()
    @IsString()
    @MaxLength(500)
    remark?: string;

    @IsOptional()
    @IsString()
    @MaxLength(50)
    actorEmpNo?: string;
}
