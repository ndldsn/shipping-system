import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  ORDER_STATUS_LABEL,
  OrderStatus,
  canTransition,
} from './order-status.js';

@Injectable()
export class OrderFlowService {
  constructor(private readonly prisma: PrismaService) {}

  async mustGetOrder(id: number) {
    const order = await this.prisma.salesOrder.findUnique({ where: { id } });
    if (!order) throw new NotFoundException('订单不存在');
    return order;
  }

  /** 推进订单状态并写操作日志；非法流转直接拒绝 */
  async transition(
    orderId: number,
    to: OrderStatus,
    action: string,
    operator?: string,
    note?: string,
  ) {
    const order = await this.mustGetOrder(orderId);
    const from = order.status as OrderStatus;
    if (!canTransition(from, to)) {
      throw new BadRequestException(
        `不允许从「${ORDER_STATUS_LABEL[from]}」流转到「${ORDER_STATUS_LABEL[to]}」`,
      );
    }
    await this.prisma.salesOrder.update({
      where: { id: orderId },
      data: {
        status: to,
        logs: { create: { fromStatus: from, toStatus: to, action, operator, note } },
      },
    });
    return this.prisma.salesOrder.findUnique({ where: { id: orderId } });
  }

  async logOnly(orderId: number, action: string, operator?: string, note?: string) {
    const order = await this.mustGetOrder(orderId);
    await this.prisma.orderLog.create({
      data: {
        orderId,
        toStatus: order.status,
        action,
        operator,
        note,
      },
    });
  }
}
