import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

/** 单条款式明细，字段与顶层款式字段一致 */
export class OrderItemDto {
  @IsOptional()
  @IsInt()
  productId?: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  productName: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  color: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  size: string;

  @IsInt()
  @Min(1)
  quantity: number;

  @IsNumber()
  @Min(0)
  dropshipPrice: number;
}

export class CreateOrderDto {
  @IsOptional()
  @IsInt()
  productId?: number;

  @IsOptional()
  @IsInt()
  customerId?: number;

  /** 款名（商品唯一标识，款号已取消） */
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  productName: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  color: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  size: string;

  @IsInt()
  @Min(1)
  quantity: number;

  /** 代发价（从商品款式自动拉取） */
  @IsNumber()
  @Min(0)
  dropshipPrice: number;

  /** 可自定义邮费 */
  @IsOptional()
  @IsNumber()
  @Min(0)
  freight?: number;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  wechatName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  wechatNote?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  receiverName: string;

  @IsString()
  @Matches(/^1\d{10}$/, { message: '手机号需为 11 位数字' })
  receiverPhone: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  province: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  city: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  district: string;

  @IsString()
  @MinLength(3)
  @MaxLength(200)
  address: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  customerRemark?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  buyerNote?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  confirmScreenshot?: string;

  /** 多款明细：不传时按旧版单款式下单，保持向后兼容 */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20, { message: '单笔订单最多 20 款' })
  @ValidateNested({ each: true })
  @Type(() => OrderItemDto)
  items?: OrderItemDto[];
}
