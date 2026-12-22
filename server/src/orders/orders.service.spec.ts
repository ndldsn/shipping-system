import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createTempDatabase,
  type TempDatabase,
} from '../../test/temp-sqlite.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { NumberingService } from '../shared/numbering/numbering.service.js';
import { CreateOrderDto } from './dto/create-order.dto.js';
import { UpdateOrderDto } from './dto/update-order.dto.js';
import { OrdersService } from './orders.service.js';

let db: TempDatabase;
let prisma: PrismaService;
let orders: OrdersService;

beforeEach(async () => {
  db = await createTempDatabase();
  prisma = db.prisma;
  orders = new OrdersService(prisma, new NumberingService(prisma));
});

afterEach(async () => {
  await db.cleanup();
});

async function createProducts() {
  const a = await prisma.product.create({
    data: { name: 'A款', costPrice: 10, dropshipPrice: 30 },
  });
  const b = await prisma.product.create({
    data: { name: 'B款', costPrice: 20, dropshipPrice: 50 },
  });
  const c = await prisma.product.create({
    data: { name: 'C款', costPrice: 33, dropshipPrice: 66 },
  });
  return { a, b, c };
}

function baseDto(overrides: Partial<CreateOrderDto> = {}): CreateOrderDto {
  return {
    productName: 'A款',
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
    buyerNote: '原备注',
    ...overrides,
  };
}

async function snapshotOrder(id: number) {
  return prisma.salesOrder.findUniqueOrThrow({
    where: { id },
    include: {
      items: { orderBy: { sortOrder: 'asc' } },
      logs: { orderBy: { id: 'asc' } },
    },
  });
}

async function createMultiLineOrder() {
  const { a, b, c } = await createProducts();
  const order = await orders.create(
    baseDto({
      productId: a.id,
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
    }),
    'creator',
  );
  return { order, a, b, c };
}

