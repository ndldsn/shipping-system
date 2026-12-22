import { OmitType, PartialType } from '@nestjs/mapped-types';
import { CreateOrderDto } from './create-order.dto.js';

/**
 * 订单编辑不支持整组替换明细：从白名单移除 items，HTTP 层由全局
 * ValidationPipe 直接拒绝；服务层也会显式拒绝运行时透传的 items。
 */
export class UpdateOrderDto extends PartialType(
  OmitType(CreateOrderDto, ['items'] as const),
) {}
