import type {
  AdminCodeInfo,
  AuditLogItem,
  AuthSession,
  GlobalSettings,
  Invite,
  InviteTtl,
  OwnerTransferPending,
  ResetCodeResult,
  TeamBudgets,
  User,
  UserDirectoryEntry,
  UserEvent,
} from './types'
import { ApiError } from './types'

export type ConnStatus = 'connecting' | 'open' | 'reconnecting' | 'closed'
export interface UserConnection { close(): void }

export const apiUrl = (path: string) => path
export function wsUrl(path: string): string {
  const protocol = location.protocol === 'https:' ? 'wss' : 'ws'
  return `${protocol}://${location.host}${path}`
}

export interface RegisterPayload {
  invite_code: string
  username: string
  name: string
  password: string
  confirm_password?: string
}

export interface MigratePayload {
  username: string
  password: string
  confirm_password?: string
  name?: string
}

export interface Api {
  /* WP1: 认证、注册、登录、迁移、多设备会话、密码 */
  register(input: RegisterPayload): Promise<User>
  loginPassword(username: string, password: string): Promise<User>
  loginLegacy(invite_code: string, name: string): Promise<User>
  migrate(input: MigratePayload): Promise<User>
  me(): Promise<User>
  updateMe(name: string): Promise<User>
  logout(): Promise<void>
  passkeys(): Promise<{ passkeys: unknown[]; webauthn_enabled: boolean }>
  sessions(): Promise<AuthSession[]>
  revokeSession(sessionId: string): Promise<void>
  revokeOtherSessions(): Promise<{ revoked: number }>
  changePassword(input: { current_password: string; new_password: string; confirm_password?: string }): Promise<{ ok: boolean; revoked_other_sessions: number }>
  resetPassword(input: { username?: string; reset_code: string; new_password: string; confirm_password?: string }): Promise<{ ok: boolean; user_id: string; username?: string | null }>

  /* WP2: 邀请码、成员、两级管理员、转让、预算、全局设置、审计 */
  users(): Promise<UserDirectoryEntry[]>
  adminUsers(): Promise<User[]>
  invites(): Promise<Invite[]>
  createInvite(input: { note: string; ttl_days?: InviteTtl; max_uses?: number | null }): Promise<Invite>
  updateInvite(code: string, patch: { ttl_days?: InviteTtl; note?: string; max_uses?: number | null }): Promise<Invite>
  revokeInvite(code: string): Promise<Invite>
  adminCode(): Promise<AdminCodeInfo>
  rotateAdminCode(confirm_password: string): Promise<{ code: string; rotated_at: string }>

  createResetCode(userId: string): Promise<ResetCodeResult>
  disableUser(userId: string): Promise<User>
  enableUser(userId: string): Promise<User>
  deleteUser(userId: string, confirm_password: string): Promise<void>
  setUserBudget(userId: string, monthly_limit_cny: number | null): Promise<User>
  setUserRole(userId: string, role: 'admin' | 'member', confirm_password: string): Promise<User>

  initiateOwnerTransfer(target_user_id: string, confirm_password: string): Promise<OwnerTransferPending>
  getOwnerTransfer(): Promise<{ pending: OwnerTransferPending | null }>
  acceptOwnerTransfer(): Promise<{ new_owner: User; former_owner: User }>
  cancelOwnerTransfer(): Promise<void>

  teamBudgets(): Promise<TeamBudgets>
  updateTeamBudgets(patch: Partial<TeamBudgets>): Promise<TeamBudgets>
  globalSettings(): Promise<GlobalSettings>
  updateGlobalSettings(patch: Partial<GlobalSettings> & { confirm_password: string }): Promise<GlobalSettings>
  auditLogs(limit?: number): Promise<AuditLogItem[]>
  exportAuditLogs(format: 'json' | 'csv'): Promise<{ filename: string; content: string; mime: string }>

  /* 用户级 WebSocket（跨设备审批同步、即时撤权、转让通知） */
  connectUser(opts: { onEvent(e: UserEvent): void; onStatus?(s: ConnStatus): void }): UserConnection
}

export async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(apiUrl(path), {
    method,
    credentials: 'include',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (res.status === 204) return undefined as T
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    const err = data?.error
    throw new ApiError(res.status, err?.code ?? 'http_error', err?.message ?? `请求失败（${res.status}）`, err?.detail)
  }
  return data as T
}

const enc = encodeURIComponent

