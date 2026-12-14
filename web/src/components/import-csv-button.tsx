import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { importCsv } from '@/lib/api'

interface ImportCsvButtonProps {
  kind: 'orders' | 'products' | 'customers'
  label?: string
  onImported?: () => void
}

/** 通用 CSV 导入按钮：选文件 → 上传解析 → 提示结果 */
export function ImportCsvButton({
  kind,
  label = '导入 CSV',
  onImported,
}: ImportCsvButtonProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [loading, setLoading] = useState(false)

  async function handleFile(file: File | undefined) {
    if (!file) return
    if (!file.name.toLowerCase().endsWith('.csv')) {
      toast.error('请选择 .csv 文件')
      return
    }
    setLoading(true)
    const loadingToast = toast.loading('正在导入…')
    try {
      const res = await importCsv(kind, file)
      toast.success(
        `导入完成：成功 ${res.created} 条，跳过 ${res.skipped} 条（共 ${res.total} 条）`,
        { id: loadingToast }
      )
      if (res.errors?.length) {
        toast.warning(`前几条错误：${res.errors.join('；')}`, { duration: 8000 })
      }
      onImported?.()
    } catch (e) {
      toast.error(
        e && typeof e === 'object' && 'response' in e
          ? '导入失败，请检查 CSV 格式'
          : e instanceof Error
            ? e.message
            : '导入失败',
        { id: loadingToast }
      )
    } finally {
      setLoading(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  return (
    <>
      <input
        ref={inputRef}
        type='file'
        accept='.csv,text/csv'
        className='hidden'
        onChange={(e) => handleFile(e.target.files?.[0])}
      />
      <Button
        variant='outline'
        size='sm'
        disabled={loading}
        onClick={() => inputRef.current?.click()}
      >
        <Upload className='me-1 size-4' />
        {loading ? '导入中…' : label}
      </Button>
    </>
  )
}
