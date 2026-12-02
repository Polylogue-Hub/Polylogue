/**
 * 协作工作台扩展接口客户端：等待室、任务分支、Worktree、审批队列、共享记忆确认与导出、团队 Agent 池、插件与技能、费用分摊。
 */
import {
  ApiError,
  type ApprovalDecision,
  type ApprovalItem,
  type BranchStatus,
  type InviteTtl,
  type PoolAgent,
  type Session,
  type SessionInvite,
  type TaskBranch,
  type WorktreeItem,
} from './types'
import { req } from './client'
import type {
  AllBills,
  CostOverview,
  Extension,
  ExtensionImport,
  ExtensionScope,
  MemoryItem,
  MemoryKind,
  MemoryScope,
  SessionMemory,
  SessionPolicy,
} from './v12'
import { lobbySimulate, lobbyStore, lobbyTouch, mockAgentsForLobby, toLobbyAgent } from './workspaceMock'

const USE_MOCK = import.meta.env.VITE_MOCK !== '0'

export class NotReadyError extends Error {
  constructor(public feature: string) { super(`${feature}需要升级后端后才能使用`) }
}

export interface V12Api {
  /* 邀请码 */
  createSessionInvite(sessionId: string, ttl_days: InviteTtl): Promise<SessionInvite>
  /* 等待室与协作规则 */
  offerAgents(sessionId: string, agentIds: string[]): Promise<Session>
  setReady(sessionId: string, ready: boolean): Promise<Session>
  selectAgents(sessionId: string, agentIds: string[]): Promise<Session>
  setExpected(sessionId: string, n: number | null): Promise<Session>
  setPolicy(sessionId: string, patch: Partial<SessionPolicy>): Promise<Session>
  startSession(sessionId: string): Promise<Session>
  /* 任务分支 */
  branches(sessionId: string): Promise<{ active_branch_id: string | null; branches: TaskBranch[] }>
  createBranch(sessionId: string, input: { branch_id?: string; title?: string; branch_name?: string; base_branch?: string; status?: BranchStatus; switch?: boolean }): Promise<TaskBranch>
  updateBranch(sessionId: string, branchId: string, patch: { title?: string; branch_name?: string; status?: BranchStatus; switch?: boolean }): Promise<TaskBranch>
  /* Worktree */
  worktrees(sessionId: string): Promise<WorktreeItem[]>
  upsertWorktree(sessionId: string, input: {
    worktree_branch: string
    status?: 'coding' | 'review' | 'idle'
  } & Partial<Pick<WorktreeItem, 'agent_id' | 'agent_name' | 'branch_id' | 'base_branch' |
    'files_changed' | 'additions' | 'deletions' | 'commits_ahead' | 'ci_status' | 'conflict_status' | 'diff_preview'>>): Promise<WorktreeItem>
  mergeWorktree(sessionId: string, worktreeId: string, reason?: string): Promise<WorktreeItem>
  rejectWorktree(sessionId: string, worktreeId: string, reason?: string): Promise<WorktreeItem>
  /* 危险命令与 Git Push 审批队列 */
  approvals(sessionId: string): Promise<ApprovalItem[]>
  createApproval(sessionId: string, input: { kind?: ApprovalItem['kind']; risk?: ApprovalItem['risk']; title: string; command: string; detail?: string; agent_id?: string; agent_name?: string; node_name?: string; branch_id?: string; task_id?: string }): Promise<ApprovalItem>
  decideApproval(sessionId: string, approvalId: string, decision: ApprovalDecision, note?: string): Promise<ApprovalItem>
  /* 共享记忆 */
  memory(sessionId: string): Promise<SessionMemory>
  addMemory(sessionId: string, input: { content: string; kind: MemoryKind; scope: MemoryScope; expires_at?: string | null; confirmed?: boolean }): Promise<MemoryItem>
  updateMemory(sessionId: string, id: string, patch: { content?: string; pinned?: boolean; confirmed?: boolean }): Promise<MemoryItem>
  confirmMemory(sessionId: string, id: string): Promise<MemoryItem>
  exportMemory(sessionId: string): Promise<{ filename: string; markdown: string }>
  forgetMemory(sessionId: string, id: string): Promise<void>
  /* 团队 Agent 池 */
  agentPool(): Promise<PoolAgent[]>
  /* 插件与技能 */
  extensions(): Promise<Extension[]>
  importExtension(input: ExtensionImport): Promise<Extension>
  uploadSkill(file: File, scope?: ExtensionScope): Promise<Extension>
  updateExtension(id: string, patch: { enabled?: boolean; scope?: ExtensionScope; agent_ids?: string[] }): Promise<Extension>
  removeExtension(id: string): Promise<void>
  /* 费用与账单 */
  costOverview(range: 'week' | 'month' | 'all'): Promise<CostOverview>
  allBills(dates?: { start_date: string; end_date: string }): Promise<AllBills>
}

