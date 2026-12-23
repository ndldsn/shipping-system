import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  ORDER_STATUS_LABEL,
  OrderStatus,
} from '../shared/order-state/order-status.js';

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async summary(days = 30) {
    const since = new Date(Date.now() - days * 864e5);

    const [
      statusRows,
      costRows,
      ordersAgg,
      refundAgg,
      productRows,
      stallRows,
    ] = await Promise.all([
        this.prisma.salesOrder.groupBy({
          by: ['status'],
          _count: { _all: true },
          where: { createdAt: { gte: since } },
        }),
        // 成本：按订单明细的成本快照 × 数量汇总（报单环节已取消）
        this.prisma.salesOrderItem.findMany({
          where: {
            order: {
              createdAt: { gte: since },
              status: { not: OrderStatus.CANCELLED },
            },
          },
          select: { quantity: true, costPrice: true },
        }),
        this.prisma.salesOrder.aggregate({
          where: { createdAt: { gte: since }, status: { not: OrderStatus.CANCELLED } },
          _sum: { quoteAmount: true, freight: true },
          _count: { _all: true },
        }),
        // 退款额：以订单级 refundAmount 为准（售后 / 缺货退款都会累加到这里），按退款时间归期
        this.prisma.salesOrder.aggregate({
          where: { refundedAt: { gte: since }, refundAmount: { not: null } },
          _sum: { refundAmount: true },
          _count: { _all: true },
        }),
        // 按明细聚合：多款订单不能把整单金额都算到首款
        this.prisma.salesOrderItem.findMany({
          where: {
            order: {
              createdAt: { gte: since },
              status: { not: OrderStatus.CANCELLED },
            },
          },
          select: {
            productName: true,
            quantity: true,
            dropshipPrice: true,
            orderId: true,
          },
        }),
        // 档口供货：按明细款式档案所属档口聚合
        this.prisma.salesOrderItem.findMany({
          where: {
            order: {
              createdAt: { gte: since },
              status: { not: OrderStatus.CANCELLED },
            },
          },
          select: {
            quantity: true,
            costPrice: true,
            product: { select: { stall: { select: { name: true } } } },
          },
        }),
      ]);

    // 收款环节已下线：实收口径改为订单金额（含已退款部分，退款另扣）
    const received = ordersAgg._sum.quoteAmount ?? 0;
    const cost = costRows.reduce(
      (sum, it) => sum + it.costPrice * it.quantity,
      0,
    );
    const freight = ordersAgg._sum.freight ?? 0;
    const refund = refundAgg._sum.refundAmount ?? 0;
    const topProductsMap = new Map<
      string,
      { orders: Set<number>; quantity: number; amount: number }
    >();
    for (const it of productRows) {
      const cur =
        topProductsMap.get(it.productName) ?? {
          orders: new Set<number>(),
          quantity: 0,
          amount: 0,
        };
      cur.orders.add(it.orderId);
      cur.quantity += it.quantity;
      cur.amount += it.dropshipPrice * it.quantity;
      topProductsMap.set(it.productName, cur);
    }
    const topProducts = [...topProductsMap.entries()]
      .map(([productName, v]) => ({
        productName,
        orders: v.orders.size,
        quantity: v.quantity,
        amount: Number(v.amount.toFixed(2)),
      }))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 10);

    return {
      days,
      orders: {
        total: ordersAgg._count._all,
        cancelled: statusRows.find((r) => r.status === OrderStatus.CANCELLED)?._count._all ?? 0,
        byStatus: statusRows.map((r) => ({
          status: r.status,
          label: ORDER_STATUS_LABEL[r.status as OrderStatus] ?? r.status,
          count: r._count._all,
        })),
      },
      funds: {
        received: Number(received.toFixed(2)),
        cost: Number(cost.toFixed(2)),
        freight: Number(freight.toFixed(2)),
        refund: Number(refund.toFixed(2)),
        profit: Number((received - cost - freight - refund).toFixed(2)),
        refundCount: refundAgg._count._all,
      },
      topProducts,
      stalls: (() => {
        const agg = new Map<string, { lines: number; quantity: number; cost: number }>();
        for (const it of stallRows) {
          const name = it.product?.stall?.name ?? '未关联档口';
          const cur = agg.get(name) ?? { lines: 0, quantity: 0, cost: 0 };
          cur.lines += 1;
          cur.quantity += it.quantity;
          cur.cost += it.costPrice * it.quantity;
          agg.set(name, cur);
        }
        return [...agg.entries()]
          .map(([stallName, v]) => ({
            stallName,
            reports: v.lines,
            quantity: v.quantity,
            cost: Number(v.cost.toFixed(2)),
          }))
          .sort((a, b) => b.cost - a.cost)
          .slice(0, 10);
      })(),
    };
  }
}
