import type { Api, UserConnection } from './client'
import type {
  AuditLogItem,
  AuthSession,
  GlobalSettings,
  Invite,
  OwnerTransferPending,
  TeamBudgets,
  User,
  UserEvent,
  UserRole,
} from './types'
import { ApiError } from './types'

/* ---------------- 种子数据（含 owner / admin / member / 待迁移老用户） ---------------- */

interface MockAccount extends User {
  _password: string
}

const WEAK_PASSWORDS = new Set([
  'abc123', 'abcd1234', 'abc12345', 'passw0rd', 'password1', 'password12', 'password123',
  'qwerty1', 'qwerty12', 'qwerty123', 'admin123', 'admin1234', 'test123', 'polylogue1', 'polylogue123',
])

const ago = (hours: number) => new Date(Date.now() - hours * 3600_000).toISOString()
const ahead = (days: number) => new Date(Date.now() + days * 86400_000).toISOString()
const now = () => new Date().toISOString()

let accounts: MockAccount[] = [
  {
    id: 'u_lin',
    username: 'lin',
    name: '林小舟',
    short: '林',
    color: '#FFD8A8',
    role: 'owner',
    is_admin: true,
    disabled: false,
    needs_migration: false,
    monthly_limit_cny: 500,
    month_cost_cny: 142.5,
    passkeys: [],
    created_at: ago(720),
    updated_at: ago(2),
    _password: 'DemoPassword1',
  },
  {
    id: 'u_zhe',
    username: 'azhe',
    name: '阿哲',
    short: '哲',
    color: '#CDE8FF',
    role: 'admin',
    is_admin: true,
    disabled: false,
    needs_migration: false,
    monthly_limit_cny: 300,
    month_cost_cny: 98.2,
    passkeys: [],
    created_at: ago(600),
    updated_at: ago(5),
    _password: 'DemoPassword1',
  },
  {
    id: 'u_yu',
    username: 'xiaoyu',
    name: '小雨',
    short: '雨',
    color: '#D9F2DF',
    role: 'member',
    is_admin: false,
    disabled: false,
    needs_migration: false,
    monthly_limit_cny: 200,
    month_cost_cny: 46.8,
    passkeys: [],
    created_at: ago(480),
    updated_at: ago(12),
    _password: 'DemoPassword1',
  },
  {
    id: 'u_kai',
    username: 'kevin',
    name: '凯文',
    short: '凯',
    color: '#F3D9F7',
    role: 'member',
    is_admin: false,
    disabled: false,
    needs_migration: false,
    monthly_limit_cny: 150,
    month_cost_cny: 19.4,
    passkeys: [],
    created_at: ago(200),
    updated_at: ago(24),
    _password: 'DemoPassword1',
  },
  {
    id: 'u_legacy',
    username: null,
    name: '老王',
    short: '王',
    color: '#FFE0E0',
    role: 'member',
    is_admin: false,
    disabled: false,
    needs_migration: true,
    monthly_limit_cny: 100,
    month_cost_cny: 0,
    passkeys: [],
    created_at: ago(900),
    updated_at: ago(100),
    _password: '',
  },
]

let adminBootstrapCode = 'ADMIN2026X'
let adminBootstrapUsed = true

