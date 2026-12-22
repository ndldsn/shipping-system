import { BadRequestException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SystemController } from '../system/system.module.js';
import {
  createTempDatabase,
  type TempDatabase,
} from '../../test/temp-sqlite.js';
import { OrdersService } from '../orders/orders.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { NumberingService } from '../shared/numbering/numbering.service.js';
import { OrderFlowService } from '../shared/order-state/order-flow.service.js';
import { ShipLineDto, ShipOrderDto } from './dto/shipment.dto.js';
import { ShipmentsService } from './shipments.service.js';

const checklist = {
  goodsMatch: true,
  nameMatch: true,
  phoneMatch: true,
  addressMatch: true,
};

let db: TempDatabase;
let prisma: PrismaService;
let orders: OrdersService;
let shipments: ShipmentsService;

beforeEach(async () => {
  db = await createTempDatabase();
  prisma = db.prisma;
  orders = new OrdersService(prisma, new NumberingService(prisma));
  shipments = new ShipmentsService(prisma, new OrderFlowService(prisma));
});

afterEach(async () => {
  await db.cleanup();
});

let legacySeq = 0;

async function createLegacyOrder(
  overrides: {
    productName?: string;
    productId?: number | null;
    quantity?: number;
  } = {},
) {
  legacySeq += 1;
  return prisma.salesOrder.create({
    data: {
      orderNo: `LEGACY-${legacySeq}-${Date.now()}`,
      status: 'PENDING_CONFIRM',
      productId: overrides.productId ?? null,
      productName: overrides.productName ?? '旧款A',
      color: '红',
      size: 'L',
      quantity: overrides.quantity ?? 2,
      dropshipPrice: 40,
      freight: 5,
      quoteAmount: 85,
      receiverName: '张三',
      receiverPhone: '13800138000',
      province: '浙江省',
      city: '杭州市',
      district: '西湖区',
      address: '文三路100号',
    },
  });
}

function shipDto(items?: ShipLineDto[], freight?: number): ShipOrderDto {
  return {
    checklist,
    ...(items ? { items } : {}),
    ...(freight !== undefined ? { freight } : {}),
  };
}

