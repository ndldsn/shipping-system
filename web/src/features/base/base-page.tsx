import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { RestoreDbButton } from '@/components/restore-db-button'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  createBase,
  deleteBase,
  downloadBackup,
  fetchBase,
  updateBase,
  type BaseItem,
} from '@/lib/api'

const KINDS = [
  { key: 'categories', label: '分类', withHex: false, withCode: false, namePlaceholder: '衣服 / 裤子' },
  { key: 'sourceplaces', label: '货源地', withHex: false, withCode: false, namePlaceholder: '广州十三行' },
  { key: 'materials', label: '材质', withHex: false, withCode: true, namePlaceholder: '山羊绒' },
  { key: 'colors', label: '颜色', withHex: true, withCode: true, namePlaceholder: '黑' },
  { key: 'sizes', label: '尺码', withHex: false, withCode: false, namePlaceholder: 'M' },
  { key: 'express', label: '快递公司', withHex: false, withCode: true, namePlaceholder: '顺丰' },
] as const

type KindKey = (typeof KINDS)[number]['key']

export function BaseDataPage() {
  const qc = useQueryClient()
  const [kind, setKind] = useState<KindKey>('categories')
  const [showForm, setShowForm] = useState(false)
  const [editFor, setEditFor] = useState<BaseItem | null>(null)
  const [form, setForm] = useState({ name: '', code: '', hex: '', sort: '' })

  const meta = KINDS.find((k) => k.key === kind)!

  const { data } = useQuery({
    queryKey: ['base', kind],
    queryFn: () => fetchBase(kind),
  })

  function openCreate() {
    setEditFor(null)
    setForm({ name: '', code: '', hex: '', sort: '' })
    setShowForm(true)
  }

  function openEdit(item: BaseItem) {
    setEditFor(item)
    setForm({
      name: item.name,
      code: item.code ?? '',
      hex: item.hex ?? '',
      sort: String(item.sort ?? 0),
    })
    setShowForm(true)
  }

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = {
        name: form.name.trim(),
        code: form.code.trim() || undefined,
        hex: form.hex.trim() || undefined,
        sort: form.sort ? Number(form.sort) : 0,
      }
      return editFor ? updateBase(kind, editFor.id, payload) : createBase(kind, payload)
    },
    onSuccess: () => {
      toast.success(editFor ? '已更新' : '已添加')
      setShowForm(false)
      qc.invalidateQueries({ queryKey: ['base'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const delMutation = useMutation({
    mutationFn: (id: number) => deleteBase(kind, id),
    onSuccess: () => {
      toast.success('已删除')
      qc.invalidateQueries({ queryKey: ['base'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const toggleStatusMutation = useMutation({
    mutationFn: ({ id, status }: { id: number; status: string }) =>
      updateBase(kind, id, { status }),
    onSuccess: (_data, vars) => {
      toast.success(vars.status === 'active' ? '已恢复启用' : '已停用')
      qc.invalidateQueries({ queryKey: ['base'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  return (
    <div className='space-y-4 p-4 md:p-6'>
      <div className='flex items-center justify-between'>
        <div>
          <h1 className='text-xl font-medium'>基础数据</h1>
          <p className='text-sm text-muted-foreground'>
            分类 / 颜色 / 尺码 / 快递 · 停用不删除，单据上仍留快照
          </p>
        </div>
        <div className='flex items-center gap-2'>
          <Button
            variant='outline'
            size='sm'
            onClick={async () => {
              const loading = toast.loading('正在备份数据库…')
              try {
                await downloadBackup()
                toast.success('数据库备份已开始下载', { id: loading })
              } catch (e) {
                toast.error(e instanceof Error ? e.message : '备份失败', {
                  id: loading,
                })
              }
            }}
          >
            备份数据库
          </Button>
          <RestoreDbButton />
          <Button onClick={openCreate}>添加{meta.label}</Button>
        </div>
      </div>

      <Tabs value={kind} onValueChange={(v) => setKind(v as KindKey)}>
        <TabsList>
          {KINDS.map((k) => (
            <TabsTrigger key={k.key} value={k.key}>{k.label}</TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <div className='rounded-md border'>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>名称</TableHead>
              {meta.withCode && <TableHead>编码</TableHead>}
              {meta.withHex && <TableHead>色值</TableHead>}
              <TableHead>排序</TableHead>
              <TableHead>状态</TableHead>
              <TableHead className='w-28'>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data?.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className='text-center text-muted-foreground'>
                  暂无数据
                </TableCell>
              </TableRow>
            )}
            {data?.map((item) => (
              <TableRow key={item.id}>
                <TableCell className='font-medium'>
                  {meta.withHex && item.hex && (
                    <span
                      className='mr-2 inline-block h-3 w-3 rounded-full border align-middle'
                      style={{ background: item.hex }}
                    />
                  )}
                  {item.name}
                </TableCell>
                {meta.withCode && <TableCell>{item.code ?? '—'}</TableCell>}
                {meta.withHex && <TableCell>{item.hex ?? '—'}</TableCell>}
                <TableCell>{item.sort}</TableCell>
                <TableCell>
                  {item.status === 'active' ? '正常' : '停用'}
                </TableCell>
                <TableCell>
                  <div className='flex gap-1'>
                    <Button size='sm' variant='ghost' onClick={() => openEdit(item)}>编辑</Button>
                    {item.status === 'active' ? (
                      <Button
                        size='sm'
                        variant='ghost'
                        onClick={() => toggleStatusMutation.mutate({ id: item.id, status: 'disabled' })}
                      >
                        停用
                      </Button>
                    ) : (
                      <Button
                        size='sm'
                        variant='ghost'
                        onClick={() => toggleStatusMutation.mutate({ id: item.id, status: 'active' })}
                      >
                        恢复启用
                      </Button>
                    )}
                    <Button
                      size='sm'
                      variant='ghost'
                      className='text-destructive'
                      onClick={() => {
                        if (window.confirm(`确定删除「${item.name}」？删除后不可恢复`)) {
                          delMutation.mutate(item.id)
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
        <DialogContent className='sm:max-w-sm'>
          <DialogHeader>
            <DialogTitle>
              {editFor ? `编辑 ${editFor.name}` : `添加${meta.label}`}
            </DialogTitle>
          </DialogHeader>
          <div className='grid gap-3'>
            <div className='grid gap-1.5'>
              <Label>名称 *</Label>
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder={meta.namePlaceholder}
              />
            </div>
            {meta.withCode && (
              <div className='grid gap-1.5'>
                <Label>编码</Label>
                <Input
                  value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.target.value })}
                  placeholder='SF / BLACK'
                />
              </div>
            )}
            {meta.withHex && (
              <div className='grid gap-1.5'>
                <Label>色值</Label>
                <Input
                  value={form.hex}
                  onChange={(e) => setForm({ ...form, hex: e.target.value })}
                  placeholder='#000000'
                />
              </div>
            )}
            <div className='grid gap-1.5'>
              <Label>排序</Label>
              <Input
                type='number'
                min={0}
                value={form.sort}
                onChange={(e) => setForm({ ...form, sort: e.target.value })}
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
