/** 多选字段的值工具：内部用去重字符串数组，持久化用逗号分隔字符串（与后端 colorList/sizeList 兼容）。 */

export function parseMultiValue(raw: string | null | undefined): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const part of (raw ?? '').split(/[,，、]/)) {
    const v = part.trim()
    if (v && !seen.has(v)) {
      seen.add(v)
      out.push(v)
    }
  }
  return out
}

export function serializeMultiValue(items: string[]): string {
  return parseMultiValue(items.join(',')).join(',')
}

export function toggleMultiValue(items: string[], value: string): string[] {
  const v = value.trim()
  if (!v) return items
  return items.includes(v) ? items.filter((x) => x !== v) : [...items, v]
}

export function addMultiValue(items: string[], value: string): string[] {
  const incoming = parseMultiValue(value)
  if (!incoming.length) return items
  const next = [...items]
  for (const v of incoming) {
    if (!next.includes(v)) next.push(v)
  }
  return next.length === items.length ? items : next
}

export function removeMultiValue(items: string[], value: string): string[] {
  return items.filter((x) => x !== value)
}
