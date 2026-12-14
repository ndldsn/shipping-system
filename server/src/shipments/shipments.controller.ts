import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import {
  ListShipmentsDto,
  MarkExceptionDto,
  MarkReceivedDto,
  ShipOrderDto,
  UpdateShipmentDto,
} from './dto/shipment.dto.js';
import { ShipmentsService } from './shipments.service.js';

@UseGuards(JwtAuthGuard)
@Controller('shipments')
export class ShipmentsController {
  constructor(private readonly shipments: ShipmentsService) {}

  @Get()
  workbench(@Query() query: ListShipmentsDto) {
    return this.shipments.workbench(query);
  }

  /**
   * 按款式查下单信息（拆包后录入款式）
   * 保留供外部调用；发货页已统一走 GET /shipments?style=xxx（可叠加状态/商品筛选）
   */
  @Get('by-style')
  byStyle(@Query('productName') productName: string) {
    return this.shipments.byStyle(productName ?? '');
  }

  /** 待处理款式名 + 单数（发货页「待处理款式」快捷 chip） */
  @Get('styles')
  styleOptions() {
    return this.shipments.styleOptions();
  }

  @Get(':orderId')
  detail(@Param('orderId', ParseIntPipe) orderId: number) {
    return this.shipments.detail(orderId);
  }

  @Post(':orderId/ship')
  ship(
    @Param('orderId', ParseIntPipe) orderId: number,
    @Body() dto: ShipOrderDto,
    @Req() req: { user: { username: string } },
  ) {
    return this.shipments.ship(orderId, dto, req.user.username);
  }

  @Post(':orderId/notify')
  markNotified(
    @Param('orderId', ParseIntPipe) orderId: number,
    @Req() req: { user: { username: string } },
  ) {
    return this.shipments.markNotified(orderId, req.user.username);
  }

  @Post(':orderId/receive')
  markReceived(
    @Param('orderId', ParseIntPipe) orderId: number,
    @Body() dto: MarkReceivedDto,
    @Req() req: { user: { username: string } },
  ) {
    return this.shipments.markReceived(orderId, dto, req.user.username);
  }

  @Post(':orderId/exception')
  markException(
    @Param('orderId', ParseIntPipe) orderId: number,
    @Body() dto: MarkExceptionDto,
    @Req() req: { user: { username: string } },
  ) {
    return this.shipments.markException(orderId, dto, req.user.username);
  }

  @Post(':orderId/unship')
  unship(
    @Param('orderId', ParseIntPipe) orderId: number,
    @Req() req: { user: { username: string } },
    @Body('note') note?: string,
  ) {
    return this.shipments.unship(orderId, req.user.username, note);
  }

  @Patch(':orderId')
  updateShipment(
    @Param('orderId', ParseIntPipe) orderId: number,
    @Body() dto: UpdateShipmentDto,
    @Req() req: { user: { username: string } },
  ) {
    return this.shipments.updateShipment(orderId, dto, req.user.username);
  }
}
