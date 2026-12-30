import {
    Injectable,
    Logger,
    OnModuleDestroy,
    OnModuleInit,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { existsSync, type FSWatcher, watch } from 'node:fs';
import path from 'node:path';
import { OrdersCsvImportService } from './orders-csv-import.service.js';

const SUPPORTED_EXTENSIONS = new Set(['.csv', '.txt']);
const DEFAULT_WATCH_DEBOUNCE_MS = 1500;

export type CsvImportTriggerSource = 'watcher' | 'cron' | 'startup';

@Injectable()
export class OrdersCsvImportScheduler
    implements OnModuleInit, OnModuleDestroy
{
    private readonly logger = new Logger(OrdersCsvImportScheduler.name);
    private watcher: FSWatcher | null = null;
    private debounceTimer: NodeJS.Timeout | null = null;
    private isRunning = false;
    private rerunRequested = false;

    constructor(
        private readonly csvImportService: OrdersCsvImportService,
    ) {}

    onModuleInit() {
        if (process.env.SCM_CSV_IMPORT_ENABLED === 'false') {
            this.logger.log(
                'Orders CSV import is disabled (SCM_CSV_IMPORT_ENABLED=false)',
            );
            return;
        }

        if (process.env.SCM_CSV_WATCH_ENABLED !== 'false') {
            this.startWatcher();
        }

        // สแกนไฟล์ที่อาจวางค้างอยู่ก่อนแอปเริ่มทำงาน (ไม่บล็อกการบูต)
        if (process.env.SCM_CSV_STARTUP_SCAN !== 'false') {
            this.scheduleDebouncedImport('startup', 500);
        }
    }

    onModuleDestroy() {
        this.stopWatcher();
        if (this.debounceTimer) {
            clearTimeout(this.debounceTimer);
            this.debounceTimer = null;
        }
    }

    /**
     * เริ่ม File Watcher เฝ้าโฟลเดอร์ SCM_TASK_PO_DIR เพื่อนำเข้าไฟล์ใหม่ทันที (Hybrid คู่กับ Cron)
     */
    startWatcher(customDir?: string): boolean {
        if (this.watcher) {
            return true;
        }

        const rootDir = customDir
            ? path.resolve(customDir)
            : this.csvImportService.getRootDir();

        if (!existsSync(rootDir)) {
            this.logger.warn(
                `PO CSV watch directory does not exist yet: ${rootDir} (fallback cron will retry)`,
            );
            return false;
        }

        try {
            this.watcher = watch(
                rootDir,
                { persistent: false },
                (_eventType, filename) => {
                    if (filename) {
                        const ext = path
                            .extname(String(filename))
                            .toLowerCase();
                        if (!SUPPORTED_EXTENSIONS.has(ext)) {
                            return;
                        }
                    }
                    this.scheduleDebouncedImport('watcher');
                },
            );

            this.watcher.on('error', (err) => {
                this.logger.error(
                    `PO CSV file watcher error on ${rootDir}: ${err.message}`,
                );
                this.stopWatcher();
            });

            this.logger.log(
                `Watching PO CSV directory for new files: ${rootDir} (debounce=${this.getDebounceMs()}ms)`,
            );
            return true;
        } catch (err: any) {
            this.logger.error(
                `Failed to start PO CSV file watcher on ${rootDir}: ${err?.message || err}`,
            );
            this.stopWatcher();
            return false;
        }
    }

    stopWatcher() {
        if (this.watcher) {
            this.watcher.close();
            this.watcher = null;
        }
    }

    /**
     * Fallback Cron Job (ค่าเริ่มต้นทุก 5 นาที) — กันพลาดกรณี SMB/Network Share event ตกหล่น
     * และเชื่อมต่อ Watcher ใหม่หากโฟลเดอร์เพิ่งถูกสร้างหรือเคยหลุด
     */
    @Cron(process.env.SCM_CSV_IMPORT_CRON || '*/5 * * * *', {
        name: 'orders-csv-import',
    })
    async handleScheduledCsvImport() {
        if (process.env.SCM_CSV_IMPORT_ENABLED === 'false') {
            return;
        }

        if (process.env.SCM_CSV_WATCH_ENABLED !== 'false' && !this.watcher) {
            this.startWatcher();
        }

        await this.triggerImport('cron');
    }

    /**
     * รันนำเข้าไฟล์ CSV พร้อมระบบกันรันซ้อน และคิวรันซ้ำอัตโนมัติหากมีไฟล์ใหม่เข้ามาขณะกำลังทำงาน
     */
    async triggerImport(source: CsvImportTriggerSource) {
        if (process.env.SCM_CSV_IMPORT_ENABLED === 'false') {
            return;
        }

        if (this.isRunning) {
            this.rerunRequested = true;
            this.logger.debug(
                `Orders CSV import already running; queued rerun from ${source}`,
            );
            return;
        }

        this.isRunning = true;
        try {
            let currentSource = source;
            do {
                this.rerunRequested = false;
                const result = await this.csvImportService.processDirectory();
                if (result.filesFound > 0) {
                    this.logger.log(
                        `Orders CSV import (${currentSource}) completed: files=${result.filesProcessed}/${result.filesFound}, success=${result.totalOrdersSuccess}, error=${result.totalOrdersError}`,
                    );
                }
                currentSource = 'watcher';
            } while (this.rerunRequested);
        } catch (err: any) {
            this.logger.error(
                `Orders CSV import (${source}) failed: ${err?.message || err}`,
                err?.stack,
            );
        } finally {
            this.isRunning = false;
        }
    }

    private getDebounceMs(): number {
        const raw = Number.parseInt(
            process.env.SCM_CSV_WATCH_DEBOUNCE_MS ?? '',
            10,
        );
        return Number.isNaN(raw) || raw < 0 ? DEFAULT_WATCH_DEBOUNCE_MS : raw;
    }

    private scheduleDebouncedImport(
        source: CsvImportTriggerSource,
        overrideMs?: number,
    ) {
        if (this.debounceTimer) {
            clearTimeout(this.debounceTimer);
        }
        const delayMs = overrideMs ?? this.getDebounceMs();
        this.debounceTimer = setTimeout(() => {
            this.debounceTimer = null;
            void this.triggerImport(source);
        }, delayMs);
    }
}
