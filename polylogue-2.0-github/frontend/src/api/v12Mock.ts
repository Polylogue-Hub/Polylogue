/**
 * V12 扩展接口模拟实现（仅在 VITE_MOCK === '1' 时动态加载，不进入生产包）。
 */
import { ApiError, type PoolAgent } from './types'
import type { Extension, MemoryActor, MemoryChange, MemoryItem, SessionMemory } from './v12'
import type { V12Api } from './v12client'
import { lobbySimulate, lobbyStore, lobbyTouch, mockAgentsForLobby, toLobbyAgent } from './workspaceMock'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const clone = <T,>(x: T): T => structuredClone(x)
const delay = async <T,>(v: T, ms = 90): Promise<T> => { await sleep(ms); return clone(v) }
const nowIso = () => new Date().toISOString()
const agoIso = (min: number) => new Date(Date.now() - min * 60000).toISOString()
let n = 9000
const nid = (p: string) => `${p}${(n++).toString(36)}`
const curUid = () => localStorage.getItem('rt_mock_user') || 'u_lin'
const NAME_OF: Record<string, string> = { u_lin: '林小舟', u_zhe: '阿哲', u_yu: '小雨', u_kai: '凯文', u_legacy: '老王' }

function lobbyOf(id: string) {
  const st = lobbyStore(id)
  if (!st.session.lobby) throw new ApiError(409, 'not_lobby', '房间已经开始协作')
  return st
}

const memories = new Map<string, SessionMemory>()
const memoryChanges = new Map<string, MemoryChange[]>()

function memoryActor(): MemoryActor {
  return { user_id: curUid(), user_name: NAME_OF[curUid()] ?? '林小舟', agent_name: null, run_id: null }
}

function recordMemoryChange(id: string, item: MemoryItem, action: MemoryChange['action'], by: MemoryActor, at = nowIso()) {
  if (item.scope !== 'session') return
  const changes = memoryChanges.get(id) ?? []
  changes.unshift({
    id: nid('mh_'), session_id: id, memory_id: item.id, version: item.version ?? 1,
    action, kind: item.kind, content: item.content, at, by,
  })
  memoryChanges.set(id, changes)
}
function memOf(id: string): SessionMemory {
  let m = memories.get(id)
  if (!m) {
    const planner = { user_id: 'u_yu', user_name: '小雨', agent_name: '规划', run_id: 'arun_mock_plan' }
    const reviewer = { ...planner, agent_name: '检测', run_id: 'arun_mock_review' }
    const decision: MemoryItem = {
      id: nid('m_'), scope: 'session', kind: 'decision', content: '金额一律用 int64 分，禁止 float。',
      source: { author: '规划（小雨）', run_id: planner.run_id },
      version: 2, updated_by: reviewer, created_at: agoIso(120), updated_at: agoIso(15),
      expires_at: null, superseded_by: null, pinned: true, confirmed: true, confirmed_by: null,
    }
    recordMemoryChange(id, { ...decision, version: 1, content: '金额用 int64 分。' }, 'create', planner, decision.created_at)
    recordMemoryChange(id, decision, 'update', reviewer, decision.updated_at)
    m = {
      profile: { static: ['金额一律用 int64 分，禁止 float', '外部调用统一走 pkg/httpx，带超时与熔断'], dynamic: ['正在推进退款幂等与重试', '需协调 GET /api/orders#mode=detail 兼容性'], updated_at: agoIso(8) },
      items: [
        decision,
        { id: nid('m_'), scope: 'session', kind: 'fact', content: '外部调用统一走 pkg/httpx，带超时与熔断。', source: { author: '小雨' }, created_at: agoIso(80), updated_at: agoIso(80), expires_at: null, superseded_by: null, pinned: false, confirmed: true, confirmed_by: '小雨' },
        { id: nid('m_'), scope: 'session', kind: 'decision', content: '幂等 key 写入 DB 失败时必须回滚删除 Redis key，防止重试被永久拦截。', source: { author: 'Gemini 审查' }, created_at: agoIso(10), updated_at: agoIso(10), expires_at: null, superseded_by: null, pinned: false, confirmed: false, confirmed_by: null },
      ],
      context_tokens: 2180,
    }
    memories.set(id, m)
  }
  return m
}

