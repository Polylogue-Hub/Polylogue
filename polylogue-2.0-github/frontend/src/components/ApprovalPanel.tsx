import { useState } from 'react'
import { ApiError, type ApprovalDecision, type ApprovalItem, type ApprovalKind, type Room, type User } from '../api'
import { v12 } from '../api/v12client'
import { fmtDateTime } from '../labels'
import { useToast } from '../state/toast'
import { Icon } from './Icon'
import { RoomLinks } from './RoomLinks'
import { StepUpSheet } from './StepUpSheet'

export const HIGH_RISK_KINDS = new Set<ApprovalKind>(['git_merge', 'git_push', 'delete', 'budget_increase'])

export const KIND_LABEL: Record<ApprovalKind, string> = {
  git_merge: '合并到主分支',
  git_push: 'Git Push',
  delete: '高危删除',
  budget_increase: '预算追加',
  shell_command: '终端命令',
  file_edit: '敏感文件修改',
  other: '操作确认',
}

const RISK_BADGE: Record<ApprovalItem['risk'], { label: string; cls: string }> = {
  high: { label: '高风险', cls: 'b-red' },
  medium: { label: '敏感', cls: 'b-warn' },
  low: { label: '常规', cls: 'b-info' },
}

export function isHighRiskApproval(item: ApprovalItem): boolean {
  return Boolean(item.risk === 'high' || item.require_reauth || HIGH_RISK_KINDS.has(item.kind))
}

export function canUserDecideApproval(
  user: User | null,
  roomOwnerId: string,
  roomMemberIds: string[],
  item: ApprovalItem,
): { allowed: boolean; identity: string } {
  if (!user) return { allowed: false, identity: '' }
  if (user.id === item.owner_id) return { allowed: true, identity: 'Agent 主人' }
  if (user.id === roomOwnerId) return { allowed: true, identity: '房主' }
  if (user.role === 'owner') return { allowed: true, identity: '主管理员 · 可审批所有房间' }
  if (user.role === 'admin' && roomMemberIds.includes(user.id)) {
    return { allowed: true, identity: '授权管理员 · 本房间可审批' }
  }
  return { allowed: false, identity: '无审批权限' }
}

function handleApprovalError(
  err: unknown,
  item: ApprovalItem,
  onUpdated: (a: ApprovalItem) => void,
  toast: (m: string) => void,
) {
  if (err instanceof ApiError && err.status === 409) {
    if (err.code === 'approval_resolved') {
      const d = err.detail ?? {}
      const who = String(d.decided_by_name ?? '其他成员')
      const where = String(d.decided_device ?? '其他设备')
      const st = (d.status as ApprovalItem['status']) || 'approved'
      onUpdated({
        ...item,
        status: st,
        decided_by: (d.decided_by as string) ?? item.decided_by,
        decided_by_name: who,
        decided_device: where,
        decided_at: (d.decided_at as string) ?? new Date().toISOString(),
      })
      toast(`该审批项已由 ${who} 在 ${where} 上处理`)
      return
    }
    if (err.code === 'recheck_required') {
      toast(err.message || '分支已更新，原验证记录已过期，请重新验证后再批准')
      return
    }
  }
  toast((err as Error).message || '审批操作失败')
}

