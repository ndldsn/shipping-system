import { describe, expect, it } from 'vitest'
import { filterComboOptions } from './combo-options'

describe('filterComboOptions', () => {
  const options = ['黑', '白', '灰', '黑']

  it('未处于输入过滤态时即使已有选中值也返回全部去重选项', () => {
    expect(filterComboOptions(options, '黑', false)).toEqual(['黑', '白', '灰'])
  })

  it('主动输入过滤态且输入非空时按子串筛选（忽略大小写）', () => {
    expect(filterComboOptions(['S', 'M', 'XL', 'XXL'], 'xl', true)).toEqual([
      'XL',
      'XXL',
    ])
  })

  it('主动输入过滤态但清空输入后恢复展示全部选项', () => {
    expect(filterComboOptions(options, '   ', true)).toEqual(['黑', '白', '灰'])
  })
})