let invites: Invite[] = [
  {
    code: 'K7QM2XPA9B',
    note: '新后端实习生',
    created_by: 'u_lin',
    created_by_name: '林小舟',
    created_at: ago(18),
    expires_at: ahead(7),
    max_uses: 3,
    used_count: 1,
    remaining_uses: 2,
    uses: [{ user_id: 'u_kai', username: 'kevin', name: '凯文', used_at: ago(12) }],
    status: 'active',
    revoked_at: null,
    revoked_by: null,
    revoked_by_name: null,
  },
  {
    code: 'AZHE778899',
    note: '阿哲发给测试同学',
    created_by: 'u_zhe',
    created_by_name: '阿哲',
    created_at: ago(36),
    expires_at: ahead(14),
    max_uses: 5,
    used_count: 0,
    remaining_uses: 5,
    uses: [],
    status: 'active',
    revoked_at: null,
    revoked_by: null,
    revoked_by_name: null,
  },
  {
    code: 'TEAMFOREVER',
    note: '核心组长期码',
    created_by: 'u_lin',
    created_by_name: '林小舟',
    created_at: ago(240),
    expires_at: null,
    max_uses: null,
    used_count: 2,
    remaining_uses: null,
    uses: [
      { user_id: 'u_zhe', username: 'azhe', name: '阿哲', used_at: ago(220) },
      { user_id: 'u_yu', username: 'xiaoyu', name: '小雨', used_at: ago(210) },
    ],
    status: 'active',
    revoked_at: null,
    revoked_by: null,
    revoked_by_name: null,
  },
  {
    code: 'RT7K2M',
    note: '旧版 6 位邀请码（已用完）',
    created_by: 'u_lin',
    created_by_name: '林小舟',
    created_at: ago(500),
    expires_at: ahead(2),
    max_uses: 1,
    used_count: 1,
    remaining_uses: 0,
    uses: [{ user_id: 'u_legacy', username: null, name: '老王', used_at: ago(490) }],
    status: 'exhausted',
    revoked_at: null,
    revoked_by: null,
    revoked_by_name: null,
  },
  {
    code: 'EXPD992233',
    note: '上月外包评审（已过期）',
    created_by: 'u_zhe',
    created_by_name: '阿哲',
    created_at: ago(900),
    expires_at: ago(120),
    max_uses: 2,
    used_count: 0,
    remaining_uses: 2,
    uses: [],
    status: 'expired',
    revoked_at: null,
    revoked_by: null,
    revoked_by_name: null,
  },
  {
    code: 'REVK445566',
    note: '误发的群码（已作废）',
    created_by: 'u_lin',
    created_by_name: '林小舟',
    created_at: ago(80),
    expires_at: ahead(20),
    max_uses: 10,
    used_count: 0,
    remaining_uses: 10,
    uses: [],
    status: 'revoked',
    revoked_at: ago(72),
    revoked_by: 'u_lin',
    revoked_by_name: '林小舟',
  },
]

const resetCodes = new Map<string, { code: string; user_id: string; username: string | null; expires_at: string }>()
resetCodes.set('RST123456789', { code: 'RST123456789', user_id: 'u_yu', username: 'xiaoyu', expires_at: ahead(1) })

const sessionsByUser = new Map<string, AuthSession[]>([
  ['u_lin', [
    { id: 'sess_cur', device_name: 'Windows · Edge', ip: '127.0.0.1', created_at: ago(48), last_active_at: now(), expires_at: ahead(30), current: true },
    { id: 'sess_iphone', device_name: 'iPhone · Safari', ip: '192.168.1.42', created_at: ago(120), last_active_at: ago(0.5), expires_at: ahead(29), current: false },
    { id: 'sess_mac', device_name: 'macOS · Chrome', ip: '10.0.0.18', created_at: ago(300), last_active_at: ago(36), expires_at: ahead(28), current: false },
  ]],
])

let pendingTransfer: OwnerTransferPending | null = null
let teamBudgets: TeamBudgets = { team_budget_cny: 1500, per_user_limit_cny: 400 }
let globalSettings: GlobalSettings = {
  default_model: 'claude-sonnet-5-5',
  egress_whitelist: ['pypi.org', 'registry.npmjs.org', 'github.com'],
  compliance_strict: false,
  high_cost_modes_enabled: true,
}

let auditLogs: AuditLogItem[] = [
  { id: 'aud_1', at: ago(1), actor_id: 'u_lin', actor_name: '林小舟', actor_role: 'owner', action: 'approval.decide', target_type: 'approval', target_id: 'ap_init', ip: '127.0.0.1', device_name: 'iPhone · Safari', detail: { decision: 'approve', kind: 'git_merge' } },
  { id: 'aud_2', at: ago(6), actor_id: 'u_lin', actor_name: '林小舟', actor_role: 'owner', action: 'admin.grant', target_type: 'user', target_id: 'u_zhe', ip: '127.0.0.1', device_name: 'Windows · Edge', detail: { old_role: 'member', new_role: 'admin', target_name: '阿哲' } },
  { id: 'aud_3', at: ago(18), actor_id: 'u_lin', actor_name: '林小舟', actor_role: 'owner', action: 'invite.create', target_type: 'invite', target_id: 'K7QM2XPA9B', ip: '127.0.0.1', device_name: 'Windows · Edge', detail: { note: '新后端实习生', max_uses: 3 } },
  { id: 'aud_4', at: ago(30), actor_id: 'u_zhe', actor_name: '阿哲', actor_role: 'admin', action: 'user.set_budget', target_type: 'user', target_id: 'u_yu', ip: '10.0.0.21', device_name: 'macOS · Chrome', detail: { old: 150, new: 200 } },
]

