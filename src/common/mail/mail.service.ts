import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, {
    Transporter,
    SendMailOptions as NodemailerSendMailOptions,
} from 'nodemailer';
import { promises as fs } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export interface SendMailOptions {
    to: string | string[];
    cc?: string | string[];
    bcc?: string | string[];
    subject: string;
    text?: string;
    html?: string;
    attachments?: NodemailerSendMailOptions['attachments'];
}

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

@Injectable()
export class MailService {
    private readonly logger = new Logger(MailService.name);
    private transporter: Transporter;
    private templatesDir: string;
    private assetsDir: string;

    constructor(private readonly configService: ConfigService) {
        const host = this.configService.get<string>('MAIL_HOST') || 'localhost';
        const port = Number(
            this.configService.get<number>('MAIL_PORT') || 1025,
        );
        const user = this.configService.get<string>('MAIL_USER');
        const pass = this.configService.get<string>('MAIL_PASSWORD');

        this.transporter = nodemailer.createTransport({
            host,
            port,
            secure: port === 465,
            auth: user && pass ? { user, pass } : undefined,
            ignoreTLS: port === 1025,
        });

        const currentDir = dirname(fileURLToPath(import.meta.url));
        this.templatesDir = join(currentDir, 'templates', 'html');
        this.assetsDir = join(currentDir, 'assets');
    }

    async renderTemplate(
        templateName: string,
        variables: Record<string, string>,
    ): Promise<string> {
        const filePath = join(this.templatesDir, templateName);
        let content = await fs.readFile(filePath, 'utf-8');

        for (const [key, value] of Object.entries(variables)) {
            const safeValue = escapeHtml(value ?? '');
            const regex = new RegExp(`{{${key}}}`, 'g');
            content = content.replace(regex, () => safeValue);
        }

        return content;
    }

    async sendMail(options: SendMailOptions): Promise<void> {
        const from =
            this.configService.get<string>('MAIL_FROM') ||
            '"AMEC SCM System" <noreply@amec.co.th>';

        try {
            await this.transporter.sendMail({
                from,
                to: options.to,
                cc: options.cc,
                bcc: options.bcc,
                subject: options.subject,
                text: options.text,
                html: options.html,
                attachments: options.attachments,
            });
            const recipients = Array.isArray(options.to)
                ? options.to.join(', ')
                : options.to;
            this.logger.log(`Email sent successfully to ${recipients}`);
        } catch (error) {
            const recipients = Array.isArray(options.to)
                ? options.to.join(', ')
                : options.to;
            this.logger.error(
                `Failed to send email to ${recipients}: ${(error as Error).message}`,
                (error as Error).stack,
            );
        }
    }

    async sendPasswordResetEmail(
        to: string,
        username: string,
        resetToken: string,
    ): Promise<void> {
        const frontendUrl =
            this.configService.get<string>('FRONTEND_URL') ||
            'http://localhost:8080/scm';
        const resetLink = `${frontendUrl}/auth/reset_credentials?token=${resetToken}`;
        const expiresIn =
            this.configService.get<string>('RESET_PASSWORD_EXPIRES_IN') ||
            '15m';

        const subject = '[AMEC SCM] คำขอรีเซ็ตรหัสผ่านของคุณ';
        const text = `เรียนคุณ ${username},\n\nระบบได้รับคำขอรีเซ็ตรหัสผ่านสำหรับระบบ AMEC SCM\nกรุณาคลิกลิงก์ด้านล่างเพื่อตั้งรหัสผ่านใหม่ (ลิงก์มีอายุ ${expiresIn}):\n${resetLink}\n\nหากคุณไม่ได้เป็นผู้ร้องขอ โปรดละเว้นอีเมลฉบับนี้`;

        const nowFormatted = new Date().toLocaleString('th-TH', {
            timeZone: 'Asia/Bangkok',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
        });

        let html: string;
        try {
            html = await this.renderTemplate('forgot-password.html', {
                RECIPIENT_NAME: username,
                USERNAME: username,
                RESET_LINK: resetLink,
                EXPIRES_IN: expiresIn,
                REQUEST_TIME: nowFormatted,
            });
        } catch (err) {
            this.logger.warn(
                `Template render fallback: ${(err as Error).message}`,
            );
            html = `<p>สวัสดีคุณ ${escapeHtml(username)}</p><p>ลิงก์รีเซ็ตรหัสผ่าน: <a href="${escapeHtml(resetLink)}">${escapeHtml(resetLink)}</a></p>`;
        }

        const logoPath = join(this.assetsDir, 'mitsubishi-logo.png');

        await this.sendMail({
            to,
            subject,
            text,
            html,
            attachments: [
                {
                    filename: 'mitsubishi-logo.png',
                    path: logoPath,
                    cid: 'brand-logo',
                },
            ],
        });
    }

