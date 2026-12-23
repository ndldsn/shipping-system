/* eslint-disable react-refresh/only-export-components */
import { useMemo, useState } from 'react'
import {
  endOfMonth,
  format,
  isSameMonth,
  isSameYear,
  parseISO,
  startOfDay,
  startOfMonth,
  subDays,
  subMonths,
} from 'date-fns'
import { zhCN } from 'date-fns/locale'
import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react'
import type { DateRange } from 'react-day-picker'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'

/** 本地日期区间（含首尾），格式 YYYY-MM-DD */
export type DayRange = { from: string; to: string }

const fmt = (d: Date) => format(d, 'yyyy-MM-dd')
const parse = (s: string) => parseISO(s)
const DAY_MS = 86400000
const dayCount = (r: DayRange) =>
  Math.round((parse(r.to).getTime() - parse(r.from).getTime()) / DAY_MS) + 1

/** 预设区间：今天 / 昨天 / 近 7 天 / 近 30 天 / 本月 / 上月 */
export function usePresetRanges() {
  return useMemo(() => {
    const today = startOfDay(new Date())
    const t = fmt(today)
    const lastMonth = subMonths(today, 1)
    return [
      { key: 'today', label: '今天', range: { from: t, to: t } },
      {
        key: 'yesterday',
        label: '昨天',
        range: { from: fmt(subDays(today, 1)), to: fmt(subDays(today, 1)) },
      },
      {
        key: 'last7',
        label: '近 7 天',
        range: { from: fmt(subDays(today, 6)), to: t },
      },
      {
        key: 'last30',
        label: '近 30 天',
        range: { from: fmt(subDays(today, 29)), to: t },
      },
      {
        key: 'thisMonth',
        label: '本月',
        range: { from: fmt(startOfMonth(today)), to: t },
      },
      {
        key: 'lastMonth',
        label: '上月',
        range: {
          from: fmt(startOfMonth(lastMonth)),
          to: fmt(endOfMonth(lastMonth)),
        },
      },
    ] satisfies Array<{ key: string; label: string; range: DayRange }>
  }, [])
}

/** 区间可读文案：单日 → 12月14日 周一；跨月 → 9月28日 - 10月3日 */
export function formatRangeLabel(range: DayRange | null) {
  if (!range) return '全部时间'
  const from = parse(range.from)
  const to = parse(range.to)
  if (range.from === range.to) {
    return format(from, 'M月d日 EEE', { locale: zhCN })
  }
  if (!isSameYear(from, to)) {
    return `${format(from, 'yyyy年M月d日')} - ${format(to, 'yyyy年M月d日')}`
  }
  return isSameMonth(from, to)
    ? `${format(from, 'M月d日')} - ${format(to, 'd日')}`
    : `${format(from, 'M月d日')} - ${format(to, 'M月d日')}`
}

/**
 * 日期区间筛选：快捷区间 + 日历范围选择（可跳年月）+ 上/下翻页。
 * value 为 null 表示不限时间（全部）。
 */
