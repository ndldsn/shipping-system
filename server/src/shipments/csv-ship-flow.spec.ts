import { ValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import * as bcrypt from 'bcryptjs';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../app.module.js';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * 集成验收（R-03 全链路）：CSV 导入（无明细）→ 确认 → 发货 → 撤回 → 再发货。
 * 真实 HTTP + 临时 SQLite，绝不触碰 prisma/dev.db。
 */
const serverRoot = resolve(import.meta.dirname, '../..');
const schemaPath = join(serverRoot, 'prisma', 'schema.prisma');
const prismaCli = join(serverRoot, 'node_modules', 'prisma', 'build', 'index.js');
const PASSWORD = 'csv-flow-pw-123';

let app: INestApplication;
let prisma: PrismaService;
let auth: string;
let tempDir: string;
let originalDatabaseUrl: string | undefined;

const CHECKLIST = {
  goodsMatch: true,
  nameMatch: true,
  phoneMatch: true,
  addressMatch: true,
};

function api() {
  return request(app.getHttpServer());
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'csv-ship-flow-'));
  const dbUrl = `file:${join(tempDir, 'test.db').replace(/\\/g, '/')}`;
  execFileSync(
    process.execPath,
    [prismaCli, 'db', 'push', '--skip-generate', '--schema', schemaPath],
    {
      cwd: serverRoot,
      env: {
        ...process.env,
        DATABASE_URL: dbUrl,
        CHECKPOINT_DISABLE: '1',
        PRISMA_HIDE_UPDATE_MESSAGE: '1',
      },
      stdio: 'pipe',
    },
  );
  originalDatabaseUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = dbUrl;

  app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
  );
  await app.init();

  prisma = app.get(PrismaService);
  const username = `csv-flow-${randomUUID().slice(0, 8)}`;
  await prisma.user.create({
    data: {
      username,
      passwordHash: bcrypt.hashSync(PASSWORD, 10),
      name: 'CSV 全链路测试员',
      role: 'admin',
    },
  });
  const login = await api()
    .post('/api/auth/login')
    .send({ username, password: PASSWORD })
    .expect(201);
  auth = `Bearer ${(login.body as { token: string }).token}`;
}, 120_000);

afterAll(async () => {
  if (app) await app.close();
  if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = originalDatabaseUrl;
  if (tempDir) rmSync(tempDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
});

describe('CSV 导入 → 确认 → 发货 → 撤回 → 再发货 全链路', () => {
  it('无明细 CSV 单发货后进入 SHIPPED、明细被物化、撤回后回到备货中且可再次发货', async () => {
    const csv = [
      '款名,颜色,尺码,数量,代发价,收件人,电话,省,市,区,详细地址',
      'CSV测试款,黑,M,2,30,张三,13800138000,浙江省,杭州市,西湖区,文三路100号',
    ].join('\n');

    const imported = await api()
      .post('/api/system/import/orders')
      .set('Authorization', auth)
      .send({ csv })
      .expect(201);
    expect(imported.body).toMatchObject({ created: 1, skipped: 0, total: 1 });

    const order = await prisma.salesOrder.findFirst({
      where: { productName: 'CSV测试款' },
      include: { items: true },
    });
    expect(order).not.toBeNull();
    expect(order!.status).toBe('PENDING_CONFIRM');
    expect(order!.items).toHaveLength(0);
    const orderId = order!.id;

    // 1) 确认 → 备货中
    const confirmed = await api()
      .post(`/api/orders/${orderId}/confirm`)
      .set('Authorization', auth)
      .expect(201);
    expect((confirmed.body as { status: string }).status).toBe('STALL_PREPARING');

    // 2) 前端对无明细旧单使用合成 itemId:0 发货 → 物化唯一明细并整单 SHIPPED
    const shipped = await api()
      .post(`/api/shipments/${orderId}/ship`)
      .set('Authorization', auth)
      .send({ items: [{ itemId: 0, quantity: 2 }], checklist: CHECKLIST });
    expect(shipped.status).toBe(201);
    expect((shipped.body as { status: string }).status).toBe('SHIPPED');

    const afterShip = await prisma.salesOrder.findUniqueOrThrow({
      where: { id: orderId },
      include: { items: true, logisticsLegs: true },
    });
    expect(afterShip.status).toBe('SHIPPED');
    expect(afterShip.items).toHaveLength(1);
    expect(afterShip.items[0]).toMatchObject({
      productName: 'CSV测试款',
      color: '黑',
      size: 'M',
      quantity: 2,
      shippedQty: 2,
      dropshipPrice: 30,
    });
    expect(
      afterShip.logisticsLegs.filter((l) => l.legType === 'outbound' && l.status !== 'CANCELLED'),
    ).toHaveLength(1);

    // 序列化：已发 2、剩余 0，不再出现「已发 2/2 却 PARTIALLY_SHIPPED」死锁
    const detail1 = await api()
      .get(`/api/shipments/${orderId}`)
      .set('Authorization', auth)
      .expect(200);
    expect(detail1.body).toMatchObject({
      status: 'SHIPPED',
      shippedQuantity: 2,
      remainingQuantity: 0,
      items: [expect.objectContaining({ id: expect.any(Number), shippedQty: 2, remaining: 0 })],
    });

    // 3) 撤回 → 回备货中、已发清零、有效 outbound 物流作废、明细保留
    const unshipped = await api()
      .post(`/api/shipments/${orderId}/unship`)
      .set('Authorization', auth)
      .send({ note: '全链路测试撤回' });
    expect(unshipped.status).toBe(201);

    const afterUnship = await prisma.salesOrder.findUniqueOrThrow({
      where: { id: orderId },
      include: { items: true, logisticsLegs: true },
    });
    expect(afterUnship.status).toBe('STALL_PREPARING');
    expect(afterUnship.items).toHaveLength(1);
    expect(afterUnship.items[0].shippedQty).toBe(0);
    expect(
      afterUnship.logisticsLegs.filter((l) => l.legType === 'outbound' && l.status !== 'CANCELLED'),
    ).toHaveLength(0);

    // 4) 再次发货（不传 items = 发完剩余）→ SHIPPED，且不重复物化明细
    const reshaped = await api()
      .post(`/api/shipments/${orderId}/ship`)
      .set('Authorization', auth)
      .send({ checklist: CHECKLIST });
    expect(reshaped.status).toBe(201);
    expect((reshaped.body as { status: string }).status).toBe('SHIPPED');

    const afterReship = await prisma.salesOrder.findUniqueOrThrow({
      where: { id: orderId },
      include: { items: true, logisticsLegs: true },
    });
    expect(afterReship.status).toBe('SHIPPED');
    expect(afterReship.items).toHaveLength(1);
    expect(afterReship.items[0].shippedQty).toBe(2);
    expect(
      afterReship.logisticsLegs.filter((l) => l.legType === 'outbound' && l.status !== 'CANCELLED'),
    ).toHaveLength(1);
  }, 60_000);
});
