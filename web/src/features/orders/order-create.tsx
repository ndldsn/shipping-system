import { z } from 'zod'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { ComboInput } from '@/components/common/combo-input'
import { ImageUpload } from '@/components/common/image-upload'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import {
  createOrder,
  fetchBase,
  fetchCustomers,
  fetchMatchingProducts,
  fetchProducts,
  type CreateOrderPayload,
  type Customer,
  type Product,
} from '@/lib/api'
import { matchFilterKey, resolveMatchView } from './matched-products'
import { resolvePickedProductAttrs, resolveProductAttrOptions } from './order-attr'
import { calcQuoteAmount } from './order-quote'
import {
  calcItemsQuote,
  isLineComplete,
  newLine,
  removeLine,
  toItemsPayload,
  toNumber,
  validateLines,
  type OrderItemLine,
} from './order-items'

const formSchema = z.object({
  productId: z.number().optional(),
  customerId: z.number().optional(),
  productName: z.string().min(1, '必填'),
  color: z.string().min(1, '必填'),
  size: z.string().min(1, '必填'),
  quantity: z.coerce
    .number({ error: '请输入数量' })
    .int('数量必须是整数')
    .min(1, '数量至少 1'),
  dropshipPrice: z.coerce
    .number({ error: '请输入代发价' })
    .min(0, '代发价不能小于 0'),
  freight: z.coerce
    .number({ error: '请输入邮费' })
    .min(0, '邮费不能小于 0'),
  wechatName: z.string().optional(),
  receiverName: z.string().min(1, '必填'),
  receiverPhone: z.string().regex(/^1\d{10}$/, '11 位手机号'),
  province: z.string().min(1, '必填'),
  city: z.string().min(1, '必填'),
  district: z.string().min(1, '必填'),
  address: z.string().min(3, '详细地址至少 3 个字'),
  customerRemark: z.string().optional(),
  confirmScreenshot: z.string().optional(),
})

/** 是否像人名：1-4 字中文/字母，且不像地址楼盘词 */
function isLikelyName(s: string): boolean {
  if (!s || s.length < 1 || s.length > 4) return false
  if (!/^[一-龥A-Za-z]+$/.test(s)) return false
  if (
    /幢|号|室|单元|楼层|栋|路|街|巷|小区|大厦|广场|花园|公寓|别墅|大楼|大院|新村|名邸|公馆|大道|大街|华都|华城|华府|华庭|豪园|雅苑|佳苑|名苑|花苑|花城|水岸|半岛|港湾|中心|国际/.test(
      s,
    )
  ) {
    return false
  }
  // 4 字且以楼盘常见字结尾 → 多半是楼盘名
  if (s.length === 4 && /[都城府湾园庄邸阁轩苑居寓村坊台堡堂庐舍]$/.test(s)) return false
  return true
}

