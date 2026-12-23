import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { OrderFlowService } from '../shared/order-state/order-flow.service.js';
import {
  ORDER_STATUS_LABEL,
  OrderStatus,
  canTransition,
} from '../shared/order-state/order-status.js';
import {
  ListShipmentsDto,
  MarkExceptionDto,
  MarkReceivedDto,
  ShipOrderDto,
  UpdateShipmentDto,
} from './dto/shipment.dto.js';

const SHIP_STAGES: OrderStatus[] = [
  OrderStatus.QC_PASSED,
  OrderStatus.PARTIALLY_SHIPPED,
  OrderStatus.SHIPPED,
  OrderStatus.RECEIVED,
  OrderStatus.LOGISTICS_EXCEPTION,
];

/**
 * 未发货桶：档口已报 / 已到货待检 / 质检通过待发货 / 质检未过待处理 / 部分发货（还有款没发）
 * （按货源地等筛「未发货单」、或按款式倒查时只看这一桶）
 */
const UNSHIPPED: OrderStatus[] = [
  OrderStatus.STALL_PREPARING,
  OrderStatus.ARRIVED,
  OrderStatus.QC_PASSED,
  OrderStatus.QC_FAILED,
  OrderStatus.PARTIALLY_SHIPPED,
];

/** 可发起对客发货的前置状态：备货中即可发（到货/质检已下线，部分发货可继续补发） */
const SHIPPABLE: OrderStatus[] = [
  OrderStatus.STALL_PREPARING,
  OrderStatus.ARRIVED,
  OrderStatus.QC_PASSED,
  OrderStatus.PARTIALLY_SHIPPED,
];

const LEG_STATUS_LABEL: Record<string, string> = {
  SHIPPED: '已揽收',
  IN_TRANSIT: '运输中',
  RECEIVED: '已签收',
  EXCEPTION: '异常',
  CANCELLED: '已作废',
};

