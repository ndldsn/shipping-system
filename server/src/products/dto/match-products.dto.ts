import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

/**
 * 新建订单页按「货源地 / 分类 / 材质」实时匹配款式。
 * 条件可任意组合（含空组合），空条件时返回最近更新的在售款式。
 */
export class MatchProductsDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  sourcePlace?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  category?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  material?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
