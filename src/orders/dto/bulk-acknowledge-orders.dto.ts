import {
    ArrayMaxSize,
    ArrayMinSize,
    IsArray,
    IsOptional,
    IsString,
} from 'class-validator';

export class BulkAcknowledgeOrdersDto {
    @IsArray({ message: 'orderIds ต้องเป็นรายการ Array' })
    @ArrayMinSize(1, { message: 'กรุณาระบุอย่างน้อย 1 คำสั่งซื้อ (orderIds)' })
    @ArrayMaxSize(100, {
        message: 'สามารถยืนยันพร้อมกันได้สูงสุด 100 คำสั่งซื้อต่อครั้ง',
    })
    orderIds: Array<number | string>;

    @IsOptional()
    @IsString()
    signerName?: string;

    @IsOptional()
    @IsString()
    signerPosition?: string;

    @IsOptional()
    @IsString()
    vendorComment?: string;

    @IsOptional()
    @IsString()
    digitalSignatureHash?: string;
}
