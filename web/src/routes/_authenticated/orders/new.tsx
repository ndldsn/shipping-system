import { createFileRoute } from '@tanstack/react-router'
import { OrderCreatePage } from '@/features/orders/order-create'

export const Route = createFileRoute('/_authenticated/orders/new')({
  component: OrderCreatePage,
})
