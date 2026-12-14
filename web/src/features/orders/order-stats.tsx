import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { Fragment, useMemo, useState } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  DateRangeFilter,
  formatRangeLabel,
  usePresetRanges,
  type DayRange,
} from '@/components/common/date-range-filter'
import { fetchOrderStats, type OrderStatsGroup } from '@/lib/api'

const GROUP_TABS: Array<{ value: OrderStatsGroup; label: string; hint: string }> =
  [
    { value: 'day', label: '按天', hint: '每天的下单量' },
    { value: 'product', label: '按款', hint: '每个款式的销量与金额' },
    { value: 'customer', label: '按客户', hint: '每个客户的下单量' },
    { value: 'stall', label: '按档口', hint: '每个档口的出货量' },
  ]

const money = (n: number) =>
  `¥${n.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`

const PAGE_SIZE = 15

/** 下单时间：只到分钟，避免一行太长 */
const fmtTime = (iso: string) => {
  const d = new Date(iso)
  return `${d.getMonth() + 1}-${String(d.getDate()).padStart(2, '0')} ${String(
    d.getHours()
  ).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function OrderStatsPage() {
  const presets = usePresetRanges()
  const [range, setRange] = useState<DayRange | null>(
    presets.find((p) => p.key === 'last7')?.range ?? null
  )
  const [groupBy, setGroupBy] = useState<OrderStatsGroup>('day')
  /** 点分组行 → 只看这一组的订单 */
  const [focus, setFocus] = useState<{ key: string; label: string } | null>(null)
  const [expanded, setExpanded] = useState<Set<number>>(new Set())
  /** 款式汇总里展开的款名 */
  const [openStyles, setOpenStyles] = useState<Set<string>>(new Set())
  const [page, setPage] = useState(0)

  const { data, isLoading } = useQuery({
    queryKey: ['order-stats', range?.from, range?.to, groupBy],
    queryFn: () =>
      fetchOrderStats({
        dateFrom: range?.from,
        dateTo: range?.to,
        groupBy,
      }),
  })

  const totals = data?.totals
  const groups = data?.groups ?? []
  const activeTab = GROUP_TABS.find((t) => t.value === groupBy)

  /** 按当前分组口径过滤逐单明细（点分组行即下钻） */
  const detailOrders = useMemo(() => {
    const all = data?.orders ?? []
    if (!focus) return all
    if (groupBy === 'day') {
      return all.filter((o) => {
        const d = new Date(o.createdAt)
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(
          2,
          '0'
        )}-${String(d.getDate()).padStart(2, '0')}`
        return key === focus.key
      })
    }
    if (groupBy === 'customer') {
      const cid = Number(focus.key.replace('c-', ''))
      return all.filter((o) => (o.customerId ?? 0) === cid)
    }
    if (groupBy === 'product') {
      return all.filter((o) =>
        o.items.some((i) => i.productName === focus.label)
      )
    }
    return all.filter((o) =>
      o.items.some((i) => (i.stallName ?? '未关联档口') === focus.label)
    )
  }, [data?.orders, focus, groupBy])

  const detailTotals = useMemo(
    () =>
      detailOrders.reduce(
        (acc, o) => ({
          quantity: acc.quantity + o.quantity,
          amount: acc.amount + o.amount,
          received: acc.received + o.received,
          refund: acc.refund + o.refund,
        }),
        { quantity: 0, amount: 0, received: 0, refund: 0 }
      ),
    [detailOrders]
  )

  /** 款式汇总：按款聚合色/码/件，跟随上方分组下钻 */
  const styles = useMemo(() => {
    type Variant = {
      color: string
      size: string
      quantity: number
      amount: number
      orderIds: Set<number>
    }
    type Style = {
      productName: string
      quantity: number
      amount: number
      cost: number
      orderIds: Set<number>
      variants: Map<string, Variant>
    }
    const map = new Map<string, Style>()
    for (const o of detailOrders) {
      for (const it of o.items) {
        let s = map.get(it.productName)
        if (!s) {
          s = {
            productName: it.productName,
            quantity: 0,
            amount: 0,
            cost: 0,
            orderIds: new Set<number>(),
            variants: new Map<string, Variant>(),
          }
          map.set(it.productName, s)
        }
        const lineAmount = it.dropshipPrice * it.quantity
        s.quantity += it.quantity
        s.amount += lineAmount
        s.cost += it.costPrice * it.quantity
        s.orderIds.add(o.id)
        const vk = `${it.color}｜${it.size}`
        let v = s.variants.get(vk)
        if (!v) {
          v = {
            color: it.color,
            size: it.size,
            quantity: 0,
            amount: 0,
            orderIds: new Set<number>(),
          }
          s.variants.set(vk, v)
        }
        v.quantity += it.quantity
        v.amount += lineAmount
        v.orderIds.add(o.id)
      }
    }
    return [...map.values()]
      .map((s) => {
        const variants = [...s.variants.values()].sort(
          (a, b) =>
            a.color.localeCompare(b.color, 'zh-CN') ||
            a.size.localeCompare(b.size, 'zh-CN', { numeric: true })
        )
        return {
          productName: s.productName,
          orders: s.orderIds.size,
          quantity: s.quantity,
          amount: s.amount,
          cost: s.cost,
          variants,
        }
      })
      .sort((a, b) => b.quantity - a.quantity || b.amount - a.amount)
  }, [detailOrders])

  const styleTotals = useMemo(
    () =>
      styles.reduce(
        (acc, s) => ({
          quantity: acc.quantity + s.quantity,
          amount: acc.amount + s.amount,
        }),
        { quantity: 0, amount: 0 }
      ),
    [styles]
  )

  const pageCount = Math.max(1, Math.ceil(detailOrders.length / PAGE_SIZE))
  const safePage = Math.min(page, pageCount - 1)
  const pageRows = detailOrders.slice(
    safePage * PAGE_SIZE,
    safePage * PAGE_SIZE + PAGE_SIZE
  )

  const toggleExpand = (id: number) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const toggleStyle = (name: string) =>
    setOpenStyles((prev) => {
      const next = new Set(prev)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })

  const pickGroup = (key: string, label: string) => {
    setPage(0)
    setFocus((prev) => (prev?.key === key ? null : { key, label }))
  }

  const kpis = useMemo(
    () => [
      {
        label: '订单数',
        value: totals?.orders ?? 0,
        sub: totals?.cancelled ? `另有取消 ${totals.cancelled} 单` : '含各状态订单',
      },
      {
        label: '件数',
        value: totals?.quantity ?? 0,
        sub: `客单价 ${money(totals?.avgAmount ?? 0)}`,
      },
      {
        label: '金额',
        value: money(totals?.amount ?? 0),
        sub: `实收 ${money(totals?.received ?? 0)}`,
      },
      {
        label: '毛利',
        value: money(totals?.profit ?? 0),
        sub: `成本 ${money(totals?.cost ?? 0)} · 运费 ${money(totals?.freight ?? 0)}`,
      },
    ],
    [totals]
  )

  return (
    <div className='space-y-4 p-4 md:p-6'>
      <div className='flex flex-wrap items-end justify-between gap-3'>
        <div>
          <h1 className='text-xl font-medium'>订单统计</h1>
          <p className='text-sm text-muted-foreground'>
            {formatRangeLabel(range)} · 订单数 / 件数 / 金额
          </p>
        </div>
        <div className='flex flex-wrap items-center gap-2'>
          <DateRangeFilter value={range} onChange={setRange} />
        </div>
      </div>

      <div className='grid grid-cols-2 gap-3 md:grid-cols-4'>
        {kpis.map((k) => (
          <Card key={k.label}>
            <CardContent className='pt-4 pb-3'>
              <div className='text-xs text-muted-foreground'>{k.label}</div>
              <div className='text-2xl font-semibold'>{k.value}</div>
              <div className='mt-0.5 text-xs text-muted-foreground'>{k.sub}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader className='flex-row flex-wrap items-center justify-between gap-2 pb-2'>
          <CardTitle className='text-sm'>
            明细 · {activeTab?.label}
            <span className='ml-2 font-normal text-muted-foreground'>
              {activeTab?.hint}
            </span>
          </CardTitle>
          <div className='flex flex-wrap gap-1'>
            {GROUP_TABS.map((t) => (
              <Button
                key={t.value}
                size='sm'
                variant={groupBy === t.value ? 'default' : 'outline'}
                onClick={() => {
                  setGroupBy(t.value)
                  setFocus(null)
                  setPage(0)
                }}
              >
                {t.label}
              </Button>
            ))}
          </div>
        </CardHeader>
        <CardContent>
          {isLoading && (
            <p className='py-6 text-center text-sm text-muted-foreground'>
              加载中…
            </p>
          )}
          {!isLoading && !groups.length && (
            <p className='py-6 text-center text-sm text-muted-foreground'>
              {formatRangeLabel(range)}没有订单
            </p>
          )}
          {!!groups.length && (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{activeTab?.label.replace('按', '')}</TableHead>
                    <TableHead className='text-right'>单数</TableHead>
                    <TableHead className='text-right'>件数</TableHead>
                    <TableHead className='text-right'>金额</TableHead>
                    <TableHead className='text-right'>成本</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {groups.map((g) => (
                    <TableRow
                      key={g.key}
                      onClick={() => pickGroup(g.key, g.label)}
                      className={`cursor-pointer ${
                        focus?.key === g.key ? 'bg-muted/60' : ''
                      }`}
                      title='点击只看这一组的订单'
                    >
                      <TableCell className='font-medium'>{g.label}</TableCell>
                      <TableCell className='text-right'>{g.orders}</TableCell>
                      <TableCell className='text-right'>{g.quantity}</TableCell>
                      <TableCell className='text-right'>
                        {money(g.amount)}
                      </TableCell>
                      <TableCell className='text-right text-muted-foreground'>
                        {money(g.cost)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <div className='mt-2 flex flex-wrap justify-end gap-x-4 gap-y-1 text-sm text-muted-foreground'>
                <span>合计 {totals?.orders ?? 0} 单</span>
                <span>{totals?.quantity ?? 0} 件</span>
                <span>{money(totals?.amount ?? 0)}</span>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* 款式汇总：按款聚合，展开看色/码明细，每款自带小计 */}
      {!!styles.length && (
        <Card>
          <CardHeader className='flex-row flex-wrap items-center justify-between gap-2 pb-2'>
            <CardTitle className='text-sm'>
              款式汇总
              <span className='ml-2 font-normal text-muted-foreground'>
                每行即款式小计 · 点款式行展开看每个色码的单数与金额
              </span>
            </CardTitle>
            <div className='flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground'>
              <span>
                共 {styles.length} 款 · {styleTotals.quantity} 件
              </span>
              <span>{money(styleTotals.amount)}</span>
              {focus && (
                <Badge variant='secondary' className='font-normal'>
                  只看「{focus.label}」
                </Badge>
              )}
            </div>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>款式</TableHead>
                  <TableHead>颜色 · 尺码 · 件数（小计）</TableHead>
                  <TableHead className='text-right'>单数</TableHead>
                  <TableHead className='text-right'>数量</TableHead>
                  <TableHead className='text-right'>金额</TableHead>
                  <TableHead className='w-24 text-right'>件数占比</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {styles.map((s) => {
                  const open = openStyles.has(s.productName)
                  const share = styleTotals.quantity
                    ? (s.quantity / styleTotals.quantity) * 100
                    : 0
                  return (
                    <Fragment key={s.productName}>
                      {/* 款式小计行 */}
                      <TableRow
                        className={`cursor-pointer ${
                          open ? 'bg-muted/50 hover:bg-muted/50' : ''
                        }`}
                        onClick={() => toggleStyle(s.productName)}
                        title='点击展开色码明细'
                      >
                        <TableCell className='font-medium whitespace-nowrap'>
                          <span className='flex items-center gap-1'>
                            {open ? (
                              <ChevronDown className='h-3.5 w-3.5 text-muted-foreground' />
                            ) : (
                              <ChevronRight className='h-3.5 w-3.5 text-muted-foreground' />
                            )}
                            {s.productName}
                          </span>
                        </TableCell>
                        {/* 款式小计：直接写明每个色码各多少件 */}
                        <TableCell>
                          <div className='flex flex-wrap gap-1'>
                            {s.variants.map((v) => (
                              <Badge
                                key={`${v.color}-${v.size}`}
                                variant='outline'
                                className='gap-1 font-normal'
                              >
                                <span>{v.color}</span>
                                <span className='text-muted-foreground'>
                                  {v.size}
                                </span>
                                <span className='font-medium'>
                                  ×{v.quantity}
                                </span>
                              </Badge>
                            ))}
                          </div>
                        </TableCell>
                        <TableCell className='text-right text-muted-foreground'>
                          {s.orders}
                        </TableCell>
                        <TableCell className='text-right font-semibold'>
                          {s.quantity}
                        </TableCell>
                        <TableCell className='text-right font-semibold'>
                          {money(s.amount)}
                        </TableCell>
                        <TableCell className='text-right text-xs text-muted-foreground'>
                          {share.toFixed(1)}%
                        </TableCell>
                      </TableRow>
                      {open &&
                        s.variants.map((v) => (
                          <TableRow
                            key={`${s.productName}-${v.color}-${v.size}`}
                            className='bg-muted/20 hover:bg-muted/20'
                          >
                            <TableCell className='pl-8 text-xs text-muted-foreground'>
                              ·
                            </TableCell>
                            <TableCell>
                              <span className='flex flex-wrap items-center gap-1.5 text-xs'>
                                <Badge variant='secondary' className='font-normal'>
                                  {v.color}
                                </Badge>
                                <span>{v.size} 码</span>
                                <span className='text-muted-foreground'>
                                  {v.quantity} 件
                                </span>
                              </span>
                            </TableCell>
                            <TableCell className='text-right text-muted-foreground'>
                              {v.orderIds.size}
                            </TableCell>
                            <TableCell className='text-right'>
                              {v.quantity}
                            </TableCell>
                            <TableCell className='text-right text-muted-foreground'>
                              {money(v.amount)}
                            </TableCell>
                            <TableCell className='text-right text-xs text-muted-foreground'>
                              {s.quantity
                                ? ((v.quantity / s.quantity) * 100).toFixed(1)
                                : '0.0'}
                              %
                            </TableCell>
                          </TableRow>
                        ))}
                    </Fragment>
                  )
                })}
              </TableBody>
            </Table>
            <div className='mt-2 flex flex-wrap justify-end gap-x-4 gap-y-1 text-sm text-muted-foreground'>
              <span>合计 {styles.length} 款</span>
              <span>{styleTotals.quantity} 件</span>
              <span>{money(styleTotals.amount)}</span>
            </div>
          </CardContent>
        </Card>
      )}

      {/* 逐单明细：点上面分组行可下钻 */}
      <Card>
        <CardHeader className='flex-row flex-wrap items-center justify-between gap-2 pb-2'>
          <CardTitle className='text-sm'>
            订单明细
            <span className='ml-2 font-normal text-muted-foreground'>
              {focus
                ? `只看「${focus.label}」· ${detailOrders.length} 单`
                : `共 ${detailOrders.length} 单 · 点上方分组行可只看该组`}
            </span>
          </CardTitle>
          {focus && (
            <Button
              size='sm'
              variant='ghost'
              onClick={() => {
                setFocus(null)
                setPage(0)
              }}
            >
              清除筛选
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {!detailOrders.length ? (
            <p className='py-6 text-center text-sm text-muted-foreground'>
              没有符合条件的订单
            </p>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className='w-6' />
                    <TableHead>单号</TableHead>
                    <TableHead>下单</TableHead>
                    <TableHead>客户 / 收件</TableHead>
                    <TableHead>款式</TableHead>
                    <TableHead className='text-right'>件</TableHead>
                    <TableHead className='text-right'>金额</TableHead>
                    <TableHead className='text-right'>已收</TableHead>
                    <TableHead>状态</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pageRows.map((o) => {
                    const open = expanded.has(o.id)
                    return (
                      <Fragment key={o.id}>
                        <TableRow
                          className='cursor-pointer'
                          onClick={() => toggleExpand(o.id)}
                        >
                          <TableCell className='pr-0'>
                            {open ? (
                              <ChevronDown className='h-3.5 w-3.5 text-muted-foreground' />
                            ) : (
                              <ChevronRight className='h-3.5 w-3.5 text-muted-foreground' />
                            )}
                          </TableCell>
                          <TableCell>
                            <Link
                              to='/orders/$orderId'
                              params={{ orderId: String(o.id) }}
                              onClick={(e) => e.stopPropagation()}
                              className='font-medium underline-offset-4 hover:underline'
                            >
                              {o.orderNo}
                            </Link>
                          </TableCell>
                          <TableCell className='whitespace-nowrap text-xs text-muted-foreground'>
                            {fmtTime(o.createdAt)}
                          </TableCell>
                          <TableCell>
                            <div className='text-sm'>{o.customerName}</div>
                            <div className='text-xs text-muted-foreground'>
                              {o.receiverName} · {o.region || '—'}
                            </div>
                          </TableCell>
                          <TableCell className='max-w-[280px]'>
                            <div className='flex flex-wrap gap-1'>
                              {o.items.length ? (
                                o.items.map((it, idx) => (
                                  <Badge
                                    key={idx}
                                    variant='outline'
                                    className='font-normal'
                                  >
                                    {it.productName} {it.color}/{it.size}×
                                    {it.quantity}
                                  </Badge>
                                ))
                              ) : (
                                <span className='text-muted-foreground'>—</span>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className='text-right'>{o.quantity}</TableCell>
                          <TableCell className='text-right'>
                            {money(o.amount)}
                          </TableCell>
                          <TableCell
                            className={`text-right ${
                              o.received < o.amount
                                ? 'text-amber-600 dark:text-amber-400'
                                : ''
                            }`}
                          >
                            {money(o.received)}
                          </TableCell>
                          <TableCell className='whitespace-nowrap'>
                            <Badge variant='secondary'>{o.statusLabel}</Badge>
                            {o.refund > 0 && (
                              <Badge variant='destructive' className='ml-1'>
                                退 {money(o.refund)}
                              </Badge>
                            )}
                          </TableCell>
                        </TableRow>
                        {open && (
                          <TableRow className='bg-muted/30 hover:bg-muted/30'>
                            <TableCell />
                            <TableCell colSpan={8} className='py-2'>
                              <div className='space-y-2'>
                                <Table>
                                  <TableHeader>
                                    <TableRow>
                                      <TableHead>款名</TableHead>
                                      <TableHead>色</TableHead>
                                      <TableHead>码</TableHead>
                                      <TableHead className='text-right'>件</TableHead>
                                      <TableHead className='text-right'>单价</TableHead>
                                      <TableHead className='text-right'>成本</TableHead>
                                      <TableHead className='text-right'>已发</TableHead>
                                      <TableHead>档口</TableHead>
                                    </TableRow>
                                  </TableHeader>
                                  <TableBody>
                                    {o.items.map((it, idx) => (
                                      <TableRow key={idx}>
                                        <TableCell className='font-medium'>
                                          {it.productName}
                                        </TableCell>
                                        <TableCell>{it.color}</TableCell>
                                        <TableCell>{it.size}</TableCell>
                                        <TableCell className='text-right'>
                                          {it.quantity}
                                        </TableCell>
                                        <TableCell className='text-right'>
                                          {money(it.dropshipPrice)}
                                        </TableCell>
                                        <TableCell className='text-right text-muted-foreground'>
                                          {money(it.costPrice * it.quantity)}
                                        </TableCell>
                                        <TableCell className='text-right'>
                                          {it.shippedQty}/{it.quantity}
                                        </TableCell>
                                        <TableCell className='text-muted-foreground'>
                                          {it.stallName ?? '—'}
                                        </TableCell>
                                      </TableRow>
                                    ))}
                                  </TableBody>
                                </Table>
                                <div className='flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground'>
                                  <span>运费 {money(o.freight)}</span>
                                  <span>成本合计 {money(o.cost)}</span>
                                  <span>
                                    毛利 {money(o.amount - o.cost - o.freight - o.refund)}
                                  </span>
                                  {o.refund > 0 && (
                                    <span className='text-destructive'>
                                      已退 {money(o.refund)}
                                    </span>
                                  )}
                                  <span>地址 {o.region || '—'}</span>
                                </div>
                              </div>
                            </TableCell>
                          </TableRow>
                        )}
                      </Fragment>
                    )
                  })}
                </TableBody>
              </Table>
              <div className='mt-2 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground'>
                <span>
                  本组合计 {detailOrders.length} 单 · {detailTotals.quantity} 件 ·{' '}
                  {money(detailTotals.amount)} · 已收{' '}
                  {money(detailTotals.received)}
                  {detailTotals.refund > 0 &&
                    ` · 退款 ${money(detailTotals.refund)}`}
                </span>
                {pageCount > 1 && (
                  <span className='flex items-center gap-1'>
                    <Button
                      size='sm'
                      variant='outline'
                      disabled={safePage === 0}
                      onClick={() => setPage((p) => Math.max(0, p - 1))}
                    >
                      上一页
                    </Button>
                    <span className='px-1'>
                      {safePage + 1} / {pageCount}
                    </span>
                    <Button
                      size='sm'
                      variant='outline'
                      disabled={safePage >= pageCount - 1}
                      onClick={() =>
                        setPage((p) => Math.min(pageCount - 1, p + 1))
                      }
                    >
                      下一页
                    </Button>
                  </span>
                )}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {groupBy !== 'day' && !!data?.daily.length && (
        <Card>
          <CardHeader className='pb-2'>
            <CardTitle className='text-sm'>按天走势</CardTitle>
          </CardHeader>
          <CardContent>
            <ResponsiveContainer width='100%' height={200}>
              <BarChart
                data={data.daily}
                margin={{ top: 8, right: 8, bottom: 8, left: 0 }}
              >
                <CartesianGrid strokeDasharray='3 3' className='stroke-border' />
                <XAxis
                  dataKey='label'
                  fontSize={10}
                  tickFormatter={(v: string) => v.slice(5)}
                  tick={{ fill: 'currentColor' }}
                />
                <YAxis fontSize={11} />
                <Tooltip />
                <Bar
                  dataKey='amount'
                  name='金额'
                  fill='var(--color-primary, #5b5bd6)'
                  radius={2}
                />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      )}

      {!!data?.byStatus.length && (
        <Card>
          <CardHeader className='pb-2'>
            <CardTitle className='text-sm'>状态分布</CardTitle>
          </CardHeader>
          <CardContent>
            <div className='flex flex-wrap gap-2'>
              {data.byStatus.map((s) => (
                <div
                  key={s.key}
                  className='flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-sm'
                >
                  <span className='text-muted-foreground'>{s.label}</span>
                  <span className='font-semibold'>{s.orders}</span>
                  <span className='text-xs text-muted-foreground'>
                    {s.quantity} 件
                  </span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
