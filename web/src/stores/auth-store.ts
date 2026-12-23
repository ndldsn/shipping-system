import { create } from 'zustand'
import { getCookie, setCookie, removeCookie } from '@/lib/cookies'

const ACCESS_TOKEN = 'thisisjustarandomstring'

function readPersistedToken(): string {
  try {
    const raw = getCookie(ACCESS_TOKEN)
    return raw ? JSON.parse(raw) : ''
  } catch {
    return ''
  }
}

function persistToken(accessToken: string): void {
  setCookie(ACCESS_TOKEN, JSON.stringify(accessToken))
}

function clearPersistedToken(): void {
  removeCookie(ACCESS_TOKEN)
}

interface AuthUser {
  accountNo: string
  email: string
  role: string[]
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
