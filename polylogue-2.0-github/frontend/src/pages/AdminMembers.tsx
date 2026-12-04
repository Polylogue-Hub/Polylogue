import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type ResetCodeResult, type TeamBudgets, type User } from '../api'
import { AdminGuard } from '../components/AdminGuard'
import { Avatar } from '../components/Avatar'
import { Icon } from '../components/Icon'
import { StepUpSheet } from '../components/StepUpSheet'
import { useSession } from '../state/session'
import { useToast } from '../state/toast'

const ROLE_BADGE = {
  owner: { label: '主管理员', cls: 'b-warn' },
  admin: { label: '授权管理员', cls: 'b-info' },
  member: { label: '成员', cls: '' },
}

export function AdminMembersPage() {
  return (
    <AdminGuard pageName="成员与角色管理">
      <AdminMembersInner />
    </AdminGuard>
  )
}

function AdminMembersInner() {
  const { user, pendingTransfer, refreshTransfer } = useSession()
  const toast = useToast()
  const isOwner = user?.role === 'owner'

  const [members, setMembers] = useState<User[]>([])
  const [budgets, setBudgets] = useState<TeamBudgets>({ team_budget_cny: null, per_user_limit_cny: null })
  const [teamBudgetInput, setTeamBudgetInput] = useState('')
  const [perUserInput, setPerUserInput] = useState('')
  const [loading, setLoading] = useState(true)

  // 成员操作抽屉
  const [selected, setSelected] = useState<User | null>(null)
  const [budgetEdit, setBudgetEdit] = useState('')
  const [resetResult, setResetResult] = useState<ResetCodeResult | null>(null)
  const [deleteConfirmName, setDeleteConfirmName] = useState('')
  const [deleteStepOpen, setDeleteStepOpen] = useState(false)

  // 当场验证目标
  const [stepUp, setStepUp] = useState<{
    title: string
    description: string
    confirmLabel: string
    danger?: boolean
    action: (pw: string) => Promise<void>
  } | null>(null)

  const load = useCallback(async () => {
    try {
      const [uList, bInfo] = await Promise.all([api.adminUsers(), api.teamBudgets()])
      setMembers(uList)
      setBudgets(bInfo)
      setTeamBudgetInput(bInfo.team_budget_cny == null ? '' : String(bInfo.team_budget_cny))
      setPerUserInput(bInfo.per_user_limit_cny == null ? '' : String(bInfo.per_user_limit_cny))
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    load()
    refreshTransfer().catch(() => {})
  }, [load, refreshTransfer])

  async function saveTeamBudgets() {
    if (!isOwner) return
    const tb = teamBudgetInput.trim() === '' ? null : Number(teamBudgetInput)
    const pu = perUserInput.trim() === '' ? null : Number(perUserInput)
    if ((tb !== null && (Number.isNaN(tb) || tb < 0)) || (pu !== null && (Number.isNaN(pu) || pu < 0))) {
      return toast('请输入非负数字或留空表示不限')
    }
    try {
      const updated = await api.updateTeamBudgets({ team_budget_cny: tb, per_user_limit_cny: pu })
      setBudgets(updated)
      toast('团队预算上限已更新')
    } catch (e) {
      toast((e as Error).message)
    }
  }

  function openActions(m: User) {
    setSelected(m)
    setBudgetEdit(m.monthly_limit_cny == null ? '' : String(m.monthly_limit_cny))
    setResetResult(null)
    setDeleteConfirmName('')
    setDeleteStepOpen(false)
  }

  async function saveMemberBudget(m: User) {
    const val = budgetEdit.trim() === '' ? null : Number(budgetEdit)
    if (val !== null && (Number.isNaN(val) || val < 0)) return toast('请输入有效的预算金额')
    try {
      const updated = await api.setUserBudget(m.id, val)
      setMembers((prev) => prev.map((x) => (x.id === m.id ? { ...x, ...updated } : x)))
      setSelected((cur) => (cur && cur.id === m.id ? { ...cur, ...updated } : cur))
      toast(`已更新 ${m.name} 的月度预算`)
    } catch (e) {
      toast((e as Error).message)
    }
  }

  async function issueResetCode(m: User) {
    try {
      const res = await api.createResetCode(m.id)
      setResetResult(res)
      navigator.clipboard?.writeText(res.code).catch(() => {})
      toast(`已为 ${m.name} 生成 24 小时一次性重置码并复制`)
    } catch (e) {
      toast((e as Error).message)
    }
  }

  async function toggleDisable(m: User) {
    try {
      const updated = m.disabled ? await api.enableUser(m.id) : await api.disableUser(m.id)
      setMembers((prev) => prev.map((x) => (x.id === m.id ? { ...x, ...updated } : x)))
      setSelected((cur) => (cur && cur.id === m.id ? { ...cur, ...updated } : cur))
      toast(updated.disabled ? `${m.name} 已停用，所有设备会话已下线` : `${m.name} 已恢复启用`)
    } catch (e) {
      toast((e as Error).message)
    }
  }

  async function cancelTransfer() {
    try {
      await api.cancelOwnerTransfer()
      await refreshTransfer()
      toast('已撤回主管理员转让请求')
    } catch (e) {
      toast((e as Error).message)
    }
  }

  return (
    <section className="view">
      <div className="page" style={{ maxWidth: 960 }}>
        <header className="page-head">
          <div>
            <h1>成员与角色</h1>
            <p>两级管理员体系：主管理员负责权限与上限，授权管理员负责日常邀请、成员停用与预算分配。</p>
          </div>
          <Link className="btn btn-quiet" to="/admin/invites"><Icon name="key" size={14} />邀请码管理</Link>
        </header>

        {/* 主管理员转让状态横幅 */}
        {pendingTransfer && (
          <div className="card panel-card" style={{ marginBottom: 16, borderColor: 'color-mix(in srgb, var(--warn) 55%, var(--border))' }}>
            <div className="row wrap">
              <Icon name="crown" size={18} style={{ color: 'var(--warn)' }} />
              <div className="grow">
                <b>主管理员转让待确认</b>
                <p className="muted" style={{ fontSize: 12.5 }}>
                  {pendingTransfer.from_user_name} 发起将主管理员身份转让给 {pendingTransfer.to_user_name}，24 小时内有效。
                </p>
              </div>
              {pendingTransfer.to_user_id === user?.id ? (
                <Link className="btn btn-pri sm" to="/transfer-owner">前往确认接收</Link>
              ) : (
                <button className="btn btn-no sm" onClick={cancelTransfer}>撤回转让</button>
              )}
            </div>
          </div>
        )}

        {/* 团队总预算与单人上限 */}
        <div className="card panel-card" style={{ marginBottom: 16 }}>
          <div className="row wrap">
            <h2 className="card-h">团队预算上限</h2>
            <span className="sp" />
            {!isOwner && <span className="faint" style={{ fontSize: 12 }}><Icon name="lock" size={11} /> 仅主管理员可修改上限</span>}
          </div>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="tb-total">团队月度总预算（¥ CNY，留空不限）</label>
              <input
                id="tb-total"
                className="input mono"
                value={teamBudgetInput}
                disabled={!isOwner}
                onChange={(e) => setTeamBudgetInput(e.target.value)}
                placeholder="不限"
              />
            </div>
            <div className="field">
              <label htmlFor="tb-per">单人月度上限（¥ CNY，留空不限）</label>
              <input
                id="tb-per"
                className="input mono"
                value={perUserInput}
                disabled={!isOwner}
                onChange={(e) => setPerUserInput(e.target.value)}
                placeholder="不限"
              />
            </div>
          </div>
          {isOwner && (
            <div className="row">
              <span className="sp" />
              <button className="btn btn-pri sm" onClick={saveTeamBudgets}>保存团队上限</button>
            </div>
          )}
        </div>

        {/* 成员列表 */}
        {loading ? (
          <div className="col gap3">
            <div className="skeleton-card" />
            <div className="skeleton-card" />
          </div>
        ) : (
          <div className="col gap3">
            {members.map((m) => {
              const rb = ROLE_BADGE[m.role] ?? ROLE_BADGE.member
              const isMe = m.id === user?.id
              const canManageTarget = isOwner || (user?.role === 'admin' && m.role === 'member')
              return (
                <div key={m.id} className="card tight">
                  <div className="row wrap">
                    <Avatar name={m.name} short={m.short} color={m.color} kind="human" />
                    <div className="grow" style={{ minWidth: 160 }}>
                      <div className="row wrap" style={{ gap: 6 }}>
                        <b>{m.name}{isMe ? '（我）' : ''}</b>
                        {m.username && <span className="faint mono" style={{ fontSize: 12 }}>@{m.username}</span>}
                        <span className={`badge ${rb.cls}`}>
                          {m.role === 'owner' && <Icon name="crown" size={11} />}
                          {rb.label}
                        </span>
                        {m.disabled && <span className="badge b-red">已停用</span>}
                        {m.needs_migration && <span className="badge b-warn">待迁移</span>}
                      </div>
                      <div className="faint mono num" style={{ fontSize: 12, marginTop: 3 }}>
                        本月已用 ¥{(m.month_cost_cny ?? 0).toFixed(2)} / 月度预算 {m.monthly_limit_cny == null ? '不限' : `¥${m.monthly_limit_cny}`}
                      </div>
                    </div>
                    <button
                      className="btn btn-quiet sm"
                      disabled={!canManageTarget && !isOwner}
                      onClick={() => openActions(m)}
                    >
                      <Icon name="more" size={14} />管理
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* 成员操作底部抽屉 */}
      {selected && (
        <div className="scrim sheet-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) setSelected(null) }}>
          <div className="sheet sheet-drawer" role="dialog" aria-modal="true" aria-labelledby="member-act-title">
            <div className="sheet-handle" aria-hidden />
            <div className="sheet-head">
              <div className="row">
                <Avatar name={selected.name} short={selected.short} color={selected.color} kind="human" size="sm" />
                <div>
                  <h2 id="member-act-title">{selected.name}</h2>
                  <small className="faint mono">@{selected.username || '未迁移'} · {ROLE_BADGE[selected.role]?.label}</small>
                </div>
              </div>
              <button className="icon-btn" onClick={() => setSelected(null)} aria-label="关闭"><Icon name="x" /></button>
            </div>

            <div className="sheet-body col gap3">
              {/* 调整月度预算 */}
              <div className="card tight">
                <label htmlFor="m-budget" style={{ fontSize: 12.5, fontWeight: 600 }}>调整月度预算（¥ CNY）</label>
                <div className="row">
                  <input
                    id="m-budget"
                    className="input mono grow"
                    value={budgetEdit}
                    onChange={(e) => setBudgetEdit(e.target.value)}
                    placeholder="留空表示不限"
                  />
                  <button className="btn btn-pri sm" onClick={() => saveMemberBudget(selected)}>保存</button>
                </div>
                {!isOwner && (
                  <small className="faint">
                    授权管理员限制：单人上限 {budgets.per_user_limit_cny == null ? '不限' : `¥${budgets.per_user_limit_cny}`}，团队总预算 {budgets.team_budget_cny == null ? '不限' : `¥${budgets.team_budget_cny}`}
                  </small>
                )}
              </div>

              {/* 一次性重置码 */}
              {(isOwner || selected.role === 'member') && (
                <div className="card tight">
                  <div className="row wrap">
                    <div className="grow">
                      <b style={{ fontSize: 13 }}>忘记密码 · 生成一次性重置码</b>
                      <p className="faint" style={{ fontSize: 12 }}>24 小时有效，用后立即作废并下线对方所有旧会话。</p>
                    </div>
                    <button className="btn btn-quiet sm" onClick={() => issueResetCode(selected)}>生成重置码</button>
                  </div>
                  {resetResult && (
                    <div className="fresh-invite-box" style={{ marginTop: 8 }}>
                      <div className="row wrap">
                        <span className="invite-code mono" style={{ fontSize: 16 }}>{resetResult.code}</span>
                        <button className="btn btn-quiet sm" onClick={() => { navigator.clipboard?.writeText(resetResult.code).catch(() => {}); toast('重置码已复制') }}>复制</button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* 两级管理员授权/撤销（仅主管理员，需当场验证） */}
              {isOwner && selected.role !== 'owner' && (
                <div className="card tight">
                  <div className="row wrap">
                    <div className="grow">
                      <b style={{ fontSize: 13 }}>授权管理员权限</b>
                      <p className="faint" style={{ fontSize: 12 }}>
                        {selected.role === 'admin'
                          ? '撤销后对方所有设备上的管理页面将立即关闭，并通知全体管理员。'
                          : '授予后可管理日常邀请码、停用普通成员及分配限额内预算。'}
                      </p>
                    </div>
                    <button
                      className={`btn sm ${selected.role === 'admin' ? 'btn-no' : 'btn-pri'}`}
                      onClick={() => {
                        const nextRole = selected.role === 'admin' ? 'member' : 'admin'
                        setStepUp({
                          title: nextRole === 'admin' ? '授予授权管理员' : '撤销授权管理员',
                          description: nextRole === 'admin'
                            ? `你要把 ${selected.name} 设为授权管理员。所有管理员都会收到通知。`
                            : `你要撤销 ${selected.name} 的授权管理员权限。对方所有设备的管理页将立即关闭。`,
                          confirmLabel: nextRole === 'admin' ? '验证并授予' : '验证并撤销',
                          danger: nextRole === 'member',
                          action: async (pw) => {
                            const updated = await api.setUserRole(selected.id, nextRole, pw)
                            setMembers((prev) => prev.map((x) => (x.id === selected.id ? { ...x, ...updated } : x)))
                            setSelected((cur) => (cur ? { ...cur, ...updated } : null))
                            setStepUp(null)
                            toast(nextRole === 'admin' ? `已将 ${selected.name} 设为授权管理员` : `已撤销 ${selected.name} 的授权管理员权限`)
                          },
                        })
                      }}
                    >
                      {selected.role === 'admin' ? '撤销授权管理员' : '设为授权管理员'}
                    </button>
                  </div>
                </div>
              )}

              {/* 转让主管理员（仅主管理员对其他活跃成员，需当场验证 + 对方确认） */}
              {isOwner && selected.id !== user?.id && !selected.disabled && (
                <div className="card tight">
                  <div className="row wrap">
                    <div className="grow">
                      <b style={{ fontSize: 13 }}>转让主管理员身份</b>
                      <p className="faint" style={{ fontSize: 12 }}>需对方在 24 小时内确认接收；生效后你将自动转为授权管理员。</p>
                    </div>
                    <button
                      className="btn btn-no sm"
                      onClick={() => {
                        setStepUp({
                          title: '发起主管理员转让',
                          description: `你要将团队主管理员身份转让给 ${selected.name}。对方在自己设备上确认后生效。`,
                          confirmLabel: '验证并发起转让',
                          danger: true,
                          action: async (pw) => {
                            await api.initiateOwnerTransfer(selected.id, pw)
                            await refreshTransfer()
                            setStepUp(null)
                            setSelected(null)
                            toast(`已向 ${selected.name} 发起主管理员转让，等待对方确认`)
                          },
                        })
                      }}
                    >
                      发起转让
                    </button>
                  </div>
                </div>
              )}

              {/* 停用 / 恢复 */}
              {selected.role !== 'owner' && (isOwner || selected.role === 'member') && (
                <div className="card tight">
                  <div className="row wrap">
                    <div className="grow">
                      <b style={{ fontSize: 13 }}>{selected.disabled ? '恢复账号' : '停用账号'}</b>
                      <p className="faint" style={{ fontSize: 12 }}>
                        {selected.disabled ? '恢复后对方可重新使用用户名和密码登录。' : '停用后立即清除其所有会话并断开实时连接，可随时恢复。'}
                      </p>
                    </div>
                    <button className={`btn sm ${selected.disabled ? 'btn-ok' : 'btn-no'}`} onClick={() => toggleDisable(selected)}>
                      {selected.disabled ? '恢复启用' : '停用账号'}
                    </button>
                  </div>
                </div>
              )}

              {/* 永久删除（仅主管理员，非主管理员目标，二次输入用户名 + 当场验证） */}
              {isOwner && selected.role !== 'owner' && (
                <div className="card tight" style={{ borderColor: 'color-mix(in srgb, var(--bad) 45%, var(--border))' }}>
                  <div className="row wrap">
                    <div className="grow">
                      <b style={{ fontSize: 13, color: 'var(--bad)' }}>永久删除账号</b>
                      <p className="faint" style={{ fontSize: 12 }}>不可恢复，需输入目标用户名/显示名并当场输入密码确认。</p>
                    </div>
                    <button className="btn btn-no sm" onClick={() => setDeleteStepOpen((v) => !v)}>删除账号</button>
                  </div>
                  {deleteStepOpen && (
                    <div className="col" style={{ marginTop: 8 }}>
                      <input
                        className="input sm"
                        placeholder={`输入「${selected.username || selected.name}」确认`}
                        value={deleteConfirmName}
                        onChange={(e) => setDeleteConfirmName(e.target.value)}
                      />
                      <button
                        className="btn btn-danger-solid sm"
                        disabled={deleteConfirmName.trim() !== (selected.username || selected.name)}
                        onClick={() => {
                          setStepUp({
                            title: '永久删除成员账号',
                            description: `确认永久删除 ${selected.name}（@${selected.username || '无'}）？此操作不可恢复。`,
                            confirmLabel: '验证并永久删除',
                            danger: true,
                            action: async (pw) => {
                              await api.deleteUser(selected.id, pw)
                              setMembers((prev) => prev.filter((x) => x.id !== selected.id))
                              setStepUp(null)
                              setSelected(null)
                              toast(`已永久删除 ${selected.name}`)
                            },
                          })
                        }}
                      >
                        下一步：密码确认
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <StepUpSheet
        open={Boolean(stepUp)}
        title={stepUp?.title ?? ''}
        description={stepUp?.description ?? ''}
        confirmLabel={stepUp?.confirmLabel}
        danger={stepUp?.danger}
        onCancel={() => setStepUp(null)}
        onConfirm={async (pw) => { if (stepUp) await stepUp.action(pw) }}
      />
    </section>
  )
}
