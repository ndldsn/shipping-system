import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  ValidateNested,
} from 'class-validator';
import { CreatePickupRecordDto } from './create-pickup-record.dto.js';

/** 批量新建档口自提记录（多款式一次录入，同一事务内落库） */
export class CreatePickupRecordsBatchDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @Type(() => CreatePickupRecordDto)
  @ValidateNested({ each: true })
  items!: CreatePickupRecordDto[];
}
