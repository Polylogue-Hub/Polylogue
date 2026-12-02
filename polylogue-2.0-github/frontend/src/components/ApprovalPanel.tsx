import { useState } from 'react'
import type { ApprovalDecision, ApprovalItem, Room, User } from '../api'
import { v12 } from '../api/v12client'
import { useToast } from '../state/toast'
import { Icon } from './Icon'
import { RoomLinks } from './RoomLinks'

const KIND_LABEL: Record<ApprovalItem['kind'], string> = {
  git_push: 'Git Push',
  shell_command: '终端命令',
  file_edit: '敏感文件修改',
  other: '操作确认',
}

const RISK_BADGE: Record<ApprovalItem['risk'], { label: string; cls: string }> = {
  high: { label: '高危', cls: 'b-red' },
  medium: { label: '敏感', cls: 'b-warn' },
  low: { label: '常规', cls: 'b-info' },
}

export function InlineApprovalCard({
  item,
  sessionId,
  canDecide,
  onUpdated,
}: {
  item: ApprovalItem
  sessionId: string
  canDecide: boolean
  onUpdated(a: ApprovalItem): void
}) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const risk = RISK_BADGE[item.risk] ?? RISK_BADGE.medium

  async function decide(decision: ApprovalDecision) {
    setBusy(true)
    try {
      const updated = await v12.decideApproval(sessionId, item.id, decision)
      onUpdated(updated)
      toast(decision === 'approve' ? `已批准「${item.title}」` : decision === 'once' ? `已仅本次放行「${item.title}」` : `已拒绝「${item.title}」`)
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const cardCls = item.status === 'pending' ? 'approve-card pending'
    : item.status === 'rejected' ? 'approve-card resolved-no' : 'approve-card resolved-ok'

  return (
    <div className={cardCls}>
      <div className="approve-h">
        <Icon name="shield" size={14} style={{ color: item.status === 'pending' ? 'var(--warn)' : item.status === 'rejected' ? 'var(--bad)' : 'var(--ok)' }} />
        <b>需要审批 · {KIND_LABEL[item.kind]} · {item.title}</b>
        <span className={`badge ${risk.cls}`}>{risk.label}</span>
        <span className="sp" />
        <span className="faint" style={{ fontSize: 11 }}>{item.agent_name} · {item.node_name || `${item.owner_name}的节点`}</span>
      </div>
      <div className="approve-b">
        {item.detail && <p className="muted" style={{ fontSize: 12, marginBottom: 6 }}>{item.detail}</p>}
        {item.command && <div className="approve-cmd mono">$ {item.command}</div>}
        {item.status === 'pending' && canDecide && (
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn btn-ok sm" disabled={busy} onClick={() => decide('approve')}><Icon name="check" size={12} />批准</button>
            <button className="btn btn-no sm" disabled={busy} onClick={() => decide('reject')}><Icon name="x" size={12} />拒绝</button>
            <button className="btn btn-quiet sm" disabled={busy} onClick={() => decide('once')}>仅本次放行</button>
            <span className="sp" />
            <span className="faint" style={{ fontSize: 11 }}>房主或审批所属成员可决策</span>
          </div>
        )}
        {item.status !== 'pending' && (
          <div className="row" style={{ marginTop: 8 }}>
            {item.status === 'approved' && <span className="badge b-ok">✓ {item.decided_by_name} 已批准</span>}
            {item.status === 'once' && <span className="badge b-info">✓ {item.decided_by_name} 仅本次放行</span>}
            {item.status === 'rejected' && <span className="badge b-red">✗ {item.decided_by_name} 已拒绝</span>}
            {item.decision_note && <span className="faint" style={{ fontSize: 11 }}>{item.decision_note}</span>}
          </div>
        )}
      </div>
    </div>
  )
}

interface PanelProps {
  sessionId: string
  approvals: ApprovalItem[]
  roomLike: Room
  user: User | null
  onUpdated(a: ApprovalItem): void
}

export function ApprovalPanel({ sessionId, approvals, roomLike, user, onUpdated }: PanelProps) {
  const toast = useToast()
  const [busyId, setBusyId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [kind, setKind] = useState<ApprovalItem['kind']>('git_push')
  const [title, setTitle] = useState('')
  const [command, setCommand] = useState('')

  async function decide(item: ApprovalItem, decision: ApprovalDecision) {
    setBusyId(item.id)
    try {
      const updated = await v12.decideApproval(sessionId, item.id, decision)
      onUpdated(updated)
      toast(decision === 'reject' ? '已记录拒绝' : '已记录审批决定')
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  async function submit() {
    if (!title.trim() || !command.trim()) return toast('请填写标题和待审批命令')
    setBusyId('new')
    try {
      const created = await v12.createApproval(sessionId, {
        kind,
        risk: kind === 'git_push' || /rm\s+-rf|reset|--force/i.test(command) ? 'high' : 'medium',
        title: title.trim(),
        command: command.trim(),
      })
      onUpdated(created)
      setTitle('')
      setCommand('')
      setAdding(false)
      toast('已加入待审批队列并推送全员')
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
        <span className="sec-t" style={{ margin: 0 }}>待审批队列</span>
        <button className="btn btn-quiet sm" onClick={() => setAdding((v) => !v)}>
          <Icon name="plus" size={11} />发起审批
        </button>
      </div>

      {adding && (
        <div className="wt-add">
          <select className="select sm" value={kind} onChange={(e) => setKind(e.target.value as ApprovalItem['kind'])}>
            <option value="git_push">Git Push</option>
            <option value="shell_command">高危终端命令</option>
            <option value="file_edit">敏感文件修改</option>
          </select>
          <input className="input sm" value={title} placeholder="标题，如：推送分支触发 CI" onChange={(e) => setTitle(e.target.value)} />
          <input className="input sm mono" value={command} placeholder="git push origin feat/..." onChange={(e) => setCommand(e.target.value)} />
          <small className="faint">请先移除命令中的密钥和令牌。</small>
          <div className="row">
            <button className="btn btn-pri sm" disabled={busyId === 'new'} onClick={submit}>提交</button>
            <button className="btn btn-quiet sm" onClick={() => setAdding(false)}>取消</button>
          </div>
        </div>
      )}

      {approvals.map((item) => {
        const canDecide = user?.id === roomLike.created_by || user?.id === item.owner_id
        const risk = RISK_BADGE[item.risk] ?? RISK_BADGE.medium
        return (
          <div key={item.id} className={`qitem ${item.status !== 'pending' ? 'done' : ''}`}>
            <div className="row">
              <span className="ag-sq" style={{ background: item.agent_color || '#2f8f6f' }}>{item.agent_name.slice(0, 1).toUpperCase()}</span>
              <b style={{ fontSize: 12 }}>{KIND_LABEL[item.kind]}</b>
              <span className="sp" />
              <span className={`badge ${risk.cls}`} style={{ fontSize: 10 }}>{risk.label}</span>
            </div>
            <div className="faint" style={{ fontSize: 11, marginTop: 2 }}>{item.title}</div>
            {item.command && <div className="qcmd mono">{item.command}</div>}
            {item.status === 'pending' && canDecide && (
              <div className="row">
                <button className="btn btn-ok sm" disabled={busyId === item.id} onClick={() => decide(item, 'approve')}>批准</button>
                <button className="btn btn-no sm" disabled={busyId === item.id} onClick={() => decide(item, 'reject')}>拒绝</button>
                <button className="btn btn-quiet sm" disabled={busyId === item.id} onClick={() => decide(item, 'once')}>仅本次</button>
              </div>
            )}
            {item.status !== 'pending' && (
              <div className="row">
                <span className={`badge ${item.status === 'rejected' ? 'b-red' : 'b-ok'}`}>
                  {item.status === 'rejected' ? `✗ ${item.decided_by_name || ''} 已拒绝` : `✓ ${item.decided_by_name || ''} ${item.status === 'once' ? '仅本次放行' : '已批准'}`}
                </span>
              </div>
            )}
          </div>
        )
      })}

      {!approvals.length && <p className="side-empty">当前没有待审批的危险命令或 Git Push 请求。</p>}
    </div>
  )
}
