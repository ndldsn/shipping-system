import { createFileRoute } from '@tanstack/react-router'
import { BaseDataPage } from '@/features/base/base-page'

export const Route = createFileRoute('/_authenticated/base/')({
  component: BaseDataPage,
})