@Injectable()
export class ShipmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flow: OrderFlowService,
  ) {}

  /** 已发货未签收且距交寄超阈值（系统参数 stallThresholdHours，默认 48h）→ 停滞标红 */
  private async stallThresholdHours(): Promise<number> {
    const row = await this.prisma.setting.findUnique({
      where: { key: 'stallThresholdHours' },
    });
    return Number(row?.value ?? 48);
  }

  /**
   * 发货主视图：未发货 / 已发货 / 已签收 / 物流异常一张表
   * 支持按款式倒查（style，到货拆包核验场景）、按货源地/分类/材质筛未发货单
   */
  async workbench(query: ListShipmentsDto) {
    const productFilter = !!(
      query.sourcePlace ||
      query.category ||
      query.material
    );
    const style = query.style?.trim();
    const where: Record<string, unknown> = {
      // 按款倒查只见待处理单；带商品筛选只看未发货桶；默认全生命周期
      status: query.stage
        ? query.stage
        : style || productFilter
          ? { in: UNSHIPPED }
          : { in: [...SHIP_STAGES, ...UNSHIPPED] },
    };
    const andClauses: Array<Record<string, unknown>> = [];
    if (query.q) {
      andClauses.push({
        OR: [
          { orderNo: { contains: query.q } },
          { productName: { contains: query.q } },
          // 多款订单：第二款以后只在明细里，必须查 items
          { items: { some: { productName: { contains: query.q } } } },
          { receiverName: { contains: query.q } },
          { receiverPhone: { contains: query.q } },
          {
            logisticsLegs: {
              some: { trackingNo: { contains: query.q }, legType: 'outbound' },
            },
          },
        ],
      });
    }
    if (style) {
      andClauses.push({
        OR: [
          { items: { some: { productName: { contains: style } } } },
          // 兼容没有明细的历史订单
          { productName: { contains: style } },
        ],
      });
    }
    if (productFilter) {
      const products = await this.prisma.product.findMany({
        where: {
          ...(query.sourcePlace ? { sourcePlace: query.sourcePlace } : {}),
          ...(query.category ? { category: query.category } : {}),
          ...(query.material ? { material: query.material } : {}),
          status: { not: 'deleted' },
        },
        select: { id: true },
      });
      const ids = products.map((p) => p.id);
      if (!ids.length)
        return {
          total: 0,
          page: query.page ?? 1,
          pageSize: Math.min(query.pageSize ?? 50, 200),
          items: [],
        };
      andClauses.push({
        OR: [
          { items: { some: { productId: { in: ids } } } },
          { productId: { in: ids } },
        ],
      });
    }
    if (andClauses.length) where.AND = andClauses;
    const page = query.page ?? 1;
    const pageSize = Math.min(query.pageSize ?? 50, 200);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.salesOrder.count({ where }),
      this.prisma.salesOrder.findMany({
        where,
        // 按款倒查按下单时间正序（到货拆包按先进先出处理），其余按最近更新
        orderBy: style ? { orderedAt: 'asc' } : { updatedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          items: { orderBy: { sortOrder: 'asc' } },
          logisticsLegs: {
            where: { legType: 'outbound', status: { not: 'CANCELLED' } },
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
      }),
    ]);
    const thr = await this.stallThresholdHours();
    return {
      total,
      page,
      pageSize,
      items: rows.map((row) => this.toItem(row, thr)),
    };
  }

  /**
   * 发货核验：按款式查询下单信息
   * 到货拆包后输入款式 → 列出该款式全部订单（按下单时间排序）
   *
   * 款式必须查明细 items：多款订单主表只存首款快照，第二款起只在 items 里。
   */
  async byStyle(productName: string) {
    const rows = await this.prisma.salesOrder.findMany({
      where: {
        status: {
          in: [
            OrderStatus.ARRIVED,
            OrderStatus.QC_PASSED,
            OrderStatus.QC_FAILED,
            OrderStatus.STALL_PREPARING,
            OrderStatus.PARTIALLY_SHIPPED,
          ],
        },
        OR: [
          { items: { some: { productName: { contains: productName } } } },
          // 兼容没有明细的历史订单
          { productName: { contains: productName } },
        ],
      },
      orderBy: { orderedAt: 'asc' },
      include: {
        items: { orderBy: { sortOrder: 'asc' } },
        logisticsLegs: {
          where: { legType: 'outbound', status: { not: 'CANCELLED' } },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });
    const thr = await this.stallThresholdHours();
    return {
      total: rows.length,
      productName,
      items: rows.map((row) => {
        const base = this.toItem(row, thr);
        return {
          ...base,
          orderedAt: (row as { orderedAt: Date }).orderedAt,
          // 该单里命中本次查询的款式（多款订单可能命中多行）
          matchedItems: base.items.filter((it) =>
            it.productName.includes(productName),
          ),
        };
      }),
    };
  }

  /** 可选款式名（用于核验页下拉）：按明细款名聚合，多款订单的每一款都出现 */
  async styleOptions() {
    const rows = await this.prisma.salesOrderItem.findMany({
      where: {
        order: {
          status: {
            in: [
              OrderStatus.ARRIVED,
              OrderStatus.QC_PASSED,
              OrderStatus.QC_FAILED,
              OrderStatus.STALL_PREPARING,
              OrderStatus.PARTIALLY_SHIPPED,
            ],
          },
        },
      },
      select: { productName: true, orderId: true },
    });
    // 同一款在一单里可能有多个尺码，按「款名 → 订单集合」去重计数
    const ordersByStyle = new Map<string, Set<number>>();
    for (const r of rows) {
      if (!ordersByStyle.has(r.productName))
        ordersByStyle.set(r.productName, new Set());
      ordersByStyle.get(r.productName)!.add(r.orderId);
    }
    return Array.from(ordersByStyle.entries())
      .map(([productName, orders]) => ({ productName, count: orders.size }))
      .sort((a, b) => a.productName.localeCompare(b.productName, 'zh'));
  }

  async detail(orderId: number) {
    const row = await this.prisma.salesOrder.findUnique({
      where: { id: orderId },
      include: {
        items: { orderBy: { sortOrder: 'asc' } },
        logisticsLegs: {
          where: { legType: 'outbound', status: { not: 'CANCELLED' } },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });
    if (!row) throw new NotFoundException('订单不存在');
    return this.toItem(row, await this.stallThresholdHours());
  }

  /**
   * S5 对客发货：已报（档口备货中）/ 已到货待检 / 质检通过待发货 / 部分发货
   * → 已发货 / 部分发货
   * 多款订单可只勾部分款式先发，未发完的留「部分发货」可继续补发
   * 发货不再要求检查单（界面也不录快递公司/运单号/运费/面单照片）
   */
  async ship(orderId: number, dto: ShipOrderDto, operator?: string) {
    const order = await this.flow.mustGetOrder(orderId);
    if (!SHIPPABLE.includes(order.status as OrderStatus)) {
      throw new BadRequestException(
        '仅「档口备货中 / 部分发货」的订单可对客发货',
      );
    }

    const remainingOf = (l: { quantity: number; shippedQty: number }) =>
      Math.max(0, l.quantity - l.shippedQty);

    const receiverSnapshot = JSON.stringify({
      name: order.receiverName,
      phone: order.receiverPhone,
      province: order.province,
      city: order.city,
      district: order.district,
      address: order.address,
    });
    const checklist = JSON.stringify(dto.checklist);
    const shippedAt = dto.shippedAt ?? new Date();

    await this.prisma.$transaction(
      async (tx) => {
        const current = await tx.salesOrder.findUnique({ where: { id: orderId } });
        if (!current) throw new NotFoundException('订单不存在');
        if (!SHIPPABLE.includes(current.status as OrderStatus)) {
          throw new BadRequestException(
            '仅「档口备货中 / 部分发货」的订单可对客发货',
          );
        }
        let lines = await tx.salesOrderItem.findMany({
          where: { orderId },
          orderBy: { sortOrder: 'asc' },
        });
        // CSV/历史无明细订单：首次发货时按主表快照物化一条真实明细，后续发货走正常明细逻辑
        if (!lines.length) {
          const materialized = await this.materializeLegacyItem(tx, order);
          lines = [materialized];
        }
        // 本次要发的明细行：不传 items = 把剩余未发的一次发完（缺货退款的款不发）
        const plan = dto.items?.length
          ? dto.items
          : lines
              .filter((l) => !l.refundedAt && remainingOf(l) > 0)
              .map((l) => ({ itemId: l.id, quantity: remainingOf(l) }));

        // 兜底：到货/质检已下线，这里只挡已退款、重复勾选、越界数量与无货可发
        const seen = new Set<number>();
        const updates: Array<{ id: number; quantity: number }> = [];
        let total = 0;
        for (const p of plan) {
          // 无明细旧单前端曾用合成 itemId:0 占位；订单仅有唯一明细时映射为该行
          const resolvedId =
            p.itemId === 0 && lines.length === 1 ? lines[0].id : p.itemId;
          const line = lines.find((l) => l.id === resolvedId);
          if (!line) {
            throw new BadRequestException(`明细行 ${p.itemId} 不属于该订单`);
          }
          if (line.refundedAt) {
            throw new BadRequestException(
              `「${line.productName} ${line.color}/${line.size}」缺货已退款，不再发货`,
            );
          }
          if (seen.has(resolvedId)) {
            throw new BadRequestException(
              `「${line.productName} ${line.color}/${line.size}」重复勾选，请合并数量`,
            );
          }
          seen.add(resolvedId);
          const rest = remainingOf(line);
          if (!Number.isInteger(p.quantity) || p.quantity < 1) {
            throw new BadRequestException(
              `「${line.productName} ${line.color}/${line.size}」发货数量须为 1..${rest} 件`,
            );
          }
          if (p.quantity > rest) {
            throw new BadRequestException(
              `「${line.productName} ${line.color}/${line.size}」最多还能发 ${rest} 件`,
            );
          }
          updates.push({ id: line.id, quantity: p.quantity });
          total += p.quantity;
        }
        if (!total) {
          throw new BadRequestException('没有可发货的款式（该单已全部发完）');
        }
        for (const u of updates) {
          await tx.salesOrderItem.update({
            where: { id: u.id },
            data: { shippedQty: { increment: u.quantity } },
          });
        }
        // 明细此时已物化并累加完本次件数，是重算报价的唯一事实源
        const after = await tx.salesOrderItem.findMany({ where: { orderId } });

        // 发货入口也允许改运费：运费变了报价必须按「明细合计 + 新运费」同步重算
        if (dto.freight !== undefined) {
          const goods = after.reduce(
            (sum, l) => sum + l.dropshipPrice * l.quantity,
            0,
          );
          await tx.salesOrder.update({
            where: { id: orderId },
            data: {
              freight: dto.freight,
              quoteAmount: Number((goods + dto.freight).toFixed(2)),
            },
          });
        }

        // 同单只保留一条有效出港物流：多次部分发货沿用同一条，交寄时间取最后一次
        const active = await tx.logisticsLeg.findFirst({
          where: { orderId, legType: 'outbound', status: { not: 'CANCELLED' } },
          orderBy: { createdAt: 'desc' },
        });
        if (active) {
          await tx.logisticsLeg.update({
            where: { id: active.id },
            data: {
              expressCompany: dto.expressCompany ?? active.expressCompany,
              trackingNo: dto.trackingNo ?? active.trackingNo,
              labelPhoto: dto.labelPhoto ?? active.labelPhoto,
              note: dto.note ?? active.note,
              shippedAt,
              receivedAt: null,
              status: 'SHIPPED',
              notified: false,
            },
          });
        } else {
          await tx.logisticsLeg.create({
            data: {
              orderId,
              legType: 'outbound',
              expressCompany: dto.expressCompany,
              trackingNo: dto.trackingNo,
              shippedAt,
              status: 'SHIPPED',
              labelPhoto: dto.labelPhoto,
              note: dto.note,
              receiverSnapshot,
              checklist,
              notified: false,
            },
          });
        }

        // 缺货已退款的款不算“待发”，避免订单永远停在部分发货
        const effective = after.filter((l) => !l.refundedAt);
        const allShipped =
          effective.length > 0 &&
          effective.every((l) => l.shippedQty >= l.quantity);
        const to = allShipped
          ? OrderStatus.SHIPPED
          : OrderStatus.PARTIALLY_SHIPPED;
        const note = allShipped
          ? `对客发货：共 ${total} 件`
          : `部分发货：本次 ${total} 件，剩余 ${effective.reduce(
              (s, l) => s + remainingOf(l),
              0,
            )} 件未发`;

        if (current.status === to) {
          await tx.orderLog.create({
            data: {
              orderId,
              toStatus: current.status,
              action: 'SHIP',
              operator,
              note,
            },
          });
        } else {
          if (!canTransition(current.status as OrderStatus, to)) {
            throw new BadRequestException(
              `不允许从「${ORDER_STATUS_LABEL[current.status as OrderStatus]}」流转到「${ORDER_STATUS_LABEL[to]}」`,
            );
          }
          await tx.salesOrder.update({
            where: { id: orderId },
            data: {
              status: to,
              logs: {
                create: {
                  fromStatus: current.status,
                  toStatus: to,
                  action: 'SHIP',
                  operator,
                  note,
                },
              },
            },
          });
        }
      },
      { timeout: 20000 },
    );

    return this.detail(orderId);
  }

  /**
   * 为无明细旧单/CSV 单物化一条明细（必须在发货事务内调用）：
   * 款色码数量与代发价取主表快照，成本优先按主表 productId、否则按款名查商品档案，
   * 未匹配档案时成本为 0 且不关联商品；shippedQty 从 0 开始。
   */
  private async materializeLegacyItem(
    tx: Prisma.TransactionClient,
    order: {
      id: number;
      productId: number | null;
      productName: string;
      color: string;
      size: string;
      quantity: number;
      dropshipPrice: number;
    },
  ) {
    if (!Number.isInteger(order.quantity) || order.quantity < 1) {
      throw new BadRequestException('旧订单数量异常，无法生成发货明细');
    }
    let product = null;
    if (order.productId) {
      product = await tx.product.findUnique({
        where: { id: order.productId },
      });
    }
    if (!product && order.productName) {
      product = await tx.product.findUnique({
        where: { name: order.productName },
      });
    }
    return tx.salesOrderItem.create({
      data: {
        orderId: order.id,
        productId: product?.id ?? null,
        productName: order.productName,
        color: order.color,
        size: order.size,
        quantity: order.quantity,
        shippedQty: 0,
        dropshipPrice: order.dropshipPrice,
        costPrice: product?.costPrice ?? 0,
        sortOrder: 0,
      },
    });
  }

  /** 已把运单通知客户 */
  async markNotified(orderId: number, operator?: string) {
    const leg = await this.mustGetOutbound(orderId);
    await this.prisma.logisticsLeg.update({
      where: { id: leg.id },
      data: { notified: true },
    });
    await this.flow.logOnly(
      orderId,
      'NOTIFY_CUSTOMER',
      operator,
      '已通知客户运单',
    );
    return this.detail(orderId);
  }

  /** 签收：已发货 / 物流异常 → 已签收 */
  async markReceived(orderId: number, dto: MarkReceivedDto, operator?: string) {
    const order = await this.flow.mustGetOrder(orderId);
    if (
      order.status !== OrderStatus.SHIPPED &&
      order.status !== OrderStatus.LOGISTICS_EXCEPTION
    ) {
      throw new BadRequestException('仅「已发货 / 物流异常」的订单可确认签收');
    }
    const leg = await this.mustGetOutbound(orderId);
    const receivedAt = dto.receivedAt ?? new Date();
    await this.prisma.logisticsLeg.update({
      where: { id: leg.id },
      data: { receivedAt, status: 'RECEIVED' },
    });
    await this.flow.transition(
      orderId,
      OrderStatus.RECEIVED,
      'RECEIVE',
      operator,
      dto.note ?? '客户已签收',
    );
    return this.detail(orderId);
  }

  /** 物流异常 */
  async markException(
    orderId: number,
    dto: MarkExceptionDto,
    operator?: string,
  ) {
    const order = await this.flow.mustGetOrder(orderId);
    if (order.status !== OrderStatus.SHIPPED) {
      throw new BadRequestException('仅「已发货」的订单可标记物流异常');
    }
    const leg = await this.mustGetOutbound(orderId);
    await this.prisma.logisticsLeg.update({
      where: { id: leg.id },
      data: {
        status: 'EXCEPTION',
        note: `${EXCEPTION_LABEL[dto.reason] ?? dto.reason}${dto.note ? `：${dto.note}` : ''}`,
      },
    });
    await this.flow.transition(
      orderId,
      OrderStatus.LOGISTICS_EXCEPTION,
      'LOGISTICS_EXCEPTION',
      operator,
      `物流异常：${EXCEPTION_LABEL[dto.reason] ?? dto.reason}${dto.note ? `（${dto.note}）` : ''}`,
    );
    return this.detail(orderId);
  }

  /** 补录/修正运单信息（签收前） */
  async updateShipment(
    orderId: number,
    dto: UpdateShipmentDto,
    operator?: string,
  ) {
    const order = await this.flow.mustGetOrder(orderId);
    if (order.status === OrderStatus.RECEIVED) {
      throw new BadRequestException('已签收后运单信息不可修改');
    }
    const leg = await this.mustGetOutbound(orderId);
    const updated = await this.prisma.logisticsLeg.update({
      where: { id: leg.id },
      data: {
        expressCompany: dto.expressCompany ?? leg.expressCompany,
        trackingNo: dto.trackingNo ?? leg.trackingNo,
        labelPhoto: dto.labelPhoto ?? leg.labelPhoto,
        note: dto.note ?? leg.note,
      },
    });
    await this.flow.logOnly(
      orderId,
      'SHIPMENT_UPDATE',
      operator,
      `修改运单：${updated.expressCompany ?? ''} ${updated.trackingNo ?? ''}`.trim(),
    );
    return this.detail(orderId);
  }

  /**
   * 撤回发货：作废出港物流并把已发件数清零，订单退回发货前状态
   * 仅限尚未签收；用于打错单/发错前纠正（部分发货也整批撤回）
   */
  async unship(orderId: number, operator?: string, note?: string) {
    const order = await this.flow.mustGetOrder(orderId);
    if (
      order.status !== OrderStatus.SHIPPED &&
      order.status !== OrderStatus.LOGISTICS_EXCEPTION &&
      order.status !== OrderStatus.PARTIALLY_SHIPPED
    ) {
      throw new BadRequestException(
        '仅「已发货 / 部分发货 / 物流异常」可撤回发货',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      const current = await tx.salesOrder.findUnique({ where: { id: orderId } });
      if (!current) throw new NotFoundException('订单不存在');
      const leg = await tx.logisticsLeg.findFirst({
        where: { orderId, legType: 'outbound', status: { not: 'CANCELLED' } },
        orderBy: { createdAt: 'desc' },
      });
      if (!leg) throw new NotFoundException('未找到对客发货物流记录');
      if (leg.receivedAt) {
        throw new BadRequestException('已签收的订单不可撤回发货');
      }
      await tx.logisticsLeg.update({
        where: { id: leg.id },
        data: { status: 'CANCELLED' },
      });
      // 整单撤回：已发件数清零，回到「一件都没发」
      await tx.salesOrderItem.updateMany({
        where: { orderId },
        data: { shippedQty: 0 },
      });
      // 回退到本批发货前的状态（取上一次撤回之后的第一条发货日志）
      const lastUnship = await tx.orderLog.findFirst({
        where: { orderId, action: 'UNSHIP' },
        orderBy: { id: 'desc' },
        select: { id: true },
      });
      const firstShip = await tx.orderLog.findFirst({
        where: {
          orderId,
          action: 'SHIP',
          ...(lastUnship ? { id: { gt: lastUnship.id } } : {}),
        },
        orderBy: { id: 'asc' },
        select: { fromStatus: true },
      });
      const from = firstShip?.fromStatus as OrderStatus | undefined;
      const backTo =
        from && from !== OrderStatus.PARTIALLY_SHIPPED && SHIPPABLE.includes(from)
          ? from
          : OrderStatus.STALL_PREPARING;
      if (!canTransition(current.status as OrderStatus, backTo)) {
        throw new BadRequestException(
          `不允许从「${ORDER_STATUS_LABEL[current.status as OrderStatus]}」流转到「${ORDER_STATUS_LABEL[backTo]}」`,
        );
      }
      await tx.salesOrder.update({
        where: { id: orderId },
        data: {
          status: backTo,
          logs: {
            create: {
              fromStatus: current.status,
              toStatus: backTo,
              action: 'UNSHIP',
              operator,
              note: note ?? '撤回发货，退回档口备货中（已发件数清零）',
            },
          },
        },
      });
    });
    return this.detail(orderId);
  }

  private async mustGetOutbound(orderId: number) {
    const leg = await this.prisma.logisticsLeg.findFirst({
      where: { orderId, legType: 'outbound', status: { not: 'CANCELLED' } },
      orderBy: { createdAt: 'desc' },
    });
    if (!leg) throw new NotFoundException('未找到对客发货物流记录');
    return leg;
  }

  private toItem(
    row: {
      id: number;
      orderNo: string;
      status: string;
      productId?: number | null;
      productName: string;
      color: string;
      size: string;
      quantity: number;
      dropshipPrice: number;
      quoteAmount: number;
      wechatName: string | null;
      receiverName: string;
      receiverPhone: string;
      province: string;
      city: string;
      district: string;
      address: string;
      orderedAt: Date;
      updatedAt: Date;
      items?: Array<{
        id: number;
        productId: number | null;
        productName: string;
        color: string;
        size: string;
        quantity: number;
        shippedQty: number;
        arrivedAt?: Date | null;
        shortageAt?: Date | null;
        refundedAt?: Date | null;
        refundAmount?: number | null;
        dropshipPrice: number;
      }>;
      logisticsLegs: Array<{
        id: number;
        expressCompany: string | null;
        trackingNo: string | null;
        shippedAt: Date | null;
        receivedAt: Date | null;
        status: string;
        labelPhoto: string | null;
        notified: boolean;
        receiverSnapshot: string | null;
        checklist: string | null;
        note: string | null;
      }>;
    },
    stallHours = 48,
  ) {
    const leg = row.logisticsLegs[0] ?? null;
    let checklist: Record<string, boolean> | null = null;
    if (leg?.checklist) {
      try {
        checklist = JSON.parse(leg.checklist);
      } catch {
        checklist = null;
      }
    }
    // 多款订单：真实款式清单在明细里；老单没有明细时退回主表首款快照
    const rawItems = row.items ?? [];
    const items = rawItems.length
      ? rawItems.map((it) => ({
          id: it.id,
          productId: it.productId,
          productName: it.productName,
          color: it.color,
          size: it.size,
          quantity: it.quantity,
          /** 已发件数 / 剩余未发（部分发货逐款累加；缺货退款的款剩余为 0） */
          shippedQty: Math.min(it.shippedQty ?? 0, it.quantity),
          remaining: it.refundedAt
            ? 0
            : Math.max(0, it.quantity - (it.shippedQty ?? 0)),
          /** 到货确认已下线：一律视为可发（字段保留兼容老数据） */
          arrivedAt: it.arrivedAt ?? null,
          arrived: true,
          /** 缺货 / 缺货已退款结清 */
          shortage: it.shortageAt != null,
          refunded: it.refundedAt != null,
          refundAmount: it.refundAmount ?? null,
          dropshipPrice: it.dropshipPrice,
        }))
      : [
          {
            id: 0,
            productId: row.productId ?? null,
            productName: row.productName,
            color: row.color,
            size: row.size,
            quantity: row.quantity,
            shippedQty: SHIP_STAGES.includes(row.status as OrderStatus)
              ? row.quantity
              : 0,
            remaining: SHIP_STAGES.includes(row.status as OrderStatus)
              ? 0
              : row.quantity,
            dropshipPrice: row.dropshipPrice,
          },
        ];
    const shippedQuantity = items.reduce((s, i) => s + i.shippedQty, 0);
    const totalQuantity = items.reduce((s, i) => s + i.quantity, 0);
    return {
      id: row.id,
      orderNo: row.orderNo,
      status: row.status,
      statusLabel: ORDER_STATUS_LABEL[row.status as OrderStatus] ?? row.status,
      productName: row.productName,
      color: row.color,
      size: row.size,
      quantity: row.quantity,
      /** 款式清单（多款订单全部列出，色码数量以明细为准） */
      items,
      /** 款数 / 总件数（跨款汇总） */
      itemCount: new Set(items.map((i) => i.productName)).size,
      totalQuantity,
      /** 已发件数 / 未发件数（部分发货进度） */
      shippedQuantity,
      remainingQuantity: Math.max(0, totalQuantity - shippedQuantity),
      dropshipPrice: row.dropshipPrice,
      quoteAmount: row.quoteAmount,
      wechatName: row.wechatName,
      receiverName: row.receiverName,
      receiverPhone: row.receiverPhone,
      province: row.province,
      city: row.city,
      district: row.district,
      address: row.address,
      fullAddress: `${row.province}${row.city}${row.district}${row.address}`,
      /** 下单时间：按款倒查时按下单先后处理，前端要展示 */
      orderedAt: row.orderedAt,
      updatedAt: row.updatedAt,
      /** 已发货未签收且距交寄超阈值 → 停滞标红 */
      stalled:
        !!leg?.shippedAt &&
        !leg.receivedAt &&
        Date.now() - leg.shippedAt.getTime() > stallHours * 36e5,
      outbound: leg
        ? {
            id: leg.id,
            expressCompany: leg.expressCompany,
            trackingNo: leg.trackingNo,
            shippedAt: leg.shippedAt,
            receivedAt: leg.receivedAt,
            status: leg.status,
            statusLabel: LEG_STATUS_LABEL[leg.status] ?? leg.status,
            labelPhoto: leg.labelPhoto,
            notified: leg.notified,
            note: leg.note,
          }
        : null,
      shipChecklist: checklist,
    };
  }
}

const EXCEPTION_LABEL: Record<string, string> = {
  DELAY: '物流停滞',
  LOST: '包裹丢失',
  DAMAGED: '包裹破损',
  RETURNED: '退回',
  WRONG_ADDR: '地址有误',
  OTHER: '其他',
};
