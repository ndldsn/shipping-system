export const OrderStatus = {
  PENDING_CONFIRM: 'PENDING_CONFIRM',
  PENDING_PAYMENT: 'PENDING_PAYMENT',
  PENDING_REPORT: 'PENDING_REPORT',
  STALL_PREPARING: 'STALL_PREPARING',
  ARRIVED: 'ARRIVED',
  QC_PASSED: 'QC_PASSED',
  QC_FAILED: 'QC_FAILED',
  PARTIALLY_SHIPPED: 'PARTIALLY_SHIPPED',
  SHIPPED: 'SHIPPED',
  RECEIVED: 'RECEIVED',
  OUT_OF_STOCK: 'OUT_OF_STOCK',
  LOGISTICS_EXCEPTION: 'LOGISTICS_EXCEPTION',
  AFTER_SALE: 'AFTER_SALE',
  /// 已退款（全额退款结案，终态）
  REFUNDED: 'REFUNDED',
  CANCELLED: 'CANCELLED',
} as const;

export type OrderStatus = (typeof OrderStatus)[keyof typeof OrderStatus];

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  PENDING_CONFIRM: '待确认',
  PENDING_PAYMENT: '待收款',
  PENDING_REPORT: '待报单',
  STALL_PREPARING: '档口备货中',
  ARRIVED: '已到货待检',
  QC_PASSED: '质检通过待发货',
  QC_FAILED: '收货异常',
  PARTIALLY_SHIPPED: '部分发货',
  SHIPPED: '已发货',
  RECEIVED: '已签收',
  OUT_OF_STOCK: '缺货',
  LOGISTICS_EXCEPTION: '物流异常',
  AFTER_SALE: '售后',
  REFUNDED: '已退款',
  CANCELLED: '已取消',
};

/** 允许的状态流转（主单闭环先开放前几段，其余预置） */
export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  /** 确认即备货（收款环节已下线）；PENDING_PAYMENT 仅历史数据出口 */
  PENDING_CONFIRM: [
    OrderStatus.STALL_PREPARING,
    OrderStatus.PENDING_PAYMENT,
    OrderStatus.CANCELLED,
  ],
  /** 收款齐 → 直接进档口备货（报单环节已取消） */
  PENDING_PAYMENT: [OrderStatus.STALL_PREPARING, OrderStatus.CANCELLED],
  /** 已废弃：历史数据可能停留在此状态，仅保留出口便于清理 */
  PENDING_REPORT: [OrderStatus.STALL_PREPARING, OrderStatus.CANCELLED],
  /** 备货中可直接对客发货（到货确认与质检环节已下线） */
  STALL_PREPARING: [
    OrderStatus.SHIPPED,
    OrderStatus.PARTIALLY_SHIPPED,
    OrderStatus.ARRIVED,
    OrderStatus.OUT_OF_STOCK,
    OrderStatus.LOGISTICS_EXCEPTION,
    OrderStatus.REFUNDED,
    OrderStatus.AFTER_SALE,
  ],
  /** 已废弃：到货/质检环节已下线，历史数据可能停留，仅保留出口便于清理 */
  ARRIVED: [OrderStatus.QC_PASSED, OrderStatus.QC_FAILED, OrderStatus.OUT_OF_STOCK, OrderStatus.SHIPPED],
  QC_PASSED: [
    OrderStatus.SHIPPED,
    OrderStatus.PARTIALLY_SHIPPED,
    OrderStatus.ARRIVED,
  ],
  QC_FAILED: [
    OrderStatus.ARRIVED,
    OrderStatus.QC_PASSED,
    OrderStatus.AFTER_SALE,
    OrderStatus.CANCELLED,
    OrderStatus.REFUNDED,
  ],
  SHIPPED: [
    OrderStatus.RECEIVED,
    OrderStatus.PARTIALLY_SHIPPED,
    OrderStatus.LOGISTICS_EXCEPTION,
    OrderStatus.AFTER_SALE,
    OrderStatus.QC_PASSED,
    OrderStatus.ARRIVED,
    OrderStatus.STALL_PREPARING,
    OrderStatus.REFUNDED,
  ],
  /** 部分发货：可继续补发剩余款 → 已发货；已发部分可签收/异常/售后 */
  PARTIALLY_SHIPPED: [
    OrderStatus.SHIPPED,
    OrderStatus.RECEIVED,
    OrderStatus.LOGISTICS_EXCEPTION,
    OrderStatus.AFTER_SALE,
    OrderStatus.CANCELLED,
    OrderStatus.QC_PASSED,
    OrderStatus.ARRIVED,
    OrderStatus.STALL_PREPARING,
    OrderStatus.REFUNDED,
  ],
  RECEIVED: [OrderStatus.AFTER_SALE, OrderStatus.REFUNDED],
  /** 缺货：等货回备货中 / 换款直接回备货中 / 退款结案已退款 / 直接取消 */
  OUT_OF_STOCK: [
    OrderStatus.STALL_PREPARING,
    OrderStatus.ARRIVED,
    OrderStatus.CANCELLED,
    OrderStatus.AFTER_SALE,
    OrderStatus.REFUNDED,
  ],
  LOGISTICS_EXCEPTION: [
    OrderStatus.SHIPPED,
    OrderStatus.RECEIVED,
    OrderStatus.AFTER_SALE,
    OrderStatus.CANCELLED,
    // 撤回发货回退（异常中发现发错单，直接退回待发货）
    OrderStatus.PARTIALLY_SHIPPED,
    OrderStatus.QC_PASSED,
    OrderStatus.ARRIVED,
    OrderStatus.STALL_PREPARING,
  ],
  AFTER_SALE: [
    OrderStatus.RECEIVED,
    OrderStatus.STALL_PREPARING,
    OrderStatus.CANCELLED,
    OrderStatus.REFUNDED,
  ],
  /** 已退款：终态（钱已退回，不再流转） */
  REFUNDED: [],
  CANCELLED: [],
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return (ORDER_TRANSITIONS[from] ?? []).includes(to);
}
