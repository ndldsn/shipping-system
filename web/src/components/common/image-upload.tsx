import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { uploadFile } from '@/lib/api'

export function ImageUpload({
  label,
  value,
  onChange,
  hint,
}: {
  label: string
  value: string
  onChange: (url: string) => void
  hint?: string
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)

  async function handleFile(file: File) {
    setUploading(true)
    try {
      const { url } = await uploadFile(file)
      onChange(url)
      toast.success('照片已上传')
    } catch {
      toast.error('上传失败，请重试')
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className='grid gap-1.5'>
      <Label>{label}</Label>
      <div className='flex items-center gap-2'>
        <input
          ref={inputRef}
          type='file'
          accept='image/*'
          className='hidden'
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void handleFile(f)
            e.target.value = ''
          }}
        />
        <Button
          type='button'
          variant='outline'
          size='sm'
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
        >
          {uploading ? '上传中…' : value ? '重新上传' : '上传照片'}
        </Button>
        {value && (
          <>
            <a href={value} target='_blank' rel='noreferrer' className='text-xs text-primary underline'>
              查看
            </a>
            <Button type='button' variant='ghost' size='sm' onClick={() => onChange('')}>
              移除
            </Button>
          </>
        )}
        <Input value={value} readOnly className='hidden' />
      </div>
      {value && (
        <img
          src={value}
          alt={label}
          className='h-20 w-20 rounded-md border object-cover'
        />
      )}
      {hint && <p className='text-xs text-muted-foreground'>{hint}</p>}
    </div>
  )
}