describe('OrdersService.update R-02 多款订单', () => {
  it('备货中修改多款订单数量被拒绝，订单/明细/报价/日志均不变', async () => {
    const { order } = await createMultiLineOrder();
    expect(order.quoteAmount).toBe(115);
    const before = await snapshotOrder(order.id);

    await expect(
      orders.update(order.id, { quantity: 3 }, 'tester'),
    ).rejects.toThrow(/多款订单/);

    expect(await snapshotOrder(order.id)).toEqual(before);
  });

  it('备货中修改多款订单代发价被拒绝且数据库不变', async () => {
    const { order } = await createMultiLineOrder();
    const before = await snapshotOrder(order.id);

    await expect(
      orders.update(order.id, { dropshipPrice: 95 }, 'tester'),
    ).rejects.toThrow(/多款订单/);

    expect(await snapshotOrder(order.id)).toEqual(before);
  });

  it('修改多款订单首款款名/邮费或提交 items 均被拒绝且不半更新', async () => {
    const { order, b } = await createMultiLineOrder();
    const before = await snapshotOrder(order.id);

    await expect(
      orders.update(
        order.id,
        {
          productName: b.name,
          freight: 8,
          receiverName: '李四',
          buyerNote: '不应写入',
        },
        'tester',
      ),
    ).rejects.toThrow(/多款订单/);
    expect(await snapshotOrder(order.id)).toEqual(before);

    await expect(
      orders.update(
        order.id,
        {
          receiverName: '李四',
          items: [
            {
              productId: b.id,
              productName: b.name,
              color: '白',
              size: 'L',
              quantity: 1,
              dropshipPrice: 50,
            },
          ],
        } as unknown as UpdateOrderDto,
        'tester',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(await snapshotOrder(order.id)).toEqual(before);
  });

  it('多款订单仍允许修改收件信息、备注、截图与客户，明细与报价保持不变并记日志', async () => {
    const { order } = await createMultiLineOrder();
    const customer = await prisma.customer.create({
      data: { name: '李四', phone: '13900139000' },
    });

    const updated = await orders.update(
      order.id,
      {
        customerId: customer.id,
        receiverName: '李四',
        receiverPhone: '13900139000',
        address: '新地址200号',
        buyerNote: '新备注',
        confirmScreenshot: 'shot.png',
      },
      'tester',
    );

    expect(updated).toMatchObject({
      customerId: customer.id,
      receiverName: '李四',
      receiverPhone: '13900139000',
      address: '新地址200号',
      buyerNote: '新备注',
      confirmScreenshot: 'shot.png',
      quoteAmount: 115,
      quantity: 2,
      dropshipPrice: 30,
      freight: 5,
    });
    const raw = await snapshotOrder(order.id);
    expect(raw.items.map((it) => it.quantity)).toEqual([2, 1]);
    expect(raw.items.map((it) => it.costPrice)).toEqual([10, 20]);
    expect(raw.quoteAmount).toBe(115);
    const lastLog = raw.logs.at(-1);
    expect(lastLog).toMatchObject({
      action: 'UPDATE',
      operator: 'tester',
      toStatus: 'STALL_PREPARING',
    });
  });

  it('ValidationPipe 白名单拒绝更新 DTO 中的 items 字段', async () => {
    const pipe = new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    });
    await expect(
      pipe.transform(
        {
          receiverName: '李四',
          items: [
            {
              productName: 'A款',
              color: '黑',
              size: 'M',
              quantity: 1,
              dropshipPrice: 30,
            },
          ],
        },
        { type: 'body', metatype: UpdateOrderDto },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('OrdersService.update R-02 单款与无明细旧单', () => {
  it('单款改数量后主表、唯一明细、报价与操作日志同步更新', async () => {
    const { a } = await createProducts();
    const order = await orders.create(
      baseDto({ productId: a.id }),
      'creator',
    );
    expect(order.quoteAmount).toBe(65);

    const updated = await orders.update(order.id, { quantity: 3 }, 'tester');

    expect(updated).toMatchObject({
      quantity: 3,
      dropshipPrice: 30,
      freight: 5,
      quoteAmount: 95,
      productId: a.id,
      productName: 'A款',
    });
    const raw = await snapshotOrder(order.id);
    expect(raw).toMatchObject({
      quantity: 3,
      dropshipPrice: 30,
      freight: 5,
      quoteAmount: 95,
      productId: a.id,
    });
    expect(raw.items).toHaveLength(1);
    expect(raw.items[0]).toMatchObject({
      quantity: 3,
      dropshipPrice: 30,
      productId: a.id,
      productName: 'A款',
      costPrice: 10,
      shippedQty: 0,
    });
    expect(raw.logs.at(-1)).toMatchObject({
      action: 'UPDATE',
      operator: 'tester',
    });
  });

  it('单款改代发价与邮费后按明细重算报价并同步主表和明细', async () => {
    const { a } = await createProducts();
    const order = await orders.create(
      baseDto({ productId: a.id }),
      'creator',
    );

    const updated = await orders.update(
      order.id,
      { dropshipPrice: 35, freight: 8, color: '白', size: 'L' },
      'tester',
    );

    expect(updated).toMatchObject({
      quantity: 2,
      dropshipPrice: 35,
      freight: 8,
      color: '白',
      size: 'L',
      quoteAmount: 78,
    });
    const raw = await snapshotOrder(order.id);
    expect(raw).toMatchObject({
      quantity: 2,
      dropshipPrice: 35,
      freight: 8,
      color: '白',
      size: 'L',
      quoteAmount: 78,
    });
    expect(raw.items[0]).toMatchObject({
      quantity: 2,
      dropshipPrice: 35,
      color: '白',
      size: 'L',
      productId: a.id,
      costPrice: 10,
    });
  });

  it('单款仅改款名为已建档商品时按款名重新关联商品并刷新成本', async () => {
    const { a, b } = await createProducts();
    const order = await orders.create(
      baseDto({ productId: a.id }),
      'creator',
    );

    const updated = await orders.update(
      order.id,
      { productName: b.name },
      'tester',
    );

    expect(updated).toMatchObject({
      productId: b.id,
      productName: b.name,
      dropshipPrice: 30,
      quantity: 2,
      quoteAmount: 65,
    });
    const raw = await snapshotOrder(order.id);
    expect(raw.productId).toBe(b.id);
    expect(raw.items[0]).toMatchObject({
      productId: b.id,
      productName: b.name,
      costPrice: 20,
      dropshipPrice: 30,
      quantity: 2,
    });
  });

  it('单款同时改款名与 productId 时优先使用 productId 解析档案与成本', async () => {
    const { a, c } = await createProducts();
    const order = await orders.create(
      baseDto({ productId: a.id }),
      'creator',
    );

    const updated = await orders.update(
      order.id,
      { productId: c.id, productName: '手打入库款名' },
      'tester',
    );

    expect(updated).toMatchObject({
      productId: c.id,
      productName: '手打入库款名',
      color: '黑',
      size: 'M',
      quantity: 2,
      dropshipPrice: 30,
      freight: 5,
      quoteAmount: 65,
    });
    const raw = await snapshotOrder(order.id);
    expect(raw.productId).toBe(c.id);
    expect(raw.items[0]).toMatchObject({
      productId: c.id,
      productName: '手打入库款名',
      costPrice: 33,
      dropshipPrice: 30,
      quantity: 2,
      color: '黑',
      size: 'M',
    });
  });

  it('单款改为未知款名时清空主表与明细商品关联并把成本归零', async () => {
    const { a } = await createProducts();
    const order = await orders.create(
      baseDto({ productId: a.id }),
      'creator',
    );

    const updated = await orders.update(
      order.id,
      { productName: '不存在的未建档新款' },
      'tester',
    );

    expect(updated).toMatchObject({
      productId: null,
      productName: '不存在的未建档新款',
      dropshipPrice: 30,
      quantity: 2,
      quoteAmount: 65,
    });
    const raw = await snapshotOrder(order.id);
    expect(raw.productId).toBeNull();
    expect(raw.items[0]).toMatchObject({
      productId: null,
      productName: '不存在的未建档新款',
      costPrice: 0,
      dropshipPrice: 30,
      quantity: 2,
    });
  });

  it('单款改为指定但不存在的 productId 时清空关联并成本归零，不保留旧成本', async () => {
    const { a } = await createProducts();
    const order = await orders.create(
      baseDto({ productId: a.id }),
      'creator',
    );

    const updated = await orders.update(
      order.id,
      { productId: 99999 },
      'tester',
    );

    expect(updated.productId).toBeNull();
    const raw = await snapshotOrder(order.id);
    expect(raw.productId).toBeNull();
    expect(raw.items[0]).toMatchObject({
      productId: null,
      costPrice: 0,
      productName: 'A款',
    });
  });

  it('无明细旧单更新数量/代发价/邮费/款名后主表与报价同步，不伪造明细', async () => {
    const { b } = await createProducts();
    const legacy = await prisma.salesOrder.create({
      data: {
        orderNo: 'LEGACY-UPDATE-1',
        status: 'STALL_PREPARING',
        productName: 'A款',
        productId: null,
        color: '黑',
        size: 'M',
        quantity: 2,
        dropshipPrice: 30,
        freight: 5,
        quoteAmount: 65,
        receiverName: '张三',
        receiverPhone: '13800138000',
        province: '浙江省',
        city: '杭州市',
        district: '西湖区',
        address: '文三路100号',
      },
    });

    const updated = await orders.update(
      legacy.id,
      {
        productName: b.name,
        quantity: 4,
        dropshipPrice: 45,
        freight: 7,
        buyerNote: '旧单更新',
      },
      'tester',
    );

    expect(updated).toMatchObject({
      productId: b.id,
      productName: b.name,
      quantity: 4,
      dropshipPrice: 45,
      freight: 7,
      quoteAmount: 187,
      buyerNote: '旧单更新',
    });
    const raw = await snapshotOrder(legacy.id);
    expect(raw).toMatchObject({
      productId: b.id,
      productName: b.name,
      quantity: 4,
      dropshipPrice: 45,
      freight: 7,
      quoteAmount: 187,
    });
    expect(raw.items).toHaveLength(0);
    expect(raw.logs.at(-1)).toMatchObject({
      action: 'UPDATE',
      operator: 'tester',
    });
  });

  it('非备货阶段仍拒绝单款 SKU 修改但允许非 SKU 收件信息编辑', async () => {
    const { a } = await createProducts();
    const order = await orders.create(
      baseDto({ productId: a.id }),
      'creator',
    );
    await prisma.salesOrder.update({
      where: { id: order.id },
      data: { status: 'ARRIVED' },
    });
    const before = await snapshotOrder(order.id);

    await expect(
      orders.update(order.id, { quantity: 3 }, 'tester'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(await snapshotOrder(order.id)).toEqual(before);

    const updated = await orders.update(
      order.id,
      { receiverName: '王五', buyerNote: '只改收件备注' },
      'tester',
    );
    expect(updated).toMatchObject({
      receiverName: '王五',
      buyerNote: '只改收件备注',
      quantity: 2,
      quoteAmount: 65,
    });
    const raw = await snapshotOrder(order.id);
    expect(raw.items[0]).toMatchObject({ quantity: 2, dropshipPrice: 30 });
    expect(raw.logs.at(-1)).toMatchObject({
      action: 'UPDATE',
      operator: 'tester',
    });
  });
});
