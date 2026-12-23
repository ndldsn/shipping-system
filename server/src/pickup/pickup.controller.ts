import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import { Transform } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { CreatePickupRecordDto } from './dto/create-pickup-record.dto.js';
import { CreatePickupRecordsBatchDto } from './dto/create-pickup-records-batch.dto.js';
import { DeletePickupBatchDto } from './dto/delete-pickup-batch.dto.js';
import { ListPickupRecordDto } from './dto/list-pickup-record.dto.js';
import { MarkPickupBatchDto } from './dto/mark-pickup-batch.dto.js';
import { UpdatePickupRecordDto } from './dto/update-pickup-record.dto.js';
import { PickupService } from './pickup.service.js';

class MarkPickupDto {
  @IsOptional()
  @Transform(({ value }) =>
    value === true || value === 'true' || value === 1 || value === '1',
  )
  @IsBoolean()
  picked?: boolean;
}

class MarkPickupQtyDto {
  /** 已提件数（多件款部分已提） */
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100000)
  pickedQty!: number;
}

@UseGuards(JwtAuthGuard)
@Controller('pickup')
export class PickupController {
  constructor(private readonly pickup: PickupService) {}

  /** 列出记录（可带 dateFrom/dateTo 按录入时间过滤） */
  @Get('records')
  list(@Query() query: ListPickupRecordDto) {
    return this.pickup.list(query);
  }

  /** 新建档口自提记录 */
  @Post('records')
  create(@Body() dto: CreatePickupRecordDto) {
    return this.pickup.create(dto);
  }

  /** 批量新建（多款式一次录入） */
  @Post('records/batch')
  createBatch(@Body() dto: CreatePickupRecordsBatchDto) {
    return this.pickup.createMany(dto.items);
  }

  /** 批量标记已提 / 未提（同档口多款一键全选） */
  @Post('records/picked-batch')
  markPickedBatch(@Body() dto: MarkPickupBatchDto) {
    return this.pickup.updatePickedMany(dto.ids, dto.picked);
  }

  /** 标记某条记录已提 / 取消已提（整条） */
  @Post('records/:id/picked')
  markPicked(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: MarkPickupDto,
  ) {
    return this.pickup.updatePicked(id, !!dto.picked);
  }

  /** 设置已提件数（多件款部分已提） */
  @Post('records/:id/picked-qty')
  markPickedQty(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: MarkPickupQtyDto,
  ) {
    return this.pickup.updatePickedQty(id, dto.pickedQty);
  }

  /** 批量删除（收起的档口组一键删除组内全部记录） */
  @Post('records/delete-batch')
  deleteBatch(@Body() dto: DeletePickupBatchDto) {
    return this.pickup.removeMany(dto.ids);
  }

  /** 删除记录 */
  @Delete('records/:id')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.pickup.remove(id);
  }

  /** 编辑记录备注 */
  @Patch('records/:id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdatePickupRecordDto,
  ) {
    return this.pickup.update(id, dto);
  }
}
