import { createFileRoute } from '@tanstack/react-router'
import { OrderStatsPage } from '@/features/orders/order-stats'

export const Route = createFileRoute('/_authenticated/order-stats/')({
  component: OrderStatsPage,
})
