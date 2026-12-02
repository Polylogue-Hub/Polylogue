import type { Invite, InviteTtl, User, UserDirectoryEntry } from './types'
import { ApiError } from './types'

export type ConnStatus = 'connecting' | 'open' | 'reconnecting' | 'closed'

export const apiUrl = (path: string) => path
export function wsUrl(path: string): string {
  const protocol = location.protocol === 'https:' ? 'wss' : 'ws'
  return `${protocol}://${location.host}${path}`
}

export interface Api {
  login(invite_code: string, name: string): Promise<User>
  me(): Promise<User>
  logout(): Promise<void>
  users(): Promise<UserDirectoryEntry[]>
  invites(): Promise<Invite[]>
  createInvite(note: string, ttl_days?: InviteTtl): Promise<Invite>
  updateInvite(code: string, patch: { ttl_days?: InviteTtl; note?: string }): Promise<Invite>
  revokeInvite(code: string): Promise<void>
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
    throw new ApiError(res.status, err?.code ?? 'http_error', err?.message ?? `请求失败（${res.status}）`)
  }
  return data as T
}

export const httpApi: Api = {
  login: (invite_code, name) => req('POST', '/api/auth/login', { invite_code, name }),
  me: () => req('GET', '/api/auth/me'),
  logout: () => req('POST', '/api/auth/logout'),
  users: () => req('GET', '/api/users'),
  invites: () => req('GET', '/api/invites'),
  createInvite: (note, ttl_days) => req('POST', '/api/invites', ttl_days === undefined ? { note } : { note, ttl_days }),
  updateInvite: (code, patch) => req('PATCH', `/api/invites/${encodeURIComponent(code)}`, patch),
  revokeInvite: (code) => req('DELETE', `/api/invites/${encodeURIComponent(code)}`),
}
