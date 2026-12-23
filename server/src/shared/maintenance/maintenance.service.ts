import { Injectable } from '@nestjs/common';

/**
 * 维护模式：数据库恢复期间暂停业务请求，避免 Prisma 断开/重连窗口内的读写失败。
 * 单实例内存标记；恢复接口自身与健康检查不受影响。
 */
@Injectable()
export class MaintenanceService {
  private active = false;
  private reason = '';

  begin(reason = '系统维护中'): void {
    this.active = true;
    this.reason = reason;
  }

  end(): void {
    this.active = false;
    this.reason = '';
  }

  get isActive(): boolean {
    return this.active;
  }

  get currentReason(): string {
    return this.reason;
  }
}
