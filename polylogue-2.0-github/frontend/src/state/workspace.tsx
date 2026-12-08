import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react'
import {
  ws,
  type Agent,
  type AgentRun,
  type RunnerAgent,
  type RunnerEvent,
  type ApprovalItem,
  type ConnStatus,
  type Post,
  type ProviderPreset,
  type RoomEventItem,
  type Session,
  type SessionEvent,
  type SessionFile,
  type SessionMemory,
  type SessionSummary,
  type Task,
  type TaskBranch,
  type UserPreferences,
  type WorktreeItem,
} from '../api'
import { useSession } from './session'
import { useToast } from './toast'

const EMPTY_PREFS: UserPreferences = { default_agent_ids: [], session_flows: {}, session_targets: {} }

interface Workspace {
  agents: Agent[]
  sessions: SessionSummary[]
  presets: ProviderPreset[]
  prefs: UserPreferences
  refreshAgents(): Promise<void>
  refreshSessions(): Promise<void>
  updatePrefs(patch: Partial<UserPreferences>): Promise<void>
}
const Ctx = createContext<Workspace | null>(null)

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { user } = useSession()
  return <WorkspaceData key={user?.id} signedIn={Boolean(user)}>{children}</WorkspaceData>
}

function WorkspaceData({ children, signedIn }: { children: ReactNode; signedIn: boolean }) {
  const [agents, setAgents] = useState<Agent[]>([])
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [presets, setPresets] = useState<ProviderPreset[]>([])
  const [prefs, setPrefs] = useState<UserPreferences>(EMPTY_PREFS)
  const lastSyncRef = useRef(0)

  const refreshAgents = useCallback(async () => { setAgents(await ws.agents()) }, [])
  const refreshSessions = useCallback(async () => { setSessions(await ws.sessions()) }, [])
  const refreshPrefs = useCallback(async () => { setPrefs(await ws.preferences()) }, [])
  const updatePrefs = useCallback(async (patch: Partial<UserPreferences>) => {
    setPrefs((cur) => ({
      default_agent_ids: patch.default_agent_ids ?? cur.default_agent_ids,
      session_flows: patch.session_flows ? { ...cur.session_flows, ...patch.session_flows } : cur.session_flows,
      session_targets: patch.session_targets ? { ...cur.session_targets, ...patch.session_targets } : cur.session_targets,
    }))
    try {
      const saved = await ws.savePreferences(patch)
      setPrefs(saved)
    } catch { /* 兼容旧后端时保留本地状态 */ }
  }, [])

  useEffect(() => {
    if (!signedIn) return
    lastSyncRef.current = Date.now()
    refreshAgents().catch(() => {})
    refreshSessions().catch(() => {})
    refreshPrefs().catch(() => {})
    ws.presets().then(setPresets).catch(() => {})

    const syncOnResume = () => {
      if (document.visibilityState === 'hidden') return
      const now = Date.now()
      if (now - lastSyncRef.current < 8000) return
      lastSyncRef.current = now
      refreshAgents().catch(() => {})
      refreshSessions().catch(() => {})
      refreshPrefs().catch(() => {})
    }
    window.addEventListener('focus', syncOnResume)
    document.addEventListener('visibilitychange', syncOnResume)
    return () => {
      window.removeEventListener('focus', syncOnResume)
      document.removeEventListener('visibilitychange', syncOnResume)
    }
  }, [signedIn, refreshAgents, refreshSessions, refreshPrefs])

  const value = useMemo(
    () => ({ agents, sessions, presets, prefs, refreshAgents, refreshSessions, updatePrefs }),
    [agents, sessions, presets, prefs, refreshAgents, refreshSessions, updatePrefs],
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
export function useWorkspace() {
  const v = useContext(Ctx)
  if (!v) throw new Error('useWorkspace 必须在 WorkspaceProvider 里使用')
  return v
}

/* ---------------- 单个合作房间：事件归并 ---------------- */

export interface Bench {
  agentRuns: AgentRun[]
  runnerAgents: RunnerAgent[]
  snapshotVersion: number
  session: Session | null
  posts: Post[]
  tasks: Task[]
  files: SessionFile[]
  branches: TaskBranch[]
  worktrees: WorktreeItem[]
  approvals: ApprovalItem[]
  events: RoomEventItem[]
  memory: SessionMemory | null
}
const empty: Bench = { agentRuns: [], runnerAgents: [], snapshotVersion: 0, session: null, posts: [], tasks: [], files: [], branches: [], worktrees: [], approvals: [], events: [], memory: null }

function upsert<T extends { id: string }>(list: T[], x: T): T[] {
  const i = list.findIndex((y) => y.id === x.id)
  if (i < 0) return [...list, x]
  const copy = list.slice()
  copy[i] = x
  return copy
}

function reducer(s: Bench, e: SessionEvent | { type: 'reset' }): Bench {
  switch (e.type) {
    case 'reset': return empty
    case 'snapshot':
      return {
        ...s,
        session: e.session,
        agentRuns: e.agent_runs ?? [],
        runnerAgents: e.runner_agents ?? [],
        snapshotVersion: s.snapshotVersion + 1,
        posts: e.posts,
        tasks: e.tasks,
        files: e.files,
        branches: e.branches ?? [],
        worktrees: e.worktrees ?? [],
        approvals: e.approvals ?? [],
        events: e.events ?? [],
        memory: e.memory ?? null,
      }
    case 'runner_agents': return { ...s, runnerAgents: e.runner_agents }
    case 'agent_run': {
      const existing = s.agentRuns.find(run => run.id === e.agent_run.id)
      if (existing && existing.last_seq > e.agent_run.last_seq) return s
      return { ...s, agentRuns: upsert(s.agentRuns, e.agent_run) }
    }
    case 'session': return { ...s, session: e.session }
    case 'post': return { ...s, posts: upsert(s.posts, e.post) }
    case 'task': return { ...s, tasks: upsert(s.tasks, e.task) }
    case 'task_delta': return { ...s, tasks: s.tasks.map((t) => (t.id === e.id ? { ...t, content: t.content + e.delta } : t)) }
    case 'file': return { ...s, files: upsert(s.files, e.file) }
    case 'file_removed': return { ...s, files: s.files.filter((f) => f.id !== e.id) }
    case 'presence':
      return s.session ? { ...s, session: { ...s.session, members: s.session.members.map((m) => ({ ...m, online: e.online.includes(m.user_id) })) } } : s
    case 'memory': return { ...s, memory: e.memory }
    case 'branches':
      return {
        ...s,
        branches: e.branches,
        session: s.session ? { ...s.session, active_branch_id: e.active_branch_id } : s.session,
      }
    case 'worktree': return { ...s, worktrees: upsert(s.worktrees, e.worktree) }
    case 'approval': {
      const existing = s.approvals.find((item) => item.id === e.approval.id)
      if (existing && existing.status !== 'pending' && e.approval.status === 'pending') return s
      return { ...s, approvals: upsert(s.approvals, e.approval) }
    }
    case 'approval_synced':
      return {
        ...s,
        approvals: s.approvals.map((item) =>
          item.id === e.approval_id
            ? {
                ...item,
                status: e.status,
                decision: e.decision,
                decided_by: e.decided_by,
                decided_by_name: e.decided_by_name,
                decided_device: e.decided_device,
                decided_at: e.decided_at,
              }
            : item,
        ),
      }
    case 'room_event': return { ...s, events: upsert(s.events, e.event).slice(-60) }
    case 'error':
    case 'test_run':
    case 'intent_conflict':
    case 'combo_verification':
    case 'private_verify_requested':
    case 'private_verify_updated':
    case 'private_verify_completed':
    case 'review_conclusion':
    case 'review_stale':
    case 'reviews_updated':
      return s
    default: return s
  }
}

export function useBench(sessionId: string) {
  const toast = useToast()
  const { refreshSessions } = useWorkspace()
  const [bench, dispatch] = useReducer(reducer, empty)
  const [conn, setConn] = useState<{ status: ConnStatus; reason?: string }>({ status: 'connecting' })
  const listeners = useRef(new Set<(event: RunnerEvent) => void>())
  const subscribeRuns = useCallback((listener: (event: RunnerEvent) => void) => {
    listeners.current.add(listener)
    return () => { listeners.current.delete(listener) }
  }, [])
  // 服务端推来的房间事件（不含运行过程的增量），供未读提示判断
  const eventListeners = useRef(new Set<(event: SessionEvent) => void>())
  const subscribeEvents = useCallback((listener: (event: SessionEvent) => void) => {
    eventListeners.current.add(listener)
    return () => { eventListeners.current.delete(listener) }
  }, [])
  const refreshRef = useRef(refreshSessions)
  refreshRef.current = refreshSessions

  useEffect(() => {
    dispatch({ type: 'reset' })
    let active = true
    const c = ws.connectSession(sessionId, {
      onStatus: (status, reason) => {
        if (!active) return
        setConn({ status, reason })
        if (status === 'closed') {
          dispatch({ type: 'reset' })
          refreshRef.current().catch(() => {})
        }
      },
      onEvent: (e) => {
        if (!active) return
        if (e.type === 'agent_run_event' || e.type === 'agent_run_delta') {
          listeners.current.forEach(listener => listener(e))
          return
        }
        if (e.type === 'error') toast(e.message)
        eventListeners.current.forEach(listener => listener(e))
        dispatch(e)
      },
    })
    return () => { active = false; c.close(); refreshRef.current().catch(() => {}) }
  }, [sessionId, toast])

  const apply = useCallback((e: SessionEvent) => dispatch(e), [])
  return { ...bench, conn, apply, subscribeRuns, subscribeEvents }
}
