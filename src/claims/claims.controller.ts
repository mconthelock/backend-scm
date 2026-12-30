import {
    Body,
    Controller,
    ForbiddenException,
    Get,
    HttpCode,
    HttpStatus,
    Param,
    ParseIntPipe,
    Post,
    Query,
    VERSION_NEUTRAL,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { successResponse } from '../common/helpers/response.helper.js';
import {
    isVendorUser,
    resolveVendorCodeScope,
    resolveVendorScope,
    ScopedUser,
} from '../common/helpers/vendor-scope.helper.js';
import {
    UseForceTransaction,
    UseTransaction,
} from '../common/helpers/transaction.decorator.js';
import { ClaimsService } from './claims.service.js';
import { VendorRespondClaimDto } from './dto/vendor-respond-claim.dto.js';

function extractVendorScope(user: ScopedUser | null | undefined): {
    vendorId: number | null;
    vendorCode: string | null;
} {
    const vendorId = resolveVendorScope(user);
    const vendorCode = resolveVendorCodeScope(user);

    // ป้องกัน IDOR: หากเป็นบัญชีฝั่ง Vendor แต่ไม่ได้ผูก VENDORS ให้ปฏิเสธการเข้าถึงแทนที่จะเปิดสิทธิ์เห็นทุกบริษัท
    if (isVendorUser(user) && vendorId === null && vendorCode === null) {
        throw new ForbiddenException(
            'บัญชีผู้ใช้งานคู่ค้ายังไม่ได้ผูกข้อมูลคู่ค้า ไม่สามารถเข้าถึงข้อมูล Claim ได้',
        );
    }

    return { vendorId, vendorCode };
}

@Controller({
    path: 'claims',
    version: ['1', VERSION_NEUTRAL],
})
export class ClaimsController {
    constructor(private readonly claimsService: ClaimsService) {}

    @Get('summary')
    async getSummary(@CurrentUser() user: any) {
        const { vendorId, vendorCode } = extractVendorScope(user);
        const data = await this.claimsService.getPortalSummary(
            vendorId,
            vendorCode,
        );
        return successResponse(data);
    }

    @Post('search')
    @HttpCode(HttpStatus.OK)
    async searchClaims(
        @CurrentUser() user: any,
        @Body()
        body: {
            status?: string;
            statusTab?: string;
            keyword?: string;
            trouble?: string;
            page?: number;
            limit?: number;
        },
    ) {
        const { vendorId, vendorCode } = extractVendorScope(user);
        const result = await this.claimsService.searchPortalClaims({
            vendorId,
            vendorCode,
            statusTab: body?.statusTab || body?.status,
            keyword: body?.keyword,
            trouble: body?.trouble,
            page: body?.page,
            limit: body?.limit,
        });
        return {
            status: true,
            data: result.data,
            pagination: result.pagination,
        };
    }

    @Get()
    async listClaims(
        @CurrentUser() user: any,
        @Query('status') status?: string,
    ) {
        const { vendorId, vendorCode } = extractVendorScope(user);
        const parsedStatus = status ? Number(status) : undefined;
        const data = await this.claimsService.listPortalClaims(
            vendorId,
            Number.isFinite(parsedStatus) ? parsedStatus : undefined,
            vendorCode,
        );
        return successResponse(data);
    }

    @Get(':mainCsId')
    async getClaimDetail(
        @Param('mainCsId', ParseIntPipe) mainCsId: number,
        @CurrentUser() user: any,
    ) {
        const { vendorId, vendorCode } = extractVendorScope(user);
        const data = await this.claimsService.getPortalClaimDetail(
            mainCsId,
            vendorId,
            vendorCode,
        );
        return successResponse(data);
    }

    @Post(':mainCsId/vendor-respond')
    @HttpCode(HttpStatus.OK)
    @UseTransaction('dbConnection')
    @UseForceTransaction()
    async vendorRespond(
        @Param('mainCsId', ParseIntPipe) mainCsId: number,
        @Body() dto: VendorRespondClaimDto,
        @CurrentUser() user: any,
    ) {
        const { vendorId, vendorCode } = extractVendorScope(user);
        const data = await this.claimsService.submitVendorResponse(
            mainCsId,
            dto,
            vendorId,
            vendorCode,
        );
        return successResponse(data, 'Vendor claim response recorded');
    }
}
