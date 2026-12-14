import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { DatabaseBackup } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { restoreDatabase } from '@/lib/api'

/** 恢复数据库按钮：选 .db 文件 → 二次确认 → 上传覆盖（后端自动备份当前库） */
export function RestoreDbButton() {
  const inputRef = useRef<HTMLInputElement>(null)
  const [pendingFile, setPendingFile] = useState<File | null>(null)
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)

  function pickFile(file: File | undefined) {
    if (!file) return
    if (!file.name.toLowerCase().endsWith('.db')) {
      toast.error('请选择 .db 数据库文件')
      return
    }
    setPendingFile(file)
    setOpen(true)
  }

  async function handleConfirm() {
    if (!pendingFile) return
    setLoading(true)
    const loadingToast = toast.loading('正在恢复数据库…')
    try {
      const res = await restoreDatabase(pendingFile)
      toast.success(`恢复成功。${res.note}`, { id: loadingToast, duration: 10000 })
      setOpen(false)
      setPendingFile(null)
      // 提示需重启后，主动刷新页面让前端重新拉数据
      setTimeout(() => window.location.reload(), 1500)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '恢复失败', { id: loadingToast })
      setLoading(false)
    }
  }

  return (
    <>
      <input
        ref={inputRef}
        type='file'
        accept='.db'
        className='hidden'
        onChange={(e) => {
          pickFile(e.target.files?.[0])
          if (inputRef.current) inputRef.current.value = ''
        }}
      />
      <Button
        variant='outline'
        size='sm'
        onClick={() => inputRef.current?.click()}
      >
        <DatabaseBackup className='me-1 size-4' />
        恢复数据库
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={(v) => {
          setOpen(v)
          if (!v) setPendingFile(null)
        }}
        title='恢复数据库'
        desc={
          <div className='space-y-2'>
            <p>
              即将用 <strong>{pendingFile?.name}</strong> 覆盖当前数据库。
            </p>
            <p className='text-destructive font-medium'>
              此操作会替换全部业务数据（订单、商品、客户等）。当前数据库会自动备份为 .db.bak。
            </p>
            <p>确认无误后请点「确认恢复」，恢复完成后需重启 server 容器使新库完全生效。</p>
          </div>
        }
        confirmText='确认恢复'
        destructive
        isLoading={loading}
        handleConfirm={handleConfirm}
      />
    </>
  )
}
