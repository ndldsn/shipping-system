import { BadRequestException } from '@nestjs/common';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaService } from '../prisma/prisma.service.js';
import { NumberingService } from '../shared/numbering/numbering.service.js';
import { OrderFlowService } from '../shared/order-state/order-flow.service.js';
import { AftersalesService } from './aftersales.service.js';

/**
 * 真实 SQLite 集成测试：在系统临时目录执行 prisma db push 建库，
 * PrismaService 显式指向临时库；全程不读写 server/prisma/dev.db。
 */
const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let tempDir = '';
let dbUrl = '';
let prisma: PrismaService;
let service: AftersalesService;
let orderSeq = 0;

interface OrderOverrides {
  status?: string;
  quoteAmount?: number;
  refundAmount?: number | null;
  refundType?: string | null;
  refundedAt?: Date | null;
}

async function createOrder(overrides: OrderOverrides = {}) {
  const quoteAmount = overrides.quoteAmount ?? 100;
  orderSeq += 1;
  return prisma.salesOrder.create({
    data: {
      orderNo: `IT${String(orderSeq).padStart(4, '0')}`,
      status: overrides.status ?? 'STALL_PREPARING',
      productName: '测试款',
      color: '黑色',
      size: 'M',
      quantity: 1,
      dropshipPrice: quoteAmount,
      freight: 0,
      quoteAmount,
      receiverName: '测试客户',
      receiverPhone: '13800138000',
      province: '浙江省',
      city: '杭州市',
      district: '西湖区',
      address: '测试路 1 号',
      refundAmount: overrides.refundAmount ?? null,
      refundType: overrides.refundType ?? null,
      refundedAt: overrides.refundedAt ?? null,
    },
  });
}

async function createTicket(
  orderId: number,
  extra: { type?: string; reason?: string; refundAmount?: number } = {},
) {
  return service.create(
    orderId,
    {
      orderId,
      type: extra.type ?? 'RETURN',
      reason: extra.reason ?? '测试售后原因',
      refundAmount: extra.refundAmount,
    },
    'tester',
  );
}

async function seedLog(
  orderId: number,
  action: string,
  fromStatus: string | null,
  toStatus: string,
  note?: string,
) {
  return prisma.orderLog.create({
    data: { orderId, action, fromStatus, toStatus, operator: 'tester', note },
  });
}

async function snapshot(orderId: number) {
  const [order, aftersales, logs] = await Promise.all([
    prisma.salesOrder.findUniqueOrThrow({ where: { id: orderId } }),
    prisma.aftersale.findMany({ where: { orderId }, orderBy: { id: 'asc' } }),
    prisma.orderLog.findMany({ where: { orderId }, orderBy: { id: 'asc' } }),
  ]);
  return { order, aftersales, logs };
}

async function expectBadRequest(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    return (error as Error).message;
  }
  throw new Error('预期抛出 BadRequestException，但调用成功返回');
}

beforeAll(() => {
  tempDir = mkdtempSync(path.join(tmpdir(), 'aftersales-it-'));
  const dbFile = path.join(tempDir, 'test.db');
  dbUrl = `file:${dbFile.replace(/\\/g, '/')}`;
  if (dbUrl.includes('dev.db')) throw new Error('测试库不得指向 dev.db');
  const prismaCli = path.join(serverRoot, 'node_modules', 'prisma', 'build', 'index.js');
  execFileSync(
    process.execPath,
    [
      prismaCli,
      'db',
      'push',
      '--skip-generate',
      '--schema',
      path.join(serverRoot, 'prisma', 'schema.prisma'),
    ],
    {
      cwd: serverRoot,
      env: { ...process.env, DATABASE_URL: dbUrl },
      stdio: 'pipe',
      timeout: 60_000,
    },
  );
  prisma = new PrismaService({ datasources: { db: { url: dbUrl } } });
  service = new AftersalesService(
    prisma,
    new OrderFlowService(prisma),
    new NumberingService(prisma),
  );
}, 90_000);

afterAll(async () => {
  if (prisma) await prisma.$disconnect();
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS fail_open_log');
  await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS fail_close_log');
    await prisma.orderLog.deleteMany();
    await prisma.aftersale.deleteMany();
    await prisma.revisit.deleteMany();
    await prisma.logisticsLeg.deleteMany();
    await prisma.salesOrder.deleteMany();
  await prisma.setting.deleteMany();
});

afterEach(async () => {
  await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS fail_open_log');
  await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS fail_close_log');
});

