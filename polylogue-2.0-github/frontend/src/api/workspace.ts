/**
 * 工作台接口。所有请求都从这里出去，页面和组件不直接调用 fetch。
 * 真实实现：httpWorkspace；模拟实现：workspaceMock.ts（VITE_MOCK=1 时使用）。
 */
import { apiUrl, req, wsUrl, type ConnStatus } from './client'
import type {
  Agent, AgentInput, AgentTestInput, AgentTestResult,
  Post, PostInput, ProviderPreset, Session, SessionEvent, SessionFile, SessionInvite, SessionSummary, Space, Task,
  ProviderBill, ProviderPricing, UsageRange, UserPreferences, WorkbenchUsage,
} from './types'
import { ApiError } from './types'

export interface CreateSessionInput {
  space: Space
  title?: string
  agent_ids: string[]
  repo_url?: string
  repo_name?: string
  base_branch?: string
  budget_cny?: number | null
}

export interface SessionPatchInput {
  title?: string
  repo_url?: string
  repo_name?: string
  base_branch?: string
  budget_cny?: number | null
}

export interface UploadOptions {
  shared: boolean
  onProgress?(ratio: number): void
  signal?: AbortSignal
}

export interface SessionConnection { close(): void }

export interface WorkspaceApi {
  /* Agent 与 API 配置 */
  presets(): Promise<ProviderPreset[]>
  preferences(): Promise<UserPreferences>
  savePreferences(patch: Partial<UserPreferences>): Promise<UserPreferences>
  agents(): Promise<Agent[]>
  createAgent(input: AgentInput): Promise<Agent>
  updateAgent(id: string, patch: Partial<Omit<AgentInput, 'api_key'>>): Promise<Agent>
  rotateAgentKey(id: string, api_key: string): Promise<Agent>
  deleteAgent(id: string): Promise<void>
  testAgent(input: AgentTestInput): Promise<AgentTestResult>
  billing(id: string, dates?: { start_date: string; end_date: string }): Promise<ProviderBill>
  providerPricing(): Promise<ProviderPricing>
  workbenchUsage(range: UsageRange): Promise<WorkbenchUsage>

  /* 会话 */
  sessions(): Promise<SessionSummary[]>
  createSession(input: CreateSessionInput): Promise<Session>
  session(id: string): Promise<Session>
  renameSession(id: string, title: string): Promise<Session>
  updateSession(id: string, patch: SessionPatchInput): Promise<Session>
  deleteSession(id: string, confirmPassword?: string): Promise<void>
  joinSession(code: string): Promise<Session>
  createInvite(sessionId: string): Promise<SessionInvite>
  removeMember(sessionId: string, userId: string): Promise<Session>
  addSessionAgent(sessionId: string, agentId: string): Promise<Session>
  setSessionAgent(sessionId: string, agentId: string, state: 'active' | 'paused'): Promise<Session>
  removeSessionAgent(sessionId: string, agentId: string): Promise<Session>

  /* 文件 */
  uploadFile(sessionId: string, file: File, opts: UploadOptions): Promise<SessionFile>
  updateFile(sessionId: string, fileId: string, patch: { shared: boolean }): Promise<SessionFile>
  deleteFile(sessionId: string, fileId: string): Promise<void>
  extractArchive(sessionId: string, fileId: string, paths: string[]): Promise<SessionFile[]>

  /* 消息与任务 */
  post(sessionId: string, input: PostInput): Promise<Post>
  cancelTask(sessionId: string, taskId: string): Promise<Task>
  retryTask(sessionId: string, taskId: string): Promise<Task>

  /* 高级设置 */
  /* 实时事件 */
  connectSession(sessionId: string, opts: { onEvent(e: SessionEvent): void; onStatus(s: ConnStatus, reason?: string): void }): SessionConnection
}

const enc = encodeURIComponent

function upload(sessionId: string, file: File, opts: UploadOptions): Promise<SessionFile> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', apiUrl(`/api/sessions/${enc(sessionId)}/files`))
    xhr.withCredentials = true
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) opts.onProgress?.(e.loaded / e.total) }
    xhr.onload = () => {
      const data = (() => { try { return JSON.parse(xhr.responseText) } catch { return null } })()
      if (xhr.status >= 200 && xhr.status < 300) resolve(data as SessionFile)
      else reject(new ApiError(xhr.status, data?.error?.code ?? 'upload_failed', data?.error?.message ?? `上传失败（${xhr.status}）`))
    }
    xhr.onerror = () => reject(new ApiError(0, 'network', '网络中断，文件没有上传完'))
    xhr.onabort = () => reject(new ApiError(0, 'aborted', '已取消上传'))
    const abort = () => xhr.abort()
    if (opts.signal?.aborted) { reject(new DOMException('上传已取消', 'AbortError')); return }
    opts.signal?.addEventListener('abort', abort, { once: true })
    xhr.onloadend = () => opts.signal?.removeEventListener('abort', abort)
    const form = new FormData()
    form.append('file', file, file.name)
    form.append('shared', String(opts.shared))
    xhr.send(form)
  })
}

