import { describe, expect, it } from 'vitest'
import {
  calcItemsQuote,
  firstLine,
  lineFromTopFields,
  newLine,
  removeLine,
  toItemsPayload,
  toNumber,
  validateLines,
} from './order-items'

const a = newLine(1, {
  productId: 5,
  productName: '羊绒开衫',
  color: '黑',
  size: 'M',
  quantity: 2,
  dropshipPrice: 100,
})

describe('一单多款明细逻辑', () => {
  it('新增行带默认值与种子值', () => {
    expect(newLine(2)).toMatchObject({ key: 2, quantity: 1, dropshipPrice: 0 })
    expect(a).toMatchObject({ productName: '羊绒开衫', quantity: 2, dropshipPrice: 100 })
  })

  it('删除指定行，删光后返回空数组（回到单款模式）', () => {
    const b = newLine(2, { productName: 'B', color: '白', size: 'L' })
    expect(removeLine([a, b], 1).map((l) => l.key)).toEqual([2])
    expect(removeLine([a], 1)).toHaveLength(0)
  })

  it('逐款校验：款式/颜色/尺码/数量/代发价', () => {
    expect(validateLines([a])).toBeNull()
    expect(validateLines([])).toBe('请至少填写一款')
    expect(validateLines([newLine(1)])).toBe('第 1 款未选款式')
    expect(validateLines([newLine(1, { productName: 'X' })])).toBe('第 1 款未填颜色')
    expect(validateLines([newLine(1, { productName: 'X', color: '黑' })])).toBe('第 1 款未填尺码')
    expect(
      validateLines([newLine(1, { productName: 'X', color: '黑', size: 'M', quantity: 0 })]),
    ).toBe('第 1 款数量至少 1')
    expect(
      validateLines([
        newLine(1, { productName: 'X', color: '黑', size: 'M', quantity: 1, dropshipPrice: -1 }),
      ]),
    ).toBe('第 1 款代发价无效')
  })

  it('报价按所有款式累加 + 邮费', () => {
    const b = newLine(2, { productName: 'B', color: '白', size: 'L', quantity: 3, dropshipPrice: 20 })
    expect(calcItemsQuote([a, b], 7)).toBe(267)
  })

  it('汇总 payload 去掉内部 key，保留 productId', () => {
    expect(toItemsPayload([a])).toEqual([
      {
        productId: 5,
        productName: '羊绒开衫',
        color: '黑',
        size: 'M',
        quantity: 2,
        dropshipPrice: 100,
      },
    ])
  })

  it('首款快照用于顶层兼容字段', () => {
    expect(firstLine([a])).toEqual(lineFromTopFields(a))
  })
})

describe('数字归一化（number 输入框在用户输入后返回字符串）', () => {
  it('toNumber 把数字字符串转成 number', () => {
    expect(toNumber('1')).toBe(1)
    expect(toNumber(' 2 ')).toBe(2)
    expect(toNumber('12.5')).toBe(12.5)
    expect(toNumber(3)).toBe(3)
  })

  it('toNumber 对空值/非法值返回 NaN', () => {
    expect(Number.isNaN(toNumber(''))).toBe(true)
    expect(Number.isNaN(toNumber('   '))).toBe(true)
    expect(Number.isNaN(toNumber('abc'))).toBe(true)
    expect(Number.isNaN(toNumber(undefined))).toBe(true)
    expect(Number.isNaN(toNumber(null))).toBe(true)
    expect(Number.isNaN(toNumber(Infinity))).toBe(true)
  })

  it('回归：数量是字符串 "1" 时校验通过（修复前误报「数量至少 1」）', () => {
    const strLine = {
      ...a,
      quantity: '1' as unknown as number,
      dropshipPrice: '100' as unknown as number,
    }
    expect(validateLines([strLine])).toBeNull()
  })

  it('回归：字符串数量仍能被正确拦截（小于 1 / 非法）', () => {
    expect(
      validateLines([{ ...a, quantity: '0' as unknown as number }]),
    ).toBe('第 1 款数量至少 1')
    expect(
      validateLines([{ ...a, quantity: 'abc' as unknown as number }]),
    ).toBe('第 1 款数量至少 1')
  })

  it('回归：汇总给后端的 payload 必须是 number，否则后端 @IsInt 会 400', () => {
    const payload = toItemsPayload([
      { ...a, quantity: '2' as unknown as number, dropshipPrice: '50' as unknown as number },
    ])
    expect(typeof payload[0].quantity).toBe('number')
    expect(typeof payload[0].dropshipPrice).toBe('number')
    expect(payload[0].quantity).toBe(2)
    expect(payload[0].dropshipPrice).toBe(50)
  })

  it('报价遇到字符串数字不产生 NaN', () => {
    expect(
      calcItemsQuote([{ ...a, quantity: '2' as unknown as number }], 7),
    ).toBe(207)
  })

  it('未填完整的款式不参与报价合计', () => {
    expect(calcItemsQuote([a, { ...a, key: 2, quantity: NaN }], 0)).toBe(200)
  })
})
