import { Fragment, useState, type FormEvent } from 'react'
import { format } from 'date-fns'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ChevronDown,
  ChevronRight,
  Copy,
  MapPin,
  Package,
  Pencil,
  Plus,
  Store,
  Trash2,
  Check,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import {
  createPickupRecord,
  createPickupRecordsBatch,
  deletePickupRecord,
  deletePickupRecordsBatch,
  fetchPickupRecords,
  fetchProducts,
  fetchStalls,
  markPickupRecord,
  markPickupRecordQty,
  markPickupRecordsBatch,
  updatePickupRecord,
  type PickupRecord,
  type Product,
  type Stall,
} from '@/lib/api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  DateRangeFilter,
  formatRangeLabel,
  usePresetRanges,
  type DayRange,
} from '@/components/common/date-range-filter'

const fmtTime = (iso: string) => format(new Date(iso), 'yyyy-MM-dd HH:mm')

/** 单张款式卡片填了多件数量时最多展开多少件（防止一次录入过多） */
const MAX_EXPAND_PIECES = 100
/** 后端批量新建接口单次上限（CreatePickupRecordsBatchDto） */
const BATCH_CREATE_SIZE = 100
/** 自提记录按「档口+地址」分组展示，每页最多显示多少组 */
const GROUPS_PER_PAGE = 8

