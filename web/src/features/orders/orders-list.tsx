import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useSearch } from '@tanstack/react-router'
import { Fragment, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
import { ImportCsvButton } from '@/components/import-csv-button'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/confirm-dialog'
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
import { Badge } from '@/components/ui/badge'
import {
  DateRangeFilter,
  formatRangeLabel,
  type DayRange,
} from '@/components/common/date-range-filter'
import { deleteOrder, exportCsv, fetchBase, fetchOrders, fetchStalls } from '@/lib/api'

const STATUS_FILTERS = [
  { value: '', label: '全部' },
  { value: 'PENDING_CONFIRM', label: '待确认' },
  { value: 'STALL_PREPARING', label: '档口备货中' },
  { value: 'PARTIALLY_SHIPPED', label: '部分发货' },
  { value: 'SHIPPED', label: '已发货' },
  { value: 'RECEIVED', label: '已签收' },
  { value: 'LOGISTICS_EXCEPTION', label: '物流异常' },
  { value: 'AFTER_SALE', label: '售后' },
  { value: 'QC_PASSED', label: '待发货（历史质检）' },
  { value: 'OUT_OF_STOCK', label: '缺货' },
  { value: 'CANCELLED', label: '已取消' },
  { value: 'REFUNDED', label: '已退款' },
]

/** 货物已交客户 / 进入售后的状态不可删除（与后端删除校验一致） */
const NON_DELETABLE_STATUSES = [
  'SHIPPED',
  'RECEIVED',
  'PARTIALLY_SHIPPED',
  'LOGISTICS_EXCEPTION',
  'AFTER_SALE',
  'REFUNDED',
]

export function OrdersListPage() {
  const search = useSearch({ strict: false }) as { q?: string }
  const [q, setQ] = useState(search.q ?? '')
  const [status, setStatus] = useState('')
  const [range, setRange] = useState<DayRange | null>(null)
  const [stall, setStall] = useState('')
  const [express, setExpress] = useState('')
  const [color, setColor] = useState('')
  const [size, setSize] = useState('')
  const [pageSize, setPageSize] = useState(20)
  const filterKey = JSON.stringify([q, status, range?.from, range?.to, stall, express, color, size, pageSize])
  const [pager, setPager] = useState({ key: filterKey, page: 1 })
  // 筛选条件变化时自动回到第 1 页（不在 effect 里 setState）
  const page = pager.key === filterKey ? pager.page : 1
  const setPage = (next: number) => setPager({ key: filterKey, page: next })
  const [deleteTarget, setDeleteTarget] = useState<{ id: number; orderNo: string } | null>(null)
  const [expanded, setExpanded] = useState<number | null>(null)
  const qc = useQueryClient()

  const deleteMutation = useMutation({
    mutationFn: (id: number) => deleteOrder(id),
    onSuccess: () => {
      toast.success('订单已删除')
      setDeleteTarget(null)
      qc.invalidateQueries({ queryKey: ['orders'] })
    },
    onError: (e: Error) => {
      toast.error(e.message)
      setDeleteTarget(null)
    },
  })

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['orders', q, status, range?.from, range?.to, stall, express, color, size, page, pageSize],
    queryFn: () =>
      fetchOrders({
        q: q || undefined,
        status: status || undefined,
        dateFrom: range?.from,
        dateTo: range?.to,
        stall: stall || undefined,
        express: express || undefined,
        color: color || undefined,
        size: size || undefined,
        page,
        pageSize,
      }),
  })

  const { data: stalls } = useQuery({ queryKey: ['stalls'], queryFn: fetchStalls })
  const { data: expressList } = useQuery({
    queryKey: ['base', 'express'],
    queryFn: () => fetchBase('express'),
  })

  function resetFilters() {
    setQ('')
    setStatus('')
    setRange(null)
    setStall('')
    setExpress('')
    setColor('')
    setSize('')
  }

  return (
    <div className='space-y-4 p-4 md:p-6'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div>
          <h1 className='text-xl font-medium'>销售订单</h1>
          <p className='text-sm text-muted-foreground'>收单 → 确认 → 档口备货</p>
        </div>
        <div className='flex items-center gap-2'>
          <ImportCsvButton
            kind='orders'
            onImported={() => qc.invalidateQueries({ queryKey: ['orders'] })}
          />
          <Button variant='outline' size='sm' onClick={() => exportCsv('orders')}>
            导出 CSV
          </Button>
          <Button asChild>
            <Link to='/orders/new'>新建订单</Link>
          </Button>
        </div>
      </div>

      <div className='flex flex-wrap items-center gap-2'>
        <Input
          placeholder='搜索单号 / 微信 / 收件人 / 电话 / 款号'
          className='max-w-xs'
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {STATUS_FILTERS.map((s) => (
          <Button
            key={s.value}
            size='sm'
            variant={status === s.value ? 'default' : 'outline'}
            onClick={() => setStatus(s.value)}
          >
            {s.label}
          </Button>
        ))}
        <Button size='sm' variant='ghost' onClick={() => refetch()}>
          刷新
        </Button>
        <Button size='sm' variant='ghost' onClick={resetFilters}>
          重置
        </Button>
      </div>

      <div className='flex flex-wrap items-center gap-2'>
        <DateRangeFilter value={range} onChange={setRange} />
        <span className='hidden h-5 w-px bg-border md:block' />
        <Select value={stall || 'all'} onValueChange={(v) => setStall(v === 'all' ? '' : v)}>
          <SelectTrigger className='w-36'>
            <SelectValue placeholder='档口' />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value='all'>全部档口</SelectItem>
            {stalls?.map((s) => (
              <SelectItem key={s.id} value={s.name}>
                {s.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={express || 'all'} onValueChange={(v) => setExpress(v === 'all' ? '' : v)}>
          <SelectTrigger className='w-32'>
            <SelectValue placeholder='快递' />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value='all'>全部快递</SelectItem>
            {expressList?.map((e) => (
              <SelectItem key={e.id} value={e.name}>
                {e.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input
          placeholder='颜色'
          className='w-20'
          value={color}
          onChange={(e) => setColor(e.target.value)}
        />
        <Input
          placeholder='尺码'
          className='w-20'
          value={size}
          onChange={(e) => setSize(e.target.value)}
        />
      </div>

      <div className='hidden rounded-md border md:block'>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>订单号</TableHead>
              <TableHead>款号</TableHead>
              <TableHead>色/码</TableHead>
              <TableHead>数量</TableHead>
              <TableHead>应付</TableHead>
              <TableHead>收件人</TableHead>
              <TableHead>状态</TableHead>
              <TableHead>下单时间</TableHead>
              <TableHead className='w-16'>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && (
              <TableRow>
                <TableCell colSpan={9} className='text-center text-muted-foreground'>
                  加载中…
                </TableCell>
              </TableRow>
            )}
            {data?.items?.map((order) => {
              const items = order.items ?? []
              const isExpanded = expanded === order.id
              const totalQty = items.length ? items.reduce((s, i) => s + i.quantity, 0) : order.quantity
              return (
                <Fragment key={order.id}>
                  <TableRow
                    onClick={() => setExpanded(isExpanded ? null : order.id)}
                    className={`cursor-pointer ${isExpanded ? 'bg-muted/40' : 'hover:bg-muted/40'}`}
                  >
                    <TableCell>
                      <span className='flex items-center gap-1'>
                        {items.length > 1 &&
                          (isExpanded ? (
                            <ChevronDown className='h-3.5 w-3.5 shrink-0 text-muted-foreground' />
                          ) : (
                            <ChevronRight className='h-3.5 w-3.5 shrink-0 text-muted-foreground' />
                          ))}
                        <Link
                          to='/orders/$orderId'
                          params={{ orderId: String(order.id) }}
                          onClick={(e) => e.stopPropagation()}
                          className='font-medium underline-offset-4 hover:underline'
                        >
                          {order.orderNo}
                        </Link>
                      </span>
                    </TableCell>
                    <TableCell
                      title={
                        items.length >= 2
                          ? items.map((it) => `${it.productName} ${it.color}/${it.size}×${it.quantity}`).join('\n')
                          : undefined
                      }
                    >
                      {items.length >= 2 ? '…' : order.productName}
                    </TableCell>
                    <TableCell
                      title={
                        items.length >= 2
                          ? items.map((it) => `${it.color}/${it.size}×${it.quantity}`).join('、')
                          : undefined
                      }
                    >
                      {items.length >= 2 ? '…' : `${order.color} / ${order.size}`}
                    </TableCell>
                    <TableCell>{totalQty}</TableCell>
                    <TableCell>¥{order.quoteAmount}</TableCell>
                    <TableCell>
                      {order.receiverName}
                      <span className='block text-xs text-muted-foreground'>{order.receiverPhone}</span>
                    </TableCell>
                    <TableCell>
                      <div className='flex flex-wrap items-center gap-1'>
                        <Badge variant='secondary'>{order.statusLabel}</Badge>
                        {order.refundType === 'PARTIAL' && (
                          <Badge variant='destructive'>
                            部分退款
                            {order.refundAmount != null &&
                              ` ¥${order.refundAmount}`}
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className='text-sm text-muted-foreground'>
                      {new Date(order.orderedAt).toLocaleString()}
                    </TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      {!NON_DELETABLE_STATUSES.includes(order.status) ? (
                        <Button
                          variant='ghost'
                          size='sm'
                          className='h-7 px-2 text-destructive hover:text-destructive'
                          onClick={() => setDeleteTarget({ id: order.id, orderNo: order.orderNo })}
                        >
                          删除
                        </Button>
                      ) : (
                        <span className='text-xs text-muted-foreground' title='已发货/已签收/物流异常/售后的订单不可删除'>
                          —
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                  {isExpanded && items.length > 0 && (
                    <TableRow className='hover:bg-transparent'>
                      <TableCell colSpan={9} className='bg-muted/30 py-2'>
                        <div className='text-xs font-medium text-muted-foreground'>
                          全部款式（{items.length} 款，共 {totalQty} 件）
                        </div>
                        <div className='mt-1.5 space-y-1'>
                          {items.map((it) => (
                            <div key={it.id} className='flex flex-wrap items-center gap-2 text-sm'>
                              <span className='font-medium'>{it.productName}</span>
                              <Badge variant='outline'>{it.color}</Badge>
                              <span>{it.size}</span>
                              <span>× {it.quantity}</span>
                              <span className='text-xs text-muted-foreground'>¥{it.dropshipPrice}/件</span>
                            </div>
                          ))}
                        </div>
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              )
            })}
            {!isLoading && data?.items?.length === 0 && (
              <TableRow>
                <TableCell colSpan={9} className='text-center text-muted-foreground'>
                  {range
                    ? `${formatRangeLabel(range)} 没有订单，试试放宽时间或点「重置」`
                    : '暂无订单，点右上角「新建订单」'}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      {/* 移动端卡片视图 */}
      <div className='space-y-2 md:hidden'>
        {isLoading && (
          <div className='rounded-md border p-4 text-center text-sm text-muted-foreground'>
            加载中…
          </div>
        )}
        {!isLoading && data?.items?.length === 0 && (
          <div className='rounded-md border p-4 text-center text-sm text-muted-foreground'>
            {range
              ? `${formatRangeLabel(range)} 没有订单，试试放宽时间或点「重置」`
              : '暂无订单，点上方「新建订单」'}
          </div>
        )}
        {data?.items?.map((order) => {
          const items = order.items ?? []
          const isExpanded = expanded === order.id
          const totalQty = items.length
            ? items.reduce((s, i) => s + i.quantity, 0)
            : order.quantity
          const canDelete = !NON_DELETABLE_STATUSES.includes(order.status)
          return (
            <div
              key={order.id}
              className='rounded-md border p-3'
            >
              <button
                type='button'
                className='w-full text-start'
                onClick={() => setExpanded(isExpanded ? null : order.id)}
              >
                <div className='flex items-start justify-between gap-2'>
                  <div className='min-w-0'>
                    <div className='flex flex-wrap items-center gap-1.5'>
                      {items.length > 1 && (
                        <span className='text-xs text-muted-foreground'>
                          {isExpanded ? '收起' : `${items.length} 款`}
                        </span>
                      )}
                      <Link
                        to='/orders/$orderId'
                        params={{ orderId: String(order.id) }}
                        onClick={(e) => e.stopPropagation()}
                        className='font-medium underline-offset-4 hover:underline'
                      >
                        {order.orderNo}
                      </Link>
                    </div>
                    <div className='mt-0.5 text-sm'>
                      {items.length >= 2 ? '多款' : order.productName}
                    </div>
                    <div className='text-xs text-muted-foreground'>
                      {items.length >= 2 ? '…' : `${order.color} / ${order.size}`}
                    </div>
                  </div>
                  <Badge variant='secondary' className='shrink-0'>
                    {order.statusLabel}
                  </Badge>
                </div>
                <div className='mt-2 grid grid-cols-2 gap-x-2 gap-y-1 text-sm'>
                  <span>数量：{totalQty}</span>
                  <span>应付：¥{order.quoteAmount}</span>
                  <span className='truncate'>{order.receiverName}</span>
                  <span className='truncate'>{order.receiverPhone}</span>
                </div>
                <div className='mt-1 text-xs text-muted-foreground'>
                  {new Date(order.orderedAt).toLocaleString()}
                </div>
              </button>
              {order.refundType === 'PARTIAL' && (
                <Badge variant='destructive' className='mt-2'>
                  部分退款
                  {order.refundAmount != null && ` ¥${order.refundAmount}`}
                </Badge>
              )}
              {isExpanded && items.length > 0 && (
                <div className='mt-2 border-t pt-2 text-xs'>
                  <div className='font-medium text-muted-foreground'>
                    全部款式（{items.length} 款，共 {totalQty} 件）
                  </div>
                  <div className='mt-1.5 space-y-1'>
                    {items.map((it) => (
                      <div key={it.id} className='flex flex-wrap items-center gap-2 text-sm'>
                        <span className='font-medium'>{it.productName}</span>
                        <Badge variant='outline'>{it.color}</Badge>
                        <span>{it.size}</span>
                        <span>× {it.quantity}</span>
                        <span className='text-xs text-muted-foreground'>
                          ¥{it.dropshipPrice}/件
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {canDelete && (
                <Button
                  variant='ghost'
                  size='sm'
                  className='mt-2 h-7 w-full text-destructive hover:text-destructive'
                  onClick={() => setDeleteTarget({ id: order.id, orderNo: order.orderNo })}
                >
                  删除
                </Button>
              )}
            </div>
          )
        })}
      </div>

      <div className='flex flex-wrap items-center justify-between gap-2'>
        <p className='text-xs text-muted-foreground'>
          共 {data?.total ?? 0} 条 · 第 {page} /{' '}
          {Math.max(1, Math.ceil((data?.total ?? 0) / pageSize))} 页
          {range && ` · ${formatRangeLabel(range)}`}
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
              <SelectItem value='20'>20 条/页</SelectItem>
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

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title={`删除订单 ${deleteTarget?.orderNo ?? ''}`}
        desc='删除后订单及其物流等记录一并移除，此操作不可恢复；已发货/已签收/物流异常/售后的订单不可删除。'
        destructive
        confirmText='删除'
        isLoading={deleteMutation.isPending}
        handleConfirm={() => {
          if (deleteTarget) deleteMutation.mutate(deleteTarget.id)
        }}
      />
    </div>
  )
}
