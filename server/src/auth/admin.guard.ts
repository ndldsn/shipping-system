import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

/**
 * 管理员守卫：依赖 JwtAuthGuard 先行解析出的 request.user.role。
 * 普通已登录用户（role !== 'admin'）访问挂了本守卫的路由 → 403。
 * 供主控在集成时挂到高风险控制器（备份/恢复、系统参数、删除等）：
 * @UseGuards(JwtAuthGuard, AdminGuard)
 */
@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<{ user?: { role?: string } }>();
    if (!req.user || req.user.role !== 'admin') {
      throw new ForbiddenException('权限不足：该操作需要管理员（admin）角色');
    }
    return true;
  }
}