/* ---------------- 真实后端 ---------------- */

const notFound = (e: unknown) => e instanceof ApiError &&
  (e.code === 'method_not_allowed' || (e.code === 'not_found' && e.message === '接口不存在'))
function guard<A extends unknown[], R>(feature: string, fn: (...a: A) => Promise<R>) {
  return async (...a: A): Promise<R> => {
    try { return await fn(...a) } catch (e) { if (notFound(e)) throw new NotReadyError(feature); throw e }
  }
}
const enc = encodeURIComponent

const httpV12: V12Api = {
  createSessionInvite: async (id, ttl_days) => {
    try { return await req('POST', `/api/sessions/${enc(id)}/invites`, { ttl_days }) }
    catch (e) { if (e instanceof ApiError && e.status === 422) return req('POST', `/api/sessions/${enc(id)}/invites`); throw e }
  },
  offerAgents: guard('等待室', (id, agent_ids) => req('PUT', `/api/sessions/${enc(id)}/lobby/offer`, { agent_ids })),
  setReady: guard('等待室', (id, ready) => req('PUT', `/api/sessions/${enc(id)}/lobby/ready`, { ready })),
  selectAgents: guard('等待室', (id, agent_ids) => req('PUT', `/api/sessions/${enc(id)}/lobby/selected`, { agent_ids })),
  setExpected: guard('等待室', (id, n) => req('PATCH', `/api/sessions/${enc(id)}/lobby`, { expected_members: n })),
  setPolicy: guard('协作规则', (id, patch) => req('PATCH', `/api/sessions/${enc(id)}/policy`, patch)),
  startSession: guard('等待室', (id) => req('POST', `/api/sessions/${enc(id)}/start`)),

  branches: guard('任务分支', (id) => req('GET', `/api/sessions/${enc(id)}/branches`)),
  createBranch: guard('任务分支', (id, input) => req('POST', `/api/sessions/${enc(id)}/branches`, input)),
  updateBranch: guard('任务分支', (id, bid, patch) => req('PATCH', `/api/sessions/${enc(id)}/branches/${enc(bid)}`, patch)),

  worktrees: guard('Worktree', (id) => req('GET', `/api/sessions/${enc(id)}/worktrees`)),
  upsertWorktree: guard('Worktree', (id, input) => req('POST', `/api/sessions/${enc(id)}/worktrees`, input)),
  mergeWorktree: guard('Worktree', (id, wid, reason) => req('POST', `/api/sessions/${enc(id)}/worktrees/${enc(wid)}/merge`, reason ? { reason } : {})),
  rejectWorktree: guard('Worktree', (id, wid, reason) => req('POST', `/api/sessions/${enc(id)}/worktrees/${enc(wid)}/reject`, reason ? { reason } : {})),

  approvals: guard('审批队列', (id) => req('GET', `/api/sessions/${enc(id)}/approvals`)),
  createApproval: guard('审批队列', (id, input) => req('POST', `/api/sessions/${enc(id)}/approvals`, input)),
  decideApproval: guard('审批队列', (id, aid, decision, note) => req('POST', `/api/sessions/${enc(id)}/approvals/${enc(aid)}/decide`, note ? { decision, note } : { decision })),

  memory: guard('共享记忆', (id) => req('GET', `/api/sessions/${enc(id)}/memory`)),
  addMemory: guard('共享记忆', (id, input) => req('POST', `/api/sessions/${enc(id)}/memory`, input)),
  updateMemory: guard('共享记忆', (id, mid, patch) => req('PATCH', `/api/sessions/${enc(id)}/memory/${enc(mid)}`, patch)),
  confirmMemory: guard('共享记忆', (id, mid) => req('POST', `/api/sessions/${enc(id)}/memory/${enc(mid)}/confirm`)),
  exportMemory: guard('共享记忆导出', (id) => req('GET', `/api/sessions/${enc(id)}/memory/export?format=json`)),
  forgetMemory: guard('共享记忆', (id, mid) => req('DELETE', `/api/sessions/${enc(id)}/memory/${enc(mid)}`)),

  agentPool: guard('团队 Agent 池', () => req('GET', '/api/agents/pool')),

  extensions: guard('插件与技能', () => req('GET', '/api/extensions')),
  importExtension: guard('插件与技能', (input) => req('POST', '/api/extensions', input)),
  uploadSkill: guard('插件与技能', async (file: File, scope: ExtensionScope = 'personal') => {
    const form = new FormData()
    form.append('file', file)
    form.append('scope', scope)
    const res = await fetch(`${import.meta.env.VITE_API_BASE ?? ''}/api/extensions/upload`, { method: 'POST', body: form, credentials: 'include' })
    const data = await res.json().catch(() => null)
    if (!res.ok) throw new ApiError(res.status, data?.error?.code ?? 'http_error', data?.error?.message ?? `上传失败（${res.status}）`)
    return data as Extension
  }),
  updateExtension: guard('插件与技能', (id, patch) => req('PATCH', `/api/extensions/${enc(id)}`, patch)),
  removeExtension: guard('插件与技能', (id) => req('DELETE', `/api/extensions/${enc(id)}`)),

  costOverview: guard('会话费用', (range) => req('GET', `/api/workbench/costs?range=${range}`)),
  allBills: guard('供应商账单', (dates) => req('GET', `/api/billing/accounts${dates ? '?' + new URLSearchParams(dates) : ''}`)),
}

