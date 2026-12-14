import type { Product } from '@/lib/api'

export type MatchViewState = 'loading' | 'ready' | 'empty' | 'error'

/** 查询结果带上条件快照，用于识别乱序返回的过期响应 */
export interface MatchQueryResult {
  key: string
  items: Product[]
}

export interface MatchView {
  items: Product[]
  state: MatchViewState
}

/** 筛选条件 → 稳定快照（JSON 编码避免分隔符与条件值冲突） */
export function matchFilterKey(filters: {
  sourcePlace: string
  category: string
  material: string
}): string {
  return JSON.stringify([filters.sourcePlace, filters.category, filters.material])
}

/**
 * 解析匹配列表视图状态。
 * - 请求进行中不展示任何旧结果，避免条件切换瞬间闪现过期款式
 * - 结果快照与当前条件不一致时同样视为未就绪，防御乱序响应覆盖当前列表
 */
export function resolveMatchView(args: {
  result?: MatchQueryResult
  key: string
  isFetching: boolean
  isError: boolean
}): MatchView {
  const { result, key, isFetching, isError } = args
  if (isFetching) return { items: [], state: 'loading' }
  if (isError) return { items: [], state: 'error' }
  if (!result || result.key !== key) return { items: [], state: 'loading' }
  return result.items.length > 0
    ? { items: result.items, state: 'ready' }
    : { items: [], state: 'empty' }
}
