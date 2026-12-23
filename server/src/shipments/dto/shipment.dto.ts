import {
  IsArray,
  IsBoolean,
  IsDefined,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

/** 发货前检查单：四项全勾才许交寄 */
export class ShipChecklistDto {
  @IsBoolean()
  goodsMatch: boolean;

  @IsBoolean()
  nameMatch: boolean;

  @IsBoolean()
  phoneMatch: boolean;

  @IsBoolean()
  addressMatch: boolean;
}

/** 部分发货：逐款勾选要发的款式与件数 */
export class ShipLineDto {
  /**
   * 明细行 ID。真实明细自增 id 从 1 开始；
   * 无明细旧单/CSV 单前端以合成 itemId:0 占位，服务层在首次发货物化唯一明细后映射到该行。
   */
  @IsInt()
  @Min(0)
  itemId: number;

  @IsInt()
  @Min(1)
  quantity: number;
}

/** S5 对客发货（登记第二段物流；支持部分发货） */
export class ShipOrderDto {
  /** 本次要发的明细行；不传 = 把剩余未发的一起发完 */
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ShipLineDto)
  items?: ShipLineDto[];

  /** 快递公司（界面已不录入，保留接口兼容） */
  @IsOptional()
  @IsString()
  @MaxLength(32)
  expressCompany?: string;

  /** 运单号（界面已不录入，保留接口兼容） */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  trackingNo?: string;

  @IsOptional()
  @Type(() => Date)
  shippedAt?: Date;

  /** 面单照片 */
  @IsOptional()
  @IsString()
  labelPhoto?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;

  /** 对客发货运费 */
  @IsOptional()
  @IsNumber()
  @Min(0)
  freight?: number;

  @IsDefined()
  @ValidateNested()
  @Type(() => ShipChecklistDto)
  checklist: ShipChecklistDto;
}

export class MarkReceivedDto {
  @IsOptional()
  @Type(() => Date)
  receivedAt?: Date;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;
}

export class MarkExceptionDto {
  @IsIn(['DELAY', 'LOST', 'DAMAGED', 'RETURNED', 'WRONG_ADDR', 'OTHER'])
  reason: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;
}

export class UpdateShipmentDto {
  @IsOptional()
  @IsString()
  @MaxLength(32)
  expressCompany?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  trackingNo?: string;

  @IsOptional()
  @IsString()
  labelPhoto?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;
}

export class ListShipmentsDto {
  @IsOptional()
  @IsString()
  q?: string;

  /** 订单状态（STALL_PREPARING / ARRIVED / QC_PASSED / QC_FAILED / SHIPPED / RECEIVED / LOGISTICS_EXCEPTION） */
  @IsOptional()
  @IsString()
  stage?: string;

  /** 按款式名筛（到货拆包核验：手里拿着实物倒查是哪个单），只看待处理单并按下单时间排序 */
  @IsOptional()
  @IsString()
  @MaxLength(128)
  style?: string;

  /** 按商品货源地筛未发货单 */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  sourcePlace?: string;

  /** 按商品分类筛未发货单 */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  category?: string;

  /** 按商品材质筛未发货单 */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  material?: string;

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