/* ---------------- 模拟后端 ---------------- */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const clone = <T,>(x: T): T => structuredClone(x)
const delay = async <T,>(v: T, ms = 120): Promise<T> => { await sleep(ms); return clone(v) }
const nowIso = () => new Date().toISOString()
const agoIso = (min: number) => new Date(Date.now() - min * 60000).toISOString()
let n = 9000
const nid = (p: string) => `${p}${(n++).toString(36)}`
const ME = 'u_lin'

function lobbyOf(id: string) {
  const st = lobbyStore(id)
  if (!st.session.lobby) throw new ApiError(409, 'not_lobby', '房间已经开始协作')
  return st
}

const branchMap = new Map<string, { active: string | null; list: TaskBranch[] }>()
function branchesOf(rid: string) {
  let entry = branchMap.get(rid)
  if (!entry) {
    const b1: TaskBranch = { id: 'br_refund', session_id: rid, title: '退款幂等与重试', branch_name: 'feat/refund-idem', base_branch: 'main', status: 'active', created_by: ME, created_at: agoIso(90), updated_at: agoIso(5) }
    const b2: TaskBranch = { id: 'br_checkout', session_id: rid, title: '收银台 UI 改版', branch_name: 'feat/checkout-v2', base_branch: 'main', status: 'active', created_by: 'u_zhe', created_at: agoIso(120), updated_at: agoIso(20) }
    const b3: TaskBranch = { id: 'br_webhook', session_id: rid, title: 'Webhook 签名校验', branch_name: 'fix/webhook-sig', base_branch: 'main', status: 'review', created_by: 'u_yu', created_at: agoIso(200), updated_at: agoIso(40) }
    const b4: TaskBranch = { id: 'br_go', session_id: rid, title: '升级 Go 1.23', branch_name: 'chore/go-1.23', base_branch: 'main', status: 'merged', created_by: ME, created_at: agoIso(1500), updated_at: agoIso(900) }
    entry = { active: b1.id, list: [b1, b2, b3, b4] }
    branchMap.set(rid, entry)
  }
  return entry
}

const wtMap = new Map<string, WorktreeItem[]>()
function wtsOf(rid: string): WorktreeItem[] {
  let list = wtMap.get(rid)
  if (!list) {
    list = [
      { id: 'wt_codex', session_id: rid, branch_id: 'br_refund', agent_id: 'ag_analyst', agent_name: 'Codex', agent_color: '#2f8f6f', owner_id: 'u_zhe', owner_name: '阿哲', worktree_branch: 'wt/codex-refund', base_branch: 'main', status: 'coding', files_changed: 5, additions: 128, deletions: 31, commits_ahead: 4, ci_status: 'running', conflict_status: 'clean', diff_preview: '@@ -58,9 +58,20 @@ func (s *Service) Refund(ctx context.Context, req RefundReq)\n-  order, err := s.repo.Get(ctx, req.OrderID)\n+  key := "refund:idem:" + req.IdempotencyKey\n+  ok, err := s.rdb.SetNX(ctx, key, "1", 24*time.Hour).Result()\n+  if err != nil { return nil, err }\n+  if !ok { return s.repo.LastResult(ctx, req.IdempotencyKey) }', created_at: agoIso(30), updated_at: agoIso(2) },
      { id: 'wt_gemini', session_id: rid, branch_id: 'br_webhook', agent_id: 'ag_vision', agent_name: 'Gemini', agent_color: '#4a73d9', owner_id: ME, owner_name: '林', worktree_branch: 'wt/gemini-ratelimit', base_branch: 'main', status: 'review', files_changed: 3, additions: 64, deletions: 12, commits_ahead: 2, ci_status: 'passed', conflict_status: 'clean', diff_preview: '@@ -12,4 +12,18 @@ func VerifyWebhook(sig string, body []byte) bool\n+  mac := hmac.New(sha256.New, secret)\n+  mac.Write(body)\n+  return hmac.Equal(mac.Sum(nil), decoded)', created_at: agoIso(80), updated_at: agoIso(10) },
      { id: 'wt_claude', session_id: rid, branch_id: 'br_refund', agent_id: 'ag_reader', agent_name: 'Claude', agent_color: '#c9744a', owner_id: 'u_yu', owner_name: '小雨', worktree_branch: 'wt/claude-review', base_branch: 'main', status: 'idle', files_changed: 0, additions: 0, deletions: 0, commits_ahead: 0, ci_status: 'none', conflict_status: 'clean', diff_preview: '', created_at: agoIso(90), updated_at: agoIso(15) },
    ]
    wtMap.set(rid, list)
  }
  return list
}

