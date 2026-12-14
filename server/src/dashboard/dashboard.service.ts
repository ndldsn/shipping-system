import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  ORDER_STATUS_LABEL,
  OrderStatus,
} from '../shared/order-state/order-status.js';

function hoursSince(d: Date | string) {
  return (Date.now() - new Date(d).getTime()) / 36e5;
}

function dayKey(d: Date | string) {
  const dt = new Date(d);
  return `${dt.getMonth() + 1}/${dt.getDate()}`;
}

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async summary() {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const monthAgo = new Date(todayStart.getTime() - 29 * 864e5);

    const [
      todayNewOrders,
      todayAmount,
      todayItems,
      todayShipmentCount,
      todayCostItems,
      todayFreight,
      activeOrders,
      orders30d,
    ] = await Promise.all([
      this.prisma.salesOrder.count({ where: { createdAt: { gte: todayStart } } }),
      // 收款环节已下线：今日营收按今日订单金额计
      this.prisma.salesOrder.aggregate({
        where: {
          createdAt: { gte: todayStart },
          status: { not: OrderStatus.CANCELLED },
        },
        _sum: { quoteAmount: true },
      }),
      this.prisma.salesOrderItem.findMany({
        where: { order: { createdAt: { gte: todayStart } } },
        select: { quantity: true },
      }),
      this.prisma.logisticsLeg.count({
        where: { legType: 'outbound', createdAt: { gte: todayStart } },
      }),
      this.prisma.salesOrderItem.findMany({
        where: {
          order: {
            createdAt: { gte: todayStart },
            status: { not: OrderStatus.CANCELLED },
          },
        },
        select: { quantity: true, costPrice: true },
      }),
      this.prisma.salesOrder.aggregate({
        where: {
          logisticsLegs: { some: { legType: 'outbound', createdAt: { gte: todayStart } } },
          status: { not: OrderStatus.CANCELLED },
        },
        _sum: { freight: true },
      }),
      this.prisma.salesOrder.findMany({
        where: {
          status: { notIn: [OrderStatus.CANCELLED, OrderStatus.RECEIVED] },
        },
        select: {
          id: true,
          orderNo: true,
          status: true,
          productName: true,
          color: true,
          size: true,
          quantity: true,
          quoteAmount: true,
          wechatName: true,
          receiverName: true,
          updatedAt: true,
          createdAt: true,
        },
        orderBy: { updatedAt: 'asc' },
      }),
      this.prisma.salesOrder.findMany({
        where: { createdAt: { gte: monthAgo }, status: { not: OrderStatus.CANCELLED } },
        select: { createdAt: true, quoteAmount: true },
      }),
    ]);

    const decorate = (o: (typeof activeOrders)[number]) => ({
      id: o.id,
      orderNo: o.orderNo,
      status: o.status,
      statusLabel:
        ORDER_STATUS_LABEL[o.status as OrderStatus] ?? o.status,
      productName: o.productName,
      color: o.color,
      size: o.size,
      quantity: o.quantity,
      quoteAmount: o.quoteAmount,
      wechatName: o.wechatName,
      receiverName: o.receiverName,
      ageHours: Math.round(hoursSince(o.updatedAt) * 10) / 10,
    });

    const by = (...statuses: OrderStatus[]) =>
      activeOrders
        .filter((o) => statuses.includes(o.status as OrderStatus))
        .map(decorate);

    const todos = {
      pendingConfirm: by(OrderStatus.PENDING_CONFIRM),
      pendingPayReport: by(OrderStatus.PENDING_PAYMENT),
      preparingTransit: by(
        OrderStatus.STALL_PREPARING,
        OrderStatus.ARRIVED,
        OrderStatus.QC_PASSED,
      ),
      readyToShip: by(OrderStatus.QC_PASSED),
      exceptions: by(
        OrderStatus.QC_FAILED,
        OrderStatus.LOGISTICS_EXCEPTION,
        OrderStatus.AFTER_SALE,
        OrderStatus.OUT_OF_STOCK,
      ),
    };

    // 日清五问
    const aging = {
      confirmOver24h: todos.pendingConfirm.filter((o) => o.ageHours > 24).length,
      preparingOver48h: by(OrderStatus.STALL_PREPARING).filter((o) => o.ageHours > 48)
        .length,
      readyToShipOver24h: todos.readyToShip.filter((o) => o.ageHours > 24).length,
    };

    // 近 30 日趋势
    const trendMap = new Map<string, { orders: number; amount: number }>();
    for (let i = 29; i >= 0; i--) {
      const d = new Date(todayStart.getTime() - i * 864e5);
      trendMap.set(dayKey(d), { orders: 0, amount: 0 });
    }
    for (const o of orders30d) {
      const k = dayKey(o.createdAt);
      const row = trendMap.get(k);
      if (row) {
        row.orders += 1;
        row.amount += o.quoteAmount;
      }
    }
    const trend = [...trendMap.entries()].map(([date, v]) => ({ date, ...v }));

    const todayReceived = todayAmount._sum.quoteAmount ?? 0;
    // 今日成本 = Σ(明细成本单价 × 数量)
    const todayCost = todayCostItems.reduce(
      (sum, it) => sum + it.costPrice * it.quantity,
      0,
    );
    const todayFreightCost = todayFreight._sum.freight ?? 0;

    return {
      kpi: {
        todayNewOrders,
        todayReceived,
        todayItems: todayItems.length,
        todayShipments: todayShipmentCount,
        pendingShip: todos.preparingTransit.length,
        exceptions: todos.exceptions.length,
        todayProfit: Number((todayReceived - todayCost - todayFreightCost).toFixed(2)),
      },
      aging,
      todos,
      trend,
    };
  }
}
