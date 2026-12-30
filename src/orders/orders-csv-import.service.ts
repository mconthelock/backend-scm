import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { DataSource } from 'typeorm';
import { transactionContext } from '../common/helpers/transaction-context.js';
import { MailService } from '../common/mail/mail.service.js';
import { Orders } from '../entities/table/orders.entity.js';
import { Users } from '../entities/table/users.entity.js';
import { Vendors } from '../entities/table/vendors.entity.js';
import { ImportOrderDto, ImportOrderItemDto } from './dto/import-order.dto.js';
import { PoApprovalService } from './po-approval.service.js';

export interface CsvOrderErrorDetail {
    status: false;
    orders: string;
    message: string;
    incharge: string;
    mail: string;
}

export interface CsvOrderImportedSummary {
    ordId: number;
    poNo: string;
    status: number | string;
    autoReleased?: boolean;
}

export interface CsvFileProcessResult {
    filename: string;
    head: number;
    success: number;
    error: number;
    total: number;
    messages: CsvOrderErrorDetail[];
    importedOrders: CsvOrderImportedSummary[];
    archivedTo?: string;
}

export interface CsvDirectoryProcessResult {
    rootDir: string;
    filesFound: number;
    filesProcessed: number;
    totalOrdersSuccess: number;
    totalOrdersError: number;
    files: CsvFileProcessResult[];
}

interface ParsedPoBlock {
    poNo: string;
    header: string[];
    lines: string[][];
}

interface ResolvedBuyer {
    empNo: string;
    name: string;
    email: string;
}

interface ResolvedVendor {
    vendorId: number;
    vendorCode: string;
    vendorName: string | null;
    vendorType: number | null;
    addrId: number | null;
}

const DEFAULT_ADMIN_EMAIL = 'chalorms@MitsubishiElevatorAsia.co.th';
const DEFAULT_ERROR_CC_EMAILS = [
    'chalorms@MitsubishiElevatorAsia.co.th',
    'monticha@MitsubishiElevatorAsia.co.th',
];
const SUPPORTED_EXTENSIONS = new Set(['.csv', '.txt']);
const MAX_PAST_DAYS = 2000;

@Injectable()
export class OrdersCsvImportService {
    private readonly logger = new Logger(OrdersCsvImportService.name);

    constructor(
        @InjectDataSource('dbConnection')
        private readonly dataSource: DataSource,
        private readonly poApprovalService: PoApprovalService,
        @Optional() private readonly mailService?: MailService,
    ) {}

    /**
     * คืนค่าโฟลเดอร์ต้นทางของไฟล์ PO CSV (ใช้ env เดียวกับ PHP เดิม: SCM_TASK_PO_DIR)
     */
    getRootDir(): string {
        const configured = process.env.SCM_TASK_PO_DIR?.trim();
        if (configured) {
            return path.resolve(configured);
        }
        return path.resolve(process.cwd(), 'datasource', 'in', 'po');
    }

    /**
     * สแกนไฟล์ *.csv / *.txt ในโฟลเดอร์ต้นทางและนำเข้าทั้งหมด
     */
    async processDirectory(
        customDir?: string,
    ): Promise<CsvDirectoryProcessResult> {
        const rootDir = customDir ? path.resolve(customDir) : this.getRootDir();

        let entries: import('node:fs').Dirent[];
        try {
            entries = await fs.readdir(rootDir, { withFileTypes: true });
        } catch (err: any) {
            if (err?.code === 'ENOENT') {
                this.logger.warn(
                    `PO CSV directory does not exist: ${rootDir} (skipping)`,
                );
                return {
                    rootDir,
                    filesFound: 0,
                    filesProcessed: 0,
                    totalOrdersSuccess: 0,
                    totalOrdersError: 0,
                    files: [],
                };
            }
            throw err;
        }

        const candidateFiles = entries
            .filter(
                (entry) =>
                    entry.isFile() &&
                    SUPPORTED_EXTENSIONS.has(
                        path.extname(entry.name).toLowerCase(),
                    ),
            )
            .map((entry) => entry.name)
            .sort((a, b) => a.localeCompare(b));

        const results: CsvFileProcessResult[] = [];
        let totalOrdersSuccess = 0;
        let totalOrdersError = 0;

        for (const filename of candidateFiles) {
            const fileResult = await this.processFile(rootDir, filename);
            results.push(fileResult);
            totalOrdersSuccess += fileResult.success;
            totalOrdersError += fileResult.error;
        }

        return {
            rootDir,
            filesFound: candidateFiles.length,
            filesProcessed: results.length,
            totalOrdersSuccess,
            totalOrdersError,
            files: results,
        };
    }

