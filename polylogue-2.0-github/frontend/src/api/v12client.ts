/**
 * 协作工作台扩展接口客户端：
 * 等待室、任务分支、Worktree、真实合并验证（WP3）、接口意图与四组合验证（WP4）、
 * 借出一次验收（WP5）、待复核审阅结论（WP6）、审批队列、共享记忆、团队 Agent 池、插件与技能、费用分摊。
 *
 * 注意：本文件不含任何 Mock 数据，生产构建不会打包模拟实现。
 */
import {
  ApiError,
  type ApprovalDecision,
  type ApprovalItem,
  type BranchStatus,
  type ComboConflictMatch,
  type ComboRun,
  type InviteTtl,
  type PoolAgent,
  type PrivateVerification,
  type ReviewConclusion,
  type Session,
  type SessionInvite,
  type TaskBranch,
  type TestRun,
  type WorktreeItem,
} from './types'
import { req } from './client'
import type {
  AllBills,
  CostOverview,
  Extension,
  ExtensionImport,
  ExtensionScope,
  MemoryChange,
  MemoryItem,
  MemoryKind,
  MemoryScope,
  SessionMemory,
  SessionPolicy,
} from './v12'

export class NotReadyError extends Error {
  constructor(public feature: string) { super(`${feature}需要升级后端后才能使用`) }
}

export interface MergeWorktreeOptions {
  confirm_password?: string
  reason?: string
  run_id?: string
  approval_id?: string
  push_remote?: boolean
}

