import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../prisma/prisma.service.js';
import { resolveJwtSecret } from './jwt-secret.js';

/** JwtStrategy.validate 返回的 request.user 形状（含角色与令牌版本）。 */
export interface AuthUser {
  userId: number;
  username: string;
  role: string;
  tokenVersion: number;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: resolveJwtSecret(config.get<string>('JWT_SECRET')),
    });
  }

  /**
   * 每次请求查库校验（不再信任 payload 本身）：
   * - 用户不存在、已禁用（status !== 'active'）→ 401；
   * - payload.tokenVersion 与库中不一致（改密/轮换/禁用后 +1）→ 401。
   * 旧 token 在改密后立即失效；存量无 tokenVersion 的 token 按 0 处理，
   * 与默认值 @default(0) 兼容。
   */
  async validate(
    payload: { sub: number; username?: string; role?: string; tokenVersion?: number },
  ): Promise<AuthUser> {
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        username: true,
        role: true,
        status: true,
        tokenVersion: true,
      },
    });
    if (!user || user.status !== 'active') {
      throw new UnauthorizedException('用户不存在或已被禁用，请重新登录');
    }
    if (user.tokenVersion !== (payload.tokenVersion ?? 0)) {
      throw new UnauthorizedException('令牌已失效，请重新登录');
    }
    return {
      userId: user.id,
      username: user.username,
      role: user.role,
      tokenVersion: user.tokenVersion,
    };
  }
}
