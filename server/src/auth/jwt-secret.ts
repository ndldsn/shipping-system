import { Logger } from '@nestjs/common';

const logger = new Logger('Auth');

/** 公开占位密钥：生产环境禁止使用，仅作非生产默认值。 */
export const JWT_SECRET_PLACEHOLDER = 'change-me-in-production';

/**
 * 校验 JWT 签名密钥在当前环境是否可用。
 *
 * - `NODE_ENV=production` 且密钥缺失/空白/仍为公开占位值 → 抛 Error，
 *   调用方必须捕获后 `process.exit(1)` 拒绝启动（fail-fast）：
 *   部署漏配时若继续启动，任何人都能用公开占位值伪造任意用户 token。
 * - 非生产环境缺失/占位值 → 保留默认占位值并打 WARN 日志，不阻止启动。
 *
 * 纯函数：不读 process.env，参数全部显式传入，便于单测。
 */
export function validateJwtSecret(secret: string | undefined, nodeEnv: string): void {
  const missingOrPlaceholder =
    !secret || secret.trim() === '' || secret === JWT_SECRET_PLACEHOLDER;
  if (!missingOrPlaceholder) return;

  if (nodeEnv === 'production') {
    throw new Error(
      `生产启动被拒绝：JWT_SECRET 缺失或仍为公开占位值 "${JWT_SECRET_PLACEHOLDER}"。` +
        '生产必须显式配置强随机密钥（例如 openssl rand -hex 32）后重启，' +
        '否则攻击者可伪造任意用户令牌。',
    );
  }

  logger.warn(
    'JWT_SECRET 未配置或仍为公开占位值，当前为非生产环境，已回退到默认值。' +
      '生产（NODE_ENV=production）下会立即启动失败，请配置强随机密钥（openssl rand -hex 32）。',
  );
}

/**
 * 计算实际用于签发/校验的密钥：
 * 先执行 {@link validateJwtSecret}（生产非法值直接抛出），
 * 非生产缺失时回退到占位默认值。
 */
export function resolveJwtSecret(
  secret: string | undefined,
  nodeEnv: string = process.env.NODE_ENV ?? 'development',
): string {
  validateJwtSecret(secret, nodeEnv);
  return !secret || secret.trim() === '' ? JWT_SECRET_PLACEHOLDER : secret;
}
