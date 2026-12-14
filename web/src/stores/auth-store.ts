import { create } from 'zustand'
import { getCookie, setCookie, removeCookie } from '@/lib/cookies'

const ACCESS_TOKEN = 'thisisjustarandomstring'
/** 双写 localStorage：预览面板等 iframe 环境可能禁用 cookie，避免登录态丢失被弹回登录页 */
const LS_ACCESS_TOKEN = 'wb_access_token'

function readPersistedToken(): string {
  try {
    const raw =
      getCookie(ACCESS_TOKEN) ??
      (typeof localStorage !== 'undefined' ? localStorage.getItem(LS_ACCESS_TOKEN) : null)
    return raw ? JSON.parse(raw) : ''
  } catch {
    return ''
  }
}

function persistToken(accessToken: string): void {
  const raw = JSON.stringify(accessToken)
  setCookie(ACCESS_TOKEN, raw)
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(LS_ACCESS_TOKEN, raw)
  } catch {
    /* ignore quota / privacy mode */
  }
}

function clearPersistedToken(): void {
  removeCookie(ACCESS_TOKEN)
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(LS_ACCESS_TOKEN)
  } catch {
    /* ignore */
  }
}

interface AuthUser {
  accountNo: string
  email: string
  role: string[]
  exp: number
}

interface AuthState {
  auth: {
    user: AuthUser | null
    setUser: (user: AuthUser | null) => void
    accessToken: string
    setAccessToken: (accessToken: string) => void
    resetAccessToken: () => void
    reset: () => void
  }
}

export const useAuthStore = create<AuthState>()((set) => {
  return {
    auth: {
      user: null,
      setUser: (user) =>
        set((state) => ({ ...state, auth: { ...state.auth, user } })),
      accessToken: readPersistedToken(),
      setAccessToken: (accessToken) =>
        set((state) => {
          persistToken(accessToken)
          return { ...state, auth: { ...state.auth, accessToken } }
        }),
      resetAccessToken: () =>
        set((state) => {
          clearPersistedToken()
          return { ...state, auth: { ...state.auth, accessToken: '' } }
        }),
      reset: () =>
        set((state) => {
          clearPersistedToken()
          return {
            ...state,
            auth: { ...state.auth, user: null, accessToken: '' },
          }
        }),
    },
  }
})
