import { IsIn, IsOptional, IsString } from 'class-validator';

/** 订单统计分组维度 */
export const ORDER_STATS_GROUPS = ['day', 'product', 'customer', 'stall'] as const;
export type OrderStatsGroup = (typeof ORDER_STATS_GROUPS)[number];

export class OrderStatsDto {
  /** 下单日期起（YYYY-MM-DD），默认近 30 天 */
  @IsOptional()
  @IsString()
  dateFrom?: string;

  /** 下单日期止（YYYY-MM-DD），默认今天 */
  @IsOptional()
  @IsString()
  dateTo?: string;

  /** 分组维度：day 按天 / product 按款 / customer 按客户 / stall 按档口 */
  @IsOptional()
  @IsIn(ORDER_STATS_GROUPS as unknown as string[])
  groupBy?: OrderStatsGroup;
}
