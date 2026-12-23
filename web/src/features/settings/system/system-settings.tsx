import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { fetchSettings, updateSettings, type SystemSettings } from '@/lib/api'

export function SystemSettingsPage() {
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ['settings'], queryFn: fetchSettings })
  const [form, setForm] = useState<SystemSettings | null>(null)
  const current = form ?? data ?? null

  const saveMutation = useMutation({
    mutationFn: () => updateSettings(current!),
    onSuccess: () => {
      toast.success('系统参数已保存')
      setForm(null)
      qc.invalidateQueries({ queryKey: ['settings'] })
      qc.invalidateQueries({ queryKey: ['shipments'] })
      qc.invalidateQueries({ queryKey: ['dashboard'] })
      qc.invalidateQueries({ queryKey: ['reports-summary'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  if (!current) return <div className='p-6 text-sm text-muted-foreground'>加载中…</div>

  return (
    <div className='space-y-4 p-4 md:p-6'>
      <div>
        <h1 className='text-xl font-medium'>系统参数</h1>
        <p className='text-sm text-muted-foreground'>
          单号前缀、物流停滞阈值、回访提醒 · 修改后即时生效
        </p>
      </div>

      <Card>
        <CardHeader className='pb-2'>
          <CardTitle className='text-sm'>单号前缀</CardTitle>
        </CardHeader>
        <CardContent className='grid gap-4 sm:grid-cols-3'>
          <div className='grid gap-1.5'>
            <Label>销售订单</Label>
            <Input
              value={current.prefixOrder}
              maxLength={8}
              onChange={(e) => setForm({ ...current, prefixOrder: e.target.value.toUpperCase() })}
            />
            <p className='text-xs text-muted-foreground'>示例：{current.prefixOrder}26121301</p>
          </div>
          <div className='grid gap-1.5'>
            <Label>售后单</Label>
            <Input
              value={current.prefixAftersale}
              maxLength={8}
              onChange={(e) => setForm({ ...current, prefixAftersale: e.target.value.toUpperCase() })}
            />
            <p className='text-xs text-muted-foreground'>示例：{current.prefixAftersale}26121301</p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className='pb-2'>
          <CardTitle className='text-sm'>提醒阈值</CardTitle>
        </CardHeader>
        <CardContent className='grid gap-4 sm:grid-cols-2'>
          <div className='grid gap-1.5'>
            <Label>物流停滞阈值（小时）</Label>
            <Input
              type='number'
              min={1}
              value={current.stallThresholdHours}
              onChange={(e) =>
                setForm({
                  ...current,
                  stallThresholdHours: Math.max(1, Number(e.target.value) || 1),
                })
              }
            />
            <p className='text-xs text-muted-foreground'>
              已发货超过该小时数仍未签收，发货页标红
            </p>
          </div>
          <div className='grid gap-1.5'>
            <Label>签收后回访提醒（天）</Label>
            <Input
              type='number'
              min={1}
              value={current.revisitDays}
              onChange={(e) => setForm({ ...current, revisitDays: Number(e.target.value) || 1 })}
            />
            <p className='text-xs text-muted-foreground'>发货 N 天后提示做售后回访</p>
          </div>
        </CardContent>
      </Card>

      <div className='flex gap-2'>
        <Button onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending}>
          {saveMutation.isPending ? '保存中…' : '保存设置'}
        </Button>
        <Button variant='ghost' onClick={() => data && setForm(data)}>
          还原
        </Button>
      </div>
    </div>
  )
}
