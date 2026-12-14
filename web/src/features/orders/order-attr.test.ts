import { describe, expect, it } from 'vitest'
import {
  resolvePickedProductAttrs,
  resolveProductAttrOptions,
  splitAttrList,
} from './order-attr'

describe('order-attr', () => {
  const baseColors = [
    { name: '黑', status: 'active' },
    { name: '白', status: 'active' },
    { name: '旧色', status: 'disabled' },
    { name: '藏青', status: 'active' },
  ]

  it('拆分去重商品颜色/尺码字符串', () => {
    expect(splitAttrList('奶杏, 炭黑，奶杏、雾蓝')).toEqual(['奶杏', '炭黑', '雾蓝'])
    expect(splitAttrList(null)).toEqual([])
  })

  it('商品配置了专属颜色/尺码时仅返回商品自带选项，不混入全局基础数据', () => {
    expect(resolveProductAttrOptions('奶杏, 雾蓝', baseColors)).toEqual({
      options: ['奶杏', '雾蓝'],
      fromProduct: true,
    })
  })

  it('商品未配置专属色码或未选商品时回退到启用的基础数据', () => {
    expect(resolveProductAttrOptions('', baseColors)).toEqual({
      options: ['黑', '白', '藏青'],
      fromProduct: false,
    })
    expect(resolveProductAttrOptions(undefined, baseColors)).toEqual({
      options: ['黑', '白', '藏青'],
      fromProduct: false,
    })
  })

  it('选取商品时：单色/单码自动带出；多色/多码时清理不属于新商品的旧值', () => {
    // 唯一色码自动带出
    expect(
      resolvePickedProductAttrs(
        { colorList: '燕麦色', sizeList: '均码' },
        '黑',
        'L',
      ),
    ).toEqual({ color: '燕麦色', size: '均码' })

    // 多色多码：当前值无效时清空，当前值有效时保留
    expect(
      resolvePickedProductAttrs(
        { colorList: '奶杏,雾蓝', sizeList: 'S,M,L' },
        '黑',
        'M',
      ),
    ).toEqual({ color: '' })

    // 首次选择（当前为空）：多色多码不预填
    expect(
      resolvePickedProductAttrs(
        { colorList: '奶杏,雾蓝', sizeList: 'S,M' },
        '',
        '',
      ),
    ).toEqual({})
  })
})