/** 逗号分隔的选项串 → 数组（去空、去重） */
const splitOptions = (v: string | null | undefined) =>
  Array.from(
    new Set(
      (v ?? '')
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  )

/** 表单里的单个款式草稿 */
interface StyleDraft {
  key: string
  /** 从商品款式导入时的商品 id（手工填写时为 null） */
  productId: number | null
  style: string
  color: string
  size: string
  quantity: string
  remark: string
  /** 商品款式带出的可选颜色 / 尺码，供快捷点选 */
  colorOptions: string[]
  sizeOptions: string[]
}

let draftSeq = 0
const emptyDraft = (): StyleDraft => ({
  key: `d${++draftSeq}`,
  productId: null,
  style: '',
  color: '',
  size: '',
  quantity: '',
  remark: '',
  colorOptions: [],
  sizeOptions: [],
})

/**
 * 一张卡片最终生成几条记录：
 * 数量 > 1 时按件展开为多条独立记录（不再按件维护部分已提），每件可单独勾选已提；
 * 数量为 1 或未填时仍是原样一条。
 */
const pieceCount = (d: StyleDraft) => {
  const q = Math.floor(Number(d.quantity.trim()))
  return d.quantity.trim() !== '' && Number.isFinite(q) && q > 1 ? q : 1
}

export function PickupPage() {
  const qc = useQueryClient()
  const presets = usePresetRanges()
  const [range, setRange] = useState<DayRange | null>(
    presets.find((p) => p.key === 'today')?.range ?? null
  )

  // 整批共享的档口 / 地址（一次去同一档口提多个款）
  const [stall, setStall] = useState('')
  const [stallId, setStallId] = useState<number | null>(null)
  const [address, setAddress] = useState('')
  const [address2, setAddress2] = useState('')
  const [stallPickerOpen, setStallPickerOpen] = useState(false)

  // 多个款式卡片
  const [drafts, setDrafts] = useState<StyleDraft[]>([emptyDraft()])

  // 记录列表里按档口分组展开的 key
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set())
  // 历史遗留的多件记录（未拆成单件）按件展开
  const [openPieces, setOpenPieces] = useState<Set<number>>(new Set())
  const [groupPage, setGroupPage] = useState(1)

  // 行内二次确认删除（单条按记录 id，整组按组 key）
  const [confirmDel, setConfirmDel] = useState<number | null>(null)
  const [confirmDelGroup, setConfirmDelGroup] = useState<string | null>(null)

  const { data, isLoading, isFetching } = useQuery({
    queryKey: ['pickup-records', range?.from, range?.to],
    queryFn: () =>
      fetchPickupRecords({ dateFrom: range?.from, dateTo: range?.to }),
  })
  const records = data ?? []

  // 档口管理里的档口（用于快速导入档口名 + 地址）
  const { data: stalls } = useQuery({
    queryKey: ['stalls'],
    queryFn: fetchStalls,
  })

  /** 选中档口：填入档口名，并带出其地址（不覆盖已填的地址2） */
  function handlePickStall(s: Stall) {
    setStall(s.name)
    setStallId(s.id)
    if (s.address) setAddress(s.address)
    setStallPickerOpen(false)
    toast.success(`已导入档口「${s.name}」${s.address ? '及地址' : ''}`)
  }

  /**
   * 手工输入档口名时，若与档口管理里的名称完全一致且地址为空，
   * 自动补上该档口的地址——省一次点下拉。
   * 同时同步 stallId，让款式卡片只列该档口的款式。
   */
  function handleStallInput(v: string) {
    setStall(v)
    const hit = (stalls ?? []).find(
      (s) => s.name.trim() === v.trim() && s.name.trim() !== ''
    )
    setStallId(hit?.id ?? null)
    if (hit?.address && address.trim() === '') {
      setAddress(hit.address)
    }
  }

  /** 从商品款式导入：带出款名 / 颜色 / 尺码；档口与地址为空时一并带出 */
  function handlePickProduct(key: string, p: Product) {
    const colorOptions = splitOptions(p.colorList)
    const sizeOptions = splitOptions(p.sizeList)
    setDrafts((prev) =>
      prev.map((d) =>
        d.key === key
          ? {
              ...d,
              productId: p.id,
              style: p.name,
              // 只有一个选项时直接填上，多个则留空让用户点选
              color: colorOptions.length === 1 ? colorOptions[0] : d.color,
              size: sizeOptions.length === 1 ? sizeOptions[0] : d.size,
              colorOptions,
              sizeOptions,
            }
          : d
      )
    )
    // 档口 / 地址仍为空时，用该款所在档口补齐
    if (p.stall) {
      if (stall.trim() === '') {
        setStall(p.stall.name)
        setStallId(p.stall.id)
      }
      if (address.trim() === '' && p.stall.address) setAddress(p.stall.address)
    }
    const bits = [
      colorOptions.length ? `${colorOptions.length} 个颜色` : '',
      sizeOptions.length ? `${sizeOptions.length} 个尺码` : '',
    ].filter(Boolean)
    toast.success(
      `已导入款式「${p.name}」${bits.length ? `（${bits.join(' / ')}）` : ''}`
    )
  }

  /** 手工改款名 → 断开与商品款式的关联 */
  function updateDraft(key: string, patch: Partial<StyleDraft>) {
    setDrafts((prev) =>
      prev.map((d) => (d.key === key ? { ...d, ...patch } : d))
    )
  }

  const addDraft = () => setDrafts((prev) => [...prev, emptyDraft()])

  const removeDraft = (key: string) =>
    setDrafts((prev) =>
      prev.length <= 1 ? prev : prev.filter((d) => d.key !== key)
    )

  /** 复制上一张卡片（同款不同色/码时省事） */
  const duplicateDraft = (key: string) =>
    setDrafts((prev) => {
      const i = prev.findIndex((d) => d.key === key)
      if (i < 0) return prev
      const src = prev[i]
      const copy: StyleDraft = {
        ...src,
        key: `d${++draftSeq}`,
        quantity: src.quantity,
        color: '',
        size: '',
      }
      const next = [...prev]
      next.splice(i + 1, 0, copy)
      return next
    })

  /** 卡片是否填了任何内容 */
  const isDraftDirty = (d: StyleDraft) =>
    [d.style, d.color, d.size, d.quantity, d.remark].some(
      (v) => v.trim() !== ''
    )

  const createMutation = useMutation({
    mutationFn: async (items: Parameters<typeof createPickupRecord>[0][]) => {
      // 单款走单条接口，多款走批量接口（同一事务）；超上限则分批提交
      if (items.length === 1) {
        const one = await createPickupRecord(items[0])
        return [one]
      }
      const rows = []
      for (let i = 0; i < items.length; i += BATCH_CREATE_SIZE) {
        rows.push(
          ...(await createPickupRecordsBatch(
            items.slice(i, i + BATCH_CREATE_SIZE)
          ))
        )
      }
      return rows
    },
    onSuccess: (rows) => {
      toast.success(
        rows.length > 1
          ? `已添加 ${rows.length} 条自提记录`
          : '已添加档口自提记录'
      )
      setStall('')
      setStallId(null)
      setAddress('')
      setAddress2('')
      setDrafts([emptyDraft()])
      qc.invalidateQueries({ queryKey: ['pickup-records'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const markMutation = useMutation({
    mutationFn: ({ id, picked }: { id: number; picked: boolean }) =>
      markPickupRecord(id, picked),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['pickup-records'] }),
    onError: (e: Error) => toast.error(e.message),
  })

  // 历史多件记录按件勾选：设置已提件数
  const markQtyMutation = useMutation({
    mutationFn: ({ id, pickedQty }: { id: number; pickedQty: number }) =>
      markPickupRecordQty(id, pickedQty),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['pickup-records'] }),
    onError: (e: Error) => toast.error(e.message),
  })

  // 组头全选 / 全撤（同档口多款一次提交）
  const markBatchMutation = useMutation({
    mutationFn: ({ ids, picked }: { ids: number[]; picked: boolean }) =>
      markPickupRecordsBatch(ids, picked),
    onSuccess: (res, vars) => {
      toast.success(
        vars.picked
          ? `已把 ${res.updated} 条全部标记为已提`
          : `已把 ${res.updated} 条全部撤销已提`
      )
      qc.invalidateQueries({ queryKey: ['pickup-records'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const deleteMutation = useMutation({
    mutationFn: deletePickupRecord,
    onSuccess: () => {
      toast.success('已删除该记录')
      setConfirmDel(null)
      qc.invalidateQueries({ queryKey: ['pickup-records'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const updateRemarkMutation = useMutation({
    mutationFn: ({ id, remark }: { id: number; remark: string }) =>
      updatePickupRecord(id, { remark }),
    onSuccess: (_data, vars) => {
      toast.success(vars.remark ? '备注已更新' : '备注已清空')
      qc.invalidateQueries({ queryKey: ['pickup-records'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  // 整组删除（同档口多款收起时一键删掉组内全部）
  const deleteGroupMutation = useMutation({
    mutationFn: deletePickupRecordsBatch,
    onSuccess: (res) => {
      toast.success(`已删除 ${res.deleted} 条记录`)
      setConfirmDelGroup(null)
      qc.invalidateQueries({ queryKey: ['pickup-records'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    // 只提交填了内容的卡片
    const filled = drafts.filter(isDraftDirty)

    if (filled.length === 0 && stall.trim() === '') {
      toast.error('请至少填写一个款式或档口')
      return
    }

    // 数量校验
    for (const [i, d] of filled.entries()) {
      const q = d.quantity.trim()
      if (q !== '' && (Number.isNaN(Number(q)) || Number(q) < 0)) {
        toast.error(`第 ${i + 1} 个款式的数量需为非负整数`)
        return
      }
      if (pieceCount(d) > MAX_EXPAND_PIECES) {
        toast.error(
          `第 ${i + 1} 个款式数量过多，最多展开 ${MAX_EXPAND_PIECES} 件`
        )
        return
      }
    }

    const toQty = (v: string) =>
      v.trim() === '' ? null : Math.max(0, Math.floor(Number(v)))

    // 没有任何款式卡片时，退化成一条只含档口信息的记录
    const rows =
      filled.length === 0
        ? [
            {
              stall: stall.trim() || undefined,
              address: address.trim() || undefined,
              address2: address2.trim() || undefined,
              picked: false,
            },
          ]
        : filled.flatMap((d) => {
            const qty = toQty(d.quantity)
            const pieces = pieceCount(d)
            // 数量 > 1：按件展开为多条独立记录（具体款式 / 未知款式都适用），每件可单独勾选已提
            return Array.from({ length: pieces }, (_, i) => ({
              stall: stall.trim() || undefined,
              style: d.style.trim() || undefined,
              color: d.color.trim() || undefined,
              size: d.size.trim() || undefined,
              quantity: pieces > 1 ? 1 : qty,
              remark:
                pieces > 1
                  ? [d.remark.trim(), `第 ${i + 1} 件`]
                      .filter(Boolean)
                      .join(' · ')
                  : d.remark.trim() || undefined,
              address: address.trim() || undefined,
              address2: address2.trim() || undefined,
              picked: false,
            }))
          })

    createMutation.mutate(rows)
  }

  // 汇总：记录维度 + 件数维度（多件款部分已提时两者不同）
  const pending = records.filter((r) => !r.picked).length
  const partialCount = records.filter((r) => r.partial).length
  const pickedCount = records.filter((r) => r.picked).length
  const totalQty = records.reduce((s, r) => s + (r.quantity ?? 0), 0)
  const pickedQtyTotal = records.reduce((s, r) => s + r.pickedQty, 0)
  const remainingQtyTotal = totalQty - pickedQtyTotal

  const filledCount = drafts.filter(isDraftDirty).length
  // 实际写入的记录条数：多件数量会按件展开
  const expandedCount = drafts
    .filter(isDraftDirty)
    .reduce((n, d) => n + pieceCount(d), 0)

  /**
   * 记录按「档口 + 地址」分组：同一次去同一档口提的多个款会被归到一组，
   * 列表里用展开行汇总，避免多条记录刷屏。
   * 组间按档口地址序号升序（数字分段自然排序，如 西-1-3-9 在 西-1-3-40 前），
   * 无地址的组排在最后；组内顺序保持原列表顺序（createdAt desc）。
   */
  const groups = (() => {
    const map = new Map<
      string,
      {
        key: string
        stall: string | null
        address: string | null
        address2: string | null
        records: PickupRecord[]
      }
    >()
    for (const r of records) {
      const key = [r.stall ?? '', r.address ?? ''].join('|')
      const g = map.get(key)
      if (g) {
        g.records.push(r)
      } else {
        map.set(key, {
          key,
          stall: r.stall,
          address: r.address,
          address2: r.address2,
          records: [r],
        })
      }
    }
    // 地址含数字分段（如 西-1-3-40）：numeric 让 9 < 40，避免字符串序把 40 排在 9 前
    return Array.from(map.values()).sort((a, b) => {
      const addrA = a.address ?? ''
      const addrB = b.address ?? ''
      if (!addrA && !addrB) {
        return (a.stall ?? '').localeCompare(b.stall ?? '', 'zh-CN')
      }
      if (!addrA) return 1
      if (!addrB) return -1
      return (
        addrA.localeCompare(addrB, 'zh-CN', { numeric: true }) ||
        (a.stall ?? '').localeCompare(b.stall ?? '', 'zh-CN')
      )
    })
  })()
  const totalGroupPages = Math.max(1, Math.ceil(groups.length / GROUPS_PER_PAGE))
  const safeGroupPage = Math.min(groupPage, totalGroupPages)
  const visibleGroups = groups.slice(
    (safeGroupPage - 1) * GROUPS_PER_PAGE,
    safeGroupPage * GROUPS_PER_PAGE,
  )

  return (
    <div className='space-y-4 p-4 md:p-6'>
      <div className='flex flex-wrap items-end justify-between gap-3'>
        <div>
          <h1 className='text-xl font-medium'>档口自提</h1>
          <p className='text-sm text-muted-foreground'>
            档口与地址可从「档口管理」导入，款式可从「商品款式」导入并自动带出颜色
            / 尺码。
            {range ? ` · ${formatRangeLabel(range)}` : ' · 全部时间'}
          </p>
        </div>
        <DateRangeFilter
          value={range}
          onChange={(next) => {
            setRange(next)
            setGroupPage(1)
          }}
        />
      </div>

      <form onSubmit={handleSubmit} className='space-y-3'>
        {/* 档口信息：整批共享 */}
        <Card>
          <CardHeader className='pb-3'>
            <CardTitle className='flex items-center gap-2 text-sm font-medium'>
              <Store className='size-4 text-muted-foreground' />
              档口信息
              <span className='font-normal text-muted-foreground'>
                （对本批所有款式生效）
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className='grid grid-cols-2 gap-3 md:grid-cols-3'>
              <div className='space-y-1'>
                <Label className='text-xs text-muted-foreground'>档口</Label>
                <div className='flex gap-1'>
                  <Input
                    value={stall}
                    placeholder='如 TiBi'
                    onChange={(e) => handleStallInput(e.target.value)}
                  />
                  <StallPicker
                    stalls={stalls ?? []}
                    open={stallPickerOpen}
                    onOpenChange={setStallPickerOpen}
                    onPick={handlePickStall}
                  />
                </div>
              </div>
              <div className='space-y-1'>
                <Label className='text-xs text-muted-foreground'>地址</Label>
                <Input
                  value={address}
                  placeholder='如 西-1-3-40'
                  onChange={(e) => setAddress(e.target.value)}
                />
              </div>
              <div className='space-y-1'>
                <Label className='text-xs text-muted-foreground'>地址2</Label>
                <Input
                  value={address2}
                  placeholder='可选，如 东-2-5-12'
                  onChange={(e) => setAddress2(e.target.value)}
                />
              </div>
            </div>
          </CardContent>
        </Card>

        {/* 款式卡片 */}
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div className='flex items-center gap-2'>
            <h2 className='text-sm font-medium'>款式</h2>
            <Badge variant='secondary' className='text-[10px]'>
              {drafts.length} 张卡片
              {filledCount > 0 && ` · ${filledCount} 个已填写`}
              {expandedCount > filledCount && ` · 展开 ${expandedCount} 件`}
            </Badge>
          </div>
          <div className='flex items-center gap-2'>
            <Button
              type='button'
              size='sm'
              variant='outline'
              onClick={addDraft}
            >
              <Plus className='size-4' /> 添加款式
            </Button>
            <Button type='submit' size='sm' disabled={createMutation.isPending}>
              <Package className='size-4' />
              {expandedCount > 1 ? `保存 ${expandedCount} 条记录` : '添加记录'}
            </Button>
          </div>
        </div>

        <div className='grid gap-3 md:grid-cols-2 xl:grid-cols-3'>
          {drafts.map((d, i) => (
            <StyleCard
              key={d.key}
              index={i}
              draft={d}
              canDelete={drafts.length > 1}
              stallId={stallId}
              onChange={(patch) => updateDraft(d.key, patch)}
              onPickProduct={(p) => handlePickProduct(d.key, p)}
              onDuplicate={() => duplicateDraft(d.key)}
              onDelete={() => removeDraft(d.key)}
            />
          ))}
        </div>

        <p className='text-xs text-muted-foreground'>
          所有字段均非必填；留空的卡片不会被保存。款式留空时可只保存档口信息；
          填了多件数量时，会按数量展开成多件独立记录（如填 6 展开 6
          件）归到同一档口分组下，可展开逐件勾选已提。
        </p>
      </form>

      {/* 汇总条 */}
      <div className='flex flex-wrap gap-3'>
        <Stat label='记录数' value={records.length} />
        <Stat label='未提完' value={pending} />
        {partialCount > 0 && (
          <Stat label='部分已提' value={partialCount} highlight />
        )}
        <Stat label='已提完' value={pickedCount} />
        <Stat label='总件数' value={totalQty} />
        <Stat label='已提件数' value={pickedQtyTotal} />
        <Stat
          label='待提件数'
          value={remainingQtyTotal}
          highlight={remainingQtyTotal > 0}
        />
      </div>

      {/* 记录列表 */}
      <Card>
        <CardHeader className='flex-row flex-wrap items-center justify-between gap-2 pb-2'>
          <CardTitle className='text-sm font-medium'>
            自提记录
            <span className='ml-2 font-normal text-muted-foreground'>
              {isFetching ? '更新中…' : `共 ${records.length} 条`}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading && records.length === 0 ? (
            <p className='py-6 text-center text-sm text-muted-foreground'>
              加载中…
            </p>
          ) : records.length === 0 ? (
            <p className='py-6 text-center text-sm text-muted-foreground'>
              {range ? formatRangeLabel(range) : '全部时间'}{' '}
              暂无自提记录，先在上方录入一条
            </p>
          ) : (
            <div className='overflow-x-auto'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className='w-24 text-center'>已提</TableHead>
                    <TableHead>档口 / 款式</TableHead>
                    <TableHead>颜色</TableHead>
                    <TableHead>尺码</TableHead>
                    <TableHead className='text-right'>数量</TableHead>
                    <TableHead>地址</TableHead>
                    <TableHead>地址2</TableHead>
                    <TableHead>录入时间</TableHead>
                    <TableHead>备注</TableHead>
                    <TableHead className='w-12 text-right' />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibleGroups.map((g) => {
                    // 只有一条记录的组直接平铺，不显示可展开的组头
                    if (g.records.length === 1) {
                      const r = g.records[0]
                      // 历史遗留的多件记录（未拆成单件）：给一条也显示展开按钮，逐件勾选
                      const pieces = Math.floor(r.quantity ?? 0)
                      if (pieces > 1) {
                        const expanded = openPieces.has(r.id)
                        const toggleExpand = () =>
                          setOpenPieces((prev) => {
                            const next = new Set(prev)
                            if (next.has(r.id)) next.delete(r.id)
                            else next.add(r.id)
                            return next
                          })
                        return (
                          <Fragment key={r.id}>
                            <TableRow
                              className={`cursor-pointer ${
                                expanded ? 'bg-muted/50 hover:bg-muted/50' : ''
                              } ${r.picked ? 'opacity-60' : ''}`}
                              onClick={toggleExpand}
                              title='点击展开逐件明细'
                            >
                              <TableCell
                                className='text-center'
                                onClick={(e) => e.stopPropagation()}
                              >
                                <span className='inline-flex flex-col items-center gap-0.5'>
                                  <Checkbox
                                    checked={r.picked}
                                    disabled={markMutation.isPending}
                                    onCheckedChange={(v) =>
                                      markMutation.mutate({
                                        id: r.id,
                                        picked: !!v,
                                      })
                                    }
                                    aria-label='已提标记'
                                  />
                                  <span className='text-[10px] text-muted-foreground tabular-nums'>
                                    {r.pickedQty}/{r.quantity}
                                  </span>
                                </span>
                              </TableCell>
                              <TableCell className='font-medium whitespace-nowrap'>
                                <span className='flex items-center gap-1'>
                                  {expanded ? (
                                    <ChevronDown className='h-3.5 w-3.5 text-muted-foreground' />
                                  ) : (
                                    <ChevronRight className='h-3.5 w-3.5 text-muted-foreground' />
                                  )}
                                  {r.stall ? (
                                    <span className='flex items-center gap-1'>
                                      <Store className='size-3.5 text-muted-foreground' />
                                      {r.stall}
                                      {r.style && (
                                        <span className='font-normal text-muted-foreground'>
                                          · {r.style}
                                        </span>
                                      )}
                                    </span>
                                  ) : (
                                    <span className='text-muted-foreground'>
                                      {r.style || '未填档口'}
                                    </span>
                                  )}
                                  <Badge
                                    variant='secondary'
                                    className='text-[10px]'
                                  >
                                    {pieces} 件
                                  </Badge>
                                </span>
                              </TableCell>
                              <TableCell>{r.color || '—'}</TableCell>
                              <TableCell>{r.size || '—'}</TableCell>
                              <TableCell className='text-right font-semibold'>
                                {r.quantity}
                              </TableCell>
                              <TableCell>
                                <AddressCell value={r.address} />
                              </TableCell>
                              <TableCell>
                                <AddressCell value={r.address2} />
                              </TableCell>
                              <TableCell className='text-xs whitespace-nowrap text-muted-foreground'>
                                {fmtTime(r.createdAt)}
                              </TableCell>
                              <TableCell
                                className='max-w-[180px] text-xs text-muted-foreground'
                                onClick={(e) => e.stopPropagation()}
                              >
                                <EditableRemark
                                  value={r.remark}
                                  disabled={updateRemarkMutation.isPending}
                                  onSave={(remark) =>
                                    updateRemarkMutation.mutate({
                                      id: r.id,
                                      remark,
                                    })
                                  }
                                />
                              </TableCell>
                              <TableCell
                                className='text-right'
                                onClick={(e) => e.stopPropagation()}
                              >
                                {confirmDel === r.id ? (
                                  <span className='inline-flex items-center gap-1'>
                                    <Button
                                      size='sm'
                                      variant='destructive'
                                      className='h-7 text-xs'
                                      disabled={deleteMutation.isPending}
                                      onClick={() =>
                                        deleteMutation.mutate(r.id)
                                      }
                                    >
                                      确认删除
                                    </Button>
                                    <Button
                                      size='sm'
                                      variant='ghost'
                                      className='h-7 text-xs'
                                      onClick={() => setConfirmDel(null)}
                                    >
                                      取消
                                    </Button>
                                  </span>
                                ) : (
                                  <Button
                                    size='sm'
                                    variant='ghost'
                                    className='h-7 w-7 p-0 text-muted-foreground'
                                    onClick={() => setConfirmDel(r.id)}
                                    title='删除该记录'
                                  >
                                    <Trash2 className='size-4' />
                                  </Button>
                                )}
                              </TableCell>
                            </TableRow>
                            {expanded &&
                              Array.from({ length: pieces }, (_, i) => (
                                <TableRow
                                  key={`${r.id}-piece-${i}`}
                                  className='bg-muted/20 hover:bg-muted/20'
                                >
                                  <TableCell className='text-center'>
                                    <Checkbox
                                      checked={r.pickedQty > i}
                                      disabled={markQtyMutation.isPending}
                                      onCheckedChange={(v) =>
                                        markQtyMutation.mutate({
                                          id: r.id,
                                          pickedQty: v
                                            ? Math.max(r.pickedQty, i + 1)
                                            : Math.min(r.pickedQty, i),
                                        })
                                      }
                                      aria-label={`第 ${i + 1} 件已提标记`}
                                    />
                                  </TableCell>
                                  <TableCell className='pl-8 font-medium'>
                                    · 第 {i + 1} 件
                                  </TableCell>
                                  <TableCell>{r.color || '—'}</TableCell>
                                  <TableCell>{r.size || '—'}</TableCell>
                                  <TableCell className='text-right'>
                                    1
                                  </TableCell>
                                  <TableCell>
                                    <AddressCell value={r.address} />
                                  </TableCell>
                                  <TableCell>
                                    <AddressCell value={r.address2} />
                                  </TableCell>
                                  <TableCell className='text-xs whitespace-nowrap text-muted-foreground'>
                                    {fmtTime(r.createdAt)}
                                  </TableCell>
                                  <TableCell
                                    className='max-w-[180px] text-xs text-muted-foreground'
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <EditableRemark
                                      value={r.remark}
                                      disabled={updateRemarkMutation.isPending}
                                      onSave={(remark) =>
                                        updateRemarkMutation.mutate({
                                          id: r.id,
                                          remark,
                                        })
                                      }
                                    />
                                  </TableCell>
                                  <TableCell />
                                </TableRow>
                              ))}
                          </Fragment>
                        )
                      }
                      return (
                        <PickupRow
                          key={r.id}
                          record={r}
                          confirming={confirmDel === r.id}
                          pendingMark={markMutation.isPending}
                          pendingDel={deleteMutation.isPending}
                          pendingRemark={updateRemarkMutation.isPending}
                          onTogglePicked={(v) =>
                            markMutation.mutate({ id: r.id, picked: !!v })
                          }
                          onDelete={() => setConfirmDel(r.id)}
                          onConfirmDelete={() => deleteMutation.mutate(r.id)}
                          onCancelDelete={() => setConfirmDel(null)}
                          onUpdateRemark={(remark) =>
                            updateRemarkMutation.mutate({ id: r.id, remark })
                          }
                        />
                      )
                    }
                    // 多条记录（同档口多款）：组头汇总 + 展开看明细
                    const open = openGroups.has(g.key)
                    const groupQty = g.records.reduce(
                      (s, r) => s + (r.quantity ?? 0),
                      0
                    )
                    const groupPicked = g.records.reduce(
                      (s, r) => s + r.pickedQty,
                      0
                    )
                    // 组内全部提完 / 还有待提
                    const allPicked = g.records.every((r) => r.picked)
                    // 全是未知款式的散件时按「件」计量，否则按「款」
                    const groupUnit = g.records.some((r) => r.style)
                      ? '款'
                      : '件'
                    const batchPending = markBatchMutation.isPending
                    return (
                      <Fragment key={g.key}>
                        <TableRow
                          className={`cursor-pointer ${
                            open ? 'bg-muted/50 hover:bg-muted/50' : ''
                          } ${allPicked ? 'opacity-60' : ''}`}
                          onClick={() =>
                            setOpenGroups((prev) => {
                              const next = new Set(prev)
                              if (next.has(g.key)) {
                                next.delete(g.key)
                              } else {
                                next.add(g.key)
                              }
                              return next
                            })
                          }
                          title='点击展开款式明细'
                        >
                          <TableCell
                            className='text-center'
                            onClick={(e) => e.stopPropagation()}
                          >
                            <span className='inline-flex flex-col items-center gap-0.5'>
                              <Checkbox
                                checked={allPicked}
                                disabled={batchPending}
                                onCheckedChange={(v) =>
                                  markBatchMutation.mutate({
                                    ids: g.records.map((r) => r.id),
                                    picked: !!v,
                                  })
                                }
                                aria-label={`全选 ${g.stall ?? '未填档口'} 的全部${groupUnit}`}
                                title={
                                  allPicked
                                    ? '全部撤销已提'
                                    : `一键把 ${g.records.length} ${groupUnit}全部标记已提`
                                }
                              />
                              <span className='text-[10px] text-muted-foreground tabular-nums'>
                                {groupPicked}/{groupQty || '—'}
                              </span>
                            </span>
                          </TableCell>
                          <TableCell className='font-medium whitespace-nowrap'>
                            <span className='flex items-center gap-1'>
                              {open ? (
                                <ChevronDown className='h-3.5 w-3.5 text-muted-foreground' />
                              ) : (
                                <ChevronRight className='h-3.5 w-3.5 text-muted-foreground' />
                              )}
                              {g.stall ? (
                                <span className='flex items-center gap-1'>
                                  <Store className='size-3.5 text-muted-foreground' />
                                  {g.stall}
                                </span>
                              ) : (
                                <span className='text-muted-foreground'>
                                  未填档口
                                </span>
                              )}
                              <Badge
                                variant='secondary'
                                className='text-[10px]'
                              >
                                {g.records.length} {groupUnit}
                              </Badge>
                            </span>
                          </TableCell>
                          <TableCell />
                          <TableCell />
                          <TableCell className='text-right font-semibold'>
                            {groupQty || '—'}
                          </TableCell>
                          <TableCell>
                            <AddressCell value={g.address} />
                          </TableCell>
                          <TableCell>
                            <AddressCell value={g.address2} />
                          </TableCell>
                          <TableCell className='text-xs whitespace-nowrap text-muted-foreground'>
                            {fmtTime(
                              g.records[g.records.length - 1]?.createdAt ?? ''
                            )}
                          </TableCell>
                          <TableCell />
                          <TableCell
                            className='text-right'
                            onClick={(e) => e.stopPropagation()}
                          >
                            {confirmDelGroup === g.key ? (
                              <span className='inline-flex items-center gap-1'>
                                <Button
                                  size='sm'
                                  variant='destructive'
                                  className='h-7 text-xs'
                                  disabled={deleteGroupMutation.isPending}
                                  onClick={() =>
                                    deleteGroupMutation.mutate(
                                      g.records.map((r) => r.id)
                                    )
                                  }
                                  title={`确认删除该档口的 ${g.records.length} 条记录`}
                                >
                                  确认删除
                                </Button>
                                <Button
                                  size='sm'
                                  variant='ghost'
                                  className='h-7 text-xs'
                                  onClick={() => setConfirmDelGroup(null)}
                                >
                                  取消
                                </Button>
                              </span>
                            ) : (
                              <Button
                                size='sm'
                                variant='ghost'
                                className='h-7 w-7 p-0 text-muted-foreground'
                                onClick={() => setConfirmDelGroup(g.key)}
                                title={`删除该档口的 ${g.records.length} 条记录`}
                              >
                                <Trash2 className='size-4' />
                              </Button>
                            )}
                          </TableCell>
                        </TableRow>
                        {open &&
                          g.records.map((r) => (
                            <PickupRow
                              key={r.id}
                              record={r}
                              nested
                              confirming={confirmDel === r.id}
                              pendingMark={markMutation.isPending}
                              pendingDel={deleteMutation.isPending}
                              pendingRemark={updateRemarkMutation.isPending}
                              onTogglePicked={(v) =>
                                markMutation.mutate({ id: r.id, picked: !!v })
                              }
                              onDelete={() => setConfirmDel(r.id)}
                              onConfirmDelete={() =>
                                deleteMutation.mutate(r.id)
                              }
                              onCancelDelete={() => setConfirmDel(null)}
                              onUpdateRemark={(remark) =>
                                updateRemarkMutation.mutate({
                                  id: r.id,
                                  remark,
                                })
                              }
                            />
                          ))}
                      </Fragment>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          )}
          {groups.length > GROUPS_PER_PAGE && (
            <div className='flex flex-wrap items-center justify-between gap-2 border-t pt-3'>
              <p className='text-xs text-muted-foreground'>
                共 {groups.length} 组 · 第 {safeGroupPage} / {totalGroupPages} 页
              </p>
              <div className='flex items-center gap-2'>
                <Button
                  variant='outline'
                  size='sm'
                  disabled={safeGroupPage <= 1}
                  onClick={() => setGroupPage(safeGroupPage - 1)}
                >
                  上一页
                </Button>
                <Button
                  variant='outline'
                  size='sm'
                  disabled={safeGroupPage >= totalGroupPages}
                  onClick={() => setGroupPage(safeGroupPage + 1)}
                >
                  下一页
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

/** 单个款式卡片：款式名（可从商品款式导入）+ 颜色 / 尺码 / 数量 / 备注 */
function StyleCard({
  index,
  draft: d,
  canDelete,
  stallId,
  onChange,
  onPickProduct,
  onDuplicate,
  onDelete,
}: {
  index: number
  draft: StyleDraft
  canDelete: boolean
  /** 已选档口 id：限定款式下拉只列该档口的款式 */
  stallId: number | null
  onChange: (patch: Partial<StyleDraft>) => void
  onPickProduct: (p: Product) => void
  onDuplicate: () => void
  onDelete: () => void
}) {
  return (
    <Card className='gap-0 py-3'>
      <CardContent className='space-y-2.5'>
        {/* 卡片头：序号 + 操作 */}
        <div className='flex items-center justify-between gap-2'>
          <span className='flex items-center gap-1.5 text-xs text-muted-foreground'>
            <span className='flex size-4 items-center justify-center rounded bg-muted text-[10px] font-medium'>
              {index + 1}
            </span>
            款式
            {d.productId != null && (
              <Badge variant='outline' className='text-[10px]'>
                已关联商品款式
              </Badge>
            )}
          </span>
          <span className='flex items-center gap-0.5'>
            <Button
              type='button'
              size='sm'
              variant='ghost'
              className='h-6 w-6 p-0 text-muted-foreground'
              onClick={onDuplicate}
              title='复制此卡片（清空颜色 / 尺码）'
            >
              <Copy className='size-3.5' />
            </Button>
            <Button
              type='button'
              size='sm'
              variant='ghost'
              className='h-6 w-6 p-0 text-muted-foreground'
              onClick={onDelete}
              disabled={!canDelete}
              title={canDelete ? '删除此卡片' : '至少保留一张卡片'}
            >
              <Trash2 className='size-3.5' />
            </Button>
          </span>
        </div>

        {/* 款式名 + 商品款式导入 */}
        <div className='space-y-1'>
          <Label className='text-xs text-muted-foreground'>款式</Label>
          <div className='flex gap-1'>
            <Input
              value={d.style}
              placeholder='如 风衣款小翻领鹅绒服'
              onChange={(e) =>
                // 手工改款名即视为不再关联商品款式
                onChange({ style: e.target.value, productId: null })
              }
            />
            <ProductPicker stallId={stallId} onPick={onPickProduct} />
          </div>
        </div>

        {/* 颜色 / 尺码 */}
        <div className='grid grid-cols-2 gap-2'>
          <div className='space-y-1'>
            <Label className='text-xs text-muted-foreground'>颜色</Label>
            <Input
              value={d.color}
              placeholder='如 黑色'
              onChange={(e) => onChange({ color: e.target.value })}
            />
          </div>
          <div className='space-y-1'>
            <Label className='text-xs text-muted-foreground'>尺码</Label>
            <Input
              value={d.size}
              placeholder='如 M'
              onChange={(e) => onChange({ size: e.target.value })}
            />
          </div>
        </div>

        {/* 导入后带出的可选颜色 / 尺码，点一下就填 */}
        {(d.colorOptions.length > 0 || d.sizeOptions.length > 0) && (
          <div className='space-y-1'>
            {d.colorOptions.length > 0 && (
              <div className='flex flex-wrap gap-1'>
                {d.colorOptions.map((c) => (
                  <button
                    key={`c-${c}`}
                    type='button'
                    onClick={() => onChange({ color: c })}
                    className={`rounded-md border px-1.5 py-0.5 text-[11px] transition-colors ${
                      d.color === c
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'text-muted-foreground hover:bg-accent'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            )}
            {d.sizeOptions.length > 0 && (
              <div className='flex flex-wrap gap-1'>
                {d.sizeOptions.map((s) => (
                  <button
                    key={`s-${s}`}
                    type='button'
                    onClick={() => onChange({ size: s })}
                    className={`rounded-md border px-1.5 py-0.5 text-[11px] transition-colors ${
                      d.size === s
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'text-muted-foreground hover:bg-accent'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 数量 / 备注 */}
        <div className='grid grid-cols-3 gap-2'>
          <div className='space-y-1'>
            <Label className='text-xs text-muted-foreground'>数量</Label>
            <Input
              value={d.quantity}
              inputMode='numeric'
              placeholder='如 2'
              onChange={(e) => onChange({ quantity: e.target.value })}
            />
          </div>
          <div className='col-span-2 space-y-1'>
            <Label className='text-xs text-muted-foreground'>备注</Label>
            <Input
              value={d.remark}
              placeholder='可选'
              onChange={(e) => onChange({ remark: e.target.value })}
            />
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

/** 商品款式选择器：搜索并导入款名 / 颜色 / 尺码（选了档口则只列该档口的款式） */
function ProductPicker({
  stallId,
  onPick,
}: {
  stallId: number | null
  onPick: (p: Product) => void
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')

  const { data, isFetching } = useQuery({
    queryKey: ['pickup-product-picker', stallId, q],
    queryFn: () =>
      fetchProducts({
        q: q.trim() || undefined,
        status: 'active',
        stallId: stallId ?? undefined,
        pageSize: 50,
      }),
    enabled: open,
  })

  const scoped = stallId != null

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type='button'
          variant='outline'
          size='sm'
          className='h-9 shrink-0 px-2'
          title={
            scoped
              ? '从本档口商品款式导入'
              : '从商品款式导入（先选档口可缩小范围）'
          }
        >
          <Package className='size-4' />
          <ChevronDown className='size-3 opacity-50' />
        </Button>
      </PopoverTrigger>
      <PopoverContent align='end' className='w-96 p-0'>
        <Command shouldFilter={false}>
          <CommandInput
            value={q}
            placeholder='搜索款名 / 材质 / 货源地…'
            onValueChange={setQ}
          />
          <CommandList>
            <CommandEmpty>
              {isFetching
                ? '搜索中…'
                : scoped
                  ? '该档口下没有匹配的款式'
                  : '没有匹配的款式'}
            </CommandEmpty>
            <CommandGroup
              heading={`${scoped ? '本档口款式' : '全部在售款式'}（${data?.total ?? 0}）`}
            >
              {(data?.items ?? []).map((p) => {
                const colors = splitOptions(p.colorList)
                const sizes = splitOptions(p.sizeList)
                return (
                  <CommandItem
                    key={p.id}
                    value={String(p.id)}
                    onSelect={() => {
                      onPick(p)
                      setOpen(false)
                      setQ('')
                    }}
                    className='flex-col items-start gap-0.5'
                  >
                    <span className='font-medium'>{p.name}</span>
                    <span className='flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground'>
                      {!scoped && p.stall?.name && (
                        <span className='flex items-center gap-1'>
                          <Store className='size-3 shrink-0' />
                          {p.stall.name}
                        </span>
                      )}
                      {colors.length > 0 && (
                        <span>
                          色：{colors.slice(0, 4).join('/')}
                          {colors.length > 4 && ` +${colors.length - 4}`}
                        </span>
                      )}
                      {sizes.length > 0 && <span>码：{sizes.join('/')}</span>}
                    </span>
                  </CommandItem>
                )
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

/** 档口选择器：从「档口管理」快速导入档口名 + 地址 */
function StallPicker({
  stalls,
  open,
  onOpenChange,
  onPick,
}: {
  stalls: Stall[]
  open: boolean
  onOpenChange: (v: boolean) => void
  onPick: (s: Stall) => void
}) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type='button'
          variant='outline'
          size='sm'
          className='h-9 shrink-0 px-2'
          title='从档口管理导入'
        >
          <Store className='size-4' />
          <ChevronDown className='size-3 opacity-50' />
        </Button>
      </PopoverTrigger>
      <PopoverContent align='end' className='w-80 p-0'>
        <Command>
          <CommandInput placeholder='搜索档口名 / 地址…' />
          <CommandList>
            <CommandEmpty>
              {stalls.length === 0 ? '档口管理里还没有档口' : '没有匹配的档口'}
            </CommandEmpty>
            <CommandGroup heading={`档口管理（${stalls.length}）`}>
              {stalls.map((s) => (
                <CommandItem
                  key={s.id}
                  value={`${s.name} ${s.address ?? ''} ${s.contact ?? ''}`}
                  onSelect={() => onPick(s)}
                  className='flex-col items-start gap-0.5'
                >
                  <span className='font-medium'>{s.name}</span>
                  {s.address && (
                    <span className='flex items-center gap-1 text-xs text-muted-foreground'>
                      <MapPin className='size-3 shrink-0' />
                      {s.address}
                    </span>
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

/** 行内备注：点铅笔进入编辑，Enter/勾保存，Esc/叉取消 */
function EditableRemark({
  value,
  disabled,
  onSave,
}: {
  value: string | null
  disabled: boolean
  onSave: (remark: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(value ?? '')

  function startEdit() {
    setText(value ?? '')
    setEditing(true)
  }

  function save() {
    onSave(text.trim())
    setEditing(false)
  }

  if (!editing) {
    return (
      <div className='flex items-center gap-1'>
        <span className='truncate'>{value || '—'}</span>
        <Button
          size='sm'
          variant='ghost'
          className='h-6 w-6 shrink-0 p-0 text-muted-foreground'
          onClick={startEdit}
          disabled={disabled}
          title='编辑备注'
          aria-label='编辑备注'
        >
          <Pencil className='size-3.5' />
        </Button>
      </div>
    )
  }

  return (
    <div className='flex items-center gap-1'>
      <Input
        className='h-7 w-[150px] text-xs'
        value={text}
        maxLength={200}
        autoFocus
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            save()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            setEditing(false)
          }
        }}
      />
      <Button
        size='sm'
        variant='ghost'
        className='h-6 w-6 shrink-0 p-0'
        onClick={save}
        disabled={disabled}
        title='保存备注'
        aria-label='保存备注'
      >
        <Check className='size-3.5' />
      </Button>
      <Button
        size='sm'
        variant='ghost'
        className='h-6 w-6 shrink-0 p-0 text-muted-foreground'
        onClick={() => setEditing(false)}
        title='取消编辑'
        aria-label='取消编辑'
      >
        <X className='size-3.5' />
      </Button>
    </div>
  )
}

/** 记录已提标记：统一为圆圈勾选，点击即标记已提 / 撤销已提 */
function PickupRow({
  record: r,
  nested = false,
  confirming,
  pendingMark,
  pendingDel,
  pendingRemark,
  onTogglePicked,
  onDelete,
  onConfirmDelete,
  onCancelDelete,
  onUpdateRemark,
}: {
  record: PickupRecord
  /** 作为档口分组的子行（缩进显示） */
  nested?: boolean
  confirming: boolean
  pendingMark: boolean
  pendingDel: boolean
  pendingRemark: boolean
  onTogglePicked: (v: boolean) => void
  onDelete: () => void
  onConfirmDelete: () => void
  onCancelDelete: () => void
  onUpdateRemark: (remark: string) => void
}) {
  const done = r.picked

  return (
    <TableRow
      className={`${done ? 'opacity-60' : ''} ${
        nested ? 'bg-muted/20 hover:bg-muted/20' : ''
      }`}
    >
      <TableCell className='text-center'>
        <Checkbox
          checked={r.picked}
          disabled={pendingMark}
          onCheckedChange={(v) => onTogglePicked(!!v)}
          aria-label='已提标记'
        />
      </TableCell>
      {/* 款式列：子行缩进；档口在组头已显示，子行只写款式 */}
      <TableCell className={`font-medium ${nested ? 'pl-8' : ''}`}>
        <span className='inline-flex items-center gap-2'>
          {nested ? (
            <span className='flex items-center gap-1.5'>
              <span className='text-xs text-muted-foreground'>·</span>
              {r.style || '—'}
            </span>
          ) : r.stall ? (
            <span className='flex items-center gap-1'>
              <Store className='size-3.5 text-muted-foreground' />
              {r.stall}
              {r.style && (
                <span className='font-normal text-muted-foreground'>
                  · {r.style}
                </span>
              )}
            </span>
          ) : (
            <span>{r.style || '—'}</span>
          )}
          {r.partial && (
            <Badge variant='secondary' className='text-[10px]'>
              部分已提 · 剩 {r.remainingQty}
            </Badge>
          )}
        </span>
      </TableCell>
      <TableCell>{r.color || '—'}</TableCell>
      <TableCell>{r.size || '—'}</TableCell>
      <TableCell className='text-right'>
        {r.quantity != null ? (
          <span className='font-medium'>{r.quantity}</span>
        ) : (
          '—'
        )}
      </TableCell>
      <TableCell>
        <AddressCell value={r.address} />
      </TableCell>
      <TableCell>
        <AddressCell value={r.address2} />
      </TableCell>
      <TableCell className='text-xs whitespace-nowrap text-muted-foreground'>
        {fmtTime(r.createdAt)}
      </TableCell>
      <TableCell
        className='max-w-[180px] text-xs text-muted-foreground'
        onClick={(e) => e.stopPropagation()}
      >
        <EditableRemark
          value={r.remark}
          disabled={pendingRemark}
          onSave={onUpdateRemark}
        />
      </TableCell>
      <TableCell className='text-right'>
        {confirming ? (
          <span className='inline-flex items-center gap-1'>
            <Button
              size='sm'
              variant='destructive'
              className='h-7 text-xs'
              disabled={pendingDel}
              onClick={onConfirmDelete}
            >
              确认删除
            </Button>
            <Button
              size='sm'
              variant='ghost'
              className='h-7 text-xs'
              onClick={onCancelDelete}
            >
              取消
            </Button>
          </span>
        ) : (
          <Button
            size='sm'
            variant='ghost'
            className='h-7 w-7 p-0 text-muted-foreground'
            onClick={onDelete}
            title='删除该记录'
          >
            <Trash2 className='size-4' />
          </Button>
        )}
      </TableCell>
    </TableRow>
  )
}

function AddressCell({ value }: { value: string | null }) {
  if (!value) return <span className='text-muted-foreground'>—</span>
  return (
    <span className='flex items-center gap-1 whitespace-nowrap'>
      <MapPin className='size-3.5 shrink-0 text-muted-foreground' />
      {value}
    </span>
  )
}

function Stat({
  label,
  value,
  highlight,
}: {
  label: string
  value: number
  highlight?: boolean
}) {
  return (
    <div className='flex items-center gap-2 rounded-lg border bg-card px-3 py-2'>
      <Package className='size-4 text-muted-foreground' />
      <span className='text-sm text-muted-foreground'>{label}</span>
      <span
        className={`text-lg font-medium ${highlight && value > 0 ? 'text-primary' : ''}`}
      >
        {value}
      </span>
    </div>
  )
}