export function DateRangeFilter({
  value,
  onChange,
  className,
}: {
  value: DayRange | null
  onChange: (v: DayRange | null) => void
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const presets = usePresetRanges()
  const today = useMemo(() => startOfDay(new Date()), [])
  const todayStr = fmt(today)

  const activeKey = presets.find(
    (p) => p.range.from === value?.from && p.range.to === value?.to
  )?.key

  const span = value ? dayCount(value) : 0
  const canStepNext = !!value && value.to < todayStr

  const step = (dir: -1 | 1) => {
    if (!value) {
      onChange({ from: todayStr, to: todayStr })
      return
    }
    const len = dayCount(value)
    const from = new Date(parse(value.from).getTime() + dir * len * DAY_MS)
    const to = new Date(parse(value.to).getTime() + dir * len * DAY_MS)
    // 不越过今天
    if (dir === 1 && fmt(to) > todayStr) {
      onChange({
        from: fmt(new Date(today.getTime() - (len - 1) * DAY_MS)),
        to: todayStr,
      })
      return
    }
    onChange({ from: fmt(from), to: fmt(to) })
  }

  const handleSelect = (r: DateRange | undefined) => {
    if (!r?.from) return
    const to = r.to ?? r.from
    onChange({ from: fmt(r.from), to: fmt(to) })
  }

  return (
    <div className={cn('flex flex-wrap items-center gap-1.5', className)}>
      {/* 快捷区间 */}
      <div className='flex flex-wrap items-center gap-1'>
        {presets.map((p) => (
          <button
            key={p.key}
            type='button'
            onClick={() => onChange(activeKey === p.key ? null : p.range)}
            className={cn(
              'rounded-full border px-2.5 py-1 text-xs transition-colors',
              activeKey === p.key
                ? 'border-primary bg-primary text-primary-foreground'
                : 'bg-background text-muted-foreground hover:bg-muted hover:text-foreground'
            )}
            title={activeKey === p.key ? '再点一次取消时间筛选' : p.label}
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* 上一段 / 日历范围 / 下一段 */}
      <div className='flex items-center'>
        <Button
          variant='ghost'
          size='icon'
          className='size-7 rounded-e-none'
          onClick={() => step(-1)}
          title={!value ? '跳到今天' : span > 1 ? `往前 ${span} 天` : '前一天'}
        >
          <ChevronLeft className='size-4' />
        </Button>

        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              variant='outline'
              size='sm'
              aria-label='选择日期范围'
              className={cn(
                'h-7 gap-1.5 rounded-none px-2.5 text-xs font-normal',
                !value && 'text-muted-foreground'
              )}
            >
              <CalendarDays className='size-3.5' />
              {formatRangeLabel(value)}
              {span > 1 && (
                <span className='text-muted-foreground'>({span}天)</span>
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent
            align='start'
            className='w-auto p-0 [&_[data-range-middle=true]]:bg-primary/20 [&_[data-range-middle=true]]:text-foreground'
          >
            <Calendar
              // 区间变化时重挂载，让日历跳到当前区间所在月份
              key={value?.from ?? 'none'}
              mode='range'
              numberOfMonths={1}
              locale={zhCN}
              weekStartsOn={1}
              captionLayout='dropdown'
              startMonth={new Date(2024, 0)}
              endMonth={today}
              formatters={{
                formatCaption: (date) =>
                  format(date, 'yyyy年M月', { locale: zhCN }),
                formatWeekdayName: (date) =>
                  format(date, 'EEEEE', { locale: zhCN }),
              }}
              defaultMonth={value ? parse(value.from) : today}
              selected={
                value
                  ? { from: parse(value.from), to: parse(value.to) }
                  : undefined
              }
              onSelect={handleSelect}
              disabled={{ after: today }}
              autoFocus
            />
            <div className='flex items-center justify-between gap-2 border-t px-3 py-2'>
              <span className='text-xs text-muted-foreground'>
                {value
                  ? `共 ${span} 天 · 点击日期选择范围`
                  : '未选时间：统计全部数据'}
              </span>
              <div className='flex items-center gap-1'>
                <Button
                  variant='ghost'
                  size='sm'
                  className='h-7 text-xs'
                  onClick={() => {
                    onChange({ from: todayStr, to: todayStr })
                    setOpen(false)
                  }}
                >
                  今天
                </Button>
                <Button
                  variant='ghost'
                  size='sm'
                  className='h-7 text-xs'
                  disabled={!value}
                  onClick={() => {
                    onChange(null)
                    setOpen(false)
                  }}
                >
                  全部
                </Button>
              </div>
            </div>
          </PopoverContent>
        </Popover>

        <Button
          variant='ghost'
          size='icon'
          className='size-7 rounded-s-none'
          disabled={!canStepNext}
          onClick={() => step(1)}
          title={span > 1 ? `往后 ${span} 天` : '后一天'}
        >
          <ChevronRight className='size-4' />
        </Button>
      </div>

      {value && (
        <Button
          variant='ghost'
          size='sm'
          className='h-7 gap-1 px-2 text-xs text-muted-foreground'
          onClick={() => onChange(null)}
          title='清除时间筛选'
        >
          <X className='size-3.5' />
          清除
        </Button>
      )}
    </div>
  )
}
