import { useState } from 'react'
import type { SessionAgent, WorktreeItem, WorktreeStatus } from '../api'
import { v12 } from '../api/v12client'
import { useToast } from '../state/toast'
import { Icon } from './Icon'

const WT_STATUS: Record<WorktreeStatus, { label: string; cls: string }> = {
  coding: { label: '编码中', cls: 'b-pri' },
  review: { label: '待评审', cls: 'b-warn' },
  idle: { label: '空闲', cls: '' },
  merged: { label: '已合并', cls: 'b-ok' },
  rejected: { label: '已退回', cls: 'b-red' },
}

const CI_LABEL: Record<WorktreeItem['ci_status'], { label: string; cls: string }> = {
  none: { label: '', cls: '' },
  running: { label: 'CI 运行中', cls: 'b-pri' },
  passed: { label: 'CI ✓', cls: 'b-ok' },
  failed: { label: 'CI ✗', cls: 'b-red' },
}

interface Props {
  sessionId: string
  baseBranch: string
  worktrees: WorktreeItem[]
  agents: SessionAgent[]
  myId: string
  isOwner: boolean
  onUpdated(wt: WorktreeItem): void
}

export function WorktreePanel({ sessionId, baseBranch, worktrees, agents, myId, isOwner, onUpdated }: Props) {
  const toast = useToast()
  const [openDiff, setOpenDiff] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [branch, setBranch] = useState('')
  const allowedAgents = agents.filter((agent) => isOwner || agent.mine)
  const [agentId, setAgentId] = useState('')

  const conflicts = worktrees.filter((w) => w.conflict_status === 'conflict' && w.status !== 'merged').length

  async function merge(wt: WorktreeItem) {
    setBusyId(wt.id)
    try {
      const updated = await v12.mergeWorktree(sessionId, wt.id)
      onUpdated(updated)
      toast('已记录合并状态')
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  async function reject(wt: WorktreeItem) {
    const reason = prompt(`退回 ${wt.agent_name} 的分支 ${wt.worktree_branch}，填写评审意见（可选）：`, '请补充单测并处理边界情况')
    if (reason === null) return
    setBusyId(wt.id)
    try {
      const updated = await v12.rejectWorktree(sessionId, wt.id, reason.trim() || undefined)
      onUpdated(updated)
      toast(`已退回 ${wt.agent_name} 并附带评审意见`)
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  async function addWorktree() {
    if (!branch.trim()) return toast('请填写 Worktree 分支名，例如 wt/codex-fix')
    const ag = allowedAgents.find((a) => a.agent_id === agentId)
    setBusyId('new')
    try {
      const created = await v12.upsertWorktree(sessionId, {
        agent_id: ag?.agent_id,
        agent_name: ag?.name ?? 'Agent',
        worktree_branch: branch.trim(),
        base_branch: baseBranch,
        status: 'review',
      })
      onUpdated(created)
      setBranch('')
      setAdding(false)
      toast(`已登记 Worktree ${created.worktree_branch}`)
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="dpane-col">
      <div className="dpane-head">
        <span className="sec-t" style={{ margin: 0 }}>Agent 独立 Worktree</span>
        <button className="btn btn-quiet sm" onClick={() => setAdding((v) => !v)}>
          <Icon name="plus" size={11} />登记
        </button>
      </div>

      {adding && (
        <div className="wt-add">
          <select className="select sm" value={agentId} onChange={(e) => setAgentId(e.target.value)} aria-label="选择 Agent">
            <option value="">手动登记</option>
            {allowedAgents.map((a) => <option key={a.agent_id} value={a.agent_id}>{a.name}（{a.owner_name}）</option>)}
          </select>
          <input className="input sm mono" value={branch} placeholder="wt/agent-feature" onChange={(e) => setBranch(e.target.value)} />
          <div className="row">
            <button className="btn btn-pri sm" disabled={busyId === 'new'} onClick={addWorktree}>保存</button>
            <button className="btn btn-quiet sm" onClick={() => setAdding(false)}>取消</button>
          </div>
        </div>
      )}

      {worktrees.map((wt) => {
        const st = WT_STATUS[wt.status] ?? WT_STATUS.idle
        const ci = CI_LABEL[wt.ci_status]
        const total = wt.additions + wt.deletions
        const addPct = total ? Math.round((wt.additions / total) * 100) : 0
        const canDecide = isOwner || wt.owner_id === myId
        const isDone = wt.status === 'merged' || wt.status === 'rejected'
        const diffVisible = openDiff === wt.id

        return (
          <div key={wt.id} className="wt-card">
            <div className="row">
              <span className="ag-sq" style={{ background: wt.agent_color }}>{wt.agent_name.slice(0, 1).toUpperCase()}</span>
              <b className="wt-agent">{wt.agent_name}</b>
              <span className="faint" style={{ fontSize: 10.5 }}>{wt.owner_name}</span>
              <span className="sp" />
              <span className={`badge ${st.cls}`}>{st.label}</span>
            </div>
            <div className="wt-br mono">{wt.worktree_branch} ← {wt.base_branch}</div>
            {total > 0 || wt.files_changed > 0 ? (
              <>
                <div className="row wt-stat mono">
                  <span className="add-c">+{wt.additions}</span>
                  <span className="del-c">−{wt.deletions}</span>
                  <span className="faint">· {wt.files_changed} 文件{wt.commits_ahead ? ` · 领先 ${wt.commits_ahead}` : ''}</span>
                  {ci.label && <span className={`badge ${ci.cls}`} style={{ marginLeft: 'auto', fontSize: 9.5 }}>{ci.label}</span>}
                </div>
                <div className="bar2">
                  <i style={{ width: `${addPct}%`, background: 'var(--ok)' }} />
                  <i style={{ width: `${100 - addPct}%`, background: 'var(--bad)' }} />
                </div>
              </>
            ) : (
              <div className="wt-stat faint">暂无改动统计</div>
            )}

            {wt.review_note && <div className="wt-note">{wt.review_note}</div>}

            {diffVisible && wt.diff_preview && (
              <div className="diff-view compact">
                {wt.diff_preview.split('\n').map((line, i) => (
                  <span key={i} className={`dln ${line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : line.startsWith('@@') ? 'hd' : ''}`}>{line}</span>
                ))}
              </div>
            )}

            <div className="row" style={{ marginTop: 2 }}>
              {wt.diff_preview && (
                <button className="btn btn-quiet sm" onClick={() => setOpenDiff(diffVisible ? null : wt.id)}>
                  {diffVisible ? '收起 Diff' : 'Diff'}
                </button>
              )}
              {!isDone && canDecide && (
                <>
                  <button className="btn btn-pri sm" disabled={busyId === wt.id || wt.status === 'coding'} onClick={() => merge(wt)}>
                    <Icon name="merge" size={11} />登记已合并
                  </button>
                  <button className="btn btn-quiet sm" disabled={busyId === wt.id} onClick={() => reject(wt)}>退回</button>
                </>
              )}
              {wt.status === 'merged' && <span className="badge b-ok">✓ {wt.merged_by_name ? `${wt.merged_by_name} ` : ''}已合并</span>}
              {wt.status === 'rejected' && <span className="badge b-warn">↩ 已退回修改</span>}
            </div>
          </div>
        )
      })}

      {!worktrees.length && (
        <p className="side-empty">登记 Agent 的 Worktree、评审与 CI 状态。</p>
      )}

      <div className="wt-foot faint">
        已登记冲突：{conflicts ? <span style={{ color: 'var(--bad)' }}>{conflicts} 处冲突</span> : <span style={{ color: 'var(--ok)' }}>无冲突</span>} · 合并顺序由房主确认
      </div>
    </div>
  )
}
