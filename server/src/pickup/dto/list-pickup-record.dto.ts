import { IsOptional, IsString, Matches } from 'class-validator';

/** 列出档口自提记录：按录入时间区间过滤（本地 YYYY-MM-DD，含首尾） */
export class ListPickupRecordDto {
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'dateFrom 需为 YYYY-MM-DD' })
  dateFrom?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'dateTo 需为 YYYY-MM-DD' })
  dateTo?: string;
}
