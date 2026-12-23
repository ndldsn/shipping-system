import { ValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import * as bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../app.module.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SystemController } from './system.module.js';

/**
 * 备份/恢复（P0 R-05）全应用测试：
 * 参照 patch-validation.spec.ts 的「临时 SQLite + NestFactory + supertest」写法，
 * 数据库与 data/backups 全部落在 OS 临时目录，绝不触碰 prisma/dev.db。
 */
const serverRoot = resolve(import.meta.dirname, '../..');
const schemaPath = join(serverRoot, 'prisma', 'schema.prisma');
const prismaCli = join(serverRoot, 'node_modules', 'prisma', 'build', 'index.js');

const USERNAME = 'backup-restorer';
const PASSWORD = 'test-password-123';

/** data/backups 内时间戳快照文件名（yyyymmdd-HHmmss，同秒冲突时带 -N 后缀） */
const SNAPSHOT_RE = /^shipping-\d{8}-\d{6}(?:-\d+)?\.db$/;
/** 恢复成功后的统一口径文案（前后端一致，无“需重启”表述） */
const RESTORE_NOTE = '恢复成功，数据库连接已重建，无需重启容器';

let app: INestApplication;
let prisma: PrismaService;
let auth: string;
let tempDir: string;
let dbPath: string;
let backupsDir: string;
let originalDatabaseUrl: string | undefined;

function fileUrl(p: string): string {
  return `file:${p.replace(/\\/g, '/')}`;
}

function openDb(p: string): PrismaClient {
  return new PrismaClient({ datasources: { db: { url: fileUrl(p) } } });
}

function api() {
  return request(app.getHttpServer());
}

function uploadRestore(file: string | Buffer, filename = 'upload.db') {
  const req = api().post('/api/system/restore').set('Authorization', auth);
  return file instanceof Buffer
    ? req.attach('file', file, { filename, contentType: 'application/octet-stream' })
    : req.attach('file', file, { filename, contentType: 'application/octet-stream' });
}

function orderData(productName: string): Prisma.SalesOrderCreateInput {
  return {
    orderNo: `BK-${randomUUID().slice(0, 16)}`,
    productName,
    color: '黑',
    size: 'M',
    dropshipPrice: 12.5,
    receiverName: '张测试',
    receiverPhone: '13800000000',
    province: '广东省',
    city: '广州市',
    district: '白云区',
    address: '测试路1号',
  };
}

async function integrityOk(client: PrismaClient): Promise<boolean> {
  const rows = await client.$queryRawUnsafe<Array<{ integrity_check: string }>>(
    `PRAGMA integrity_check`,
  );
  return rows.length === 1 && rows[0].integrity_check === 'ok';
}

async function countByProductName(client: PrismaClient, productName: string): Promise<number> {
  const rows = await client.$queryRawUnsafe<Array<{ n: number }>>(
    `SELECT COUNT(*) AS n FROM "SalesOrder" WHERE "productName" = '${productName}'`,
  );
  return Number(rows[0].n);
}

function listSnapshots(): string[] {
  if (!existsSync(backupsDir)) return [];
  return readdirSync(backupsDir).filter((f) => SNAPSHOT_RE.test(f));
}

function snapshotFilesSortedByTime(): string[] {
  // “按时间戳清理”：以文件 mtime 排序（同秒 -N 后缀冲突场景下 mtime 仍单调），字典序兜底
  return listSnapshots()
    .map((f) => ({ f, mtime: statSync(join(backupsDir, f)).mtimeMs }))
    .sort((a, b) => a.mtime - b.mtime || a.f.localeCompare(b.f))
    .map((x) => x.f);
}

/** 破坏声明页数范围内的页（文件尾部 btree 页头部），保证 integrity_check 失败 */
function corruptDataPage(file: string): void {
  const buf = readFileSync(file);
  let pageSize = buf.readUInt16BE(16);
  if (pageSize === 0) pageSize = 65536;
  const pageCount = buf.readUInt32BE(28);
  const last = (pageCount - 1) * pageSize + 8;
  const mid = Math.floor(buf.length / 2);
  // 页 1（sqlite_master）保留前 100 字节文件头，其余页内结构破坏，
  // 确保能通过文件头校验但 integrity_check 必然失败（新增索引后原破坏点可能不再命中）
  buf.fill(0x7f, 100, Math.min(buf.length, pageSize));
  buf.fill(0x7f, last, last + 16);
  buf.fill(0x7f, mid, mid + 16);
  writeFileSync(file, buf);
}