    /**
     * อ่านและนำเข้า PO จากไฟล์ CSV 1 ไฟล์, ย้ายไฟล์เข้า backup/<year>/ และส่งอีเมลสรุปผล
     */
    async processFile(
        rootDir: string,
        filename: string,
    ): Promise<CsvFileProcessResult> {
        const filePath = path.join(rootDir, filename);
        const rawContent = await fs.readFile(filePath, 'utf-8');
        const { blocks, totalLines, headCount } =
            this.parsePipeDelimitedContent(rawContent);

        const result: CsvFileProcessResult = {
            filename,
            head: headCount,
            success: 0,
            error: 0,
            total: totalLines,
            messages: [],
            importedOrders: [],
        };

        for (const block of blocks) {
            await this.processPoBlock(block, result);
        }

        result.archivedTo = await this.archiveFile(rootDir, filename, filePath);
        await this.sendSummaryMail(result);

        this.logger.log(
            `Processed PO CSV "${filename}": head=${result.head}, success=${result.success}, error=${result.error}, totalLines=${result.total}`,
        );

        return result;
    }

    /**
     * แยกข้อความ Pipe-delimited (|) เป็นกลุ่ม PO แต่ละใบ (H + รายการ L ที่เลข PO ตรงกัน)
     */
    parsePipeDelimitedContent(content: string): {
        blocks: ParsedPoBlock[];
        totalLines: number;
        headCount: number;
    } {
        const cleaned = content.replace(/^\uFEFF/, '');
        const rawLines = cleaned.split(/\r?\n/);

        const blocks: ParsedPoBlock[] = [];
        let currentBlock: ParsedPoBlock | null = null;
        let totalLines = 0;
        let headCount = 0;

        for (const rawLine of rawLines) {
            if (rawLine.trim() === '') {
                continue;
            }
            totalLines += 1;
            const cols = rawLine.split('|');
            const recordType = (cols[0] ?? '').trim().toUpperCase();

            if (recordType === 'H') {
                headCount += 1;
                const poNo = (cols[1] ?? '').trim();
                currentBlock = {
                    poNo,
                    header: cols,
                    lines: [],
                };
                blocks.push(currentBlock);
            } else if (
                recordType === 'L' &&
                currentBlock &&
                (cols[1] ?? '').trim() === currentBlock.poNo
            ) {
                currentBlock.lines.push(cols);
            }
        }

        return { blocks, totalLines, headCount };
    }

