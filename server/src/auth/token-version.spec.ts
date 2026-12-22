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

const PASSWORD = 'pw-before-change-123';
const NEW_PASSWORD = 'pw-after-change-456';

let app: INestApplication;
let prisma: PrismaService;
let tempDir: string;
let originalDatabaseUrl: string | undefined;

function api() {
  return request(app.getHttpServer());
}

async function login(username: string, password: string) {
  const res = await api().post('/api/auth/login').send({ username, password });
  return { status: res.status, body: res.body as { token?: string } };
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'token-version-'));
  const dbUrl = `file:${join(tempDir, 'test.db').replace(/\\/g, '/')}`;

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
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );
  await app.init();

  prisma = app.get(PrismaService);
}, 120_000);

afterAll(async () => {
  if (app) await app.close();
  if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = originalDatabaseUrl;
  if (tempDir) rmSync(tempDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
});

async function createUser(username: string, password: string, role: string) {
  return prisma.user.create({
    data: {
      username,
      passwordHash: bcrypt.hashSync(password, 10),
      name: `令牌测试-${role}`,
      role,
    },
  });
}

describe('改密后旧 token 立即失效（tokenVersion 查库校验）', () => {
  it('登录拿 token A → 改密 → token A 访问 /me 返回 401，新 token 200', async () => {
    const username = `rotator-${randomUUID().slice(0, 8)}`;
    await createUser(username, PASSWORD, 'user');

    const loginA = await login(username, PASSWORD);
    expect(loginA.status).toBe(201);
    const tokenA = `Bearer ${loginA.body.token}`;

    const changed = await api()
      .post('/api/auth/change-password')
      .set('Authorization', tokenA)
      .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD })
      .expect(201);
    const tokenB = `Bearer ${changed.body.token}`;

    // 旧 token A 立即不可用
    expect((await api().get('/api/auth/me').set('Authorization', tokenA)).status).toBe(401);
    // 改密响应里的新 token 可用
    expect((await api().get('/api/auth/me').set('Authorization', tokenB)).status).toBe(200);
    // 旧密码登录失败，新密码登录成功
    expect((await login(username, PASSWORD)).status).toBe(401);
    const loginB = await login(username, NEW_PASSWORD);
    expect(loginB.status).toBe(201);
    expect((await api().get('/api/auth/me').set('Authorization', `Bearer ${loginB.body.token}`)).status).toBe(200);
  });

  it('Prisma 手动将 tokenVersion +1（模拟禁用/轮换）后旧 token 401', async () => {
    const username = `rotator2-${randomUUID().slice(0, 8)}`;
    await createUser(username, PASSWORD, 'user');

    const loginC = await login(username, PASSWORD);
    expect(loginC.status).toBe(201);
    const tokenC = `Bearer ${loginC.body.token}`;
    expect((await api().get('/api/auth/me').set('Authorization', tokenC)).status).toBe(200);

    // 模拟运维侧禁用/轮换：直接在库里把该用户 tokenVersion 手动 +1
    await prisma.user.update({
      where: { username },
      data: { tokenVersion: { increment: 1 } },
    });

    expect((await api().get('/api/auth/me').set('Authorization', tokenC)).status).toBe(401);

    // 重新登录拿新 token 即可恢复
    const loginD = await login(username, PASSWORD);
    expect(loginD.status).toBe(201);
    expect((await api().get('/api/auth/me').set('Authorization', `Bearer ${loginD.body.token}`)).status).toBe(200);
  });
});
