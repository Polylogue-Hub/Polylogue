import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, type AdminCodeInfo, type Invite, type InviteStatus } from '../api'
import { AdminGuard } from '../components/AdminGuard'
import { Icon } from '../components/Icon'
import { StepUpSheet } from '../components/StepUpSheet'
import { fmtDateTime } from '../labels'
import { useSession } from '../state/session'
import { useToast } from '../state/toast'

type Filter = 'all' | 'active' | 'exhausted' | 'closed'

const STATUS_META: Record<InviteStatus, { label: string; cls: string }> = {
  active: { label: '可用', cls: 'b-ok' },
  exhausted: { label: '已用完', cls: 'b-info' },
  expired: { label: '已过期', cls: 'b-mute' },
  revoked: { label: '已作废', cls: 'b-red' },
}

const fmtCode = (code: string) => {
  const c = code.replace(/[^0-9A-Z]/gi, '').toUpperCase()
  if (c.length === 10) return `${c.slice(0, 5)}-${c.slice(5)}`
  if (c.length === 8) return `${c.slice(0, 4)}-${c.slice(4)}`
  return c
}

export function AdminInvitesPage() {
  return (
    <AdminGuard pageName="邀请码管理页">
      <AdminInvitesInner />
    </AdminGuard>
  )
}

