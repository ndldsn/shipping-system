/* 启动时安全迁移：
 * - 空库：直接 prisma migrate deploy（应用 0_init 基线）
 * - 老库（无 _prisma_migrations 但已有业务表）：先 db push 补齐当前结构，
 *   再把 0_init 标记为已应用，之后走 migrate deploy
 * - 已接管迁移的库：只执行 migrate deploy
 */
import { PrismaClient } from '@prisma/client';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const schema = resolve(process.cwd(), 'prisma', 'schema.prisma');
const prismaCli = resolve(
  process.cwd(),
  'node_modules',
  'prisma',
  'build',
  'index.js',
);

if (!existsSync(prismaCli)) {
  console.error(`找不到 Prisma CLI: ${prismaCli}`);
  process.exit(1);
}

function run(args) {
  execFileSync(process.execPath, [prismaCli, ...args], {
    stdio: 'inherit',
    env: { ...process.env, PRISMA_HIDE_UPDATE_MESSAGE: '1' },
  });
}

const prisma = new PrismaClient();
let tables = [];
try {
  const rows = await prisma.$queryRawUnsafe(
    `SELECT name FROM sqlite_master WHERE type = 'table'`,
  );
  tables = rows.map((r) => r.name);
} finally {
  await prisma.$disconnect().catch(() => undefined);
}

const hasMigrationTable = tables.includes('_prisma_migrations');
const hasBusinessTables = tables.includes('User') && tables.includes('SalesOrder');

if (!hasMigrationTable && hasBusinessTables) {
  console.log('检测到已有数据库但未接管迁移，先执行 db push 并对齐基线…');
  run(['db', 'push', '--skip-generate', '--schema', schema]);
  run(['migrate', 'resolve', '--applied', '0_init', '--schema', schema]);
}

console.log('执行 prisma migrate deploy…');
run(['migrate', 'deploy', '--schema', schema]);
