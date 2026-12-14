import { createFileRoute } from '@tanstack/react-router'
import { StallsPage } from '@/features/stalls/stalls-page'

export const Route = createFileRoute('/_authenticated/stalls/')({
  component: StallsPage,
})
