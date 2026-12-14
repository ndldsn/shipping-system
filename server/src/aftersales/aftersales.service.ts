import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { NumberingService } from '../shared/numbering/numbering.service.js';
import { OrderFlowService } from '../shared/order-state/order-flow.service.js';
import {
  ORDER_STATUS_LABEL,
  OrderStatus,
} from '../shared/order-state/order-status.js';
import {
  CloseAftersaleDto,
  CreateAftersaleDto,
  CreateRevisitDto,
  ListAftersalesDto,
  UpdateAftersaleDto,
} from './dto/aftersale.dto.js';

/** 允许开售后的订单状态（含发货前瑕疵：备货中/已到货未发货拆包质检异常） */
const AFTERSALE_FROM: OrderStatus[] = [
  OrderStatus.STALL_PREPARING,
  OrderStatus.SHIPPED,
  OrderStatus.RECEIVED,
  OrderStatus.QC_FAILED,
  OrderStatus.LOGISTICS_EXCEPTION,
];

const TYPE_LABEL: Record<string, string> = {
  RETURN: '退货',
  EXCHANGE: '换货',
  RESEND: '补件',
  REFUND: '仅退款',
};

const RESULT_LABEL: Record<string, string> = {
  REFUNDED: '已退款',
  EXCHANGED: '已换货',
  RESENT: '已补发',
  PARTIAL_REFUND: '部分退款',
  REJECTED: '驳回',
  CANCELLED: '取消',
};

const STATUS_LABEL: Record<string, string> = {
  OPEN: '待处理',
  HANDLING: '处理中',
  CLOSED: '已关闭',
};

const REVISIT_LABEL: Record<string, string> = {
  SATISFIED: '满意',
  HAS_ISSUE: '有问题',
  NO_ANSWER: '未接通',
};

