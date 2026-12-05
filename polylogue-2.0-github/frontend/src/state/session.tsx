import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  api,
  type OwnerTransferPending,
  type User,
  type UserDirectoryEntry,
  type UserEvent,
} from '../api'
import { useToast } from './toast'

export interface AppNotification {
  id: string
  kind: 'approval' | 'verify' | 'conflict' | 'transfer' | 'role' | 'review_stale' | 'info'
  title: string
  body: string
  sessionId?: string
  refId?: string
  at: string
  read: boolean
}

type UserEventListener = (ev: UserEvent) => void

interface SessionCtx {
  user: User | null
  loading: boolean
  users: UserDirectoryEntry[]
  pendingTransfer: OwnerTransferPending | null
  notifications: AppNotification[]
  unreadCount: number
  setUser(u: User | null): void
  refresh(): Promise<void>
  refreshTransfer(): Promise<void>
  markAllRead(): void
  markRead(id: string): void
  pushNotice(n: Omit<AppNotification, 'id' | 'at' | 'read'>): void
  subscribeUserEvents(fn: UserEventListener): () => void
  who(id: string | null): { name: string; short: string; color: string; kind: 'human' | 'ai'; role?: string } | null
}

const Ctx = createContext<SessionCtx | null>(null)
let noticeSeq = 1

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [directory, setDirectory] = useState<{ owner: string; users: UserDirectoryEntry[] } | null>(null)
  const [pendingTransfer, setPendingTransfer] = useState<OwnerTransferPending | null>(null)
  const [notifications, setNotifications] = useState<AppNotification[]>([])
  const listenersRef = useRef(new Set<UserEventListener>())
  const toast = useToast()
  const nav = useNavigate()
  const loc = useLocation()
  const locRef = useRef(loc.pathname)
  locRef.current = loc.pathname

  const userId = user?.id
  const currentUser = useRef(userId)
  currentUser.current = userId
  const users = directory?.owner === userId ? directory?.users ?? [] : []

  useEffect(() => { setNotifications([]); setPendingTransfer(null) }, [userId])

  const pushNotice = useCallback((n: Omit<AppNotification, 'id' | 'at' | 'read'>) => {
    setNotifications((prev) => [
      { ...n, id: `n_${Date.now()}_${noticeSeq++}`, at: new Date().toISOString(), read: false },
      ...prev,
    ].slice(0, 60))
  }, [])

  const markAllRead = useCallback(() => {
    setNotifications((prev) => prev.map((x) => ({ ...x, read: true })))
  }, [])

  const markRead = useCallback((id: string) => {
    setNotifications((prev) => prev.map((x) => (x.id === id ? { ...x, read: true } : x)))
  }, [])

  const subscribeUserEvents = useCallback((fn: UserEventListener) => {
    listenersRef.current.add(fn)
    return () => { listenersRef.current.delete(fn) }
  }, [])

  const refresh = useCallback(async () => {
    if (!userId) return
    const entries = await api.users()
    if (currentUser.current === userId) setDirectory({ owner: userId, users: entries })
  }, [userId])

  const refreshTransfer = useCallback(async () => {
    if (!userId) { setPendingTransfer(null); return }
    try {
      const res = await api.getOwnerTransfer()
      if (currentUser.current === userId) setPendingTransfer(res.pending)
    } catch {
      if (currentUser.current === userId) setPendingTransfer(null)
    }
  }, [userId])

  useEffect(() => {
    api.me().then(setUser).catch(() => setUser(null)).finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    if (!user || user.needs_migration) return
    refresh().catch(() => {})
    refreshTransfer().catch(() => {})
  }, [user, refresh, refreshTransfer])

  /* 用户级 WebSocket：实时撤权、主管理员转让通知、跨设备审批同步、借出验收、待复核 */
  useEffect(() => {
    if (!user || user.needs_migration) return
    const conn = api.connectUser({
      onStatus(status) {
        if (status === 'closed') setUser(null)
      },
      onEvent(ev) {
        listenersRef.current.forEach((fn) => fn(ev))
        switch (ev.type) {
          case 'hello':
            setUser((cur) => (cur ? { ...cur, ...ev.user } : ev.user))
            break
          case 'role_changed':
            setUser((cur) => {
              if (!cur || cur.id !== ev.user_id) return cur
              return { ...cur, role: ev.new_role, is_admin: ev.new_role === 'owner' || ev.new_role === 'admin' }
            })
            if (ev.close_admin_ui) {
              toast('你的授权管理员权限已被撤销')
              pushNotice({ kind: 'role', title: '管理员权限已撤销', body: '你的角色已变更为普通成员，管理页面已关闭。' })
              if (locRef.current.startsWith('/admin')) {
                nav('/me', { replace: true })
              }
            } else if (ev.new_role === 'owner') {
              toast('你已成为团队主管理员')
              pushNotice({ kind: 'role', title: '已成为主管理员', body: '主管理员身份转让已生效。' })
            } else if (ev.new_role === 'admin') {
              toast(ev.old_role === 'owner' ? '你的角色已变更为授权管理员' : '你已被授予授权管理员权限')
              pushNotice({ kind: 'role', title: '角色已更新', body: '你现在是授权管理员，可管理日常邀请码与成员。' })
            }
            refreshTransfer().catch(() => {})
            break
          case 'admin_notice': {
            const verb = ev.action === 'admin.grant' ? '授予' : '撤销'
            pushNotice({
              kind: 'role',
              title: `管理员权限变更`,
              body: `${ev.actor_name} 已${verb} ${ev.target_name} 的授权管理员权限`,
            })
            break
          }
          case 'owner_transfer_pending':
            setPendingTransfer(ev.transfer)
            toast(`${ev.transfer.from_user_name} 发起将主管理员转让给你`)
            pushNotice({
              kind: 'transfer',
              title: '收到主管理员转让请求',
              body: `${ev.transfer.from_user_name} 希望将团队主管理员转让给你，请确认或婉拒。`,
            })
            break
          case 'approval_requested':
            pushNotice({
              kind: 'approval',
              title: `待你审批：${ev.approval.title}`,
              body: `${ev.approval.agent_name} · ${ev.approval.command || ev.approval.detail || ''}`,
              sessionId: ev.session_id,
              refId: ev.approval.id,
            })
            break
          case 'approval_synced': {
            const byMe = ev.decided_by === currentUser.current
            const verb = ev.decision === 'reject' ? '拒绝' : ev.decision === 'once' ? '仅本次放行' : '批准'
            toast(byMe ? `已由你在 ${ev.decided_device || '其他设备'} 上${verb}` : ev.message)
            break
          }
          case 'private_verify_requested':
            pushNotice({
              kind: 'verify',
              title: `私有验收申请：${ev.verification.test_suite_name}`,
              body: `${ev.verification.requester_name} 请求验收提交 ${ev.verification.candidate_sha.slice(0, 8)}`,
              sessionId: ev.verification.session_id,
              refId: ev.verification.id,
            })
            break
          case 'private_verify_completed':
            toast(`私有验收完成：${ev.verification.test_suite_name}（${ev.verification.result?.passed ? '通过' : '未通过'}）`)
            pushNotice({
              kind: 'verify',
              title: `私有验收结果已返回`,
              body: `${ev.verification.test_suite_name}：${ev.verification.result?.sanitized_summary ?? ''}`,
              sessionId: ev.verification.session_id,
              refId: ev.verification.id,
            })
            break
          case 'review_stale':
            pushNotice({
              kind: 'review_stale',
              title: '审阅结论需复核',
              body: `「${ev.conclusion.text.slice(0, 48)}」受新提交 ${ev.reason.to_sha.slice(0, 8)} 影响`,
              sessionId: ev.session_id,
              refId: ev.conclusion.id,
            })
            break
          case 'intent_conflict':
            pushNotice({
              kind: 'conflict',
              title: '检测到接口意图冲突',
              body: `房间内发现 ${ev.conflicts.length} 对任务接口依赖/修改存在冲突，建议运行四组合验证。`,
              sessionId: ev.session_id,
            })
            break
        }
      },
    })
    return () => conn.close()
  }, [user?.id, user?.needs_migration, nav, pushNotice, refreshTransfer, toast])

  const who = useCallback<SessionCtx['who']>((id) => {
    if (!id) return null
    const u = users.find((x) => x.id === id)
    if (u) return { name: u.name, short: u.short, color: u.color, kind: 'human', role: u.role }
    return null
  }, [users])

  const unreadCount = useMemo(() => notifications.filter((x) => !x.read).length, [notifications])

  const value = useMemo(
    () => ({
      user,
      loading,
      users,
      pendingTransfer,
      notifications,
      unreadCount,
      setUser,
      refresh,
      refreshTransfer,
      markAllRead,
      markRead,
      pushNotice,
      subscribeUserEvents,
      who,
    }),
    [user, loading, users, pendingTransfer, notifications, unreadCount, refresh, refreshTransfer, markAllRead, markRead, pushNotice, subscribeUserEvents, who],
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useSession() {
  const s = useContext(Ctx)
  if (!s) throw new Error('useSession 必须在 SessionProvider 里使用')
  return s
}
