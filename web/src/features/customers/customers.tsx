import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { toast } from 'sonner'
import { ImportCsvButton } from '@/components/import-csv-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  createCustomer,
  deleteCustomer,
  exportCsv,
  fetchCustomers,
  updateCustomer,
  type CreateCustomerPayload,
  type Customer,
} from '@/lib/api'

const emptyForm = {
  name: '',
  wechat: '',
  phone: '',
  province: '',
  city: '',
  district: '',
  address: '',
  remark: '',
}

function fullAddress(c: {
  province?: string | null
  city?: string | null
  district?: string | null
  address?: string | null
}) {
  const parts = [c.province, c.city, c.district, c.address].filter(Boolean)
  return parts.length ? parts.join('') : '—'
}

export function CustomersPage() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [q, setQ] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [editFor, setEditFor] = useState<Customer | null>(null)
  const [form, setForm] = useState(emptyForm)

  const { data } = useQuery({
    queryKey: ['customers', q],
    queryFn: () => fetchCustomers({ q: q || undefined }),
  })

  function openCreate() {
    setEditFor(null)
    setForm(emptyForm)
    setShowForm(true)
  }

  function openEdit(c: Customer) {
    setEditFor(c)
    setForm({
      name: c.name,
      wechat: c.wechat ?? '',
      phone: c.phone ?? '',
      province: c.province ?? '',
      city: c.city ?? '',
      district: c.district ?? '',
      address: c.address ?? '',
      remark: c.remark ?? '',
    })
    setShowForm(true)
  }

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload: CreateCustomerPayload = {
        name: form.name.trim(),
        wechat: form.wechat.trim() || undefined,
        phone: form.phone.trim() || undefined,
        province: form.province.trim() || undefined,
        city: form.city.trim() || undefined,
        district: form.district.trim() || undefined,
        address: form.address.trim() || undefined,
        remark: form.remark.trim() || undefined,
      }
      return editFor ? updateCustomer(editFor.id, payload) : createCustomer(payload)
    },
    onSuccess: () => {
      toast.success(editFor ? '客户已更新' : '客户已创建')
      setShowForm(false)
      qc.invalidateQueries({ queryKey: ['customers'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const disableMutation = useMutation({
    mutationFn: (id: number) => deleteCustomer(id),
    onSuccess: () => {
      toast.success('已删除')
      qc.invalidateQueries({ queryKey: ['customers'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  return (
    <div className='space-y-4 p-4 md:p-6'>
      <div className='flex items-center justify-between'>
        <div>
          <h1 className='text-xl font-medium'>客户管理</h1>
          <p className='text-sm text-muted-foreground'>
            地址簿：建单带出后仍需与客户核对一次
          </p>
        </div>
        <div className='flex items-center gap-2'>
          <ImportCsvButton
            kind='customers'
            onImported={() => qc.invalidateQueries({ queryKey: ['customers'] })}
          />
          <Button variant='outline' size='sm' onClick={() => exportCsv('customers')}>
            导出 CSV
          </Button>
          <Button onClick={openCreate}>新建客户</Button>
        </div>
      </div>

      <div className='flex flex-wrap items-center gap-2'>
        <Input
          className='w-56'
          placeholder='搜姓名 / 微信 / 手机 / 城市'
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <Button variant='ghost' onClick={() => setQ('')}>重置</Button>
      </div>

      <div className='rounded-md border'>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>姓名</TableHead>
              <TableHead>微信</TableHead>
              <TableHead>手机</TableHead>
              <TableHead>默认地址</TableHead>
              <TableHead>订单数</TableHead>
              <TableHead>备注</TableHead>
              <TableHead>状态</TableHead>
              <TableHead className='w-36'>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data?.items.length === 0 && (
              <TableRow>
                <TableCell colSpan={8} className='text-center text-muted-foreground'>
                  暂无客户，点「新建客户」建档
                </TableCell>
              </TableRow>
            )}
            {data?.items.map((c) => (
              <TableRow key={c.id}>
                <TableCell className='font-medium'>{c.name}</TableCell>
                <TableCell>{c.wechat ?? '—'}</TableCell>
                <TableCell>{c.phone ?? '—'}</TableCell>
                <TableCell className='max-w-64 truncate'>{fullAddress(c)}</TableCell>
                <TableCell>{c._count?.orders ?? 0}</TableCell>
                <TableCell className='max-w-32 truncate'>{c.remark ?? '—'}</TableCell>
                <TableCell>
                  <Badge variant={c.status === 'active' ? 'default' : 'secondary'}>
                    {c.status === 'active' ? '正常' : '停用'}
                  </Badge>
                </TableCell>
                <TableCell>
                  <div className='flex gap-1'>
                    <Button size='sm' variant='ghost' onClick={() => openEdit(c)}>编辑</Button>
                    <Button
                      size='sm'
                      variant='ghost'
                      onClick={() =>
                        navigate({
                          to: '/orders',
                          search: { q: c.wechat || c.name },
                        })
                      }
                    >
                      查订单
                    </Button>
                    <Button
                      size='sm'
                      variant='ghost'
                      className='text-destructive'
                      onClick={() => {
                        if (window.confirm(`确定删除客户「${c.name}」？删除后不可恢复`)) {
                          disableMutation.mutate(c.id)
                        }
                      }}
                    >
                      删除
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <Dialog open={showForm} onOpenChange={setShowForm}>
        <DialogContent className='max-h-[85vh] overflow-y-auto sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>{editFor ? `编辑 ${editFor.name}` : '新建客户'}</DialogTitle>
          </DialogHeader>
          <div className='grid gap-3'>
            <div className='grid grid-cols-1 md:grid-cols-2 gap-2'>
              <div className='grid gap-1.5'>
                <Label>姓名 *</Label>
                <Input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </div>
              <div className='grid gap-1.5'>
                <Label>微信昵称</Label>
                <Input
                  value={form.wechat}
                  onChange={(e) => setForm({ ...form, wechat: e.target.value })}
                />
              </div>
            </div>
            <div className='grid gap-1.5'>
              <Label>手机</Label>
              <Input
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder='13800000000'
              />
            </div>
            <div className='grid grid-cols-1 md:grid-cols-3 gap-2'>
              <div className='grid gap-1.5'>
                <Label>省</Label>
                <Input
                  value={form.province}
                  onChange={(e) => setForm({ ...form, province: e.target.value })}
                />
              </div>
              <div className='grid gap-1.5'>
                <Label>市</Label>
                <Input
                  value={form.city}
                  onChange={(e) => setForm({ ...form, city: e.target.value })}
                />
              </div>
              <div className='grid gap-1.5'>
                <Label>区</Label>
                <Input
                  value={form.district}
                  onChange={(e) => setForm({ ...form, district: e.target.value })}
                />
              </div>
            </div>
            <div className='grid gap-1.5'>
              <Label>详细地址</Label>
              <Input
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
              />
            </div>
            <div className='grid gap-1.5'>
              <Label>备注</Label>
              <Input
                value={form.remark}
                onChange={(e) => setForm({ ...form, remark: e.target.value })}
                placeholder='如：小王-杭州'
              />
            </div>
            <div className='flex gap-2 pt-1'>
              <Button
                onClick={() => saveMutation.mutate()}
                disabled={!form.name.trim() || saveMutation.isPending}
              >
                {saveMutation.isPending ? '保存中…' : '保存'}
              </Button>
              <Button variant='ghost' onClick={() => setShowForm(false)}>取消</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