@Injectable()
export class AftersalesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flow: OrderFlowService,
    private readonly numbering: NumberingService,
  ) {}

  /** 售后工作台列表 */
  async list(query: ListAftersalesDto) {
    const where: Record<string, unknown> = {};
    if (query.status) where.status = query.status;
    if (query.type) where.type = query.type;
    if (query.q) {
      where.OR = [
        { aftersaleNo: { contains: query.q } },
        { reason: { contains: query.q } },
        { reverseTrackingNo: { contains: query.q } },
        { order: { orderNo: { contains: query.q } } },
        { order: { receiverName: { contains: query.q } } },
        { order: { wechatName: { contains: query.q } } },
      ];
    }
    const rows = await this.prisma.aftersale.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        order: {
          select: {
            id: true,
            orderNo: true,
            status: true,
            productName: true,
            color: true,
            size: true,
            quantity: true,
            dropshipPrice: true,
            quoteAmount: true,
            receiverName: true,
            wechatName: true,
          },
        },
      },
    });
    return {
      total: rows.length,
      items: rows.map((r) => this.toItem(r)),
    };
  }

  async detail(id: number) {
    const row = await this.prisma.aftersale.findUnique({
      where: { id },
      include: {
        order: {
          select: {
            id: true,
            orderNo: true,
            status: true,
            productName: true,
            color: true,
            size: true,
            quantity: true,
            dropshipPrice: true,
            quoteAmount: true,
            receiverName: true,
            wechatName: true,
            receiverPhone: true,
            province: true,
            city: true,
            district: true,
            address: true,
          },
        },
      },
    });
    if (!row) throw new NotFoundException('售后单不存在');
    return this.toItem(row);
  }

  /** 创建售后单：订单进入「售后」 */
  async create(orderId: number, dto: CreateAftersaleDto, operator?: string) {
    const order = await this.flow.mustGetOrder(orderId);
    if (!AFTERSALE_FROM.includes(order.status as OrderStatus)) {
      throw new BadRequestException(
        '仅「已发货 / 已签收 / 收货异常 / 物流异常」的订单可开售后单',
      );
    }
    const open = await this.prisma.aftersale.findFirst({
      where: { orderId, status: { in: ['OPEN', 'HANDLING'] } },
    });
    if (open) {
      throw new BadRequestException(`该订单已有进行中的售后单 ${open.aftersaleNo}`);
    }

    const aftersaleNo = await this.numbering.nextAftersaleNo();
    const created = await this.prisma.aftersale.create({
      data: {
        aftersaleNo,
        orderId,
        type: dto.type,
        reason: dto.reason,
        photos: dto.photos,
        refundAmount: dto.refundAmount,
        note: dto.note,
        status: 'OPEN',
      },
    });

    if (order.status !== OrderStatus.AFTER_SALE) {
      await this.flow.transition(
        orderId,
        OrderStatus.AFTER_SALE,
        'AFTERSALE_OPEN',
        operator,
        `开售后单 ${aftersaleNo}（${TYPE_LABEL[dto.type] ?? dto.type}）：${dto.reason}`,
      );
    } else {
      await this.flow.logOnly(
        orderId,
        'AFTERSALE_OPEN',
        operator,
        `开售后单 ${aftersaleNo}（${TYPE_LABEL[dto.type] ?? dto.type}）`,
      );
    }

    return this.detail(created.id);
  }

  /** 补录逆向物流 / 退款金额等（未关闭前） */
  async update(id: number, dto: UpdateAftersaleDto, operator?: string) {
    const row = await this.mustGet(id);
    if (row.status === 'CLOSED') {
      throw new BadRequestException('已关闭的售后单不可修改');
    }
    const updated = await this.prisma.aftersale.update({
      where: { id },
      data: {
        reverseExpress: dto.reverseExpress ?? row.reverseExpress,
        reverseTrackingNo: dto.reverseTrackingNo ?? row.reverseTrackingNo,
        refundAmount: dto.refundAmount ?? row.refundAmount,
        reason: dto.reason ?? row.reason,
        note: dto.note ?? row.note,
        photos: dto.photos ?? row.photos,
        status: row.status === 'OPEN' ? 'HANDLING' : row.status,
      },
    });
    await this.flow.logOnly(
      row.orderId,
      'AFTERSALE_UPDATE',
      operator,
      `更新售后 ${row.aftersaleNo}${dto.reverseTrackingNo ? ` 逆向运单 ${dto.reverseTrackingNo}` : ''}`,
    );
    return this.detail(updated.id);
  }

  /** 关闭售后单：全额退款 →「已退款」；部分退款 → 保留「已签收」并打标 */
  async close(id: number, dto: CloseAftersaleDto, operator?: string) {
    const row = await this.mustGet(id);
    if (row.status === 'CLOSED') {
      throw new BadRequestException('售后单已关闭');
    }
    if (dto.result !== 'CANCELLED' && dto.result !== 'REJECTED' && dto.result !== 'REFUNDED'
      && dto.result !== 'PARTIAL_REFUND' && dto.result !== 'EXCHANGED' && dto.result !== 'RESENT') {
      throw new BadRequestException('无效的处理结果');
    }
    const isRefund =
      dto.result === 'REFUNDED' || dto.result === 'PARTIAL_REFUND';
    const refundAmount = dto.refundAmount ?? row.refundAmount ?? undefined;
    if (isRefund && (!refundAmount || refundAmount <= 0)) {
      throw new BadRequestException('请填写退款金额（大于 0）');
    }
    const order = await this.flow.mustGetOrder(row.orderId);
    // 收款环节已下线：退款上限按订单金额（实收口径同订单金额）
    if (isRefund && refundAmount! > order.quoteAmount + 0.01) {
      throw new BadRequestException(
        `退款金额不能超过该单金额 ¥${Number(order.quoteAmount.toFixed(2))}`,
      );
    }

    const handledAt = new Date();
    await this.prisma.aftersale.update({
      where: { id },
      data: {
        status: 'CLOSED',
        result: dto.result,
        handlerNote: dto.handlerNote,
        refundAmount: isRefund ? refundAmount : row.refundAmount,
        handledAt,
        handledBy: operator,
      },
    });

    // 是否已对客发货：发货前瑕疵（备货中/收货异常）售后关闭后回到备货中继续发货
    const shippedLog = await this.prisma.orderLog.findFirst({
      where: { orderId: row.orderId, action: 'SHIP' },
      select: { id: true },
    })
    const hasShipped = !!shippedLog
    // 处理完成 / 取消 → 已发货单回已签收、未发货单回备货中；全额退款 → 已退款；整单取消 → 已取消
    const to =
      dto.result === 'CANCELLED'
        ? OrderStatus.CANCELLED
        : dto.result === 'REFUNDED'
          ? OrderStatus.REFUNDED
          : hasShipped
            ? OrderStatus.RECEIVED
            : OrderStatus.STALL_PREPARING;

    if (isRefund) {
      const totalRefund = Number(
        ((order.refundAmount ?? 0) + refundAmount!).toFixed(2),
      );
      await this.prisma.salesOrder.update({
        where: { id: row.orderId },
        data: {
          refundType: dto.result === 'REFUNDED' ? 'FULL' : 'PARTIAL',
          refundAmount: totalRefund,
          refundedAt: handledAt,
        },
      });
    }

    await this.flow.transition(
      row.orderId,
      to,
      'AFTERSALE_CLOSE',
      operator,
      `售后 ${row.aftersaleNo} 关闭：${RESULT_LABEL[dto.result] ?? dto.result}${
        isRefund ? ` ¥${refundAmount}` : ''
      }${dto.handlerNote ? `（${dto.handlerNote}）` : ''}`,
    );
    return this.detail(id);
  }

  /** 删除未关闭售后单并回滚订单状态 */
  async remove(id: number, operator?: string) {
    const row = await this.mustGet(id);
    if (row.status === 'CLOSED') {
      throw new BadRequestException('已关闭的售后单不可删除，请保留作追溯');
    }
    await this.prisma.aftersale.delete({ where: { id } });
    // 订单从「售后」退回上一合理态：优先已签收
    const order = await this.flow.mustGetOrder(row.orderId);
    if (order.status === OrderStatus.AFTER_SALE) {
      await this.flow.transition(
        row.orderId,
        OrderStatus.RECEIVED,
        'AFTERSALE_DELETE',
        operator,
        `删除售后单 ${row.aftersaleNo}`,
      );
    } else {
      await this.flow.logOnly(row.orderId, 'AFTERSALE_DELETE', operator, `删除售后单 ${row.aftersaleNo}`);
    }
    return { id, deleted: true };
  }

  /** 签收回访记录 */
  async createRevisit(orderId: number, dto: CreateRevisitDto, operator?: string) {
    const order = await this.flow.mustGetOrder(orderId);
    if (
      order.status !== OrderStatus.RECEIVED &&
      order.status !== OrderStatus.SHIPPED &&
      order.status !== OrderStatus.AFTER_SALE &&
      order.status !== OrderStatus.LOGISTICS_EXCEPTION
    ) {
      throw new BadRequestException('仅「已发货 / 已签收 / 物流异常 / 售后」订单可回访');
    }
    const revisit = await this.prisma.revisit.create({
      data: {
        orderId,
        result: dto.result,
        note: dto.note,
        contactedAt: dto.contactedAt ?? new Date(),
        operator,
      },
    });
    await this.flow.logOnly(
      orderId,
      'REVISIT',
      operator,
      `回访：${REVISIT_LABEL[dto.result] ?? dto.result}${dto.note ? `（${dto.note}）` : ''}`,
    );
    return {
      ...revisit,
      resultLabel: REVISIT_LABEL[revisit.result] ?? revisit.result,
    };
  }

  async listRevisits(orderId: number) {
    const rows = await this.prisma.revisit.findMany({
      where: { orderId },
      orderBy: { contactedAt: 'desc' },
    });
    return rows.map((r) => ({
      ...r,
      resultLabel: REVISIT_LABEL[r.result] ?? r.result,
    }));
  }

  /** 可开售后的订单（供选择器） */
  async eligibleOrders(q?: string) {
    const where: Record<string, unknown> = {
      status: { in: AFTERSALE_FROM },
    };
    if (q) {
      where.OR = [
        { orderNo: { contains: q } },
        { receiverName: { contains: q } },
        { wechatName: { contains: q } },
        { productName: { contains: q } },
      ];
    }
    const rows = await this.prisma.salesOrder.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
      take: 20,
      select: {
        id: true,
        orderNo: true,
        status: true,
        productName: true,
        color: true,
        size: true,
        quantity: true,
        quoteAmount: true,
        receiverName: true,
        wechatName: true,
      },
    });
    return rows.map((r) => ({
      ...r,
      statusLabel: ORDER_STATUS_LABEL[r.status as OrderStatus] ?? r.status,
    }));
  }

  private async mustGet(id: number) {
    const row = await this.prisma.aftersale.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('售后单不存在');
    return row;
  }

  private toItem(row: Record<string, unknown>) {
    const order = row.order as Record<string, unknown> | undefined;
    return {
      id: row.id,
      aftersaleNo: row.aftersaleNo,
      orderId: row.orderId,
      type: row.type,
      typeLabel: TYPE_LABEL[row.type as string] ?? row.type,
      reason: row.reason,
      photos: row.photos,
      refundAmount: row.refundAmount,
      reverseExpress: row.reverseExpress,
      reverseTrackingNo: row.reverseTrackingNo,
      status: row.status,
      statusLabel: STATUS_LABEL[row.status as string] ?? row.status,
      result: row.result,
      resultLabel: row.result ? (RESULT_LABEL[row.result as string] ?? row.result) : null,
      handlerNote: row.handlerNote,
      handledAt: row.handledAt,
      note: row.note,
      createdAt: row.createdAt,
      order: order
        ? {
            ...order,
            statusLabel: ORDER_STATUS_LABEL[order.status as OrderStatus] ?? order.status,
          }
        : null,
    };
  }
}
