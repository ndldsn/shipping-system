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

const serverRoot = resolve(import.meta.dirname, '../..');
const schemaPath = join(serverRoot, 'prisma', 'schema.prisma');
const prismaCli = join(serverRoot, 'node_modules', 'prisma', 'build', 'index.js');

const USERNAME = 'patch-validator';
const PASSWORD = 'test-password-123';

let app: INestApplication;
let prisma: PrismaService;
let auth: string;
let tempDir: string;
let originalDatabaseUrl: string | undefined;

function api() {
  return request(app.getHttpServer());
}

function messageOf(body: unknown): string {
  const message = (body as { message?: unknown }).message;
  return Array.isArray(message) ? message.join('; ') : String(message);
}

function uniqueName(prefix: string): string {
  return `${prefix}-${randomUUID()}`;
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'patch-validation-'));
  const dbPath = join(tempDir, 'test.db').replace(/\\/g, '/');
  const dbUrl = `file:${dbPath}`;

  // 只对新建的临时 SQLite 库建表，绝不触碰 prisma/dev.db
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
  // 与 src/main.ts 的全局管道保持一致
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );
  await app.init();

  prisma = app.get(PrismaService);
  await prisma.user.create({
    data: {
      username: USERNAME,
      passwordHash: bcrypt.hashSync(PASSWORD, 10),
      name: '校验测试员',
    },
  });

  const login = await api()
    .post('/api/auth/login')
    .send({ username: USERNAME, password: PASSWORD })
    .expect(201);
  auth = `Bearer ${(login.body as { token: string }).token}`;
}, 60_000);

