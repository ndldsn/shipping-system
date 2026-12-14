/** 一单多款：订单明细行的纯逻辑，便于单测与页面复用。 */

export interface OrderItemLine {
  key: number
  productId?: number
  productName: string
  color: string
  size: string
  quantity: number
  dropshipPrice: number
  /** 卡片收起态：填好后自动收起，点击展开可改 */
  collapsed?: boolean
  /** 用户手动展开过（填好后再改完不自动收起，避免反复弹开） */
  held?: boolean
}

export type ItemInput = Omit<OrderItemLine, 'key'>

/**
 * 表单 number 输入框在用户手动输入后，react-hook-form 存的是字符串（如 "1"）。
 * 而 Number.isFinite("1") === false，直接校验会把合法的 1 判为非法；
 * 直接透传给后端又会被 @IsInt() 拒绝（class-transformer 默认不做隐式转换）。
 * 这里统一把「可能是字符串的数字」转成 number，空值/非法值返回 NaN 交由校验拦截。
 */
export function toNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return NaN
    const n = Number(trimmed)
    return Number.isFinite(n) ? n : NaN
  }
  return NaN
}

export function newLine(key: number, seed?: Partial<ItemInput>): OrderItemLine {
  return {
    key,
    productId: undefined,
    productName: '',
    color: '',
    size: '',
    quantity: 1,
    dropshipPrice: 0,
    collapsed: false,
    ...seed,
  }
}

/** 一款是否已填好：款名/颜色/尺码非空、数量≥1、代发价≥0（与 validateLines 逐项规则一致） */
export function isLineComplete(l: {
  productName: string
  color: string
  size: string
  quantity: number
  dropshipPrice: number
}): boolean {
  const qty = toNumber(l.quantity)
  const price = toNumber(l.dropshipPrice)
  return (
    !!l.productName.trim() &&
    !!l.color.trim() &&
    !!l.size.trim() &&
    Number.isFinite(qty) &&
    qty >= 1 &&
    Number.isFinite(price) &&
    price >= 0
  )
}

/** 顶层款式字段映射到明细行（首款兼容快照来源） */
export function lineFromTopFields(fields: ItemInput): ItemInput {
  return {
    productId: fields.productId,
    productName: fields.productName,
    color: fields.color,
    size: fields.size,
    quantity: toNumber(fields.quantity),
    dropshipPrice: toNumber(fields.dropshipPrice),
  }
}

/** 删除指定行；返回剩余行（可能为空，表示回到单款式模式） */
export function removeLine(lines: OrderItemLine[], key: number): OrderItemLine[] {
  return lines.filter((l) => l.key !== key)
}

/** 至少一款，且每款款式/颜色/尺码非空、数量≥1、代发价≥0 */
export function validateLines(lines: OrderItemLine[]): string | null {
  if (!lines.length) return '请至少填写一款'
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    const label = `第 ${i + 1} 款`
    if (!l.productName.trim()) return `${label}未选款式`
    if (!l.color.trim()) return `${label}未填颜色`
    if (!l.size.trim()) return `${label}未填尺码`
    const qty = toNumber(l.quantity)
    if (!Number.isFinite(qty) || qty < 1) return `${label}数量至少 1`
    const price = toNumber(l.dropshipPrice)
    if (!Number.isFinite(price) || price < 0) return `${label}代发价无效`
  }
  return null
}

/** 代购报价 = 所有款式小计 + 邮费 */
export function calcItemsQuote(lines: OrderItemLine[], freight: number): number {
  const goods = lines.reduce((sum, l) => {
    const price = toNumber(l.dropshipPrice)
    const qty = toNumber(l.quantity)
    // 未填完整的款式不参与报价，避免 NaN 污染合计
    if (!Number.isFinite(price) || !Number.isFinite(qty)) return sum
    return sum + price * qty
  }, 0)
  return Number((goods + (Number(freight) || 0)).toFixed(2))
}

/** 汇总为后端 items 数组（去掉内部 key，数字统一转 number） */
export function toItemsPayload(lines: OrderItemLine[]): ItemInput[] {
  return lines.map((l) => ({
    ...(l.productId ? { productId: l.productId } : {}),
    productName: l.productName.trim(),
    color: l.color.trim(),
    size: l.size.trim(),
    quantity: toNumber(l.quantity),
    dropshipPrice: toNumber(l.dropshipPrice),
  }))
}

/** 首款快照：多款下单时顶层字段取第一款 */
export function firstLine(lines: OrderItemLine[]): ItemInput {
  return lineFromTopFields(lines[0])
}