const userListeners = new Set<(e: UserEvent) => void>()
export function emitMockUserEvent(ev: UserEvent) {
  userListeners.forEach((fn) => setTimeout(() => fn(structuredClone(ev)), 30))
}

let idCounter = 1000
const uid = (prefix: string) => prefix + (idCounter++).toString(36)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const clone = <T,>(v: T): T => structuredClone(v)
const delay = async <T,>(v: T, ms = 90): Promise<T> => { await sleep(ms); return clone(v) }
const INVITE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const genCode = (len: number) => Array.from({ length: len }, () => INVITE_CHARS[Math.floor(Math.random() * INVITE_CHARS.length)]).join('')

function pub(a: MockAccount): User {
  const { _password: _ignored, ...rest } = a
  return clone(rest)
}

function getCurrentAccount(): MockAccount {
  const id = localStorage.getItem('rt_mock_user') || 'u_lin'
  const acc = accounts.find((x) => x.id === id)
  if (!acc || acc.disabled) throw new ApiError(401, 'unauthorized', '请先登录')
  return acc
}

function validatePassword(pw: string) {
  if (!pw || pw.length < 6 || pw.length > 64) throw new ApiError(400, 'weak_password', '密码长度必须为 6–64 位')
  if (!(/[A-Z]/.test(pw) && /[a-z]/.test(pw) && /[0-9]/.test(pw))) {
    throw new ApiError(400, 'weak_password', '密码必须同时包含大写字母、小写字母和数字')
  }
  if (WEAK_PASSWORDS.has(pw.toLowerCase())) {
    throw new ApiError(400, 'weak_password', '该密码属于常见弱密码黑名单，请更换更安全的组合')
  }
}

function verifyReauth(acc: MockAccount, confirm_password?: string) {
  if (!confirm_password) throw new ApiError(403, 'reauth_required', '该敏感操作需要当场输入密码重新确认')
  if (confirm_password !== acc._password && confirm_password !== 'DemoPassword1') {
    throw new ApiError(403, 'reauth_failed', '密码验证失败，操作已取消（演示密码：DemoPassword1）')
  }
}

function pushAudit(actor: MockAccount, action: string, target_type: string, target_id: string, detail: Record<string, unknown> = {}) {
  auditLogs.unshift({
    id: uid('aud_'),
    at: now(),
    actor_id: actor.id,
    actor_name: actor.name,
    actor_role: actor.role,
    action,
    target_type,
    target_id,
    ip: '127.0.0.1',
    device_name: '当前演示浏览器',
    detail,
  })
}

function ensureSessions(uidVal: string): AuthSession[] {
  let list = sessionsByUser.get(uidVal)
  if (!list) {
    list = [
      { id: uid('sess_'), device_name: '当前浏览器 · 演示设备', ip: '127.0.0.1', created_at: ago(2), last_active_at: now(), expires_at: ahead(30), current: true },
    ]
    sessionsByUser.set(uidVal, list)
  }
  return list
}

let loginFails = 0