let extensions: Extension[] = [
  { id: 'ext_memory', kind: 'builtin', name: '共享记忆', description: '读取和写入房间共享架构约定、已确认决策与成员长期偏好。', version: '2.0', source: 'Polylogue 内置', scope: 'team', owner_name: '团队', enabled: true, agent_ids: ['ag_reader', 'ag_analyst', 'ag_review', 'ag_vision'], tools: ['memory.recall', 'memory.export'], status: 'ok', error: null, permissions: [], created_at: agoIso(9000) },
  { id: 'ext_gitlab', kind: 'mcp', name: 'GitLab', description: '查询 MR、Issue、CI 日志与仓库变更。', version: '1.2', source: 'https://mcp.acme.cn/gitlab', scope: 'team', owner_name: '林小舟', mine: true, enabled: true, agent_ids: ['ag_reader', 'ag_analyst'], tools: ['list_mr', 'get_ci_log', 'read_file'], status: 'ok', error: null, permissions: ['network'], created_at: agoIso(600) },
  { id: 'ext_pci', kind: 'skill', name: '支付合规检查', description: 'PCI-DSS 规则校验与敏感字段脱敏清单。', version: '1.4', source: '团队 SKILL.md', scope: 'team', owner_name: '林小舟', mine: true, enabled: true, agent_ids: ['ag_review'], tools: [], status: 'ok', error: null, permissions: ['files'], created_at: agoIso(400) },
]

