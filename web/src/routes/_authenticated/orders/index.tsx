import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { OrdersListPage } from '@/features/orders/orders-list'

export const Route = createFileRoute('/_authenticated/orders/')({
  validateSearch: z.object({
    q: z.string().optional().catch(undefined),
  }),
  component: OrdersListPage,
})
