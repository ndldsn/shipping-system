import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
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
  createStall,
  deleteStall,
  fetchStalls,
  updateStall,
  type Stall,
} from '@/lib/api'

const emptyForm = { name: '', contact: '', phone: '', wechat: '', address: '', remark: '' }

export function StallsPage() {
  const qc = useQueryClient()
  const [q, setQ] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [editFor, setEditFor] = useState<Stall | null>(null)
  const [form, setForm] = useState(emptyForm)

  const { data } = useQuery({ queryKey: ['stalls', 'all'], queryFn: fetchStalls })

  const filtered = data?.filter(
    (s) =>
      !q ||
      s.name.includes(q) ||
      (s.contact ?? '').includes(q) ||
      (s.wechat ?? '').includes(q),
  )

  function openCreate() {
    setEditFor(null)
    setForm(emptyForm)
    setShowForm(true)
  }

  function openEdit(s: Stall) {
    setEditFor(s)
    setForm({
      name: s.name,
      contact: s.contact ?? '',
      phone: s.phone ?? '',
      wechat: s.wechat ?? '',
      address: s.address ?? '',
      remark: s.remark ?? '',
    })
    setShowForm(true)
  }

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = {
        name: form.name.trim(),
        contact: form.contact.trim() || undefined,
        phone: form.phone.trim() || undefined,
        wechat: form.wechat.trim() || undefined,
        address: form.address.trim() || undefined,
        remark: form.remark.trim() || undefined,
      }
      return editFor ? updateStall(editFor.id, payload) : createStall(payload)
    },
    onSuccess: () => {
      toast.success(editFor ? '档口已更新' : '档口已创建')
      setShowForm(false)
      qc.invalidateQueries({ queryKey: ['stalls'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const disableMutation = useMutation({
    mutationFn: (id: number) => deleteStall(id),
    onSuccess: () => {
      toast.success('已停用')
      qc.invalidateQueries({ queryKey: ['stalls'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  return (
    <div className='space-y-4 p-4 md:p-6'>
      <div className='flex items-center justify-between'>
        <div>
          <h1 className='text-xl font-medium'>档口管理</h1>
          <p className='text-sm text-muted-foreground'>供货档口与联系人，建单时按款式带出</p>
        </div>
        <Button onClick={openCreate}>新建档口</Button>
      </div>

      <Input
        className='w-56'
        placeholder='搜名称 / 联系人 / 微信'
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />

      <div className='rounded-md border'>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>名称</TableHead>
              <TableHead>联系人</TableHead>
              <TableHead>电话</TableHead>
              <TableHead>微信</TableHead>
              <TableHead>地址</TableHead>
              <TableHead>备注</TableHead>
              <TableHead className='w-28'>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered?.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} className='text-center text-muted-foreground'>
                  暂无档口
                </TableCell>
              </TableRow>
            )}
            {filtered?.map((s) => (
              <TableRow key={s.id}>
                <TableCell className='font-medium'>{s.name}</TableCell>
                <TableCell>{s.contact ?? '—'}</TableCell>
                <TableCell>{s.phone ?? '—'}</TableCell>
                <TableCell>{s.wechat ?? '—'}</TableCell>
                <TableCell className='max-w-40 truncate'>{s.address ?? '—'}</TableCell>
                <TableCell className='max-w-32 truncate'>{s.remark ?? '—'}</TableCell>
                <TableCell>
                  <div className='flex gap-1'>
                    <Button size='sm' variant='ghost' onClick={() => openEdit(s)}>编辑</Button>
                    <Button size='sm' variant='ghost' onClick={() => disableMutation.mutate(s.id)}>
                      停用
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <Dialog open={showForm} onOpenChange={setShowForm}>
        <DialogContent className='sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>{editFor ? `编辑 ${editFor.name}` : '新建档口'}</DialogTitle>
          </DialogHeader>
          <div className='grid gap-3'>
            <div className='grid grid-cols-1 md:grid-cols-2 gap-2'>
              <div className='grid gap-1.5'>
                <Label>名称 *</Label>
                <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </div>
              <div className='grid gap-1.5'>
                <Label>联系人</Label>
                <Input value={form.contact} onChange={(e) => setForm({ ...form, contact: e.target.value })} />
              </div>
            </div>
            <div className='grid grid-cols-1 md:grid-cols-2 gap-2'>
              <div className='grid gap-1.5'>
                <Label>电话</Label>
                <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </div>
              <div className='grid gap-1.5'>
                <Label>微信</Label>
                <Input value={form.wechat} onChange={(e) => setForm({ ...form, wechat: e.target.value })} />
              </div>
            </div>
            <div className='grid gap-1.5'>
              <Label>地址</Label>
              <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
            </div>
            <div className='grid gap-1.5'>
              <Label>备注</Label>
              <Input value={form.remark} onChange={(e) => setForm({ ...form, remark: e.target.value })} />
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
