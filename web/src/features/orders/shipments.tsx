import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { toast } from 'sonner'
import {
  fetchBase,
  fetchShipmentStyles,
  fetchShipments,
  markNotified,
  markShipmentException,
  markShipmentReceived,
  shipOrder,
  unshipOrder,
  updateShipment,
  type BaseItem,
  type ShipmentItem,
  type ShipmentItemLine,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

const STAGE_FILTERS = [
  { value: '', label: '全部' },
  { value: 'STALL_PREPARING', label: '备货中（待发货）' },
  { value: 'QC_PASSED', label: '待发货' },
  { value: 'PARTIALLY_SHIPPED', label: '部分发货' },
  { value: 'SHIPPED', label: '已发货' },
  { value: 'RECEIVED', label: '已签收' },
  { value: 'LOGISTICS_EXCEPTION', label: '物流异常' },
]

/** 发货前置状态：档口备货中即可发；部分发货可继续补发剩余款 */
const SHIPPABLE_STATUSES = [
  'STALL_PREPARING',
  'ARRIVED',
  'QC_PASSED',
  'PARTIALLY_SHIPPED',
]


/** 下单时间：只到「月-日 时:分」，按款核验时看先后顺序用 */
function fmtOrderedAt(v?: string) {
  if (!v) return '—'
  return new Date(v).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/**
 * 款式清单：多款订单逐行列出「款名 · 色/码 × 数量」。
 * highlight 命中当前核验款名时高亮，便于区分「本款」与「同单其它款」。
 * showProgress：显示「已发 n/m」，部分发货时看进度。
 */
function ItemLines({
  items,
  highlight,
  showName = false,
  showProgress = false,
}: {
  items: ShipmentItemLine[]
  highlight?: string
  showName?: boolean
  showProgress?: boolean
}) {
  if (!items?.length)
    return <span className='text-xs text-muted-foreground'>—</span>
  const multi = items.length > 1
  return (
    <div className='space-y-0.5'>
      {items.map((it) => {
        const hit = !!highlight && it.productName.includes(highlight)
        return (
          <div
            key={`${it.id}-${it.productName}-${it.color}-${it.size}`}
            className={cn(
              'text-sm leading-snug',
              hit && 'font-medium text-primary'
            )}
          >
            {showName && <span>{it.productName}</span>}
            {showName && <span className='text-muted-foreground'> · </span>}
            <span className='text-xs text-muted-foreground'>
              {it.color}/{it.size} × {it.quantity}
            </span>
            {showProgress && it.shippedQty > 0 && (
              <span
                className={cn(
                  'ml-1 text-[10px]',
                  it.remaining === 0
                    ? 'text-muted-foreground'
                    : 'text-amber-600'
                )}
              >
                已发 {it.shippedQty}/{it.quantity}
              </span>
            )}
            {multi && highlight && hit && (
              <span className='ml-1 text-[10px] text-primary'>本款</span>
            )}
          </div>
        )
      })}
    </div>
  )
}

export function ShipmentsPage() {
  const qc = useQueryClient()
  const [stage, setStage] = useState('')
  const [q, setQ] = useState('')
  /** 按款倒查：手里拿着实物，先定位是哪些单（原「发货核验」入口） */
  const [style, setStyle] = useState('')
  const [chipOpen, setChipOpen] = useState(false)
  // 按货源地/分类/材质筛未发货单（选中任一维度后只看未发货桶）
  const [shipSource, setShipSource] = useState('')
  const [shipCategory, setShipCategory] = useState('')
  const [shipMaterial, setShipMaterial] = useState('')
  const [pageSize, setPageSize] = useState(50)
  const filterKey = JSON.stringify([stage, q, style, shipSource, shipCategory, shipMaterial, pageSize])
  const [pager, setPager] = useState({ key: filterKey, page: 1 })
  const page = pager.key === filterKey ? pager.page : 1
  const setPage = (next: number) => setPager({ key: filterKey, page: next })
  const [shipFor, setShipFor] = useState<ShipmentItem | null>(null)
  /** 部分发货：逐款勾选 + 本次件数（key = 明细行 id） */
  const [shipLines, setShipLines] = useState<
    Record<number, { checked: boolean; qty: string }>
  >({})
  type ShipActionKind = 'receive' | 'exception' | 'shipment'
  const [actionFor, setActionFor] = useState<{
    kind: ShipActionKind
    item: ShipmentItem
  } | null>(null)
  const [actionReason, setActionReason] = useState('DELAY')
  const [actionNote, setActionNote] = useState('')
  const [actionExpress, setActionExpress] = useState('')
  const [actionTracking, setActionTracking] = useState('')

  const { data, isLoading } = useQuery({
    queryKey: [
      'shipments',
      stage,
      q,
      style,
      shipSource,
      shipCategory,
      shipMaterial,
      page,
      pageSize,
    ],
    queryFn: () =>
      fetchShipments({
        stage: stage || undefined,
        q: q || undefined,
        style: style || undefined,
        sourcePlace: shipSource || undefined,
        category: shipCategory || undefined,
        material: shipMaterial || undefined,
        page,
        pageSize,
      }),
  })

  const { data: sourceItems } = useQuery({
    queryKey: ['base', 'sourceplaces'],
    queryFn: () => fetchBase('sourceplaces'),
  })
  const { data: categoryItems } = useQuery({
    queryKey: ['base', 'categories'],
    queryFn: () => fetchBase('categories'),
  })
  const { data: materialItems } = useQuery({
    queryKey: ['base', 'materials'],
    queryFn: () => fetchBase('materials'),
  })
  const baseOptions = (items?: BaseItem[]) =>
    (items?.filter((e) => e.status === 'active').map((e) => e.name) ?? []).sort(
      (a, b) => a.localeCompare(b, 'zh')
    )
  const sourceOptions = baseOptions(sourceItems)
  const categoryOptions = baseOptions(categoryItems)
  const materialOptions = baseOptions(materialItems)

  const { data: styleOptions } = useQuery({
    queryKey: ['shipment-styles'],
    queryFn: fetchShipmentStyles,
  })

  const shipMutation = useMutation({
    mutationFn: () =>
      shipOrder(shipFor!.id, {
        items: pickedLines().map(({ id, qty }) => ({
          itemId: id,
          quantity: qty,
        })),
        // 发货前检查单已取消：恒为四项确认，仅作历史记录保留
        checklist: {
          goodsMatch: true,
          nameMatch: true,
          phoneMatch: true,
          addressMatch: true,
        },
      }),
    onSuccess: (res: ShipmentItem) => {
      toast.success(
        res.status === 'PARTIALLY_SHIPPED'
          ? `已部分发货，还剩 ${res.remainingQuantity} 件未发`
          : '已发货 → 已发货'
      )
      closeShip()
      qc.invalidateQueries({ queryKey: ['shipments'] })
      qc.invalidateQueries({ queryKey: ['shipment-styles'] })
      qc.invalidateQueries({ queryKey: ['orders'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const unshipMutation = useMutation({
    mutationFn: (id: number) => unshipOrder(id),
    onSuccess: () => {
      toast.success('已撤回发货，订单退回待发货')
      qc.invalidateQueries({ queryKey: ['shipments'] })
      qc.invalidateQueries({ queryKey: ['orders'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const notifyMutation = useMutation({
    mutationFn: (id: number) => markNotified(id),
    onSuccess: () => {
      toast.success('已标记为已通知客户')
      qc.invalidateQueries({ queryKey: ['shipments'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const actionMutation = useMutation({
    mutationFn: async () => {
      if (!actionFor) return
      const id = actionFor.item.id
      if (actionFor.kind === 'receive') {
        return markShipmentReceived(id, actionNote || undefined)
      }
      if (actionFor.kind === 'exception') {
        return markShipmentException(id, {
          reason: actionReason,
          note: actionNote || undefined,
        })
      }
      return updateShipment(id, {
        expressCompany: actionExpress || undefined,
        trackingNo: actionTracking || undefined,
        note: actionNote || undefined,
      })
    },
    onSuccess: () => {
      toast.success(
        actionFor?.kind === 'receive'
          ? '已确认签收'
          : actionFor?.kind === 'exception'
            ? '已标记物流异常'
            : '运单信息已保存'
      )
      setActionFor(null)
      setActionNote('')
      qc.invalidateQueries({ queryKey: ['shipments'] })
      qc.invalidateQueries({ queryKey: ['orders'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  function openAction(kind: ShipActionKind, item: ShipmentItem) {
    setActionFor({ kind, item })
    setActionReason('DELAY')
    setActionNote('')
    setActionExpress(item.outbound?.expressCompany ?? '')
    setActionTracking(item.outbound?.trackingNo ?? '')
  }

  /** 该明细行本次能不能勾：只剩「已发完」不能勾（到货/质检已下线） */
  function lineBlocked(l: ShipmentItemLine) {
    return l.remaining <= 0
  }

  /** 本次勾选要发的明细行（只取还没发完的款） */
  function pickedLines() {
    const rows = shipFor?.items ?? []
    return rows
      .filter((l) => !lineBlocked(l) && shipLines[l.id]?.checked)
      .map((l) => {
        const raw = Number(shipLines[l.id]?.qty)
        const qty = Number.isFinite(raw)
          ? Math.min(Math.max(1, Math.floor(raw)), l.remaining)
          : l.remaining
        return { id: l.id, qty }
      })
  }

  function openShip(item: ShipmentItem) {
    setShipFor(item)
    // 默认全选、数量 = 剩余未发；取消某个勾即部分发货
    const init: Record<number, { checked: boolean; qty: string }> = {}
    for (const l of item.items ?? []) {
      init[l.id] = {
        checked: l.remaining > 0,
        qty: String(l.remaining || l.quantity),
      }
    }
    setShipLines(init)
  }

  function closeShip() {
    setShipFor(null)
    setShipLines({})
  }

  /** 勾选/取消某一款；取消时数量不参与提交 */
  function toggleLine(id: number, checked: boolean) {
    setShipLines((s) => ({
      ...s,
      [id]: { checked, qty: s[id]?.qty ?? '' },
    }))
  }

  /** 一键全选 / 全不选（仅还没发完的款） */
  function toggleAllLines(checked: boolean) {
    setShipLines((s) => {
      const next = { ...s }
      for (const l of shipFor?.items ?? []) {
        if (lineBlocked(l)) continue
        next[l.id] = { checked, qty: s[l.id]?.qty ?? String(l.remaining) }
      }
      return next
    })
  }

  /** 进入按款倒查：只看待处理单，按下单时间先后排 */
  function enterStyle(name: string) {
    const v = name.trim()
    if (!v) return
    setStyle(v)
    setQ('')
    setStage('')
  }

  function exitStyle() {
    setStyle('')
  }

  /** 本次要发的件数 / 该单剩余件数 */
  const picked = pickedLines()
  const pickedQty = picked.reduce((s, p) => s + p.qty, 0)
  const shipRemaining = shipFor?.remainingQuantity ?? 0
  const isPartialShip = pickedQty > 0 && pickedQty < shipRemaining
  const restLines = (shipFor?.items ?? []).filter((l) => !lineBlocked(l))
  const allLinesPicked =
    restLines.length > 0 && restLines.every((l) => shipLines[l.id]?.checked)
  const hasProductFilter = !!(shipSource || shipCategory || shipMaterial)
  const styleCount = styleOptions?.length ?? 0
  const visibleStyles = chipOpen
    ? (styleOptions ?? [])
    : (styleOptions ?? []).slice(0, 10)
  const filteredEmpty =
    !isLoading &&
    !data?.items.length &&
    !!(style || q || stage || hasProductFilter)

  return (
    <div className='space-y-3'>
      {/* 标题 + 搜索 */}
      <div className='flex flex-wrap items-center gap-x-4 gap-y-2'>
        <div>
          <h1 className='text-xl font-semibold'>发货管理</h1>
          <p className='text-xs text-muted-foreground'>
            输入款式倒查订单（出库打包核验）· 按单号/运单/收件人找单 ·
            备货中的款可直接发货
          </p>
        </div>
        <div className='ml-auto flex items-center gap-2'>
          <Input
            className='w-64'
            placeholder='搜款名 / 单号 / 运单 / 收件人'
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              // 回车即按款核验（输入的是款名时），否则保持普通搜索
              const v = q.trim()
              if (
                v &&
                (styleOptions ?? []).some((s) => s.productName.includes(v))
              )
                enterStyle(v)
            }}
          />
        </div>
      </div>

      {/* 状态 */}
      <div className='flex flex-wrap items-center gap-1.5'>
        {STAGE_FILTERS.map((s) => (
          <Button
            key={s.value}
            size='sm'
            variant={stage === s.value ? 'default' : 'outline'}
            onClick={() => setStage(s.value)}
          >
            {s.label}
          </Button>
        ))}
      </div>

      {/* 商品属性（只看未发货桶）+ 货源地/分类/材质 */}
      <div className='flex flex-wrap items-center gap-2'>
        <Select
          value={shipSource || 'all'}
          onValueChange={(v) => setShipSource(v === 'all' ? '' : v)}
        >
          <SelectTrigger className='w-44'>
            <SelectValue placeholder='货源地（全部）' />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value='all'>货源地（全部）</SelectItem>
            {sourceOptions.map((o) => (
              <SelectItem key={o} value={o}>
                {o}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={shipCategory || 'all'}
          onValueChange={(v) => setShipCategory(v === 'all' ? '' : v)}
        >
          <SelectTrigger className='w-44'>
            <SelectValue placeholder='分类（全部）' />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value='all'>分类（全部）</SelectItem>
            {categoryOptions.map((o) => (
              <SelectItem key={o} value={o}>
                {o}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={shipMaterial || 'all'}
          onValueChange={(v) => setShipMaterial(v === 'all' ? '' : v)}
        >
          <SelectTrigger className='w-44'>
            <SelectValue placeholder='材质（全部）' />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value='all'>材质（全部）</SelectItem>
            {materialOptions.map((o) => (
              <SelectItem key={o} value={o}>
                {o}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {hasProductFilter && (
          <Button
            size='sm'
            variant='ghost'
            onClick={() => {
              setShipSource('')
              setShipCategory('')
              setShipMaterial('')
            }}
          >
            清空筛选
          </Button>
        )}
      </div>

      {/* 待处理款式快捷 chip：点一下即按该款倒查 */}
      {!!styleCount && (
        <div className='flex flex-wrap items-center gap-1.5 rounded-md border bg-muted/30 px-3 py-2'>
          <span className='mr-1 text-xs text-muted-foreground'>待处理款式</span>
          {visibleStyles.map((s) => (
            <Button
              key={s.productName}
              size='sm'
              variant={style === s.productName ? 'default' : 'outline'}
              className='h-7'
              onClick={() =>
                style === s.productName
                  ? exitStyle()
                  : enterStyle(s.productName)
              }
            >
              {s.productName}
              <span className='ml-1 text-xs opacity-70'>{s.count}</span>
            </Button>
          ))}
          {styleCount > 10 && (
            <Button
              size='sm'
              variant='ghost'
              className='h-7'
              onClick={() => setChipOpen((v) => !v)}
            >
              {chipOpen ? '收起' : `+${styleCount - 10} 更多`}
            </Button>
          )}
        </div>
      )}

      {/* 按款核验提示条 */}
      {!!style && (
        <div className='flex flex-wrap items-center gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm'>
          <span>
            按款式「<span className='font-medium text-primary'>{style}</span>
            」核验 · {data?.total ?? 0} 单 · 按下单时间先后
          </span>
          <span className='text-xs text-muted-foreground'>
            同单多款会整单列出，命中行标「本款」
          </span>
          <Button
            size='sm'
            variant='ghost'
            className='ml-auto h-7'
            onClick={exitStyle}
          >
            退出按款
          </Button>
        </div>
      )}

      <div className='rounded-md border'>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className='w-[170px]'>订单</TableHead>
              <TableHead>商品</TableHead>
              <TableHead className='w-[130px]'>收件人</TableHead>
              <TableHead className='w-[200px]'>地址</TableHead>
              <TableHead className='w-[150px]'>对客物流</TableHead>
              <TableHead className='w-[110px]'>状态</TableHead>
              <TableHead className='w-[280px]'>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && (
              <TableRow>
                <TableCell
                  colSpan={7}
                  className='text-center text-muted-foreground'
                >
                  加载中…
                </TableCell>
              </TableRow>
            )}
            {!isLoading && data?.items.length === 0 && (
              <TableRow>
                <TableCell
                  colSpan={7}
                  className='text-center text-muted-foreground'
                >
                  {style
                    ? `款式「${style}」暂无待处理的单（可能已全部发出）`
                    : filteredEmpty
                      ? '没有符合条件的订单，换个条件或清空筛选试试'
                      : '暂无任务。未发货单（档口备货中 / 部分发货）会出现在这里。'}
                </TableCell>
              </TableRow>
            )}
            {data?.items.map((item) => (
              <TableRow key={item.id}>
                <TableCell>
                  <Link
                    to='/orders/$orderId'
                    params={{ orderId: String(item.id) }}
                    className='font-medium text-primary hover:underline'
                  >
                    {item.orderNo}
                  </Link>
                  <div className='text-xs text-muted-foreground'>
                    {fmtOrderedAt(item.orderedAt)} · ¥{item.quoteAmount}
                  </div>
                  <div className='text-xs text-muted-foreground'>
                    {item.wechatName || '—'}
                  </div>
                </TableCell>
                <TableCell>
                  <ItemLines
                    items={item.items}
                    showName
                    showProgress
                    highlight={style || undefined}
                  />
                  <div className='mt-0.5 text-xs text-muted-foreground'>
                    {item.itemCount} 款 · 共 {item.totalQuantity} 件
                    {item.shippedQuantity > 0 && (
                      <span className='text-amber-600'>
                        {' '}
                        · 已发 {item.shippedQuantity}
                      </span>
                    )}
                  </div>
                </TableCell>
                <TableCell>
                  <div className='text-sm'>{item.receiverName}</div>
                  <div className='text-xs text-muted-foreground'>
                    {item.receiverPhone}
                  </div>
                </TableCell>
                <TableCell>
                  <div className='truncate text-xs' title={item.fullAddress}>
                    {item.fullAddress}
                  </div>
                  <Button
                    size='sm'
                    variant='ghost'
                    className='h-6 px-1 text-xs'
                    onClick={() => {
                      navigator.clipboard.writeText(
                        `${item.receiverName} ${item.receiverPhone}\n${item.fullAddress}`
                      )
                      toast.success('收件信息已复制')
                    }}
                  >
                    复制地址
                  </Button>
                </TableCell>
                <TableCell>
                  {item.outbound ? (
                    <div className='text-xs'>
                      <div>已交寄</div>
                      <div className='text-muted-foreground'>
                        {item.outbound.shippedAt
                          ? new Date(item.outbound.shippedAt).toLocaleString(
                              'zh-CN',
                              {
                                month: '2-digit',
                                day: '2-digit',
                                hour: '2-digit',
                                minute: '2-digit',
                              }
                            )
                          : item.outbound.statusLabel}
                      </div>
                    </div>
                  ) : (
                    <span className='text-xs text-muted-foreground'>
                      未发出
                    </span>
                  )}
                </TableCell>
                <TableCell>
                  <div className='flex flex-wrap items-center gap-1'>
                    <Badge
                      variant={
                        item.status === 'QC_PASSED'
                          ? 'default'
                          : item.status === 'LOGISTICS_EXCEPTION' ||
                              item.status === 'QC_FAILED'
                            ? 'destructive'
                            : 'secondary'
                      }
                    >
                      {item.statusLabel}
                    </Badge>
                  </div>
                </TableCell>
                <TableCell>
                  <div className='flex flex-wrap gap-1'>
                    {SHIPPABLE_STATUSES.includes(item.status) && (
                      <Button size='sm' onClick={() => openShip(item)}>
                        {style
                          ? '核验打包发货'
                          : item.status === 'PARTIALLY_SHIPPED'
                            ? '补发剩余'
                            : '发货'}
                      </Button>
                    )}
                    {(item.status === 'SHIPPED' ||
                      item.status === 'PARTIALLY_SHIPPED') && (
                      <Button
                        size='sm'
                        variant='ghost'
                        disabled={unshipMutation.isPending}
                        onClick={() => {
                          if (
                            window.confirm(
                              `撤回发货 ${item.orderNo}？已发件数将清零，订单退回档口备货中`
                            )
                          ) {
                            unshipMutation.mutate(item.id)
                          }
                        }}
                      >
                        撤回
                      </Button>
                    )}
                    {(item.status === 'SHIPPED' ||
                      item.status === 'LOGISTICS_EXCEPTION') && (
                      <>
                        <Button
                          size='sm'
                          variant='outline'
                          onClick={() => openAction('receive', item)}
                        >
                          签收
                        </Button>
                        {item.status === 'SHIPPED' && (
                          <Button
                            size='sm'
                            variant='outline'
                            onClick={() => openAction('exception', item)}
                          >
                            物流异常
                          </Button>
                        )}
                        <Button
                          size='sm'
                          variant='ghost'
                          onClick={() => openAction('shipment', item)}
                        >
                          补录运单
                        </Button>
                      </>
                    )}
                    {item.status === 'SHIPPED' && (
                      <Button
                        size='sm'
                        variant='ghost'
                        disabled={item.outbound?.notified || notifyMutation.isPending}
                        onClick={() => notifyMutation.mutate(item.id)}
                      >
                        {item.outbound?.notified ? '已通知' : '通知客户'}
                      </Button>
                    )}
                    {item.status === 'RECEIVED' && (
                      <Link
                        to='/orders/$orderId'
                        params={{ orderId: String(item.id) }}
                        className='text-xs text-primary hover:underline'
                      >
                        查看详情
                      </Link>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <div className='flex flex-wrap items-center justify-between gap-2'>
        <p className='text-xs text-muted-foreground'>
          共 {data?.total ?? 0} 条 · 第 {page} /{' '}
          {Math.max(1, Math.ceil((data?.total ?? 0) / pageSize))} 页
        </p>
        <div className='flex items-center gap-2'>
          <Select
            value={String(pageSize)}
            onValueChange={(v) => setPageSize(Number(v))}
          >
            <SelectTrigger className='h-8 w-[92px]'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='50'>50 条/页</SelectItem>
              <SelectItem value='100'>100 条/页</SelectItem>
            </SelectContent>
          </Select>
          <Button
            variant='outline'
            size='sm'
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >
            上一页
          </Button>
          <Button
            variant='outline'
            size='sm'
            disabled={page >= Math.max(1, Math.ceil((data?.total ?? 0) / pageSize))}
            onClick={() => setPage(page + 1)}
          >
            下一页
          </Button>
        </div>
      </div>

      {/* 发货弹窗：面单对照 + 检查单 */}
      <Dialog open={!!shipFor} onOpenChange={(open) => !open && closeShip()}>
        <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>对客发货 · {shipFor?.orderNo}</DialogTitle>
          </DialogHeader>
          {shipFor && (
            <div className='space-y-4'>
              <div className='rounded-md border bg-muted/40 p-3 text-sm'>
                <div className='mb-1 font-medium'>
                  面单收件信息（与订单逐字对照）
                </div>
                <div>
                  {shipFor.receiverName} {shipFor.receiverPhone}
                </div>
                <div className='text-muted-foreground'>
                  {shipFor.fullAddress}
                </div>
                <Button
                  size='sm'
                  variant='outline'
                  className='mt-2'
                  onClick={() => {
                    navigator.clipboard.writeText(
                      `${shipFor.receiverName} ${shipFor.receiverPhone}\n${shipFor.fullAddress}`
                    )
                    toast.success('已复制到面单')
                  }}
                >
                  复制到面单
                </Button>
              </div>

              <div className='rounded-md border p-3 text-sm'>
                <div className='mb-2 flex items-center justify-between gap-2'>
                  <div className='font-medium'>
                    发货明细（勾选本次要发的款）
                  </div>
                  <div className='flex items-center gap-2'>
                    <span className='text-xs text-muted-foreground'>
                      共 {shipFor.totalQuantity} 件 · 未发{' '}
                      {shipFor.remainingQuantity} 件
                    </span>
                    <Button
                      size='sm'
                      variant='ghost'
                      className='h-6 px-2 text-xs'
                      onClick={() => toggleAllLines(!allLinesPicked)}
                    >
                      {allLinesPicked ? '取消全选' : '全选'}
                    </Button>
                  </div>
                </div>
                <div className='space-y-2'>
                  {(shipFor.items ?? []).map((l) => {
                    const line = shipLines[l.id]
                    const done = l.remaining <= 0
                    const notArrived = !done && lineBlocked(l)
                    const hit = !!style && l.productName.includes(style)
                    return (
                      <div
                        key={l.id}
                        className={cn(
                          'flex items-center gap-2 rounded-md border p-2',
                          (done || notArrived) && 'opacity-50',
                          hit && 'border-primary/40 bg-primary/5'
                        )}
                      >
                        <Checkbox
                          checked={!done && !notArrived && !!line?.checked}
                          disabled={done || notArrived}
                          onCheckedChange={(v) => toggleLine(l.id, v === true)}
                        />
                        <div className='min-w-0 flex-1'>
                          <div
                            className={cn(
                              'truncate text-sm',
                              hit && 'font-medium text-primary'
                            )}
                          >
                            {l.productName}
                          </div>
                          <div className='text-xs text-muted-foreground'>
                            {l.color}/{l.size} × {l.quantity}
                            {l.refunded
                              ? ' · 缺货已退款'
                              : done
                                ? ' · 已发完'
                                : notArrived
                                  ? ' · 不可发'
                                  : l.shippedQty > 0
                                    ? ` · 已发 ${l.shippedQty}`
                                    : ''}
                          </div>
                        </div>
                        <Input
                          type='number'
                          min={1}
                          max={l.remaining}
                          className='h-8 w-20'
                          disabled={done || notArrived || !line?.checked}
                          value={line?.qty ?? ''}
                          onChange={(e) =>
                            setShipLines((s) => ({
                              ...s,
                              [l.id]: { checked: true, qty: e.target.value },
                            }))
                          }
                        />
                        <span className='text-xs text-muted-foreground'>
                          件
                        </span>
                      </div>
                    )
                  })}
                </div>
                <p className='mt-2 text-xs text-muted-foreground'>
                  本次发 {pickedQty} 件
                  {isPartialShip
                    ? `（部分发货，还剩 ${shipRemaining - pickedQty} 件）`
                    : ''}
                </p>
              </div>


              <div className='flex justify-end gap-2'>
                <Button variant='outline' onClick={closeShip}>
                  取消
                </Button>
                <Button
                  disabled={pickedQty <= 0 || shipMutation.isPending}
                  onClick={() => shipMutation.mutate()}
                >
                  {isPartialShip ? '确认部分发货' : '确认发货'}
                </Button>
              </div>
              <p className='text-xs text-muted-foreground'>
                色码核三遍，地址两对照。一件都没勾不允许交寄；只勾部分款式即部分发货，剩余款可继续补发。
              </p>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* 签收 / 物流异常 / 补录运单 */}
      <Dialog open={!!actionFor} onOpenChange={(open) => !open && setActionFor(null)}>
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle>
              {actionFor?.kind === 'receive'
                ? '确认签收'
                : actionFor?.kind === 'exception'
                  ? '标记物流异常'
                  : '补录运单'}{' '}
              · {actionFor?.item.orderNo}
            </DialogTitle>
          </DialogHeader>
          {actionFor && (
            <div className='space-y-3'>
              {actionFor.kind === 'exception' && (
                <div className='grid gap-1.5'>
                  <label className='text-sm'>异常原因</label>
                  <Select value={actionReason} onValueChange={setActionReason}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value='DELAY'>物流停滞</SelectItem>
                      <SelectItem value='LOST'>包裹丢失</SelectItem>
                      <SelectItem value='DAMAGED'>包裹破损</SelectItem>
                      <SelectItem value='RETURNED'>退回</SelectItem>
                      <SelectItem value='WRONG_ADDR'>地址有误</SelectItem>
                      <SelectItem value='OTHER'>其他</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
              {actionFor.kind === 'shipment' && (
                <>
                  <div className='grid gap-1.5'>
                    <label className='text-sm'>快递公司</label>
                    <Input
                      value={actionExpress}
                      onChange={(e) => setActionExpress(e.target.value)}
                      placeholder='如 中通'
                    />
                  </div>
                  <div className='grid gap-1.5'>
                    <label className='text-sm'>运单号</label>
                    <Input
                      value={actionTracking}
                      onChange={(e) => setActionTracking(e.target.value)}
                      placeholder='快递单号'
                    />
                  </div>
                </>
              )}
              <div className='grid gap-1.5'>
                <label className='text-sm'>备注</label>
                <Input
                  value={actionNote}
                  onChange={(e) => setActionNote(e.target.value)}
                  placeholder='可选'
                />
              </div>
              <div className='flex justify-end gap-2'>
                <Button variant='outline' onClick={() => setActionFor(null)}>
                  取消
                </Button>
                <Button
                  disabled={actionMutation.isPending}
                  onClick={() => actionMutation.mutate()}
                >
                  确认
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
