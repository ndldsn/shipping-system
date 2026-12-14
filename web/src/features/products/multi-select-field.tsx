import { useState } from 'react'
import { X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import {
  addMultiValue,
  parseMultiValue,
  removeMultiValue,
  toggleMultiValue,
} from './multi-value'

type MultiSelectFieldProps = {
  label: string
  value: string
  onChange: (value: string) => void
  options: string[]
  placeholder?: string
}

/** 多选字段：候选值点选 + 自定义输入，值以逗号分隔字符串持久化。 */
export function MultiSelectField({
  label,
  value,
  onChange,
  options,
  placeholder,
}: MultiSelectFieldProps) {
  const [draft, setDraft] = useState('')
  const selected = parseMultiValue(value)

  function commit(next: string[]) {
    onChange(next.join(','))
  }

  function addDraft() {
    const next = addMultiValue(selected, draft)
    if (next.length !== selected.length) commit(next)
    setDraft('')
  }

  return (
    <div className='grid gap-1.5'>
      <Label>{label}</Label>
      <div className='flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border p-1.5'>
        {selected.length === 0 ? (
          <span className='px-1 text-xs text-muted-foreground'>
            未选择，可点下方选项或输入自定义值
          </span>
        ) : (
          selected.map((item) => (
            <Badge key={item} variant='secondary' className='gap-1'>
              {item}
              <button
                type='button'
                aria-label={`移除 ${item}`}
                onClick={() => commit(removeMultiValue(selected, item))}
                className='rounded-sm opacity-70 transition-opacity hover:opacity-100'
              >
                <X className='size-3' />
              </button>
            </Badge>
          ))
        )}
      </div>
      {options.length > 0 && (
        <div className='flex max-h-24 flex-wrap gap-1.5 overflow-y-auto'>
          {options.map((opt) => {
            const active = selected.includes(opt)
            return (
              <button
                type='button'
                key={opt}
                onClick={() => commit(toggleMultiValue(selected, opt))}
                className={cn(
                  'rounded-md border px-2 py-1 text-xs transition-colors',
                  active
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'hover:bg-accent hover:text-accent-foreground',
                )}
              >
                {opt}
              </button>
            )
          })}
        </div>
      )}
      <div className='flex gap-1.5'>
        <Input
          value={draft}
          placeholder={placeholder ?? '输入独特值（支持逗号批量添加）'}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              addDraft()
            }
          }}
        />
        <Button
          type='button'
          variant='outline'
          size='sm'
          onClick={addDraft}
          disabled={!draft.trim()}
        >
          添加
        </Button>
      </div>
    </div>
  )
}
