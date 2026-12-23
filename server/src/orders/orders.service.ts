import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  ORDER_STATUS_LABEL,
  OrderStatus,
  canTransition,
} from '../shared/order-state/order-status.js';
import { NumberingService } from '../shared/numbering/numbering.service.js';
import { CreateOrderDto } from './dto/create-order.dto.js';
import { ListOrdersDto } from './dto/list-orders.dto.js';
import { OrderStatsDto } from './dto/order-stats.dto.js';
import { UpdateOrderDto } from './dto/update-order.dto.js';

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly numbering: NumberingService,
  ) {}

  /** 代购报价 = Σ(代发价 × 数量) + 邮费；多款按明细累加 */
  private calcQuote(
    items: { dropshipPrice: number; quantity: number }[],
    freight: number,
  ) {
    const goods = items.reduce(
      (sum, i) => sum + i.dropshipPrice * i.quantity,
      0,
    );
    return Number((goods + freight).toFixed(2));
  }

  /** S0 建单：一张订单含 N 条款式，主表保留首款作兼容快照，明细表存全部 */
  async create(dto: CreateOrderDto, operator?: string) {
    const freight = dto.freight ?? 0;
    // 未传 items 时按旧版单款式构造，保持向后兼容
    const items = dto.items?.length
      ? dto.items
      : [
          {
            productId: dto.productId,
            productName: dto.productName,
            color: dto.color,
            size: dto.size,
            quantity: dto.quantity,
            dropshipPrice: dto.dropshipPrice,
          },
        ];
    const first = items[0];
    const quoteAmount = this.calcQuote(items, freight);

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const order = await this.createOrderInTransaction(
          dto,
          items,
          first,
          freight,
          quoteAmount,
          operator,
        );
        return this.decorate(order);
      } catch (error) {
        // 并发建单时两个请求可能取到同一单号；仅对 orderNo 唯一冲突重试
        if (this.isOrderNoCollision(error) && attempt < 3) continue;
        throw error;
      }
    }
    throw new BadRequestException('建单失败，请重试');
  }

  private async createOrderInTransaction(
    dto: CreateOrderDto,
    items: Array<{
      productId?: number;
      productName: string;
      color: string;
      size: string;
      quantity: number;
      dropshipPrice: number;
    }>,
    first: {
      productId?: number;
      productName: string;
      color: string;
      size: string;
      quantity: number;
      dropshipPrice: number;
    },
    freight: number,
    quoteAmount: number,
    operator?: string,
  ) {
    return this.prisma.$transaction(
      async (tx) => {
        const orderNo = await this.numbering.nextOrderNo(new Date(), tx);

        // 每款查成本价做快照（报单环节已取消，成本直接落在明细上供报表毛利用）
        // 优先按 productId 定位；手打款名时按款名兜底匹配商品档案
        const enriched = await Promise.all(
          items.map(async (item) => {
            let product = item.productId
              ? await tx.product.findUnique({
                  where: { id: item.productId },
                })
              : null;
            if (item.productId && !product) {
              throw new BadRequestException(
                `商品 id=${item.productId} 不存在，请重新选择款式`,
              );
            }
            if (!product && item.productName) {
              product = await tx.product.findUnique({
                where: { name: item.productName },
              });
            }
            return { item, product };
          }),
        );

        const created = await tx.salesOrder.create({
          data: {
            orderNo,
            // 建单即备货：不再设「待确认」中间态，省去一次确认点击，可直接进发货工作台
            status: OrderStatus.STALL_PREPARING,
            // 主表兼容快照 = 首款
            productId: first.productId,
            productName: first.productName,
            color: first.color,
            size: first.size,
            quantity: first.quantity,
            dropshipPrice: first.dropshipPrice,
            customerId: dto.customerId,
            freight,
            quoteAmount,
            wechatName: dto.wechatName,
            wechatNote: dto.wechatNote,
            receiverName: dto.receiverName,
            receiverPhone: dto.receiverPhone,
            province: dto.province,
            city: dto.city,
            district: dto.district,
            address: dto.address,
            customerRemark: dto.customerRemark,
            buyerNote: dto.buyerNote,
            confirmScreenshot: dto.confirmScreenshot,
            logs: {
              create: {
                toStatus: OrderStatus.STALL_PREPARING,
                action: 'CREATE',
                operator,
              },
            },
            items: {
              create: enriched.map(({ item, product }, idx) => ({
                productId: item.productId,
                productName: item.productName,
                color: item.color,
                size: item.size,
                quantity: item.quantity,
                dropshipPrice: item.dropshipPrice,
                costPrice: product?.costPrice ?? 0,
                sortOrder: idx,
              })),
            },
          },
          include: {
            items: true,
          },
        });
        // 客户同步放进同一事务：失败时订单一起回滚，避免"订单已建但接口 500"
        await this.syncCustomerFromOrder(dto, tx);
        return created;
      },
      { timeout: 20000 },
    );
  }

  /** 建单后把收件人同步进客户表：已有则更新地址，没有则新建，避免重复 */
  private async syncCustomerFromOrder(
    dto: {
      customerId?: number | null;
      receiverName?: string | null;
      receiverPhone?: string | null;
      wechatName?: string | null;
      province?: string | null;
      city?: string | null;
      district?: string | null;
      address?: string | null;
    },
    client: Prisma.TransactionClient,
  ) {
    const {
      customerId,
      receiverName,
      receiverPhone,
      wechatName,
      province,
      city,
      district,
      address,
    } = dto;
    if (!receiverName) return;

    const payload = {
      name: receiverName,
      phone: receiverPhone || null,
      wechat: wechatName || null,
      province: province || null,
      city: city || null,
      district: district || null,
      address: address || null,
    };

    // 1) 显式指定了客户 → 更新该客户
    if (customerId) {
      await client.customer.update({
        where: { id: customerId },
        data: {
          ...payload,
          // 手机号/微信只在有值时覆盖，避免清空
          ...(receiverPhone ? { phone: receiverPhone } : {}),
          ...(wechatName ? { wechat: wechatName } : {}),
        },
      });
      return;
    }

    // 2) 按手机 / 微信 / 姓名+手机 查重
    const or: Prisma.CustomerWhereInput[] = [];
    if (receiverPhone) or.push({ phone: receiverPhone });
    if (wechatName) or.push({ wechat: wechatName });
    if (receiverPhone && receiverName)
      or.push({ name: receiverName, phone: receiverPhone });
    if (or.length) {
      const existing = await client.customer.findFirst({
        where: { OR: or, status: { not: 'deleted' } },
        orderBy: { id: 'asc' },
      });
      if (existing) {
        await client.customer.update({
          where: { id: existing.id },
          data: {
            // 地址/收件人以最新订单为准
            name: receiverName,
            province: province || existing.province,
            city: city || existing.city,
            district: district || existing.district,
            address: address || existing.address,
            ...(receiverPhone ? { phone: receiverPhone } : {}),
            ...(wechatName ? { wechat: wechatName } : {}),
          },
        });
        return;
      }
    }

    // 3) 无重复 → 新建客户
    await client.customer.create({
      data: {
        ...payload,
        status: 'active',
        remark: '建单自动同步',
      },
    });
  }

  /** Prisma 唯一约束冲突（orderNo 并发取号） */
  private isOrderNoCollision(error: unknown): boolean {
    const e = error as { code?: string; meta?: { target?: unknown } };
    if (e?.code !== 'P2002') return false;
    const raw = e.meta?.target;
    const target = Array.isArray(raw)
      ? raw.join(',')
      : typeof raw === 'string'
        ? raw
        : '';
    return target.includes('orderNo');
  }

  async list(query: ListOrdersDto) {
    const page = query.page && query.page > 0 ? query.page : 1;
    const pageSize =
      query.pageSize && query.pageSize > 0
        ? Math.min(query.pageSize, 200)
        : 20;
    const where: Prisma.SalesOrderWhereInput = {};
    if (query.status) where.status = query.status;
    const and: Prisma.SalesOrderWhereInput[] = [];
    if (query.color) {
      and.push({
        OR: [
          { color: { contains: query.color } },
          { items: { some: { color: { contains: query.color } } } },
        ],
      });
    }
    if (query.size) {
      and.push({
        OR: [
          { size: { contains: query.size } },
          { items: { some: { size: { contains: query.size } } } },
        ],
      });
    }
    if (query.dateFrom || query.dateTo) {
      where.createdAt = {
        ...(query.dateFrom
          ? { gte: this.parseDate(query.dateFrom, false) }
          : {}),
        ...(query.dateTo
          ? { lte: this.parseDate(query.dateTo, true) }
          : {}),
      };
    }
    if (query.stall) {
      // 档口改为按明细所属款式档案的档口过滤（报单环节已取消）
      where.items = {
        some: { product: { stall: { name: { contains: query.stall } } } },
      };
    }
    if (query.express) {
      where.logisticsLegs = {
        some: {
          legType: 'outbound',
          expressCompany: { contains: query.express },
        },
      };
    }
    if (query.q) {
      and.push({
        OR: [
          { orderNo: { contains: query.q } },
          { wechatName: { contains: query.q } },
          { receiverName: { contains: query.q } },
          { receiverPhone: { contains: query.q } },
          { productName: { contains: query.q } },
          // 多款订单第 2 款起只在明细里，必须一并搜索
          { items: { some: { productName: { contains: query.q } } } },
        ],
      });
    }
    if (and.length) where.AND = and;
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.salesOrder.count({ where }),
      this.prisma.salesOrder.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { items: { orderBy: { sortOrder: 'asc' } } },
      }),
    ]);
    return {
      total,
      page,
      pageSize,
      items: rows.map((row) => this.decorate(row)),
    };
  }

  /**
   * 订单统计：区间内订单数 / 件数 / 金额，可切换按天、按款、按客户、按档口分组。
   * 成本取明细的成本快照（下单时从款式档案带出），毛利 = 金额 − 成本 − 运费 − 退款。
   */
  async stats(query: OrderStatsDto) {
    const now = new Date();
    const toDate = query.dateTo
      ? this.parseDate(query.dateTo, true)
      : new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate(),
          23,
          59,
          59,
          999,
        );
    const fromDate = query.dateFrom
      ? this.parseDate(query.dateFrom, false)
      : undefined;
    const groupBy = query.groupBy ?? 'day';
    const range = {
      createdAt: { ...(fromDate ? { gte: fromDate } : {}), lte: toDate },
    };

    const [rows, cancelled, refunds] = await Promise.all([
      this.prisma.salesOrder.findMany({
        where: { ...range, status: { not: OrderStatus.CANCELLED } },
        select: {
          id: true,
          orderNo: true,
          status: true,
          quoteAmount: true,
          freight: true,
          quantity: true,
          createdAt: true,
          customerId: true,
          customer: { select: { name: true } },
          receiverName: true,
          province: true,
          city: true,
          district: true,
          refundAmount: true,
          items: {
            select: {
              productName: true,
              color: true,
              size: true,
              quantity: true,
              dropshipPrice: true,
              costPrice: true,
              shippedQty: true,
              product: { select: { stall: { select: { name: true } } } },
            },
          },
        },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.salesOrder.count({
        where: { ...range, status: OrderStatus.CANCELLED },
      }),
      this.prisma.salesOrder.aggregate({
        where: { refundedAt: { ...(fromDate ? { gte: fromDate } : {}), lte: toDate } },
        _sum: { refundAmount: true },
      }),
    ]);

    const dayKey = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate(),
      ).padStart(2, '0')}`;

    type Bucket = {
      key: string;
      label: string;
      orderIds: Set<number>;
      quantity: number;
      amount: number;
      cost: number;
    };
    const newBucket = (key: string, label: string): Bucket => ({
      key,
      label,
      orderIds: new Set<number>(),
      quantity: 0,
      amount: 0,
      cost: 0,
    });

    const groups = new Map<string, Bucket>();
    const statusMap = new Map<string, Bucket>();
    const dailyMap = new Map<string, Bucket>();

    let quantityTotal = 0;
    let amountTotal = 0;
    let costTotal = 0;
    let freightTotal = 0;

    const bump = (
      map: Map<string, Bucket>,
      key: string,
      label: string,
      orderId: number,
      qty: number,
      amount: number,
      cost: number,
    ) => {
      const cur = map.get(key) ?? newBucket(key, label);
      cur.orderIds.add(orderId);
      cur.quantity += qty;
      cur.amount += amount;
      cur.cost += cost;
      map.set(key, cur);
    };

    for (const o of rows) {
      const qty = o.items.length
        ? o.items.reduce((s, i) => s + i.quantity, 0)
        : o.quantity;
      const cost = o.items.reduce((s, i) => s + i.costPrice * i.quantity, 0);
      quantityTotal += qty;
      amountTotal += o.quoteAmount;
      costTotal += cost;
      freightTotal += o.freight;

      bump(
        statusMap,
        o.status,
        ORDER_STATUS_LABEL[o.status as OrderStatus] ?? o.status,
        o.id,
        qty,
        o.quoteAmount,
        cost,
      );
      bump(
        dailyMap,
        dayKey(o.createdAt),
        dayKey(o.createdAt),
        o.id,
        qty,
        o.quoteAmount,
        cost,
      );

      if (groupBy === 'day') {
        bump(
          groups,
          dayKey(o.createdAt),
          dayKey(o.createdAt),
          o.id,
          qty,
          o.quoteAmount,
          cost,
        );
      } else if (groupBy === 'customer') {
        const label = o.customer?.name ?? '散客 / 未建档';
        bump(
          groups,
          `c-${o.customerId ?? 0}`,
          label,
          o.id,
          qty,
          o.quoteAmount,
          cost,
        );
      } else {
        // 按款 / 按档口：一款一行，同一订单可能落到多个分组
        for (const it of o.items) {
          const label =
            groupBy === 'product'
              ? it.productName
              : (it.product?.stall?.name ?? '未关联档口');
          bump(
            groups,
            label,
            label,
            o.id,
            it.quantity,
            Number((it.dropshipPrice * it.quantity).toFixed(2)),
            Number((it.costPrice * it.quantity).toFixed(2)),
          );
        }
      }
    }

    const serialize = (b: Bucket) => ({
      key: b.key,
      label: b.label,
      orders: b.orderIds.size,
      quantity: b.quantity,
      amount: Number(b.amount.toFixed(2)),
      cost: Number(b.cost.toFixed(2)),
      profit: Number((b.amount - b.cost).toFixed(2)),
    });

    // 收款环节已下线：实收口径 = 订单金额
    const received = amountTotal;
    const refund = refunds._sum.refundAmount ?? 0;

    // 逐单明细（最新在前）：统计页展开看每单的款/色/码/数量/金额

    const orderLines = rows
      .map((o) => {
        const qty = o.items.length
          ? o.items.reduce((s, i) => s + i.quantity, 0)
          : o.quantity;
        const cost = o.items.reduce((s, i) => s + i.costPrice * i.quantity, 0);
        return {
          id: o.id,
          orderNo: o.orderNo,
          status: o.status,
          statusLabel:
            ORDER_STATUS_LABEL[o.status as OrderStatus] ?? o.status,
          createdAt: o.createdAt,
          customerId: o.customerId ?? null,
          customerName: o.customer?.name ?? '散客 / 未建档',
          receiverName: o.receiverName,
          region: [o.province, o.city, o.district].filter(Boolean).join(''),
          quantity: qty,
          amount: Number(o.quoteAmount.toFixed(2)),
          cost: Number(cost.toFixed(2)),
          freight: Number(o.freight.toFixed(2)),
          received: Number(o.quoteAmount.toFixed(2)),
          refund: Number((o.refundAmount ?? 0).toFixed(2)),
          items: o.items.map((i) => ({
            productName: i.productName,
            color: i.color,
            size: i.size,
            quantity: i.quantity,
            dropshipPrice: i.dropshipPrice,
            costPrice: i.costPrice,
            shippedQty: i.shippedQty ?? 0,
            stallName: i.product?.stall?.name ?? null,
          })),
        };
      })
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    return {
      range: {
        from: fromDate ? dayKey(fromDate) : dayKey(rows[0]?.createdAt ?? toDate),
        to: dayKey(toDate),
      },
      groupBy,
      totals: {
        orders: rows.length,
        cancelled,
        quantity: quantityTotal,
        amount: Number(amountTotal.toFixed(2)),
        cost: Number(costTotal.toFixed(2)),
        freight: Number(freightTotal.toFixed(2)),
        received: Number(received.toFixed(2)),
        refund: Number(refund.toFixed(2)),
        profit: Number(
          (amountTotal - costTotal - freightTotal - refund).toFixed(2),
        ),
        avgAmount: rows.length
          ? Number((amountTotal / rows.length).toFixed(2))
          : 0,
      },
      byStatus: [...statusMap.values()]
        .map(serialize)
        .sort((a, b) => b.orders - a.orders),
      groups: [...groups.values()]
        .map(serialize)
        .sort((a, b) => b.amount - a.amount),
      daily: [...dailyMap.values()]
        .map(serialize)
        .sort((a, b) => a.key.localeCompare(b.key)),
      orders: orderLines,
    };
  }

  async detail(id: number) {
    const order = await this.prisma.salesOrder.findUnique({
      where: { id },
      include: {
        items: { orderBy: { sortOrder: 'asc' } },
        logs: { orderBy: { createdAt: 'asc' } },
        logisticsLegs: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!order) throw new NotFoundException('订单不存在');
    return this.decorate(order);
  }

  async update(id: number, dto: UpdateOrderDto, operator?: string) {
    const order = await this.mustGet(id);
    const status = order.status as OrderStatus;
    const editableStatuses: OrderStatus[] = [
      OrderStatus.PENDING_CONFIRM,
      OrderStatus.PENDING_PAYMENT,
      OrderStatus.PENDING_REPORT,
      OrderStatus.STALL_PREPARING,
      OrderStatus.ARRIVED,
      OrderStatus.QC_PASSED,
    ];
    if (!editableStatuses.includes(status)) {
      throw new BadRequestException(
        '当前状态不可编辑（已发货/已签收/已取消等）',
      );
    }
    // 建单即进入「档口备货中」，因此备货中与历史「待确认」同属可改明细的阶段
    const isDraft =
      status === OrderStatus.PENDING_CONFIRM ||
      status === OrderStatus.STALL_PREPARING;
    // items 已从 UpdateOrderDto 白名单移除；这里再兜底拒绝直接调用服务时透传的 items
    const rawDto = dto as UpdateOrderDto & { items?: unknown };
    if (rawDto.items !== undefined) {
      throw new BadRequestException(
        '更新订单不支持提交 items 明细列表（多款明细不可通过编辑接口整组替换，如需改款请作废后重建）',
      );
    }
    /** 发货前只允许改收件与备注，款色码价涉及成本，仅建单/备货阶段可改 */
    const limitedFields = [
      'wechatName',
      'wechatNote',
      'receiverName',
      'receiverPhone',
      'province',
      'city',
      'district',
      'address',
      'customerRemark',
      'buyerNote',
      'confirmScreenshot',
    ] as const;
    const skuFields = [
      'productId',
      'productName',
      'color',
      'size',
      'quantity',
      'dropshipPrice',
      'freight',
    ] as const;
    const hasSkuEdit = skuFields.some((key) => dto[key] !== undefined);
    const items = await this.prisma.salesOrderItem.findMany({
      where: { orderId: id },
      orderBy: { sortOrder: 'asc' },
    });
    // 明细是唯一事实源：多款订单不提供逐行编辑，备货阶段也只允许改非 SKU 字段
    if (items.length > 1 && hasSkuEdit) {
      throw new BadRequestException(
        '多款订单仅可修改收件信息与备注（含截图等非 SKU 字段），不支持修改款名/颜色/尺码/数量/代发价/邮费；如需改款请作废后重建',
      );
    }
    if (!isDraft && skuFields.some((key) => dto[key] !== undefined)) {
      throw new BadRequestException(
        '款名/色码/数量/代发价/邮费仅「待确认」状态可改（备货开始后改动请作废重建）',
      );
    }
    const data: Prisma.SalesOrderUpdateInput = {};
    for (const key of limitedFields) {
      if (dto[key] !== undefined) data[key] = dto[key] as never;
    }
    if (isDraft && dto.customerId !== undefined) {
      data.customer = dto.customerId
        ? { connect: { id: dto.customerId } }
        : { disconnect: true };
    }

    // 多款订单：明细/报价/成本一律不动，只更新收件、备注、截图及客户等非 SKU 字段
    if (items.length > 1) {
      const updated = await this.prisma.$transaction(async (tx) => {
        const row = await tx.salesOrder.update({
          where: { id },
          data: {
            ...data,
            logs: {
              create: {
                toStatus: order.status,
                action: 'UPDATE',
                operator: operator ?? null,
              },
            },
          },
        });
        await this.syncCustomerFromOrder(
          { ...row, customerId: row.customerId ?? undefined },
          tx,
        );
        return row;
      });
      return this.decorate(updated);
    }

    // 单款（恰好 1 条明细）与无明细旧单：同一事务内同步主表首款快照、唯一明细与报价
    const updated = await this.prisma.$transaction(
      async (tx) => {
        if (items.length === 1) {
          const item = items[0];
          const productName = dto.productName ?? item.productName;
          const color = dto.color ?? item.color;
          const size = dto.size ?? item.size;
          const quantity = dto.quantity ?? item.quantity;
          const dropshipPrice = dto.dropshipPrice ?? item.dropshipPrice;
          const freight = dto.freight ?? order.freight;
          const productChanged =
            (dto.productId !== undefined &&
              (dto.productId as number | null) !== item.productId) ||
            (dto.productName !== undefined &&
              dto.productName !== item.productName);
          let productId = item.productId;
          let costPrice = item.costPrice;
          if (productChanged) {
            const product = await this.resolveProductForUpdate(tx, {
              productId: dto.productId as number | null | undefined,
              productName,
            });
            productId = product?.id ?? null;
            costPrice = product?.costPrice ?? 0;
          }
          await tx.salesOrderItem.update({
            where: { id: item.id },
            data: {
              productId,
              productName,
              color,
              size,
              quantity,
              dropshipPrice,
              costPrice,
            },
          });
          Object.assign(data, {
            productName,
            color,
            size,
            quantity,
            dropshipPrice,
            freight,
            quoteAmount: this.calcQuote([{ dropshipPrice, quantity }], freight),
            product: productId
              ? { connect: { id: productId } }
              : { disconnect: true },
          });
        } else {
          // 无明细旧单：主表即唯一事实源，不伪造明细；改款名/商品时同步商品关联
          const productName = dto.productName ?? order.productName;
          const color = dto.color ?? order.color;
          const size = dto.size ?? order.size;
          const quantity = dto.quantity ?? order.quantity;
          const dropshipPrice = dto.dropshipPrice ?? order.dropshipPrice;
          const freight = dto.freight ?? order.freight;
          const productChanged =
            (dto.productId !== undefined &&
              (dto.productId as number | null) !== order.productId) ||
            (dto.productName !== undefined &&
              dto.productName !== order.productName);
          let productId = order.productId;
          if (productChanged) {
            const product = await this.resolveProductForUpdate(tx, {
              productId: dto.productId as number | null | undefined,
              productName,
            });
            productId = product?.id ?? null;
          }
          Object.assign(data, {
            productName,
            color,
            size,
            quantity,
            dropshipPrice,
            freight,
            quoteAmount: this.calcQuote([{ dropshipPrice, quantity }], freight),
            product: productId
              ? { connect: { id: productId } }
              : { disconnect: true },
          });
        }
        const updated = await tx.salesOrder.update({
          where: { id },
          data: {
            ...data,
            logs: {
              create: {
                toStatus: order.status,
                action: 'UPDATE',
                operator: operator ?? null,
              },
            },
          },
        });
        // 编辑收件信息时同步客户地址簿，避免下次下单带出旧地址
        await this.syncCustomerFromOrder(
          { ...updated, customerId: updated.customerId ?? undefined },
          tx,
        );
        return updated;
      },
      { timeout: 20000 },
    );
    return this.decorate(updated);
  }

  /**
   * 编辑订单改款名/商品时解析商品档案：显式传 productId 时只按 ID（null 表示清空关联），
   * 否则按最终款名匹配；无匹配返回 null，由调用方把关联置空、成本归零。
   */
  private async resolveProductForUpdate(
    tx: Prisma.TransactionClient,
    input: { productId?: number | null; productName?: string | null },
  ) {
    if (input.productId !== undefined) {
      if (input.productId === null) return null;
      return tx.product.findUnique({ where: { id: input.productId } });
    }
    if (input.productName) {
      return tx.product.findUnique({ where: { name: input.productName } });
    }
    return null;
  }

  /** S1 确认：待确认 → 档口备货中（收款环节已下线，确认即备货） */
  async confirm(id: number, operator?: string) {
    return this.transition(
      id,
      OrderStatus.STALL_PREPARING,
      'CONFIRM',
      operator,
    );
  }

  async cancel(id: number, operator?: string, note?: string) {
    return this.transition(id, OrderStatus.CANCELLED, 'CANCEL', operator, note);
  }

  /**
   * 删除订单：货物「对客交寄」前均可删（待确认/待收款/档口备货中/已到货/质检/缺货/已取消）。
   * 已发货、已签收、物流异常、售后的订单货物已交客户或进入售后，留证追溯，不可删。
   * 删除时级联清理该单全部关联记录（明细/质检/回访/售后/收款/物流/日志），避免残留孤儿数据。
   */
  async remove(id: number, operator?: string) {
    const order = await this.mustGet(id);
    const status = order.status as OrderStatus;
    const NOT_DELETABLE: OrderStatus[] = [
      OrderStatus.SHIPPED,
      OrderStatus.RECEIVED,
      OrderStatus.LOGISTICS_EXCEPTION,
      OrderStatus.AFTER_SALE,
      OrderStatus.REFUNDED,
    ];
    if (NOT_DELETABLE.includes(status)) {
      throw new BadRequestException(
        '已发货 / 已签收 / 物流异常 / 售后 / 已退款的订单不可删除（资金或货物已结案，留证可追溯）',
      );
    }
    // 双重保险：已有未作废的对客（outbound）运单则拒删
    const liveOutbound = await this.prisma.logisticsLeg.count({
      where: { orderId: id, legType: 'outbound', status: { not: 'CANCELLED' } },
    });
    if (liveOutbound > 0) {
      throw new BadRequestException('该订单已有对客发货运单，不可删除');
    }
    const aftersaleCount = await this.prisma.aftersale.count({
      where: { orderId: id },
    });
    if (aftersaleCount > 0) {
      throw new BadRequestException(
        '该订单有售后记录，删除会丢失售后追溯，不可删除；请保留订单',
      );
    }
    await this.prisma.$transaction([
      this.prisma.revisit.deleteMany({ where: { orderId: id } }),
      this.prisma.aftersale.deleteMany({ where: { orderId: id } }),
      this.prisma.payment.deleteMany({ where: { orderId: id } }),
      this.prisma.logisticsLeg.deleteMany({ where: { orderId: id } }),
      this.prisma.receivingQc.deleteMany({ where: { orderId: id } }),
      this.prisma.orderLog.deleteMany({ where: { orderId: id } }),
      this.prisma.salesOrderItem.deleteMany({ where: { orderId: id } }),
      this.prisma.salesOrder.delete({ where: { id } }),
    ]);
    return { id, deleted: true, operator };
  }

  private async transition(
    id: number,
    to: OrderStatus,
    action: string,
    operator?: string,
    note?: string,
  ) {
    const order = await this.mustGet(id);
    const from = order.status as OrderStatus;
    if (!canTransition(from, to)) {
      throw new BadRequestException(
        `不允许从「${ORDER_STATUS_LABEL[from]}」流转到「${ORDER_STATUS_LABEL[to]}」`,
      );
    }
    const updated = await this.prisma.salesOrder.update({
      where: { id },
      data: {
        status: to,
        logs: {
          create: { fromStatus: from, toStatus: to, action, operator, note },
        },
      },
    });
    return this.detail(updated.id);
  }

  private async mustGet(id: number) {
    const order = await this.prisma.salesOrder.findUnique({ where: { id } });
    if (!order) throw new NotFoundException('订单不存在');
    return order;
  }

  /** 解析 YYYY-MM-DD 为本地日期；非法值返回 400，避免 Prisma Invalid Date 500 */
  private parseDate(value: string, endOfDay: boolean): Date {
    const date = new Date(`${value}T${endOfDay ? '23:59:59.999' : '00:00:00'}`);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException(`日期格式不正确：${value}，需为 YYYY-MM-DD`);
    }
    return date;
  }

  private decorate<T extends { status: string }>(order: T) {
    return {
      ...order,
      statusLabel:
        ORDER_STATUS_LABEL[order.status as OrderStatus] ?? order.status,
    };
  }
}
