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
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { CreateOrderDto } from './dto/create-order.dto.js';
import { ListOrdersDto } from './dto/list-orders.dto.js';
import { OrderStatsDto } from './dto/order-stats.dto.js';
import { UpdateOrderDto } from './dto/update-order.dto.js';
import { OrdersService } from './orders.service.js';

@UseGuards(JwtAuthGuard)
@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Post()
  create(@Body() dto: CreateOrderDto, @Req() req: { user: { username: string } }) {
    return this.orders.create(dto, req.user.username);
  }

  @Get()
  list(@Query() query: ListOrdersDto) {
    return this.orders.list(query);
  }

  /** 订单统计：订单数 / 件数 / 金额，可按天、款、客户、档口分组（须在 :id 之前声明） */
  @Get('stats')
  stats(@Query() query: OrderStatsDto) {
    return this.orders.stats(query);
  }

  @Get(':id')
  detail(@Param('id', ParseIntPipe) id: number) {
    return this.orders.detail(id);
  }

  @Patch(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateOrderDto,
    @Req() req: { user: { username: string } },
  ) {
    return this.orders.update(id, dto, req.user.username);
  }

  @Post(':id/confirm')
  confirm(@Param('id', ParseIntPipe) id: number, @Req() req: { user: { username: string } }) {
    return this.orders.confirm(id, req.user.username);
  }

  @Post(':id/cancel')
  cancel(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: { user: { username: string } },
    @Body('note') note?: string,
  ) {
    return this.orders.cancel(id, req.user.username, note);
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number, @Req() req: { user: { username: string } }) {
    return this.orders.remove(id, req.user.username);
  }
}
