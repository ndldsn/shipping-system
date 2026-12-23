import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { userEvent } from 'vitest/browser'
import { UserAuthForm } from './user-auth-form'

const setUserMock = vi.fn()
const setAccessTokenMock = vi.fn()
const navigate = vi.fn()

vi.mock('@/stores/auth-store', () => ({
  useAuthStore: () => ({
    auth: { setUser: setUserMock, setAccessToken: setAccessTokenMock },
  }),
}))

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-router')>()
  return { ...actual, useNavigate: () => navigate }
})

describe('UserAuthForm', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders username, password and login button', async () => {
    const screen = await render(<UserAuthForm />)
    await expect
      .element(screen.getByRole('textbox', { name: /^用户名$/ }))
      .toBeInTheDocument()
    await expect
      .element(screen.getByLabelText(/^密码$/))
      .toBeInTheDocument()
    await expect
      .element(screen.getByRole('button', { name: /^登录$/ }))
      .toBeInTheDocument()
  })

  it('shows validation messages when submitting an empty form', async () => {
    const screen = await render(<UserAuthForm />)
    await userEvent.click(screen.getByRole('button', { name: /^登录$/ }))
    await expect
      .element(screen.getByText('请输入用户名'))
      .toBeInTheDocument()
    await expect
      .element(screen.getByText('密码至少 8 位'))
      .toBeInTheDocument()
  })
})