beforeAll(async () => {
  // 临时 data 目录：dev.db 与其 backups/ 子目录都在这里，测试完整体清理
  tempDir = mkdtempSync(join(tmpdir(), 'backup-restore-'));
  dbPath = join(tempDir, 'dev.db');
  backupsDir = join(tempDir, 'backups');
  const dbUrl = fileUrl(dbPath);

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
      name: '备份测试员',
    },
  });
  const login = await api()
    .post('/api/auth/login')
    .send({ username: USERNAME, password: PASSWORD })
    .expect(201);
  auth = `Bearer ${(login.body as { token: string }).token}`;

  // 基础业务数据：快照一致性校验的锚点
  await prisma.product.create({
    data: { name: '备份测试款', colorList: '红,白', sizeList: 'S,M' },
  });
  await prisma.salesOrder.create({ data: orderData('old-marker') });
}, 120_000);

afterAll(async () => {
  if (app) await app.close();
  if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = originalDatabaseUrl;
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
});

describe('GET /api/system/backup 一致性快照', () => {
  it('返回 .db 字节流：独立 PrismaClient 打开 integrity_check=ok，且能读到已写入数据', async () => {
    const res = await api()
      .get('/api/system/backup')
      .set('Authorization', auth)
      .expect(200);
    expect(res.headers['content-type']).toBe('application/octet-stream');
    // 文件名形如 shipping-backup-<yyyymmdd-HHmmss>.db（前端 downloadBlob 按 content-disposition 取名）
    expect(res.headers['content-disposition']).toMatch(
      /^attachment; filename="shipping-backup-\d{8}-\d{6}\.db"$/,
    );
    expect(res.body.length).toBeGreaterThan(4096);

    const snapshotFile = join(tempDir, 'dl-snap.db');
    writeFileSync(snapshotFile, res.body);
    const viewer = openDb(snapshotFile);
    try {
      await viewer.$connect();
      expect(await integrityOk(viewer)).toBe(true);
      const orders = await viewer.$queryRawUnsafe<Array<{ productName: string }>>(
        `SELECT "productName" FROM "SalesOrder" WHERE "productName" = 'old-marker'`,
      );
      expect(orders).toHaveLength(1);
      const products = await viewer.$queryRawUnsafe<Array<{ name: string }>>(
        `SELECT name FROM "Product"`,
      );
      expect(products.map((p) => p.name)).toContain('备份测试款');
    } finally {
      await viewer.$disconnect();
      rmSync(snapshotFile, { force: true });
    }
  });

  it('快照是时间点副本：下载后再写入的新数据不出现在快照中', async () => {
    const before = await prisma.salesOrder.count();

    const res = await api()
      .get('/api/system/backup')
      .set('Authorization', auth)
      .expect(200);
    const snapshotFile = join(tempDir, 'dl-snap2.db');
    writeFileSync(snapshotFile, res.body);

    // 下载完成后才写入的新订单（快照不应包含）
    await prisma.salesOrder.create({ data: orderData('snapshot-after') });
    expect(await prisma.salesOrder.count()).toBe(before + 1);

    const viewer = openDb(snapshotFile);
    try {
      await viewer.$connect();
      // 快照停留在下载时的时间点：没有 snapshot-after，行数保持 before
      expect(await countByProductName(viewer, 'snapshot-after')).toBe(0);
      const rows = await viewer.$queryRawUnsafe<Array<{ n: number }>>(
        `SELECT COUNT(*) AS n FROM "SalesOrder"`,
      );
      expect(Number(rows[0].n)).toBe(before);
    } finally {
      await viewer.$disconnect();
      rmSync(snapshotFile, { force: true });
    }
  });
});

