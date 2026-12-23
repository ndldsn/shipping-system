import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { OrderStatus } from '../../shared/order-state/order-status.js';

export class ListOrdersDto {
  @IsOptional()
  @IsString()
  q?: string;

  @IsOptional()
  @IsIn(Object.values(OrderStatus))
  status?: string;

  /** 创建日期起（YYYY-MM-DD） */
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'dateFrom 需为 YYYY-MM-DD' })
  dateFrom?: string;

  /** 创建日期止（YYYY-MM-DD） */
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'dateTo 需为 YYYY-MM-DD' })
  dateTo?: string;

  /** 档口名（经款式所属档口模糊） */
  @IsOptional()
  @IsString()
  stall?: string;

  /** 对客快递（经第二段物流模糊） */
  @IsOptional()
  @IsString()
  express?: string;

  @IsOptional()
  @IsString()
  color?: string;

  @IsOptional()
  @IsString()
  size?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number;
}
