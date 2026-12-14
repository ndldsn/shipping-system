import { IsNumber, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export class CreateProductDto {
  /** 唯一款名（款号已取消） */
  @IsString()
  @MaxLength(128)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  sourcePlace?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  category?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  material?: string;

  /** 搜索别名，逗号分隔，如 ssr,cashmere */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  searchKeys?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  costPrice?: number;

  /** 代发价 */
  @IsOptional()
  @IsNumber()
  @Min(0)
  dropshipPrice?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  images?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  colorList?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  sizeList?: string;

  @IsOptional()
  @IsNumber()
  stallId?: number;

  @IsOptional()
  @IsString()
  @MaxLength(16)
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  remark?: string;
}
