import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { fetchDashboard, type DashboardOrderCard } from '@/lib/api'

function KpiCard({ label, value, hint, danger }: {
  label: string
  value: string | number
  hint?: string
  danger?: boolean
}) {
  return (
    <Card>
      <CardContent className='pt-4 pb-3'>
        <div className='text-xs text-muted-foreground'>{label}</div>
        <div className={`text-2xl font-semibold ${danger ? 'text-destructive' : ''}`}>
          {value}
        </div>
        {hint && <div className='mt-0.5 text-xs text-muted-foreground'>{hint}</div>}
      </CardContent>
    </Card>
  )
}

function TodoColumn({ title, items, tone }: {
  title: string
  items: DashboardOrderCard[]
  tone?: 'warn' | 'danger'
}) {
  const border =
    tone === 'danger' ? 'border-destructive/40' : tone === 'warn' ? 'border-amber-500/40' : ''
  return (
    <div className={`flex min-w-0 flex-col rounded-lg border ${border}`}>
      <div className='flex items-center justify-between border-b px-3 py-2'>
        <span className='text-sm font-medium'>{title}</span>
        <Badge variant={items.length ? 'default' : 'secondary'}>{items.length}</Badge>
      </div>
      <div className='flex-1 space-y-1.5 overflow-y-auto p-2' style={{ maxHeight: 420 }}>
        {items.length === 0 && (
          <div className='px-1 py-4 text-center text-xs text-muted-foreground'>✓ 无待办</div>
        )}
        {items.map((o) => (
          <Link
            key={o.id}
            to='/orders/$orderId'
            params={{ orderId: String(o.id) }}
            className='block rounded-md border bg-card px-2.5 py-2 text-xs transition-colors hover:bg-accent'
          >
            <div className='flex items-center justify-between gap-1'>
              <span className='font-medium'>{o.orderNo}</span>
              {o.ageHours > 48 && (
                <span className='text-destructive'>{Math.round(o.ageHours)}h</span>
              )}
            </div>
            <div className='mt-0.5 truncate text-muted-foreground'>
              {o.productName} {o.color}/{o.size} ×{o.quantity}
            </div>
            <div className='mt-0.5 flex justify-between text-muted-foreground'>
              <span className='truncate'>{o.wechatName || o.receiverName}</span>
              <span>¥{o.quoteAmount}</span>
            </div>
          </Link>
        ))}
      </div>
    </div>
  )
}

export function DailyBoard() {
  const { data } = useQuery({
    queryKey: ['dashboard'],
    queryFn: fetchDashboard,
    refetchInterval: 60_000,
  })

  const aging = data?.aging
  const agingItems = [
    { key: '① 未入单（待确认>24h）', value: aging?.confirmOver24h ?? 0 },
    { key: '② 备货超 48h', value: aging?.preparingOver48h ?? 0 },
  ]

  return (
    <div className='space-y-4 p-4 md:p-6'>
      <div>
        <h1 className='text-xl font-medium'>日清工作台</h1>
        <p className='text-sm text-muted-foreground'>
          日清两问优先处理；点卡片直达订单详情。数据每分钟自动刷新
        </p>
      </div>

      {/* 日清两问 */}
      <Card>
        <CardHeader className='pb-2'>
          <CardTitle className='text-sm'>日清两问（有数字就必须清掉）</CardTitle>
        </CardHeader>
        <CardContent className='flex flex-wrap gap-2'>
          {agingItems.map((a) => (
            <div
              key={a.key}
              className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm ${
                a.value > 0
                  ? 'border-destructive/50 bg-destructive/10 text-destructive'
                  : 'text-muted-foreground'
              }`}
            >
              <span>{a.key}</span>
              <span className='font-semibold'>{a.value}</span>
            </div>
          ))}
        </CardContent>
      </Card>

      {/* KPI */}
      <div className='grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8'>
        <KpiCard label='今日新单' value={data?.kpi.todayNewOrders ?? 0} />
        <KpiCard
          label='今日金额'
          value={`¥${(data?.kpi.todayReceived ?? 0).toFixed(0)}`}
        />
        <KpiCard label='今日款式数' value={data?.kpi.todayItems ?? 0} />
        <KpiCard label='今日发货' value={data?.kpi.todayShipments ?? 0} />
        <KpiCard label='待发货' value={data?.kpi.pendingShip ?? 0} />
        <KpiCard
          label='异常单'
          value={data?.kpi.exceptions ?? 0}
          danger={(data?.kpi.exceptions ?? 0) > 0}
        />
        <KpiCard label='待回访' value={data?.kpi.revisitDue ?? 0} />
        <KpiCard
          label='今日毛利'
          value={`¥${(data?.kpi.todayProfit ?? 0).toFixed(0)}`}
          hint='金额 − 成本 − 运费'
        />
      </div>

      {/* 待办三列 */}
      <div>
        <h2 className='mb-2 text-sm font-medium text-muted-foreground'>待办三列</h2>
        <div className='grid gap-3 md:grid-cols-4'>
          <TodoColumn title='待确认' items={data?.todos.pendingConfirm ?? []} />
          <TodoColumn
            title='备货中（待发货）'
            items={data?.todos.preparingTransit ?? []}
            tone='warn'
          />
          <TodoColumn
            title='异常 / 售后'
            items={data?.todos.exceptions ?? []}
            tone='danger'
          />
          <TodoColumn
            title='待回访'
            items={data?.todos.revisitDue ?? []}
            tone='warn'
          />
        </div>
      </div>

      {/* 趋势 */}
      <Card>
        <CardHeader className='pb-2'>
          <CardTitle className='text-sm'>近 30 日订单金额</CardTitle>
        </CardHeader>
        <CardContent style={{ height: 240 }}>
          <ResponsiveContainer width='100%' height='100%'>
            <BarChart data={data?.trend ?? []}>
              <CartesianGrid strokeDasharray='3 3' className='stroke-border' />
              <XAxis dataKey='date' fontSize={11} />
              <YAxis yAxisId='left' fontSize={11} />
              <YAxis yAxisId='right' orientation='right' fontSize={11} />
              <Tooltip />
              <Legend />
              <Bar yAxisId='left' dataKey='orders' name='订单量' fill='var(--color-primary, #5b5bd6)' radius={2} />
              <Bar yAxisId='right' dataKey='amount' name='金额（元）' fill='#22c55e' radius={2} />
            </BarChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>
    </div>
  )
}
