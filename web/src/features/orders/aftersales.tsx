import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ImageUpload } from '@/components/common/image-upload'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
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
import { Textarea } from '@/components/ui/textarea'
import {
  closeAftersale,
  createAftersale,
  createRevisit,
  deleteAftersale,
  fetchAftersales,
  fetchEligibleOrders,
  fetchRevisits,
  updateAftersale,
  type AftersaleItem,
} from '@/lib/api'

const STATUS_FILTERS = [
  { value: '', label: '全部' },
  { value: 'OPEN', label: '待处理' },
  { value: 'HANDLING', label: '处理中' },
  { value: 'CLOSED', label: '已关闭' },
]

const TYPES = [
  { value: 'RETURN', label: '退货' },
  { value: 'EXCHANGE', label: '换货' },
  { value: 'RESEND', label: '补件' },
  { value: 'REFUND', label: '仅退款' },
]

const CLOSE_RESULTS = [
  { value: 'REFUNDED', label: '已退款' },
  { value: 'EXCHANGED', label: '已换货' },
  { value: 'RESENT', label: '已补发' },
  { value: 'PARTIAL_REFUND', label: '部分退款' },
  { value: 'REJECTED', label: '驳回' },
  { value: 'CANCELLED', label: '取消' },
]

// 与后端 createRevisit 的允许集合保持一致；其余订单状态不可回访
const REVISIT_ALLOWED_STATUSES = new Set([
  'SHIPPED',
  'RECEIVED',
  'AFTER_SALE',
  'LOGISTICS_EXCEPTION',
])

const REVISIT_RESULTS = [
  { value: 'SATISFIED', label: '满意' },
  { value: 'HAS_ISSUE', label: '有问题' },
  { value: 'NO_ANSWER', label: '未接通' },
]

const REVISIT_TEMPLATE = `亲，包裹收到了吗？衣服款式颜色尺码都还合适吗？有任何问题随时找我，我来处理～`

