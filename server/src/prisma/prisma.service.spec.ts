import { PrismaClient } from '@prisma/client';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PrismaService } from './prisma.service.js';

describe('PrismaService.ensureSchema', () => {
  let dir: string;
  let dbUrl: string;
  let bootstrap: PrismaClient;
  let service: PrismaService | undefined;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ensure-schema-'));
    const dbPath = join(dir, 'test.db').replace(/\\/g, '/');
    dbUrl = `file:${dbPath}`;
    bootstrap = new PrismaClient({ datasources: { db: { url: dbUrl } } });
  });

  afterEach(async () => {
    if (service) await service.$disconnect();
    await bootstrap.$disconnect();
    rmSync(dir, { recursive: true, force: true });
    service = undefined;
  });

  it('表完全不存在时自动建表，之后可正常写入', async () => {
    const before = await bootstrap.$queryRawUnsafe<Array<{ name: string }>>(
      `SELECT name FROM sqlite_master WHERE type='table' AND name='PickupRecord'`,
    );
    expect(before).toHaveLength(0);

    service = new PrismaService({ datasources: { db: { url: dbUrl } } });
    await service.ensureSchema();

    const created = await service.pickupRecord.create({
      data: { stall: 'A档口', style: '款1', quantity: 2, address: '测试地址' },
    });
    expect(created.id).toBeGreaterThan(0);
    expect(created.pickedQty).toBe(0);
  });

  it('表存在但缺列时补齐所有新增列，且保留已有数据', async () => {
    // 模拟旧库：只有部分列的 PickupRecord，且有一条历史数据
    await bootstrap.$executeRawUnsafe(`
      CREATE TABLE "PickupRecord" (
        "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
        "stall" TEXT NOT NULL DEFAULT '',
        "style" TEXT NOT NULL DEFAULT ''
      )
    `);
    await bootstrap.$executeRawUnsafe(
      `INSERT INTO "PickupRecord" ("stall", "style") VALUES ('老档口', '老款')`,
    );

    service = new PrismaService({ datasources: { db: { url: dbUrl } } });
    await service.ensureSchema();

    const cols = await service.$queryRawUnsafe<Array<{ name: string }>>(
      `PRAGMA table_info("PickupRecord")`,
    );
    const names = cols.map((c) => c.name);
    for (const col of [
      'size',
      'color',
      'quantity',
      'picked',
      'pickedQty',
      'remark',
      'address',
      'address2',
      'createdAt',
    ]) {
      expect(names).toContain(col);
    }

    // 历史数据仍在，新增列有默认值，可被 Prisma 正常读取
    const rows = await service.pickupRecord.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0].stall).toBe('老档口');
    expect(rows[0].pickedQty).toBe(0);
  });

  it('重复调用保持幂等，不报错也不重复建列', async () => {
    service = new PrismaService({ datasources: { db: { url: dbUrl } } });
    await service.ensureSchema();
    await service.ensureSchema();

    const cols = await service.$queryRawUnsafe<Array<{ name: string }>>(
      `PRAGMA table_info("PickupRecord")`,
    );
    const names = cols.map((c) => c.name);
    expect(names.filter((n) => n === 'address')).toHaveLength(1);
    expect(names.filter((n) => n === 'pickedQty')).toHaveLength(1);
  });
});
