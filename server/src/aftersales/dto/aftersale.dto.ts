import {
  IsDate,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

/** 签收回访 */
export class CreateRevisitDto {
  @IsIn(['SATISFIED', 'HAS_ISSUE', 'NO_ANSWER'])
  result: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  contactedAt?: Date;
}

/** 创建售后单 */
export class CreateAftersaleDto {
  @IsInt()
  orderId: number;

  @IsIn(['RETURN', 'EXCHANGE', 'RESEND', 'REFUND'])
  type: string;

  @IsString()
  @MaxLength(500)
  reason: string;

  /** JSON 字符串数组 */
  @IsOptional()
  @IsString()
  photos?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  refundAmount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;
}

/** 补录逆向物流 / 处理进展 */
export class UpdateAftersaleDto {
  @IsOptional()
  @IsString()
  @MaxLength(32)
  reverseExpress?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  reverseTrackingNo?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  refundAmount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;

  @IsOptional()
  @IsString()
  photos?: string;
}

/** 关闭售后单 */
export class CloseAftersaleDto {
  @IsIn(['REFUNDED', 'EXCHANGED', 'RESENT', 'PARTIAL_REFUND', 'REJECTED', 'CANCELLED'])
  result: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  handlerNote?: string;

  /** 退款金额：全额/部分退款必填，不传则用售后单上登记的金额 */
  @IsOptional()
  @IsNumber()
  @Min(0)
  refundAmount?: number;
}

export class ListAftersalesDto {
  @IsOptional()
  @IsString()
  q?: string;

  /** OPEN / HANDLING / CLOSED */
  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsString()
  type?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  pageSize?: number;
}
