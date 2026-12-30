import {
    Body,
    Controller,
    Get,
    HttpCode,
    HttpStatus,
    Param,
    Patch,
    Post,
    Req,
    Res,
    UseGuards,
    VERSION_NEUTRAL,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../auth/decorators/public.decorator.js';
import { InternalApiKeyGuard } from '../common/guards/internal-api-key.guard.js';
import {
    paginatedResponse,
    successResponse,
} from '../common/helpers/response.helper.js';
import {
    UseForceTransaction,
    UseTransaction,
} from '../common/helpers/transaction.decorator.js';
import { OrdersService } from './orders.service.js';
import { PoApprovalService } from './po-approval.service.js';
import { PoApprovalRuleService } from './po-approval-rule.service.js';
import { PoFulfillmentService } from './po-fulfillment.service.js';
import { OrdersCsvImportService } from './orders-csv-import.service.js';
import { ImportOrderDto } from './dto/import-order.dto.js';
import { CreateOrdersFromPrDto } from './dto/create-orders-from-pr.dto.js';
import { UpdateOrderDraftDto } from './dto/update-order-draft.dto.js';
import { ApprovalCallbackDto } from './dto/approval-callback.dto.js';
import { ReceiveSyncOrderDto } from './dto/receive-sync-order.dto.js';
import { CloseOrderDto } from './dto/close-order.dto.js';
import { ReopenOrderDto } from './dto/reopen-order.dto.js';
import { DebitNoteAdjustOrderDto } from './dto/debit-note-adjust-order.dto.js';

function sanitizeHeaderFilename(value: string): string {
    return value.replace(/[^a-zA-Z0-9._-]/g, '_');
}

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
        private readonly poFulfillmentService: PoFulfillmentService,
        private readonly ordersCsvImportService: OrdersCsvImportService,
    ) {}

    /**
     * ค้นหารายการ PO สำหรับระบบภายใน (AMEC Procurement Portal)
     */
    @Post('search')
    @HttpCode(HttpStatus.OK)
    async searchOrders(@Body() query: Record<string, any>) {
        const { data, pagination } =
            await this.ordersService.searchForInternal(query);
        return paginatedResponse(data, pagination);
    }

    /**
     * ดึงตัวเลขสรุป KPI สำหรับระบบภายใน
     */
    @Get('kpis')
    async getKpis() {
        const data = await this.ordersService.getKpis();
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
     * ดึงข้อมูล PO ฉบับเต็มให้ /form/purform/pur-po และระบบ Procurement แสดงแบบ Real-time
     */
    @Get(':id')
    async getOrderDetail(@Param('id') id: string) {
        const data = await this.ordersService.findOne(id);
        return successResponse(data);
    }

    /**
     * ดึงประวัติ Audit Logs ของ PO (ISO 9001 / J-SOX)
     */
    @Get(':id/audit-logs')
    async getAuditLogs(@Param('id') id: string) {
        const { data } = await this.ordersService.getAuditLogs(id);
        return successResponse(data);
    }

    /**
     * ส่งออกประวัติ Audit Logs เป็นไฟล์ CSV
     */
    @Get(':id/audit-logs/export')
    async exportAuditLogsCsv(@Param('id') id: string, @Res() res: Response) {
        const csvData = await this.ordersService.exportAuditLogsCsv(id);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader(
            'Content-Disposition',
            `attachment; filename="Audit_PO_${sanitizeHeaderFilename(id)}.csv"`,
        );
        res.send(csvData);
    }

    /**
     * ดาวน์โหลดเอกสารใบสั่งซื้อเป็นไฟล์ PDF
     */
    @Get(':id/export/pdf')
    async exportPoPdf(@Param('id') id: string, @Res() res: Response) {
        const buffer = await this.ordersService.exportPoPdf(id);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader(
            'Content-Disposition',
            `attachment; filename="PO_${sanitizeHeaderFilename(id)}.pdf"`,
        );
        res.send(buffer);
    }

    /**
     * ส่งออกแพ็กเกจข้อมูลโครงสร้าง EDI (EDIFACT 850)
     */
    @Get(':id/export/edi')
    async exportPoEdi(@Param('id') id: string) {
        const data = await this.ordersService.exportPoEdi(id);
        return successResponse(data);
    }

    /**
     * Post-Approval Revise จากระบบ Procurement ภายใน
     */
    @Post(':id/revise')
    @HttpCode(HttpStatus.CREATED)
    @UseTransaction('dbConnection')
    @UseForceTransaction()
    async reviseOrder(
        @Param('id') id: string,
        @Body() body?: { actorName?: string; empNo?: string },
    ) {
        const actor = body?.actorName || body?.empNo
            ? ({ USR_NAME: body.actorName || body.empNo } as any)
            : undefined;
        const data = await this.poApprovalService.reviseApprovedOrder(
            +id,
            actor,
        );
        return successResponse(
            data,
            'Revision draft created successfully',
            HttpStatus.CREATED,
        );
    }

    /**
     * Auto-Create PO จาก PR ที่ผ่านการอนุมัติ (แบ่ง PO แยกตาม Vendor, เลขที่ AMEC + 8 หลัก)
     */
    @Post('from-pr')
    @HttpCode(HttpStatus.CREATED)
    @UseTransaction('dbConnection')
    @UseForceTransaction()
    async createFromPr(@Body() dto: CreateOrdersFromPrDto) {
        const data = await this.poApprovalService.createOrdersFromPr(dto);
        return successResponse(
            data,
            'Purchase order(s) created from PR successfully',
            HttpStatus.CREATED,
        );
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
     * Trigger Job อ่านไฟล์ PO CSV จากโฟลเดอร์ต้นทาง (SCM_TASK_PO_DIR) แบบ Manual
     */
    @Post('import-csv/run')
    @HttpCode(HttpStatus.OK)
    async runCsvImportJob(@Body() body?: { dir?: string }) {
        const data = await this.ordersCsvImportService.processDirectory(
            body?.dir,
        );
        return successResponse(data, 'CSV import job executed');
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

    /**
     * 1A.1: Sync ยอดรับสะสม (ORDD_RECEIVED_QTY) จากระบบ Receiving Hub
     */
    @Post(':id/receive-sync')
    @HttpCode(HttpStatus.OK)
    @UseTransaction('dbConnection')
    @UseForceTransaction()
    async receiveSync(
        @Param('id') id: string,
        @Body() dto: ReceiveSyncOrderDto,
        @Req() req: Request,
    ) {
        const ip = req.ip || '127.0.0.1';
        const data = await this.poFulfillmentService.syncReceivedQuantities(
            id,
            dto,
            ip,
        );
        return successResponse(data, 'Order received quantities synced');
    }

    /**
     * 1A.2: Auto-Close PO เมื่อทุก Active Line รับครบ 100%
     */
    @Post(':id/close')
    @HttpCode(HttpStatus.OK)
    @UseTransaction('dbConnection')
    @UseForceTransaction()
    async closeOrder(
        @Param('id') id: string,
        @Body() dto: CloseOrderDto,
        @Req() req: Request,
    ) {
        const ip = req.ip || '127.0.0.1';
        const data = await this.poFulfillmentService.closeOrder(id, dto, ip);
        return successResponse(data, 'Order closed successfully');
    }

    /**
     * 1A.3: Reopen PO ที่ปิดด้วย AUTO_CLOSE กลับเป็น PARTIAL_SHIPPED (4)
     */
    @Post(':id/reopen')
    @HttpCode(HttpStatus.OK)
    @UseTransaction('dbConnection')
    @UseForceTransaction()
    async reopenOrder(
        @Param('id') id: string,
        @Body() dto: ReopenOrderDto,
        @Req() req: Request,
    ) {
        const ip = req.ip || '127.0.0.1';
        const data = await this.poFulfillmentService.reopenOrder(id, dto, ip);
        return successResponse(data, 'Order reopened successfully');
    }

    /**
     * 3A.1: ปรับลดจำนวนสั่งซื้อ (ORDD_QTY) และคำนวณ ORD_AMOUNT ใหม่จากใบลดหนี้ (PUR-DBN)
     */
    @Post(':id/debit-note-adjust')
    @HttpCode(HttpStatus.OK)
    @UseTransaction('dbConnection')
    @UseForceTransaction()
    async debitNoteAdjust(
        @Param('id') id: string,
        @Body() dto: DebitNoteAdjustOrderDto,
        @Req() req: Request,
    ) {
        const ip = req.ip || '127.0.0.1';
        const data = await this.poFulfillmentService.adjustQuantityByDebitNote(
            id,
            dto,
            ip,
        );
        return successResponse(
            data,
            'Order quantities adjusted by debit note successfully',
        );
    }
}
