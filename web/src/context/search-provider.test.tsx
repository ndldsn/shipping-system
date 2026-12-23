import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from 'vitest-browser-react'
import { userEvent } from 'vitest/browser'
import { SearchProvider } from '@/context/search-provider'

const PLACEHOLDER = '搜订单号 / 运单号 / 款名 / 微信名 / 客户 / 档口…'

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>()
  return { ...actual, useNavigate: () => vi.fn() }
})

vi.mock('@/context/theme-provider', () => ({
  useTheme: () => ({ setTheme: vi.fn() }),
}))

async function renderWithSearchProvider() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return await render(
    <QueryClientProvider client={client}>
      <SearchProvider>{null}</SearchProvider>
    </QueryClientProvider>
  )
}

describe('SearchProvider and CommandMenu', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('opens the command palette with Ctrl+K', async () => {
    const screen = await renderWithSearchProvider()
    await expect
      .element(screen.getByPlaceholder(PLACEHOLDER))
      .not.toBeInTheDocument()

    await userEvent.keyboard('{Control>}k{/Control}')

    await expect
      .element(screen.getByPlaceholder(PLACEHOLDER))
      .toBeInTheDocument()
  })

  it('closes the palette with Escape', async () => {
    const screen = await renderWithSearchProvider()
    await userEvent.keyboard('{Control>}k{/Control}')
    await expect
      .element(screen.getByPlaceholder(PLACEHOLDER))
      .toBeInTheDocument()

    await userEvent.keyboard('{Escape}')

    await expect
      .element(screen.getByPlaceholder(PLACEHOLDER))
      .not.toBeInTheDocument()
  })
})
