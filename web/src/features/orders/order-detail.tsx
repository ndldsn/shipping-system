import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from '@tanstack/react-router'
import { toast } from 'sonner'
import {
  confirmOrder,
  deleteOrder,
  fetchOrder,
  updateOrder,
} from '@/lib/api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

/** 与后端 orders.service 的可编辑状态保持一致 */
const EDITABLE_STATUSES = [
  'PENDING_CONFIRM',
  'PENDING_PAYMENT',
  'PENDING_REPORT',
  'STALL_PREPARING',
  'ARRIVED',
  'QC_PASSED',
]

export function OrderDetailPage() {
  const { orderId } = useParams({ from: '/_authenticated/orders/$orderId' })
  const id = Number(orderId)
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [editOpen, setEditOpen] = useState(false)
  const [editForm, setEditForm] = useState({
    productName: '',
    color: '',
    size: '',
    quantity: '1',
    dropshipPrice: '',
    receiverName: '',
    receiverPhone: '',
    province: '',
    city: '',
    district: '',
    address: '',
    buyerNote: '',
  })

  const { data: order, isLoading } = useQuery({
    queryKey: ['order', id],
    queryFn: () => fetchOrder(id),
  })

  // 建单即备货中：可改明细的阶段 = 历史待确认 + 档口备货中（与后端 isDraft 一致）
  const isDraft =
    order?.status === 'PENDING_CONFIRM' || order?.status === 'STALL_PREPARING'
  // 多款订单以明细为唯一事实源：不提供单款 SKU 编辑入口，仅允许改收件信息/备注等非 SKU 字段
  const isMultiItem = (order?.items?.length ?? 0) > 1
  const canEditSku = isDraft && !isMultiItem

  const confirmMutation = useMutation({
    mutationFn: () => confirmOrder(id),
    onSuccess: (o) => {
      toast.success(`已确认 → ${o.statusLabel}`)
      qc.invalidateQueries({ queryKey: ['order', id] })
      qc.invalidateQueries({ queryKey: ['orders'] })
    },
  })

  const saveMutation = useMutation({
    mutationFn: () => {
      const base = {
        receiverName: editForm.receiverName,
        receiverPhone: editForm.receiverPhone,
        province: editForm.province,
        city: editForm.city,
        district: editForm.district,
        address: editForm.address,
        buyerNote: editForm.buyerNote || null,
      }
      return updateOrder(
        id,
        canEditSku
          ? {
              ...base,
              productName: editForm.productName,
              color: editForm.color,
              size: editForm.size,
              quantity: Number(editForm.quantity),
              dropshipPrice: Number(editForm.dropshipPrice),
            }
          : base
      )
    },
    onSuccess: () => {
      toast.success('已保存')
      setEditOpen(false)
      qc.invalidateQueries({ queryKey: ['order', id] })
      qc.invalidateQueries({ queryKey: ['orders'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const deleteMutation = useMutation({
    mutationFn: () => deleteOrder(id),
    onSuccess: () => {
      toast.success('订单已删除')
      navigate({ to: '/orders' })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  function openEdit() {
    if (!order) return
    setEditForm({
      productName: order.productName,
      color: order.color,
      size: order.size,
      quantity: String(order.quantity),
      dropshipPrice: String(order.dropshipPrice),
      receiverName: order.receiverName,
      receiverPhone: order.receiverPhone,
      province: order.province,
      city: order.city,
      district: order.district,
      address: order.address,
      buyerNote: order.buyerNote ?? '',
    })
    setEditOpen(true)
  }

  if (isLoading || !order) {
    return <div className='p-6 text-muted-foreground'>加载中…</div>
  }

  const fullAddress = `${order.province}${order.city}${order.district}${order.address}`

  return (
    <div className='space-y-4 p-4 md:p-6'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div>
          <div className='flex items-center gap-2'>
            <h1 className='text-xl font-medium'>{order.orderNo}</h1>
            <Badge>{order.statusLabel}</Badge>
            {order.refundType === 'PARTIAL' && (
              <Badge variant='destructive'>
                部分退款
                {order.refundAmount != null && ` ¥${order.refundAmount}`}
              </Badge>
            )}
          </div>
          <p className='text-sm text-muted-foreground'>
            下单 {new Date(order.orderedAt).toLocaleString()}
            {order.status === 'OUT_OF_STOCK' && order.shortageReason && (
              <span className='ml-2 text-destructive'>
                缺货原因：{order.shortageReason}
              </span>
            )}
          </p>
        </div>
        <div className='flex gap-2'>
          {['PENDING_CONFIRM', 'PENDING_PAYMENT'].includes(order.status) && (
            <Button
              onClick={() => confirmMutation.mutate()}
              disabled={confirmMutation.isPending}
            >
              确认订单 → 档口备货
            </Button>
          )}
          {EDITABLE_STATUSES.includes(order.status) && (
            <Button variant='outline' onClick={openEdit}>
              编辑
            </Button>
          )}
          {![
            'SHIPPED',
            'RECEIVED',
            'LOGISTICS_EXCEPTION',
            'AFTER_SALE',
          ].includes(order.status) && (
            <Button
              variant='destructive'
              disabled={deleteMutation.isPending}
              onClick={() => {
                if (
                  window.confirm(
                    `确认删除订单 ${order.orderNo}？此操作不可恢复`
                  )
                ) {
                  deleteMutation.mutate()
                }
              }}
            >
              删除
            </Button>
          )}
          <Button variant='outline' onClick={() => navigate({ to: '/orders' })}>
            返回列表
          </Button>
        </div>
      </div>

      <div className='grid gap-4 lg:grid-cols-2'>
        <Card>
          <CardHeader>
            <CardTitle className='text-base'>① 订单明细</CardTitle>
          </CardHeader>
          <CardContent className='space-y-2 text-sm'>
            <div>
              款名 <b>{order.productName}</b>
            </div>
            <div>
              颜色 <b>{order.color}</b> · 尺码 <b>{order.size}</b> · 数量{' '}
              <b>{order.quantity}</b>
            </div>
            {order.items && order.items.length > 1 && (
              <div className='mt-2 rounded-md border bg-muted/30 p-2'>
                <div className='mb-1 font-medium'>
                  共 {order.items.length} 款
                </div>
                {order.items.map((it, idx) => (
                  <div
                    key={it.id}
                    className='flex justify-between gap-2 py-0.5'
                  >
                    <span>
                      {idx + 1}. {it.productName} · {it.color}/{it.size} ×
                      {it.quantity}
                    </span>
                    <span className='shrink-0 text-muted-foreground'>
                      ¥{it.dropshipPrice}
                    </span>
                  </div>
                ))}
              </div>
            )}
            <div>
              代发价 {order.items && order.items.length > 1 ? '（首款）' : ''}¥
              {order.dropshipPrice} · 邮费 ¥{order.freight} · 代购报价{' '}
              <b>¥{order.quoteAmount}</b>
            </div>
            {order.wechatName && (
              <div className='text-muted-foreground'>
                微信：{order.wechatName}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className='text-base'>② 收件信息</CardTitle>
          </CardHeader>
          <CardContent className='space-y-2 text-sm'>
            <div>
              {order.receiverName} {order.receiverPhone}
            </div>
            <div>{fullAddress}</div>
            <Button
              variant='outline'
              size='sm'
              onClick={() => {
                navigator.clipboard.writeText(
                  `${order.receiverName} ${order.receiverPhone} ${fullAddress}`
                )
                toast.success('地址已复制')
              }}
            >
              复制地址
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className='text-base'>③ 对客发货</CardTitle>
          </CardHeader>
          <CardContent className='space-y-2 text-sm'>
            {(order.logisticsLegs ?? []).filter(
              (l) => l.legType === 'outbound' && l.status !== 'CANCELLED'
            ).length === 0 && (
              <p className='text-muted-foreground'>暂未对客发出</p>
            )}
            {(order.logisticsLegs ?? [])
              .filter(
                (l) => l.legType === 'outbound' && l.status !== 'CANCELLED'
              )
              .map((l) => (
                <div key={l.id} className='space-y-1 border-b pb-2'>
                  <div>我→客户：已交寄</div>
                  <div className='text-muted-foreground'>
                    {l.shippedAt
                      ? `发出 ${new Date(l.shippedAt).toLocaleString()}`
                      : '未记录发出时间'}
                  </div>
                  <div className='text-muted-foreground'>
                    发货即完结（不登记运单、不跟踪签收）
                  </div>
                </div>
              ))}
            <Button asChild variant='outline' size='sm'>
              <Link to='/shipments'>去发货页</Link>
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className='text-base'>⑧ 售后 / 回访</CardTitle>
          </CardHeader>
          <CardContent className='space-y-2 text-sm'>
            <div className='flex flex-wrap gap-2'>
              <Button asChild variant='outline' size='sm'>
                <Link to='/aftersales'>去售后页</Link>
              </Button>
              <Button
                variant='outline'
                size='sm'
                onClick={() => {
                  navigator.clipboard.writeText(
                    `亲，包裹收到了吗？衣服款式颜色尺码都还合适吗？有任何问题随时找我，我来处理～`
                  )
                  toast.success('回访话术已复制')
                }}
              >
                复制回访话术
              </Button>
            </div>
            <p className='text-xs text-muted-foreground'>
              售后单（退货/换货/补件/仅退款）与回访记录在售后页登记，会写入本单时间线。
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className='text-base'>⑨ 状态时间线</CardTitle>
          </CardHeader>
          <CardContent className='space-y-2 text-sm'>
            {(order.logs ?? []).map((log) => (
              <div key={log.id} className='flex gap-3'>
                <span className='w-36 shrink-0 text-muted-foreground'>
                  {new Date(log.createdAt).toLocaleString()}
                </span>
                <span>
                  {log.action}
                  {log.note ? `（${log.note}）` : ''}
                </span>
              </div>
            ))}
            <p className='pt-2 text-xs text-muted-foreground'>
              链路：新建即档口备货中 → 已发货（发货即完结，后续只走售后）
            </p>
          </CardContent>
        </Card>
      </div>

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className='max-h-[85vh] overflow-y-auto'>
          <DialogHeader>
            <DialogTitle>
              编辑订单 {order.orderNo}
              {isMultiItem ? (
                <span className='ml-2 text-xs font-normal text-muted-foreground'>
                  多款订单仅可修改收件信息与备注
                </span>
              ) : !isDraft ? (
                <span className='ml-2 text-xs font-normal text-muted-foreground'>
                  发货前仅可修改收件信息与备注
                </span>
              ) : null}
            </DialogTitle>
          </DialogHeader>
          <div className='space-y-3'>
            {isMultiItem && (
              <p className='rounded-md border bg-muted/30 p-2 text-xs text-muted-foreground'>
                该订单包含 {order.items?.length ?? 0}{' '}
                款商品，为保证明细、报价与成本一致，仅可修改收件信息、备注及截图等非
                SKU 信息；如需改款请作废后重建。
              </p>
            )}
            {canEditSku && (
              <div className='grid grid-cols-1 md:grid-cols-2 gap-2'>
                <div className='space-y-1'>
                  <Label className='text-xs'>款名</Label>
                  <Input
                    value={editForm.productName}
                    onChange={(e) =>
                      setEditForm({ ...editForm, productName: e.target.value })
                    }
                  />
                </div>
                <div className='space-y-1'>
                  <Label className='text-xs'>颜色</Label>
                  <Input
                    value={editForm.color}
                    onChange={(e) =>
                      setEditForm({ ...editForm, color: e.target.value })
                    }
                  />
                </div>
                <div className='space-y-1'>
                  <Label className='text-xs'>尺码</Label>
                  <Input
                    value={editForm.size}
                    onChange={(e) =>
                      setEditForm({ ...editForm, size: e.target.value })
                    }
                  />
                </div>
                <div className='space-y-1'>
                  <Label className='text-xs'>数量</Label>
                  <Input
                    type='number'
                    value={editForm.quantity}
                    onChange={(e) =>
                      setEditForm({ ...editForm, quantity: e.target.value })
                    }
                  />
                </div>
                <div className='space-y-1'>
                  <Label className='text-xs'>代发价</Label>
                  <Input
                    type='number'
                    value={editForm.dropshipPrice}
                    onChange={(e) =>
                      setEditForm({
                        ...editForm,
                        dropshipPrice: e.target.value,
                      })
                    }
                  />
                </div>
              </div>
            )}
            <div className='grid grid-cols-1 md:grid-cols-2 gap-2'>
              <div className='space-y-1'>
                <Label className='text-xs'>收件人</Label>
                <Input
                  value={editForm.receiverName}
                  onChange={(e) =>
                    setEditForm({ ...editForm, receiverName: e.target.value })
                  }
                />
              </div>
              <div className='space-y-1'>
                <Label className='text-xs'>电话</Label>
                <Input
                  value={editForm.receiverPhone}
                  onChange={(e) =>
                    setEditForm({ ...editForm, receiverPhone: e.target.value })
                  }
                />
              </div>
              <div className='space-y-1'>
                <Label className='text-xs'>省</Label>
                <Input
                  value={editForm.province}
                  onChange={(e) =>
                    setEditForm({ ...editForm, province: e.target.value })
                  }
                />
              </div>
              <div className='space-y-1'>
                <Label className='text-xs'>市</Label>
                <Input
                  value={editForm.city}
                  onChange={(e) =>
                    setEditForm({ ...editForm, city: e.target.value })
                  }
                />
              </div>
              <div className='space-y-1'>
                <Label className='text-xs'>区</Label>
                <Input
                  value={editForm.district}
                  onChange={(e) =>
                    setEditForm({ ...editForm, district: e.target.value })
                  }
                />
              </div>
              <div className='space-y-1'>
                <Label className='text-xs'>详细地址</Label>
                <Input
                  value={editForm.address}
                  onChange={(e) =>
                    setEditForm({ ...editForm, address: e.target.value })
                  }
                />
              </div>
            </div>
            <div className='space-y-1'>
              <Label className='text-xs'>备注</Label>
              <Input
                value={editForm.buyerNote}
                onChange={(e) =>
                  setEditForm({ ...editForm, buyerNote: e.target.value })
                }
              />
            </div>
            <Button
              className='w-full'
              disabled={saveMutation.isPending}
              onClick={() => saveMutation.mutate()}
            >
              保存
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