    /**
     * ตรวจสอบความถูกต้องของ PO 1 ใบ และนำเข้าผ่าน PoApprovalService.importOrder ภายใน Transaction
     */
    private async processPoBlock(
        block: ParsedPoBlock,
        result: CsvFileProcessResult,
    ): Promise<void> {
        const h = block.header;
        const poNo = block.poNo;
        const adminEmail = this.getAdminEmails()[0] || DEFAULT_ADMIN_EMAIL;

        // 1. ตรวจสอบ Buyer (EMP_CODE)
        const buyerCode = (h[11] ?? '').trim();
        const buyer = await this.resolveBuyer(buyerCode);
        if (!buyer) {
            result.error += 1;
            result.messages.push({
                status: false,
                orders: poNo,
                message: 'Invalid person incharge',
                incharge: buyerCode,
                mail: adminEmail,
            });
            return;
        }

        // 2. ตรวจสอบเลขที่ PO ซ้ำ
        const existingOrder = await this.dataSource
            .getRepository(Orders)
            .findOne({ where: { ORD_PONO: poNo } });
        if (existingOrder) {
            result.error += 1;
            result.messages.push({
                status: false,
                orders: poNo,
                message: 'Duplicate order number',
                incharge: buyer.name,
                mail: buyer.email || adminEmail,
            });
            return;
        }

        // 3. ตรวจสอบ Vendor Code
        const vendorCode = (h[5] ?? '').trim();
        const vendor = await this.resolveVendor(vendorCode);
        if (!vendor) {
            result.error += 1;
            result.messages.push({
                status: false,
                orders: poNo,
                message: 'Invalid vendor code',
                incharge: buyer.name,
                mail: buyer.email || adminEmail,
            });
            return;
        }

        // 4. ตรวจสอบ PO Date (ต้องไม่เก่าเกิน 2000 วัน และไม่เกินวันปัจจุบัน)
        const todayStr = this.formatLocalDate(new Date());
        const minDate = new Date();
        minDate.setDate(minDate.getDate() - MAX_PAST_DAYS);
        const minDateStr = this.formatLocalDate(minDate);

        const poDateStr = this.parseAs400Date(h[4]);
        if (!poDateStr || poDateStr <= minDateStr || poDateStr > todayStr) {
            result.error += 1;
            result.messages.push({
                status: false,
                orders: poNo,
                message: 'P/O date is not valid',
                incharge: buyer.name,
                mail: buyer.email || adminEmail,
            });
            return;
        }

        // 5. ตรวจสอบ Header Due Date (ต้องไม่เก่าเกิน 2000 วัน)
        const headerDueDateStr = this.parseAs400Date(h[14]);
        if (!headerDueDateStr || headerDueDateStr <= minDateStr) {
            result.error += 1;
            result.messages.push({
                status: false,
                orders: poNo,
                message: 'P/O due date is not valid',
                incharge: buyer.name,
                mail: buyer.email || adminEmail,
            });
            return;
        }

        // 6. ตรวจสอบว่ามีรายการสินค้า (L) อย่างน้อย 1 รายการ
        if (block.lines.length === 0) {
            result.error += 1;
            result.messages.push({
                status: false,
                orders: poNo,
                message: 'Order has no line items',
                incharge: buyer.name,
                mail: buyer.email || adminEmail,
            });
            return;
        }

        // 7. คำนวณ ORD_TYPE ตามกติกาเดิมของ PHP (AMEC + VND_TYPE 1 => 8, VND_TYPE 2 => 9)
        let ordType: number;
        if (poNo.startsWith('AMEC') && vendor.vendorType === 1) {
            ordType = 8;
        } else if (poNo.startsWith('AMEC') && vendor.vendorType === 2) {
            ordType = 9;
        } else {
            const parsedType = Number.parseInt((h[3] ?? '').trim(), 10);
            ordType = Number.isNaN(parsedType) ? 1 : parsedType;
        }

        // 8. แปลง Line Items
        const items: ImportOrderItemDto[] = block.lines.map((cols, idx) => {
            const rawLineNo = Number.parseInt((cols[2] ?? '').trim(), 10);
            const rawQty = Number.parseFloat((cols[13] ?? '').trim());
            const rawPrice = Number.parseFloat((cols[15] ?? '').trim());
            const lineDueDate =
                this.parseAs400Date((cols[18] ?? '').trim().slice(0, 8)) ??
                headerDueDateStr;

            const itemCode = (cols[5] ?? '').trim() || null;
            const description = (cols[6] ?? '').trim().slice(0, 256);
            const item = (cols[7] ?? '').trim().slice(0, 50) || null;
            const extraDesc = (cols[8] ?? '').trim().slice(0, 256) || null;
            const refDesc = (cols[9] ?? '').trim().slice(0, 256) || null;
            const drawing = (cols[10] ?? '').trim() || null;
            const boi = (cols[11] ?? '').trim() || null;
            const boiDesc = (cols[12] ?? '').trim() || null;
            const unit = (cols[14] ?? '').trim() || 'PCS';

            return {
                line: Number.isNaN(rawLineNo) ? idx + 1 : rawLineNo,
                item,
                itemCode,
                description: description || item || itemCode || '-',
                extraDesc,
                refDesc,
                drawing,
                boi,
                boiDesc,
                qty: Number.isNaN(rawQty) ? 0 : rawQty,
                unit,
                price: Number.isNaN(rawPrice) ? 0 : rawPrice,
                dueDate: lineDueDate,
                buyerComment: null,
            };
        });

        const dto: ImportOrderDto = {
            poNo,
            ordType,
            poDate: poDateStr,
            refNo: (h[6] ?? '').trim() || null,
            shipTo: (h[7] ?? '').trim() || null,
            shipBy: (h[8] ?? '').trim() || null,
            payment: (h[9] ?? '').trim() || null,
            trade: (h[10] ?? '').trim() || null,
            currency: (h[15] ?? '').trim() || 'THB',
            vendorCode: vendor.vendorCode,
            vendorId: vendor.vendorId,
            vendorName: vendor.vendorName,
            vendorType: vendor.vendorType,
            addrId: vendor.addrId,
            buyerCode,
            buyerEmpNo: buyer.empNo,
            buyerComment: null,
            items,
        };

        // 9. นำเข้าผ่าน PoApprovalService ภายใน Transaction ของแต่ละ PO
        try {
            const imported = await this.dataSource.transaction(
                async (manager) =>
                    transactionContext.run(
                        { manager, forceTx: true },
                        () => this.poApprovalService.importOrder(dto),
                    ),
            );

            result.success += 1;
            result.importedOrders.push({
                ordId: imported.ordId,
                poNo: imported.poNo,
                status: imported.status,
                autoReleased: (imported as any).autoReleased,
            });
        } catch (err: any) {
            this.logger.error(
                `Failed to import PO "${poNo}": ${err?.message || err}`,
                err?.stack,
            );
            result.error += 1;
            result.messages.push({
                status: false,
                orders: poNo,
                message: err?.message || 'Unexpected error while importing PO',
                incharge: buyer.name,
                mail: buyer.email || adminEmail,
            });
        }
    }

