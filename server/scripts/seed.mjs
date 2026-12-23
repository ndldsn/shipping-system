/* Seed admin user: node scripts/seed.mjs */
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  const username = process.env.SEED_USERNAME || 'admin';
  const password = process.env.SEED_PASSWORD || 'admin123';
  const passwordHash = await bcrypt.hash(password, 10);
  const forceReset =
    process.argv.includes('--force-reset') || process.env.SEED_FORCE_RESET === '1';
  const user = await prisma.user.upsert({
    where: { username },
    // 已存在的账号默认只恢复启用状态，不重置密码，避免误跑 seed 把生产密码改回默认值
    update: forceReset ? { passwordHash, status: 'active' } : { status: 'active' },
    create: { username, passwordHash, name: '管理员', role: 'admin' },
  });
  console.log(
    forceReset
      ? `Seeded user: ${user.username} (password reset)`
      : `Seeded user: ${user.username} (existing password kept)`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
