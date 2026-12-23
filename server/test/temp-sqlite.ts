import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaService } from '../src/prisma/prisma.service.js';

const serverRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

export interface TempDatabase {
  dir: string;
  url: string;
  prisma: PrismaService;
  cleanup: () => Promise<void>;
}

/**
 * 为每个用例创建一个位于系统临时目录的全新 SQLite 库：
 * 直接调用本地 Prisma CLI（node + build/index.js）建表，绝不读取或写入 prisma/dev.db。
 * 用 execFileSync + process.execPath，避免 Windows 的 prisma.cmd 在 Linux CI 上不存在。
 */
export async function createTempDatabase(): Promise<TempDatabase> {
  const dir = mkdtempSync(join(tmpdir(), 'ws2-orders-'));
  const dbPath = join(dir, 'test.db');
  const url = `file:${dbPath.replace(/\\/g, '/')}`;
  const schemaPath = join(serverRoot, 'prisma', 'schema.prisma');
  const prismaCli = join(serverRoot, 'node_modules', 'prisma', 'build', 'index.js');
  execFileSync(
    process.execPath,
    [prismaCli, 'db', 'push', '--skip-generate', '--schema', schemaPath],
    {
      cwd: serverRoot,
      env: {
        ...process.env,
        DATABASE_URL: url,
        CHECKPOINT_DISABLE: '1',
        PRISMA_HIDE_UPDATE_MESSAGE: '1',
      },
      stdio: 'pipe',
      windowsHide: true,
    },
  );
  const prisma = new PrismaService({ datasources: { db: { url } } });
  await prisma.$connect();
  return {
    dir,
    url,
    prisma,
    cleanup: async () => {
      await prisma.$disconnect();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