/** 粘贴地址自动识别：姓名 / 手机号 / 省市区 / 详细地址 */
function parseAddress(raw: string) {
  // 归一化：分隔符→空格，压缩空白（含换行）
  const text = raw
    .replace(/[，,；;、\n\r\t]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  // 1. 手机号（允许内部空格/横线，如 158 6165 2126）
  const phoneM = text.match(/1[3-9](?:[\s-]?\d){9}/)
  let phone = ''
  let before = text
  let after = ''
  if (phoneM) {
    phone = phoneM[0].replace(/[\s-]/g, '')
    before = text.slice(0, phoneM.index).replace(/[\s-]+$/, '')
    after = text.slice(phoneM.index! + phoneM[0].length).replace(/^[\s-]+/, '')
  }

  // 2. 姓名：优先紧挨手机号（前/后），其次整段开头
  let name = ''
  // 2a. 手机号前的 1-4 字（如「…天朝华都21幢504 吴158…」取「吴」）
  const nb = before.match(/([一-龥A-Za-z]{1,4})$/)
  if (nb && isLikelyName(nb[1])) {
    name = nb[1]
    before = before.slice(0, before.length - name.length).replace(/[\s-]+$/, '')
  }
  // 2b. 手机号后的 1-4 字
  if (!name && after) {
    const na = after.match(/^([一-龥A-Za-z]{1,4})/)
    if (na && isLikelyName(na[1])) {
      name = na[1]
      after = after.slice(name.length).replace(/^[\s-]+/, '')
    }
  }
  // 2c. 整段开头（如「张三 江苏省…」），仅取 2-3 字常见姓名长度
  if (!name) {
    const ns = before.match(/^([一-龥A-Za-z]{2,3})\s+/)
    if (ns && isLikelyName(ns[1])) {
      name = ns[1]
      before = before.slice(name.length).trim()
    }
  }

  // 3. 省 / 市 / 区县 + 详细地址
  let rest = `${before} ${after}`.replace(/\s+/g, ' ').trim()

  const provinceMatch = rest.match(/^(.*?省|.*?自治区|北京市|上海市|天津市|重庆市)/)
  const province = provinceMatch?.[1] ?? ''
  if (province) rest = rest.slice(province.length).trim()

  const cityMatch = rest.match(/^(.*?市|.*?自治州|.*?地区)/)
  const city = cityMatch?.[1] ?? ''
  if (city) rest = rest.slice(city.length).trim()

  const districtMatch = rest.match(/^(.*?区|.*?县|.*?市|.*?旗)/)
  const district = districtMatch?.[1] ?? ''
  if (district) rest = rest.slice(district.length).trim()

  return {
    receiverName: name,
    receiverPhone: phone,
    province,
    city,
    district,
    address: rest || text,
  }
}

function PickerDropdown<T extends { id: number }>({
  items,
  render,
  onPick,
}: {
  items: T[]
  render: (item: T) => React.ReactNode
  onPick: (item: T) => void
}) {
  if (items.length === 0) return null
  return (
    <div className='absolute z-20 mt-1 w-full max-h-52 overflow-y-auto rounded-md border bg-popover shadow-md'>
      {items.map((item) => (
        <button
          key={item.id}
          type='button'
          className='block w-full px-3 py-2 text-left text-sm hover:bg-accent'
          onMouseDown={(e) => {
            e.preventDefault()
            onPick(item)
          }}
        >
          {render(item)}
        </button>
      ))}
    </div>
  )
}

/** 额外款式卡片：独立编辑一款（款名/颜色/尺码/数量/代发价）；填好自动收起，点头部展开可改 */
function ExtraLineCard({
  line,
  index,
  productNames,
  colorOptions,
  sizeOptions,
  onChange,
  onRemove,
  onToggle,
}: {
  line: OrderItemLine
  index: number
  productNames: string[]
  colorOptions: string[]
  sizeOptions: string[]
  onChange: (patch: Partial<OrderItemLine>) => void
  onRemove: () => void
  onToggle: (open: boolean) => void
}) {
  const complete = isLineComplete(line)
  const summary = `${line.productName || '未选款式'} · ${line.color || '—'}/${
    line.size || '—'
  } ×${line.quantity || 1} · ¥${line.dropshipPrice}`
  return (
    <div className='rounded-md border bg-muted/20 p-2.5'>
      <div className='flex items-center justify-between gap-2'>
        <button
          type='button'
          onClick={() => onToggle(!!line.collapsed)}
          className='flex min-w-0 flex-1 items-center gap-1.5 text-left text-sm font-medium hover:text-primary'
          title={line.collapsed ? '点击展开' : '点击收起'}
        >
          {line.collapsed ? (
            <ChevronRight className='h-3.5 w-3.5 shrink-0 text-muted-foreground' />
          ) : (
            <ChevronDown className='h-3.5 w-3.5 shrink-0 text-muted-foreground' />
          )}
          第 {index + 1} 款
          {complete && (
            <span className='rounded bg-emerald-500/15 px-1.5 py-0.5 text-xs font-normal text-emerald-600'>
              已填好
            </span>
          )}
          {line.collapsed && (
            <span className='truncate text-xs font-normal text-muted-foreground'>{summary}</span>
          )}
        </button>
        <Button type='button' variant='ghost' size='sm' className='text-destructive' onClick={onRemove}>
          删除
        </Button>
      </div>
      {!line.collapsed && (
        <div className='mt-2 grid grid-cols-1 md:grid-cols-2 gap-2'>
          <div className='col-span-2 grid gap-1.5'>
            <FormLabel>款名 *</FormLabel>
            <ComboInput
              value={line.productName}
              placeholder='搜索款名 / 材质 / 别名'
              options={productNames}
              onValueChange={(v) => {
                onChange({ productName: v, productId: undefined })
              }}
            />
          </div>
          <div className='grid gap-1.5'>
            <FormLabel>颜色 *</FormLabel>
            <ComboInput
              value={line.color}
              placeholder='黑'
              options={colorOptions}
              onValueChange={(v) => onChange({ color: v })}
            />
          </div>
          <div className='grid gap-1.5'>
            <FormLabel>尺码 *</FormLabel>
            <ComboInput
              value={line.size}
              placeholder='M'
              options={sizeOptions}
              onValueChange={(v) => onChange({ size: v })}
            />
          </div>
          <div className='grid gap-1.5'>
            <FormLabel>数量 *</FormLabel>
            <Input
              type='number'
              min={1}
              value={Number.isFinite(line.quantity) ? line.quantity : ''}
              onChange={(e) =>
                onChange({ quantity: e.target.value === '' ? NaN : Number(e.target.value) })
              }
            />
          </div>
          <div className='grid gap-1.5'>
            <FormLabel>代发价 *</FormLabel>
            <Input
              type='number'
              min={0}
              step='0.01'
              value={Number.isFinite(line.dropshipPrice) ? line.dropshipPrice : ''}
              onChange={(e) =>
                onChange({
                  dropshipPrice: e.target.value === '' ? NaN : Number(e.target.value),
                })
              }
            />
          </div>
        </div>
      )}
    </div>
  )
}

export function OrderCreatePage() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const form = useForm<z.infer<typeof formSchema>>({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    resolver: zodResolver(formSchema) as any,
    defaultValues: {
      productId: undefined,
      customerId: undefined,
      productName: '',
      color: '',
      size: '',
      quantity: 1,
      dropshipPrice: 0,
      freight: 7,
      wechatName: '',
      receiverName: '',
      receiverPhone: '',
      province: '',
      city: '',
      district: '',
      address: '',
      customerRemark: '',
      confirmScreenshot: '',
    },
  })

  const [productQuery, setProductQuery] = useState('')
  const [productOpen, setProductOpen] = useState(false)
  const [customerQuery, setCustomerQuery] = useState('')
  const [customerOpen, setCustomerOpen] = useState(false)
  const productPickerRef = useRef<HTMLDivElement>(null)
  const customerPickerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!productOpen && !customerOpen) return
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (productOpen && !productPickerRef.current?.contains(target)) {
        setProductOpen(false)
      }
      if (customerOpen && !customerPickerRef.current?.contains(target)) {
        setCustomerOpen(false)
      }
    }
    document.addEventListener('pointerdown', handlePointerDown)
    return () => document.removeEventListener('pointerdown', handlePointerDown)
  }, [productOpen, customerOpen])
  const [pasteText, setPasteText] = useState('')
  const [hSource, setHSource] = useState('')
  const [hCategory, setHCategory] = useState('')
  const [hMaterial, setHMaterial] = useState('')
  // 多款明细：只存「第 2 款及以后」的卡片；第 1 款始终取顶层表单（唯一数据源）
  // extraLines 为空 = 单款式模式（走原下单流程）
  const [extraLines, setExtraLines] = useState<OrderItemLine[]>([])
  const [nextLineKey, setNextLineKey] = useState(2)
  // 匹配商品点击时填充到哪一款：1 = 第 1 款（上方顶层表单），N = 第 N 款卡片
  const [fillTarget, setFillTarget] = useState(1)
  // 自动收起计时器：款填好后延迟 600ms（仍在输入则重新计时）再收起，避免「奇→奇迹粉」被打断
  const autoCollapseTimers = useRef<Record<number, number>>({})
  function scheduleAutoCollapse(key: number) {
    const existing = autoCollapseTimers.current[key]
    if (existing) window.clearTimeout(existing)
    autoCollapseTimers.current[key] = window.setTimeout(() => {
      delete autoCollapseTimers.current[key]
      setExtraLines((prev) =>
        prev.map((l) =>
          l.key === key && isLineComplete(l) ? { ...l, collapsed: true, held: false } : l,
        ),
      )
    }, 600)
  }
  function cancelAutoCollapse(key: number) {
    const existing = autoCollapseTimers.current[key]
    if (existing) {
      window.clearTimeout(existing)
      delete autoCollapseTimers.current[key]
    }
  }

  const { data: allProducts } = useQuery({
    queryKey: ['products', 'all-active'],
    queryFn: () => fetchProducts({ status: 'active', pageSize: 500 }),
  })
  // 缓存用户显式点选过的商品，避免列表分页或筛选切换后丢失该商品的专属色码
  const [pickedProducts, setPickedProducts] = useState<Record<number, Product>>({})
  const { data: customerHits } = useQuery({
    queryKey: ['customers', 'pick', customerQuery],
    queryFn: () => fetchCustomers({ q: customerQuery || undefined }),
    enabled: customerOpen,
  })

  const { data: baseColors } = useQuery({
    queryKey: ['base', 'colors'],
    queryFn: () => fetchBase('colors'),
  })
  const { data: baseSizes } = useQuery({
    queryKey: ['base', 'sizes'],
    queryFn: () => fetchBase('sizes'),
  })
  const { data: baseSources } = useQuery({
    queryKey: ['base', 'sourceplaces'],
    queryFn: () => fetchBase('sourceplaces'),
  })
  const { data: baseCategories } = useQuery({
    queryKey: ['base', 'categories'],
    queryFn: () => fetchBase('categories'),
  })
  const { data: baseMaterials } = useQuery({
    queryKey: ['base', 'materials'],
    queryFn: () => fetchBase('materials'),
  })

  // 筛选条件变化即触发新的匹配请求；queryKey 与结果快照双重防护乱序响应
  const matchParams = useMemo(
    () => ({
      sourcePlace: hSource || undefined,
      category: hCategory || undefined,
      material: hMaterial || undefined,
    }),
    [hSource, hCategory, hMaterial],
  )
  const matchKey = useMemo(
    () => matchFilterKey({ sourcePlace: hSource, category: hCategory, material: hMaterial }),
    [hSource, hCategory, hMaterial],
  )
  const {
    data: matchResult,
    isFetching: matchFetching,
    isError: matchError,
    refetch: refetchMatch,
  } = useQuery({
    queryKey: ['products', 'match', hSource, hCategory, hMaterial],
    queryFn: async ({ signal }) => ({
      key: matchKey,
      ...(await fetchMatchingProducts(matchParams, signal)),
    }),
    staleTime: 30_000,
  })
  const matchView = resolveMatchView({
    result: matchResult,
    key: matchKey,
    isFetching: matchFetching,
    isError: matchError,
  })
  const selectedFilterCount = [hSource, hCategory, hMaterial].filter(Boolean).length
  const matchHint =
    selectedFilterCount === 0
      ? '未选条件 · 展示最近更新的在售款式'
      : selectedFilterCount === 3
        ? '三条件匹配'
        : `已选 ${selectedFilterCount}/3 项 · 按已选条件匹配`

  // 关键词支持中文与英文缩写（如山羊绒/ssr），仍走本地已有数据，保持下单体验不变
  const keywordList = useMemo(() => {
    const q = productQuery.trim().toLowerCase()
    if (!q) return []
    return (allProducts?.items ?? [])
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.material ?? '').toLowerCase().includes(q) ||
          (p.searchKeys ?? '').toLowerCase().includes(q) ||
          (p.sourcePlace ?? '').toLowerCase().includes(q) ||
          (p.category ?? '').toLowerCase().includes(q),
      )
      .slice(0, 12)
  }, [allProducts, productQuery])

  const showKeyword = productQuery.trim().length > 0
  const pickList = showKeyword ? keywordList : matchView.items

  const mutation = useMutation({
    mutationFn: (payload: CreateOrderPayload) => createOrder(payload),
    onSuccess: (order) => {
      toast.success(`已创建 ${order.orderNo}，订单已进入档口备货中`)
      // 收件人已自动同步到客户管理，刷新客户列表
      qc.invalidateQueries({ queryKey: ['customers'] })
      navigate({ to: '/orders/$orderId', params: { orderId: String(order.id) } })
    },
    onError: () => toast.error('创建失败，请检查必填项'),
  })

  const quantity = form.watch('quantity')
  const dropshipPrice = form.watch('dropshipPrice')
  const freight = form.watch('freight')
  const watchedProductName = form.watch('productName')
  const watchedColor = form.watch('color')
  const watchedSize = form.watch('size')
  const selectedProductId = form.watch('productId')

  // 第 1 款直接由顶层表单实时派生（不是快照）：改数量/颜色/尺码后立即生效
  const firstLine = useMemo<OrderItemLine>(
    () => ({
      key: 1,
      productId: selectedProductId,
      productName: watchedProductName ?? '',
      color: watchedColor ?? '',
      size: watchedSize ?? '',
      // number 输入框用户手动输入后是字符串，这里统一转成 number
      quantity: toNumber(quantity),
      dropshipPrice: toNumber(dropshipPrice),
    }),
    [selectedProductId, watchedProductName, watchedColor, watchedSize, quantity, dropshipPrice],
  )

  // 全部款式 = 第 1 款（顶层表单）+ 额外款式卡片
  const allLines = useMemo<OrderItemLine[]>(
    () => (extraLines.length ? [firstLine, ...extraLines] : []),
    [firstLine, extraLines],
  )

  const quoteAmount = useMemo(() => {
    if (allLines.length) return calcItemsQuote(allLines, Number(freight) || 0)
    return calcQuoteAmount(dropshipPrice, quantity, freight)
  }, [allLines, dropshipPrice, quantity, freight])
  const allKnownProducts = useMemo(() => {
    const byId = new Map<number, Product>()
    for (const p of allProducts?.items ?? []) byId.set(p.id, p)
    for (const p of matchResult?.items ?? []) byId.set(p.id, p)
    for (const p of Object.values(pickedProducts)) byId.set(p.id, p)
    return Array.from(byId.values())
  }, [allProducts, matchResult, pickedProducts])

  function findProduct(id?: number, name?: string) {
    if (id !== undefined) {
      const byId = allKnownProducts.find((p) => p.id === id)
      if (byId) return byId
    }
    if (name) {
      return allKnownProducts.find((p) => p.name === name)
    }
    return undefined
  }

  const selectedProduct = findProduct(selectedProductId, watchedProductName)

  const colorMeta = resolveProductAttrOptions(selectedProduct?.colorList, baseColors)
  const sizeMeta = resolveProductAttrOptions(selectedProduct?.sizeList, baseSizes)
  const colorOptions = colorMeta.options
  const sizeOptions = sizeMeta.options

  function pickProduct(p: Product) {
    // 顶层表单即第 1 款的数据源，选中商品后自动带出款式、代发价与该商品专属色码
    setPickedProducts((prev) => ({ ...prev, [p.id]: p }))
    form.setValue('productId', p.id)
    form.setValue('productName', p.name)
    form.setValue('dropshipPrice', p.dropshipPrice)
    const attrPatch = resolvePickedProductAttrs(
      p,
      form.getValues('color'),
      form.getValues('size'),
    )
    if (attrPatch.color !== undefined) form.setValue('color', attrPatch.color)
    if (attrPatch.size !== undefined) form.setValue('size', attrPatch.size)
    setProductQuery('')
    setProductOpen(false)
    toast.success(`已带出 ${p.name} · 代发价 ¥${p.dropshipPrice}`)
  }

  // 进入多款模式：新增一条款式填写项（第 2 款），并把填充目标指向该款
  function addLine() {
    const newTarget = extraLines.length + 2
    setExtraLines((prev) => [...prev, newLine(nextLineKey)])
    setNextLineKey((k) => k + 1)
    setFillTarget(newTarget)
    toast.success(`已添加第 ${newTarget} 款，点击匹配商品可直接填充到该款`)
  }

  // 合并为单款：丢弃所有额外款式，顶层字段仍为唯一款式
  function disableMulti() {
    if (!extraLines.length) return
    setExtraLines([])
    setFillTarget(1)
    toast.success('已合并为单款')
  }

  // 额外行字段变更；款名命中在售商品时带出代发价、productId 及该商品专属色码；填好 600ms 内无后续输入则自动收起
  function updateExtraLine(key: number, patch: Partial<OrderItemLine>) {
    setExtraLines((prev) =>
      prev.map((l) => {
        if (l.key !== key) return l
        let next: OrderItemLine = { ...l, ...patch }
        if (patch.productName !== undefined && patch.productId === undefined) {
          const hit = findProduct(undefined, patch.productName)
          if (hit) {
            const attrPatch = resolvePickedProductAttrs(hit, next.color, next.size)
            next = {
              ...next,
              productId: hit.id,
              dropshipPrice: hit.dropshipPrice,
              ...attrPatch,
            }
          }
        }
        // 填好后延迟自动收起（手动展开过 held=true 的除外，改完不再反复弹开）
        if (isLineComplete(next) && !next.held) scheduleAutoCollapse(l.key)
        else cancelAutoCollapse(l.key)
        return next
      }),
    )
  }

  // 手动展开 / 收起款式卡片
  function toggleLine(key: number, open: boolean) {
    cancelAutoCollapse(key)
    setExtraLines((prev) =>
      prev.map((l) => (l.key === key ? { ...l, collapsed: !open, held: open } : l)),
    )
  }

  function dropLine(key: number) {
    cancelAutoCollapse(key)
    setExtraLines((prev) => removeLine(prev, key))
    setFillTarget(1)
  }

  /** 点击「匹配款式」商品卡：按当前填充目标填入第 1 款（顶层表单）或指定额外款式卡片 */
  function pickProductInto(p: Product) {
    setPickedProducts((prev) => ({ ...prev, [p.id]: p }))
    if (fillTarget === 1 || extraLines.length === 0) {
      pickProduct(p)
      return
    }
    const line = extraLines[fillTarget - 2]
    if (!line) return
    const attrPatch = resolvePickedProductAttrs(p, line.color, line.size)
    updateExtraLine(line.key, {
      productId: p.id,
      productName: p.name,
      dropshipPrice: p.dropshipPrice,
      ...attrPatch,
    })
    toast.success(`已带出 ${p.name} → 第 ${fillTarget} 款 · 代发价 ¥${p.dropshipPrice}`)
  }

  function pickCustomer(c: Customer) {
    form.setValue('customerId', c.id)
    if (c.wechat) form.setValue('wechatName', c.wechat)
    if (c.name) form.setValue('receiverName', c.name)
    if (c.phone) form.setValue('receiverPhone', c.phone)
    if (c.province) form.setValue('province', c.province)
    if (c.city) form.setValue('city', c.city)
    if (c.district) form.setValue('district', c.district)
    if (c.address) form.setValue('address', c.address)
    setCustomerQuery(c.wechat ? '' : c.name)
    setCustomerOpen(false)
    toast.success('已带出客户地址簿，请与客户再核对一次')
  }

  function handlePasteParse() {
    const parsed = parseAddress(pasteText)
    if (parsed.receiverName) form.setValue('receiverName', parsed.receiverName)
    if (parsed.receiverPhone) form.setValue('receiverPhone', parsed.receiverPhone)
    if (parsed.province) form.setValue('province', parsed.province)
    if (parsed.city) form.setValue('city', parsed.city)
    if (parsed.district) form.setValue('district', parsed.district)
    if (parsed.address) form.setValue('address', parsed.address)
    toast.success('已识别并填充收件信息，请核对')
  }

  function onSubmit(values: z.infer<typeof formSchema>) {
    // 单款式模式：完全走原下单流程
    if (!extraLines.length) {
      mutation.mutate(values as CreateOrderPayload)
      return
    }
    const err = validateLines(allLines)
    if (err) {
      toast.error(err)
      return
    }
    // 顶层字段即第 1 款；items 汇总全部款式
    const payload: CreateOrderPayload = {
      ...values,
      productId: firstLine.productId,
      productName: firstLine.productName,
      color: firstLine.color,
      size: firstLine.size,
      quantity: firstLine.quantity,
      dropshipPrice: firstLine.dropshipPrice,
      items: toItemsPayload(allLines),
    }
    mutation.mutate(payload)
  }

  return (
    <div className='space-y-4 p-4 md:p-6'>
      <div>
        <h1 className='text-xl font-medium'>新建订单</h1>
        <p className='text-sm text-muted-foreground'>
          商品按「货源地→分类→材质」选择或关键词搜索
        </p>
      </div>

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className='grid gap-4 lg:grid-cols-2'>
          <Card>
            <CardHeader>
              <CardTitle className='text-base'>商品与客户</CardTitle>
            </CardHeader>
            <CardContent className='grid gap-3'>
              <div className='grid grid-cols-1 md:grid-cols-3 gap-2'>
                <div>
                  <FormLabel>货源地</FormLabel>
                  <select
                    className='mt-1 w-full h-9 rounded-md border bg-background px-2 text-sm'
                    value={hSource}
                    onChange={(e) => setHSource(e.target.value)}
                  >
                    <option value=''>全部</option>
                    {(baseSources ?? [])
                      .filter((s) => s.status !== 'disabled')
                      .map((s) => (
                        <option key={s.id} value={s.name}>
                          {s.name}
                        </option>
                      ))}
                    {Array.from(
                      new Set(
                        (allProducts?.items ?? [])
                          .map((p) => p.sourcePlace)
                          .filter((v): v is string => !!v),
                      ),
                    )
                      .filter((v) => !(baseSources ?? []).some((s) => s.name === v))
                      .map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <FormLabel>分类</FormLabel>
                  <select
                    className='mt-1 w-full h-9 rounded-md border bg-background px-2 text-sm'
                    value={hCategory}
                    onChange={(e) => setHCategory(e.target.value)}
                  >
                    <option value=''>全部</option>
                    {(baseCategories ?? [])
                      .filter((c) => c.status !== 'disabled')
                      .map((c) => (
                        <option key={c.id} value={c.name}>
                          {c.name}
                        </option>
                      ))}
                    {Array.from(
                      new Set(
                        (allProducts?.items ?? [])
                          .map((p) => p.category)
                          .filter((v): v is string => !!v),
                      ),
                    )
                      .filter((v) => !(baseCategories ?? []).some((c) => c.name === v))
                      .map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <FormLabel>材质</FormLabel>
                  <select
                    className='mt-1 w-full h-9 rounded-md border bg-background px-2 text-sm'
                    value={hMaterial}
                    onChange={(e) => setHMaterial(e.target.value)}
                  >
                    <option value=''>全部</option>
                    {(baseMaterials ?? [])
                      .filter((m) => m.status !== 'disabled')
                      .map((m) => (
                        <option key={m.id} value={m.name}>
                          {m.name}
                          {m.code ? ` (${m.code})` : ''}
                        </option>
                      ))}
                    {Array.from(
                      new Set(
                        (allProducts?.items ?? [])
                          .map((p) => p.material)
                          .filter((v): v is string => !!v),
                      ),
                    )
                      .filter((v) => !(baseMaterials ?? []).some((m) => m.name === v))
                      .map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div className='rounded-md border bg-muted/30 p-3' aria-live='polite'>
                <div className='mb-2 flex flex-wrap items-center justify-between gap-2'>
                  <div className='flex flex-wrap items-center gap-2'>
                    <span className='text-sm font-medium'>匹配款式</span>
                    <span className='text-xs text-muted-foreground'>{matchHint}</span>
                    {extraLines.length > 0 && (
                      <label className='flex items-center gap-1 text-xs text-muted-foreground'>
                        填充到
                        <select
                          className='h-7 rounded-md border bg-background px-1.5 text-xs'
                          value={fillTarget}
                          onChange={(e) => setFillTarget(Number(e.target.value))}
                        >
                          <option value={1}>第 1 款（上方）</option>
                          {extraLines.map((l, i) => (
                            <option key={l.key} value={i + 2}>
                              第 {i + 2} 款{l.productName ? `（${l.productName}）` : ''}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>
                  {matchView.state === 'loading' && (
                    <span className='text-xs text-muted-foreground'>加载中…</span>
                  )}
                </div>

                {matchView.state === 'error' ? (
                  <div className='flex items-center gap-2 text-sm text-destructive'>
                    <span>款式加载失败，请重试</span>
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      onClick={() => void refetchMatch()}
                    >
                      重试
                    </Button>
                  </div>
                ) : matchView.state === 'loading' ? (
                  <div className='grid gap-2 sm:grid-cols-2'>
                    {Array.from({ length: 4 }).map((_, i) => (
                      <div key={i} className='space-y-2 rounded-md border p-2'>
                        <Skeleton className='h-4 w-2/3' />
                        <Skeleton className='h-3 w-full' />
                      </div>
                    ))}
                  </div>
                ) : matchView.state === 'empty' ? (
                  <p className='py-2 text-sm text-muted-foreground'>
                    没有匹配的款式，试试调整筛选条件或改用关键词搜索
                  </p>
                ) : (
                  <div className='grid max-h-56 gap-2 overflow-y-auto sm:grid-cols-2'>
                    {matchView.items.map((p) => (
                      <button
                        key={p.id}
                        type='button'
                        onClick={() => pickProductInto(p)}
                        className={`rounded-md border px-3 py-2 text-left text-sm transition-colors hover:bg-accent ${
                          fillTarget > 1 ? '' : selectedProductId === p.id ? 'border-primary bg-accent' : ''
                        }`}
                      >
                        <span className='flex items-center justify-between gap-2'>
                          <span className='font-medium'>{p.name}</span>
                          <span className='shrink-0 text-xs text-muted-foreground'>
                            ¥{p.dropshipPrice}
                          </span>
                        </span>
                        <span className='mt-1 block text-xs text-muted-foreground'>
                          {[p.sourcePlace, p.category, p.material].filter(Boolean).join(' / ') ||
                            '未分类'}
                        </span>
                        <span className='mt-0.5 block text-xs text-muted-foreground'>
                          {[p.colorList, p.sizeList].filter(Boolean).join('｜') || '未设色码'}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <FormField
                control={form.control}
                name='productName'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>款名 *（关键词支持中文 / 英文缩写如 ssr）</FormLabel>
                    <div ref={productPickerRef} className='relative'>
                      <FormControl>
                        <Input
                          placeholder='搜索款名 / 材质 / 别名'
                          value={productQuery || field.value}
                          onChange={(e) => {
                            setProductQuery(e.target.value)
                            setProductOpen(true)
                            field.onChange(e.target.value)
                            form.setValue('productId', undefined)
                          }}
                          onFocus={() => setProductOpen(true)}
                          onClick={() => setProductOpen(true)}
                        />
                      </FormControl>
                      <PickerDropdown
                        items={productOpen ? pickList : []}
                        onPick={pickProduct}
                        render={(p) => (
                          <span>
                            <span className='font-medium'>{p.name}</span>
                            <span className='ml-2 text-xs text-muted-foreground'>
                              {[p.sourcePlace, p.category, p.material].filter(Boolean).join(' / ')}
                            </span>
                            <span className='ml-2 text-xs text-muted-foreground'>
                              代发价 ¥{p.dropshipPrice}｜{p.colorList ?? ''}｜{p.sizeList ?? ''}
                            </span>
                          </span>
                        )}
                      />
                    </div>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className='grid grid-cols-1 md:grid-cols-3 gap-2'>
                <FormField
                  control={form.control}
                  name='color'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>颜色 *</FormLabel>
                      <FormControl>
                        <ComboInput
                          placeholder={
                            colorMeta.fromProduct
                              ? `选 ${colorOptions.slice(0, 3).join('/')}`
                              : '黑'
                          }
                          options={colorOptions}
                          value={field.value}
                          onValueChange={field.onChange}
                          onBlur={field.onBlur}
                          name={field.name}
                          ref={field.ref}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name='size'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>尺码 *</FormLabel>
                      <FormControl>
                        <ComboInput
                          placeholder={
                            sizeMeta.fromProduct
                              ? `选 ${sizeOptions.slice(0, 3).join('/')}`
                              : 'M'
                          }
                          options={sizeOptions}
                          value={field.value}
                          onValueChange={field.onChange}
                          onBlur={field.onBlur}
                          name={field.name}
                          ref={field.ref}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name='quantity'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>数量 *</FormLabel>
                      <FormControl>
                        <Input type='number' min={1} {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <div className='grid grid-cols-1 md:grid-cols-3 gap-2'>
                <FormField
                  control={form.control}
                  name='dropshipPrice'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>代发价 *</FormLabel>
                      <FormControl>
                        <Input type='number' min={0} step='0.01' {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name='freight'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>邮费（可自定义）</FormLabel>
                      <FormControl>
                        <Input type='number' min={0} step='0.01' {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormItem>
                  <FormLabel>代购报价</FormLabel>
                  <Input value={`¥${quoteAmount.toFixed(2)}`} readOnly />
                </FormItem>
              </div>

              {/* 一单多款：首款用上方顶层字段编辑，额外款用卡片编辑 */}
              <div className='rounded-md border p-3'>
                <div className='flex flex-wrap items-center justify-between gap-2'>
                  <div>
                    <span className='text-sm font-medium'>款式明细</span>
                    <span className='ml-2 text-xs text-muted-foreground'>
                      {extraLines.length
                        ? `共 ${extraLines.length + 1} 款 · 一客户一单`
                        : '单款订单'}
                    </span>
                  </div>
                  <div className='flex gap-2'>
                    <Button type='button' variant='outline' size='sm' onClick={addLine}>
                      + 添加款式
                    </Button>
                    {extraLines.length > 0 && (
                      <Button type='button' variant='outline' size='sm' onClick={disableMulti}>
                        合并为单款
                      </Button>
                    )}
                  </div>
                </div>
                {extraLines.length > 0 && (
                  <div className='mt-3 space-y-2'>
                    <div className='rounded-md border bg-muted/20 p-2.5'>
                      <div className='mb-2 text-sm font-medium'>第 1 款（上方字段）</div>
                      <p className='text-xs text-muted-foreground'>
                        {watchedProductName || '未选款式'} · {watchedColor || '—'}/
                        {watchedSize || '—'} ×{firstLine.quantity || 1}
                      </p>
                    </div>
                    {extraLines.map((line, idx) => {
                      const lineProduct = findProduct(line.productId, line.productName)
                      const lineColors = resolveProductAttrOptions(
                        lineProduct?.colorList,
                        baseColors,
                      ).options
                      const lineSizes = resolveProductAttrOptions(
                        lineProduct?.sizeList,
                        baseSizes,
                      ).options
                      return (
                        <ExtraLineCard
                          key={line.key}
                          line={line}
                          index={idx + 1}
                          productNames={allKnownProducts.map((p) => p.name)}
                          colorOptions={lineColors}
                          sizeOptions={lineSizes}
                          onChange={(patch) => updateExtraLine(line.key, patch)}
                          onRemove={() => dropLine(line.key)}
                          onToggle={(open) => toggleLine(line.key, open)}
                        />
                      )
                    })}
                  </div>
                )}
              </div>

              <FormField
                control={form.control}
                name='wechatName'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>客户微信（可搜索下拉）</FormLabel>
                    <div ref={customerPickerRef} className='relative'>
                      <FormControl>
                        <Input
                          placeholder='昵称/备注'
                          value={customerQuery || field.value}
                          onChange={(e) => {
                            setCustomerQuery(e.target.value)
                            setCustomerOpen(true)
                            field.onChange(e.target.value)
                            form.setValue('customerId', undefined)
                          }}
                          onFocus={() => setCustomerOpen(true)}
                          onClick={() => setCustomerOpen(true)}
                        />
                      </FormControl>
                      <PickerDropdown
                        items={customerOpen ? (customerHits?.items ?? []).slice(0, 8) : []}
                        onPick={pickCustomer}
                        render={(c) => (
                          <span>
                            <span className='font-medium'>{c.name}</span>
                            <span className='ml-2 text-muted-foreground'>{c.wechat ?? ''}</span>
                            <span className='ml-2 text-xs text-muted-foreground'>
                              {[c.province, c.city, c.district].filter(Boolean).join('')}
                            </span>
                          </span>
                        )}
                      />
                    </div>
                  </FormItem>
                )}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className='text-base'>收件信息</CardTitle>
            </CardHeader>
            <CardContent className='grid gap-3'>
              <div>
                <FormLabel>粘贴整段地址（自动识别）</FormLabel>
                <Textarea
                  className='mt-1'
                  rows={3}
                  placeholder='示例：张三 13800138000 浙江省杭州市西湖区文三路 100 号'
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                />
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  className='mt-2'
                  onClick={handlePasteParse}
                >
                  识别并填充
                </Button>
              </div>
              <div className='grid grid-cols-1 md:grid-cols-2 gap-2'>
                <FormField
                  control={form.control}
                  name='receiverName'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>收货人 *</FormLabel>
                      <FormControl>
                        <Input {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name='receiverPhone'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>手机号 *</FormLabel>
                      <FormControl>
                        <Input placeholder='13800000000' {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
              <div className='grid grid-cols-1 md:grid-cols-3 gap-2'>
                <FormField
                  control={form.control}
                  name='province'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>省 *</FormLabel>
                      <FormControl>
                        <Input placeholder='浙江省' {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name='city'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>市 *</FormLabel>
                      <FormControl>
                        <Input placeholder='杭州市' {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name='district'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>区 *</FormLabel>
                      <FormControl>
                        <Input placeholder='西湖区' {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
              <FormField
                control={form.control}
                name='address'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>详细地址 *</FormLabel>
                    <FormControl>
                      <Input placeholder='文三路 100 号 3 单元 502' {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='customerRemark'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>客户备注</FormLabel>
                    <FormControl>
                      <Input placeholder='改标、指定快递等' {...field} />
                    </FormControl>
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='confirmScreenshot'
                render={({ field }) => (
                  <FormItem>
                    <FormControl>
                      <ImageUpload
                        label='客户确认截图'
                        value={field.value ?? ''}
                        onChange={field.onChange}
                        hint='可后补'
                      />
                    </FormControl>
                  </FormItem>
                )}
              />
              <div className='flex gap-2 pt-2'>
                <Button type='submit' disabled={mutation.isPending}>
                  {mutation.isPending ? '提交中…' : '创建订单'}
                </Button>
                <Button type='button' variant='ghost' onClick={() => navigate({ to: '/orders' })}>
                  返回
                </Button>
              </div>
            </CardContent>
          </Card>
        </form>
      </Form>
    </div>
  )
}