export interface DecideApprovalOptions {
  note?: string
  confirm_password?: string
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
  /* Worktree & WP3 真实合并验证 */
  worktrees(sessionId: string): Promise<WorktreeItem[]>
  upsertWorktree(sessionId: string, input: {
    worktree_branch: string
    status?: 'coding' | 'review' | 'idle'
    intent_uses?: string[]
    intent_changes?: string[]
  } & Partial<Pick<WorktreeItem, 'agent_id' | 'agent_name' | 'branch_id' | 'base_branch' |
    'files_changed' | 'additions' | 'deletions' | 'commits_ahead' | 'ci_status' | 'conflict_status' | 'diff_preview'>>): Promise<WorktreeItem>
  configureMirror(sessionId: string, input: { remote_url?: string; test_command?: string; push_enabled?: boolean }): Promise<Session>
  verifyWorktree(sessionId: string, worktreeId: string, input?: { fetch?: boolean; test_command?: string }): Promise<{ test_run: TestRun; worktree: WorktreeItem }>
  testRuns(sessionId: string, worktreeId?: string): Promise<TestRun[]>
  mergeWorktree(sessionId: string, worktreeId: string, opts?: string | MergeWorktreeOptions): Promise<WorktreeItem>
  rejectWorktree(sessionId: string, worktreeId: string, reason?: string): Promise<WorktreeItem>
  /* WP4 接口意图声明与四组合验证 */
  updateWorktreeIntent(sessionId: string, worktreeId: string, input: { uses: string[]; changes: string[] }): Promise<{ worktree: WorktreeItem; conflicts: { worktree_a_id: string; worktree_b_id: string; matches: ComboConflictMatch[] }[] }>
  openapiDiff(sessionId: string, before: Record<string, unknown>, after: Record<string, unknown>): Promise<{ changes: { ref: string; change: string; detail: string }[]; refs: string[] }>
  comboVerify(sessionId: string, input: { worktree_a_id: string; worktree_b_id: string; fetch?: boolean; test_command?: string }): Promise<ComboRun>
  comboRuns(sessionId: string): Promise<ComboRun[]>
  /* WP5 借出一次验收能力 */
  privateVerifications(sessionId: string): Promise<PrivateVerification[]>
  requestPrivateVerification(sessionId: string, input: {
    op?: 'verify'
    owner_id: string
    candidate_sha: string
    test_suite_name: string
    budget_limit_cny?: number
    ttl_minutes?: number
    worktree_id?: string
    link_id?: string
  }): Promise<PrivateVerification>
  decidePrivateVerification(sessionId: string, vid: string, input: { decision: 'approve' | 'reject'; link_id?: string; note?: string }): Promise<PrivateVerification>
  revokePrivateVerification(sessionId: string, vid: string): Promise<PrivateVerification>
  /* WP6 待复核结论 */
  reviews(sessionId: string, status?: 'valid' | 'needs_review'): Promise<ReviewConclusion[]>
  createReview(sessionId: string, input: {
    text: string
    verified_sha: string
    depends_files?: string[]
    depends_apis?: string[]
    test_case_id?: string
    worktree_id?: string
    owner_id?: string
  }): Promise<ReviewConclusion>
  reconfirmReview(sessionId: string, cid: string, input: { verified_sha: string; test_case_id?: string; note?: string }): Promise<ReviewConclusion>
  checkStaleReviews(sessionId: string, input: { new_sha: string; changed_files?: string[]; changed_apis?: string[] }): Promise<{ marked_count: number; marked: ReviewConclusion[] }>
  /* 危险命令与 Git Push / Merge 审批队列 */
  approvals(sessionId: string): Promise<ApprovalItem[]>
  createApproval(sessionId: string, input: {
    kind?: ApprovalItem['kind']
    risk?: ApprovalItem['risk']
    title: string
    command: string
    detail?: string
    agent_id?: string
    agent_name?: string
    node_name?: string
    branch_id?: string
    task_id?: string
    worktree_id?: string
    run_id?: string
    require_reauth?: boolean
  }): Promise<ApprovalItem>
  decideApproval(sessionId: string, approvalId: string, decision: ApprovalDecision, opts?: string | DecideApprovalOptions): Promise<ApprovalItem>
  /* 共享记忆 */
  memory(sessionId: string): Promise<SessionMemory>
  memoryHistory(sessionId: string, memoryId?: string): Promise<{ changes: MemoryChange[] }>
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

const notFound = (e: unknown) => e instanceof ApiError &&
  (e.code === 'method_not_allowed' || (e.code === 'not_found' && e.message === '接口不存在'))
function guard<A extends unknown[], R>(feature: string, fn: (...a: A) => Promise<R>) {
  return async (...a: A): Promise<R> => {
    try { return await fn(...a) } catch (e) { if (notFound(e)) throw new NotReadyError(feature); throw e }
  }
}
const enc = encodeURIComponent

export const httpV12: V12Api = {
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
  configureMirror: guard('真实合并验证', (id, input) => req('POST', `/api/sessions/${enc(id)}/repo/mirror`, input)),
  verifyWorktree: guard('真实合并验证', (id, wid, input) => req('POST', `/api/sessions/${enc(id)}/worktrees/${enc(wid)}/verify`, input ?? {})),
  testRuns: guard('测试记录', (id, wid) => req('GET', `/api/sessions/${enc(id)}/test-runs${wid ? `?worktree_id=${enc(wid)}` : ''}`)),
  mergeWorktree: guard('Worktree', (id, wid, opts) => {
    const body = typeof opts === 'string' ? { reason: opts } : (opts ?? {})
    return req('POST', `/api/sessions/${enc(id)}/worktrees/${enc(wid)}/merge`, body)
  }),
  rejectWorktree: guard('Worktree', (id, wid, reason) => req('POST', `/api/sessions/${enc(id)}/worktrees/${enc(wid)}/reject`, reason ? { reason } : {})),

  updateWorktreeIntent: guard('接口意图', (id, wid, input) => req('PUT', `/api/sessions/${enc(id)}/worktrees/${enc(wid)}/intent`, input)),
  openapiDiff: guard('OpenAPI Diff', (id, before, after) => req('POST', `/api/sessions/${enc(id)}/openapi-diff`, { before, after })),
  comboVerify: guard('四组合验证', (id, input) => req('POST', `/api/sessions/${enc(id)}/worktrees/combo-verify`, input)),
  comboRuns: guard('四组合验证', (id) => req('GET', `/api/sessions/${enc(id)}/combo-runs`)),

  privateVerifications: guard('借出验收', (id) => req('GET', `/api/sessions/${enc(id)}/private-verifications`)),
  requestPrivateVerification: guard('借出验收', (id, input) => req('POST', `/api/sessions/${enc(id)}/private-verifications`, { op: 'verify', ...input })),
  decidePrivateVerification: guard('借出验收', (id, vid, input) => req('POST', `/api/sessions/${enc(id)}/private-verifications/${enc(vid)}/decide`, input)),
  revokePrivateVerification: guard('借出验收', (id, vid) => req('POST', `/api/sessions/${enc(id)}/private-verifications/${enc(vid)}/revoke`)),

  reviews: guard('审阅结论', (id, status) => req('GET', `/api/sessions/${enc(id)}/reviews${status ? `?status=${enc(status)}` : ''}`)),
  createReview: guard('审阅结论', (id, input) => req('POST', `/api/sessions/${enc(id)}/reviews`, input)),
  reconfirmReview: guard('审阅结论', (id, cid, input) => req('POST', `/api/sessions/${enc(id)}/reviews/${enc(cid)}/reconfirm`, input)),
  checkStaleReviews: guard('审阅结论', (id, input) => req('POST', `/api/sessions/${enc(id)}/reviews/check-stale`, input)),

  approvals: guard('审批队列', (id) => req('GET', `/api/sessions/${enc(id)}/approvals`)),
  createApproval: guard('审批队列', (id, input) => req('POST', `/api/sessions/${enc(id)}/approvals`, input)),
  decideApproval: guard('审批队列', (id, aid, decision, opts) => {
    const body: Record<string, unknown> = { decision }
    if (typeof opts === 'string' && opts) body.note = opts
    else if (opts && typeof opts === 'object') {
      if (opts.note) body.note = opts.note
      if (opts.confirm_password) body.confirm_password = opts.confirm_password
    }
    return req('POST', `/api/sessions/${enc(id)}/approvals/${enc(aid)}/decide`, body)
  }),

  memory: guard('共享记忆', (id) => req('GET', `/api/sessions/${enc(id)}/memory`)),
  memoryHistory: guard('共享记忆变更记录', (id, mid) => {
    const query = mid === undefined ? '' : '?memory_id=' + enc(mid)
    return req('GET', `/api/sessions/${enc(id)}/memory/history${query}`)
  }),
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

/** 运行时可由 initApi() 替换为模拟实现（仅 VITE_MOCK=1 时） */
export let v12: V12Api = httpV12
export function _setV12Impl(impl: V12Api) { v12 = impl }