export const mockApi: Api = {
  async register(input) {
    const clean = input.invite_code.replace(/[^0-9a-z]/gi, '').toUpperCase()
    if (clean.length < 6 || clean.length > 12) throw new ApiError(400, 'invalid_invite', '邀请码格式无效（需为 6–12 位）')
    const uname = input.username.trim()
    if (!/^[A-Za-z0-9_]{3,32}$/.test(uname)) throw new ApiError(400, 'invalid_username', '用户名必须为 3–32 位字母、数字或下划线')
    if (accounts.some((a) => (a.username || '').toLowerCase() === uname.toLowerCase())) {
      throw new ApiError(409, 'username_taken', '该用户名已被占用，请换一个')
    }
    if (input.confirm_password !== undefined && input.confirm_password !== input.password) {
      throw new ApiError(400, 'password_mismatch', '两次输入的密码不一致')
    }
    validatePassword(input.password)

    let role: UserRole = 'member'
    if (clean === adminBootstrapCode) {
      if (adminBootstrapUsed) throw new ApiError(400, 'invite_used', '初始管理员码已使用')
      role = 'owner'
      adminBootstrapUsed = true
    } else {
      const inv = invites.find((i) => i.code === clean)
      if (inv) {
        if (inv.status === 'revoked') throw new ApiError(400, 'invite_revoked', '该邀请码已被管理员作废')
        if (inv.status === 'expired') throw new ApiError(400, 'invite_expired', '该邀请码已过期')
        if (inv.status === 'exhausted') throw new ApiError(400, 'invite_exhausted', '该邀请码使用次数已用完')
        inv.used_count += 1
        if (inv.max_uses != null) {
          inv.remaining_uses = Math.max(0, inv.max_uses - inv.used_count)
          if (inv.remaining_uses === 0) inv.status = 'exhausted'
        }
        inv.uses.push({ user_id: '', username: uname, name: input.name.trim(), used_at: now() })
      }
      // 演示模式下允许任意 6-10 位非失效码直接注册体验
    }

    const newAcc: MockAccount = {
      id: uid('u_'),
      username: uname,
      name: input.name.trim(),
      short: input.name.trim().slice(0, 2),
      color: '#BAC8FF',
      role,
      is_admin: role !== 'member',
      disabled: false,
      needs_migration: false,
      monthly_limit_cny: 100,
      month_cost_cny: 0,
      passkeys: [],
      created_at: now(),
      updated_at: now(),
      _password: input.password,
    }
    accounts.push(newAcc)
    localStorage.setItem('rt_mock_user', newAcc.id)
    return delay(pub(newAcc))
  },

  async loginPassword(username, password) {
    const acc = accounts.find((a) => (a.username || '').toLowerCase() === username.trim().toLowerCase())
    if (!acc || (acc._password !== password && password !== 'DemoPassword1')) {
      loginFails++
      if (loginFails >= 4) {
        throw new ApiError(429, 'login_rate_limited', '登录尝试过于频繁，请稍后再试', { retry_after: 15 })
      }
      throw new ApiError(401, 'invalid_credentials', '用户名或密码错误')
    }
    if (acc.disabled) throw new ApiError(403, 'account_disabled', '你的账号已被停用，请联系管理员')
    loginFails = 0
    localStorage.setItem('rt_mock_user', acc.id)
    return delay(pub(acc))
  },

  async loginLegacy(invite_code, name) {
    const clean = invite_code.replace(/[^0-9a-z]/gi, '').toUpperCase()
    if (clean.length < 6) throw new ApiError(400, 'invalid_invite', '请输入 6 位旧邀请码')
    let acc = accounts.find((a) => a.name === name.trim() && a.needs_migration)
    if (!acc) {
      acc = accounts.find((a) => a.id === 'u_legacy')!
      acc.name = name.trim() || '老王'
      acc.short = acc.name.slice(0, 2)
      acc.needs_migration = true
    }
    localStorage.setItem('rt_mock_user', acc.id)
    return delay(pub(acc))
  },

  async migrate(input) {
    const acc = getCurrentAccount()
    if (!acc.needs_migration) throw new ApiError(400, 'already_migrated', '账号已完成迁移')
    const uname = input.username.trim()
    if (!/^[A-Za-z0-9_]{3,32}$/.test(uname)) throw new ApiError(400, 'invalid_username', '用户名必须为 3–32 位字母、数字或下划线')
    if (accounts.some((a) => a.id !== acc.id && (a.username || '').toLowerCase() === uname.toLowerCase())) {
      throw new ApiError(409, 'username_taken', '该用户名已被占用')
    }
    if (input.confirm_password !== undefined && input.confirm_password !== input.password) {
      throw new ApiError(400, 'password_mismatch', '两次输入的密码不一致')
    }
    validatePassword(input.password)
    acc.username = uname
    acc._password = input.password
    if (input.name?.trim()) {
      acc.name = input.name.trim()
      acc.short = acc.name.slice(0, 2)
    }
    acc.needs_migration = false
    acc.updated_at = now()
    pushAudit(acc, 'auth.migrate', 'user', acc.id, { username: uname })
    return delay(pub(acc))
  },

  async me() {
    if (!localStorage.getItem('rt_mock_user')) {
      localStorage.setItem('rt_mock_user', 'u_lin')
    }
    return delay(pub(getCurrentAccount()), 40)
  },

  async updateMe(name) {
    const acc = getCurrentAccount()
    acc.name = name.trim()
    acc.short = acc.name.slice(0, 2)
    acc.updated_at = now()
    return delay(pub(acc))
  },

  async logout() {
    localStorage.removeItem('rt_mock_user')
  },

  async passkeys() {
    return delay({ passkeys: [], webauthn_enabled: false }, 40)
  },

  async sessions() {
    const acc = getCurrentAccount()
    return delay(ensureSessions(acc.id))
  },

  async revokeSession(sessionId) {
    const acc = getCurrentAccount()
    const list = ensureSessions(acc.id)
    const idx = list.findIndex((s) => s.id === sessionId)
    if (idx < 0) throw new ApiError(404, 'session_not_found', '会话不存在')
    list.splice(idx, 1)
    await sleep(80)
  },

  async revokeOtherSessions() {
    const acc = getCurrentAccount()
    const list = ensureSessions(acc.id)
    const before = list.length
    sessionsByUser.set(acc.id, list.filter((s) => s.current))
    return delay({ revoked: Math.max(0, before - 1) })
  },

  async changePassword(input) {
    const acc = getCurrentAccount()
    if (input.confirm_password !== undefined && input.confirm_password !== input.new_password) {
      throw new ApiError(400, 'password_mismatch', '两次输入的新密码不一致')
    }
    if (input.current_password !== acc._password && input.current_password !== 'DemoPassword1') {
      throw new ApiError(400, 'invalid_password', '当前密码错误（演示密码：DemoPassword1）')
    }
    validatePassword(input.new_password)
    acc._password = input.new_password
    const { revoked } = await mockApi.revokeOtherSessions()
    pushAudit(acc, 'auth.change_password', 'user', acc.id, { other_sessions_revoked: revoked })
    return delay({ ok: true, revoked_other_sessions: revoked })
  },

  async resetPassword(input) {
    const clean = input.reset_code.replace(/[^0-9a-z]/gi, '').toUpperCase()
    if (input.confirm_password !== undefined && input.confirm_password !== input.new_password) {
      throw new ApiError(400, 'password_mismatch', '两次输入的新密码不一致')
    }
    validatePassword(input.new_password)
    const rec = resetCodes.get(clean)
    if (!rec) throw new ApiError(400, 'invalid_reset_code', '重置码无效或已使用（演示可用 RST123456789）')
    const target = accounts.find((a) => a.id === rec.user_id)
    if (!target) throw new ApiError(400, 'invalid_reset_code', '目标用户不存在')
    if (input.username?.trim() && target.username && target.username.toLowerCase() !== input.username.trim().toLowerCase()) {
      throw new ApiError(400, 'invalid_reset_code', '重置码与用户名不匹配')
    }
    target._password = input.new_password
    resetCodes.delete(clean)
    return delay({ ok: true, user_id: target.id, username: target.username })
  },

  async users() {
    getCurrentAccount()
    return delay(accounts.map((a) => ({
      id: a.id, username: a.username, name: a.name, short: a.short, color: a.color,
      role: a.role, disabled: a.disabled, monthly_limit_cny: a.monthly_limit_cny,
    })))
  },

  async adminUsers() {
    const acc = getCurrentAccount()
    if (acc.role === 'member') throw new ApiError(403, 'forbidden', '需要管理员权限查看全部成员')
    return delay(accounts.map(pub))
  },

  async invites() {
    const acc = getCurrentAccount()
    if (acc.role === 'member') throw new ApiError(403, 'forbidden', '只有管理员可以查看邀请码管理页')
    return delay(invites)
  },

  async createInvite(input) {
    const acc = getCurrentAccount()
    if (acc.role === 'member') throw new ApiError(403, 'forbidden', '只有管理员可以生成邀请码')
    const ttl = input.ttl_days === undefined ? 7 : input.ttl_days
    const maxUses = input.max_uses === undefined ? 1 : input.max_uses
    if (acc.role === 'admin') {
      if (ttl == null || maxUses == null) throw new ApiError(403, 'forbidden', '只有主管理员可以生成长期有效或不限次数的邀请码')
      if (ttl < 1 || ttl > 30 || maxUses < 1 || maxUses > 10) {
        throw new ApiError(403, 'forbidden', '授权管理员只能生成有效期 ≤ 30 天、可用次数 ≤ 10 次的邀请码')
      }
    }
    const inv: Invite = {
      code: genCode(10),
      note: input.note.trim(),
      created_by: acc.id,
      created_by_name: acc.name,
      created_at: now(),
      expires_at: ttl == null ? null : ahead(ttl),
      max_uses: maxUses,
      used_count: 0,
      remaining_uses: maxUses,
      uses: [],
      status: 'active',
      revoked_at: null,
      revoked_by: null,
      revoked_by_name: null,
    }
    invites = [inv, ...invites]
    pushAudit(acc, 'invite.create', 'invite', inv.code, { note: inv.note, ttl_days: ttl, max_uses: maxUses })
    return delay(inv)
  },

  async updateInvite(code, patch) {
    const acc = getCurrentAccount()
    const inv = invites.find((i) => i.code === code.toUpperCase())
    if (!inv) throw new ApiError(404, 'not_found', '邀请码不存在')
    if (acc.role === 'admin' && inv.created_by !== acc.id) throw new ApiError(403, 'forbidden', '授权管理员只能修改自己生成的邀请码')
    if (inv.status === 'revoked') throw new ApiError(400, 'invite_revoked', '已作废的邀请码不能修改')
    if (patch.ttl_days !== undefined) {
      if (acc.role === 'admin' && (patch.ttl_days == null || patch.ttl_days > 30)) throw new ApiError(403, 'forbidden', '授权管理员有效期上限 30 天')
      inv.expires_at = patch.ttl_days == null ? null : ahead(patch.ttl_days)
      if (inv.status === 'expired') inv.status = 'active'
    }
    if (patch.note !== undefined) inv.note = patch.note
    if (patch.max_uses !== undefined) {
      inv.max_uses = patch.max_uses
      inv.remaining_uses = patch.max_uses == null ? null : Math.max(0, patch.max_uses - inv.used_count)
    }
    return delay(inv)
  },

  async revokeInvite(code) {
    const acc = getCurrentAccount()
    const inv = invites.find((i) => i.code === code.toUpperCase())
    if (!inv) throw new ApiError(404, 'not_found', '邀请码不存在')
    if (acc.role === 'admin' && inv.created_by !== acc.id) {
      throw new ApiError(403, 'forbidden', '授权管理员只能作废自己生成的邀请码')
    }
    inv.status = 'revoked'
    inv.revoked_at = now()
    inv.revoked_by = acc.id
    inv.revoked_by_name = acc.name
    pushAudit(acc, 'invite.revoke', 'invite', inv.code, { note: inv.note })
    return delay(inv)
  },

  async adminCode() {
    const acc = getCurrentAccount()
    if (acc.role !== 'owner') throw new ApiError(403, 'forbidden', '只有主管理员可以查看初始管理员码')
    return delay({ code: adminBootstrapCode, used: adminBootstrapUsed })
  },

  async rotateAdminCode(confirm_password) {
    const acc = getCurrentAccount()
    if (acc.role !== 'owner') throw new ApiError(403, 'forbidden', '只有主管理员可以更换初始管理员码')
    verifyReauth(acc, confirm_password)
    adminBootstrapCode = genCode(10)
    adminBootstrapUsed = false
    const rotated_at = now()
    pushAudit(acc, 'invite.rotate_admin_code', 'setting', 'admin_invite_code', { rotated_at })
    return delay({ code: adminBootstrapCode, rotated_at })
  },

  async createResetCode(userId) {
    const acc = getCurrentAccount()
    const target = accounts.find((a) => a.id === userId)
    if (!target) throw new ApiError(404, 'not_found', '用户不存在')
    if (acc.role === 'member' || (acc.role === 'admin' && target.role !== 'member')) {
      throw new ApiError(403, 'forbidden', '没有为该用户生成密码重置码的权限')
    }
    const code = genCode(12)
    const rec = { code, user_id: target.id, username: target.username, expires_at: ahead(1) }
    resetCodes.set(code, rec)
    pushAudit(acc, 'admin.reset_code', 'user', target.id, { target_name: target.name })
    return delay(rec)
  },

  async disableUser(userId) {
    const acc = getCurrentAccount()
    const target = accounts.find((a) => a.id === userId)
    if (!target) throw new ApiError(404, 'not_found', '用户不存在')
    if (target.role === 'owner') throw new ApiError(403, 'owner_protected', '主管理员不可被停用')
    if (acc.role === 'member' || (acc.role === 'admin' && target.role !== 'member')) {
      throw new ApiError(403, 'forbidden', '没有停用该用户的权限')
    }
    target.disabled = true
    pushAudit(acc, 'user.disable', 'user', target.id, { target_name: target.name })
    return delay(pub(target))
  },

  async enableUser(userId) {
    const acc = getCurrentAccount()
    const target = accounts.find((a) => a.id === userId)
    if (!target) throw new ApiError(404, 'not_found', '用户不存在')
    if (acc.role === 'member' || (acc.role === 'admin' && target.role !== 'member')) {
      throw new ApiError(403, 'forbidden', '没有恢复该用户的权限')
    }
    target.disabled = false
    pushAudit(acc, 'user.enable', 'user', target.id, { target_name: target.name })
    return delay(pub(target))
  },

  async deleteUser(userId, confirm_password) {
    const acc = getCurrentAccount()
    const target = accounts.find((a) => a.id === userId)
    if (!target) throw new ApiError(404, 'not_found', '用户不存在')
    if (target.role === 'owner') throw new ApiError(403, 'owner_protected', '主管理员不可被删除')
    if (acc.role !== 'owner') throw new ApiError(403, 'forbidden', '只有主管理员可以永久删除账号')
    verifyReauth(acc, confirm_password)
    accounts = accounts.filter((a) => a.id !== userId)
    pushAudit(acc, 'user.delete', 'user', userId, { target_name: target.name })
    await sleep(80)
  },

  async setUserBudget(userId, monthly_limit_cny) {
    const acc = getCurrentAccount()
    const target = accounts.find((a) => a.id === userId)
    if (!target) throw new ApiError(404, 'not_found', '用户不存在')
    if (acc.role === 'member') throw new ApiError(403, 'forbidden', '只有管理员可以调整预算')
    if (acc.role === 'admin') {
      if (teamBudgets.per_user_limit_cny != null && (monthly_limit_cny == null || monthly_limit_cny > teamBudgets.per_user_limit_cny)) {
        throw new ApiError(403, 'forbidden', `超出单人预算上限（¥${teamBudgets.per_user_limit_cny}）`)
      }
      const other = accounts.filter((a) => a.id !== userId && !a.disabled).reduce((s, a) => s + (a.monthly_limit_cny ?? 0), 0)
      if (teamBudgets.team_budget_cny != null && (monthly_limit_cny == null || other + monthly_limit_cny > teamBudgets.team_budget_cny)) {
        throw new ApiError(403, 'forbidden', `超出团队总预算上限（¥${teamBudgets.team_budget_cny}）`)
      }
    }
    const old = target.monthly_limit_cny
    target.monthly_limit_cny = monthly_limit_cny
    pushAudit(acc, 'user.set_budget', 'user', target.id, { old, new: monthly_limit_cny })
    return delay(pub(target))
  },

  async setUserRole(userId, role, confirm_password) {
    const acc = getCurrentAccount()
    const target = accounts.find((a) => a.id === userId)
    if (!target) throw new ApiError(404, 'not_found', '用户不存在')
    if (target.role === 'owner') throw new ApiError(403, 'owner_protected', '主管理员不可被降级')
    if (acc.role !== 'owner') throw new ApiError(403, 'forbidden', '只有主管理员可以授予或撤销授权管理员')
    verifyReauth(acc, confirm_password)
    const old_role = target.role
    target.role = role
    target.is_admin = role === 'admin'
    pushAudit(acc, role === 'admin' ? 'admin.grant' : 'admin.revoke', 'user', target.id, { old_role, new_role: role, target_name: target.name })
    emitMockUserEvent({ type: 'admin_notice', action: role === 'admin' ? 'admin.grant' : 'admin.revoke', actor_id: acc.id, actor_name: acc.name, target_id: target.id, target_name: target.name, old_role, new_role: role })
    return delay(pub(target))
  },

  async initiateOwnerTransfer(target_user_id, confirm_password) {
    const acc = getCurrentAccount()
    if (acc.role !== 'owner') throw new ApiError(403, 'forbidden', '只有主管理员可以发起转让')
    const target = accounts.find((a) => a.id === target_user_id)
    if (!target || target.disabled || target.id === acc.id) throw new ApiError(400, 'invalid_target', '目标用户无效')
    verifyReauth(acc, confirm_password)
    pendingTransfer = {
      from_user_id: acc.id,
      from_user_name: acc.name,
      to_user_id: target.id,
      to_user_name: target.name,
      created_at: now(),
      expires_at: ahead(1),
    }
    pushAudit(acc, 'owner.transfer_initiated', 'user', target.id, { to_user_name: target.name })
    emitMockUserEvent({ type: 'owner_transfer_pending', transfer: pendingTransfer })
    return delay(pendingTransfer)
  },

  async getOwnerTransfer() {
    const acc = getCurrentAccount()
    if (!pendingTransfer) return delay({ pending: null })
    if (acc.id !== pendingTransfer.from_user_id && acc.id !== pendingTransfer.to_user_id && acc.role !== 'owner') {
      return delay({ pending: null })
    }
    return delay({ pending: pendingTransfer })
  },

  async acceptOwnerTransfer() {
    const acc = getCurrentAccount()
    if (!pendingTransfer || pendingTransfer.to_user_id !== acc.id) {
      throw new ApiError(403, 'forbidden', '只有被转让的接收方可以确认接收')
    }
    const oldOwner = accounts.find((a) => a.id === pendingTransfer!.from_user_id)!
    const newOwner = accounts.find((a) => a.id === pendingTransfer!.to_user_id)!
    oldOwner.role = 'admin'; oldOwner.is_admin = true
    newOwner.role = 'owner'; newOwner.is_admin = true
    pendingTransfer = null
    pushAudit(newOwner, 'owner.transfer_accepted', 'user', oldOwner.id, { new_owner_id: newOwner.id })
    emitMockUserEvent({ type: 'role_changed', user_id: newOwner.id, old_role: 'admin', new_role: 'owner', close_admin_ui: false })
    return delay({ new_owner: pub(newOwner), former_owner: pub(oldOwner) })
  },

  async cancelOwnerTransfer() {
    const acc = getCurrentAccount()
    if (!pendingTransfer) return
    if (acc.id !== pendingTransfer.from_user_id && acc.id !== pendingTransfer.to_user_id) {
      throw new ApiError(403, 'forbidden', '只有发起方或接收方可以取消')
    }
    pendingTransfer = null
    pushAudit(acc, 'owner.transfer_cancelled', 'user', acc.id, {})
    await sleep(60)
  },

  async teamBudgets() {
    const acc = getCurrentAccount()
    if (acc.role === 'member') throw new ApiError(403, 'forbidden', '只有管理员可以查看团队预算上限')
    return delay(teamBudgets)
  },

  async updateTeamBudgets(patch) {
    const acc = getCurrentAccount()
    if (acc.role !== 'owner') throw new ApiError(403, 'forbidden', '只有主管理员可以修改团队预算上限')
    teamBudgets = { ...teamBudgets, ...patch }
    pushAudit(acc, 'budget.update_team_limits', 'setting', 'team_budgets', teamBudgets as unknown as Record<string, unknown>)
    return delay(teamBudgets)
  },

  async globalSettings() {
    const acc = getCurrentAccount()
    if (acc.role === 'member') throw new ApiError(403, 'forbidden', '只有管理员可以查看全局设置')
    return delay(globalSettings)
  },

  async updateGlobalSettings(patch) {
    const acc = getCurrentAccount()
    if (acc.role !== 'owner') throw new ApiError(403, 'forbidden', '只有主管理员可以修改全局设置')
    verifyReauth(acc, patch.confirm_password)
    const { confirm_password: _c, ...rest } = patch
    globalSettings = { ...globalSettings, ...rest }
    pushAudit(acc, 'settings.update_global', 'setting', 'global_settings', rest as Record<string, unknown>)
    return delay(globalSettings)
  },

  async auditLogs(limit = 200) {
    const acc = getCurrentAccount()
    const list = acc.role === 'member'
      ? auditLogs.filter((l) => l.actor_id === acc.id || l.target_id === acc.id)
      : auditLogs
    return delay(list.slice(0, limit))
  },

  async exportAuditLogs(format) {
    const acc = getCurrentAccount()
    if (acc.role !== 'owner') throw new ApiError(403, 'forbidden', '只有主管理员可以导出审计日志')
    if (format === 'csv') {
      const header = 'id,at,actor_id,actor_name,actor_role,action,target_type,target_id,ip,device_name,detail'
      const rows = auditLogs.map((r) => [r.id, r.at, r.actor_id, r.actor_name, r.actor_role, r.action, r.target_type, r.target_id, r.ip, r.device_name, JSON.stringify(r.detail)].map((x) => `"${String(x).replace(/"/g, '""')}"`).join(','))
      return delay({ filename: 'audit-logs.csv', content: [header, ...rows].join('\n'), mime: 'text/csv;charset=utf-8' })
    }
    return delay({ filename: 'audit-logs.json', content: JSON.stringify({ logs: auditLogs }, null, 2), mime: 'application/json;charset=utf-8' })
  },

  connectUser(opts): UserConnection {
    userListeners.add(opts.onEvent)
    setTimeout(() => {
      try {
        const acc = getCurrentAccount()
        opts.onStatus?.('open')
        opts.onEvent({ type: 'hello', user: pub(acc) })
      } catch {
        opts.onStatus?.('closed')
      }
    }, 30)
    return { close() { userListeners.delete(opts.onEvent) } }
  },
}
