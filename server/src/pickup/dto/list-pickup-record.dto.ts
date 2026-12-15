import { IsOptional, IsString } from 'class-validator';

/** 列出档口自提记录：按录入时间区间过滤（本地 YYYY-MM-DD，含首尾） */
export class ListPickupRecordDto {
  @IsOptional()
  @IsString()
  dateFrom?: string;

  @IsOptional()
  @IsString()
  dateTo?: string;
}