describe('ShipmentsService.ship R-03 无明细旧单/CSV 单', () => {
  it.each<[string, ShipLineDto[] | undefined]>([
    ['前端合成 itemId:0', [{ itemId: 0, quantity: 2 }]],
    ['不传 items', undefined],
  ])(
    '无明细旧单确认后发货（%s）物化一条真实明细并最终进入已发货',
    async (_label, requestedItems) => {
      const product = await prisma.product.create({
        data: { name: '旧款A', costPrice: 12, dropshipPrice: 40 },
      });
      const legacy = await createLegacyOrder({ productName: product.name });
      const confirmed = await orders.confirm(legacy.id, 'tester');
      expect(confirmed.status).toBe('STALL_PREPARING');

      const result = await shipments.ship(
        legacy.id,
        shipDto(requestedItems),
        'tester',
      );

      expect(result.status).toBe('SHIPPED');
      expect(result.statusLabel).toBe('已发货');
      const rawOrder = await prisma.salesOrder.findUniqueOrThrow({
        where: { id: legacy.id },
      });
      expect(rawOrder.status).toBe('SHIPPED');
      const rawItems = await prisma.salesOrderItem.findMany({
        where: { orderId: legacy.id },
        orderBy: { sortOrder: 'asc' },
      });
      expect(rawItems).toHaveLength(1);
      expect(rawItems[0].id).toBeGreaterThan(0);
      expect(rawItems[0]).toMatchObject({
        productId: product.id,
        productName: '旧款A',
        color: '红',
        size: 'L',
        quantity: 2,
        shippedQty: 2,
        dropshipPrice: 40,
        costPrice: 12,
        sortOrder: 0,
        refundedAt: null,
      });
      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toMatchObject({
        id: rawItems[0].id,
        productName: '旧款A',
        quantity: 2,
        shippedQty: 2,
        remaining: 0,
      });
      expect(result.shippedQuantity).toBe(2);
      expect(result.remainingQuantity).toBe(0);

      const reread = await shipments.detail(legacy.id);
      expect(reread.status).toBe('SHIPPED');
      expect(reread.items).toHaveLength(1);
      expect(reread.items[0].id).toBe(rawItems[0].id);
      expect(reread.items[0].remaining).toBe(0);
      expect(reread.shippedQuantity).toBe(2);
      expect(reread.remainingQuantity).toBe(0);

      const legs = await prisma.logisticsLeg.findMany({
        where: { orderId: legacy.id },
      });
      expect(legs).toHaveLength(1);
      expect(legs[0]).toMatchObject({ legType: 'outbound', status: 'SHIPPED' });
      const shipLog = await prisma.orderLog.findFirst({
        where: { orderId: legacy.id, action: 'SHIP' },
        orderBy: { id: 'desc' },
      });
      expect(shipLog).toMatchObject({
        fromStatus: 'STALL_PREPARING',
        toStatus: 'SHIPPED',
        operator: 'tester',
      });
    },
  );

  it('无明细旧单款名未建档商品时仍发货成功，物化明细成本为 0 且无商品关联', async () => {
    const legacy = await createLegacyOrder({ productName: '未建档老款' });
    await orders.confirm(legacy.id, 'tester');

    const result = await shipments.ship(legacy.id, shipDto(), 'tester');

    expect(result.status).toBe('SHIPPED');
    const items = await prisma.salesOrderItem.findMany({
      where: { orderId: legacy.id },
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      productId: null,
      productName: '未建档老款',
      costPrice: 0,
      quantity: 2,
      shippedQty: 2,
    });
  });

  it('无明细旧单主表 productId 优先于款名解析成本', async () => {
    const byId = await prisma.product.create({
      data: { name: '按ID商品', costPrice: 17, dropshipPrice: 40 },
    });
    await prisma.product.create({
      data: { name: '同款名商品', costPrice: 99, dropshipPrice: 40 },
    });
    const legacy = await createLegacyOrder({
      productId: byId.id,
      productName: '同款名商品',
    });
    await orders.confirm(legacy.id, 'tester');

    const result = await shipments.ship(legacy.id, shipDto(), 'tester');

    expect(result.status).toBe('SHIPPED');
    const item = await prisma.salesOrderItem.findFirstOrThrow({
      where: { orderId: legacy.id },
    });
    expect(item.productId).toBe(byId.id);
    expect(item.costPrice).toBe(17);
  });

  it.each([0, 3])(
    '无明细旧单发货数量 %i 不在 1..主表数量 范围内时拒绝且不残留明细/物流',
    async (quantity) => {
      const legacy = await createLegacyOrder({ quantity: 2 });
      await orders.confirm(legacy.id, 'tester');

      await expect(
        shipments.ship(
          legacy.id,
          shipDto([{ itemId: 0, quantity }]),
          'tester',
        ),
      ).rejects.toBeInstanceOf(BadRequestException);

      const order = await prisma.salesOrder.findUniqueOrThrow({
        where: { id: legacy.id },
      });
      expect(order.status).toBe('STALL_PREPARING');
      expect(
        await prisma.salesOrderItem.count({ where: { orderId: legacy.id } }),
      ).toBe(0);
      expect(
        await prisma.logisticsLeg.count({ where: { orderId: legacy.id } }),
      ).toBe(0);
    },
  );

  it('无明细旧单全发后撤回（unship）回退备货中，再次发货不再卡死', async () => {
    const legacy = await createLegacyOrder({ quantity: 2 });
    await orders.confirm(legacy.id, 'tester');

    const shipped = await shipments.ship(
      legacy.id,
      shipDto([{ itemId: 0, quantity: 2 }]),
      'tester',
    );
    expect(shipped.status).toBe('SHIPPED');
    const itemId = shipped.items[0].id;
    expect(itemId).toBeGreaterThan(0);

    const unshipped = await shipments.unship(legacy.id, 'tester');
    expect(unshipped.status).toBe('STALL_PREPARING');
    const leg = await prisma.logisticsLeg.findFirstOrThrow({
      where: { orderId: legacy.id, legType: 'outbound' },
    });
    expect(leg.status).toBe('CANCELLED');
    const itemAfterUnship = await prisma.salesOrderItem.findFirstOrThrow({
      where: { orderId: legacy.id },
    });
    expect(itemAfterUnship.shippedQty).toBe(0);

    // 撤回后剩余 2 件可再次勾选发出（附录 B 死锁场景的反向验证）
    const reshipped = await shipments.ship(
      legacy.id,
      shipDto([{ itemId: 0, quantity: 2 }]),
      'tester',
    );
    expect(reshipped.status).toBe('SHIPPED');
    expect(reshipped.items[0]).toMatchObject({ id: itemId, shippedQty: 2, remaining: 0 });
  });

  it('无明细旧单部分发货（PARTIALLY_SHIPPED）后撤回，退回备货中且可补发完成', async () => {
    const legacy = await createLegacyOrder({ quantity: 2 });
    await orders.confirm(legacy.id, 'tester');

    const partial = await shipments.ship(
      legacy.id,
      shipDto([{ itemId: 0, quantity: 1 }]),
      'tester',
    );
    expect(partial.status).toBe('PARTIALLY_SHIPPED');

    const unshipped = await shipments.unship(legacy.id, 'tester');
    expect(unshipped.status).toBe('STALL_PREPARING');

    const completed = await shipments.ship(
      legacy.id,
      shipDto([{ itemId: 0, quantity: 2 }]),
      'tester',
    );
    expect(completed.status).toBe('SHIPPED');
    const items = await prisma.salesOrderItem.findMany({
      where: { orderId: legacy.id },
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ quantity: 2, shippedQty: 2 });
  });

  it('真实 CSV 导入 → 确认 → 发货 → 撤回 → 再发货全链路无死锁', async () => {
    // 走真实 SystemController.importCsv('orders')：按 CSV 表头建单，只写主表、不建明细
    const csv = [
      '款名,颜色,尺码,数量,代发价,代购报价,微信名,收件人,电话,省,市,区,详细地址',
      '旧款A,红,L,2,40,80,小张,张三,13800138000,浙江省,杭州市,西湖区,文三路100号',
    ].join('\r\n');
    const system = new SystemController(prisma, {} as ConfigService);
    const imported = await system.importCsv('orders', { csv });
    expect(imported).toMatchObject({ created: 1, skipped: 0, total: 1 });

    const legacy = await prisma.salesOrder.findFirstOrThrow({
      where: { orderNo: { startsWith: 'IMP-' } },
    });
    expect(legacy).toMatchObject({
      status: 'PENDING_CONFIRM',
      productName: '旧款A',
      color: '红',
      size: 'L',
      quantity: 2,
      dropshipPrice: 40,
      freight: 0,
      quoteAmount: 80,
      receiverName: '张三',
      receiverPhone: '13800138000',
    });
    expect(
      await prisma.salesOrderItem.count({ where: { orderId: legacy.id } }),
    ).toBe(0);

    const confirmed = await orders.confirm(legacy.id, 'tester');
    expect(confirmed.status).toBe('STALL_PREPARING');

    // 首次发货：物化明细，全发进入 SHIPPED（而不是卡在 PARTIALLY_SHIPPED）
    const shipped = await shipments.ship(
      legacy.id,
      shipDto([{ itemId: 0, quantity: 2 }]),
      'tester',
    );
    expect(shipped.status).toBe('SHIPPED');
    expect(shipped.shippedQuantity).toBe(2);
    expect(shipped.remainingQuantity).toBe(0);
    expect(shipped.items[0]).toMatchObject({
      productId: null,
      productName: '旧款A',
      color: '红',
      size: 'L',
      quantity: 2,
      shippedQty: 2,
      remaining: 0,
    });
    expect(shipped.items[0].id).toBeGreaterThan(0);

    // 撤回：状态与件数回到发货前，已物化的明细保留但已发件数清零
    const unshipped = await shipments.unship(legacy.id, 'tester');
    expect(unshipped.status).toBe('STALL_PREPARING');
    expect(unshipped.shippedQuantity).toBe(0);
    expect(unshipped.remainingQuantity).toBe(2);
    expect(unshipped.items[0]).toMatchObject({ remaining: 2 });
    expect(unshipped.items[0].id).toBe(shipped.items[0].id);

    // 不传 items 再发一次 → 正常明细路径直接 SHIPPED，物流条数累计 2（1 作废 + 1 有效）
    const reshipped = await shipments.ship(legacy.id, shipDto(), 'tester');
    expect(reshipped.status).toBe('SHIPPED');
    expect(reshipped.shippedQuantity).toBe(2);
    expect(reshipped.remainingQuantity).toBe(0);
    expect(reshipped.items[0].id).toBe(shipped.items[0].id);
    const legs = await prisma.logisticsLeg.findMany({
      where: { orderId: legacy.id, legType: 'outbound' },
    });
    expect(legs).toHaveLength(2);
    expect(legs.filter((l) => l.status === 'CANCELLED')).toHaveLength(1);
  });

  it('无明细旧单分两次以合成 itemId:0 发货时只物化一条明细，第二次补发后 SHIPPED', async () => {
    const legacy = await createLegacyOrder({ quantity: 2 });
    await orders.confirm(legacy.id, 'tester');

    const first = await shipments.ship(
      legacy.id,
      shipDto([{ itemId: 0, quantity: 1 }]),
      'tester',
    );
    expect(first.status).toBe('PARTIALLY_SHIPPED');
    expect(first.items).toHaveLength(1);
    expect(first.items[0]).toMatchObject({ shippedQty: 1, remaining: 1 });
    expect(first.shippedQuantity).toBe(1);
    expect(first.remainingQuantity).toBe(1);
    const rawItemId = first.items[0].id;
    expect(rawItemId).not.toBe(0);
    const afterFirst = await prisma.salesOrderItem.findMany({
      where: { orderId: legacy.id },
    });
    expect(afterFirst).toHaveLength(1);
    expect(afterFirst[0]).toMatchObject({ quantity: 2, shippedQty: 1 });

    const second = await shipments.ship(
      legacy.id,
      shipDto([{ itemId: 0, quantity: 1 }]),
      'tester',
    );
    expect(second.status).toBe('SHIPPED');
    expect(second.items[0]).toMatchObject({
      id: rawItemId,
      shippedQty: 2,
      remaining: 0,
    });
    expect(second.shippedQuantity).toBe(2);
    expect(second.remainingQuantity).toBe(0);
    const afterSecond = await prisma.salesOrderItem.findMany({
      where: { orderId: legacy.id },
    });
    expect(afterSecond).toHaveLength(1);
    expect(afterSecond[0]).toMatchObject({ quantity: 2, shippedQty: 2 });
    const legs = await prisma.logisticsLeg.findMany({
      where: { orderId: legacy.id, legType: 'outbound', status: { not: 'CANCELLED' } },
    });
    expect(legs).toHaveLength(1);
  });
});

