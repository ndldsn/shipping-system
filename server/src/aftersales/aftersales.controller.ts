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
import {
  CloseAftersaleDto,
  CreateAftersaleDto,
  CreateRevisitDto,
  ListAftersalesDto,
  UpdateAftersaleDto,
} from './dto/aftersale.dto.js';
import { AftersalesService } from './aftersales.service.js';

@UseGuards(JwtAuthGuard)
@Controller('aftersales')
export class AftersalesController {
  constructor(private readonly aftersales: AftersalesService) {}

  @Get()
  list(@Query() query: ListAftersalesDto) {
    return this.aftersales.list(query);
  }

  @Get('eligible-orders')
  eligibleOrders(@Query('q') q?: string) {
    return this.aftersales.eligibleOrders(q);
  }

  @Get(':id')
  detail(@Param('id', ParseIntPipe) id: number) {
    return this.aftersales.detail(id);
  }

  @Post()
  create(@Body() dto: CreateAftersaleDto, @Req() req: { user: { username: string } }) {
    return this.aftersales.create(dto.orderId, dto, req.user.username);
  }

  @Patch(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateAftersaleDto,
    @Req() req: { user: { username: string } },
  ) {
    return this.aftersales.update(id, dto, req.user.username);
  }

  @Post(':id/close')
  close(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CloseAftersaleDto,
    @Req() req: { user: { username: string } },
  ) {
    return this.aftersales.close(id, dto, req.user.username);
  }

  @Delete(':id')
  remove(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: { user: { username: string } },
  ) {
    return this.aftersales.remove(id, req.user.username);
  }

  // ---- 回访 ----

  @Post('revisit/:orderId')
  createRevisit(
    @Param('orderId', ParseIntPipe) orderId: number,
    @Body() dto: CreateRevisitDto,
    @Req() req: { user: { username: string } },
  ) {
    return this.aftersales.createRevisit(orderId, dto, req.user.username);
  }

  @Get('revisit/:orderId')
  listRevisits(@Param('orderId', ParseIntPipe) orderId: number) {
    return this.aftersales.listRevisits(orderId);
  }
}
