import { createFileRoute } from '@tanstack/react-router'
import { ShipmentsPage } from '@/features/orders/shipments'

export const Route = createFileRoute('/_authenticated/shipments/')({
  component: ShipmentsPage,
})