export const mockV12: V12Api = {
  async createSessionInvite(id, ttl_days) {
    const code = Array.from({ length: 6 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('')
    const st = lobbyStore(id)
    if (st.session.phase === 'lobby') lobbySimulate(id)
    return delay({ code, session_id: id, expires_at: ttl_days == null ? null : new Date(Date.now() + ttl_days * 86400000).toISOString(), link: `polylogue://join/${code}` })
  },
  async offerAgents(id, agentIds) {
    const st = lobbyOf(id); const lb = st.session.lobby!
    const me = curUid()
    const m = lb.members.find((x) => x.user_id === me) ?? lb.members[0]
    if (m) m.offered = agentIds
    const mine = mockAgentsForLobby().filter((a) => agentIds.includes(a.id)).map(toLobbyAgent)
    lb.candidates = [...lb.candidates.filter((c) => c.owner_id !== me), ...mine]
    lb.selected = lb.selected.filter((sid) => lb.candidates.some((c) => c.agent_id === sid))
    lobbyTouch(id); return delay(st.session)
  },
  async setReady(id, ready) { const st = lobbyOf(id); const m = st.session.lobby!.members.find((x) => x.user_id === curUid()) ?? st.session.lobby!.members[0]; if (m) m.ready = ready; lobbyTouch(id); return delay(st.session) },
  async selectAgents(id, agentIds) { const st = lobbyOf(id); st.session.lobby!.selected = agentIds; lobbyTouch(id); return delay(st.session) },
  async setExpected(id, nMembers) { const st = lobbyOf(id); st.session.lobby!.expected_members = nMembers; lobbyTouch(id); return delay(st.session) },
  async setPolicy(id, patch) { const st = lobbyStore(id); st.session.policy = { ...st.session.policy!, ...patch }; lobbyTouch(id); return delay(st.session) },
  async startSession(id) {
    const st = lobbyOf(id); const lb = st.session.lobby!
    if (!lb.selected.length) throw new ApiError(400, 'no_agents', '至少选一个 Agent 进入协作')
    st.session.agents = lb.candidates.filter((c) => lb.selected.includes(c.agent_id)).map((c) => ({ agent_id: c.agent_id, owner_id: c.owner_id, owner_name: c.owner_name, name: c.name,
      short: c.short, color: c.color, role: c.role, model: c.model, state: 'active' as const, health: c.health, capabilities: c.capabilities, mine: c.owner_id === curUid() }))
    st.session.phase = 'active'
    lb.started_at = nowIso()
    lobbyTouch(id); return delay(st.session)
  },

  async memory(id) { return delay(memOf(id)) },
  async memoryHistory(id, mid) {
    memOf(id)
    return delay({ changes: (memoryChanges.get(id) ?? []).filter((c) => mid === undefined || c.memory_id === mid).slice(0, 50) })
  },
  async addMemory(id, input) {
    const m = memOf(id)
    const by = memoryActor()
    const at = nowIso()
    const confirmed = input.confirmed ?? true
    const item: MemoryItem = {
      id: nid('m_'), ...input, expires_at: input.expires_at ?? null, source: { author: by.user_name },
      created_at: at, updated_at: at, superseded_by: null, pinned: false, confirmed,
      confirmed_by: confirmed ? by.user_name : null, version: 1, updated_by: by,
    }
    m.items.unshift(item)
    recordMemoryChange(id, item, 'create', by, at)
    return delay(item)
  },
  async updateMemory(id, mid, patch) {
    const item = memOf(id).items.find((x) => x.id === mid)!
    const revised = patch.content !== undefined && patch.content !== item.content
    const by = memoryActor()
    const at = nowIso()
    const confirmed = patch.confirmed ?? (revised ? false : undefined)
    Object.assign(item, patch, { updated_at: at })
    if (confirmed !== undefined) Object.assign(item, { confirmed, confirmed_by: confirmed ? by.user_name : null })
    if (revised) {
      item.version = (item.version ?? 1) + 1
      item.updated_by = by
      recordMemoryChange(id, item, 'update', by, at)
    }
    return delay(item)
  },
  async confirmMemory(id, mid) { return mockV12.updateMemory(id, mid, { confirmed: true }) },
  async exportMemory(id) {
    const m = memOf(id)
    const md = `# POLYLOGUE\n\n## 已确认共识\n\n${m.items.filter((i) => i.confirmed !== false).map((i) => `- ${i.content}`).join('\n')}\n`
    return delay({ filename: 'POLYLOGUE.md', markdown: md })
  },
  async forgetMemory(id, mid) {
    const m = memOf(id)
    const item = m.items.find((x) => x.id === mid)
    if (!item) return
    m.items = m.items.filter((x) => x.id !== mid)
    recordMemoryChange(id, item, 'delete', memoryActor())
  },

  async agentPool() {
    const mine: PoolAgent[] = mockAgentsForLobby().map((a) => ({
      ...a, owner_name: '林小舟', owner_short: '林', owner_color: '#f4b860', mine: true, monthly_budget_cny: 500, month_cost_cny: 142.5, tags: ['架构规划', '代码审查'],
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
    const ext: Extension = { id: nid('ext_'), kind: input.kind, scope: input.scope ?? 'personal', owner_name: '林小舟', mine: true, name, description: desc, version: null, source: input.url ?? (input.mcp ? 'http' : '粘贴的 SKILL.md'),
      enabled: true, agent_ids: [], tools: input.kind === 'mcp' ? ['tool_a', 'tool_b'] : [], status: 'ok', error: null, permissions: input.kind === 'mcp' ? ['network'] : ['files'], created_at: nowIso() }
    extensions = [...extensions, ext]; return delay(ext, 300)
  },
  async uploadSkill(file, scope = 'personal') { return mockV12.importExtension({ kind: 'skill', scope, text: `---\nname: ${file.name.replace(/\.(zip|md)$/i, '')}\ndescription: 从 ${file.name} 导入\n---\n\n技能说明` }) },
  async updateExtension(id, patch) { extensions = extensions.map((e) => (e.id === id ? { ...e, ...patch } : e)); return delay(extensions.find((e) => e.id === id)!) },
  async removeExtension(id) { extensions = extensions.filter((e) => e.id !== id) },

  async costOverview(range) {
    const days = range === 'week' ? 7 : range === 'month' ? 26 : 60
    const by_day = Array.from({ length: days }, (_, i) => ({ date: new Date(Date.now() - (days - 1 - i) * 86400000).toISOString().slice(0, 10), cost_cny: Math.round((0.8 + Math.abs(Math.sin(i * 1.7)) * 4.2) * 100) / 100 }))
    const sessions = [
      { session_id: 'r_pay', title: '支付网关重构 · 冲刺 23', space: 'team' as const, repo_name: 'acme/pay-gateway', budget_cny: 100, updated_at: agoIso(20), agents: [
        { agent_id: 'ag_reader', name: 'Claude Opus', color: '#c9744a', owner_id: 'u_lin', owner_name: '林小舟', cost_cny: 18.42, requests: 14, priced_requests: 14, tokens: 182000, unpriced_reason: null },
        { agent_id: 'ag_analyst', name: 'Codex', color: '#2f8f6f', owner_id: 'u_zhe', owner_name: '阿哲', cost_cny: 12.61, requests: 11, priced_requests: 11, tokens: 146000, unpriced_reason: null },
        { agent_id: 'ag_vision', name: 'Gemini 2.5 Pro', color: '#4a73d9', owner_id: 'u_yu', owner_name: '小雨', cost_cny: 7.59, requests: 8, priced_requests: 8, tokens: 94000, unpriced_reason: null },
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
        { user_id: 'u_lin', name: '林小舟', color: '#f4b860', billed_cny: 27.47, triggered_cny: 31.2, requests: 25, tokens: 302000 },
        { user_id: 'u_zhe', name: '阿哲', color: '#9ab6ff', billed_cny: 15.49, triggered_cny: 12.1, requests: 20, tokens: 207000 },
        { user_id: 'u_yu', name: '小雨', color: '#7fd1b9', billed_cny: 7.59, triggered_cny: 7.25, requests: 8, tokens: 94000 },
      ],
      by_provider: [
        { provider_id: 'anthropic', cost_cny: 18.42, requests: 14, tokens: 182000 },
        { provider_id: 'openai', cost_cny: 12.61, requests: 11, tokens: 146000 },
        { provider_id: 'gemini', cost_cny: 16.64, requests: 19, tokens: 214000 },
      ],
      by_day,
    }, 180)
  },
  async allBills(dates) {
    const end = dates?.end_date ?? new Date().toISOString().slice(0, 10)
    const start = dates?.start_date ?? new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10)
    const series = (k: number) => Array.from({ length: 30 }, (_, i) => ({ date: new Date(Date.now() - (29 - i) * 86400000).toISOString().slice(0, 10), cost: Math.round(Math.abs(Math.sin(i * k)) * 80) / 100 }))
    return delay({ start_date: start, end_date: end, usd_cny_rate: 7.2, accounts: [
      { account_id: 'acc_openai', provider_id: 'openai', provider_label: 'OpenAI 官方', key_hint: '••••a91c', agent_names: ['Codex'], status: 'ok', message: null, console_url: 'https://platform.openai.com/usage', currency: 'USD', total_cost: 8.91, balance: null, requests: 188, total_tokens: 1_020_000, daily: series(0.7) },
      { account_id: 'acc_anthropic', provider_id: 'anthropic', provider_label: 'Anthropic 官方', key_hint: '••••42de', agent_names: ['Claude Opus'], status: 'ok', message: null, console_url: 'https://console.anthropic.com/settings/usage', currency: 'USD', total_cost: 14.5, balance: null, requests: 210, total_tokens: 1_450_000, daily: series(1.1) },
    ] }, 220)
  },
}
