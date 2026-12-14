import { describe, expect, it } from 'vitest'
import {
  addMultiValue,
  parseMultiValue,
  removeMultiValue,
  serializeMultiValue,
  toggleMultiValue,
} from './multi-value'

describe('多选字段值工具', () => {
  it('解析逗号分隔字符串并去重、去空（兼容中文逗号/顿号）', () => {
    expect(parseMultiValue('黑,白,黑，灰、 红 ')).toEqual(['黑', '白', '灰', '红'])
    expect(parseMultiValue(null)).toEqual([])
    expect(parseMultiValue('')).toEqual([])
  })

  it('点选：未选则追加，已选则取消；忽略空值且不去重已有项顺序', () => {
    expect(toggleMultiValue(['黑'], '白')).toEqual(['黑', '白'])
    expect(toggleMultiValue(['黑', '白'], '黑')).toEqual(['白'])
    expect(toggleMultiValue(['黑'], '   ')).toEqual(['黑'])
  })

  it('自定义添加：忽略空值与重复项，并支持逗号分隔批量添加', () => {
    expect(addMultiValue(['黑'], '  白  ')).toEqual(['黑', '白'])
    expect(addMultiValue(['黑'], '黑')).toEqual(['黑'])
    expect(addMultiValue(['黑'], '  ')).toEqual(['黑'])
    expect(addMultiValue(['黑'], '白，红, 黑, 灰')).toEqual(['黑', '白', '红', '灰'])
  })

  it('移除指定项', () => {
    expect(removeMultiValue(['黑', '白', '红'], '白')).toEqual(['黑', '红'])
    expect(removeMultiValue(['黑'], '不存在')).toEqual(['黑'])
  })

  it('序列化为逗号字符串，编辑回显再保存不产生重复或空项', () => {
    const original = '黑,白,红'
    const parsed = parseMultiValue(original)
    expect(serializeMultiValue(parsed)).toBe(original)
    expect(serializeMultiValue(toggleMultiValue(parsed, '白'))).toBe('黑,红')
    expect(serializeMultiValue(addMultiValue(parsed, '灰'))).toBe('黑,白,红,灰')
  })
})
