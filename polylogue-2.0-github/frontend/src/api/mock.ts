import type { Api } from './client'
import type { Invite, User } from './types'
import { ApiError } from './types'

/* ---------------- 种子数据 ---------------- */

const users: User[] = [
  { id: 'u_lin', name: '林', short: '林', color: '#FFD8A8', is_admin: true, monthly_limit_cny: 100 },
  { id: 'u_zhe', name: '阿哲', short: '哲', color: '#CDE8FF', is_admin: false, monthly_limit_cny: 100 },
  { id: 'u_yu', name: '小雨', short: '雨', color: '#D9F2DF', is_admin: false, monthly_limit_cny: 100 },
  { id: 'u_kai', name: '凯文', short: '凯', color: '#F3D9F7', is_admin: false, monthly_limit_cny: 100 },
]

let idCounter = 1000
const uid = (prefix: string) => prefix + (idCounter++).toString(36)
const now = () => new Date().toISOString()
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const clone = <T>(value: T): T => structuredClone(value)

function currentUser(): User {
  const user = users.find((item) => item.id === localStorage.getItem('rt_mock_user'))
  if (!user) throw new ApiError(401, 'unauthorized', '请先登录')
  return user
}

const INVITE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
let invites: Invite[] = [
  { code: 'RT7K2M', note: '给凯文', created_at: new Date(Date.now() - 2 * 86400000).toISOString(), expires_at: new Date(Date.now() + 5 * 86400000).toISOString(), used_by: 'u_kai' },
]
function requireAdmin(): User {
  const u = currentUser()
  if (!u.is_admin) throw new ApiError(403, 'forbidden', '只有管理员可以这样做')
  return u
}

/* ---------------- Api 实现 ---------------- */

const delay = async <T>(v: T, ms = 120): Promise<T> => { await sleep(ms); return clone(v) }
export const mockApi: Api = {
  async login(code, name) {
    if (code.trim().length !== 6) throw new ApiError(400, 'invalid_code', '邀请码是 6 位')
    let u = users.find((x) => x.name === name.trim())
    if (!u) {
      const colors = ['#FFE3B3', '#D6ECFF', '#E0F5E4', '#F6E0FA', '#FFE0E0']
      u = { id: uid('u_'), name: name.trim(), short: name.trim().slice(0, 1), color: colors[users.length % colors.length], is_admin: false, monthly_limit_cny: 100 }
      users.push(u)
    }
    localStorage.setItem('rt_mock_user', u.id)
    return delay(u)
  },
  async me() { return delay(currentUser(), 30) },
  async logout() { localStorage.removeItem('rt_mock_user') },
  async users() { return delay(users) },
  async invites() { requireAdmin(); return delay(invites) },
  async createInvite(note, ttl_days = 7) {
    requireAdmin()
    const code = Array.from({ length: 6 }, () => INVITE_CHARS[Math.floor(Math.random() * INVITE_CHARS.length)]).join('')
    const inv: Invite = { code, note: note.trim(), created_at: now(), expires_at: ttl_days == null ? null : new Date(Date.now() + ttl_days * 86400000).toISOString(), used_by: null }
    invites = [inv, ...invites]
    return delay(inv)
  },
  async updateInvite(code, patch) {
    requireAdmin()
    const inv = invites.find((i) => i.code === code.toUpperCase())
    if (!inv) throw new ApiError(404, 'not_found', '邀请码不存在')
    if (patch.ttl_days !== undefined) inv.expires_at = patch.ttl_days == null ? null : new Date(Date.now() + patch.ttl_days * 86400000).toISOString()
    if (patch.note !== undefined) inv.note = patch.note
    return delay({ ...inv })
  },
  async revokeInvite(code) {
    requireAdmin()
    const inv = invites.find((i) => i.code === code.toUpperCase())
    if (!inv) throw new ApiError(404, 'not_found', '邀请码不存在')
    if (inv.used_by) throw new ApiError(400, 'invite_used', '已使用的邀请码不能作废')
    invites = invites.filter((i) => i !== inv)
  },
}
