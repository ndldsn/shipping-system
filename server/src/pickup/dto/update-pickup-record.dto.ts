import { IsOptional, IsString, MaxLength } from 'class-validator';

/** 编辑自提记录：目前仅开放备注，其他字段保持录入时的快照 */
export class UpdatePickupRecordDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  remark?: string;
}
