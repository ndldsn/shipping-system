import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { ImportCsvButton } from '@/components/import-csv-button'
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
import {
  createProduct,
  deleteProduct,
  exportCsv,
  fetchBase,
  fetchProducts,
  fetchStalls,
  fetchStock,
  updateProduct,
  type CreateProductPayload,
  type Product,
} from '@/lib/api'
import { ComboInput } from '@/components/common/combo-input'
import { MultiSelectField } from './multi-select-field'

const STATUS_LABEL: Record<string, string> = {
  active: '在售',
  preorder: '预订',
  stopped: '已下架',
}

const emptyForm = {
  name: '',
  sourcePlace: '',
  category: '',
  material: '',
  searchKeys: '',
  costPrice: '',
  dropshipPrice: '',
  colorList: '',
  sizeList: '',
  stallId: '',
  remark: '',
}

/** 下拉 + 自定义：支持下拉选择全部候选项，也允许输入任意值 */
function ComboField({
  label,
  value,
  onChange,
  options,
  placeholder,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  options: string[]
  placeholder?: string
}) {
  return (
    <div className='grid gap-1.5'>
      <Label>{label}</Label>
      <ComboInput
        value={value}
        onValueChange={onChange}
        options={options}
        placeholder={placeholder}
      />
    </div>
  )
}

