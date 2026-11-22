import {
    Body,
    Controller,
    Get,
    HttpCode,
    HttpStatus,
    Param,
    Patch,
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
import { OrdersService } from './orders.service.js';
import { PoApprovalService } from './po-approval.service.js';
import { PoApprovalRuleService } from './po-approval-rule.service.js';
import { ImportOrderDto } from './dto/import-order.dto.js';
import { UpdateOrderDraftDto } from './dto/update-order-draft.dto.js';
import { ApprovalCallbackDto } from './dto/approval-callback.dto.js';

@Public()
@UseGuards(InternalApiKeyGuard)
@Controller({
    path: 'internal/orders',
    version: ['1', VERSION_NEUTRAL],
})
export class OrdersInternalController {
    constructor(
        private readonly ordersService: OrdersService,
        private readonly poApprovalService: PoApprovalService,
        private readonly ruleService: PoApprovalRuleService,
    ) {}

    /**
     * ดึงข้อมูล PO ฉบับเต็มให้ /form/purform/pur-po แสดงแบบ Real-time
     */
    @Get(':id')
    async getOrderDetail(@Param('id') id: string) {
        const data = await this.ordersService.findOne(id);
        return successResponse(data);
    }

    /**
     * ดูเงื่อนไข PO_APPROVAL_RULES ที่ใช้งานอยู่
     */
    @Get('rules/active')
    async getActiveRules() {
        const data = await this.ruleService.findAllActive();
        return successResponse(data);
    }

    /**
     * นำเข้า PO จาก AS400 CSV Job และแยกเส้นทาง Auto-Release / Auto-Create Draft Form
     */
    @Post('import')
    @HttpCode(HttpStatus.CREATED)
    @UseTransaction('dbConnection')
    @UseForceTransaction()
    async importOrder(@Body() dto: ImportOrderDto) {
        const data = await this.poApprovalService.importOrder(dto);
        return successResponse(
            data,
            'Order imported successfully',
            HttpStatus.CREATED,
        );
    }

    /**
     * หน้า /form/purform/pur-po บันทึกการแก้ไขข้อมูล PO (Draft / Return / Reject)
     */
    @Patch(':ordId/draft')
    @UseTransaction('dbConnection')
    @UseForceTransaction()
    async updateDraft(
        @Param('ordId') ordId: string,
        @Body() dto: UpdateOrderDraftDto,
    ) {
        const data = await this.poApprovalService.updateDraft(+ordId, dto);
        return successResponse(data, 'Order draft updated successfully');
    }

    /**
     * รับ Callback ผลจาก Oracle Webform Outbox (SUBMITTED / APPROVED / RETURNED / REJECTED)
     */
    @Post('approval-callback')
    @HttpCode(HttpStatus.OK)
    @UseTransaction('dbConnection')
    @UseForceTransaction()
    async approvalCallback(@Body() dto: ApprovalCallbackDto) {
        const data = await this.poApprovalService.handleApprovalCallback(dto);
        return successResponse(data, 'Approval callback processed');
    }

    /**
     * Trigger Outbox Retry Worker แบบ Manual (สำหรับทดสอบหรือกู้คืน)
     */
    @Post('outbox/retry')
    @HttpCode(HttpStatus.OK)
    async retryOutbox() {
        const data = await this.poApprovalService.processPendingOutbox();
        return successResponse(data, 'Outbox retry executed');
    }
}
