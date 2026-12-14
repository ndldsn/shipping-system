import type { BaseItem, Product } from '@/lib/api'

/** 拆分逗号/中文逗号/顿号分隔的色码字符串并去重 */
export function splitAttrList(raw: string | null | undefined): string[] {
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

/**
 * 解析颜色 / 尺码下拉可选项：
 * - 若已匹配到商品且该商品自身配置了 colorList / sizeList（非空），仅返回该商品专属选项，
 *   不混入庞大的全局基础数据；
 * - 否则（未选商品，或该商品未配置专属色码）回退到启用的基础数据。
 */
export function resolveProductAttrOptions(
  productAttrList: string | null | undefined,
  baseItems: Array<Pick<BaseItem, 'name' | 'status'>> | undefined,
): { options: string[]; fromProduct: boolean } {
  const productAttrs = splitAttrList(productAttrList)
  if (productAttrs.length > 0) {
    return { options: productAttrs, fromProduct: true }
  }
  const seen = new Set<string>()
  const baseAttrs: string[] = []
  for (const item of baseItems ?? []) {
    if (item.status !== 'active') continue
    const v = item.name.trim()
    if (v && !seen.has(v)) {
      seen.add(v)
      baseAttrs.push(v)
    }
  }
  return { options: baseAttrs, fromProduct: false }
}

/**
 * 选取商品时计算应自动带出/清理的颜色与尺码：
 * - 商品专属属性仅有 1 项时自动带出；
 * - 商品专属属性有多个时：若当前已填值不在该商品属性中则清空（防止保留上个商品的无效属性），
 *   否则保留当前值（空值保持空以便用户下拉选择）。
 */
export function resolvePickedProductAttrs(
  product: Pick<Product, 'colorList' | 'sizeList'>,
  currentColor: string,
  currentSize: string,
): { color?: string; size?: string } {
  const colors = splitAttrList(product.colorList)
  const sizes = splitAttrList(product.sizeList)
  const patch: { color?: string; size?: string } = {}

  if (colors.length === 1) {
    patch.color = colors[0]
  } else if (colors.length > 1 && currentColor && !colors.includes(currentColor)) {
    patch.color = ''
  }

  if (sizes.length === 1) {
    patch.size = sizes[0]
  } else if (sizes.length > 1 && currentSize && !sizes.includes(currentSize)) {
    patch.size = ''
  }

  return patch
}
