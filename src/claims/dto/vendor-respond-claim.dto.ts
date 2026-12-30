import {
    IsDateString,
    IsIn,
    IsOptional,
    IsString,
    MaxLength,
} from 'class-validator';

export class VendorRespondClaimDto {
    @IsIn(['ACCEPT', 'REJECT'])
    decision: 'ACCEPT' | 'REJECT';

    @IsOptional()
    @IsIn(['REPLACEMENT', 'DEBIT_NOTE'])
    resolutionType?: 'REPLACEMENT' | 'DEBIT_NOTE';

    @IsOptional()
    @IsDateString()
    replacementDate?: string;

    @IsOptional()
    @IsString()
    causeTrouble?: string;

    @IsOptional()
    @IsString()
    preventiveMeasures?: string;

    @IsOptional()
    @IsString()
    @MaxLength(100)
    reqNgPart?: string;

    @IsOptional()
    @IsString()
    rejectOpinion?: string;
}
