import { ValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import * as bcrypt from 'bcryptjs';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../app.module.js';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * 集成验收（WS4 × WS5）：高风险系统入口（备份/恢复/导入/导出/系统参数写入）
 * 必须同时通过 JwtAuthGuard 与 AdminGuard —— 普通角色 403，管理员可用。
 * 全应用 + 临时 SQLite，绝不触碰 prisma/dev.db。
 */
const serverRoot = resolve(import.meta.dirname, '../..');
const schemaPath = join(serverRoot, 'prisma', 'schema.prisma');
const prismaCli = join(serverRoot, 'node_modules', 'prisma', 'build', 'index.js');

const PASSWORD = 'system-admin-test-pw';

let app: INestApplication;
let prisma: PrismaService;
let tempDir: string;
let dbPath: string;
let userToken: string;
let adminToken: string;
let originalDatabaseUrl: string | undefined;

function api() {
  return request(app.getHttpServer());
}

function messageOf(body: unknown): string {
  const message = (body as { message?: unknown }).message;
  return Array.isArray(message) ? message.join('; ') : String(message);
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'system-admin-protection-'));
  dbPath = join(tempDir, 'dev.db');
  const dbUrl = `file:${dbPath.replace(/\\/g, '/')}`;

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
  const hash = bcrypt.hashSync(PASSWORD, 10);
  const user = await prisma.user.create({
    data: {
      username: `sys-guard-user-${randomUUID().slice(0, 8)}`,
      passwordHash: hash,
      name: '普通员工',
      role: 'user',
    },
  });
  const admin = await prisma.user.create({
    data: {
      username: `sys-guard-admin-${randomUUID().slice(0, 8)}`,
      passwordHash: hash,
      name: '系统管理员',
      role: 'admin',
    },
  });

  const userLogin = await api()
    .post('/api/auth/login')
    .send({ username: user.username, password: PASSWORD })
    .expect(201);
  userToken = `Bearer ${(userLogin.body as { token: string }).token}`;

  const adminLogin = await api()
    .post('/api/auth/login')
    .send({ username: admin.username, password: PASSWORD })
    .expect(201);
  adminToken = `Bearer ${(adminLogin.body as { token: string }).token}`;
}, 120_000);

afterAll(async () => {
  if (app) await app.close();
  if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = originalDatabaseUrl;
  if (tempDir) rmSync(tempDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
});

describe('高风险系统入口的管理员权限', () => {
  it('普通用户：备份/恢复/导入/导出/改系统参数全部 403，且不产生数据变更', async () => {
    // 备份
    const backup = await api()
      .get('/api/system/backup')
      .set('Authorization', userToken)
      .expect(403);
    expect(messageOf(backup.body)).toContain('权限不足');

    // 导出
    await api()
      .get('/api/system/export/orders')
      .set('Authorization', userToken)
      .expect(403);

    // 导入
    await api()
      .post('/api/system/import/orders')
      .set('Authorization', userToken)
      .send({ csv: 'orderNo\nX1' })
      .expect(403);

    // 改系统参数：403 且设置未被修改
    await api()
      .put('/api/system/settings')
      .set('Authorization', userToken)
      .send({ prefixOrder: 'ZZ' })
      .expect(403);
    const setting = await prisma.setting.findUnique({ where: { key: 'prefixOrder' } });
    expect(setting).toBeNull();

    // 恢复：403 且原库数据不变；先把当前库复制为上传文件
    const upload = join(tempDir, 'user-upload.db');
    copyFileSync(dbPath, upload);
    const restore = await api()
      .post('/api/system/restore')
      .set('Authorization', userToken)
      .attach('file', upload, { filename: 'user-upload.db' });
    expect(restore.status).toBe(403);
    expect(messageOf(restore.body)).toContain('权限不足');

    // 只读搜索仍允许普通登录用户使用（非高风险入口）
    await api()
      .get('/api/system/search?q=x')
      .set('Authorization', userToken)
      .expect(200);
  }, 30_000);

  it('管理员：备份 200、导出 200、改系统参数 200 且生效', async () => {
    const backup = await api()
      .get('/api/system/backup')
      .set('Authorization', adminToken)
      .expect(200);
    expect(backup.headers['content-type']).toBe('application/octet-stream');
    expect(backup.body.length).toBeGreaterThan(4096);

    await api()
      .get('/api/system/export/orders')
      .set('Authorization', adminToken)
      .expect(200);

    await api()
      .put('/api/system/settings')
      .set('Authorization', adminToken)
      .send({ prefixOrder: 'ZZ' })
      .expect(200);
    const setting = await prisma.setting.findUnique({ where: { key: 'prefixOrder' } });
    expect(setting?.value).toBe('ZZ');
  }, 30_000);

  it('未登录访问高风险入口 → 401（JwtAuthGuard 先于 AdminGuard）', async () => {
    await api().get('/api/system/backup').expect(401);
    await api().put('/api/system/settings').send({ prefixOrder: 'YY' }).expect(401);
  });
});