function AdminInvitesInner() {
  const { user } = useSession()
  const toast = useToast()
  const isOwner = user?.role === 'owner'

  const [list, setList] = useState<Invite[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<Filter>('all')
  const [expanded, setExpanded] = useState<string | null>(null)

  // 初始管理员码（仅主管理员可见）
  const [adminCode, setAdminCode] = useState<AdminCodeInfo | null>(null)
  const [showAdminCode, setShowAdminCode] = useState(false)
  const [rotateStepUp, setRotateStepUp] = useState(false)

  // 生成新邀请码表单
  const [note, setNote] = useState('')
  const [ttl, setTtl] = useState<'1' | '7' | '30' | 'forever'>('7')
  const [usesMode, setUsesMode] = useState<'1' | 'custom' | 'unlimited'>('1')
  const [customUses, setCustomUses] = useState('5')
  const [creating, setCreating] = useState(false)
  const [freshInvite, setFreshInvite] = useState<Invite | null>(null)

  // 作废确认抽屉
  const [revoking, setRevoking] = useState<Invite | null>(null)

  const load = useCallback(async () => {
    try {
      const items = await api.invites()
      setList(items)
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    load()
    if (isOwner) {
      api.adminCode().then(setAdminCode).catch(() => setAdminCode(null))
    } else {
      setAdminCode(null)
    }
  }, [load, isOwner])

  const counts = useMemo(() => ({
    all: list.length,
    active: list.filter((i) => i.status === 'active').length,
    exhausted: list.filter((i) => i.status === 'exhausted').length,
    closed: list.filter((i) => i.status === 'expired' || i.status === 'revoked').length,
  }), [list])

  const visible = useMemo(() => {
    if (filter === 'active') return list.filter((i) => i.status === 'active')
    if (filter === 'exhausted') return list.filter((i) => i.status === 'exhausted')
    if (filter === 'closed') return list.filter((i) => i.status === 'expired' || i.status === 'revoked')
    return list
  }, [list, filter])

  const regLink = (code: string) => `${window.location.origin}/register?invite=${encodeURIComponent(code)}`

  const copyText = (text: string, label: string) => {
    navigator.clipboard?.writeText(text).then(() => toast(`${label}已复制`), () => toast(text))
  }

  async function shareInvite(code: string) {
    const url = regLink(code)
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Polylogue 团队邀请码', text: `使用邀请码 ${fmtCode(code)} 加入团队`, url })
        return
      } catch { /* cancelled */ }
    }
    copyText(url, '注册链接')
  }

  async function handleCreate() {
    const ttlDays = ttl === 'forever' ? null : Number(ttl)
    const maxUses = usesMode === 'unlimited' ? null : usesMode === '1' ? 1 : Math.max(1, Math.floor(Number(customUses) || 1))
    if (!isOwner && (ttlDays == null || ttlDays > 30 || maxUses == null || maxUses > 10)) {
      toast('授权管理员仅限生成有效期 ≤ 30 天、可用次数 ≤ 10 次的邀请码')
      return
    }
    setCreating(true)
    try {
      const inv = await api.createInvite({ note: note.trim(), ttl_days: ttlDays, max_uses: maxUses })
      setFreshInvite(inv)
      setNote('')
      await load()
      copyText(inv.code, `邀请码 ${fmtCode(inv.code)}`)
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setCreating(false)
    }
  }

  async function confirmRevoke() {
    if (!revoking) return
    try {
      await api.revokeInvite(revoking.code)
      setRevoking(null)
      await load()
      toast(`邀请码 ${fmtCode(revoking.code)} 已作废（历史记录仍保留）`)
    } catch (e) {
      toast((e as Error).message)
    }
  }

  return (
    <section className="view">
      <div className="page" style={{ maxWidth: 960 }}>
        <header className="page-head">
          <div>
            <h1>邀请码管理</h1>
            <p>所有邀请码长期保存不删除，仅切换状态（可用 / 已用完 / 已过期 / 已作废），完整记录使用人。</p>
          </div>
          <span className={`badge ${isOwner ? 'b-warn' : 'b-info'}`}>
            <Icon name={isOwner ? 'crown' : 'shield'} size={12} />
            {isOwner ? '主管理员视角' : '授权管理员视角'}
          </span>
        </header>

        {/* 初始管理员码卡片：仅主管理员可见 */}
        {isOwner && adminCode && (
          <div className="card panel-card" style={{ marginBottom: 16, borderColor: 'color-mix(in srgb, var(--warn) 40%, var(--border))' }}>
            <div className="row wrap">
              <div className="grow">
                <div className="row">
                  <Icon name="crown" size={16} style={{ color: 'var(--warn)' }} />
                  <h2 className="card-h">初始管理员码（仅主管理员可见）</h2>
                  <span className={`badge ${adminCode.used ? 'b-info' : 'b-ok'}`}>{adminCode.used ? '已使用' : '尚未使用'}</span>
                </div>
                <p className="faint" style={{ fontSize: 12, marginTop: 4 }}>
                  用于团队首次部署注册主管理员账号。授权管理员不可见，更换后旧码立即失效。
                </p>
              </div>
              <div className="row wrap">
                <span className="invite-code mono" style={{ fontSize: 15 }}>
                  {showAdminCode ? fmtCode(adminCode.code) : '•••••-•••••'}
                </span>
                <button className="btn btn-quiet sm" onClick={() => setShowAdminCode((v) => !v)}>
                  <Icon name={showAdminCode ? 'eyeOff' : 'eye'} size={13} />{showAdminCode ? '遮罩' : '显示'}
                </button>
                {showAdminCode && (
                  <button className="btn btn-quiet sm" onClick={() => copyText(adminCode.code, '初始管理员码')}>复制</button>
                )}
                <button className="btn btn-no sm" onClick={() => setRotateStepUp(true)}>更换</button>
              </div>
            </div>
          </div>
        )}

        {/* 生成新邀请码 */}
        <div className="card panel-card" style={{ marginBottom: 16 }}>
          <div className="row wrap">
            <h2 className="card-h">生成新邀请码</h2>
            <span className="sp" />
            <span className="faint" style={{ fontSize: 12 }}>通过邀请码注册的账号一律为普通成员，管理员权限需主管理员另行授予</span>
          </div>

          {!isOwner && (
            <div className="auth-alert warn">
              <Icon name="lock" size={14} />
              <span>授权管理员权限范围：有效期最长 30 天、可用次数最多 10 次，且只能作废自己生成的邀请码。</span>
            </div>
          )}

          <div className="invite-form-grid">
            <div className="field">
              <label>有效期</label>
              <div className="seg sm" role="group" aria-label="有效期">
                {([['1', '1 天'], ['7', '7 天'], ['30', '30 天']] as const).map(([v, l]) => (
                  <button key={v} type="button" aria-pressed={ttl === v} onClick={() => setTtl(v)}>{l}</button>
                ))}
                <button
                  type="button"
                  aria-pressed={ttl === 'forever'}
                  disabled={!isOwner}
                  title={isOwner ? '长期有效' : '长期有效需主管理员生成'}
                  onClick={() => isOwner && setTtl('forever')}
                >
                  {!isOwner && <Icon name="lock" size={11} />}长期
                </button>
              </div>
              {!isOwner && <small className="faint">🔒 长期有效需主管理员生成</small>}
            </div>

            <div className="field">
              <label>可用次数</label>
              <div className="row wrap">
                <div className="seg sm" role="group" aria-label="可用次数">
                  <button type="button" aria-pressed={usesMode === '1'} onClick={() => setUsesMode('1')}>1 次</button>
                  <button type="button" aria-pressed={usesMode === 'custom'} onClick={() => setUsesMode('custom')}>多次</button>
                  <button
                    type="button"
                    aria-pressed={usesMode === 'unlimited'}
                    disabled={!isOwner}
                    title={isOwner ? '不限次数' : '不限次数需主管理员生成'}
                    onClick={() => isOwner && setUsesMode('unlimited')}
                  >
                    {!isOwner && <Icon name="lock" size={11} />}不限
                  </button>
                </div>
                {usesMode === 'custom' && (
                  <input
                    className="input sm mono"
                    type="number"
                    min={1}
                    max={isOwner ? 100000 : 10}
                    style={{ width: 88 }}
                    value={customUses}
                    onChange={(e) => setCustomUses(e.target.value)}
                    aria-label="可用次数数值"
                  />
                )}
              </div>
              {!isOwner && <small className="faint">🔒 不限次数需主管理员生成（授权管理员最多 10 次）</small>}
            </div>

            <div className="field">
              <label htmlFor="inv-note">备注（选填）</label>
              <input
                id="inv-note"
                className="input"
                maxLength={40}
                placeholder="例如：给新来的后端同学"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') handleCreate() }}
              />
            </div>
          </div>

          <div className="row">
            <span className="sp" />
            <button className="btn btn-pri" onClick={handleCreate} disabled={creating}>
              <Icon name="plus" size={14} />{creating ? '生成中…' : '生成邀请码'}
            </button>
          </div>

          {freshInvite && (
            <div className="fresh-invite-box">
              <div className="row wrap">
                <div>
                  <small className="faint">新邀请码已生成</small>
                  <div className="invite-big mono" style={{ margin: '4px 0 0', fontSize: 22 }}>{fmtCode(freshInvite.code)}</div>
                </div>
                <span className="sp" />
                <div className="row wrap">
                  <button className="btn btn-quiet sm" onClick={() => copyText(freshInvite.code, '邀请码')}>
                    <Icon name="copy" size={12} />复制码
                  </button>
                  <button className="btn btn-quiet sm" onClick={() => copyText(regLink(freshInvite.code), '注册链接')}>
                    <Icon name="link" size={12} />复制注册链接
                  </button>
                  <button className="btn btn-pri sm" onClick={() => shareInvite(freshInvite.code)}>
                    <Icon name="share" size={12} />分享
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 筛选与列表 */}
        <div className="row wrap" style={{ marginBottom: 12 }}>
          <div className="seg sm" role="group" aria-label="按状态筛选邀请码">
            {([
              ['all', `全部 (${counts.all})`],
              ['active', `可用 (${counts.active})`],
              ['exhausted', `已用完 (${counts.exhausted})`],
              ['closed', `过期与作废 (${counts.closed})`],
            ] as const).map(([k, l]) => (
              <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>{l}</button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="col gap3">
            <div className="skeleton-card" />
            <div className="skeleton-card" />
          </div>
        ) : !visible.length ? (
          <div className="card empty-card">
            <b>当前筛选下没有邀请码</b>
            <p className="faint">上方可生成新的邀请码，发给要加入团队的成员。</p>
          </div>
        ) : (
          <div className="col gap3">
            {visible.map((inv) => {
              const st = STATUS_META[inv.status] ?? STATUS_META.active
              const canRevoke = inv.status !== 'revoked' && (isOwner || inv.created_by === user?.id)
              const isOpen = expanded === inv.code
              return (
                <div key={inv.code} className="card tight invite-card">
                  <div className="row wrap">
                    <span className="invite-code mono" style={inv.status === 'revoked' || inv.status === 'expired' ? { opacity: 0.6, textDecoration: 'line-through' } : undefined}>
                      {fmtCode(inv.code)}
                    </span>
                    <span className={`badge ${st.cls}`}>{st.label}</span>
                    {inv.expires_at == null && <span className="badge b-warn">长期有效</span>}
                    {inv.max_uses == null && <span className="badge b-pri">不限次数</span>}
                    <span className="sp" />
                    <span className="mono num faint" style={{ fontSize: 12 }}>
                      已用 {inv.used_count} / {inv.max_uses == null ? '∞' : inv.max_uses}
                    </span>
                  </div>

                  <div className="row wrap" style={{ fontSize: 12.5 }}>
                    <b>{inv.note || <span className="faint">无备注</span>}</b>
                    <span className="faint">·</span>
                    <span className="faint">创建人：{inv.created_by_name || '管理员'}</span>
                    <span className="faint">·</span>
                    <span className="faint">创建于 {fmtDateTime(inv.created_at)}</span>
                    {inv.expires_at && <span className="faint">· 截止 {fmtDateTime(inv.expires_at)}</span>}
                  </div>

                  {inv.status === 'revoked' && (
                    <div className="faint" style={{ fontSize: 12 }}>
                      已由 {inv.revoked_by_name || '管理员'} 于 {inv.revoked_at ? fmtDateTime(inv.revoked_at) : ''} 作废
                    </div>
                  )}

                  <div className="row wrap">
                    <button className="btn btn-quiet sm" onClick={() => setExpanded(isOpen ? null : inv.code)}>
                      使用记录 ({inv.uses?.length ?? 0})
                    </button>
                    {inv.status === 'active' && (
                      <>
                        <button className="btn btn-quiet sm" onClick={() => copyText(inv.code, '邀请码')}>复制码</button>
                        <button className="btn btn-quiet sm" onClick={() => copyText(regLink(inv.code), '注册链接')}>复制链接</button>
                      </>
                    )}
                    <span className="sp" />
                    {canRevoke ? (
                      <button className="btn btn-no sm" onClick={() => setRevoking(inv)}>作废</button>
                    ) : inv.status !== 'revoked' ? (
                      <span className="faint" style={{ fontSize: 11.5 }}>
                        <Icon name="lock" size={11} /> 他人生成，仅主管理员可作废
                      </span>
                    ) : null}
                  </div>

                  {isOpen && (
                    <div className="invite-uses-box">
                      {inv.uses && inv.uses.length > 0 ? (
                        inv.uses.map((u, idx) => (
                          <div key={`${u.user_id}-${idx}`} className="row" style={{ fontSize: 12 }}>
                            <b>{u.name}</b>
                            {u.username && <span className="faint mono">@{u.username}</span>}
                            <span className="sp" />
                            <span className="faint mono">{fmtDateTime(u.used_at)}</span>
                          </div>
                        ))
                      ) : (
                        <span className="faint" style={{ fontSize: 12 }}>尚无成员使用此邀请码注册。</span>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* 作废确认抽屉 */}
      {revoking && (
        <div className="scrim sheet-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) setRevoking(null) }}>
          <div className="sheet sheet-drawer" role="dialog" aria-modal="true" aria-labelledby="revoke-title">
            <div className="sheet-handle" aria-hidden />
            <div className="sheet-head">
              <h2 id="revoke-title">作废邀请码 {fmtCode(revoking.code)}？</h2>
              <button className="icon-btn" onClick={() => setRevoking(null)} aria-label="关闭"><Icon name="x" /></button>
            </div>
            <div className="sheet-body">
              <p className="muted">作废后该邀请码不能再用于新成员注册，但仍会作为历史记录永久保留。</p>
              {revoking.used_count > 0 && (
                <p className="faint" style={{ marginTop: 8 }}>已经使用它注册的 {revoking.used_count} 名成员不受影响。</p>
              )}
            </div>
            <div className="sheet-foot">
              <button className="btn btn-quiet" onClick={() => setRevoking(null)}>取消</button>
              <button className="btn btn-danger-solid" onClick={confirmRevoke}>确认作废</button>
            </div>
          </div>
        </div>
      )}

      {/* 更换初始管理员码当场验证 */}
      <StepUpSheet
        open={rotateStepUp}
        title="更换初始管理员码"
        description="更换后将生成新的 10 位初始管理员码，旧码立即失效。请输入当前密码确认。"
        confirmLabel="验证并更换"
        danger
        onCancel={() => setRotateStepUp(false)}
        onConfirm={async (pw) => {
          const res = await api.rotateAdminCode(pw)
          setAdminCode({ code: res.code, used: false })
          setShowAdminCode(true)
          setRotateStepUp(false)
          toast('初始管理员码已更换，旧码已失效')
        }}
      />
    </section>
  )
}
