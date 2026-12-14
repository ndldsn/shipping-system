import { createFileRoute } from '@tanstack/react-router'
import { OrderDetailPage } from '@/features/orders/order-detail'

export const Route = createFileRoute('/_authenticated/orders/$orderId')({
  component: OrderDetailPage,
})
