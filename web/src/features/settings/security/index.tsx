import { ContentSection } from '../components/content-section'
import { SecurityForm } from './security-form'

export function SettingsSecurity() {
  return (
    <ContentSection
      title='修改密码'
      desc='更新当前账号的登录密码，修改后其他设备需使用新密码重新登录。'
    >
      <SecurityForm />
    </ContentSection>
  )
}
