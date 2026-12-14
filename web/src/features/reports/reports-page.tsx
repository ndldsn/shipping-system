import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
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
import { fetchReportsSummary } from '@/lib/api'

const DAY_OPTIONS = [7, 30, 90]

export function ReportsPage() {
  const [days, setDays] = useState(30)
  const { data } = useQuery({
    queryKey: ['reports-summary', days],
    queryFn: () => fetchReportsSummary(days),
  })

  return (
    <div className='space-y-4 p-4 md:p-6'>
      <div className='flex items-center justify-between'>
        <div>
          <h1 className='text-xl font-medium'>统计分析</h1>
          <p className='text-sm text-muted-foreground'>
            订单 / 资金 / 热销 / 档口 · 毛利 = 金额 − 成本 − 运费 − 退款
          </p>
        </div>
        <div className='flex gap-1'>
          {DAY_OPTIONS.map((d) => (
            <Button
              key={d}
              size='sm'
              variant={days === d ? 'default' : 'outline'}
              onClick={() => setDays(d)}
            >
              近 {d} 日
            </Button>
          ))}
        </div>
      </div>

      {/* 资金 KPI */}
      <div className='grid grid-cols-2 gap-3 md:grid-cols-5'>
        {[
          { label: '成交单量', value: data?.orders.total ?? 0, sub: `取消 ${data?.orders.cancelled ?? 0}` },
          { label: '金额', value: `¥${(data?.funds.received ?? 0).toFixed(0)}`, sub: `${data?.funds.paymentCount ?? 0} 单` },
          { label: '成本', value: `¥${(data?.funds.cost ?? 0).toFixed(0)}`, sub: `${data?.funds.reportCount ?? 0} 单` },
          { label: '退款额', value: `¥${(data?.funds.refund ?? 0).toFixed(0)}`, sub: `${data?.funds.refundCount ?? 0} 单` },
          { label: '毛利', value: `¥${(data?.funds.profit ?? 0).toFixed(0)}`, sub: `运费 ¥${(data?.funds.freight ?? 0).toFixed(0)}` },
        ].map((k) => (
          <Card key={k.label}>
            <CardContent className='pt-4 pb-3'>
              <div className='text-xs text-muted-foreground'>{k.label}</div>
              <div className='text-2xl font-semibold'>{k.value}</div>
              <div className='mt-0.5 text-xs text-muted-foreground'>{k.sub}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className='grid gap-4'>
        {/* 订单状态分布 */}
        <Card>
          <CardHeader className='pb-2'>
            <CardTitle className='text-sm'>订单状态分布</CardTitle>
          </CardHeader>
          <CardContent>
            <div className='flex flex-wrap gap-2'>
              {data?.orders.byStatus.map((s) => (
                <div key={s.status} className='flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-sm'>
                  <span className='text-muted-foreground'>{s.label}</span>
                  <span className='font-semibold'>{s.count}</span>
                </div>
              ))}
              {!data?.orders.byStatus.length && (
                <span className='text-sm text-muted-foreground'>近 {days} 日无订单</span>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 热销 TOP */}
      <Card>
        <CardHeader className='pb-2'>
          <CardTitle className='text-sm'>热销款 TOP10（按销售额）</CardTitle>
        </CardHeader>
        <CardContent>
          {data?.topProducts.length ? (
            <>
              <ResponsiveContainer width='100%' height={240}>
                <BarChart data={data.topProducts} margin={{ top: 8, right: 8, bottom: 8, left: 0 }}>
                  <CartesianGrid strokeDasharray='3 3' className='stroke-border' />
                  <XAxis
                    dataKey='productName'
                    fontSize={10}
                    interval={0}
                    angle={-30}
                    textAnchor='end'
                    height={56}
                    tick={{ fill: 'currentColor' }}
                  />
                  <YAxis fontSize={11} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey='amount' name='销售额' fill='var(--color-primary, #5b5bd6)' radius={2} />
                </BarChart>
              </ResponsiveContainer>
              <Table className='mt-4'>
                <TableHeader>
                  <TableRow>
                    <TableHead>款号</TableHead>
                    <TableHead>单数</TableHead>
                    <TableHead>件数</TableHead>
                    <TableHead>销售额</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.topProducts.map((p) => (
                    <TableRow key={p.productName}>
                      <TableCell className='font-medium'>{p.productName}</TableCell>
                      <TableCell>{p.orders}</TableCell>
                      <TableCell>{p.quantity}</TableCell>
                      <TableCell>¥{p.amount.toFixed(2)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </>
          ) : (
            <div className='py-8 text-center text-sm text-muted-foreground'>近 {days} 日无数据</div>
          )}
        </CardContent>
      </Card>

      {/* 档口 */}
      <Card>
        <CardHeader className='pb-2'>
          <CardTitle className='text-sm'>档口供货</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>档口</TableHead>
                <TableHead>款数</TableHead>
                <TableHead>件数</TableHead>
                <TableHead>采购额</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data?.stalls.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className='text-center text-muted-foreground'>
                    近 {days} 日无供货数据
                  </TableCell>
                </TableRow>
              )}
              {data?.stalls.map((s) => (
                <TableRow key={s.stallName}>
                  <TableCell className='font-medium'>{s.stallName}</TableCell>
                  <TableCell>{s.reports}</TableCell>
                  <TableCell>{s.quantity}</TableCell>
                  <TableCell>¥{s.cost.toFixed(2)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  )
}