    /**
     * ค้นหา Buyer จากรหัส EMP_CODE (รองรับทั้ง Office MSSQL: USERS_CODE + USERS และ Home MySQL: USERS)
     */
    private async resolveBuyer(
        buyerCode: string,
    ): Promise<ResolvedBuyer | null> {
        if (!buyerCode) return null;

        // 1. ลองค้นจากตาราง USERS_CODE JOIN USERS (โครงสร้าง Office MSSQL เดิม)
        try {
            const rows: Array<{
                EMP_NO?: string | number;
                USR_NAME?: string;
                USR_EMAIL?: string;
            }> = await this.dataSource.query(
                `SELECT A.EMP_NO, B.USR_NAME, B.USR_EMAIL
                 FROM USERS_CODE A
                 INNER JOIN USERS B ON A.EMP_NO = B.USR_ID
                 WHERE A.EMP_CODE = '${buyerCode.replace(/'/g, "''")}'`,
            );
            if (rows && rows.length > 0) {
                const row = rows[0];
                return {
                    empNo: String(row.EMP_NO ?? buyerCode),
                    name: String(row.USR_NAME ?? buyerCode),
                    email: String(row.USR_EMAIL ?? ''),
                };
            }
        } catch {
            // ตาราง USERS_CODE ไม่มีในบาง Environment (เช่น Home MySQL) — fallback ไป USERS ด้านล่าง
        }

        // 2. Fallback: ค้นจากตาราง USERS (USR_LOGIN หรือ PROD_ID)
        const user = await this.dataSource
            .getRepository(Users)
            .createQueryBuilder('u')
            .where('(u.USR_LOGIN = :code OR u.PROD_ID = :code)', {
                code: buyerCode,
            })
            .andWhere('u.USR_STATUS != :inactive', { inactive: 2 })
            .getOne();

        if (!user) return null;

        return {
            empNo: String(user.USR_LOGIN || user.USR_ID),
            name: user.USR_NAME,
            email: user.USR_EMAIL,
        };
    }

