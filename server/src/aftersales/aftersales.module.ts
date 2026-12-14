import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { NumberingService } from '../shared/numbering/numbering.service.js';
import { OrderFlowService } from '../shared/order-state/order-flow.service.js';
import { AftersalesController } from './aftersales.controller.js';
import { AftersalesService } from './aftersales.service.js';

@Module({
  imports: [PrismaModule],
  controllers: [AftersalesController],
  providers: [AftersalesService, OrderFlowService, NumberingService],
})
export class AftersalesModule {}
