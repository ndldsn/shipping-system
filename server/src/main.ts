import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { mkdirSync } from 'fs';
import { join } from 'path';
import { resolveJwtSecret, validateJwtSecret } from './auth/jwt-secret.js';
import { AppModule } from './app.module.js';
import { UPLOADS_DIR } from './uploads/uploads.module.js';
import { MaintenanceService } from './shared/maintenance/maintenance.service.js';

/** 前端 auth-store 写入的 Cookie 名（历史模板名，保持兼容） */
const AUTH_COOKIE = 'thisisjustarandomstring';

function cookieValue(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return undefined;
}

/** 从 Authorization / query token / 前端 Cookie 中提取 JWT */
function extractToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7);
  const queryToken = req.query.token;
  if (typeof queryToken === 'string' && queryToken) return queryToken;
  const raw = cookieValue(req.headers.cookie, AUTH_COOKIE);
  if (!raw) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'string' ? parsed : raw;
  } catch {
    return raw;
  }
}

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
  // 默认不开放跨域（前端经 nginx/Vite 同源反代）；确需独立域名时配置 CORS_ORIGINS
  const allowedOrigins = (process.env.CORS_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  app.enableCors({
    origin: allowedOrigins.length ? allowedOrigins : false,
    credentials: true,
  });
  app.useBodyParser('json', { limit: '5mb' });
  app.enableShutdownHooks();

  const maintenance = app.get(MaintenanceService);
  app.use((req: Request, res: Response, next: NextFunction) => {
    const isHealth = req.path.startsWith('/api/health');
    const isRestore = req.method === 'POST' && req.path === '/api/system/restore';
    if (maintenance.isActive && !isHealth && !isRestore) {
      res.setHeader('Retry-After', '30');
      res.status(503).json({
        message: `${maintenance.currentReason}，请稍后重试`,
      });
      return;
    }
    next();
  });

  const logger = new Logger('HTTP');
  app.use((req: Request, res: Response, next: NextFunction) => {
    const startedAt = Date.now();
    res.on('finish', () => {
      logger.log(
        `${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - startedAt}ms`,
      );
    });
    next();
  });
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });

  mkdirSync(UPLOADS_DIR, { recursive: true });
  // 上传图片不再公开：静态目录前先校验 JWT（Authorization / ?token= / 前端 Cookie）
  const jwt = new JwtService({
    secret: resolveJwtSecret(app.get(ConfigService).get<string>('JWT_SECRET')),
  });
  app.use('/api/uploads', (req: Request, res: Response, next: NextFunction) => {
    const token = extractToken(req);
    if (!token) {
      res.status(401).json({ message: '未登录，无法访问上传文件' });
      return;
    }
    void jwt
      .verifyAsync(token)
      .then(() => next())
      .catch(() => {
        res.status(401).json({ message: '登录已失效，无法访问上传文件' });
      });
  });
  app.useStaticAssets(join(process.cwd(), 'uploads'), {
    prefix: '/api/uploads/',
    maxAge: '7d',
    immutable: true,
  });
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