describe('ShipmentsService.ship 正常多明细回归', () => {
  it('合法多明细订单部分发货按明细累计，补发剩余后进入 SHIPPED', async () => {
    const a = await prisma.product.create({
      data: { name: 'A款', costPrice: 10, dropshipPrice: 30 },
    });
    const b = await prisma.product.create({
      data: { name: 'B款', costPrice: 20, dropshipPrice: 50 },
    });
    const order = await orders.create(
      {
        productId: a.id,
        productName: a.name,
        color: '黑',
        size: 'M',
        quantity: 2,
        dropshipPrice: 30,
        freight: 5,
        receiverName: '张三',
        receiverPhone: '13800138000',
        province: '浙江省',
        city: '杭州市',
        district: '西湖区',
        address: '文三路100号',
        items: [
          {
            productId: a.id,
            productName: a.name,
            color: '黑',
            size: 'M',
            quantity: 2,
            dropshipPrice: 30,
          },
          {
            productId: b.id,
            productName: b.name,
            color: '白',
            size: 'L',
            quantity: 1,
            dropshipPrice: 50,
          },
        ],
      },
      'creator',
    );
    expect(order.status).toBe('STALL_PREPARING');
    expect(order.quoteAmount).toBe(115);
    const lines = await prisma.salesOrderItem.findMany({
      where: { orderId: order.id },
      orderBy: { sortOrder: 'asc' },
    });
    expect(lines.map((l) => [l.productName, l.quantity])).toEqual([
      ['A款', 2],
      ['B款', 1],
    ]);
    const [lineA, lineB] = lines;

    const partial = await shipments.ship(
      order.id,
      shipDto([{ itemId: lineA.id, quantity: 1 }]),
      'tester',
    );

    expect(partial.status).toBe('PARTIALLY_SHIPPED');
    expect(partial.shippedQuantity).toBe(1);
    expect(partial.remainingQuantity).toBe(2);
    expect(partial.items.map((it) => [it.id, it.shippedQty, it.remaining])).toEqual([
      [lineA.id, 1, 1],
      [lineB.id, 0, 1],
    ]);
    const afterPartial = await prisma.salesOrderItem.findMany({
      where: { orderId: order.id },
      orderBy: { sortOrder: 'asc' },
    });
    expect(afterPartial.map((it) => it.shippedQty)).toEqual([1, 0]);
    expect(
      await prisma.logisticsLeg.count({
        where: { orderId: order.id, legType: 'outbound' },
      }),
    ).toBe(1);

    const completed = await shipments.ship(order.id, shipDto(), 'tester');

    expect(completed.status).toBe('SHIPPED');
    expect(completed.shippedQuantity).toBe(3);
    expect(completed.remainingQuantity).toBe(0);
    expect(
      completed.items.map((it) => [it.id, it.shippedQty, it.remaining]),
    ).toEqual([
      [lineA.id, 2, 0],
      [lineB.id, 1, 0],
    ]);
    const afterComplete = await prisma.salesOrderItem.findMany({
      where: { orderId: order.id },
      orderBy: { sortOrder: 'asc' },
    });
    expect(afterComplete.map((it) => [it.quantity, it.shippedQty])).toEqual([
      [2, 2],
      [1, 1],
    ]);
    const rawOrder = await prisma.salesOrder.findUniqueOrThrow({
      where: { id: order.id },
    });
    expect(rawOrder.status).toBe('SHIPPED');
    const legs = await prisma.logisticsLeg.findMany({
      where: { orderId: order.id, legType: 'outbound', status: { not: 'CANCELLED' } },
    });
    expect(legs).toHaveLength(1);
    expect(
      await prisma.orderLog.count({
        where: { orderId: order.id, action: 'SHIP' },
      }),
    ).toBe(2);
  });
});