    /**
     * ค้นหา Vendor จากรหัสคู่ค้า (รองรับทั้ง VENDORS.VND_CODE และ Office MSSQL: VENDORS_CODE)
     */
    private async resolveVendor(
        vendorCode: string,
    ): Promise<ResolvedVendor | null> {
        if (!vendorCode) return null;

        // 1. ค้นจากตาราง VENDORS ผ่าน TypeORM Entity (VND_CODE + addresses)
        const vendorEntity = await this.dataSource
            .getRepository(Vendors)
            .createQueryBuilder('v')
            .leftJoinAndSelect('v.addresses', 'a')
            .where('v.VND_CODE = :code', { code: vendorCode })
            .andWhere('v.VND_STATUS != :inactive', { inactive: 2 })
            .getOne();

        if (vendorEntity) {
            const parsedId =
                Number.parseInt(vendorCode.replace(/\D/g, ''), 10) || 0;
            const parsedType =
                vendorEntity.VND_TYPE !== null &&
                vendorEntity.VND_TYPE !== undefined
                    ? Number.parseInt(String(vendorEntity.VND_TYPE), 10)
                    : Number.NaN;
            const activeAddr =
                vendorEntity.addresses?.find((a) => a.ADDR_STATUS !== 2) ??
                vendorEntity.addresses?.[0] ??
                null;

            return {
                vendorId: parsedId,
                vendorCode: vendorEntity.VND_CODE,
                vendorName: vendorEntity.VND_NAME ?? null,
                vendorType: Number.isNaN(parsedType) ? null : parsedType,
                addrId: activeAddr?.ADDR_ID ?? null,
            };
        }

        // 2. Fallback: โครงสร้าง Office MSSQL เดิม (VENDORS_CODE JOIN VENDORS LEFT JOIN VENDORS_ADDRESS)
        try {
            const escaped = vendorCode.replace(/'/g, "''");
            const rows: Array<{
                VND_ID?: number;
                VND_NAME?: string;
                VND_TYPE?: string | number | null;
                ADDR_ID?: number | null;
            }> = await this.dataSource.query(
                `SELECT B.VND_ID, B.VND_NAME, B.VND_TYPE, C.ADDR_ID
                 FROM VENDORS_CODE A
                 INNER JOIN VENDORS B ON A.VENDOR_ID = B.VND_ID
                 LEFT JOIN VENDORS_ADDRESS C ON B.VND_ID = C.VENDOR_ID
                 WHERE A.CODE_NUM = '${escaped}'
                   AND A.CODE_STATUS != 2
                   AND B.VND_STATUS != 2`,
            );
            if (rows && rows.length > 0) {
                const row = rows[0];
                const parsedType =
                    row.VND_TYPE !== null && row.VND_TYPE !== undefined
                        ? Number.parseInt(String(row.VND_TYPE), 10)
                        : Number.NaN;
                return {
                    vendorId: Number(row.VND_ID ?? 0),
                    vendorCode,
                    vendorName: row.VND_NAME ?? null,
                    vendorType: Number.isNaN(parsedType) ? null : parsedType,
                    addrId:
                        row.ADDR_ID !== null && row.ADDR_ID !== undefined
                            ? Number(row.ADDR_ID)
                            : null,
                };
            }
        } catch {
            // ตาราง VENDORS_CODE ไม่มีในบาง Environment
        }

        return null;
    }

    /**
     * แปลงวันที่จาก AS400 (YYYYMMDD หรือ YYYY-MM-DD) เป็นรูปแบบ YYYY-MM-DD
     */
    parseAs400Date(raw?: string | null): string | null {
        const value = (raw ?? '').trim();
        if (!value) return null;

        let year: number;
        let month: number;
        let day: number;

        const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
        if (compact) {
            year = Number.parseInt(compact[1], 10);
            month = Number.parseInt(compact[2], 10);
            day = Number.parseInt(compact[3], 10);
        } else {
            const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(value);
            if (iso) {
                year = Number.parseInt(iso[1], 10);
                month = Number.parseInt(iso[2], 10);
                day = Number.parseInt(iso[3], 10);
            } else {
                const parsed = new Date(value);
                if (Number.isNaN(parsed.getTime())) return null;
                return this.formatLocalDate(parsed);
            }
        }

        if (month < 1 || month > 12 || day < 1 || day > 31) return null;
        const check = new Date(Date.UTC(year, month - 1, day));
        if (
            check.getUTCFullYear() !== year ||
            check.getUTCMonth() !== month - 1 ||
            check.getUTCDate() !== day
        ) {
            return null;
        }

        return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }

    private formatLocalDate(date: Date): string {
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    }

    /**
     * ย้ายไฟล์ที่ประมวลผลแล้วไปเก็บที่ <rootDir>/backup/<YYYY>/<filename>
     */
    private async archiveFile(
        rootDir: string,
        filename: string,
        sourcePath: string,
    ): Promise<string> {
        const year = String(new Date().getFullYear());
        const backupDir = path.join(rootDir, 'backup', year);
        await fs.mkdir(backupDir, { recursive: true });

        let destPath = path.join(backupDir, filename);
        try {
            await fs.access(destPath);
            // ป้องกันการเขียนทับไฟล์ชื่อซ้ำใน backup
            const ext = path.extname(filename);
            const base = path.basename(filename, ext);
            destPath = path.join(backupDir, `${base}_${Date.now()}${ext}`);
        } catch {
            // ไฟล์ปลายทางยังไม่มี สามารถใช้ชื่อเดิมได้
        }

        await fs.rename(sourcePath, destPath);
        return destPath;
    }

    private getAdminEmails(): string[] {
        const raw = process.env.SCM_CSV_NOTIFY_ADMIN_EMAILS?.trim();
        if (!raw) return [DEFAULT_ADMIN_EMAIL];
        return raw
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
    }

    private getErrorCcEmails(): string[] {
        const raw = process.env.SCM_CSV_NOTIFY_ERROR_CC?.trim();
        if (!raw) return DEFAULT_ERROR_CC_EMAILS;
        return raw
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
    }

    /**
     * ส่งอีเมลสรุปผลการนำเข้าไฟล์ CSV (ตามรูปแบบ PHP task/Orders::sendMail)
     */
    private async sendSummaryMail(result: CsvFileProcessResult): Promise<void> {
        if (
            !this.mailService ||
            process.env.SCM_CSV_NOTIFY_MAIL_ENABLED === 'false'
        ) {
            return;
        }

        const isFailure = result.total === 0 || result.error > 0;
        const subject = isFailure
            ? 'SCM Notification: PO File Processing Failure'
            : 'SCM Notification: PO File Processing Successful';

        let to: string[];
        let bcc: string[] | undefined;

        if (isFailure) {
            const uniqueEmails = Array.from(
                new Set(
                    result.messages
                        .map((m) => m.mail?.trim())
                        .filter((m): m is string => Boolean(m)),
                ),
            );
            to =
                uniqueEmails.length > 0
                    ? uniqueEmails
                    : this.getAdminEmails();
            bcc = this.getErrorCcEmails();
        } else {
            to = this.getAdminEmails();
        }

        const errorRowsHtml = result.messages
            .map(
                (m) =>
                    `<tr><td>${this.escapeHtml(m.orders)}</td><td>${this.escapeHtml(m.incharge)}</td><td>${this.escapeHtml(m.message)}</td></tr>`,
            )
            .join('');

        const html = [
            `<h3>${subject}</h3>`,
            `<p><strong>File:</strong> ${this.escapeHtml(result.filename)}</p>`,
            `<ul>`,
            `<li>Total Lines: ${result.total}</li>`,
            `<li>PO Headers: ${result.head}</li>`,
            `<li>Success: ${result.success}</li>`,
            `<li>Error: ${result.error}</li>`,
            `</ul>`,
            errorRowsHtml
                ? `<table border="1" cellpadding="6" cellspacing="0"><thead><tr><th>PO No.</th><th>Incharge</th><th>Error Message</th></tr></thead><tbody>${errorRowsHtml}</tbody></table>`
                : '',
        ].join('');

        await this.mailService.sendMail({
            to,
            bcc,
            subject,
            html,
        });
    }

    private escapeHtml(text: string): string {
        return text
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }
}
