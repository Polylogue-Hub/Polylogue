import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, type User, type UserDirectoryEntry } from '../api'

interface SessionCtx {
  user: User | null
  loading: boolean
  users: UserDirectoryEntry[]
  setUser(u: User | null): void
  refresh(): Promise<void>
  who(id: string | null): { name: string; short: string; color: string; kind: 'human' | 'ai'; role?: string } | null
}

const Ctx = createContext<SessionCtx | null>(null)

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [directory, setDirectory] = useState<{ owner: string; users: UserDirectoryEntry[] } | null>(null)
  const userId = user?.id
  const currentUser = useRef(userId)
  currentUser.current = userId
  const users = directory?.owner === userId ? directory?.users ?? [] : []

  const refresh = useCallback(async () => {
    if (!userId) return
    const entries = await api.users()
    if (currentUser.current === userId) setDirectory({ owner: userId, users: entries })
  }, [userId])

  useEffect(() => {
    api.me().then(setUser).catch(() => setUser(null)).finally(() => setLoading(false))
  }, [])
  useEffect(() => { if (user) refresh().catch(() => {}) }, [user, refresh])

  const who = useCallback<SessionCtx['who']>((id) => {
    if (!id) return null
    const u = users.find((x) => x.id === id)
    if (u) return { name: u.name, short: u.short, color: u.color, kind: 'human' }
    return null
  }, [users])

  const value = useMemo(() => ({ user, loading, users, setUser, refresh, who }), [user, loading, users, refresh, who])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useSession() {
  const s = useContext(Ctx)
  if (!s) throw new Error('useSession 必须在 SessionProvider 里使用')
  return s
}