const apMap = new Map<string, ApprovalItem[]>()
function apsOf(rid: string): ApprovalItem[] {
  let list = apMap.get(rid)
  if (!list) {
    list = [
      { id: 'ap_push', session_id: rid, branch_id: 'br_refund', agent_name: 'Codex', agent_color: '#2f8f6f', owner_id: 'u_zhe', owner_name: '阿哲', node_name: '阿哲的节点', kind: 'git_push', risk: 'high', title: 'Git Push 触发 CI', command: 'git push origin wt/codex-refund:feat/refund-idem --force-with-lease', detail: '将 worktree 推送到远端以触发 CI 测试', status: 'pending', requested_by: 'u_zhe', created_at: agoIso(4) },
      { id: 'ap_cmd', session_id: rid, branch_id: 'br_refund', agent_name: 'Codex', agent_color: '#2f8f6f', owner_id: 'u_zhe', owner_name: '阿哲', node_name: '阿哲的节点', kind: 'shell_command', risk: 'high', title: '高危终端命令', command: 'rm -rf ./migrations/tmp && make db-reset', detail: '清理临时迁移目录并重建测试库', status: 'pending', requested_by: 'u_zhe', created_at: agoIso(2) },
    ]
    apMap.set(rid, list)
  }
  return list
}

const memories = new Map<string, SessionMemory>()
function memOf(id: string): SessionMemory {
  let m = memories.get(id)
  if (!m) {
    m = {
      profile: { static: ['金额一律用 int64 分，禁止 float', '外部调用统一走 pkg/httpx，带超时与熔断'], dynamic: ['正在推进退款幂等与重试', '准备收银台 UI 改版评审'], updated_at: agoIso(8) },
      items: [
        { id: nid('m_'), scope: 'session', kind: 'decision', content: '金额一律用 int64 分，禁止 float。', source: { author: '林' }, created_at: agoIso(120), updated_at: agoIso(120), expires_at: null, superseded_by: null, pinned: true, confirmed: true, confirmed_by: '林' },
        { id: nid('m_'), scope: 'session', kind: 'fact', content: '外部调用统一走 pkg/httpx，带超时与熔断。', source: { author: '小雨' }, created_at: agoIso(80), updated_at: agoIso(80), expires_at: null, superseded_by: null, pinned: false, confirmed: true, confirmed_by: '小雨' },
        { id: nid('m_'), scope: 'session', kind: 'decision', content: '幂等 key 写入 DB 失败时必须回滚删除 Redis key，防止重试被永久拦截。', source: { author: 'Gemini 审查' }, created_at: agoIso(10), updated_at: agoIso(10), expires_at: null, superseded_by: null, pinned: false, confirmed: false, confirmed_by: null },
        { id: nid('m_'), scope: 'session', kind: 'todo', content: '补充并发压测用例 TestRefund_ConcurrentSameKey', source: { author: '林' }, created_at: agoIso(15), updated_at: agoIso(15), expires_at: null, superseded_by: null, pinned: false, confirmed: true, confirmed_by: '林' },
      ],
      context_tokens: 2180,
    }
    memories.set(id, m)
  }
  return m
}