describe('AftersalesService 退款不变量', () => {
  it('100 元订单连续两次部分退款 80：第二次拒绝，且订单/售后/日志无任何部分修改', async () => {
    const order = await createOrder();
    const firstTicket = await createTicket(order.id);

    const first = await service.close(
      firstTicket.id,
      { result: 'PARTIAL_REFUND', refundAmount: 80 },
      'tester',
    );
    expect(first.status).toBe('CLOSED');
    expect(first.result).toBe('PARTIAL_REFUND');
    expect(first.refundAmount).toBe(80);
    const afterFirst = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(afterFirst.status).toBe('STALL_PREPARING');
    expect(afterFirst.refundAmount).toBe(80);
    expect(afterFirst.refundType).toBe('PARTIAL');
    expect(afterFirst.refundedAt).toBeInstanceOf(Date);

    const secondTicket = await createTicket(order.id, { refundAmount: 80 });
    const before = await snapshot(order.id);
    expect(before.order.status).toBe('AFTER_SALE');

    const message = await expectBadRequest(
      service.close(secondTicket.id, { result: 'PARTIAL_REFUND', refundAmount: 80 }, 'tester'),
    );
    expect(message).toMatch(/剩余可退/);
    expect(message).toContain('20.00');

    const after = await snapshot(order.id);
    expect(after).toEqual(before);
    expect(after.order.refundAmount).toBe(80);
    expect(after.order.refundType).toBe('PARTIAL');
    expect(after.order.status).toBe('AFTER_SALE');
    const secondRow = after.aftersales.find((a) => a.id === secondTicket.id);
    expect(secondRow).toMatchObject({
      status: 'OPEN',
      result: null,
      refundAmount: 80,
      handledAt: null,
      handlerNote: null,
    });
    expect(after.logs.filter((l) => l.action === 'AFTERSALE_CLOSE')).toHaveLength(1);
  });

  it('100 元订单选择 REFUNDED 只填 1 元被拒绝且无部分修改', async () => {
    const order = await createOrder();
    const ticket = await createTicket(order.id);
    const before = await snapshot(order.id);

    const message = await expectBadRequest(
      service.close(ticket.id, { result: 'REFUNDED', refundAmount: 1 }, 'tester'),
    );
    expect(message).toMatch(/剩余可退/);
    expect(message).toContain('100.00');

    const after = await snapshot(order.id);
    expect(after).toEqual(before);
    expect(after.order.status).toBe('AFTER_SALE');
    expect(after.order.refundAmount).toBeNull();
    expect(after.order.refundType).toBeNull();
    expect(after.order.refundedAt).toBeNull();
    expect(after.aftersales[0]).toMatchObject({
      status: 'OPEN',
      result: null,
      handledAt: null,
      handlerNote: null,
    });
    expect(after.logs.map((l) => l.action)).toEqual(['AFTERSALE_OPEN']);
  });

  it('REFUNDED 金额等于剩余可退（已部分退 30 后填 70）成功并进入终态 REFUNDED', async () => {
    const order = await createOrder();
    const firstTicket = await createTicket(order.id);
    await service.close(firstTicket.id, { result: 'PARTIAL_REFUND', refundAmount: 30 }, 'tester');

    const secondTicket = await createTicket(order.id);
    const closed = await service.close(
      secondTicket.id,
      { result: 'REFUNDED', refundAmount: 70 },
      'alice',
    );
    expect(closed.status).toBe('CLOSED');
    expect(closed.result).toBe('REFUNDED');
    expect(closed.refundAmount).toBe(70);
    expect(closed.handledAt).toBeInstanceOf(Date);
    const closedRow = await prisma.aftersale.findUniqueOrThrow({ where: { id: secondTicket.id } });
    expect(closedRow.handledBy).toBe('alice');

    const updated = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(updated.status).toBe('REFUNDED');
    expect(updated.refundType).toBe('FULL');
    expect(updated.refundAmount).toBe(100);
    expect(updated.refundedAt).toBeInstanceOf(Date);

    const closeLogs = await prisma.orderLog.findMany({
      where: { orderId: order.id, action: 'AFTERSALE_CLOSE' },
      orderBy: { id: 'asc' },
    });
    expect(closeLogs).toHaveLength(2);
    expect(closeLogs[1]).toMatchObject({
      fromStatus: 'AFTER_SALE',
      toStatus: 'REFUNDED',
    });
  });

  it('PARTIAL_REFUND 金额等于剩余可退（100 元订单填 100）被拒绝并提示选择全额', async () => {
    const order = await createOrder();
    const ticket = await createTicket(order.id);
    const before = await snapshot(order.id);

    const message = await expectBadRequest(
      service.close(ticket.id, { result: 'PARTIAL_REFUND', refundAmount: 100 }, 'tester'),
    );
    expect(message).toMatch(/剩余可退/);
    expect(message).toMatch(/全额/);
    expect(message).toContain('100.00');

    const after = await snapshot(order.id);
    expect(after).toEqual(before);
    expect(after.order.status).toBe('AFTER_SALE');
    expect(after.order.refundAmount).toBeNull();
  });

  it('浮点金额按分舍入：0.3 元订单部分退 0.1 后可全额退剩余 0.2', async () => {
    const order = await createOrder({ quoteAmount: 0.3 });
    const firstTicket = await createTicket(order.id);
    const first = await service.close(
      firstTicket.id,
      { result: 'PARTIAL_REFUND', refundAmount: 0.1 },
      'tester',
    );
    expect(first.refundAmount).toBe(0.1);
    let updated = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(updated.refundAmount).toBe(0.1);
    expect(updated.refundType).toBe('PARTIAL');

    const secondTicket = await createTicket(order.id);
    const second = await service.close(
      secondTicket.id,
      { result: 'REFUNDED', refundAmount: 0.2 },
      'tester',
    );
    expect(second.result).toBe('REFUNDED');
    updated = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(updated.status).toBe('REFUNDED');
    expect(updated.refundAmount).toBe(0.3);
    expect(updated.refundType).toBe('FULL');
  });

  it('一次性部分退款成功：订单累计/类型/最近退款时间与售后处理字段同步更新', async () => {
    const order = await createOrder({ status: 'RECEIVED' });
    await seedLog(order.id, 'SHIP', 'STALL_PREPARING', 'SHIPPED');
    await seedLog(order.id, 'RECEIVE', 'SHIPPED', 'RECEIVED');
    const ticket = await createTicket(order.id);
    const startedAt = Date.now();

    const closed = await service.close(
      ticket.id,
      { result: 'PARTIAL_REFUND', refundAmount: 30, handlerNote: '部分退款测试' },
      'alice',
    );
    const finishedAt = Date.now();
    expect(closed.status).toBe('CLOSED');
    expect(closed.result).toBe('PARTIAL_REFUND');
    expect(closed.refundAmount).toBe(30);
    expect(closed.handlerNote).toBe('部分退款测试');
    expect(closed.handledAt).toBeInstanceOf(Date);
    const closedRow = await prisma.aftersale.findUniqueOrThrow({ where: { id: ticket.id } });
    expect(closedRow.handledBy).toBe('alice');

    const updated = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(updated.status).toBe('RECEIVED');
    expect(updated.refundAmount).toBe(30);
    expect(updated.refundType).toBe('PARTIAL');
    expect(updated.refundedAt).toBeInstanceOf(Date);
    expect(updated.refundedAt!.getTime()).toBeGreaterThanOrEqual(startedAt);
    expect(updated.refundedAt!.getTime()).toBeLessThanOrEqual(finishedAt);
    expect(updated.quoteAmount).toBe(100);
    expect(updated.freight).toBe(0);
    expect(updated.receiverName).toBe('测试客户');
    expect(updated.refundedAt!.getTime()).toBe(closed.handledAt!.getTime());

    expect(closed.order).toMatchObject({ status: 'RECEIVED', quoteAmount: 100 });
    const closeLog = await prisma.orderLog.findFirstOrThrow({
      where: { orderId: order.id, action: 'AFTERSALE_CLOSE' },
    });
    expect(closeLog).toMatchObject({
      fromStatus: 'AFTER_SALE',
      toStatus: 'RECEIVED',
      operator: 'alice',
    });
    expect(closeLog.note).toContain('¥30');
  });

  it('已有部分退款后再关闭其它结果，不改变订单退款金额/类型/最近退款时间', async () => {
    const order = await createOrder();
    const firstTicket = await createTicket(order.id);
    await service.close(firstTicket.id, { result: 'PARTIAL_REFUND', refundAmount: 30 }, 'tester');
    const afterRefund = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
    const refundedAt = afterRefund.refundedAt;
    expect(refundedAt).toBeInstanceOf(Date);

    const secondTicket = await createTicket(order.id, { refundAmount: 20 });
    const closed = await service.close(
      secondTicket.id,
      { result: 'EXCHANGED', handlerNote: '换货完成' },
      'tester',
    );
    expect(closed.result).toBe('EXCHANGED');
    expect(closed.refundAmount).toBe(20);

    const updated = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(updated.status).toBe('STALL_PREPARING');
    expect(updated.refundAmount).toBe(30);
    expect(updated.refundType).toBe('PARTIAL');
    expect(updated.refundedAt?.getTime()).toBe(refundedAt!.getTime());
  });

  it.each([99.99, 100.01])(
    'REFUNDED 必须分厘不差结清剩余：100 元订单填 %s 被拒且无部分修改',
    async (amount) => {
      const order = await createOrder();
      const ticket = await createTicket(order.id);
      const before = await snapshot(order.id);
      const message = await expectBadRequest(
        service.close(ticket.id, { result: 'REFUNDED', refundAmount: amount }, 'tester'),
      );
      expect(message).toMatch(/剩余可退/);
      expect(message).toContain('100.00');
      const after = await snapshot(order.id);
      expect(after).toEqual(before);
      expect(after.order.status).toBe('AFTER_SALE');
      expect(after.order.refundAmount).toBeNull();
      expect(after.order.refundType).toBeNull();
      expect(after.order.refundedAt).toBeNull();
    },
  );

  it('已有部分退款 30 后，REFUNDED 少退 1 分（69.99）被拒，须结清剩余 70', async () => {
    const order = await createOrder();
    const firstTicket = await createTicket(order.id);
    await service.close(firstTicket.id, { result: 'PARTIAL_REFUND', refundAmount: 30 }, 'tester');
    const secondTicket = await createTicket(order.id);
    const before = await snapshot(order.id);
    const amount = 69.99;
    const message = await expectBadRequest(
      service.close(secondTicket.id, { result: 'REFUNDED', refundAmount: amount }, 'tester'),
    );
    expect(message).toMatch(/剩余可退/);
    expect(message).toContain('70.00');
    expect(await snapshot(order.id)).toEqual(before);
  });

  it('100 元订单序列 80 → 部分 20（拒绝）→ 部分 19.99 → 部分 0.01（拒绝）→ 全额 0.01：累计始终 ≤100 且最终结清', async () => {
    const order = await createOrder();
    const firstTicket = await createTicket(order.id);
    await service.close(firstTicket.id, { result: 'PARTIAL_REFUND', refundAmount: 80 }, 'tester');
    let current = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(current.refundAmount).toBe(80);
    expect(current.status).toBe('STALL_PREPARING');

    const secondTicket = await createTicket(order.id);
    const equalMessage = await expectBadRequest(
      service.close(secondTicket.id, { result: 'PARTIAL_REFUND', refundAmount: 20 }, 'tester'),
    );
    expect(equalMessage).toMatch(/剩余可退/);
    expect(equalMessage).toContain('20.00');
    current = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(current.refundAmount).toBe(80);
    expect(current.status).toBe('AFTER_SALE');

    const second = await service.close(
      secondTicket.id,
      { result: 'PARTIAL_REFUND', refundAmount: 19.99 },
      'tester',
    );
    expect(second.refundAmount).toBe(19.99);
    current = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(current.refundAmount).toBe(99.99);
    expect(current.refundType).toBe('PARTIAL');
    expect(current.status).toBe('STALL_PREPARING');

    const thirdTicket = await createTicket(order.id);
    const centPartialMessage = await expectBadRequest(
      service.close(thirdTicket.id, { result: 'PARTIAL_REFUND', refundAmount: 0.01 }, 'tester'),
    );
    expect(centPartialMessage).toMatch(/剩余可退/);
    expect(centPartialMessage).toContain('0.01');
    current = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(current.refundAmount).toBe(99.99);
    expect(current.status).toBe('AFTER_SALE');

    const third = await service.close(
      thirdTicket.id,
      { result: 'REFUNDED', refundAmount: 0.01 },
      'tester',
    );
    expect(third.result).toBe('REFUNDED');
    expect(third.refundAmount).toBe(0.01);
    current = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(current.refundAmount).toBe(100);
    expect(current.refundType).toBe('FULL');
    expect(current.status).toBe('REFUNDED');
    expect(current.refundAmount!).toBeLessThanOrEqual(100.01);
  });

  it('历史已超退数据（报价 100 已退 160）拒绝任何再次退款，累计不再增长', async () => {
    const order = await createOrder({ refundAmount: 160, refundType: 'PARTIAL', refundedAt: new Date() });
    const ticket = await createTicket(order.id);
    const before = await snapshot(order.id);
    const message = await expectBadRequest(
      service.close(ticket.id, { result: 'PARTIAL_REFUND', refundAmount: 0.01 }, 'tester'),
    );
    expect(message).toMatch(/剩余可退/);
    expect(message).toContain('0.00');
    const after = await snapshot(order.id);
    expect(after).toEqual(before);
    expect(after.order.refundAmount).toBe(160);
    expect(after.order.status).toBe('AFTER_SALE');
  });

  it('重复关闭已关闭售后单被拒，不重复累计退款也不重复写关闭日志', async () => {
    const order = await createOrder();
    const ticket = await createTicket(order.id);
    await service.close(ticket.id, { result: 'PARTIAL_REFUND', refundAmount: 30 }, 'tester');
    const before = await snapshot(order.id);

    const message = await expectBadRequest(
      service.close(ticket.id, { result: 'REFUNDED', refundAmount: 70 }, 'tester'),
    );
    expect(message).toMatch(/已关闭/);
    const after = await snapshot(order.id);
    expect(after).toEqual(before);
    expect(after.order.refundAmount).toBe(30);
    expect(after.order.refundType).toBe('PARTIAL');
    expect(after.order.status).toBe('STALL_PREPARING');
    expect(after.logs.filter((l) => l.action === 'AFTERSALE_CLOSE')).toHaveLength(1);
  });
});

