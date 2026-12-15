import { createFileRoute } from '@tanstack/react-router'
import { PickupPage } from '@/features/pickup/pickup-page'

export const Route = createFileRoute('/_authenticated/pickup/')({
  component: PickupPage,
})