function connectUserWs(opts: { onEvent(e: UserEvent): void; onStatus?(s: ConnStatus): void }): UserConnection {
  let ws: WebSocket | null = null
  let closed = false
  let attempt = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const open = () => {
    opts.onStatus?.(attempt === 0 ? 'connecting' : 'reconnecting')
    ws = new WebSocket(wsUrl('/ws/user'))
    ws.onmessage = (ev) => {
      if (closed) return
      let event: UserEvent
      try { event = JSON.parse(ev.data) as UserEvent } catch { return }
      if (event.type === 'hello') {
        attempt = 0
        opts.onStatus?.('open')
      }
      opts.onEvent(event)
    }
    ws.onclose = (ev) => {
      ws = null
      if (closed) return
      if (ev.code === 4401) {
        opts.onStatus?.('closed')
        return
      }
      attempt++
      opts.onStatus?.('reconnecting')
      timer = setTimeout(open, Math.min(1000 * 2 ** (attempt - 1), 15000))
    }
  }
  open()
  return {
    close() {
      closed = true
      clearTimeout(timer)
      ws?.close()
    },
  }
}

export const httpApi: Api = {
  register: (input) => req('POST', '/api/auth/register', input),
  loginPassword: (username, password) => req('POST', '/api/auth/login', { username, password }),
  loginLegacy: (invite_code, name) => req('POST', '/api/auth/login', { invite_code, name }),
  migrate: (input) => req('POST', '/api/auth/migrate', input),
  me: () => req('GET', '/api/auth/me'),
  updateMe: (name) => req('PATCH', '/api/auth/me', { name }),
  logout: () => req('POST', '/api/auth/logout'),
  passkeys: () => req('GET', '/api/auth/passkeys'),
  sessions: () => req('GET', '/api/auth/sessions'),
  revokeSession: (sessionId) => req('DELETE', `/api/auth/sessions/${enc(sessionId)}`),
  revokeOtherSessions: () => req('DELETE', '/api/auth/sessions'),
  changePassword: (input) => req('POST', '/api/auth/password', input),
  resetPassword: (input) => req('POST', '/api/auth/reset-password', input),

  users: () => req('GET', '/api/users'),
  adminUsers: () => req('GET', '/api/admin/users'),
  invites: () => req('GET', '/api/invites'),
  createInvite: (input) => req('POST', '/api/invites', input),
  updateInvite: (code, patch) => req('PATCH', `/api/invites/${enc(code)}`, patch),
  revokeInvite: (code) => req('DELETE', `/api/invites/${enc(code)}`),
  adminCode: () => req('GET', '/api/invites/admin-code'),
  rotateAdminCode: (confirm_password) => req('POST', '/api/invites/admin-code/rotate', { confirm_password }),

  createResetCode: (userId) => req('POST', `/api/admin/users/${enc(userId)}/reset-code`),
  disableUser: (userId) => req('POST', `/api/admin/users/${enc(userId)}/disable`),
  enableUser: (userId) => req('POST', `/api/admin/users/${enc(userId)}/enable`),
  deleteUser: (userId, confirm_password) => req('DELETE', `/api/admin/users/${enc(userId)}`, { confirm_password }),
  setUserBudget: (userId, monthly_limit_cny) => req('PUT', `/api/admin/users/${enc(userId)}/budget`, { monthly_limit_cny }),
  setUserRole: (userId, role, confirm_password) => req('PUT', `/api/admin/users/${enc(userId)}/role`, { role, confirm_password }),

  initiateOwnerTransfer: (target_user_id, confirm_password) => req('POST', '/api/admin/owner/transfer', { target_user_id, confirm_password }),
  getOwnerTransfer: () => req('GET', '/api/admin/owner/transfer'),
  acceptOwnerTransfer: () => req('POST', '/api/admin/owner/transfer/accept'),
  cancelOwnerTransfer: () => req('POST', '/api/admin/owner/transfer/cancel'),

  teamBudgets: () => req('GET', '/api/admin/budgets'),
  updateTeamBudgets: (patch) => req('PATCH', '/api/admin/budgets', patch),
  globalSettings: () => req('GET', '/api/admin/settings'),
  updateGlobalSettings: (patch) => req('PATCH', '/api/admin/settings', patch),
  auditLogs: (limit = 200) => req('GET', `/api/audit-logs?limit=${limit}`),
  exportAuditLogs: async (format) => {
    const res = await fetch(apiUrl(`/api/audit-logs/export?format=${format}`), { credentials: 'include' })
    if (!res.ok) {
      const data = await res.json().catch(() => null)
      throw new ApiError(res.status, data?.error?.code ?? 'http_error', data?.error?.message ?? `导出失败（${res.status}）`)
    }
    const content = await res.text()
    return {
      filename: format === 'csv' ? 'audit-logs.csv' : 'audit-logs.json',
      content,
      mime: format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json;charset=utf-8',
    }
  },
  connectUser: connectUserWs,
}
