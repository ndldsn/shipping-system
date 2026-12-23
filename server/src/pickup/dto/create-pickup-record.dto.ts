import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** 新建档口自提记录：全部字段可留空（手工录入，不做必填校验） */
export class CreatePickupRecordDto {
  /** 档口 */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  stall?: string;

  /** 款式 */
  @IsOptional()
  @IsString()
  @MaxLength(128)
  style?: string;

  /** 尺码 */
  @IsOptional()
  @IsString()
  @MaxLength(32)
  size?: string;

  /** 颜色 */
  @IsOptional()
  @IsString()
  @MaxLength(32)
  color?: string;

  /** 数量（正整数，可留空） */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100000)
  quantity?: number | null;

  /** 是否已提 */
  @IsOptional()
  @Transform(({ value }) =>
    value === true || value === 'true' || value === 1 || value === '1',
  )
  @IsBoolean()
  picked?: boolean;

  /** 备注 */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  remark?: string;

  /** 地址 */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  address?: string;

  /** 第二地址 */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  address2?: string;
}