function connect(sessionId: string, opts: { onEvent(e: SessionEvent): void; onStatus(s: ConnStatus, reason?: string): void }): SessionConnection {
  let ws: WebSocket | null = null
  let closed = false
  let attempt = 0
  let lastSeq: number | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const open = () => {
    opts.onStatus(attempt === 0 ? 'connecting' : 'reconnecting')
    const query = lastSeq !== null ? `?after_seq=${lastSeq}` : ''
    ws = new WebSocket(wsUrl(`/ws/sessions/${enc(sessionId)}${query}`))
    ws.onmessage = (ev) => {
      if (closed) return
      let event: SessionEvent
      try { event = JSON.parse(ev.data) as SessionEvent } catch { return }
      const seq = 'seq' in event && typeof event.seq === 'number' ? event.seq : null
      if (seq !== null) {
        if (event.type !== 'snapshot' && event.type !== 'replay_done' && lastSeq !== null && seq <= lastSeq) return
        lastSeq = Math.max(lastSeq ?? 0, seq)
      }
      if (event.type === 'snapshot' || event.type === 'replay_done') { attempt = 0; opts.onStatus('open') }
      opts.onEvent(event)
    }
    ws.onclose = (ev) => {
      ws = null
      if (closed) return
      if (ev.code === 4401) return opts.onStatus('closed', '登录已过期，请重新登录')
      if (ev.code === 4404) return opts.onStatus('closed', '合作房间不存在或你已被移出')
      attempt++
      opts.onStatus('reconnecting')
      timer = setTimeout(open, Math.min(1000 * 2 ** (attempt - 1), 10000))
    }
  }
  open()
  return { close() { closed = true; clearTimeout(timer); ws?.close() } }
}

export const httpWorkspace: WorkspaceApi = {
  presets: () => req('GET', '/api/providers'),
  preferences: () => req<UserPreferences>('GET', '/api/preferences').catch(() => ({ default_agent_ids: [], session_targets: {} })),
  savePreferences: (patch) => req<UserPreferences>('PATCH', '/api/preferences', patch).catch(() => ({
    default_agent_ids: patch.default_agent_ids ?? [],
    session_targets: patch.session_targets ?? {},
  })),
  agents: () => req('GET', '/api/agents'),
  createAgent: (input) => req('POST', '/api/agents', input),
  updateAgent: (id, patch) => req('PATCH', `/api/agents/${enc(id)}`, patch),
  rotateAgentKey: (id, api_key) => req('PUT', `/api/agents/${enc(id)}/key`, { api_key }),
  deleteAgent: (id) => req('DELETE', `/api/agents/${enc(id)}`),
  testAgent: (input) => req('POST', '/api/agents/test', input),
  billing: (id, dates) => req('GET', `/api/agents/${enc(id)}/billing${dates ? '?' + new URLSearchParams(dates) : ''}`),
  providerPricing: () => req('GET', '/api/workbench/pricing/apikey-fan'),
  workbenchUsage: (range) => req('GET', `/api/workbench/usage?range=${range}`),

  sessions: () => req('GET', '/api/sessions'),
  createSession: (input) => req('POST', '/api/sessions', input),
  session: (id) => req('GET', `/api/sessions/${enc(id)}`),
  renameSession: (id, title) => req('PATCH', `/api/sessions/${enc(id)}`, { title }),
  updateSession: (id, patch) => req('PATCH', `/api/sessions/${enc(id)}`, patch),
  deleteSession: (id, confirmPassword) => req('DELETE', `/api/sessions/${enc(id)}${confirmPassword ? '?confirm=true' : ''}`, confirmPassword ? { confirm_password: confirmPassword } : undefined),
  joinSession: (code) => req('POST', '/api/sessions/join', { code }),
  createInvite: (id) => req('POST', `/api/sessions/${enc(id)}/invites`),
  removeMember: (id, userId) => req('DELETE', `/api/sessions/${enc(id)}/members/${enc(userId)}`),
  addSessionAgent: (id, agentId) => req('POST', `/api/sessions/${enc(id)}/agents`, { agent_id: agentId }),
  setSessionAgent: (id, agentId, state) => req('PATCH', `/api/sessions/${enc(id)}/agents/${enc(agentId)}`, { state }),
  removeSessionAgent: (id, agentId) => req('DELETE', `/api/sessions/${enc(id)}/agents/${enc(agentId)}`),

  uploadFile: upload,
  updateFile: (id, fileId, patch) => req('PATCH', `/api/sessions/${enc(id)}/files/${enc(fileId)}`, patch),
  deleteFile: (id, fileId) => req('DELETE', `/api/sessions/${enc(id)}/files/${enc(fileId)}`),
  extractArchive: (id, fileId, paths) => req('POST', `/api/sessions/${enc(id)}/files/${enc(fileId)}/extract`, { paths }),

  post: (id, input) => req('POST', `/api/sessions/${enc(id)}/posts`, input),
  cancelTask: (id, taskId) => req('POST', `/api/sessions/${enc(id)}/tasks/${enc(taskId)}/cancel`),
  retryTask: (id, taskId) => req('POST', `/api/sessions/${enc(id)}/tasks/${enc(taskId)}/retry`),

  connectSession: connect,
}
