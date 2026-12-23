import { toast } from 'sonner'
import { Database, Download, ShieldAlert } from 'lucide-react'
import { RestoreDbButton } from '@/components/restore-db-button'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { downloadBackup } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'
import { ContentSection } from '../components/content-section'

export function SettingsBackup() {
  const user = useAuthStore((state) => state.auth.user)
  const isAdmin = user?.role?.includes('admin') ?? false

  async function handleBackup() {
    const loading = toast.loading('正在生成数据库快照…')
    try {
      await downloadBackup()
      toast.success('数据库备份已开始下载', { id: loading })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '备份失败', {
        id: loading,
      })
    }
  }

  return (
    <ContentSection
      title='备份与恢复'
      desc='导出当前数据库快照，或用 .db 备份恢复全部业务数据。'
    >
      <div className='space-y-4'>
        {!isAdmin && (
          <div className='flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive'>
            <ShieldAlert className='mt-0.5 size-4 shrink-0' />
            <span>备份与恢复仅管理员可操作；当前账号没有权限。</span>
          </div>
        )}

        <Card>
          <CardHeader className='pb-3'>
            <CardTitle className='flex items-center gap-2 text-sm'>
              <Download className='size-4 text-muted-foreground' />
              备份数据库
            </CardTitle>
            <CardDescription>
              通过 SQLite VACUUM INTO 生成一致性快照，下载为 .db 文件。
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button
              variant='outline'
              size='sm'
              disabled={!isAdmin}
              onClick={handleBackup}
            >
              备份数据库
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className='pb-3'>
            <CardTitle className='flex items-center gap-2 text-sm'>
              <Database className='size-4 text-muted-foreground' />
              恢复数据库
            </CardTitle>
            <CardDescription>
              上传 .db 文件覆盖当前库；恢复前自动生成时间戳备份，失败自动回滚。
            </CardDescription>
          </CardHeader>
          <CardContent className='space-y-2'>
            <RestoreDbButton />
            <p className='text-xs text-muted-foreground'>
              恢复期间系统进入维护模式，其他请求会短暂返回 503；完成后页面会自动刷新。
            </p>
          </CardContent>
        </Card>
      </div>
    </ContentSection>
  )
}