export function ProductsPage() {
  const qc = useQueryClient()
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [editFor, setEditFor] = useState<Product | null>(null)
  const [form, setForm] = useState(emptyForm)

  const { data } = useQuery({
    queryKey: ['products', q, status],
    queryFn: () => fetchProducts({ q: q || undefined, status: status || undefined }),
  })

  const { data: stalls } = useQuery({
    queryKey: ['stalls'],
    queryFn: fetchStalls,
    enabled: showForm,
  })
  const { data: stock } = useQuery({ queryKey: ['stock'], queryFn: fetchStock })

  const { data: baseCategories } = useQuery({
    queryKey: ['base', 'categories'],
    queryFn: () => fetchBase('categories'),
  })
  const { data: baseSources } = useQuery({
    queryKey: ['base', 'sourceplaces'],
    queryFn: () => fetchBase('sourceplaces'),
  })
  const { data: baseMaterials } = useQuery({
    queryKey: ['base', 'materials'],
    queryFn: () => fetchBase('materials'),
  })
  const { data: baseColors } = useQuery({
    queryKey: ['base', 'colors'],
    queryFn: () => fetchBase('colors'),
  })
  const { data: baseSizes } = useQuery({
    queryKey: ['base', 'sizes'],
    queryFn: () => fetchBase('sizes'),
  })

  const activeNames = (rows: Array<{ name: string; status?: string }> | undefined) =>
    (rows ?? []).filter((r) => r.status !== 'disabled' && r.status !== 'stopped').map((r) => r.name)

  function openCreate() {
    setEditFor(null)
    setForm(emptyForm)
    setShowForm(true)
  }

  function openEdit(p: Product) {
    setEditFor(p)
    setForm({
      name: p.name,
      sourcePlace: p.sourcePlace ?? '',
      category: p.category ?? '',
      material: p.material ?? '',
      searchKeys: p.searchKeys ?? '',
      costPrice: String(p.costPrice ?? ''),
      dropshipPrice: String(p.dropshipPrice ?? ''),
      colorList: p.colorList ?? '',
      sizeList: p.sizeList ?? '',
      stallId: p.stallId ? String(p.stallId) : '',
      remark: p.remark ?? '',
    })
    setShowForm(true)
  }

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload: CreateProductPayload = {
        name: form.name.trim(),
        sourcePlace: form.sourcePlace.trim() || undefined,
        category: form.category.trim() || undefined,
        material: form.material.trim() || undefined,
        searchKeys: form.searchKeys.trim() || undefined,
        costPrice: form.costPrice ? Number(form.costPrice) : 0,
        dropshipPrice: form.dropshipPrice ? Number(form.dropshipPrice) : 0,
        colorList: form.colorList.trim() || undefined,
        sizeList: form.sizeList.trim() || undefined,
        stallId: form.stallId ? Number(form.stallId) : undefined,
        remark: form.remark.trim() || undefined,
      }
      return editFor ? updateProduct(editFor.id, payload) : createProduct(payload)
    },
    onSuccess: () => {
      toast.success(editFor ? '商品已更新' : '商品已创建')
      setShowForm(false)
      qc.invalidateQueries({ queryKey: ['products'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const stopMutation = useMutation({
    mutationFn: ({ id, status }: { id: number; status: string }) =>
      updateProduct(id, { status }),
    onSuccess: (_data, vars) => {
      toast.success(vars.status === 'stopped' ? '已下架' : '已上架')
      qc.invalidateQueries({ queryKey: ['products'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const delMutation = useMutation({
    mutationFn: (id: number) => deleteProduct(id),
    onSuccess: () => {
      toast.success('已删除')
      qc.invalidateQueries({ queryKey: ['products'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  return (
    <div className='space-y-4 p-4 md:p-6'>
      <div className='flex items-center justify-between'>
        <div>
          <h1 className='text-xl font-medium'>商品款式</h1>
          <p className='text-sm text-muted-foreground'>
            仅唯一款名建档；建单可带出代发价、色码、主供档口
          </p>
        </div>
        <div className='flex items-center gap-2'>
          <ImportCsvButton
            kind='products'
            onImported={() => {
              qc.invalidateQueries({ queryKey: ['products'] })
              qc.invalidateQueries({ queryKey: ['base'] })
            }}
          />
          <Button variant='outline' size='sm' onClick={() => exportCsv('products')}>
            导出 CSV
          </Button>
          <Button onClick={openCreate}>新建商品</Button>
        </div>
      </div>

      <Card>
        <CardHeader className='pb-2'>
          <CardTitle className='text-sm'>
            库存两桶（按订单自动派生）
            <span className='ml-2 font-normal text-muted-foreground'>
              备货中 {stock?.totals.onOrder ?? 0} · 待发{' '}
              {stock?.totals.ready ?? 0}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {!stock?.items.length ? (
            <p className='py-3 text-sm text-muted-foreground'>
              当前没有待发货的货。确认订单后计入「备货中」，发出后扣减。
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>款名</TableHead>
                  <TableHead>备货中（待发货）</TableHead>
                  <TableHead>待发（历史质检通过）</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {stock.items.map((s) => (
                  <TableRow key={s.productName}>
                    <TableCell className='font-medium'>{s.productName}</TableCell>
                    <TableCell>{s.onOrder || '—'}</TableCell>
                    <TableCell>{s.ready || '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <div className='flex flex-wrap items-center gap-2'>
        <Input
          className='w-56'
          placeholder='搜款名 / 货源地 / 材质 / 别名'
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <Select value={status || 'all'} onValueChange={(v) => setStatus(v === 'all' ? '' : v)}>
          <SelectTrigger className='w-32'>
            <SelectValue placeholder='状态' />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value='all'>全部状态</SelectItem>
            <SelectItem value='active'>在售</SelectItem>
            <SelectItem value='preorder'>预订</SelectItem>
            <SelectItem value='stopped'>已下架</SelectItem>
          </SelectContent>
        </Select>
        <Button variant='ghost' onClick={() => { setQ(''); setStatus('') }}>重置</Button>
      </div>

      <div className='rounded-md border'>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>款名</TableHead>
              <TableHead>货源地</TableHead>
              <TableHead>分类</TableHead>
              <TableHead>材质</TableHead>
              <TableHead>档口价</TableHead>
              <TableHead>代发价</TableHead>
              <TableHead>颜色</TableHead>
              <TableHead>尺码</TableHead>
              <TableHead>主供档口</TableHead>
              <TableHead>状态</TableHead>
              <TableHead className='w-28'>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data?.items.length === 0 && (
              <TableRow>
                <TableCell colSpan={11} className='text-center text-muted-foreground'>
                  暂无商品，点「新建商品」建档
                </TableCell>
              </TableRow>
            )}
            {data?.items.map((p) => (
              <TableRow key={p.id}>
                <TableCell className='font-medium'>{p.name}</TableCell>
                <TableCell>{p.sourcePlace ?? '—'}</TableCell>
                <TableCell>{p.category ?? '—'}</TableCell>
                <TableCell>{p.material ?? '—'}</TableCell>
                <TableCell>¥{p.costPrice.toFixed(2)}</TableCell>
                <TableCell>¥{p.dropshipPrice.toFixed(2)}</TableCell>
                <TableCell className='max-w-28 truncate'>{p.colorList ?? '—'}</TableCell>
                <TableCell className='max-w-24 truncate'>{p.sizeList ?? '—'}</TableCell>
                <TableCell>{p.stall?.name ?? '—'}</TableCell>
                <TableCell>
                  <Badge variant={p.status === 'active' ? 'default' : 'secondary'}>
                    {STATUS_LABEL[p.status] ?? p.status}
                  </Badge>
                </TableCell>
                <TableCell>
                  <div className='flex gap-1'>
                    <Button size='sm' variant='ghost' onClick={() => openEdit(p)}>编辑</Button>
                    {p.status !== 'stopped' ? (
                      <Button
                        size='sm'
                        variant='ghost'
                        onClick={() => stopMutation.mutate({ id: p.id, status: 'stopped' })}
                      >
                        下架
                      </Button>
                    ) : (
                      <Button
                        size='sm'
                        variant='ghost'
                        onClick={() => stopMutation.mutate({ id: p.id, status: 'active' })}
                      >
                        上架
                      </Button>
                    )}
                    <Button
                      size='sm'
                      variant='ghost'
                      className='text-destructive'
                      onClick={() => {
                        if (window.confirm(`确定删除商品「${p.name}」？删除后不可恢复`)) {
                          delMutation.mutate(p.id)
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
            <DialogTitle>{editFor ? `编辑 ${editFor.name}` : '新建商品'}</DialogTitle>
          </DialogHeader>
          <div className='grid gap-3'>
            <div className='grid gap-1.5'>
              <Label>款名 *（唯一）</Label>
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder='落肩针织开衫'
              />
            </div>
            <div className='grid grid-cols-1 md:grid-cols-3 gap-2'>
              <ComboField
                label='货源地'
                value={form.sourcePlace}
                onChange={(v) => setForm({ ...form, sourcePlace: v })}
                options={activeNames(baseSources)}
                placeholder='可输入自定义'
              />
              <ComboField
                label='分类'
                value={form.category}
                onChange={(v) => setForm({ ...form, category: v })}
                options={activeNames(baseCategories)}
                placeholder='衣服 / 裤子'
              />
              <ComboField
                label='材质'
                value={form.material}
                onChange={(v) => setForm({ ...form, material: v })}
                options={activeNames(baseMaterials)}
                placeholder='山羊绒'
              />
            </div>
            <div className='grid gap-1.5'>
              <Label>搜索别名（英文缩写，逗号分隔）</Label>
              <Input
                value={form.searchKeys}
                onChange={(e) => setForm({ ...form, searchKeys: e.target.value })}
                placeholder='ssr,cashmere'
              />
            </div>
            <div className='grid grid-cols-1 md:grid-cols-2 gap-2'>
              <div className='grid gap-1.5'>
                <Label>档口价（成本）</Label>
                <Input
                  type='number'
                  min={0}
                  step='0.01'
                  value={form.costPrice}
                  onChange={(e) => setForm({ ...form, costPrice: e.target.value })}
                />
              </div>
              <div className='grid gap-1.5'>
                <Label>代发价 *</Label>
                <Input
                  type='number'
                  min={0}
                  step='0.01'
                  value={form.dropshipPrice}
                  onChange={(e) => setForm({ ...form, dropshipPrice: e.target.value })}
                />
              </div>
            </div>
            <div className='grid grid-cols-1 md:grid-cols-2 gap-3'>
              <MultiSelectField
                label='颜色（本款专属）'
                value={form.colorList}
                onChange={(v) => setForm({ ...form, colorList: v })}
                options={activeNames(baseColors)}
                placeholder='输入独特颜色，逗号分隔可批量添加'
              />
              <MultiSelectField
                label='尺码（本款专属）'
                value={form.sizeList}
                onChange={(v) => setForm({ ...form, sizeList: v })}
                options={activeNames(baseSizes)}
                placeholder='输入独特尺码，逗号分隔可批量添加'
              />
            </div>
            <div className='grid gap-1.5'>
              <Label>主供档口</Label>
              <Select
                value={form.stallId || 'none'}
                onValueChange={(v) => setForm({ ...form, stallId: v === 'none' ? '' : v })}
              >
                <SelectTrigger>
                  <SelectValue placeholder='不指定' />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='none'>不指定</SelectItem>
                  {stalls?.map((s) => (
                    <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className='grid gap-1.5'>
              <Label>备注</Label>
              <Input
                value={form.remark}
                onChange={(e) => setForm({ ...form, remark: e.target.value })}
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
