import { RunnerSettings } from '../components/RunnerSettings'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, ApiError, type AuthSession } from '../api'
import { Avatar } from '../components/Avatar'
import { Icon } from '../components/Icon'
import { PasswordField, PasswordRules, passwordRulesAllPass } from '../components/PasswordField'
import { PwaInstallGuide } from '../components/PwaInstallGuide'
import { fmtDateTime } from '../labels'
import { useSession } from '../state/session'
import { useTheme, type ThemePref } from '../state/theme'
import { useToast } from '../state/toast'

const ROLE_LABEL = { owner: '主管理员', admin: '授权管理员', member: '普通成员' }

export function SettingsPage() {
  const { user, setUser, pendingTransfer } = useSession()
  const { pref, setPref } = useTheme()
  const toast = useToast()
  const nav = useNavigate()

  // 显示名修改
  const [displayName, setDisplayName] = useState(user?.name ?? '')
  const [savingName, setSavingName] = useState(false)

  // 设备与会话
  const [sessions, setSessions] = useState<AuthSession[]>([])
  const [loadingSessions, setLoadingSessions] = useState(true)
  const [confirmLogoutOthers, setConfirmLogoutOthers] = useState(false)

  // 改密码
  const [curPw, setCurPw] = useState('')
  const [newPw, setNewPw] = useState('')
  const [confirmPw, setConfirmPw] = useState('')
  const [pwError, setPwError] = useState('')
  const [pwBlacklist, setPwBlacklist] = useState('')
  const [savingPw, setSavingPw] = useState(false)

  // 省流量开关（本地持久化）
  const [dataSaver, setDataSaver] = useState(() => localStorage.getItem('polylogue.dataSaver') === '1')

  useEffect(() => {
    if (user?.name) setDisplayName(user.name)
  }, [user?.name])

  const loadSessions = useCallback(async () => {
    try {
      setSessions(await api.sessions())
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setLoadingSessions(false)
    }
  }, [toast])

  useEffect(() => { loadSessions() }, [loadSessions])

  if (!user) return null
  const isAdmin = user.role === 'owner' || user.role === 'admin'
  const isOwner = user.role === 'owner'
  const otherSessionsCount = sessions.filter((s) => !s.current).length

  async function saveName(e: FormEvent) {
    e.preventDefault()
    if (!displayName.trim()) return toast('显示名不能为空')
    setSavingName(true)
    try {
      const updated = await api.updateMe(displayName.trim())
      setUser(updated)
      toast('显示名已更新')
    } catch (err) {
      toast((err as Error).message)
    } finally {
      setSavingName(false)
    }
  }

  async function revokeOne(s: AuthSession) {
    try {
      await api.revokeSession(s.id)
      if (s.current) {
        setUser(null)
        nav('/login', { replace: true })
        return
      }
      await loadSessions()
      toast(`已退出设备：${s.device_name}`)
    } catch (err) {
      toast((err as Error).message)
    }
  }

  async function revokeOthers() {
    try {
      const res = await api.revokeOtherSessions()
      setConfirmLogoutOthers(false)
      await loadSessions()
      toast(`已退出其他 ${res.revoked} 台设备`)
    } catch (err) {
      toast((err as Error).message)
    }
  }

  async function submitPassword(e: FormEvent) {
    e.preventDefault()
    setPwError('')
    setPwBlacklist('')
    if (!curPw) return setPwError('请输入当前密码')
    if (!passwordRulesAllPass(newPw)) return setPwError('新密码未满足长度与字符要求')
    if (newPw !== confirmPw) return setPwError('两次输入的新密码不一致')

    setSavingPw(true)
    try {
      const res = await api.changePassword({ current_password: curPw, new_password: newPw, confirm_password: confirmPw })
      setCurPw(''); setNewPw(''); setConfirmPw('')
      await loadSessions()
      toast(`密码已修改，其他 ${res.revoked_other_sessions} 台设备已自动下线`)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'weak_password') {
        setPwBlacklist(err.message)
      } else {
        setPwError((err as Error).message)
      }
    } finally {
      setSavingPw(false)
    }
  }

  function toggleDataSaver() {
    const next = !dataSaver
    setDataSaver(next)
    localStorage.setItem('polylogue.dataSaver', next ? '1' : '0')
    toast(next ? '已开启省流量模式（仅按需展开大 Diff 与媒体）' : '已关闭省流量模式')
  }

  const daysUntil = (iso: string) => Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86400_000))

  return (
    <section className="view">
      <div className="page" style={{ maxWidth: 880 }}>
        <header className="page-head">
          <div>
            <h1>我的与设置</h1>
            <p>管理个人资料、登录设备与会话、密码安全、外观主题与团队入口。</p>
          </div>
          <button
            className="btn btn-no sm"
            onClick={async () => { await api.logout(); setUser(null); nav('/login') }}
          >
            <Icon name="logout" size={13} />退出当前设备
          </button>
        </header>

        <div className="col gap4">
          <PwaInstallGuide />
          <RunnerSettings key={user.id} />

          {pendingTransfer && pendingTransfer.to_user_id === user.id && (
            <Link to="/transfer-owner" className="card tight" style={{ borderColor: 'color-mix(in srgb, var(--warn) 55%, var(--border))' }}>
              <div className="row">
                <Icon name="crown" size={18} style={{ color: 'var(--warn)' }} />
                <div className="grow">
                  <b>收到主管理员转让请求</b>
                  <p className="faint" style={{ fontSize: 12 }}>{pendingTransfer.from_user_name} 邀请你接任主管理员 · 点击查看详情</p>
                </div>
                <Icon name="chevron" size={16} />
              </div>
            </Link>
          )}

          {/* 个人名片与显示名 */}
          <div className="card panel-card">
            <div className="row wrap">
              <Avatar name={user.name} short={user.short} color={user.color} kind="human" />
              <div className="grow">
                <div className="row wrap" style={{ gap: 6 }}>
                  <b style={{ fontSize: 15 }}>{user.name}</b>
                  {user.username && <span className="faint mono">@{user.username}</span>}
                  <span className={`badge ${isOwner ? 'b-warn' : isAdmin ? 'b-info' : ''}`}>
                    {isOwner && <Icon name="crown" size={11} />}
                    {ROLE_LABEL[user.role] ?? '成员'}
                  </span>
                </div>
                <div className="faint" style={{ fontSize: 12, marginTop: 2 }}>
                  用户名注册后不可修改；月度预算：{user.monthly_limit_cny == null ? '不限' : `¥${user.monthly_limit_cny}`}
                </div>
              </div>
            </div>
            <form className="row wrap" onSubmit={saveName}>
              <input
                className="input grow"
                value={displayName}
                maxLength={32}
                onChange={(e) => setDisplayName(e.target.value)}
                aria-label="修改显示名"
                placeholder="输入新的显示名"
              />
              <button className="btn btn-quiet" type="submit" disabled={savingName || displayName.trim() === user.name}>
                {savingName ? '保存中…' : '保存显示名'}
              </button>
            </form>
          </div>

          {/* 团队管理入口（仅 owner / admin 可见，普通成员不显示） */}
          {isAdmin && (
            <div className="settings-sec" style={{ marginBottom: 0 }}>
              <h2 className="settings-h">团队管理（{isOwner ? '主管理员' : '授权管理员'}）</h2>
              <div className="group">
                <Link className="group-row link-row" to="/admin/invites">
                  <Icon name="key" size={16} style={{ color: 'var(--pri)' }} />
                  <div className="grow">
                    <b>邀请码管理</b>
                    <small>{isOwner ? '长期保存记录 · 可生成长期/不限次数码 · 查看初始管理员码' : '查看记录 · 生成 ≤30 天 / ≤10 次邀请码 · 作废自己生成的码'}</small>
                  </div>
                  <Icon name="chevron" size={14} />
                </Link>
                <Link className="group-row link-row" to="/admin/members">
                  <Icon name="team" size={16} style={{ color: 'var(--info)' }} />
                  <div className="grow">
                    <b>成员与角色</b>
                    <small>{isOwner ? '授予/撤销授权管理员 · 转让主管理员 · 重置码 · 预算与停用' : '查看全部成员 · 生成普通成员重置码 · 限额内预算调整与停用'}</small>
                  </div>
                  <Icon name="chevron" size={14} />
                </Link>
                <Link className="group-row link-row" to="/admin/audit">
                  <Icon name="audit" size={16} style={{ color: 'var(--ok)' }} />
                  <div className="grow">
                    <b>审计日志</b>
                    <small>{isOwner ? '查看全员不可删除审计记录 · 支持导出 JSON / CSV' : '查看全员不可删除审计记录（只读）'}</small>
                  </div>
                  <Icon name="chevron" size={14} />
                </Link>
                <Link className="group-row link-row" to="/admin/settings">
                  <Icon name="gear" size={16} style={{ color: 'var(--warn)' }} />
                  <div className="grow">
                    <b>全局设置</b>
                    <small>{isOwner ? '团队默认模型、出网白名单、严格合规与高开销模式' : '查看团队全局配置（只读）'}</small>
                  </div>
                  <Icon name="chevron" size={14} />
                </Link>
              </div>
            </div>
          )}

          {/* 快捷入口（移动端“我的”收拢团队 Agent / 账单 / 技能） */}
          <div className="settings-sec" style={{ marginBottom: 0 }}>
            <h2 className="settings-h">团队资源</h2>
            <div className="group">
              <Link className="group-row link-row" to="/agents">
                <Icon name="agent" size={16} />
                <div className="grow"><b>团队 Agent 池</b><small>配置我的模型与共享 Agent</small></div>
                <Icon name="chevron" size={14} />
              </Link>
              <Link className="group-row link-row" to="/usage">
                <Icon name="chart" size={16} />
                <div className="grow"><b>账单与用量</b><small>按成员、房间与供应商追踪花费</small></div>
                <Icon name="chevron" size={14} />
              </Link>
              <Link className="group-row link-row" to="/extensions">
                <Icon name="puzzle" size={16} />
                <div className="grow"><b>MCP 与技能</b><small>工具插件与团队技能库</small></div>
                <Icon name="chevron" size={14} />
              </Link>
            </div>
          </div>

          {/* 我的设备与会话 */}
          <div className="settings-sec" style={{ marginBottom: 0 }}>
            <div className="row wrap" style={{ marginBottom: 8 }}>
              <h2 className="settings-h" style={{ margin: 0 }}>我的设备与登录会话 ({sessions.length})</h2>
              <span className="sp" />
              {otherSessionsCount > 0 && (
                <button className="btn btn-no sm" onClick={() => setConfirmLogoutOthers(true)}>
                  退出其他所有设备（{otherSessionsCount} 台）
                </button>
              )}
            </div>
            <div className="group">
              {loadingSessions ? (
                <div className="group-row faint">加载设备会话中…</div>
              ) : sessions.length === 0 ? (
                <div className="group-row faint">暂无活跃会话</div>
              ) : (
                sessions.map((s) => (
                  <div className="group-row" key={s.id}>
                    <Icon name="device" size={18} style={{ color: s.current ? 'var(--pri)' : 'var(--mfg)' }} />
                    <div className="grow">
                      <div className="row wrap" style={{ gap: 6 }}>
                        <b>{s.device_name}</b>
                        {s.current && <span className="badge b-pri">本机</span>}
                        <span className="badge b-ok">可审批</span>
                      </div>
                      <small>
                        最近活动：{fmtDateTime(s.last_active_at)} · IP {s.ip || '未知'} · {daysUntil(s.expires_at)} 天后过期
                      </small>
                    </div>
                    {!s.current && (
                      <button className="btn btn-no sm" onClick={() => revokeOne(s)}>退出该设备</button>
                    )}
                  </div>
                ))
              )}
              {!loadingSessions && sessions.length === 1 && (
                <div className="group-row faint" style={{ fontSize: 12 }}>只有这一台设备登录了你的账号。设备退出后将立即失去审批能力。</div>
              )}
            </div>
          </div>

          {/* 密码与通行密钥 */}
          <div className="settings-sec" style={{ marginBottom: 0 }}>
            <h2 className="settings-h">账号安全 · 修改密码与通行密钥</h2>
            <div className="card panel-card">
              <div className="row wrap" style={{ paddingBottom: 10, borderBottom: '1px solid var(--border)' }}>
                <Icon name="lock" size={16} />
                <div className="grow">
                  <b>通行密钥（面容 / 指纹一键登录与高风险确认）</b>
                  <p className="faint" style={{ fontSize: 12 }}>后端 WebAuthn 通道将在下一阶段上线，目前敏感操作统一使用当场密码确认。</p>
                </div>
                <button className="btn btn-quiet sm" disabled>即将支持</button>
              </div>

              <form className="col gap3" onSubmit={submitPassword}>
                <b style={{ fontSize: 13.5 }}>修改登录密码</b>
                <div className="field">
                  <label htmlFor="cp-cur">当前密码</label>
                  <PasswordField id="cp-cur" value={curPw} onChange={setCurPw} autoComplete="current-password" placeholder="输入当前密码" disabled={savingPw} />
                </div>
                <div className="field">
                  <label htmlFor="cp-new">新密码</label>
                  <PasswordField id="cp-new" value={newPw} onChange={(v) => { setNewPw(v); setPwBlacklist(''); setPwError('') }} autoComplete="new-password" placeholder="6–64 位，含大小写字母与数字" error={Boolean(pwBlacklist)} disabled={savingPw} />
                  <PasswordRules password={newPw} blacklistError={pwBlacklist} />
                </div>
                <div className="field">
                  <label htmlFor="cp-cfm">确认新密码</label>
                  <PasswordField id="cp-cfm" value={confirmPw} onChange={(v) => { setConfirmPw(v); setPwError('') }} autoComplete="new-password" placeholder="再次输入新密码" error={Boolean(confirmPw && confirmPw !== newPw)} disabled={savingPw} />
                </div>
                {pwError && <div className="error-text" role="alert">{pwError}</div>}
                <div className="row">
                  <small className="faint">修改成功后会自动退出其他所有设备。</small>
                  <span className="sp" />
                  <button className="btn btn-pri" type="submit" disabled={savingPw || !curPw || !passwordRulesAllPass(newPw) || newPw !== confirmPw}>
                    {savingPw ? '提交中…' : '更新密码'}
                  </button>
                </div>
              </form>
            </div>
          </div>

          {/* 外观、通知与省流量 */}
          <div className="settings-sec" style={{ marginBottom: 0 }}>
            <h2 className="settings-h">外观与偏好</h2>
            <div className="group">
              <div className="group-row">
                <Icon name={pref === 'light' ? 'sun' : 'moon'} size={16} />
                <div className="grow">
                  <b>外观主题</b>
                  <small>默认跟随系统浅色/深色设置，浅色主题已满足 WCAG AA 对比度</small>
                </div>
                <div className="seg sm" role="group" aria-label="外观主题">
                  {([['system', '跟随系统'], ['dark', '深色'], ['light', '浅色']] as [ThemePref, string][]).map(([k, l]) => (
                    <button key={k} type="button" aria-pressed={pref === k} onClick={() => setPref(k)}>{l}</button>
                  ))}
                </div>
              </div>

              <div className="group-row">
                <Icon name="bell" size={16} />
                <div className="grow">
                  <b>网页推送通知（Web Push）</b>
                  <small>待审批、验收申请与待复核结论离线推送（iPhone 需先添加到主屏幕）</small>
                </div>
                <button className="btn btn-quiet sm" disabled>即将支持</button>
              </div>

              <div className="group-row">
                <Icon name="bolt" size={16} />
                <div className="grow">
                  <b>省流量模式</b>
                  <small>移动网络下减少自动展开大 Diff 与媒体预览</small>
                </div>
                <button className="toggle" role="switch" aria-checked={dataSaver} aria-label="省流量模式" onClick={toggleDataSaver} />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 退出其他所有设备确认抽屉 */}
      {confirmLogoutOthers && (
        <div className="scrim sheet-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) setConfirmLogoutOthers(false) }}>
          <div className="sheet sheet-drawer" role="dialog" aria-modal="true" aria-labelledby="lo-others-title">
            <div className="sheet-handle" aria-hidden />
            <div className="sheet-head">
              <h2 id="lo-others-title">退出其他所有设备？</h2>
              <button className="icon-btn" onClick={() => setConfirmLogoutOthers(false)} aria-label="关闭"><Icon name="x" /></button>
            </div>
            <div className="sheet-body">
              <p className="muted">将立即注销除本机外的 {otherSessionsCount} 台设备，这些设备会立刻失去审批和访问权限。</p>
            </div>
            <div className="sheet-foot">
              <button className="btn btn-quiet" onClick={() => setConfirmLogoutOthers(false)}>取消</button>
              <button className="btn btn-danger-solid" onClick={revokeOthers}>确认退出其他设备</button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
