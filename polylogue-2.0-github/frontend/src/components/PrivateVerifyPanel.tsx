import { useCallback, useEffect, useState } from 'react'
import type { PrivateVerification, PrivateVerifyStatus, SessionMember, WorktreeItem } from '../api'
import { v12 } from '../api/v12client'
import { fmtDateTime } from '../labels'
import { useToast } from '../state/toast'
import { Icon } from './Icon'

const PV_STATUS: Record<PrivateVerifyStatus, { label: string; cls: string; hint: string }> = {
  pending_approval: { label: '等待对方批准', cls: 'b-warn', hint: '已向用例主人推送申请，等待对方确认' },
  waiting_for_owner_online: { label: '等待对方上线', cls: 'b-warn', hint: '对方已批准，节点离线中，上线后将自动领取执行' },
  queued: { label: '排队等待执行', cls: 'b-pri', hint: '对方节点在线，即将领取并在隔离容器运行' },
  claimed: { label: '隔离容器验收中', cls: 'b-pri', hint: '正在对方设备断网容器内执行私有测试套件' },
  completed: { label: '已完成', cls: 'b-ok', hint: '仅回传严格脱敏的 4 个结果字段' },
  rejected: { label: '已拒绝', cls: 'b-red', hint: '用例主人拒绝了本次验收申请' },
  expired: { label: '已过期', cls: 'b-mute', hint: '超过有效期已自动失效，可重新申请' },
  revoked: { label: '已撤销', cls: 'b-mute', hint: '用例主人已撤销本次验收授权，可重新申请' },
  stale_ignored: { label: '旧提交结果已忽略', cls: 'b-mute', hint: '迟到返回的旧提交结果已被忽略，不会覆盖新提交' },
}

interface Props {
  sessionId: string
  members: SessionMember[]
  worktrees: WorktreeItem[]
  myId: string
  prefillWorktree?: WorktreeItem | null
  onClearPrefill?(): void
}

/**
 * 创新点 C：借出一次验收能力（WP5）
 * - A 侧发起验收申请（仅 verify 操作）
 * - B 侧底部审批抽屉（批准/拒绝/撤销）
 * - 展示所有 9 种状态（含等待 B 上线、过期、撤销、候选提交变化需重新申请）
 * - 严格仅渲染 4 个回传结果字段：case_id / passed / sanitized_summary / commit_sha
 */
