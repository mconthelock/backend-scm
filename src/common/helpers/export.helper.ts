import { deflateRawSync } from 'node:zlib';

export type CsvCellValue = string | number | boolean | null | undefined;

export interface ZipEntry {
    name: string;
    content: Buffer | string;
}

const CRC32_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) {
            c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        }
        table[i] = c >>> 0;
    }
    return table;
})();

function crc32(buf: Buffer): number {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
        crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

/**
 * สร้างไฟล์ ZIP ตามมาตรฐาน PKZIP โดยไม่ต้องพึ่งพา library ภายนอก (ใช้ zlib deflate)
 */
export function generateZipArchive(entries: ZipEntry[]): Buffer {
    const localParts: Buffer[] = [];
    const centralParts: Buffer[] = [];
    let offset = 0;

    const now = new Date();
    const dosTime =
        ((now.getHours() & 0x1f) << 11) |
        ((now.getMinutes() & 0x3f) << 5) |
        ((now.getSeconds() >> 1) & 0x1f);
    const dosDate =
        (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
        (((now.getMonth() + 1) & 0x0f) << 5) |
        (now.getDate() & 0x1f);

    for (const entry of entries) {
        const nameBuf = Buffer.from(entry.name, 'utf8');
        const rawBuf = Buffer.isBuffer(entry.content)
            ? entry.content
            : Buffer.from(entry.content, 'utf8');
        const compressedBuf = deflateRawSync(rawBuf);
        const checksum = crc32(rawBuf);

        // Local file header (30 bytes + filename)
        const localHeader = Buffer.alloc(30);
        localHeader.writeUInt32LE(0x04034b50, 0); // signature
        localHeader.writeUInt16LE(20, 4); // version needed
        localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
        localHeader.writeUInt16LE(8, 8); // deflate compression
        localHeader.writeUInt16LE(dosTime, 10);
        localHeader.writeUInt16LE(dosDate, 12);
        localHeader.writeUInt32LE(checksum, 14);
        localHeader.writeUInt32LE(compressedBuf.length, 18);
        localHeader.writeUInt32LE(rawBuf.length, 22);
        localHeader.writeUInt16LE(nameBuf.length, 26);
        localHeader.writeUInt16LE(0, 28); // extra length

        localParts.push(localHeader, nameBuf, compressedBuf);

        // Central directory header (46 bytes + filename)
        const centralHeader = Buffer.alloc(46);
        centralHeader.writeUInt32LE(0x02014b50, 0); // signature
        centralHeader.writeUInt16LE(20, 4); // version made by
        centralHeader.writeUInt16LE(20, 6); // version needed
        centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
        centralHeader.writeUInt16LE(8, 10); // deflate compression
        centralHeader.writeUInt16LE(dosTime, 12);
        centralHeader.writeUInt16LE(dosDate, 14);
        centralHeader.writeUInt32LE(checksum, 16);
        centralHeader.writeUInt32LE(compressedBuf.length, 20);
        centralHeader.writeUInt32LE(rawBuf.length, 24);
        centralHeader.writeUInt16LE(nameBuf.length, 28);
        centralHeader.writeUInt16LE(0, 30); // extra length
        centralHeader.writeUInt16LE(0, 32); // comment length
        centralHeader.writeUInt16LE(0, 34); // disk number start
        centralHeader.writeUInt16LE(0, 36); // internal attrs
        centralHeader.writeUInt32LE(0, 38); // external attrs
        centralHeader.writeUInt32LE(offset, 42); // relative offset

        centralParts.push(centralHeader, nameBuf);

        offset += localHeader.length + nameBuf.length + compressedBuf.length;
    }

    const centralDirBuf = Buffer.concat(centralParts);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0); // EOCD signature
    eocd.writeUInt16LE(0, 4); // disk number
    eocd.writeUInt16LE(0, 6); // disk with central dir
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(centralDirBuf.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20); // comment length

    return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

/**
 * แปลงข้อมูลหัวตารางและแถวเป็นข้อความ CSV ตามมาตรฐาน RFC 4180 (พร้อม UTF-8 BOM สำหรับ Excel)
 */
export function generateCsv(headers: string[], rows: CsvCellValue[][]): string {
    const escapeCsv = (val: CsvCellValue): string => {
        if (val === null || val === undefined) return '""';
        let str = String(val);
        // ป้องกัน CSV/Formula Injection ใน Excel/Sheets
        if (/^[=+\-@\t\r]/.test(str)) {
            str = `'${str}`;
        }
        const s = str.replace(/"/g, '""');
        return `"${s}"`;
    };

    const csvLines = [
        headers.map(escapeCsv).join(','),
        ...rows.map((row) => row.map(escapeCsv).join(',')),
    ];

    return '\uFEFF' + csvLines.join('\r\n');
}

/**
 * สร้างไฟล์ PDF แบบพื้นฐานตามมาตรฐาน PDF 1.4 โดยไม่ต้องใช้ library ภายนอก
 */
export function generateSimplePdf(title: string, lines: string[]): Buffer {
    const textLines = [
        title,
        '========================================',
        ...lines,
    ];
    const streamContent = textLines
        .map(
            (line, idx) =>
                `1 0 0 1 50 ${750 - idx * 20} Tm (${line.replace(/[()\\]/g, '\\$&')}) Tj`,
        )
        .join('\n');

    const stream = `BT\n/F1 12 Tf\n${streamContent}\nET`;
    const streamLength = Buffer.byteLength(stream, 'utf-8');

    const pdfParts: string[] = [];
    pdfParts.push('%PDF-1.4\n');

    const obj1 = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
    const obj2 = '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n';
    const obj3 =
        '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n';
    const obj4 = `4 0 obj\n<< /Length ${streamLength} >>\nstream\n${stream}\nendstream\nendobj\n`;
    const obj5 =
        '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n';

    let offset = pdfParts[0].length;
    const offsets = [offset];

    pdfParts.push(obj1);
    offset += Buffer.byteLength(obj1, 'utf-8');
    offsets.push(offset);

    pdfParts.push(obj2);
    offset += Buffer.byteLength(obj2, 'utf-8');
    offsets.push(offset);

    pdfParts.push(obj3);
    offset += Buffer.byteLength(obj3, 'utf-8');
    offsets.push(offset);

    pdfParts.push(obj4);
    offset += Buffer.byteLength(obj4, 'utf-8');
    offsets.push(offset);

    pdfParts.push(obj5);
    offset += Buffer.byteLength(obj5, 'utf-8');
    const startXref = offset;

    let xref = 'xref\n0 6\n0000000000 65535 f \n';
    for (let i = 0; i < 5; i++) {
        xref += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
    }

    const trailer = `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${startXref}\n%%EOF\n`;

    pdfParts.push(xref);
    pdfParts.push(trailer);

    return Buffer.from(pdfParts.join(''), 'utf-8');
}
