import * as React from 'react'
import { CheckIcon, ChevronDownIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'
import { filterComboOptions } from './combo-options'

export interface ComboInputProps
  extends Omit<React.ComponentProps<'input'>, 'value' | 'onChange'> {
  value: string
  onValueChange: (value: string) => void
  options: string[]
  /** 下拉按钮的无障碍标签 */
  toggleLabel?: string
}

/**
 * 可输入 + 可下拉选择控件（替代原生 datalist）。
 * 解决原生 `<input list>` 选定值后因前缀/子串过滤导致再次点击无法弹出全部选项的问题。
 */
export function ComboInput({
  value,
  onValueChange,
  options,
  className,
  disabled,
  toggleLabel = '展开选项',
  onFocus,
  onClick,
  onKeyDown,
  ref,
  ...inputProps
}: ComboInputProps) {
  const [open, setOpen] = React.useState(false)
  const [filtering, setFiltering] = React.useState(false)
  const [activeIndex, setActiveIndex] = React.useState(-1)
  const containerRef = React.useRef<HTMLDivElement>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)

  const setInputRef = React.useCallback(
    (node: HTMLInputElement | null) => {
      inputRef.current = node
      if (typeof ref === 'function') ref(node)
      else if (ref) ref.current = node
    },
    [ref],
  )

  const displayOptions = React.useMemo(
    () => filterComboOptions(options, value, filtering),
    [options, value, filtering],
  )
  const hasAnyOptions = React.useMemo(
    () => options.some((opt) => Boolean(opt)),
    [options],
  )

  React.useEffect(() => {
    if (!open) return
    const handlePointerDown = (e: PointerEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) {
        setOpen(false)
        setFiltering(false)
        setActiveIndex(-1)
      }
    }
    document.addEventListener('pointerdown', handlePointerDown)
    return () => document.removeEventListener('pointerdown', handlePointerDown)
  }, [open])

  function openAll() {
    if (disabled) return
    setOpen(true)
    setFiltering(false)
    setActiveIndex(-1)
  }

  function selectOption(opt: string) {
    onValueChange(opt)
    setOpen(false)
    setFiltering(false)
    setActiveIndex(-1)
  }

  return (
    <div ref={containerRef} className='relative'>
      <Input
        ref={setInputRef}
        value={value}
        disabled={disabled}
        autoComplete='off'
        role='combobox'
        aria-expanded={open && displayOptions.length > 0}
        aria-autocomplete='list'
        className={cn(hasAnyOptions && 'pe-8', className)}
        onFocus={(e) => {
          openAll()
          onFocus?.(e)
        }}
        onClick={(e) => {
          // 已聚焦状态再次点击时，onFocus 不会重复触发，需在这里重新打开全部选项
          if (!open) openAll()
          onClick?.(e)
        }}
        onChange={(e) => {
          onValueChange(e.target.value)
          setOpen(true)
          setFiltering(true)
          setActiveIndex(-1)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            if (!open) {
              e.preventDefault()
              openAll()
              return
            }
            if (displayOptions.length > 0) {
              e.preventDefault()
              setActiveIndex((prev) =>
                prev < displayOptions.length - 1 ? prev + 1 : 0,
              )
            }
          } else if (e.key === 'ArrowUp' && open && displayOptions.length > 0) {
            e.preventDefault()
            setActiveIndex((prev) =>
              prev > 0 ? prev - 1 : displayOptions.length - 1,
            )
          } else if (e.key === 'Enter' && open && activeIndex >= 0) {
            const picked = displayOptions[activeIndex]
            if (picked !== undefined) {
              e.preventDefault()
              selectOption(picked)
            }
          } else if (e.key === 'Escape' && open) {
            e.preventDefault()
            setOpen(false)
            setFiltering(false)
            setActiveIndex(-1)
          }
          onKeyDown?.(e)
        }}
        {...inputProps}
      />
      {hasAnyOptions && (
        <button
          type='button'
          tabIndex={-1}
          disabled={disabled}
          aria-label={toggleLabel}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (disabled) return
            if (open) {
              setOpen(false)
              setFiltering(false)
              setActiveIndex(-1)
            } else {
              openAll()
              inputRef.current?.focus()
            }
          }}
          className='absolute inset-y-0 end-0 flex w-8 items-center justify-center text-muted-foreground hover:text-foreground disabled:pointer-events-none disabled:opacity-50'
        >
          <ChevronDownIcon
            className={cn('size-4 transition-transform', open && 'rotate-180')}
          />
        </button>
      )}
      {open && displayOptions.length > 0 && (
        <div
          role='listbox'
          className='absolute top-full left-0 z-30 mt-1 max-h-52 w-full overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md'
        >
          {displayOptions.map((opt, idx) => {
            const selected = opt === value
            const highlighted = idx === activeIndex
            return (
              <button
                key={opt}
                type='button'
                role='option'
                aria-selected={selected}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => selectOption(opt)}
                className={cn(
                  'relative flex w-full cursor-default items-center rounded-sm py-1.5 ps-2 pe-7 text-left text-sm select-none hover:bg-accent hover:text-accent-foreground',
                  highlighted && 'bg-accent text-accent-foreground',
                  selected && 'font-medium',
                )}
              >
                <span className='truncate'>{opt}</span>
                {selected && (
                  <CheckIcon className='absolute inset-e-2 size-3.5 text-primary' />
                )}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
