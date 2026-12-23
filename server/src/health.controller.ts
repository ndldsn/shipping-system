import { Controller, Get } from '@nestjs/common';

/** 轻量健康检查：供容器 healthcheck / 反代探活使用 */
@Controller('health')
export class HealthController {
  @Get()
  health() {
    return {
      status: 'ok',
      uptime: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }
}
