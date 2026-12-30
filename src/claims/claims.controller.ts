import {
    Body,
    Controller,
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
    UseForceTransaction,
    UseTransaction,
} from '../common/helpers/transaction.decorator.js';
import { ClaimsService } from './claims.service.js';
import { VendorRespondClaimDto } from './dto/vendor-respond-claim.dto.js';

@Controller({
    path: 'claims',
    version: ['1', VERSION_NEUTRAL],
})
export class ClaimsController {
    constructor(private readonly claimsService: ClaimsService) {}

    @Get()
    async listClaims(
        @CurrentUser() user: any,
        @Query('status') status?: string,
    ) {
        const vendorId =
            user?.vendorId ?? user?.VENDOR_ID ?? user?.vendor?.VND_ID ?? null;
        const parsedStatus = status ? Number(status) : undefined;
        const data = await this.claimsService.listPortalClaims(
            vendorId,
            Number.isFinite(parsedStatus) ? parsedStatus : undefined,
        );
        return successResponse(data);
    }

    @Get(':mainCsId')
    async getClaimDetail(@Param('mainCsId', ParseIntPipe) mainCsId: number) {
        const data = await this.claimsService.getClaimDetail(mainCsId);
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
        const vendorId =
            user?.vendorId ?? user?.VENDOR_ID ?? user?.vendor?.VND_ID ?? null;
        const data = await this.claimsService.submitVendorResponse(
            mainCsId,
            dto,
            vendorId,
        );
        return successResponse(data, 'Vendor claim response recorded');
    }
}