let extensions: Extension[] = [
  { id: 'ext_memory', kind: 'builtin', name: '共享记忆', description: '读取和写入房间共享架构约定、已确认决策与成员长期偏好。', version: '2.0', source: 'Polylogue 内置', scope: 'team', owner_name: '团队', enabled: true, agent_ids: ['ag_reader', 'ag_analyst', 'ag_review', 'ag_vision'], tools: ['memory.recall', 'memory.export'], status: 'ok', error: null, permissions: [], created_at: agoIso(9000) },
  { id: 'ext_gitlab', kind: 'mcp', name: 'GitLab', description: '查询 MR、Issue、CI 日志与仓库变更。', version: '1.2', source: 'https://mcp.acme.cn/gitlab', scope: 'team', owner_name: '林', mine: true, enabled: true, agent_ids: ['ag_reader', 'ag_analyst'], tools: ['list_mr', 'get_ci_log', 'read_file'], status: 'ok', error: null, permissions: ['network'], created_at: agoIso(600) },
  { id: 'ext_pg', kind: 'mcp', name: 'Postgres（只读）', description: 'staging 库只读查询，辅助排查对账与迁移问题。', version: '1.0', source: 'https://mcp.acme.cn/pg-ro', scope: 'team', owner_name: '小雨', mine: false, enabled: true, agent_ids: ['ag_analyst'], tools: ['query_readonly', 'describe_table'], status: 'ok', error: null, permissions: ['network'], created_at: agoIso(500) },
  { id: 'ext_pci', kind: 'skill', name: '支付合规检查', description: 'PCI-DSS 规则校验与敏感字段脱敏清单。', version: '1.4', source: '团队 SKILL.md', scope: 'team', owner_name: '林', mine: true, enabled: true, agent_ids: ['ag_review'], tools: [], status: 'ok', error: null, permissions: ['files'], created_at: agoIso(400) },
  { id: 'ext_go', kind: 'skill', name: 'Go 代码规范', description: '团队错误处理、上下文传播与 lint 约定。', version: '2.0', source: 'GitHub', scope: 'team', owner_name: '小雨', mine: false, enabled: true, agent_ids: ['ag_analyst', 'ag_review'], tools: [], status: 'ok', error: null, permissions: [], created_at: agoIso(300) },
]

