import {
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { AuthService } from './auth.service.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';

/** 登录失败限流（单实例内存）：15 分钟内同一用户名/IP 连续失败 5 次，锁定 15 分钟 */
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 5;
const loginFailures = new Map<
  string,
  { count: number; firstAt: number; blockedUntil: number }
>();

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('login')
  async login(@Body() dto: LoginDto, @Req() req: { ip?: string }) {
    const key = `${dto.username}:${req.ip ?? 'unknown'}`;
    const now = Date.now();
    const record = loginFailures.get(key);
    if (record && record.blockedUntil > now) {
      throw new HttpException(
        '登录失败次数过多，请 15 分钟后再试',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    try {
      const result = await this.auth.login(dto);
      loginFailures.delete(key);
      return result;
    } catch (error) {
      if (!(error instanceof UnauthorizedException)) throw error;
      const current =
        record && now - record.firstAt < LOGIN_WINDOW_MS
          ? record
          : { count: 0, firstAt: now, blockedUntil: 0 };
      current.count += 1;
      if (current.count >= LOGIN_MAX_FAILURES) {
        current.blockedUntil = now + LOGIN_WINDOW_MS;
      }
      loginFailures.set(key, current);
      throw error;
    }
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  me(@Req() req: { user: { userId: number } }) {
    return this.auth.me(req.user.userId);
  }

  @Post('change-password')
  @UseGuards(JwtAuthGuard)
  changePassword(
    @Req() req: { user: { userId: number } },
    @Body() dto: ChangePasswordDto,
  ) {
    return this.auth.changePassword(req.user.userId, dto);
  }
}