describe('AftersalesService 状态恢复与入口', () => {
  it('删除备货中订单的未关闭售后单：恢复 STALL_PREPARING 而不是 RECEIVED', async () => {
    const order = await createOrder({ status: 'STALL_PREPARING' });
    const ticket = await createTicket(order.id);
    const opened = await prisma.orderLog.findFirstOrThrow({
      where: { orderId: order.id, action: 'AFTERSALE_OPEN' },
    });
    expect(opened).toMatchObject({
      fromStatus: 'STALL_PREPARING',
      toStatus: 'AFTER_SALE',
    });

    const result = await service.remove(ticket.id, 'tester');
    expect(result).toEqual({ id: ticket.id, deleted: true });

    const updated = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(updated.status).toBe('STALL_PREPARING');
    expect(await prisma.aftersale.findUnique({ where: { id: ticket.id } })).toBeNull();
    const deleteLog = await prisma.orderLog.findFirstOrThrow({
      where: { orderId: order.id, action: 'AFTERSALE_DELETE' },
    });
    expect(deleteLog).toMatchObject({
      fromStatus: 'AFTER_SALE',
      toStatus: 'STALL_PREPARING',
      operator: 'tester',
    });
    expect(await prisma.orderLog.count({ where: { orderId: order.id, toStatus: 'RECEIVED' } })).toBe(0);
  });

  it('历史前态 QC_FAILED 开售后删除：恢复 QC_FAILED', async () => {
    const order = await createOrder({ status: 'QC_FAILED' });
    const ticket = await createTicket(order.id);
    expect((await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(
      'AFTER_SALE',
    );

    await service.remove(ticket.id, 'tester');
    const updated = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(updated.status).toBe('QC_FAILED');
    const deleteLog = await prisma.orderLog.findFirstOrThrow({
      where: { orderId: order.id, action: 'AFTERSALE_DELETE' },
    });
    expect(deleteLog).toMatchObject({ fromStatus: 'AFTER_SALE', toStatus: 'QC_FAILED' });
  });

  it('已发货前态 SHIPPED 关闭 EXCHANGED：恢复 SHIPPED，不伪造已签收', async () => {
    const order = await createOrder({ status: 'SHIPPED' });
    await seedLog(order.id, 'SHIP', 'STALL_PREPARING', 'SHIPPED');
    const ticket = await createTicket(order.id);
    const closed = await service.close(ticket.id, { result: 'EXCHANGED' }, 'tester');
    expect(closed.status).toBe('CLOSED');
    expect(closed.result).toBe('EXCHANGED');
    const updated = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(updated.status).toBe('SHIPPED');
    expect(updated.refundAmount).toBeNull();
    expect(updated.refundType).toBeNull();
    expect(updated.refundedAt).toBeNull();
    const closeLog = await prisma.orderLog.findFirstOrThrow({
      where: { orderId: order.id, action: 'AFTERSALE_CLOSE' },
    });
    expect(closeLog).toMatchObject({ fromStatus: 'AFTER_SALE', toStatus: 'SHIPPED' });
  });

  it.each(['EXCHANGED', 'RESENT', 'REJECTED'])(
    '已签收前态关闭 %s：回到 RECEIVED 且不产生退款字段',
    async (result) => {
      const order = await createOrder({ status: 'RECEIVED' });
      await seedLog(order.id, 'SHIP', 'STALL_PREPARING', 'SHIPPED');
      await seedLog(order.id, 'RECEIVE', 'SHIPPED', 'RECEIVED');
      const ticket = await createTicket(order.id);

      const closed = await service.close(ticket.id, { result }, 'tester');
      expect(closed.result).toBe(result);
      expect(closed.refundAmount).toBeNull();
      const updated = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
      expect(updated.status).toBe('RECEIVED');
      expect(updated.refundAmount).toBeNull();
      expect(updated.refundType).toBeNull();
      expect(updated.refundedAt).toBeNull();
      const closeLog = await prisma.orderLog.findFirstOrThrow({
        where: { orderId: order.id, action: 'AFTERSALE_CLOSE' },
      });
      expect(closeLog).toMatchObject({ fromStatus: 'AFTER_SALE', toStatus: 'RECEIVED' });
    },
  );

  it.each(['SHIPPED', 'RECEIVED', 'LOGISTICS_EXCEPTION', 'PARTIALLY_SHIPPED'])(
    '已交货前态 %s 可开售后，部分退款关闭后恢复该真实前态',
    async (status) => {
      const order = await createOrder({ status });
      await seedLog(order.id, 'SHIP', 'STALL_PREPARING', 'PARTIALLY_SHIPPED');
      const ticket = await createTicket(order.id);
      const opened = await prisma.orderLog.findFirstOrThrow({
        where: { orderId: order.id, action: 'AFTERSALE_OPEN' },
      });
      expect(opened).toMatchObject({ fromStatus: status, toStatus: 'AFTER_SALE' });

      const closed = await service.close(
        ticket.id,
        { result: 'PARTIAL_REFUND', refundAmount: 10 },
        'tester',
      );
      expect(closed.result).toBe('PARTIAL_REFUND');
      expect(closed.refundAmount).toBe(10);
      const updated = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
      expect(updated.status).toBe(status);
      expect(updated.refundAmount).toBe(10);
      expect(updated.refundType).toBe('PARTIAL');
      expect(updated.refundedAt).toBeInstanceOf(Date);
      const closeLog = await prisma.orderLog.findFirstOrThrow({
        where: { orderId: order.id, action: 'AFTERSALE_CLOSE' },
      });
      expect(closeLog).toMatchObject({ fromStatus: 'AFTER_SALE', toStatus: status });
    },
  );

  it('REFUNDED 与 CANCELLED 保持终态映射且不受开单前态影响', async () => {
    const refundOrder = await createOrder({ status: 'RECEIVED' });
    await seedLog(refundOrder.id, 'SHIP', 'STALL_PREPARING', 'SHIPPED');
    const refundTicket = await createTicket(refundOrder.id);
    await service.close(refundTicket.id, { result: 'REFUNDED', refundAmount: 100 }, 'tester');
    expect(
      (await prisma.salesOrder.findUniqueOrThrow({ where: { id: refundOrder.id } })).status,
    ).toBe('REFUNDED');

    const cancelOrder = await createOrder({ status: 'STALL_PREPARING' });
    const cancelTicket = await createTicket(cancelOrder.id);
    await service.close(cancelTicket.id, { result: 'CANCELLED' }, 'tester');
    const cancelled = await prisma.salesOrder.findUniqueOrThrow({ where: { id: cancelOrder.id } });
    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled.refundAmount).toBeNull();
    expect(cancelled.refundType).toBeNull();
    expect(cancelled.refundedAt).toBeNull();
    const cancelLog = await prisma.orderLog.findFirstOrThrow({
      where: { orderId: cancelOrder.id, action: 'AFTERSALE_CLOSE' },
    });
    expect(cancelLog).toMatchObject({ fromStatus: 'AFTER_SALE', toStatus: 'CANCELLED' });
  });

  it('撤回发货后残留历史 SHIP 日志，未发货前态开售后关闭不被误判为 RECEIVED', async () => {
    const order = await createOrder({ status: 'STALL_PREPARING' });
    await seedLog(order.id, 'SHIP', 'STALL_PREPARING', 'SHIPPED', '曾经发货');
    await seedLog(order.id, 'UNSHIP', 'SHIPPED', 'STALL_PREPARING', '撤回发货');
    const ticket = await createTicket(order.id);
    const closed = await service.close(ticket.id, { result: 'EXCHANGED' }, 'tester');
    expect(closed.result).toBe('EXCHANGED');

    const updated = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(updated.status).toBe('STALL_PREPARING');
    const closeLog = await prisma.orderLog.findFirstOrThrow({
      where: { orderId: order.id, action: 'AFTERSALE_CLOSE' },
    });
    expect(closeLog).toMatchObject({ fromStatus: 'AFTER_SALE', toStatus: 'STALL_PREPARING' });
    expect(
      await prisma.orderLog.count({
        where: { orderId: order.id, action: 'SHIP', toStatus: 'RECEIVED' },
      }),
    ).toBe(0);
  });

  it('撤回发货后残留历史 SHIP 日志，删除未关闭售后单仍回 STALL_PREPARING', async () => {
    const order = await createOrder({ status: 'STALL_PREPARING' });
    await seedLog(order.id, 'SHIP', 'STALL_PREPARING', 'SHIPPED');
    await seedLog(order.id, 'UNSHIP', 'SHIPPED', 'STALL_PREPARING');
    const ticket = await createTicket(order.id);
    await service.remove(ticket.id, 'tester');
    const updated = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(updated.status).toBe('STALL_PREPARING');
    const deleteLog = await prisma.orderLog.findFirstOrThrow({
      where: { orderId: order.id, action: 'AFTERSALE_DELETE' },
    });
    expect(deleteLog).toMatchObject({ fromStatus: 'AFTER_SALE', toStatus: 'STALL_PREPARING' });
  });

  it('历史日志缺失 fromStatus：整单撤回后再次真实发货的 SHIP 有效，关闭后回 RECEIVED', async () => {
    const order = await createOrder({ status: 'AFTER_SALE' });
    await seedLog(order.id, 'SHIP', 'STALL_PREPARING', 'SHIPPED', '第一次发货');
    await seedLog(order.id, 'UNSHIP', 'SHIPPED', 'STALL_PREPARING', '整单撤回');
    await seedLog(order.id, 'SHIP', 'STALL_PREPARING', 'SHIPPED', '第二次发货');
    await seedLog(order.id, 'AFTERSALE_OPEN', null, 'AFTER_SALE', '历史开单日志缺前态');
    const legacyTicket = await prisma.aftersale.create({
      data: {
        aftersaleNo: 'SH00009101',
        orderId: order.id,
        type: 'RETURN',
        reason: '历史售后',
        status: 'OPEN',
      },
    });
    await service.close(legacyTicket.id, { result: 'EXCHANGED' }, 'tester');
    const updated = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(updated.status).toBe('RECEIVED');
    const closeLog = await prisma.orderLog.findFirstOrThrow({
      where: { orderId: order.id, action: 'AFTERSALE_CLOSE' },
    });
    expect(closeLog).toMatchObject({ fromStatus: 'AFTER_SALE', toStatus: 'RECEIVED' });
  });

  it('历史日志缺失 fromStatus：只有已整单撤回的 SHIP（物流已作废）时关闭回 STALL_PREPARING', async () => {
    const order = await createOrder({ status: 'AFTER_SALE' });
    await seedLog(order.id, 'SHIP', 'STALL_PREPARING', 'PARTIALLY_SHIPPED', '曾经部分发货');
    await seedLog(order.id, 'UNSHIP', 'PARTIALLY_SHIPPED', 'STALL_PREPARING', '整单撤回');
    await seedLog(order.id, 'AFTERSALE_OPEN', null, 'AFTER_SALE', '历史开单日志缺前态');
    const cancelledLeg = await prisma.logisticsLeg.create({
      data: { orderId: order.id, legType: 'outbound', status: 'CANCELLED' },
    });
    const legacyTicket = await prisma.aftersale.create({
      data: {
        aftersaleNo: 'SH00009102',
        orderId: order.id,
        type: 'RETURN',
        reason: '历史售后',
        status: 'HANDLING',
      },
    });
    await service.close(legacyTicket.id, { result: 'PARTIAL_REFUND', refundAmount: 10 }, 'tester');
    const updated = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(updated.status).toBe('STALL_PREPARING');
    expect(updated.refundAmount).toBe(10);
    expect(cancelledLeg.status).toBe('CANCELLED');
    const closeLog = await prisma.orderLog.findFirstOrThrow({
      where: { orderId: order.id, action: 'AFTERSALE_CLOSE' },
    });
    expect(closeLog).toMatchObject({ fromStatus: 'AFTER_SALE', toStatus: 'STALL_PREPARING' });
  });

  it('历史日志缺失 fromStatus 且无 SHIP 日志：仍有效的对客物流兜底判为已交货，回 RECEIVED', async () => {
    const order = await createOrder({ status: 'AFTER_SALE' });
    await seedLog(order.id, 'AFTERSALE_OPEN', null, 'AFTER_SALE', '历史开单日志缺前态');
    await prisma.logisticsLeg.create({
      data: { orderId: order.id, legType: 'outbound', status: 'SHIPPED' },
    });
    const legacyTicket = await prisma.aftersale.create({
      data: {
        aftersaleNo: 'SH00009103',
        orderId: order.id,
        type: 'RETURN',
        reason: '历史售后',
        status: 'OPEN',
      },
    });
    await service.close(legacyTicket.id, { result: 'REJECTED' }, 'tester');
    const updated = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(updated.status).toBe('RECEIVED');
    const closeLog = await prisma.orderLog.findFirstOrThrow({
      where: { orderId: order.id, action: 'AFTERSALE_CLOSE' },
    });
    expect(closeLog).toMatchObject({ fromStatus: 'AFTER_SALE', toStatus: 'RECEIVED' });
  });

  it.each(['SHIPPED', 'RECEIVED', 'PARTIALLY_SHIPPED', 'LOGISTICS_EXCEPTION'])(
    '删除已交货前态 %s 的未关闭售后单：恢复该真实前态',
    async (status) => {
      const order = await createOrder({ status });
      await seedLog(order.id, 'SHIP', 'STALL_PREPARING', 'SHIPPED');
      const ticket = await createTicket(order.id);
      await service.remove(ticket.id, 'tester');
      const updated = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
      expect(updated.status).toBe(status);
      const deleteLog = await prisma.orderLog.findFirstOrThrow({
        where: { orderId: order.id, action: 'AFTERSALE_DELETE' },
      });
      expect(deleteLog).toMatchObject({ fromStatus: 'AFTER_SALE', toStatus: status });
    },
  );

  it('历史前态 QC_FAILED 非退款关闭：恢复 QC_FAILED 而不是 RECEIVED', async () => {
    const order = await createOrder({ status: 'QC_FAILED' });
    const ticket = await createTicket(order.id);
    const closed = await service.close(ticket.id, { result: 'REJECTED' }, 'tester');
    expect(closed.result).toBe('REJECTED');
    const updated = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(updated.status).toBe('QC_FAILED');
    const closeLog = await prisma.orderLog.findFirstOrThrow({
      where: { orderId: order.id, action: 'AFTERSALE_CLOSE' },
    });
    expect(closeLog).toMatchObject({ fromStatus: 'AFTER_SALE', toStatus: 'QC_FAILED' });
  });
});

describe('AftersalesService 事务原子性与并发', () => {
  it('创建售后单在同一事务内取号、建单、订单转 AFTER_SALE 并写日志', async () => {
    const order = await createOrder({ status: 'STALL_PREPARING' });
    const ticket = await createTicket(order.id);
    expect(ticket.aftersaleNo).toMatch(/^SH\d{6}\d{2}$/);
    expect(ticket.status).toBe('OPEN');
    const updated = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(updated.status).toBe('AFTER_SALE');
    const logs = await prisma.orderLog.findMany({ where: { orderId: order.id } });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      action: 'AFTERSALE_OPEN',
      fromStatus: 'STALL_PREPARING',
      toStatus: 'AFTER_SALE',
      operator: 'tester',
    });
    expect(logs[0].note).toContain(ticket.aftersaleNo);

    const message = await expectBadRequest(createTicket(order.id));
    expect(message).toContain('订单可开售后单');
    expect(await prisma.aftersale.count({ where: { orderId: order.id } })).toBe(1);
    expect(await prisma.orderLog.count({ where: { orderId: order.id } })).toBe(1);
  });

  it('该订单已有进行中售后单时拒绝再开单，不新建售后单/日志也不改订单状态', async () => {
    const order = await createOrder({ status: 'STALL_PREPARING' });
    const existing = await prisma.aftersale.create({
      data: {
        aftersaleNo: 'SH00000099',
        orderId: order.id,
        type: 'RETURN',
        reason: '历史进行中售后',
        status: 'HANDLING',
      },
    });
    const before = await snapshot(order.id);
    const message = await expectBadRequest(createTicket(order.id));
    expect(message).toMatch(/已有进行中的售后单/);
    expect(message).toContain(existing.aftersaleNo);
    const after = await snapshot(order.id);
    expect(after).toEqual(before);
    expect(after.order.status).toBe('STALL_PREPARING');
    expect(after.aftersales).toHaveLength(1);
    expect(after.logs).toHaveLength(0);
  });

  it('创建售后单最后写日志失败时全部回滚：不留孤儿售后单/日志，订单状态不变', async () => {
    const order = await createOrder({ status: 'STALL_PREPARING' });
    const before = await snapshot(order.id);
    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER fail_open_log
      BEFORE INSERT ON "OrderLog"
      WHEN NEW.action = 'AFTERSALE_OPEN'
      BEGIN
        SELECT RAISE(ABORT, 'injected open log failure');
      END
    `);
    try {
      await expect(createTicket(order.id)).rejects.toThrow();
    } finally {
      await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS fail_open_log');
    }
    const after = await snapshot(order.id);
    expect(after).toEqual(before);
    expect(after.aftersales).toHaveLength(0);
    expect(after.logs).toHaveLength(0);
    expect(after.order.status).toBe('STALL_PREPARING');
  });

  it('关闭售后单状态流转非法时整体回滚：售后单未关闭、订单退款字段/状态/日志不变', async () => {
    const order = await createOrder({ status: 'STALL_PREPARING' });
    const ticket = await createTicket(order.id);
    await prisma.salesOrder.update({ where: { id: order.id }, data: { status: 'REFUNDED' } });
    const before = await snapshot(order.id);

    const message = await expectBadRequest(
      service.close(ticket.id, { result: 'PARTIAL_REFUND', refundAmount: 30 }, 'tester'),
    );
    expect(message).toMatch(/不允许从/);
    const after = await snapshot(order.id);
    expect(after).toEqual(before);
    expect(after.aftersales[0]).toMatchObject({
      status: 'OPEN',
      result: null,
      refundAmount: null,
      handledAt: null,
      handledBy: null,
    });
    expect(after.order.refundAmount).toBeNull();
    expect(after.order.refundType).toBeNull();
    expect(after.order.refundedAt).toBeNull();
  });

  it('关闭售后单最后写 OrderLog 失败时整体回滚：订单退款字段与售后单 CLOSED 均不落库', async () => {
    const order = await createOrder({ status: 'STALL_PREPARING' });
    const ticket = await createTicket(order.id);
    const before = await snapshot(order.id);
    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER fail_close_log
      BEFORE INSERT ON "OrderLog"
      WHEN NEW.action = 'AFTERSALE_CLOSE'
      BEGIN
        SELECT RAISE(ABORT, 'injected close log failure');
      END
    `);
    try {
      await expect(
        service.close(ticket.id, { result: 'PARTIAL_REFUND', refundAmount: 30 }, 'tester'),
      ).rejects.toThrow();
    } finally {
      await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS fail_close_log');
    }
    const after = await snapshot(order.id);
    expect(after).toEqual(before);
    expect(after.order.status).toBe('AFTER_SALE');
    expect(after.order.refundAmount).toBeNull();
    expect(after.order.refundType).toBeNull();
    expect(after.order.refundedAt).toBeNull();
    expect(after.aftersales[0]).toMatchObject({
      status: 'OPEN',
      result: null,
      refundAmount: null,
      handledAt: null,
      handledBy: null,
    });
  });

  it('并发重复关闭同一售后单只成功一次，第二次失败且不重复退款/写日志', async () => {
    const order = await createOrder({ status: 'STALL_PREPARING' });
    const ticket = await createTicket(order.id);
    const results = await Promise.allSettled([
      service.close(ticket.id, { result: 'PARTIAL_REFUND', refundAmount: 80 }, 'alice'),
      service.close(ticket.id, { result: 'PARTIAL_REFUND', refundAmount: 80 }, 'bob'),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(BadRequestException);
    expect((rejected[0].reason as Error).message).toMatch(/已关闭|状态|冲突/);

    const updated = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(updated.refundAmount).toBe(80);
    expect(updated.refundType).toBe('PARTIAL');
    expect(updated.status).toBe('STALL_PREPARING');
    const row = await prisma.aftersale.findUniqueOrThrow({ where: { id: ticket.id } });
    expect(row).toMatchObject({
      status: 'CLOSED',
      result: 'PARTIAL_REFUND',
      refundAmount: 80,
    });
    expect(['alice', 'bob']).toContain(row.handledBy);
    const logs = await prisma.orderLog.findMany({
      where: { orderId: order.id },
      orderBy: { id: 'asc' },
    });
    const closeLogs = logs.filter((l) => l.action === 'AFTERSALE_CLOSE');
    expect(closeLogs).toHaveLength(1);
    expect(closeLogs[0].operator).toBe(row.handledBy);
    expect(closeLogs[0].note).toContain('¥80');
    expect(logs.filter((l) => l.action === 'AFTERSALE_OPEN')).toHaveLength(1);
  });
});

