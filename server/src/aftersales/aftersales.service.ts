import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { NumberingService } from '../shared/numbering/numbering.service.js';
import { OrderFlowService } from '../shared/order-state/order-flow.service.js';
import {
  ORDER_STATUS_LABEL,
  OrderStatus,
  canTransition,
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
  OrderStatus.PARTIALLY_SHIPPED,
  OrderStatus.QC_FAILED,
  OrderStatus.LOGISTICS_EXCEPTION,
];

/**
 * 关闭/删除未关闭售后单时允许回退到开单前记录的真实状态。
 * 这是对 AFTER_SALE 的补偿回滚（不属于正常前进流转），因此由售后事务单独放行；
 * 全局 ORDER_TRANSITIONS 不在本线文件所有权内，保持不动。
 */
function isRestorablePreviousStatus(status: string | null): status is OrderStatus {
  return status !== null && (AFTERSALE_FROM as string[]).includes(status);
}

/** 金额按分舍入（先消除二进制浮点尾差，再四舍五入到分） */
function toCents(value: number): number {
  return Math.round(Number((value * 100).toPrecision(12)));
}

function round2(value: number): number {
  return toCents(value) / 100;
}

/** 仅对 SQLite 写冲突/锁冲突做有限重试；业务校验异常原样抛出 */
function isRetryableTransactionError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 'P2034') return true;
  const message = error instanceof Error ? error.message : String(error);
  return /SQLITE_BUSY|database is locked/i.test(message);
}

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
    const page = query.page && query.page > 0 ? query.page : 1;
    const pageSize =
      query.pageSize && query.pageSize > 0
        ? Math.min(query.pageSize, 200)
        : 20;
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.aftersale.count({ where }),
      this.prisma.aftersale.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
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
      }),
    ]);
    return {
      total,
      page,
      pageSize,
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
    const createdId = await this.runInTransaction(async (tx) => {
      const order = await tx.salesOrder.findUnique({ where: { id: orderId } });
      if (!order) throw new NotFoundException('订单不存在');
      if (!AFTERSALE_FROM.includes(order.status as OrderStatus)) {
        throw new BadRequestException(
          '仅「档口备货中 / 已发货 / 已签收 / 收货异常 / 物流异常 / 部分发货」的订单可开售后单',
        );
      }
      const open = await tx.aftersale.findFirst({
        where: { orderId, status: { in: ['OPEN', 'HANDLING'] } },
      });
      if (open) {
        throw new BadRequestException(`该订单已有进行中的售后单 ${open.aftersaleNo}`);
      }

      const aftersaleNo = await this.numbering.nextAftersaleNo(new Date(), tx);
      const created = await tx.aftersale.create({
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
        await this.transitionTx(
          tx,
          order,
          OrderStatus.AFTER_SALE,
          'AFTERSALE_OPEN',
          operator,
          `开售后单 ${aftersaleNo}（${TYPE_LABEL[dto.type] ?? dto.type}）：${dto.reason}`,
        );
      } else {
        await tx.orderLog.create({
          data: {
            orderId,
            toStatus: order.status,
            action: 'AFTERSALE_OPEN',
            operator,
            note: `开售后单 ${aftersaleNo}（${TYPE_LABEL[dto.type] ?? dto.type}）`,
          },
        });
      }
      return created.id;
    });

    return this.detail(createdId);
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

  /** 关闭售后单：全额退款 →「已退款」；取消 →「已取消」；其余结果按开单前真实状态原样恢复 */
  async close(id: number, dto: CloseAftersaleDto, operator?: string) {
    await this.runInTransaction(async (tx) => {
      const row = await tx.aftersale.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('售后单不存在');
      if (row.status === 'CLOSED') {
        throw new BadRequestException('售后单已关闭');
      }
      if (
        dto.result !== 'CANCELLED' &&
        dto.result !== 'REJECTED' &&
        dto.result !== 'REFUNDED' &&
        dto.result !== 'PARTIAL_REFUND' &&
        dto.result !== 'EXCHANGED' &&
        dto.result !== 'RESENT'
      ) {
        throw new BadRequestException('无效的处理结果');
      }
      const order = await tx.salesOrder.findUnique({ where: { id: row.orderId } });
      if (!order) throw new NotFoundException('订单不存在');

      const isRefund =
        dto.result === 'REFUNDED' || dto.result === 'PARTIAL_REFUND';
      let refundAmount: number | undefined;
      if (isRefund) {
        const rawAmount = dto.refundAmount ?? row.refundAmount;
        if (rawAmount == null || !Number.isFinite(rawAmount) || rawAmount <= 0) {
          throw new BadRequestException('请填写退款金额（大于 0）');
        }
        refundAmount = round2(rawAmount);
        if (refundAmount <= 0) {
          throw new BadRequestException('请填写退款金额（大于 0）');
        }
        // 可退余额 = 订单报价 - 已退累计；本次退款不得超过剩余可退，累计不得超过订单报价
        const remaining = round2(order.quoteAmount - (order.refundAmount ?? 0));
        const remainingCents = toCents(remaining);
        const amountCents = toCents(refundAmount);
        const remainingText = `¥${Math.max(remaining, 0).toFixed(2)}`;
        if (remainingCents <= 0) {
          throw new BadRequestException(
            `该订单已无剩余可退金额（剩余可退金额 ${remainingText}），不能再次退款`,
          );
        }
        if (dto.result === 'REFUNDED') {
          // 全额必须分厘不差结清剩余应退：少退会留下永远无法再退的尾款，多退会超退
          if (amountCents !== remainingCents) {
            if (amountCents > remainingCents) {
              throw new BadRequestException(
                `退款金额不能超过剩余可退金额 ${remainingText}，不能超退`,
              );
            }
            throw new BadRequestException(
              `「已退款」（全额）本次退款金额必须等于剩余可退金额 ${remainingText}，请核对后重试`,
            );
          }
        } else if (amountCents >= remainingCents) {
          throw new BadRequestException(
            `部分退款金额必须小于剩余可退金额 ${remainingText}；达到或超过剩余可退金额时请选择「已退款」（全额），不能超退`,
          );
        }
      }

      // 处理完成/部分退款 → 按开单前真实状态恢复；全额退款 → 已退款；整单取消 → 已取消
      const restorePrevious = dto.result !== 'CANCELLED' && dto.result !== 'REFUNDED';
      const to: OrderStatus =
        dto.result === 'CANCELLED'
          ? OrderStatus.CANCELLED
          : dto.result === 'REFUNDED'
            ? OrderStatus.REFUNDED
            : await this.resolveRestoreTarget(tx, row.orderId);
      const from = order.status as OrderStatus;
      this.assertTransition(from, to, restorePrevious);

      const handledAt = new Date();
      // 条件更新作为幂等/并发保护：只有仍处于未关闭状态的售后单才能被本次关闭
      const claimed = await tx.aftersale.updateMany({
        where: { id, status: { in: ['OPEN', 'HANDLING'] } },
        data: {
          status: 'CLOSED',
          result: dto.result,
          handlerNote: dto.handlerNote,
          refundAmount: isRefund ? refundAmount : row.refundAmount,
          handledAt,
          handledBy: operator,
        },
      });
      if (claimed.count !== 1) {
        throw new BadRequestException('售后单已关闭或状态已变更，请刷新后重试');
      }

      if (isRefund) {
        const totalRefund = round2((order.refundAmount ?? 0) + refundAmount!);
        if (toCents(totalRefund) > toCents(round2(order.quoteAmount))) {
          throw new BadRequestException(
            `累计退款不能超过订单报价 ¥${order.quoteAmount.toFixed(2)}，当前剩余可退金额 ¥${Math.max(
              round2(order.quoteAmount - (order.refundAmount ?? 0)),
              0,
            ).toFixed(2)}`,
          );
        }
        await tx.salesOrder.update({
          where: { id: row.orderId },
          data: {
            refundType: dto.result === 'REFUNDED' ? 'FULL' : 'PARTIAL',
            refundAmount: totalRefund,
            refundedAt: handledAt,
          },
        });
      }

      await this.transitionTx(
        tx,
        order,
        to,
        'AFTERSALE_CLOSE',
        operator,
        `售后 ${row.aftersaleNo} 关闭：${RESULT_LABEL[dto.result] ?? dto.result}${
          isRefund ? ` ¥${refundAmount}` : ''
        }${dto.handlerNote ? `（${dto.handlerNote}）` : ''}`,
        restorePrevious,
      );
    });
    return this.detail(id);
  }

  /** 删除未关闭售后单并回滚订单状态 */
  async remove(id: number, operator?: string) {
    return this.runInTransaction(async (tx) => {
      const row = await tx.aftersale.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('售后单不存在');
      if (row.status === 'CLOSED') {
        throw new BadRequestException('已关闭的售后单不可删除，请保留作追溯');
      }
      const order = await tx.salesOrder.findUnique({ where: { id: row.orderId } });
      if (!order) throw new NotFoundException('订单不存在');

      // 先按开单前真实状态确定恢复目标，再在事务内删除售后单并原样回滚订单
      const to =
        order.status === OrderStatus.AFTER_SALE
          ? await this.resolveRestoreTarget(tx, row.orderId)
          : null;
      if (to) {
        const from = order.status as OrderStatus;
        this.assertTransition(from, to, true);
      }
      const deleted = await tx.aftersale.deleteMany({
        where: { id, status: { in: ['OPEN', 'HANDLING'] } },
      });
      if (deleted.count !== 1) {
        throw new BadRequestException('售后单已关闭或状态已变更，请刷新后重试');
      }

      if (to) {
        await this.transitionTx(
          tx,
          order,
          to,
          'AFTERSALE_DELETE',
          operator,
          `删除售后单 ${row.aftersaleNo}`,
          true,
        );
      } else {
        await tx.orderLog.create({
          data: {
            orderId: row.orderId,
            toStatus: order.status,
            action: 'AFTERSALE_DELETE',
            operator,
            note: `删除售后单 ${row.aftersaleNo}`,
          },
        });
      }
      return { id, deleted: true };
    });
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

  /** 将整个售后写流程收敛到同一事务；SQLite 写冲突时有限重试（重试后会重新读取并校验状态） */
  private async runInTransaction<T>(
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    const maxAttempts = 5;
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.prisma.$transaction(fn);
      } catch (error) {
        if (!isRetryableTransactionError(error)) throw error;
        if (attempt >= maxAttempts) {
          throw new BadRequestException('售后单状态已变更或操作冲突，请刷新后重试');
        }
        await new Promise((resolve) => setTimeout(resolve, attempt * 20));
      }
    }
  }

  /** 事务内状态流转：canTransition 校验 + 更新订单状态 + 写 OrderLog 同事务完成 */
  private async transitionTx(
    tx: Prisma.TransactionClient,
    order: { id: number; status: string },
    to: OrderStatus,
    action: string,
    operator?: string,
    note?: string,
    rollback = false,
  ) {
    const from = order.status as OrderStatus;
    this.assertTransition(from, to, rollback);
    return tx.salesOrder.update({
      where: { id: order.id },
      data: {
        status: to,
        logs: {
          create: { fromStatus: from, toStatus: to, action, operator, note },
        },
      },
    });
  }

  /** 正常流转查全局状态表；仅售后回滚允许 AFTER_SALE 原样退回开单前记录的可售后状态 */
  private assertTransition(from: OrderStatus, to: OrderStatus, rollback = false) {
    const allowed =
      canTransition(from, to) ||
      (rollback && from === OrderStatus.AFTER_SALE && isRestorablePreviousStatus(to));
    if (!allowed) {
      throw new BadRequestException(
        `不允许从「${ORDER_STATUS_LABEL[from]}」流转到「${ORDER_STATUS_LABEL[to]}」`,
      );
    }
  }

  /** 最近一次带 fromStatus 的开售后日志，即本轮售后开单前的真实订单状态 */
  private async latestOpenFromStatus(
    tx: Prisma.TransactionClient,
    orderId: number,
  ): Promise<string | null> {
    const opened = await tx.orderLog.findFirst({
      where: {
        orderId,
        action: 'AFTERSALE_OPEN',
        fromStatus: { not: null },
      },
      orderBy: { id: 'desc' },
      select: { fromStatus: true },
    });
    return opened?.fromStatus ?? null;
  }

  /** 关闭/删除未关闭售后单时的订单恢复目标：开单日志记录的真实前态；缺失日志时才做保守推断 */
  private async resolveRestoreTarget(
    tx: Prisma.TransactionClient,
    orderId: number,
  ): Promise<OrderStatus> {
    const previous = await this.latestOpenFromStatus(tx, orderId);
    if (isRestorablePreviousStatus(previous)) return previous;

    // 兼容缺失 fromStatus 的历史日志：只认最近一次整单撤回之后的 SHIP 日志；
    // 撤回保留的历史 SHIP 一律不计入“已发货”，再以仍有效的对客物流兜底。
    const lastUnship = await tx.orderLog.findFirst({
      where: { orderId, action: 'UNSHIP' },
      orderBy: { id: 'desc' },
      select: { id: true },
    });
    const validShip = await tx.orderLog.findFirst({
      where: {
        orderId,
        action: 'SHIP',
        ...(lastUnship ? { id: { gt: lastUnship.id } } : {}),
      },
      select: { id: true },
    });
    if (validShip) return OrderStatus.RECEIVED;
    if (lastUnship) return OrderStatus.STALL_PREPARING;

    const activeOutbound = await tx.logisticsLeg.findFirst({
      where: { orderId, legType: 'outbound', status: { not: 'CANCELLED' } },
      select: { id: true },
    });
    return activeOutbound ? OrderStatus.RECEIVED : OrderStatus.STALL_PREPARING;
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
