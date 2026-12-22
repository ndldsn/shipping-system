import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { mkdirSync } from 'fs';
import { join } from 'path';
import { validateJwtSecret } from './auth/jwt-secret.js';
import { AppModule } from './app.module.js';
import { UPLOADS_DIR } from './uploads/uploads.module.js';

async function bootstrap() {
  // NestFactory.create 期间初始化 ConfigModule（.env 在此时加载），
  // JwtModule/JwtStrategy 解析密钥时若生产环境缺失/占位值会直接抛错
  let app: NestExpressApplication;
  try {
    app = await NestFactory.create<NestExpressApplication>(AppModule);
  } catch (error) {
    console.error('启动失败：', error instanceof Error ? error : String(error));
    process.exit(1);
  }

  // 双重保险：ConfigModule 初始化完成后显式校验 JWT 密钥，
  // 生产环境缺失/占位值 → 打印明确错误并 exit(1)，拒绝启动
  try {
    validateJwtSecret(
      app.get(ConfigService).get<string>('JWT_SECRET'),
      process.env.NODE_ENV ?? 'development',
    );
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }

  app.setGlobalPrefix('api');
  app.enableCors({ origin: true, credentials: true });
  mkdirSync(UPLOADS_DIR, { recursive: true });
  app.useStaticAssets(join(process.cwd(), 'uploads'), { prefix: '/api/uploads/' });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );
  const port = process.env.PORT ? Number(process.env.PORT) : 3000;
  await app.listen(port);
  console.log(`API listening on http://localhost:${port}/api`);
}
await bootstrap();