describe('AftersalesService 并发竞态加固', () => {
  it('同一订单两张历史未关闭售后并发各退 60：只成功一次，累计不超过报价', async () => {
    const order = await createOrder();
    const ticketA = await prisma.aftersale.create({
      data: { aftersaleNo: 'SH00009001', orderId: order.id, type: 'RETURN', reason: 'A', status: 'OPEN' },
    });
    const ticketB = await prisma.aftersale.create({
      data: { aftersaleNo: 'SH00009002', orderId: order.id, type: 'RETURN', reason: 'B', status: 'OPEN' },
    });
    await prisma.salesOrder.update({ where: { id: order.id }, data: { status: 'AFTER_SALE' } });
    const results = await Promise.allSettled([
      service.close(ticketA.id, { result: 'PARTIAL_REFUND', refundAmount: 60 }, 'alice'),
      service.close(ticketB.id, { result: 'PARTIAL_REFUND', refundAmount: 60 }, 'bob'),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    const updated = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
    const rows = await prisma.aftersale.findMany({ where: { orderId: order.id }, orderBy: { id: 'asc' } });
    expect(updated.refundAmount).toBe(60);
    expect(updated.status).toBe('STALL_PREPARING');
    expect(rows.filter((r) => r.status === 'CLOSED')).toHaveLength(1);
    expect(await prisma.orderLog.count({ where: { orderId: order.id, action: 'AFTERSALE_CLOSE' } })).toBe(1);
  });

  it('同一订单并发创建两张售后：只建一张，不产生两个进行中售后单', async () => {
    const order = await createOrder();
    const results = await Promise.allSettled([createTicket(order.id), createTicket(order.id)]);
    const rows = await prisma.aftersale.findMany({ where: { orderId: order.id } });
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect(rows.length).toBe(1);
    expect(await prisma.orderLog.count({ where: { orderId: order.id, action: 'AFTERSALE_OPEN' } })).toBe(1);
  });

  it('并发删除同一售后单只成功一次', async () => {
    const order = await createOrder();
    const ticket = await createTicket(order.id);
    const results = await Promise.allSettled([service.remove(ticket.id, 'a'), service.remove(ticket.id, 'b')]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const updated = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(updated.status).toBe('STALL_PREPARING');
    expect(await prisma.orderLog.count({ where: { orderId: order.id, action: 'AFTERSALE_DELETE' } })).toBe(1);
  });

  it('并发关闭与删除同一售后单只成功一次，状态/退款/日志一致', async () => {
    const order = await createOrder();
    const ticket = await createTicket(order.id);
    const results = await Promise.allSettled([service.close(ticket.id, { result: 'PARTIAL_REFUND', refundAmount: 30 }, 'a'), service.remove(ticket.id, 'b')]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const updated = await prisma.salesOrder.findUniqueOrThrow({ where: { id: order.id } });
    const row = await prisma.aftersale.findUnique({ where: { id: ticket.id } });
    const logs = await prisma.orderLog.findMany({ where: { orderId: order.id } });
    const terminal = logs.filter((l) => l.action === 'AFTERSALE_CLOSE' || l.action === 'AFTERSALE_DELETE');
    expect(terminal).toHaveLength(1);
    if (results[0].status === 'fulfilled') {
      expect(updated.status).toBe('STALL_PREPARING');
      expect(updated.refundAmount).toBe(30);
      expect(row).toMatchObject({ status: 'CLOSED', result: 'PARTIAL_REFUND', refundAmount: 30 });
      expect(terminal[0].action).toBe('AFTERSALE_CLOSE');
    } else {
      expect(updated.status).toBe('STALL_PREPARING');
      expect(updated.refundAmount).toBeNull();
      expect(row).toBeNull();
      expect(terminal[0].action).toBe('AFTERSALE_DELETE');
    }
  });
});
