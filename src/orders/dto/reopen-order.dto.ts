import { IsOptional, IsString } from 'class-validator';

export class ReopenOrderDto {
    @IsOptional()
    @IsString()
    sourceSystem?: string | null;

    @IsOptional()
    @IsString()
    latestDocNo?: string | null;

    @IsOptional()
    @IsString()
    actorEmpNo?: string | null;

    @IsOptional()
    @IsString()
    reason?: string | null;
}