    async sendWelcomeUserEmail(params: {
        to: string;
        recipientName: string;
        username: string;
        vendorCode: string;
        vendorName: string;
        setupToken: string;
        expiresIn?: string;
    }): Promise<void> {
        const frontendUrl =
            this.configService.get<string>('FRONTEND_URL') ||
            'http://localhost:8080/scm';
        const setupLink = `${frontendUrl}/auth/reset_credentials?token=${params.setupToken}`;
        const forgotPasswordLink = `${frontendUrl}/auth/forgot_credentials`;
        const expiresIn =
            params.expiresIn ||
            this.configService.get<string>('WELCOME_PASSWORD_EXPIRES_IN') ||
            '7d';

        const subject =
            '[AMEC SCM] ยินดีต้อนรับสู่ระบบคู่ค้า — กรุณาตั้งรหัสผ่านเข้าใช้งานครั้งแรก';
        const text =
            `เรียนคุณ ${params.recipientName},\n\n` +
            `บัญชีผู้ใช้งานระบบ AMEC Supplier Portal สำหรับคู่ค้า ${params.vendorName} (${params.vendorCode}) ของคุณพร้อมใช้งานแล้ว\n` +
            `Username: ${params.username}\n\n` +
            `กรุณาคลิกลิงก์ด้านล่างเพื่อตั้งรหัสผ่านครั้งแรก (ลิงก์มีอายุ ${expiresIn}):\n${setupLink}\n\n` +
            `หากลิงก์หมดอายุ สามารถขอลิงก์ใหม่ได้ด้วยตนเองที่: ${forgotPasswordLink}`;

        let html: string;
        try {
            html = await this.renderTemplate('welcome-user.html', {
                RECIPIENT_NAME: params.recipientName,
                USERNAME: params.username,
                VENDOR_CODE: params.vendorCode,
                VENDOR_NAME: params.vendorName,
                SETUP_LINK: setupLink,
                FORGOT_PASSWORD_LINK: forgotPasswordLink,
                EXPIRES_IN: expiresIn,
            });
        } catch (err) {
            this.logger.warn(
                `Welcome template render fallback: ${(err as Error).message}`,
            );
            html =
                `<p>เรียนคุณ ${escapeHtml(params.recipientName)}</p>` +
                `<p>บัญชีผู้ใช้งานของคุณ (${escapeHtml(params.username)}) สำหรับคู่ค้า ${escapeHtml(params.vendorName)} (${escapeHtml(params.vendorCode)}) ถูกสร้างเรียบร้อยแล้ว</p>` +
                `<p>ตั้งรหัสผ่านครั้งแรก: <a href="${escapeHtml(setupLink)}">${escapeHtml(setupLink)}</a> (หมดอายุใน ${escapeHtml(expiresIn)})</p>` +
                `<p>หากลิงก์หมดอายุ สามารถขอลิงก์ใหม่ได้ที่ <a href="${escapeHtml(forgotPasswordLink)}">${escapeHtml(forgotPasswordLink)}</a></p>`;
        }

        const logoPath = join(this.assetsDir, 'mitsubishi-logo.png');

        await this.sendMail({
            to: params.to,
            subject,
            text,
            html,
            attachments: [
                {
                    filename: 'mitsubishi-logo.png',
                    path: logoPath,
                    cid: 'brand-logo',
                },
            ],
        });
    }
}
