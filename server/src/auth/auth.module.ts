import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { AdminGuard } from './admin.guard.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JwtStrategy } from './jwt.strategy.js';
import { resolveJwtSecret } from './jwt-secret.js';

@Module({
  imports: [
    PassportModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        // 不再内联回退公开默认值：resolveJwtSecret 在非生产缺失时保留占位默认值并 WARN，
        // 生产（NODE_ENV=production）缺失/占位值时直接抛错，由 main.ts 捕获后 exit(1)
        secret: resolveJwtSecret(config.get<string>('JWT_SECRET')),
        signOptions: {
          expiresIn: Number(config.get('JWT_EXPIRES_SECONDS') || 604800),
        },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtStrategy, AdminGuard],
  // AdminGuard 供主控集成时挂到高风险控制器：@UseGuards(JwtAuthGuard, AdminGuard)
  exports: [AuthService, AdminGuard],
})
export class AuthModule {}
