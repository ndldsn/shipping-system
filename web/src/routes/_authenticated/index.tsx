import { createFileRoute } from '@tanstack/react-router'
import { DailyBoard } from '@/features/dashboard/daily-board'

export const Route = createFileRoute('/_authenticated/')({
  component: DailyBoard,
})