export function AftersalesPage() {
  const qc = useQueryClient()
  const [status, setStatus] = useState('')
  const [q, setQ] = useState('')
  const [pageSize, setPageSize] = useState(20)
  const filterKey = JSON.stringify([status, q, pageSize])
  const [pager, setPager] = useState({ key: filterKey, page: 1 })
  const page = pager.key === filterKey ? pager.page : 1
  const setPage = (next: number) => setPager({ key: filterKey, page: next })

  // 开售后
  const [createOpen, setCreateOpen] = useState(false)
  const [orderQuery, setOrderQuery] = useState('')
  const [orderId, setOrderId] = useState('')
  const [asType, setAsType] = useState('RETURN')
  const [reason, setReason] = useState('')
  const [refundAmount, setRefundAmount] = useState('')
  const [asNote, setAsNote] = useState('')
  const [asPhotos, setAsPhotos] = useState('')

  // 回访
  const [revisitFor, setRevisitFor] = useState<AftersaleItem | null>(null)
  const [rvOrderId, setRvOrderId] = useState<number | null>(null)
  const [rvResult, setRvResult] = useState('SATISFIED')
  const [rvNote, setRvNote] = useState('')

  // 处理
  const [handleFor, setHandleFor] = useState<AftersaleItem | null>(null)
  const [reverseExpress, setReverseExpress] = useState('')
  const [reverseTrackingNo, setReverseTrackingNo] = useState('')
  const [closeResult, setCloseResult] = useState('REFUNDED')
  const [closeRefund, setCloseRefund] = useState('')
  const [handlerNote, setHandlerNote] = useState('')

  const { data, isLoading } = useQuery({
    queryKey: ['aftersales', status, q, page, pageSize],
    queryFn: () =>
      fetchAftersales({
        status: status || undefined,
        q: q || undefined,
        page,
        pageSize,
      }),
  })

  const { data: eligible } = useQuery({
    queryKey: ['eligible-orders', orderQuery],
    queryFn: () => fetchEligibleOrders(orderQuery || undefined),
    enabled: createOpen,
  })

  const { data: revisits } = useQuery({
    queryKey: ['revisits', rvOrderId],
    queryFn: () => fetchRevisits(rvOrderId!),
    enabled: !!rvOrderId,
  })

  const createMutation = useMutation({
    mutationFn: () =>
      createAftersale({
        orderId: Number(orderId),
        type: asType,
        reason,
        refundAmount: refundAmount ? Number(refundAmount) : undefined,
        photos: asPhotos || undefined,
        note: asNote || undefined,
      }),
    onSuccess: (a) => {
      toast.success(`售后单 ${a.aftersaleNo} 已创建`)
      setCreateOpen(false)
      resetCreate()
      qc.invalidateQueries({ queryKey: ['aftersales'] })
      qc.invalidateQueries({ queryKey: ['orders'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const updateMutation = useMutation({
    mutationFn: () =>
      updateAftersale(handleFor!.id, {
        reverseExpress: reverseExpress || undefined,
        reverseTrackingNo: reverseTrackingNo || undefined,
      }),
    onSuccess: () => {
      toast.success('逆向物流已登记')
      qc.invalidateQueries({ queryKey: ['aftersales'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const closeMutation = useMutation({
    mutationFn: () =>
      closeAftersale(handleFor!.id, {
        result: closeResult,
        handlerNote: handlerNote || undefined,
        refundAmount:
          closeResult === 'REFUNDED' || closeResult === 'PARTIAL_REFUND'
            ? Number(closeRefund) || undefined
            : undefined,
      }),
    onSuccess: (a) => {
      toast.success(`售后 ${a.aftersaleNo} 已关闭 → ${a.resultLabel}`)
      setHandleFor(null)
      qc.invalidateQueries({ queryKey: ['aftersales'] })
      qc.invalidateQueries({ queryKey: ['orders'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const deleteMutation = useMutation({
    mutationFn: (id: number) => deleteAftersale(id),
    onSuccess: () => {
      toast.success('售后单已删除')
      qc.invalidateQueries({ queryKey: ['aftersales'] })
      qc.invalidateQueries({ queryKey: ['orders'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const revisitMutation = useMutation({
    mutationFn: () =>
      createRevisit(revisitFor!.orderId, { result: rvResult, note: rvNote || undefined }),
    onSuccess: () => {
      toast.success('回访已记录')
      setRvNote('')
      qc.invalidateQueries({ queryKey: ['revisits'] })
      qc.invalidateQueries({ queryKey: ['orders'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  function resetCreate() {
    setOrderId('')
    setAsType('RETURN')
    setReason('')
    setRefundAmount('')
    setAsNote('')
    setAsPhotos('')
  }

  function openHandle(item: AftersaleItem) {
    setHandleFor(item)
    setReverseExpress(item.reverseExpress ?? '')
    setReverseTrackingNo(item.reverseTrackingNo ?? '')
    setCloseResult(item.result ?? 'REFUNDED')
    setHandlerNote(item.handlerNote ?? '')
    setCloseRefund(item.refundAmount != null ? String(item.refundAmount) : '')
  }

  return (
    <div className='space-y-4'>
      <div className='flex flex-wrap items-center gap-3'>
        <h1 className='text-xl font-semibold'>售后管理</h1>
        <Button size='sm' onClick={() => setCreateOpen(true)}>
          开售后单
        </Button>
        <div className='ml-auto flex flex-wrap items-center gap-2'>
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
          <Input
            className='w-48'
            placeholder='搜售后号 / 单号 / 运单'
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
      </div>

      <div className='rounded-md border'>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>售后单</TableHead>
              <TableHead>订单</TableHead>
              <TableHead>类型/原因</TableHead>
              <TableHead>退款/逆向</TableHead>
              <TableHead>状态</TableHead>
              <TableHead className='w-[260px]'>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && (
              <TableRow>
                <TableCell colSpan={6} className='text-center text-muted-foreground'>
                  加载中…
                </TableCell>
              </TableRow>
            )}
            {!isLoading && data?.items.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className='text-center text-muted-foreground'>
                  暂无售后单
                </TableCell>
              </TableRow>
            )}
            {data?.items.map((item) => (
              <TableRow key={item.id}>
                <TableCell>
                  <div className='font-medium'>{item.aftersaleNo}</div>
                  <div className='text-xs text-muted-foreground'>
                    {new Date(item.createdAt).toLocaleString()}
                  </div>
                </TableCell>
                <TableCell>
                  {item.order ? (
                    <>
                      <Link
                        to='/orders/$orderId'
                        params={{ orderId: String(item.order.id) }}
                        className='text-primary hover:underline'
                      >
                        {item.order.orderNo}
                      </Link>
                      <div className='text-xs text-muted-foreground'>
                        {item.order.color}/{item.order.size} · {item.order.receiverName}
                      </div>
                    </>
                  ) : (
                    '—'
                  )}
                </TableCell>
                <TableCell>
                  <Badge variant='outline'>{item.typeLabel}</Badge>
                  <div className='mt-1 max-w-[180px] truncate text-xs' title={item.reason}>
                    {item.reason}
                  </div>
                </TableCell>
                <TableCell className='text-xs'>
                  {item.refundAmount != null && <div>¥{item.refundAmount}</div>}
                  {item.reverseTrackingNo ? (
                    <div className='text-muted-foreground'>
                      {item.reverseExpress ?? ''} {item.reverseTrackingNo}
                    </div>
                  ) : (
                    <div className='text-muted-foreground'>无逆向运单</div>
                  )}
                </TableCell>
                <TableCell>
                  <Badge
                    variant={
                      item.status === 'CLOSED'
                        ? 'secondary'
                        : item.status === 'OPEN'
                          ? 'destructive'
                          : 'default'
                    }
                  >
                    {item.statusLabel}
                  </Badge>
                  {item.resultLabel && (
                    <div className='mt-1 text-xs text-muted-foreground'>{item.resultLabel}</div>
                  )}
                </TableCell>
                <TableCell>
                  <div className='flex flex-wrap gap-1'>
                    {item.order &&
                    REVISIT_ALLOWED_STATUSES.has(item.order.status) ? (
                      <Button
                        size='sm'
                        variant='outline'
                        onClick={() => {
                          setRevisitFor(item)
                          setRvOrderId(item.orderId)
                          setRvResult('SATISFIED')
                          setRvNote('')
                        }}
                      >
                        回访
                      </Button>
                    ) : (
                      <span
                        className='self-center px-1 text-xs text-muted-foreground'
                        title='仅已发货 / 已签收 / 物流异常 / 售后的订单可回访'
                      >
                        不可回访
                      </span>
                    )}
                    {item.status !== 'CLOSED' && (
                      <>
                        <Button size='sm' onClick={() => openHandle(item)}>
                          处理
                        </Button>
                        <Button
                          size='sm'
                          variant='ghost'
                          disabled={deleteMutation.isPending}
                          onClick={() => {
                            if (
                              window.confirm(
                                `删除售后单 ${item.aftersaleNo}？订单将恢复至开单前的真实状态（如档口备货中、已发货、部分发货、已签收或物流异常）`
                              )
                            ) {
                              deleteMutation.mutate(item.id)
                            }
                          }}
                        >
                          删除
                        </Button>
                      </>
                    )}
                    {item.status === 'CLOSED' && (
                      <Link
                        to='/orders/$orderId'
                        params={{ orderId: String(item.orderId) }}
                        className='text-xs text-primary hover:underline'
                      >
                        查看订单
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
              <SelectItem value='20'>20 条/页</SelectItem>
              <SelectItem value='50'>50 条/页</SelectItem>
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

      {/* 开售后单 */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>开售后单</DialogTitle>
          </DialogHeader>
          <div className='space-y-3'>
            <div className='space-y-2'>
              <Label>选择订单 *</Label>
              <Input
                placeholder='搜单号 / 微信 / 收件人'
                value={orderQuery}
                onChange={(e) => setOrderQuery(e.target.value)}
              />
              <Select value={orderId} onValueChange={setOrderId}>
                <SelectTrigger>
                  <SelectValue placeholder='选择可售后的订单' />
                </SelectTrigger>
                <SelectContent>
                  {(eligible ?? []).map((o) => (
                    <SelectItem key={o.id} value={String(o.id)}>
                      {o.orderNo} · {o.color}/{o.size} · {o.receiverName} · {o.statusLabel}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className='space-y-2'>
              <Label>类型 *</Label>
              <Select value={asType} onValueChange={setAsType}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TYPES.map((t) => (
                    <SelectItem key={t.value} value={t.value}>
                      {t.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className='space-y-2'>
              <Label>原因 *</Label>
              <Textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder='客户诉求 / 问题描述…'
              />
            </div>
            <div className='space-y-2'>
              <Label>退款金额（可选）</Label>
              <Input
                type='number'
                value={refundAmount}
                onChange={(e) => setRefundAmount(e.target.value)}
                placeholder='0.00'
              />
            </div>
            <div className='space-y-2'>
              <Label>备注</Label>
              <Input value={asNote} onChange={(e) => setAsNote(e.target.value)} />
            </div>
            <ImageUpload label='凭证照片' value={asPhotos} onChange={setAsPhotos} />
            <div className='flex justify-end gap-2'>
              <Button variant='outline' onClick={() => setCreateOpen(false)}>
                取消
              </Button>
              <Button
                disabled={!orderId || !reason || createMutation.isPending}
                onClick={() => createMutation.mutate()}
              >
                创建售后单
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* 处理售后 */}
      <Dialog open={!!handleFor} onOpenChange={(open) => !open && setHandleFor(null)}>
        <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>处理售后 · {handleFor?.aftersaleNo}</DialogTitle>
          </DialogHeader>
          {handleFor && (
            <div className='space-y-3'>
              <div className='rounded-md border bg-muted/40 p-3 text-sm'>
                <div>
                  {handleFor.typeLabel} · {handleFor.order?.orderNo}
                </div>
                <div className='mt-1 text-muted-foreground'>{handleFor.reason}</div>
              </div>
              <div className='grid grid-cols-1 md:grid-cols-2 gap-2'>
                <div className='space-y-2'>
                  <Label>逆向快递</Label>
                  <Input
                    value={reverseExpress}
                    onChange={(e) => setReverseExpress(e.target.value)}
                    placeholder='顺丰/中通…'
                  />
                </div>
                <div className='space-y-2'>
                  <Label>逆向运单号</Label>
                  <Input
                    value={reverseTrackingNo}
                    onChange={(e) => setReverseTrackingNo(e.target.value)}
                    placeholder='客户寄回单号'
                  />
                </div>
              </div>
              <Button
                variant='outline'
                size='sm'
                disabled={!reverseTrackingNo || updateMutation.isPending}
                onClick={() => updateMutation.mutate()}
              >
                登记逆向物流
              </Button>

              <div className='space-y-2'>
                <Label>处理结果 *</Label>
                <Select value={closeResult} onValueChange={setCloseResult}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CLOSE_RESULTS.map((r) => (
                      <SelectItem key={r.value} value={r.value}>
                        {r.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {(closeResult === 'REFUNDED' ||
                closeResult === 'PARTIAL_REFUND') && (
                <div className='space-y-2'>
                  <Label>退款金额 *</Label>
                  <Input
                    type='number'
                    min={0}
                    value={closeRefund}
                    onChange={(e) => setCloseRefund(e.target.value)}
                    placeholder='实际退回客户的金额'
                  />
                </div>
              )}
              <div className='space-y-2'>
                <Label>处理说明</Label>
                <Textarea
                  value={handlerNote}
                  onChange={(e) => setHandlerNote(e.target.value)}
                  placeholder='退款到账时间 / 换货发出单号…'
                />
              </div>
              <div className='flex justify-end gap-2'>
                <Button variant='outline' onClick={() => setHandleFor(null)}>
                  取消
                </Button>
                <Button
                  disabled={
                    closeMutation.isPending ||
                    ((closeResult === 'REFUNDED' ||
                      closeResult === 'PARTIAL_REFUND') &&
                      !(Number(closeRefund) > 0))
                  }
                  onClick={() => closeMutation.mutate()}
                >
                  关闭售后单
                </Button>
              </div>
              <p className='text-xs text-muted-foreground'>
                「已退款」（全额）本次须等于剩余可退金额，订单结案「已退款」；
                「部分退款」本次须小于剩余可退金额，订单恢复开单前状态并打「部分退款」标；
                「取消」→ 订单关闭为已取消。
              </p>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* 回访 */}
      <Dialog open={!!revisitFor} onOpenChange={(open) => !open && setRevisitFor(null)}>
        <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>签收回访 · {revisitFor?.order?.orderNo}</DialogTitle>
          </DialogHeader>
          {revisitFor && (
            <div className='space-y-3'>
              <div className='rounded-md border bg-muted/40 p-3 text-sm'>
                <div className='mb-1 font-medium'>回访话术（可复制）</div>
                <p className='text-muted-foreground'>{REVISIT_TEMPLATE}</p>
                <Button
                  size='sm'
                  variant='outline'
                  className='mt-2'
                  onClick={() => {
                    navigator.clipboard.writeText(REVISIT_TEMPLATE)
                    toast.success('回访话术已复制')
                  }}
                >
                  复制话术
                </Button>
              </div>
              <div className='space-y-2'>
                <Label>回访结果 *</Label>
                <Select value={rvResult} onValueChange={setRvResult}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {REVISIT_RESULTS.map((r) => (
                      <SelectItem key={r.value} value={r.value}>
                        {r.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className='space-y-2'>
                <Label>记录</Label>
                <Textarea
                  value={rvNote}
                  onChange={(e) => setRvNote(e.target.value)}
                  placeholder='客户反馈…'
                />
              </div>

              {(revisits ?? []).length > 0 && (
                <div className='space-y-1 text-xs text-muted-foreground'>
                  <div className='font-medium text-foreground'>历史回访</div>
                  {(revisits ?? []).map((r) => (
                    <div key={r.id}>
                      {new Date(r.contactedAt).toLocaleString()} · {r.resultLabel}
                      {r.note ? `（${r.note}）` : ''}
                    </div>
                  ))}
                </div>
              )}

              <div className='flex justify-end gap-2'>
                <Button variant='outline' onClick={() => setRevisitFor(null)}>
                  关闭
                </Button>
                <Button
                  disabled={revisitMutation.isPending}
                  onClick={() => revisitMutation.mutate()}
                >
                  保存回访
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