const mockV12: V12Api = {
  async createSessionInvite(id, ttl_days) {
    const code = Array.from({ length: 6 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('')
    const st = lobbyStore(id)
    if (st.session.phase === 'lobby') lobbySimulate(id)
    return delay({ code, session_id: id, expires_at: ttl_days == null ? null : new Date(Date.now() + ttl_days * 86400000).toISOString(), link: `polylogue://join/${code}` })
  },
  async offerAgents(id, agentIds) {
    const st = lobbyOf(id); const lb = st.session.lobby!
    const m = lb.members.find((x) => x.user_id === ME)!
    m.offered = agentIds
    const mine = mockAgentsForLobby().filter((a) => agentIds.includes(a.id)).map(toLobbyAgent)
    lb.candidates = [...lb.candidates.filter((c) => c.owner_id !== ME), ...mine]
    lb.selected = lb.selected.filter((sid) => lb.candidates.some((c) => c.agent_id === sid))
    lobbyTouch(id); return delay(st.session)
  },
  async setReady(id, ready) { const st = lobbyOf(id); st.session.lobby!.members.find((x) => x.user_id === ME)!.ready = ready; lobbyTouch(id); return delay(st.session) },
  async selectAgents(id, agentIds) { const st = lobbyOf(id); st.session.lobby!.selected = agentIds; lobbyTouch(id); return delay(st.session) },
  async setExpected(id, nMembers) { const st = lobbyOf(id); st.session.lobby!.expected_members = nMembers; lobbyTouch(id); return delay(st.session) },
  async setPolicy(id, patch) { const st = lobbyStore(id); st.session.policy = { ...st.session.policy!, ...patch }; if (patch.approval_mode) st.session.approval_mode = patch.approval_mode; lobbyTouch(id); return delay(st.session) },
  async startSession(id) {
    const st = lobbyOf(id); const lb = st.session.lobby!
    if (!lb.selected.length) throw new ApiError(400, 'no_agents', '至少选一个 Agent 进入协作')
    st.session.agents = lb.candidates.filter((c) => lb.selected.includes(c.agent_id)).map((c) => ({ agent_id: c.agent_id, owner_id: c.owner_id, owner_name: c.owner_name, name: c.name,
      short: c.short, color: c.color, role: c.role, model: c.model, state: 'active' as const, health: c.health, capabilities: c.capabilities, mine: c.owner_id === ME }))
    st.session.phase = 'active'
    lb.started_at = nowIso()
    lobbyTouch(id); return delay(st.session)
  },

  async branches(id) { const b = branchesOf(id); return delay({ active_branch_id: b.active, branches: b.list }) },
  async createBranch(id, input) {
    const b = branchesOf(id)
    if (input.branch_id) {
      const found = b.list.find((x) => x.id === input.branch_id)
      if (!found) throw new ApiError(404, 'branch_not_found', '任务分支不存在')
      if (input.status) found.status = input.status
      if (input.title) found.title = input.title
      if (input.switch !== false) b.active = found.id
      found.updated_at = nowIso()
      return delay(found)
    }
    const item: TaskBranch = { id: nid('br_'), session_id: id, title: input.title || '新任务分支', branch_name: input.branch_name || `feat/${nid('t')}`, base_branch: input.base_branch || 'main', status: input.status || 'active', created_by: ME, created_at: nowIso(), updated_at: nowIso() }
    b.list.unshift(item)
    if (input.switch !== false) b.active = item.id
    return delay(item)
  },
  async updateBranch(id, bid, patch) {
    const b = branchesOf(id)
    const found = b.list.find((x) => x.id === bid)
    if (!found) throw new ApiError(404, 'branch_not_found', '任务分支不存在')
    Object.assign(found, { ...(patch.title ? { title: patch.title } : {}), ...(patch.status ? { status: patch.status } : {}), updated_at: nowIso() })
    if (patch.switch) b.active = bid
    return delay(found)
  },

  async worktrees(id) { return delay(wtsOf(id)) },
  async upsertWorktree(id, input) {
    const list = wtsOf(id)
    const wt: WorktreeItem = { id: nid('wt_'), session_id: id, agent_name: input.agent_name || 'Agent', agent_color: '#4a73d9', owner_id: ME, owner_name: '林', worktree_branch: input.worktree_branch, base_branch: input.base_branch || 'main', status: input.status || 'coding', files_changed: input.files_changed || 0, additions: input.additions || 0, deletions: input.deletions || 0, commits_ahead: input.commits_ahead || 0, ci_status: input.ci_status || 'none', conflict_status: input.conflict_status || 'clean', diff_preview: input.diff_preview || '', created_at: nowIso(), updated_at: nowIso() }
    list.unshift(wt)
    return delay(wt)
  },
  async mergeWorktree(id, wid, reason) {
    const wt = wtsOf(id).find((x) => x.id === wid)
    if (!wt) throw new ApiError(404, 'worktree_not_found', 'Worktree 不存在')
    wt.status = 'merged'; wt.merged_by_name = '林'; wt.review_note = reason ?? null; wt.updated_at = nowIso()
    return delay(wt)
  },
  async rejectWorktree(id, wid, reason) {
    const wt = wtsOf(id).find((x) => x.id === wid)
    if (!wt) throw new ApiError(404, 'worktree_not_found', 'Worktree 不存在')
    wt.status = 'rejected'; wt.rejected_by_name = '林'; wt.review_note = reason ?? '已退回修改'; wt.updated_at = nowIso()
    return delay(wt)
  },

  async approvals(id) { return delay(apsOf(id)) },
  async createApproval(id, input) {
    const item: ApprovalItem = { id: nid('ap_'), session_id: id, agent_name: input.agent_name || 'Codex', agent_color: '#2f8f6f', owner_id: ME, owner_name: '林', node_name: input.node_name || '本机节点', kind: input.kind || 'shell_command', risk: input.risk || 'high', title: input.title, command: input.command, detail: input.detail || '', status: 'pending', requested_by: ME, created_at: nowIso() }
    apsOf(id).unshift(item)
    return delay(item)
  },
  async decideApproval(id, aid, decision, note) {
    const item = apsOf(id).find((x) => x.id === aid)
    if (!item) throw new ApiError(404, 'approval_not_found', '审批项不存在')
    item.status = decision === 'approve' ? 'approved' : decision === 'reject' ? 'rejected' : 'once'
    item.decision = decision; item.decided_by = ME; item.decided_by_name = '林'; item.decision_note = note ?? null; item.decided_at = nowIso()
    return delay(item)
  },

  async memory(id) { return delay(memOf(id)) },
  async addMemory(id, input) {
    const m = memOf(id)
    const item: MemoryItem = { id: nid('m_'), ...input, expires_at: input.expires_at ?? null, source: { author: '林' }, created_at: nowIso(), updated_at: nowIso(), superseded_by: null, pinned: false, confirmed: input.confirmed ?? true, confirmed_by: '林' }
    m.items.unshift(item); return delay(item)
  },
  async updateMemory(id, mid, patch) { const m = memOf(id); const it = m.items.find((x) => x.id === mid)!; Object.assign(it, patch, { updated_at: nowIso(), ...(patch.confirmed ? { confirmed_by: '林' } : {}) }); return delay(it) },
  async confirmMemory(id, mid) { return mockV12.updateMemory(id, mid, { confirmed: true }) },
  async exportMemory(id) {
    const m = memOf(id)
    const md = `# POLYLOGUE\n\n## 已确认共识\n\n${m.items.filter((i) => i.confirmed !== false).map((i) => `- ${i.content}`).join('\n')}\n`
    return delay({ filename: 'POLYLOGUE.md', markdown: md })
  },
  async forgetMemory(id, mid) { const m = memOf(id); m.items = m.items.filter((x) => x.id !== mid) },

  async agentPool() {
    const mine: PoolAgent[] = mockAgentsForLobby().map((a) => ({
      ...a, owner_name: '林', owner_short: '林', owner_color: '#f4b860', mine: true, monthly_budget_cny: 500, month_cost_cny: 142.5, tags: ['架构规划', '代码审查'],
    }))
    const shared: PoolAgent[] = [
      { id: 'ag_yu_claude', owner_id: 'u_yu', owner_name: '小雨', owner_short: '雨', owner_color: '#7fd1b9', mine: false, name: 'Claude Sonnet', short: 'C', color: '#c9744a', role: '后端架构、Go 服务实现与单测编写', provider_id: 'anthropic', channel: 'official', model: 'claude-sonnet-4-5', capabilities: { input: ['text', 'image'], tools: true, context_tokens: 200000 }, health: 'ok', health_message: null, checked_at: agoIso(5), shared: true, tags: ['后端', 'Go', '测试编写'], monthly_budget_cny: 300, month_cost_cny: 148 },
      { id: 'ag_zhe_codex', owner_id: 'u_zhe', owner_name: '阿哲', owner_short: '哲', owner_color: '#9ab6ff', mine: false, name: 'Codex', short: 'X', color: '#2f8f6f', role: '功能实现、重构与 TS/React 界面开发', provider_id: 'openai', channel: 'official', model: 'gpt-5', capabilities: { input: ['text', 'image'], tools: true, context_tokens: 128000 }, health: 'ok', health_message: null, checked_at: agoIso(8), shared: true, tags: ['实现', '重构', 'TS / React'], monthly_budget_cny: 260, month_cost_cny: 241 },
    ]
    return delay([...mine, ...shared])
  },

  async extensions() { return delay(extensions) },
  async importExtension(input) {
    const name = input.mcp?.name || (input.text?.match(/^name:\s*(.+)$/m)?.[1]?.trim()) || input.url?.split('/').filter(Boolean).pop() || '新技能'
    const desc = input.text?.match(/^description:\s*(.+)$/m)?.[1]?.trim() ?? (input.kind === 'mcp' ? 'MCP 插件' : '导入的技能')
    const ext: Extension = { id: nid('ext_'), kind: input.kind, scope: input.scope ?? 'personal', owner_name: '林', mine: true, name, description: desc, version: null, source: input.url ?? (input.mcp ? 'http' : '粘贴的 SKILL.md'),
      enabled: true, agent_ids: [], tools: input.kind === 'mcp' ? ['tool_a', 'tool_b'] : [], status: 'ok', error: null, permissions: input.kind === 'mcp' ? ['network'] : ['files'], created_at: nowIso() }
    extensions = [...extensions, ext]; return delay(ext, 400)
  },
  async uploadSkill(file, scope = 'personal') { return mockV12.importExtension({ kind: 'skill', scope, text: `---\nname: ${file.name.replace(/\.(zip|md)$/i, '')}\ndescription: 从 ${file.name} 导入\n---\n\n技能说明` }) },
  async updateExtension(id, patch) { extensions = extensions.map((e) => (e.id === id ? { ...e, ...patch } : e)); return delay(extensions.find((e) => e.id === id)!) },
  async removeExtension(id) { extensions = extensions.filter((e) => e.id !== id) },

  async costOverview(range) {
    const days = range === 'week' ? 7 : range === 'month' ? 26 : 60
    const by_day = Array.from({ length: days }, (_, i) => ({ date: new Date(Date.now() - (days - 1 - i) * 86400000).toISOString().slice(0, 10), cost_cny: Math.round((0.8 + Math.abs(Math.sin(i * 1.7)) * 4.2) * 100) / 100 }))
    const sessions = [
      { session_id: 'r_pay', title: '支付网关重构 · 冲刺 23', space: 'team' as const, repo_name: 'acme/pay-gateway', budget_cny: 100, updated_at: agoIso(20), agents: [
        { agent_id: 'ag_reader', name: 'Claude Opus', color: '#c9744a', owner_id: 'u_lin', owner_name: '林', cost_cny: 18.42, requests: 14, priced_requests: 14, tokens: 182000, unpriced_reason: null },
        { agent_id: 'ag_analyst', name: 'Codex', color: '#2f8f6f', owner_id: 'u_zhe', owner_name: '阿哲', cost_cny: 12.61, requests: 11, priced_requests: 11, tokens: 146000, unpriced_reason: null },
        { agent_id: 'ag_vision', name: 'Gemini 2.5 Pro', color: '#4a73d9', owner_id: 'u_yu', owner_name: '小雨', cost_cny: 7.59, requests: 8, priced_requests: 8, tokens: 94000, unpriced_reason: null },
      ] },
      { session_id: 'r_poster', title: '收银台 UI 改版', space: 'team' as const, repo_name: 'acme/checkout-web', budget_cny: 80, updated_at: agoIso(120), agents: [
        { agent_id: 'ag_vision', name: 'Gemini 2.5 Pro', color: '#4a73d9', owner_id: 'u_lin', owner_name: '林', cost_cny: 9.05, requests: 11, priced_requests: 11, tokens: 120000, unpriced_reason: null },
        { agent_id: 'ag_review', name: 'DeepSeek V3', color: '#5b5ee0', owner_id: 'u_zhe', owner_name: '阿哲', cost_cny: 2.88, requests: 9, priced_requests: 9, tokens: 61000, unpriced_reason: null },
      ] },
    ].map((s) => ({ ...s, total_cny: Math.round(s.agents.reduce((a, x) => a + (x.cost_cny ?? 0), 0) * 100) / 100, requests: s.agents.reduce((a, x) => a + x.requests, 0),
      priced_requests: s.agents.reduce((a, x) => a + x.priced_requests, 0), tokens: s.agents.reduce((a, x) => a + x.tokens, 0) }))
    return delay({
      range,
      total_cny: Math.round(sessions.reduce((a, s) => a + (s.total_cny ?? 0), 0) * 100) / 100,
      unpriced_requests: 0,
      requests: sessions.reduce((a, s) => a + s.requests, 0),
      tokens: sessions.reduce((a, s) => a + s.tokens, 0),
      cache_read_tokens: 248000,
      cache_hit_ratio: 0.61,
      sessions,
      by_member: [
        { user_id: 'u_lin', name: '林', color: '#f4b860', billed_cny: 27.47, triggered_cny: 31.2, requests: 25, tokens: 302000 },
        { user_id: 'u_zhe', name: '阿哲', color: '#9ab6ff', billed_cny: 15.49, triggered_cny: 12.1, requests: 20, tokens: 207000 },
        { user_id: 'u_yu', name: '小雨', color: '#7fd1b9', billed_cny: 7.59, triggered_cny: 7.25, requests: 8, tokens: 94000 },
      ],
      by_provider: [
        { provider_id: 'anthropic', cost_cny: 18.42, requests: 14, tokens: 182000 },
        { provider_id: 'openai', cost_cny: 12.61, requests: 11, tokens: 146000 },
        { provider_id: 'gemini', cost_cny: 16.64, requests: 19, tokens: 214000 },
        { provider_id: 'deepseek', cost_cny: 2.88, requests: 9, tokens: 61000 },
      ],
      by_day,
    }, 220)
  },
  async allBills(dates) {
    const end = dates?.end_date ?? new Date().toISOString().slice(0, 10)
    const start = dates?.start_date ?? new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10)
    const series = (k: number) => Array.from({ length: 30 }, (_, i) => ({ date: new Date(Date.now() - (29 - i) * 86400000).toISOString().slice(0, 10), cost: Math.round(Math.abs(Math.sin(i * k)) * 80) / 100 }))
    return delay({ start_date: start, end_date: end, usd_cny_rate: 7.2, accounts: [
      { account_id: 'acc_fan', provider_id: 'apikey_fan', provider_label: 'APIKEY.FAN 中转站', key_hint: '••••7f2a', agent_names: ['DeepSeek V3'], status: 'ok', message: null, console_url: 'https://apikey.fan/console/usage', currency: 'USD', total_cost: 4.218, balance: 15.78, requests: 312, total_tokens: 2_410_000, daily: series(1.3) },
      { account_id: 'acc_openai', provider_id: 'openai', provider_label: 'OpenAI 官方', key_hint: '••••a91c', agent_names: ['Codex'], status: 'ok', message: null, console_url: 'https://platform.openai.com/usage', currency: 'USD', total_cost: 8.91, balance: null, requests: 188, total_tokens: 1_020_000, daily: series(0.7) },
      { account_id: 'acc_anthropic', provider_id: 'anthropic', provider_label: 'Anthropic 官方', key_hint: '••••42de', agent_names: ['Claude Opus'], status: 'ok', message: null, console_url: 'https://console.anthropic.com/settings/usage', currency: 'USD', total_cost: 14.5, balance: null, requests: 210, total_tokens: 1_450_000, daily: series(1.1) },
      { account_id: 'acc_deepseek', provider_id: 'deepseek', provider_label: 'DeepSeek 官方', key_hint: '••••0b3e', agent_names: ['审查'], status: 'ok', message: '只提供余额，不提供逐日明细', console_url: 'https://platform.deepseek.com/usage', currency: 'CNY', total_cost: null, balance: 46.3, requests: null, total_tokens: null, daily: [] },
    ] }, 350)
  },
}

export const v12: V12Api = USE_MOCK ? mockV12 : httpV12
