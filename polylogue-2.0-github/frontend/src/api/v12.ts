/* ================= 多人多 Agent 合作开发扩展接口契约 ================= */
import type { AgentCapabilities, AgentHealth, ApprovalMode, ChannelKind, Space } from './types'

export type SessionPhase = 'lobby' | 'active'
export type ContextMode = 'full' | 'recent' | 'memory'

export interface SessionPolicy {
  agents_open: boolean
  agent_to_agent: boolean
  auto_reply: boolean
  context: ContextMode
  memory_auto?: boolean
  isolated_worktree?: boolean
  approval_mode?: ApprovalMode
}

export const DEFAULT_POLICY: SessionPolicy = {
  agents_open: true,
  agent_to_agent: true,
  auto_reply: false,
  context: 'memory',
  memory_auto: true,
  isolated_worktree: true,
  approval_mode: 'risky_and_push',
}

export interface LobbyAgent {
  agent_id: string
  owner_id: string
  owner_name: string
  name: string
  short: string
  color: string
  role: string
  model: string
  provider_id?: string
  channel?: ChannelKind
  health: AgentHealth
  capabilities: AgentCapabilities | null
}

export interface LobbyMember {
  user_id: string
  ready: boolean
  offered: string[]
}

export interface Lobby {
  members: LobbyMember[]
  candidates: LobbyAgent[]
  selected: string[]
  expected_members: number | null
  started_at: string | null
}

/* ---------- 共享记忆 ---------- */

export type MemoryScope = 'session' | 'user'
export type MemoryKind = 'fact' | 'preference' | 'decision' | 'todo' | 'summary'

export interface MemoryActor {
  user_id: string
  user_name: string
  agent_name: string | null
  run_id: string | null
}

export interface MemoryChange {
  id: string
  session_id: string
  memory_id: string
  version: number
  action: 'create' | 'update' | 'delete'
  kind: MemoryKind
  content: string
  at: string
  by: MemoryActor
}

export interface MemoryItem {
  id: string
  can_edit?: boolean
  scope: MemoryScope
  kind: MemoryKind
  content: string
  source: { post_id?: string; task_id?: string; run_id?: string; author: string } | null
  version?: number
  updated_by?: MemoryActor | null
  created_at: string
  updated_at: string
  expires_at: string | null
  superseded_by: string | null
  pinned: boolean
  confirmed?: boolean
  confirmed_by?: string | null
}

export interface MemoryProfile {
  static: string[]
  dynamic: string[]
  updated_at: string | null
}

export interface SessionMemory {
  profile: MemoryProfile
  items: MemoryItem[]
  context_tokens: number | null
}

/* ---------- 插件与技能 ---------- */

export type ExtensionKind = 'skill' | 'mcp' | 'builtin'
export type ExtensionScope = 'personal' | 'team'
export type ExtensionPermission = 'files' | 'network' | 'shell'

export interface Extension {
  id: string
  kind: ExtensionKind
  name: string
  description: string
  version: string | null
  source: string
  scope?: ExtensionScope
  owner_name?: string
  mine?: boolean
  enabled: boolean
  agent_ids: string[]
  tools: string[]
  status: 'ok' | 'error' | 'starting'
  error: string | null
  permissions: ExtensionPermission[]
  created_at: string
}

export interface ExtensionImport {
  kind: 'skill' | 'mcp'
  scope?: ExtensionScope
  text?: string
  url?: string
  mcp?: { name: string; transport: 'http'; url: string }
}

/* ---------- 费用与分摊 ---------- */

export interface ProviderAccountBill {
  account_id: string
  provider_id: string
  provider_label: string
  key_hint: string | null
  agent_names: string[]
  status: 'ok' | 'unsupported' | 'error' | 'subscription'
  message: string | null
  console_url: string | null
  currency: 'USD' | 'CNY'
  total_cost: number | null
  balance: number | null
  requests: number | null
  total_tokens: number | null
  daily: { date: string; cost: number | null }[]
}

export interface AllBills {
  start_date: string
  end_date: string
  usd_cny_rate: number
  accounts: ProviderAccountBill[]
}

export interface SessionCostAgent {
  agent_id: string
  name: string
  color: string
  owner_id?: string | null
  owner_name: string
  cost_cny: number | null
  requests: number
  priced_requests: number
  tokens: number
  unpriced_reason: string | null
}

export interface SessionCost {
  session_id: string
  title: string
  space: Space
  repo_name?: string | null
  budget_cny?: number | null
  total_cny: number | null
  requests: number
  priced_requests: number
  tokens: number
  agents: SessionCostAgent[]
  updated_at: string
}

export interface MemberCostRow {
  user_id: string
  name: string
  color: string
  billed_cny: number
  triggered_cny: number
  requests: number
  tokens: number
}

export interface ProviderCostRow {
  provider_id: string
  cost_cny: number
  requests: number
  tokens: number
}

export interface CostOverview {
  range: 'week' | 'month' | 'all'
  total_cny: number
  unpriced_requests: number
  requests: number
  tokens: number
  cache_read_tokens?: number
  cache_hit_ratio?: number
  sessions: SessionCost[]
  by_member?: MemberCostRow[]
  by_provider?: ProviderCostRow[]
  by_day: { date: string; cost_cny: number }[]
}
