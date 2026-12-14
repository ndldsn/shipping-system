import { describe, expect, it } from 'vitest'
import { calcQuoteAmount } from './order-quote'

describe('calcQuoteAmount', () => {
  it('邮费输入为字符串数字时按数值计算（不再字符串拼接）', () => {
    expect(calcQuoteAmount(10, 1, '5')).toBe(15)
    expect(calcQuoteAmount('10', '2', '5')).toBe(25)
  })

  it('支持小数与两位精度', () => {
    expect(calcQuoteAmount(19.9, 3, '12.35')).toBe(72.05)
  })

  it('空值按默认值处理', () => {
    expect(calcQuoteAmount(10, '', '')).toBe(10)
    expect(calcQuoteAmount('', '', '')).toBe(0)
  })

  it('非法输入退化为 0 / 1，不抛异常', () => {
    expect(calcQuoteAmount('abc', NaN, undefined)).toBe(0)
  })
})