afterAll(async () => {
  if (app) await app.close();
  if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = originalDatabaseUrl;
  if (tempDir) rmSync(tempDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
});

async function createProduct(extra: Record<string, unknown> = {}) {
  const res = await api()
    .post('/api/products')
    .set('Authorization', auth)
    .send({ name: uniqueName('款'), ...extra })
    .expect(201);
  return res.body as { id: number; createdAt: string };
}

async function createCustomer(extra: Record<string, unknown> = {}) {
  const res = await api()
    .post('/api/customers')
    .set('Authorization', auth)
    .send({ name: uniqueName('客户'), ...extra })
    .expect(201);
  return res.body as { id: number; createdAt: string };
}

async function createStall(extra: Record<string, unknown> = {}) {
  const res = await api()
    .post('/api/stalls')
    .set('Authorization', auth)
    .send({ name: uniqueName('档口'), ...extra })
    .expect(201);
  return res.body as { id: number; createdAt: string };
}

describe('PATCH /api/products/:id 入参校验', () => {
  it('合法编辑成功，含 null 清空可选字段', async () => {
    const product = await createProduct({
      sourcePlace: '广州',
      category: '上衣',
      material: '山羊绒',
      images: '/api/uploads/a.jpg',
      remark: '初始备注',
      costPrice: 120,
    });

    const res = await api()
      .patch(`/api/products/${product.id}`)
      .set('Authorization', auth)
      .send({
        name: uniqueName('新款名'),
        costPrice: 88.5,
        sourcePlace: null,
        category: null,
        material: null,
        images: null,
        remark: null,
      })
      .expect(200);

    const row = await prisma.product.findUnique({ where: { id: product.id } });
    expect(row).toMatchObject({
      id: product.id,
      name: res.body.name,
      costPrice: 88.5,
      sourcePlace: null,
      category: null,
      material: null,
      images: null,
      remark: null,
    });
    expect(res.body.id).toBe(product.id);
    expect(res.body.createdAt).toBe(product.createdAt);
  });

  it('携带 DTO 外字段返回 400 且数据库未变', async () => {
    const product = await createProduct({ remark: '原备注' });
    const before = await prisma.product.findUnique({ where: { id: product.id } });

    const res = await api()
      .patch(`/api/products/${product.id}`)
      .set('Authorization', auth)
      .send({ remark: '不应生效', notInDto: 'x' })
      .expect(400);

    expect(messageOf(res.body)).toContain('notInDto');
    const after = await prisma.product.findUnique({ where: { id: product.id } });
    expect(after).toEqual(before);
  });

  it('不可写 id/createdAt：返回 400 且数据库未变', async () => {
    const product = await createProduct({ remark: '原备注' });
    const before = await prisma.product.findUnique({ where: { id: product.id } });

    const res = await api()
      .patch(`/api/products/${product.id}`)
      .set('Authorization', auth)
      .send({
        id: 424242,
        createdAt: '2020-01-01T00:00:00.000Z',
        remark: '不应生效',
      })
      .expect(400);

    const message = messageOf(res.body);
    expect(message).toContain('id');
    expect(message).toContain('createdAt');
    const after = await prisma.product.findUnique({ where: { id: product.id } });
    expect(after).toEqual(before);
    expect(await prisma.product.findUnique({ where: { id: 424242 } })).toBeNull();
  });

  it('对比：正常 POST 携带 DTO 外字段仍返回 400 且不建档', async () => {
    const name = uniqueName('非法款');
    const res = await api()
      .post('/api/products')
      .set('Authorization', auth)
      .send({ name, notInDto: 'x' })
      .expect(400);

    expect(messageOf(res.body)).toContain('notInDto');
    expect(await prisma.product.findUnique({ where: { name } })).toBeNull();
  });
});

describe('PATCH /api/customers/:id 入参校验', () => {
  it('合法编辑成功，含 null 清空可选字段', async () => {
    const customer = await createCustomer({
      wechat: 'wx-old',
      phone: '13800000000',
      province: '广东省',
      city: '广州市',
      district: '白云区',
      address: '旧地址',
      remark: '初始备注',
    });

    const res = await api()
      .patch(`/api/customers/${customer.id}`)
      .set('Authorization', auth)
      .send({
        name: uniqueName('新客户名'),
        wechat: null,
        phone: null,
        province: null,
        city: null,
        district: null,
        address: null,
        remark: null,
      })
      .expect(200);

    const row = await prisma.customer.findUnique({ where: { id: customer.id } });
    expect(row).toMatchObject({
      id: customer.id,
      name: res.body.name,
      wechat: null,
      phone: null,
      province: null,
      city: null,
      district: null,
      address: null,
      remark: null,
    });
    expect(res.body.id).toBe(customer.id);
    expect(res.body.createdAt).toBe(customer.createdAt);
  });

  it('携带 DTO 外字段返回 400 且数据库未变', async () => {
    const customer = await createCustomer({ remark: '原备注' });
    const before = await prisma.customer.findUnique({ where: { id: customer.id } });

    const res = await api()
      .patch(`/api/customers/${customer.id}`)
      .set('Authorization', auth)
      .send({ remark: '不应生效', notInDto: 'x' })
      .expect(400);

    expect(messageOf(res.body)).toContain('notInDto');
    const after = await prisma.customer.findUnique({ where: { id: customer.id } });
    expect(after).toEqual(before);
  });

  it('不可写 id/createdAt：返回 400 且数据库未变', async () => {
    const customer = await createCustomer({ remark: '原备注' });
    const before = await prisma.customer.findUnique({ where: { id: customer.id } });

    const res = await api()
      .patch(`/api/customers/${customer.id}`)
      .set('Authorization', auth)
      .send({
        id: 424242,
        createdAt: '2020-01-01T00:00:00.000Z',
        remark: '不应生效',
      })
      .expect(400);

    const message = messageOf(res.body);
    expect(message).toContain('id');
    expect(message).toContain('createdAt');
    const after = await prisma.customer.findUnique({ where: { id: customer.id } });
    expect(after).toEqual(before);
    expect(await prisma.customer.findUnique({ where: { id: 424242 } })).toBeNull();
  });

  it('不可写 DTO 外的 status 字段：返回 400 且数据库未变', async () => {
    const customer = await createCustomer();
    const before = await prisma.customer.findUnique({ where: { id: customer.id } });

    const res = await api()
      .patch(`/api/customers/${customer.id}`)
      .set('Authorization', auth)
      .send({ status: 'disabled' })
      .expect(400);

    expect(messageOf(res.body)).toContain('status');
    const after = await prisma.customer.findUnique({ where: { id: customer.id } });
    expect(after).toEqual(before);
  });

  it('对比：正常 POST 携带 DTO 外字段仍返回 400 且不建档', async () => {
    const name = uniqueName('非法客户');
    const res = await api()
      .post('/api/customers')
      .set('Authorization', auth)
      .send({ name, notInDto: 'x' })
      .expect(400);

    expect(messageOf(res.body)).toContain('notInDto');
    expect(await prisma.customer.findFirst({ where: { name } })).toBeNull();
  });
});

describe('PATCH /api/stalls/:id 入参校验', () => {
  it('合法编辑成功，含 null 清空可选字段', async () => {
    const stall = await createStall({
      contact: '张三',
      phone: '13900000000',
      wechat: 'wx-stall',
      address: '旧地址',
      remark: '初始备注',
    });

    const res = await api()
      .patch(`/api/stalls/${stall.id}`)
      .set('Authorization', auth)
      .send({
        name: uniqueName('新档口名'),
        contact: null,
        phone: null,
        wechat: null,
        address: null,
        remark: null,
      })
      .expect(200);

    const row = await prisma.stall.findUnique({ where: { id: stall.id } });
    expect(row).toMatchObject({
      id: stall.id,
      name: res.body.name,
      contact: null,
      phone: null,
      wechat: null,
      address: null,
      remark: null,
    });
    expect(res.body.id).toBe(stall.id);
    expect(res.body.createdAt).toBe(stall.createdAt);
  });

  it('携带 DTO 外字段返回 400 且数据库未变', async () => {
    const stall = await createStall({ remark: '原备注' });
    const before = await prisma.stall.findUnique({ where: { id: stall.id } });

    const res = await api()
      .patch(`/api/stalls/${stall.id}`)
      .set('Authorization', auth)
      .send({ remark: '不应生效', notInDto: 'x' })
      .expect(400);

    expect(messageOf(res.body)).toContain('notInDto');
    const after = await prisma.stall.findUnique({ where: { id: stall.id } });
    expect(after).toEqual(before);
  });

  it('不可写 id/createdAt：返回 400 且数据库未变', async () => {
    const stall = await createStall({ remark: '原备注' });
    const before = await prisma.stall.findUnique({ where: { id: stall.id } });

    const res = await api()
      .patch(`/api/stalls/${stall.id}`)
      .set('Authorization', auth)
      .send({
        id: 424242,
        createdAt: '2020-01-01T00:00:00.000Z',
        remark: '不应生效',
      })
      .expect(400);

    const message = messageOf(res.body);
    expect(message).toContain('id');
    expect(message).toContain('createdAt');
    const after = await prisma.stall.findUnique({ where: { id: stall.id } });
    expect(after).toEqual(before);
    expect(await prisma.stall.findUnique({ where: { id: 424242 } })).toBeNull();
  });

  it('不可写 DTO 外的 status 字段：返回 400 且数据库未变', async () => {
    const stall = await createStall();
    const before = await prisma.stall.findUnique({ where: { id: stall.id } });

    const res = await api()
      .patch(`/api/stalls/${stall.id}`)
      .set('Authorization', auth)
      .send({ status: 'disabled' })
      .expect(400);

    expect(messageOf(res.body)).toContain('status');
    const after = await prisma.stall.findUnique({ where: { id: stall.id } });
    expect(after).toEqual(before);
  });

  it('对比：正常 POST 携带 DTO 外字段仍返回 400 且不建档', async () => {
    const name = uniqueName('非法档口');
    const res = await api()
      .post('/api/stalls')
      .set('Authorization', auth)
      .send({ name, notInDto: 'x' })
      .expect(400);

    expect(messageOf(res.body)).toContain('notInDto');
    expect(await prisma.stall.findFirst({ where: { name } })).toBeNull();
  });
});
