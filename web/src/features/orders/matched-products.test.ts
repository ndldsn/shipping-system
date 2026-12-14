import type { Product } from '@/lib/api'
import { describe, expect, it } from 'vitest'
import { matchFilterKey, resolveMatchView, type MatchQueryResult } from './matched-products'

function product(id: number, name: string): Product {
  return {
    id,
    name,
    sourcePlace: null,
    category: null,
    material: null,
    searchKeys: null,
    costPrice: 0,
    dropshipPrice: 0,
    images: null,
    colorList: null,
    sizeList: null,
    stallId: null,
    stall: null,
    status: 'active',
    remark: null,
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
}

const currentKey = matchFilterKey({ sourcePlace: '广州', category: '上衣', material: '' })
const oldKey = matchFilterKey({ sourcePlace: '杭州', category: '裤子', material: '' })
const fresh = product(1, '新品 A')
const stale = product(2, '旧款 B')

describe('matchFilterKey', () => {
  it('条件未选全时保留空位，任一条件切换都会产生新 key', () => {
    const partial = matchFilterKey({ sourcePlace: '广州', category: '', material: '' })
    expect(partial).toBe(matchFilterKey({ sourcePlace: '广州', category: '', material: '' }))
    expect(partial).not.toBe(matchFilterKey({ sourcePlace: '杭州', category: '', material: '' }))
    expect(partial).not.toBe(matchFilterKey({ sourcePlace: '广州', category: '上衣', material: '' }))
  })
})

describe('resolveMatchView', () => {
  it('加载中不展示任何旧结果', () => {
    const result: MatchQueryResult = { key: currentKey, items: [stale] }
    expect(resolveMatchView({ result, key: currentKey, isFetching: true, isError: false })).toEqual(
      { items: [], state: 'loading' },
    )
  })

  it('忽略乱序返回的过期响应（key 与当前条件不符）', () => {
    const lateResult: MatchQueryResult = { key: oldKey, items: [stale] }
    const view = resolveMatchView({
      result: lateResult,
      key: currentKey,
      isFetching: false,
      isError: false,
    })
    expect(view).toEqual({ items: [], state: 'loading' })
  })

  it('条件对应的结果就绪时展示最新款式', () => {
    const result: MatchQueryResult = { key: currentKey, items: [fresh] }
    expect(resolveMatchView({ result, key: currentKey, isFetching: false, isError: false })).toEqual(
      { items: [fresh], state: 'ready' },
    )
  })

  it('无匹配结果时返回空态', () => {
    const result: MatchQueryResult = { key: currentKey, items: [] }
    expect(resolveMatchView({ result, key: currentKey, isFetching: false, isError: false })).toEqual(
      { items: [], state: 'empty' },
    )
  })

  it('请求失败时返回错误态且不展示过期数据', () => {
    const result: MatchQueryResult = { key: oldKey, items: [stale] }
    expect(resolveMatchView({ result, key: currentKey, isFetching: false, isError: true })).toEqual(
      { items: [], state: 'error' },
    )
  })
})
