/* 定时备份：node scripts/backup.mjs
 * 用 SQLite VACUUM INTO 生成一致性快照，默认保留最近 30 份。
 * 可配 crontab：0 3 * * * cd /srv/shipping-system/server && node scripts/backup.mjs
 */
import { PrismaClient } from '@prisma/client';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';

const KEEP = Number(process.env.BACKUP_KEEP || 30);
const raw = process.env.DATABASE_URL || 'file:./dev.db';
const file = raw.startsWith('file:') ? raw.slice(5) : raw;
const dbPath = isAbsolute(file)
  ? file
  : resolve(join(process.cwd(), 'prisma'), file);
const backupsDir = join(dirname(dbPath), 'backups');

if (!existsSync(dbPath)) {
  console.error(`数据库不存在: ${dbPath}`);
  process.exit(1);
}
mkdirSync(backupsDir, { recursive: true });
const stamp = new Date()
  .toISOString()
  .replace(/[-:T]/g, '')
  .slice(0, 14);
const target = join(backupsDir, `auto-${stamp}.db`);
const literal = `'${target.replace(/'/g, "''").replace(/\\/g, '/')}'`;

const prisma = new PrismaClient();
try {
  await prisma.$executeRawUnsafe(`VACUUM INTO ${literal}`);
  console.log(`backup: ${target}`);
} finally {
  await prisma.$disconnect();
}

const files = readdirSync(backupsDir)
  .filter((f) => /^auto-\d{14}\.db$/.test(f))
  .map((f) => ({ f, mtime: statSync(join(backupsDir, f)).mtimeMs }))
  .sort((a, b) => b.mtime - a.mtime);
for (const old of files.slice(KEEP)) {
  rmSync(join(backupsDir, old.f), { force: true });
}
console.log(`kept ${Math.min(files.length, KEEP)} backup(s) in ${basename(backupsDir)}`);
