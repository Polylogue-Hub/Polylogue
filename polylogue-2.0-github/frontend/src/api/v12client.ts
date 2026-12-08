/**
 * 协作工作台扩展接口客户端：
 * 等待室、共享记忆、团队 Agent 池、插件与技能、费用分摊。
 *
 * 注意：本文件不含任何 Mock 数据，生产构建不会打包模拟实现。
 */
import {
  ApiError,
  type InviteTtl,
  type PoolAgent,
  type Session,
  type SessionInvite,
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
