import { Controller, Get, Module, Req, UseGuards, ValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import * as bcrypt from 'bcryptjs';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AdminGuard } from './admin.guard.js';
import { AuthModule } from './auth.module.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';

/** 仅测试用：挂 JwtAuthGuard + AdminGuard 的最小探针控制器 */
@Controller('admin-test')
class AdminTestController {
  @Get('probe')
  @UseGuards(JwtAuthGuard, AdminGuard)
  probe(@Req() req: { user: { userId: number; role?: string } }) {
    return { ok: true, userId: req.user.userId, role: req.user.role };
  }
}

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), PrismaModule, AuthModule],
  controllers: [AdminTestController],
})
class AdminTestModule {}

const serverRoot = resolve(import.meta.dirname, '../..');
const schemaPath = join(serverRoot, 'prisma', 'schema.prisma');
const prismaCli = join(serverRoot, 'node_modules', 'prisma', 'build', 'index.js');

let app: INestApplication;
let prisma: PrismaService;
let tempDir: string;
let originalDatabaseUrl: string | undefined;

function api() {
  return request(app.getHttpServer());
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'admin-guard-'));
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

  app = await NestFactory.create(AdminTestModule, { logger: false });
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

  // 临时库里建两个用户：一个 admin、一个普通 user
  await prisma.user.create({
    data: {
      username: `guard-admin-${randomUUID().slice(0, 8)}`,
      passwordHash: bcrypt.hashSync('admin-pw-12345', 10),
      name: '守门管理员',
      role: 'admin',
    },
  });
  await prisma.user.create({
    data: {
      username: `guard-user-${randomUUID().slice(0, 8)}`,
      passwordHash: bcrypt.hashSync('user-pw-12345', 10),
      name: '守门普通用户',
      role: 'user',
    },
  });
}, 120_000);

afterAll(async () => {
  if (app) await app.close();
  if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = originalDatabaseUrl;
  if (tempDir) rmSync(tempDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
});

function messageOf(body: unknown): string {
  const message = (body as { message?: unknown }).message;
  return Array.isArray(message) ? message.join('; ') : String(message);
}

describe('AdminGuard（role=admin 才可访问）', () => {
  it('role=user 的用户访问探针接口 → 403（中文错误文案）', async () => {
    const user = (
      await prisma.user.findFirst({ where: { username: { startsWith: 'guard-user-' } } })
    )!;
    const login = await api()
      .post('/api/auth/login')
      .send({ username: user.username, password: 'user-pw-12345' })
      .expect(201);

    const res = await api()
      .get('/api/admin-test/probe')
      .set('Authorization', `Bearer ${(login.body as { token: string }).token}`);
    expect(res.status).toBe(403);
    expect(messageOf(res.body)).toContain('权限不足');
  });

  it('role=admin 的用户访问探针接口 → 200', async () => {
    const admin = (
      await prisma.user.findFirst({ where: { username: { startsWith: 'guard-admin-' } } })
    )!;
    const login = await api()
      .post('/api/auth/login')
      .send({ username: admin.username, password: 'admin-pw-12345' })
      .expect(201);

    const res = await api()
      .get('/api/admin-test/probe')
      .set('Authorization', `Bearer ${(login.body as { token: string }).token}`)
      .expect(200);
    expect(res.body).toMatchObject({ ok: true, userId: admin.id, role: 'admin' });
  });

  it('未携带 token 访问探针接口 → 401（JwtAuthGuard 先于 AdminGuard 生效）', async () => {
    const res = await api().get('/api/admin-test/probe');
    expect(res.status).toBe(401);
  });
});