describe('POST /api/system/restore', () => {
  it('恢复旧快照成功：数据回到旧值、连接无需重启即可读、data/backups 生成带时间戳备份', async () => {
    // 1) 下载“当前库修改前”的旧快照
    const oldSnap = join(tempDir, 'old-snapshot.db');
    const snapRes = await api()
      .get('/api/system/backup')
      .set('Authorization', auth)
      .expect(200);
    writeFileSync(oldSnap, snapRes.body);

    // 2) 修改当前库（新状态）
    await prisma.salesOrder.create({ data: orderData('new-marker') });
    const countAfterModify = await prisma.salesOrder.count();
    expect(await countByProductName(prisma, 'new-marker')).toBe(1);

    // 3) 恢复旧快照
    const res = await uploadRestore(oldSnap, 'old-snapshot.db').expect(201);
    expect(res.body.restored).toBe(true);
    expect(res.body.note).toBe(RESTORE_NOTE);

    // 4) 无需重启：当前应用连接直接可读，数据已回到旧值
    expect(await countByProductName(prisma, 'new-marker')).toBe(0);
    expect(await countByProductName(prisma, 'old-marker')).toBe(1);
    expect(await prisma.salesOrder.count()).toBe(countAfterModify - 1);

    // 5) data/backups 生成了带时间戳备份，且内容 = 恢复前状态（new-marker 仍在）
    const snaps = listSnapshots();
    expect(snaps.length).toBe(1);
    const latest = join(backupsDir, snaps[0]);
    const viewer = openDb(latest);
    try {
      await viewer.$connect();
      expect(await integrityOk(viewer)).toBe(true);
      expect(await countByProductName(viewer, 'new-marker')).toBe(1);
    } finally {
      await viewer.$disconnect();
    }

    // 清理临时 data 目录产物（测试目录整体在 afterAll 删除）
    rmSync(backupsDir, { recursive: true, force: true });
    rmSync(oldSnap, { force: true });
  });

  it('缺关键表的库 → 400 且原库数据不变', async () => {
    const before = await prisma.salesOrder.count();
    const missingFile = join(tempDir, 'missing-table.db');
    copyFileSync(dbPath, missingFile);
    const breaker = openDb(missingFile);
    await breaker.$connect();
    await breaker.$executeRawUnsafe(`DROP TABLE "SalesOrderItem"`);
    await breaker.$disconnect();

    const res = await uploadRestore(missingFile, 'missing.db').expect(400);
    const msg = String(res.body.message);
    expect(msg).toContain('缺少关键表');
    expect(msg).toContain('SalesOrderItem');
    // 原库原样保留
    expect(await prisma.salesOrder.count()).toBe(before);
    rmSync(missingFile, { force: true });
  });

  it('缺必要列（旧备份）→ 400 预拒绝，提示列名，原库数据不变', async () => {
    const before = await prisma.salesOrder.count();
    const oldFile = join(tempDir, 'old-columns.db');
    copyFileSync(dbPath, oldFile);
    const breaker = openDb(oldFile);
    await breaker.$connect();
    await breaker.$executeRawUnsafe(`ALTER TABLE "User" DROP COLUMN "tokenVersion"`);
    await breaker.$disconnect();

    const res = await uploadRestore(oldFile, 'old-columns.db').expect(400);
    const msg = String(res.body.message);
    expect(msg).toContain('缺少必要列');
    expect(msg).toContain('User.tokenVersion');
    expect(await prisma.salesOrder.count()).toBe(before);
    rmSync(oldFile, { force: true });
  });

  it('坏文件（随机字节 / 截断）→ 400 且原库数据不变', async () => {
    const before = await prisma.salesOrder.count();

    // 随机字节：16 字节文件头校验失败
    const rand = await uploadRestore(
      Buffer.concat([randomBytes(1024), Buffer.alloc(4096)]),
      'random.db',
    ).expect(400);
    expect(String(rand.body.message)).toContain('不是有效的 SQLite');

    // 截断：保留文件头，但页数不足 → integrity_check 失败
    const truncated = join(tempDir, 'truncated.db');
    const buf = readFileSync(dbPath);
    writeFileSync(truncated, buf.subarray(0, Math.floor(buf.length * 0.6)));
    const truncRes = await uploadRestore(truncated, 'truncated.db').expect(400);
    expect(String(truncRes.body.message)).toContain('完整性');

    // 原库数据不变
    expect(await prisma.salesOrder.count()).toBe(before);
    expect(await countByProductName(prisma, 'old-marker')).toBe(1);
    rmSync(truncated, { force: true });
  });

  it('页损坏库（通过文件头但 integrity_check 失败）→ 400 预拒绝，原库数据不变', async () => {
    const before = await prisma.salesOrder.count();
    const corrupt = join(tempDir, 'corrupt.db');
    copyFileSync(dbPath, corrupt);
    corruptDataPage(corrupt);

    const res = await uploadRestore(corrupt, 'corrupt.db').expect(400);
    expect(String(res.body.message)).toContain('完整性');
    // 原库数据不变
    expect(await prisma.salesOrder.count()).toBe(before);
    rmSync(corrupt, { force: true });
  });

  it('恢复失败自动回滚：换库后结构校验失败 → 500 中文说明，且原库数据完整、无 .new 残留', async () => {
    // 标记当前状态
    await prisma.salesOrder.create({ data: orderData('rollback-marker') });
    const validSnap = join(tempDir, 'rollback-snap.db');
    copyFileSync(dbPath, validSnap); // 通过文件头 + 完整性 + 关键表校验的有效库

    // 确定性触发“换库后结构校验失败”：把 validateActiveDatabase 注入一次失败
    const ctrl = app.get(SystemController);
    const spy = vi
      .spyOn(ctrl, 'validateActiveDatabase')
      .mockRejectedValueOnce(new Error('模拟：新库结构校验失败'));

    const res = await uploadRestore(validSnap, 'rollback-snap.db').expect(500);
    const msg = String(res.body.message);
    expect(msg).toContain('回滚');
    spy.mockRestore();

    // 原库（含 rollback-marker 的状态）完整，且当前连接无需重启即可读
    expect(await countByProductName(prisma, 'rollback-marker')).toBe(1);
    // 原子替换的临时文件已清理
    expect(existsSync(`${dbPath}.new`)).toBe(false);
    // 恢复前生成的时间戳备份仍在 data/backups，且含 rollback-marker
    const snaps = snapshotFilesSortedByTime();
    expect(snaps.length).toBeGreaterThanOrEqual(1);
    const viewer = openDb(join(backupsDir, snaps[snaps.length - 1]));
    try {
      await viewer.$connect();
      expect(await countByProductName(viewer, 'rollback-marker')).toBe(1);
    } finally {
      await viewer.$disconnect();
    }
    rmSync(validSnap, { force: true });
  });

  it('并发：恢复进行中的第二次请求得到 409「恢复进行中，请稍后再试」', async () => {
    // 构造 ~50MB 的有效快照（放大 restore 临界区，确保第二个请求落在进行中窗口内）
    const padded = join(tempDir, 'padded-snap.db');
    copyFileSync(dbPath, padded);
    const bloater = openDb(padded);
    await bloater.$connect();
    for (let i = 0; i < 20; i++) {
      // 20 条 × 每条约 2.5MB（OrderLog.note 大字段）≈ 50MB
      const big = `x${randomUUID()}`.repeat(40000).slice(0, 2_500_000);
      await bloater.$executeRawUnsafe(
        `INSERT INTO "OrderLog" ("orderId", "toStatus", "action", "operator", "note") VALUES (1, 'PENDING_CONFIRM', 'BACKUP_TEST', 'tester', '${big}')`,
      );
    }
    await bloater.$disconnect();

    const [r1, r2] = await Promise.all([
      uploadRestore(padded, 'padded-1.db'),
      uploadRestore(padded, 'padded-2.db'),
    ]);
    const codes = [r1.status, r2.status].sort((a, b) => a - b);
    expect(codes).toEqual([201, 409]);
    const rejected = r1.status === 409 ? r1 : r2;
    expect(String(rejected.body.message)).toBe('恢复进行中，请稍后再试');
    const succeeded = r1.status === 201 ? r1 : r2;
    expect(succeeded.body.restored).toBe(true);
    expect(succeeded.body.note).toBe(RESTORE_NOTE);

    // 锁已释放：随后一次小恢复仍成功
    const smallSnap = join(tempDir, 'small-snap.db');
    copyFileSync(dbPath, smallSnap);
    await uploadRestore(smallSnap, 'small-snap.db').expect(201);
    rmSync(smallSnap, { force: true });
    rmSync(padded, { force: true });
    // 数据仍可读（连接已随成功恢复重建）
    expect(await prisma.salesOrder.count()).toBeGreaterThan(0);
    rmSync(backupsDir, { recursive: true, force: true });
  });

  it('时间戳备份保留最近 5 份，更旧的按时间清理', async () => {
    rmSync(backupsDir, { recursive: true, force: true });
    for (let i = 0; i < 7; i++) {
      const f = join(tempDir, `keep5-${i}.db`);
      copyFileSync(dbPath, f);
      await uploadRestore(f, `keep5-${i}.db`).expect(201);
      rmSync(f, { force: true });
    }
    const all = listSnapshots();
    expect(all).toHaveLength(5);
    // 5 份都是 shipping-<yyyymmdd-HHmmss>(-N).db 形态
    for (const f of all) expect(SNAPSHOT_RE.test(f)).toBe(true);
    rmSync(backupsDir, { recursive: true, force: true });
  });
});
