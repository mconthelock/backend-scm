import { Type } from 'class-transformer';
import {
    ArrayMinSize,
    IsArray,
    IsDateString,
    IsInt,
    IsNumber,
    IsOptional,
    IsString,
    MaxLength,
    Min,
    ValidateNested,
} from 'class-validator';

export class PublishClaimItemDto {
    @IsOptional()
    @IsInt()
    @Min(1)
    orddId?: number | null;

    @IsOptional()
    @IsInt()
    lineNo?: number;

    @IsOptional()
    @IsString()
    @MaxLength(30)
    itemCategory?: string;

    @IsOptional()
    @IsString()
    @MaxLength(50)
    itemCode?: string;

    @IsOptional()
    @IsString()
    @MaxLength(255)
    itemName?: string;

    @IsOptional()
    @IsString()
    @MaxLength(500)
    description?: string;

    @IsOptional()
    @IsString()
    @MaxLength(100)
    drawing?: string;

    @IsOptional()
    @IsNumber()
    @Min(0)
    orderedQty?: number;

    @IsOptional()
    @IsString()
    @MaxLength(20)
    unit?: string;

    @IsOptional()
    @IsNumber()
    @Min(0)
    unitPrice?: number;

    @IsOptional()
    @IsNumber()
    @Min(0)
    receivedQty?: number;

    @IsNumber()
    @Min(0.0001)
    rejectQty: number;

    @IsOptional()
    @IsNumber()
    @Min(0)
    claimValue?: number;

    @IsOptional()
    @IsString()
    @MaxLength(100)
    invoiceNo?: string;

    @IsOptional()
    @IsString()
    @MaxLength(255)
    troubleCode?: string;

    @IsOptional()
    @IsString()
    @MaxLength(255)
    modelCode?: string;

    @IsOptional()
    @IsString()
    defectDetail?: string;
}

export class PublishClaimAttachmentDto {
    @IsString()
    @MaxLength(255)
    fileName: string;

    @IsString()
    @MaxLength(255)
    originalName: string;

    @IsOptional()
    @IsString()
    @MaxLength(50)
    fileSize?: string;

    @IsOptional()
    @IsString()
    @MaxLength(100)
    fileType?: string;
}

export class PublishClaimDto {
    @IsOptional()
    @IsInt()
    mainCsId?: number;

    @IsString()
    @MaxLength(50)
    sclNo: string;

    @IsOptional()
    @IsString()
    @MaxLength(80)
    wfFormKey?: string;

    @IsOptional()
    @IsString()
    @MaxLength(20)
    claimMode?: string;

    @IsOptional()
    @IsInt()
    @Min(1)
    ordId?: number | null;

    @IsOptional()
    @IsString()
    @MaxLength(32)
    poNo?: string;

    @IsOptional()
    @IsString()
    @MaxLength(20)
    vendorCode?: string;

    @IsOptional()
    @IsString()
    @MaxLength(10)
    currency?: string;

    @IsOptional()
    @IsString()
    @MaxLength(500)
    amecOpinion?: string;

    @IsOptional()
    @IsString()
    content?: string;

    @IsOptional()
    @IsString()
    remark?: string;

    @IsOptional()
    @IsString()
    @MaxLength(100)
    location?: string;

    @IsOptional()
    @IsDateString()
    issueDate?: string;

    @IsOptional()
    @IsString()
    @MaxLength(50)
    actorEmpNo?: string;

    @IsArray()
    @ArrayMinSize(1)
    @ValidateNested({ each: true })
    @Type(() => PublishClaimItemDto)
    items: PublishClaimItemDto[];

    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => PublishClaimAttachmentDto)
    attachments?: PublishClaimAttachmentDto[];
}
