/**
 * 代购报价 = 代发价 × 数量 + 邮费。
 *
 * 表单里的 number input 在用户输入后返回的是字符串，直接相加会变成字符串拼接，
 * 再调用 toFixed 就会抛 TypeError 导致页面崩溃。这里统一做显式数字转换。
 */
export function calcQuoteAmount(
  dropshipPrice: unknown,
  quantity: unknown,
  freight: unknown,
): number {
  const price = Number(dropshipPrice) || 0
  const qty = Number(quantity) || 1
  const fee = Number(freight) || 0
  return Number((price * qty + fee).toFixed(2))
}