export function ApprovalDrawer({
  item,
  sessionId,
  identity,
  canDecide,
  onClose,
  onUpdated,
}: {
  item: ApprovalItem | null
  sessionId: string
  identity: string
  canDecide: boolean
  onClose(): void
  onUpdated(a: ApprovalItem): void
}) {
  const toast = useToast()
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [pendingStepUp, setPendingStepUp] = useState<ApprovalDecision | null>(null)

  if (!item) return null
  const highRisk = isHighRiskApproval(item)
  const risk = RISK_BADGE[item.risk] ?? RISK_BADGE.medium

  async function execute(decision: ApprovalDecision, confirmPassword?: string) {
    if (!item) return
    setBusy(true)
    try {
      const updated = await v12.decideApproval(sessionId, item.id, decision, {
        note: note.trim() || undefined,
        confirm_password: confirmPassword,
      })
      onUpdated(updated)
      setPendingStepUp(null)
      toast(decision === 'reject' ? `已驳回「${item.title}」` : decision === 'once' ? `已仅本次放行「${item.title}」` : `已批准「${item.title}」`)
      onClose()
    } catch (e) {
      if (e instanceof ApiError && (e.code === 'reauth_required' || e.code === 'reauth_failed')) {
        throw e
      }
      handleApprovalError(e, item, onUpdated, toast)
      setPendingStepUp(null)
    } finally {
      setBusy(false)
    }
  }

  function trigger(decision: ApprovalDecision) {
    if (highRisk && (decision === 'approve' || decision === 'once')) {
      setPendingStepUp(decision)
      return
    }
    execute(decision).catch(() => {})
  }

  return (
    <>
      <div className="scrim sheet-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose() }}>
        <div className="sheet sheet-drawer" role="dialog" aria-modal="true" aria-labelledby="ap-drawer-title">
          <div className="sheet-handle" aria-hidden />
          <div className="sheet-head">
            <div className="row wrap">
              <span className={`badge ${risk.cls}`}>{risk.label}</span>
              <span className="badge">{KIND_LABEL[item.kind] ?? item.kind}</span>
              {item.run_id && <span className="badge b-ok mono">绑定 #{item.run_id}</span>}
            </div>
            <button className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="x" /></button>
          </div>

          <div className="sheet-body col gap3">
            <h2 id="ap-drawer-title" style={{ fontSize: '1.08rem' }}>{item.title}</h2>
            {item.detail && <p className="muted" style={{ fontSize: 13 }}>{item.detail}</p>}
            {item.command && <div className="approve-cmd mono">$ {item.command}</div>}

            <div className="card tight" style={{ fontSize: 12.5 }}>
              <div className="row"><span className="faint">执行主体</span><span className="sp" /><b>{item.agent_name} · {item.node_name || `${item.owner_name}的节点`}</b></div>
              <div className="row"><span className="faint">你的审批身份</span><span className="sp" /><b>{identity || '成员'}</b></div>
              <div className="row"><span className="faint">发起时间</span><span className="sp" /><span className="mono">{fmtDateTime(item.created_at)}</span></div>
              {highRisk && (
                <div className="row" style={{ color: 'var(--warn)' }}>
                  <Icon name="shield" size={13} />
                  <span>高风险操作：批准前需当场重新输入密码确认</span>
                </div>
              )}
            </div>

            {item.status === 'pending' && canDecide && (
              <div className="field">
                <label htmlFor="ap-note">审批备注（选填）</label>
                <input
                  id="ap-note"
                  className="input"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="可选说明，例如：已确认测试记录通过"
                />
              </div>
            )}

            {item.status !== 'pending' && (
              <div className="auth-alert ok">
                <Icon name="check" size={15} />
                <span>
                  已由 <b>{item.decided_by_name || '成员'}</b>
                  {item.decided_device ? ` 在 ${item.decided_device} 上` : ' '}
                  {item.status === 'rejected' ? '驳回' : item.status === 'once' ? '仅本次放行' : '批准'}
                </span>
              </div>
            )}
          </div>

          {item.status === 'pending' && canDecide && (
            <div className="sheet-foot">
              <button className="btn btn-no" disabled={busy} onClick={() => trigger('reject')}>
                <Icon name="x" size={13} />驳回
              </button>
              <span className="sp" />
              <button className="btn btn-quiet" disabled={busy} onClick={() => trigger('once')}>仅本次</button>
              <button className="btn btn-pri" disabled={busy} onClick={() => trigger('approve')}>
                <Icon name={highRisk ? 'lock' : 'check'} size={13} />
                {item.run_id ? `批准 · 绑定 #${item.run_id}` : '批准'}
              </button>
            </div>
          )}
        </div>
      </div>

      <StepUpSheet
        open={Boolean(pendingStepUp)}
        title="高风险审批当场确认"
        description={`你要${pendingStepUp === 'once' ? '仅本次放行' : '批准'}「${item.title}」（${KIND_LABEL[item.kind] ?? item.kind}）。请输入当前账号密码确认。`}
        confirmLabel={item.run_id ? `验证并批准 · #${item.run_id}` : '验证并批准'}
        onCancel={() => setPendingStepUp(null)}
        onConfirm={async (pw) => {
          if (pendingStepUp) await execute(pendingStepUp, pw)
        }}
      />
    </>
  )
}

export function InlineApprovalCard({
  item,
  sessionId,
  canDecide,
  identity = '',
  onUpdated,
}: {
  item: ApprovalItem
  sessionId: string
  canDecide: boolean
  identity?: string
  onUpdated(a: ApprovalItem): void
}) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [stepUpDecision, setStepUpDecision] = useState<ApprovalDecision | null>(null)
  const risk = RISK_BADGE[item.risk] ?? RISK_BADGE.medium
  const highRisk = isHighRiskApproval(item)

  async function decide(decision: ApprovalDecision, confirmPassword?: string) {
    setBusy(true)
    try {
      const updated = await v12.decideApproval(sessionId, item.id, decision, { confirm_password: confirmPassword })
      onUpdated(updated)
      setStepUpDecision(null)
      toast(decision === 'approve' ? `已批准「${item.title}」` : decision === 'once' ? `已仅本次放行「${item.title}」` : `已驳回「${item.title}」`)
    } catch (e) {
      if (e instanceof ApiError && (e.code === 'reauth_required' || e.code === 'reauth_failed')) {
        throw e
      }
      handleApprovalError(e, item, onUpdated, toast)
      setStepUpDecision(null)
    } finally {
      setBusy(false)
    }
  }

  function clickDecision(d: ApprovalDecision) {
    if (highRisk && (d === 'approve' || d === 'once')) {
      setStepUpDecision(d)
      return
    }
    decide(d).catch(() => {})
  }

  const cardCls = item.status === 'pending' ? 'approve-card pending'
    : item.status === 'rejected' ? 'approve-card resolved-no' : 'approve-card resolved-ok'

  return (
    <>
      <div className={cardCls}>
        <div className="approve-h">
          <Icon name="shield" size={14} style={{ color: item.status === 'pending' ? 'var(--warn)' : item.status === 'rejected' ? 'var(--bad)' : 'var(--ok)' }} />
          <b>需要审批 · {KIND_LABEL[item.kind] ?? item.kind} · {item.title}</b>
          <span className={`badge ${risk.cls}`}>{risk.label}</span>
          {item.run_id && <span className="badge b-ok mono">#{item.run_id}</span>}
          <span className="sp" />
          <span className="faint" style={{ fontSize: 11 }}>{item.agent_name} · {item.node_name || `${item.owner_name}的节点`}</span>
        </div>
        <div className="approve-b">
          {item.detail && <p className="muted" style={{ fontSize: 12, marginBottom: 6 }}>{item.detail}</p>}
          {item.command && <div className="approve-cmd mono">$ {item.command}</div>}
          {item.status === 'pending' && canDecide && (
            <div className="row wrap" style={{ marginTop: 8 }}>
              <button className="btn btn-no sm" disabled={busy} onClick={() => clickDecision('reject')}><Icon name="x" size={12} />驳回</button>
              <button className="btn btn-quiet sm" disabled={busy} onClick={() => clickDecision('once')}>仅本次</button>
              <button className="btn btn-ok sm" disabled={busy} onClick={() => clickDecision('approve')}>
                <Icon name={highRisk ? 'lock' : 'check'} size={12} />
                {item.run_id ? `批准 · #${item.run_id}` : '批准'}
              </button>
              <button className="btn btn-quiet sm" onClick={() => setDrawerOpen(true)}>详情</button>
              <span className="sp" />
              <span className="faint" style={{ fontSize: 11 }}>{identity || '账号级审批 · 多端同步'}</span>
            </div>
          )}
          {item.status !== 'pending' && (
            <div className="row wrap" style={{ marginTop: 8 }}>
              {item.status === 'approved' && <span className="badge b-ok">✓ {item.decided_by_name} 已批准</span>}
              {item.status === 'once' && <span className="badge b-info">✓ {item.decided_by_name} 仅本次放行</span>}
              {item.status === 'rejected' && <span className="badge b-red">✗ {item.decided_by_name} 已驳回</span>}
              {item.decided_device && <span className="faint" style={{ fontSize: 11 }}>设备：{item.decided_device}</span>}
              {item.decision_note && <span className="faint" style={{ fontSize: 11 }}>{item.decision_note}</span>}
            </div>
          )}
        </div>
      </div>

      <ApprovalDrawer
        item={drawerOpen ? item : null}
        sessionId={sessionId}
        identity={identity}
        canDecide={canDecide}
        onClose={() => setDrawerOpen(false)}
        onUpdated={onUpdated}
      />

      <StepUpSheet
        open={Boolean(stepUpDecision)}
        title="高风险审批当场确认"
        description={`你要${stepUpDecision === 'once' ? '仅本次放行' : '批准'}「${item.title}」。请输入当前密码确认。`}
        confirmLabel={item.run_id ? `验证并批准 · #${item.run_id}` : '验证并批准'}
        onCancel={() => setStepUpDecision(null)}
        onConfirm={async (pw) => {
          if (stepUpDecision) await decide(stepUpDecision, pw)
        }}
      />
    </>
  )
}

interface PanelProps {
  sessionId: string
  approvals: ApprovalItem[]
  roomLike: Room
  roomMemberIds?: string[]
  user: User | null
  onUpdated(a: ApprovalItem): void
}

export function ApprovalPanel({ sessionId, approvals, roomLike, roomMemberIds = [], user, onUpdated }: PanelProps) {
  const toast = useToast()
  const [busyId, setBusyId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [kind, setKind] = useState<ApprovalKind>('git_push')
  const [title, setTitle] = useState('')
  const [command, setCommand] = useState('')
  const [drawerItem, setDrawerItem] = useState<ApprovalItem | null>(null)

  async function submit() {
    if (!title.trim() || !command.trim()) return toast('请填写标题和待审批命令')
    setBusyId('new')
    try {
      const created = await v12.createApproval(sessionId, {
        kind,
        risk: HIGH_RISK_KINDS.has(kind) || /rm\s+-rf|reset|--force/i.test(command) ? 'high' : 'medium',
        title: title.trim(),
        command: command.trim(),
        require_reauth: HIGH_RISK_KINDS.has(kind),
      })
      onUpdated(created)
      setTitle('')
      setCommand('')
      setAdding(false)
      toast('已加入待审批队列并推送到相关审批人的全部设备')
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="dpane-col">
      {user && (
        <div className="node-wrap">
          <div className="sec-t">联通节点</div>
          <RoomLinks key={roomLike.id} room={roomLike} user={user} />
        </div>
      )}

      <div className="dpane-head" style={{ marginTop: 6 }}>
        <span className="sec-t" style={{ margin: 0 }}>账号级审批队列</span>
        <button className="btn btn-quiet sm" onClick={() => setAdding((v) => !v)}>
          <Icon name="plus" size={11} />发起审批
        </button>
      </div>

      {adding && (
        <div className="wt-add">
          <select className="select sm" value={kind} onChange={(e) => setKind(e.target.value as ApprovalKind)} aria-label="审批类型">
            <option value="git_merge">合并到主分支（高风险）</option>
            <option value="git_push">Git Push（高风险）</option>
            <option value="delete">高危删除（高风险）</option>
            <option value="budget_increase">预算追加（高风险）</option>
            <option value="shell_command">终端命令</option>
            <option value="file_edit">敏感文件修改</option>
          </select>
          <input className="input sm" value={title} placeholder="标题，如：推送分支触发 CI" onChange={(e) => setTitle(e.target.value)} />
          <input className="input sm mono" value={command} placeholder="git push origin feat/..." onChange={(e) => setCommand(e.target.value)} />
          <small className="faint">请先移除命令中的密钥和令牌；高风险操作批准时需当场输密码。</small>
          <div className="row">
            <button className="btn btn-pri sm" disabled={busyId === 'new'} onClick={submit}>提交</button>
            <button className="btn btn-quiet sm" onClick={() => setAdding(false)}>取消</button>
          </div>
        </div>
      )}

      {approvals.map((item) => {
        const perm = canUserDecideApproval(user, roomLike.created_by, roomMemberIds, item)
        const risk = RISK_BADGE[item.risk] ?? RISK_BADGE.medium
        return (
          <div key={item.id} className={`qitem ${item.status !== 'pending' ? 'done' : ''}`}>
            <div className="row">
              <span className="ag-sq" style={{ background: item.agent_color || '#2f8f6f' }}>{item.agent_name.slice(0, 1).toUpperCase()}</span>
              <b style={{ fontSize: 12 }}>{KIND_LABEL[item.kind] ?? item.kind}</b>
              <span className="sp" />
              <span className={`badge ${risk.cls}`} style={{ fontSize: 10 }}>{risk.label}</span>
            </div>
            <div className="faint" style={{ fontSize: 11.5, marginTop: 2 }}>{item.title}</div>
            {item.run_id && <span className="badge b-ok mono" style={{ fontSize: 10, alignSelf: 'flex-start' }}>绑定 #{item.run_id}</span>}
            {item.command && <div className="qcmd mono">{item.command}</div>}
            {item.status === 'pending' && perm.allowed && (
              <div className="row">
                <button className="btn btn-pri sm grow" onClick={() => setDrawerItem(item)}>
                  <Icon name={isHighRiskApproval(item) ? 'lock' : 'shield'} size={11} />
                  打开审批抽屉
                </button>
              </div>
            )}
            {item.status !== 'pending' && (
              <div className="row wrap">
                <span className={`badge ${item.status === 'rejected' ? 'b-red' : 'b-ok'}`}>
                  {item.status === 'rejected' ? `✗ ${item.decided_by_name || ''} 已驳回` : `✓ ${item.decided_by_name || ''} ${item.status === 'once' ? '仅本次放行' : '已批准'}`}
                </span>
                {item.decided_device && <span className="faint" style={{ fontSize: 10.5 }}>{item.decided_device}</span>}
              </div>
            )}
          </div>
        )
      })}

      {!approvals.length && <p className="side-empty">当前没有待审批请求。</p>}

      {drawerItem && (
        <ApprovalDrawer
          item={drawerItem}
          sessionId={sessionId}
          identity={canUserDecideApproval(user, roomLike.created_by, roomMemberIds, drawerItem).identity}
          canDecide={canUserDecideApproval(user, roomLike.created_by, roomMemberIds, drawerItem).allowed}
          onClose={() => setDrawerItem(null)}
          onUpdated={onUpdated}
        />
      )}
    </div>
  )
}