describe('ShipmentsService.ship 运费入口报价不变量（报价 = 明细合计 + 运费）', () => {
  it('多款订单发货时改运费，报价按明细合计同步重算，不出现报价≠明细合计', async () => {
    const a = await prisma.product.create({
      data: { name: 'A款', costPrice: 10, dropshipPrice: 30 },
    });
    const b = await prisma.product.create({
      data: { name: 'B款', costPrice: 20, dropshipPrice: 50 },
    });
    const order = await orders.create(
      {
        productId: a.id,
        productName: a.name,
        color: '黑',
        size: 'M',
        quantity: 2,
        dropshipPrice: 30,
        freight: 5,
        receiverName: '张三',
        receiverPhone: '13800138000',
        province: '浙江省',
        city: '杭州市',
        district: '西湖区',
        address: '文三路100号',
        items: [
          {
            productId: a.id,
            productName: a.name,
            color: '黑',
            size: 'M',
            quantity: 2,
            dropshipPrice: 30,
          },
          {
            productId: b.id,
            productName: b.name,
            color: '白',
            size: 'L',
            quantity: 1,
            dropshipPrice: 50,
          },
        ],
      },
      'creator',
    );
    expect(order.quoteAmount).toBe(115);

    const shipped = await shipments.ship(
      order.id,
      shipDto(undefined, 10),
      'tester',
    );
    expect(shipped.status).toBe('SHIPPED');

    const raw = await prisma.salesOrder.findUniqueOrThrow({
      where: { id: order.id },
    });
    expect(raw.freight).toBe(10);
    // 明细合计 30×2 + 50×1 = 110，报价须重算为 110 + 10 = 120（不能停留在 115）
    expect(raw.quoteAmount).toBe(120);
  });

  it('无明细旧单首次发货同时改运费时，物化明细后报价按同一条明细重算', async () => {
    const legacy = await createLegacyOrder({ quantity: 2 });
    // 主表快照：40×2 = 80，运费 5，报价 85
    expect(legacy.quoteAmount).toBe(85);
    await orders.confirm(legacy.id, 'tester');

    await shipments.ship(legacy.id, shipDto(undefined, 0), 'tester');

    const raw = await prisma.salesOrder.findUniqueOrThrow({
      where: { id: legacy.id },
    });
    expect(raw.status).toBe('SHIPPED');
    expect(raw.freight).toBe(0);
    expect(raw.quoteAmount).toBe(80);
    const item = await prisma.salesOrderItem.findFirstOrThrow({
      where: { orderId: legacy.id },
    });
    expect(item.dropshipPrice * item.quantity + raw.freight).toBe(raw.quoteAmount);
  });
});