export function PrivateVerifyPanel({ sessionId, members, worktrees, myId, prefillWorktree, onClearPrefill }: Props) {
  const toast = useToast()
  const [list, setList] = useState<PrivateVerification[]>([])
  const [loading, setLoading] = useState(true)

  // A 侧申请抽屉
  const [reqOpen, setReqOpen] = useState(false)
  const [ownerId, setOwnerId] = useState('')
  const [sha, setSha] = useState('')
  const [suite, setSuite] = useState('compat-v1')
  const [budgetCap, setBudgetCap] = useState('10')
  const [ttlMin, setTtlMin] = useState('60')
  const [wtId, setWtId] = useState('')
  const [submitting, setSubmitting] = useState(false)

  // B 侧审批抽屉
  const [deciding, setDeciding] = useState<PrivateVerification | null>(null)
  const [decideNote, setDecideNote] = useState('')
  const [decidingBusy, setDecidingBusy] = useState(false)

  const others = members.filter((m) => m.user_id !== myId)

  const load = useCallback(async () => {
    try {
      setList(await v12.privateVerifications(sessionId))
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [sessionId, toast])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    if (!prefillWorktree) return
    setWtId(prefillWorktree.id)
    setSha(prefillWorktree.tested_sha || prefillWorktree.last_head_sha || '')
    if (!ownerId && others[0]) setOwnerId(others[0].user_id)
    setReqOpen(true)
    onClearPrefill?.()
  }, [prefillWorktree, ownerId, others, onClearPrefill])

  function openNew(preset?: Partial<{ owner_id: string; candidate_sha: string; test_suite_name: string; worktree_id: string | null }>) {
    setOwnerId(preset?.owner_id || others[0]?.user_id || myId)
    setSha(preset?.candidate_sha || worktrees[0]?.tested_sha || '')
    setSuite(preset?.test_suite_name || 'compat-v1')
    setWtId(preset?.worktree_id || '')
    setReqOpen(true)
  }

  async function submitRequest() {
    if (!ownerId) return toast('请选择用例主人')
    if (sha.trim().length < 7) return toast('请填写至少 7 位的候选提交 SHA')
    if (!suite.trim()) return toast('请填写私有测试套件名')
    setSubmitting(true)
    try {
      await v12.requestPrivateVerification(sessionId, {
        op: 'verify',
        owner_id: ownerId,
        candidate_sha: sha.trim(),
        test_suite_name: suite.trim(),
        budget_limit_cny: Math.max(0, Number(budgetCap) || 10),
        ttl_minutes: Math.max(1, Number(ttlMin) || 60),
        worktree_id: wtId || undefined,
      })
      setReqOpen(false)
      await load()
      toast('已发送私有验收申请，等待对方批准')
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  async function handleDecide(decision: 'approve' | 'reject') {
    if (!deciding) return
    setDecidingBusy(true)
    try {
      const updated = await v12.decidePrivateVerification(sessionId, deciding.id, {
        decision,
        note: decideNote.trim() || undefined,
      })
      setDeciding(null)
      setDecideNote('')
      await load()
      if (decision === 'reject') toast('已拒绝该验收申请')
      else if (updated.status === 'waiting_for_owner_online') toast('已批准；当前节点离线，上线后自动领取执行')
      else toast('已批准，节点正在隔离容器执行验收')
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setDecidingBusy(false)
    }
  }

  async function handleRevoke(pv: PrivateVerification) {
    try {
      await v12.revokePrivateVerification(sessionId, pv.id)
      await load()
      toast('已撤销本次验收授权')
    } catch (e) {
      toast((e as Error).message)
    }
  }

  return (
    <div className="dpane-col">
      <div className="dpane-head">
        <span className="sec-t" style={{ margin: 0 }}>请人验收（借出一次能力）</span>
        <div className="row" style={{ gap: 4 }}>
          <button className="btn btn-quiet sm" onClick={load}>刷新</button>
          <button className="btn btn-pri sm" onClick={() => openNew()}>
            <Icon name="plus" size={11} />申请验收
          </button>
        </div>
      </div>

      <p className="faint" style={{ fontSize: 11.5 }}>
        仅开放 <code className="mono">verify</code> 操作；私有用例不离开对方设备，只返回 4 个脱敏字段。
      </p>

      {loading ? (
        <div className="skeleton-card" />
      ) : !list.length ? (
        <p className="side-empty">暂无私有验收记录。点击右上角「申请验收」请队友在隔离容器里代跑私有用例。</p>
      ) : (
        list.map((pv) => {
          const meta = PV_STATUS[pv.status] ?? PV_STATUS.pending_approval
          const linkedWt = pv.worktree_id ? worktrees.find((w) => w.id === pv.worktree_id) : null
          const shaChanged = Boolean(linkedWt?.tested_sha && linkedWt.tested_sha !== pv.candidate_sha)
          const isOwnerB = pv.owner_id === myId
          const canRevoke = isOwnerB && ['pending_approval', 'waiting_for_owner_online', 'queued', 'claimed'].includes(pv.status)
          const needsReapply = shaChanged || ['expired', 'revoked', 'rejected', 'stale_ignored'].includes(pv.status)

          return (
            <div key={pv.id} className={`wt-card ${pv.status === 'pending_approval' && isOwnerB ? 'warnline' : ''}`}>
              <div className="row wrap">
                <b style={{ fontSize: 12.5 }}>{pv.test_suite_name}</b>
                <span className={`badge ${meta.cls}`}>{meta.label}</span>
                {shaChanged && <span className="badge b-warn">提交已变 · 需重新申请</span>}
              </div>

              <div className="faint" style={{ fontSize: 11.5 }}>
                申请人：{pv.requester_name} → 用例主人：{pv.owner_name} · 上限 ¥{pv.budget_limit_cny}
              </div>

              <div className="row wrap mono" style={{ fontSize: 11 }}>
                <span className="sha-pill">SHA {pv.candidate_sha.slice(0, 10)}</span>
                <span className="faint">有效至 {fmtDateTime(pv.expires_at)}</span>
              </div>

              <div className="faint" style={{ fontSize: 11.5 }}>{meta.hint}</div>

              {/* 严格 4 字段脱敏结果展示 */}
              {pv.result && (
                <div className={`vrec ${pv.result.passed ? 'ok' : 'bad'}`}>
                  <div className="row wrap">
                    <span className={`badge ${pv.result.passed ? 'b-ok' : 'b-red'}`}>
                      {pv.result.passed ? '✓ passed: true' : '✕ passed: false'}
                    </span>
                    <span className="mono" style={{ fontSize: 11 }}>case_id: {pv.result.case_id}</span>
                  </div>
                  <div style={{ fontSize: 12, marginTop: 4 }}>{pv.result.sanitized_summary}</div>
                  <div className="mono faint" style={{ fontSize: 11, marginTop: 2 }}>commit_sha: {pv.result.commit_sha}</div>
                </div>
              )}

              <div className="row wrap" style={{ marginTop: 4 }}>
                {isOwnerB && pv.status === 'pending_approval' && (
                  <button className="btn btn-pri sm" onClick={() => setDeciding(pv)}>
                    <Icon name="shield" size={11} />审批此验收申请
                  </button>
                )}
                {canRevoke && (
                  <button className="btn btn-no sm" onClick={() => handleRevoke(pv)}>撤销授权</button>
                )}
                {needsReapply && (
                  <button
                    className="btn btn-quiet sm"
                    onClick={() => openNew({
                      owner_id: pv.owner_id,
                      candidate_sha: linkedWt?.tested_sha || pv.candidate_sha,
                      test_suite_name: pv.test_suite_name,
                      worktree_id: pv.worktree_id,
                    })}
                  >
                    重新申请
                  </button>
                )}
              </div>
            </div>
          )
        })
      )}

      {/* A 侧：申请验收底部抽屉 */}
      {reqOpen && (
        <div className="scrim sheet-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget && !submitting) setReqOpen(false) }}>
          <div className="sheet sheet-drawer" role="dialog" aria-modal="true" aria-labelledby="pv-req-title">
            <div className="sheet-handle" aria-hidden />
            <div className="sheet-head">
              <h2 id="pv-req-title">请人验收（借出一次验收能力）</h2>
              <button className="icon-btn" onClick={() => setReqOpen(false)} aria-label="关闭"><Icon name="x" /></button>
            </div>
            <div className="sheet-body col gap3">
              <div className="field">
                <label htmlFor="pv-owner">选择验收人（私有用例主人）</label>
                <select id="pv-owner" className="select" value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
                  {members.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.name}{m.online ? '（在线）' : '（离线，批准后等待上线）'}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="pv-wt">关联任务工作副本（可选）</label>
                <select
                  id="pv-wt"
                  className="select"
                  value={wtId}
                  onChange={(e) => {
                    setWtId(e.target.value)
                    const w = worktrees.find((x) => x.id === e.target.value)
                    if (w?.tested_sha) setSha(w.tested_sha)
                  }}
                >
                  <option value="">不关联</option>
                  {worktrees.map((w) => <option key={w.id} value={w.id}>{w.worktree_branch} ({w.tested_sha?.slice(0, 8) || '未测'})</option>)}
                </select>
              </div>
              <div className="field">
                <label htmlFor="pv-sha">候选提交 SHA</label>
                <input id="pv-sha" className="input mono" value={sha} onChange={(e) => setSha(e.target.value)} placeholder="至少 7 位提交编号，如 9f3c21a8e4b0" />
              </div>
              <div className="field">
                <label htmlFor="pv-suite">私有测试套件名</label>
                <input id="pv-suite" className="input mono" value={suite} onChange={(e) => setSuite(e.target.value)} placeholder="例如：bank-compat-v2" />
              </div>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="pv-budget">费用上限（¥ CNY）</label>
                  <input id="pv-budget" className="input mono" value={budgetCap} onChange={(e) => setBudgetCap(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="pv-ttl">有效期</label>
                  <select id="pv-ttl" className="select" value={ttlMin} onChange={(e) => setTtlMin(e.target.value)}>
                    <option value="60">1 小时</option>
                    <option value="360">6 小时</option>
                    <option value="1440">24 小时</option>
                  </select>
                </div>
              </div>
              <div className="auth-alert warn">
                <Icon name="lock" size={14} />
                <span>你只会拿到 4 个字段：用例编号（case_id）、通过/失败（passed）、脱敏摘要（sanitized_summary）、提交编号（commit_sha）。私有用例不离开对方设备。</span>
              </div>
            </div>
            <div className="sheet-foot">
              <button className="btn btn-quiet" onClick={() => setReqOpen(false)} disabled={submitting}>取消</button>
              <button className="btn btn-pri" onClick={submitRequest} disabled={submitting}>
                {submitting ? '发送中…' : '发送验收申请'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* B 侧：审批验收申请抽屉 */}
      {deciding && (
        <div className="scrim sheet-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget && !decidingBusy) setDeciding(null) }}>
          <div className="sheet sheet-drawer" role="dialog" aria-modal="true" aria-labelledby="pv-dec-title">
            <div className="sheet-handle" aria-hidden />
            <div className="sheet-head">
              <h2 id="pv-dec-title">审批私有验收申请</h2>
              <button className="icon-btn" onClick={() => setDeciding(null)} aria-label="关闭"><Icon name="x" /></button>
            </div>
            <div className="sheet-body col gap3">
              <div className="card tight" style={{ fontSize: 12.5 }}>
                <div className="row"><span className="faint">申请人</span><span className="sp" /><b>{deciding.requester_name}</b></div>
                <div className="row"><span className="faint">候选提交</span><span className="sp" /><code className="mono">{deciding.candidate_sha}</code></div>
                <div className="row"><span className="faint">测试项目</span><span className="sp" /><code className="mono">{deciding.test_suite_name}</code></div>
                <div className="row"><span className="faint">费用上限</span><span className="sp" /><b className="mono">¥{deciding.budget_limit_cny}</b></div>
                <div className="row"><span className="faint">有效期至</span><span className="sp" /><span className="mono">{fmtDateTime(deciding.expires_at)}</span></div>
              </div>
              <div className="auth-alert ok">
                <Icon name="shield" size={14} />
                <span>仅开放 verify 操作：候选代码将在你设备的断网只读隔离容器中执行，仅返回 4 字段脱敏结果，私有用例不会离开你的电脑。你随时可撤销授权。</span>
              </div>
              <div className="field">
                <label htmlFor="pv-note">审批说明（选填）</label>
                <input id="pv-note" className="input" value={decideNote} onChange={(e) => setDecideNote(e.target.value)} placeholder="例如：同意在隔离容器执行" />
              </div>
            </div>
            <div className="sheet-foot">
              <button className="btn btn-no" disabled={decidingBusy} onClick={() => handleDecide('reject')}>拒绝</button>
              <span className="sp" />
              <button className="btn btn-pri" disabled={decidingBusy} onClick={() => handleDecide('approve')}>
                {decidingBusy ? '处理中…' : '批准并安排运行'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
