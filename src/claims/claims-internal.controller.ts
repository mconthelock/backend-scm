import {
    Body,
    Controller,
    Get,
    HttpCode,
    HttpStatus,
    Param,
    ParseIntPipe,
    Post,
    UseGuards,
    VERSION_NEUTRAL,
} from '@nestjs/common';
import { Public } from '../auth/decorators/public.decorator.js';
import { InternalApiKeyGuard } from '../common/guards/internal-api-key.guard.js';
import { successResponse } from '../common/helpers/response.helper.js';
import {
    UseForceTransaction,
    UseTransaction,
} from '../common/helpers/transaction.decorator.js';
import { ClaimsService } from './claims.service.js';
import { PublishClaimDto } from './dto/publish-claim.dto.js';
import { CloseClaimDto } from './dto/close-claim.dto.js';

@Public()
@UseGuards(InternalApiKeyGuard)
@Controller({
    path: 'internal/claims',
    version: ['1', VERSION_NEUTRAL],
})
export class ClaimsInternalController {
    constructor(private readonly claimsService: ClaimsService) {}

    /**
     * 2A.1: Return CLAIM_TROUBLE, CLAIM_MODEL, CLAIM_AMECOPINION, CLAIM_DOCUMENT_STATUS
     */
    @Get('masters')
    async getMasters() {
        const data = await this.claimsService.getMasters();
        return successResponse(data);
    }

    @Get('open-count')
    async getOpenCount() {
        const data = await this.claimsService.countOpenClaims();
        return successResponse(data);
    }

    @Get('by-form/:wfFormKey')
    async getByWfFormKey(@Param('wfFormKey') wfFormKey: string) {
        const data = await this.claimsService.getClaimByWfFormKey(wfFormKey);
        return successResponse(data);
    }

    @Get('by-scl/:sclNo')
    async getBySclNo(@Param('sclNo') sclNo: string) {
        const data = await this.claimsService.getClaimBySclNo(sclNo);
        return successResponse(data);
    }

    @Post('search')
    @HttpCode(HttpStatus.OK)
    async search(@Body() body: any) {
        const result = await this.claimsService.searchInternalClaims(body || {});
        return {
            status: true,
            data: result.data,
            pagination: result.pagination,
        };
    }

    @Post('by-orders')
    @HttpCode(HttpStatus.OK)
    async getByOrderIds(
        @Body() body: { ordIds?: number[]; openOnly?: boolean },
    ) {
        const data = await this.claimsService.getClaimsByOrderIds(
            Array.isArray(body?.ordIds) ? body.ordIds.map(Number) : [],
            Boolean(body?.openOnly),
        );
        return successResponse(data);
    }

    @Post('draft')
    @HttpCode(HttpStatus.OK)
    @UseTransaction('dbConnection')
    @UseForceTransaction()
    async saveDraft(
        @Body() dto: PublishClaimDto & { documentStatus?: number },
    ) {
        const data = await this.claimsService.saveDraftClaim(dto);
        return successResponse(data, 'Claim draft saved in SCM');
    }

    /**
     * 2A.2: Publish approved QA-SCL claim to SCM (CLAIM_MAIN + CLAIM_ITEM + CLAIM_ATTACHED_FILE)
     */
    @Post()
    @HttpCode(HttpStatus.CREATED)
    @UseTransaction('dbConnection')
    @UseForceTransaction()
    async publishClaim(@Body() dto: PublishClaimDto) {
        const data = await this.claimsService.publishClaim(dto);
        return successResponse(
            data,
            'Claim published to SCM successfully',
            HttpStatus.CREATED,
        );
    }

    /**
     * 2A.3a: Get Claim Detail + Vendor Response by MAIN_CSID
     */
    @Get(':mainCsId')
    async getClaimDetail(@Param('mainCsId', ParseIntPipe) mainCsId: number) {
        const data = await this.claimsService.getClaimDetail(mainCsId);
        return successResponse(data);
    }

    @Post(':mainCsId/pricing')
    @HttpCode(HttpStatus.OK)
    @UseTransaction('dbConnection')
    @UseForceTransaction()
    async updatePricing(
        @Param('mainCsId', ParseIntPipe) mainCsId: number,
        @Body()
        body: {
            items: Array<{
                itemId: number;
                unitPrice: number;
                currency?: string;
            }>;
        },
    ) {
        const data = await this.claimsService.updateItemPricing(
            mainCsId,
            body?.items || [],
        );
        return successResponse(data, 'Claim pricing updated');
    }

    @Post(':mainCsId/status')
    @HttpCode(HttpStatus.OK)
    @UseTransaction('dbConnection')
    @UseForceTransaction()
    async updateStatus(
        @Param('mainCsId', ParseIntPipe) mainCsId: number,
        @Body()
        body: {
            action: 'RETURNED' | 'REJECTED' | 'CANCELLED';
            remark?: string;
        },
    ) {
        const data = await this.claimsService.updateClaimStatus(
            mainCsId,
            body.action,
            body.remark,
        );
        return successResponse(data, 'Claim status updated');
    }

    /**
     * 2A.4: Close Claim when Replacement is complete or PUR-DBN is approved
     */
    @Post(':mainCsId/close')
    @HttpCode(HttpStatus.OK)
    @UseTransaction('dbConnection')
    @UseForceTransaction()
    async closeClaim(
        @Param('mainCsId', ParseIntPipe) mainCsId: number,
        @Body() dto: CloseClaimDto,
    ) {
        const data = await this.claimsService.closeClaim(mainCsId, dto);
        return successResponse(data, 'Claim closed successfully');
    }
}

@Public()
@UseGuards(InternalApiKeyGuard)
@Controller({
    path: 'internal/orders',
    version: ['1', VERSION_NEUTRAL],
})
export class OrderClaimsInternalController {
    constructor(private readonly claimsService: ClaimsService) {}

    /**
     * 2A.3b: Get all Claims for an Order (ORD_ID)
     */
    @Get(':id/claims')
    async getOrderClaims(@Param('id', ParseIntPipe) id: number) {
        const data = await this.claimsService.getClaimsByOrder(id);
        return successResponse(data);
    }
}
