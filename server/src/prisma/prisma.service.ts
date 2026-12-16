import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

/**
 * PickupRecord 的列定义（不含主键 id）：[列名, 建表定义, 补列定义?]。
 * 与 prisma/schema.prisma 保持一致：新增列时在此追加即可，
 * 启动时会自动为历史库补齐，避免"表存在但缺列"导致的 500。
 *
 * 第三项仅用于 ALTER TABLE ADD COLUMN：SQLite 不允许补列时使用
 * 非恒定默认值（如 CURRENT_TIMESTAMP），这类列需单独给出常量默认值。
 */
type ColumnDef = readonly [name: string, createDef: string, addDef?: string];
const PICKUP_RECORD_COLUMNS: ReadonlyArray<ColumnDef> = [
  ['stall', `TEXT NOT NULL DEFAULT ''`],
  ['style', `TEXT NOT NULL DEFAULT ''`],
  ['size', `TEXT NOT NULL DEFAULT ''`],
  ['color', `TEXT NOT NULL DEFAULT ''`],
  ['quantity', `INTEGER`],
  ['picked', `BOOLEAN NOT NULL DEFAULT false`],
  ['pickedQty', `INTEGER NOT NULL DEFAULT 0`],
  ['remark', `TEXT NOT NULL DEFAULT ''`],
  ['address', `TEXT NOT NULL DEFAULT ''`],
  ['address2', `TEXT NOT NULL DEFAULT ''`],
  [
    'createdAt',
    `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`,
    `DATETIME NOT NULL DEFAULT '1970-01-01 00:00:00'`,
  ],
];

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  async onModuleInit() {
    await this.$connect();
    await this.ensureSchema();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }

  /**
   * 幂等自愈 PickupRecord 表结构：
   * - 表不存在（如恢复了旧数据库备份）→ 建表；
   * - 表存在但缺少新增列（如 address / address2 / pickedQty）→ 补列。
   *
   * 用运行时自身的数据库连接执行，不依赖外部 `prisma db push` 是否成功，
   * 确保任何来源的库在启动后 schema 都能对齐，避免 pickup 接口报 P2021 500。
   */
  async ensureSchema(): Promise<void> {
    const columnsSql = PICKUP_RECORD_COLUMNS.map(
      ([name, createDef]) => `"${name}" ${createDef}`,
    ).join(',\n    ');

    await this.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "PickupRecord" (
        "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
        ${columnsSql}
      )
    `);

    const existingCols = await this.$queryRawUnsafe<Array<{ name: string }>>(
      `PRAGMA table_info("PickupRecord")`,
    );
    const existing = new Set(existingCols.map((c) => c.name));

    for (const [name, createDef, addDef] of PICKUP_RECORD_COLUMNS) {
      if (!existing.has(name)) {
        await this.$executeRawUnsafe(
          `ALTER TABLE "PickupRecord" ADD COLUMN "${name}" ${addDef ?? createDef}`,
        );
        this.logger.warn(`已为 PickupRecord 补齐缺失列: ${name}`);
      }
    }
  }
}
