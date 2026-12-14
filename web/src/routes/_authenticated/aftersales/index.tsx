import { createFileRoute } from '@tanstack/react-router'
import { AftersalesPage } from '@/features/orders/aftersales'

export const Route = createFileRoute('/_authenticated/aftersales/')({
  component: AftersalesPage,
})
