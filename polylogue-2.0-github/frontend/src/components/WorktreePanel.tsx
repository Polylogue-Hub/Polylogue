import { StepUpSheet } from './StepUpSheet'
import { useCallback, useEffect, useState } from 'react'
import {
  ApiError,
  type ComboRun,
  type Session,
  type SessionAgent,
  type TestRun,
  type WorktreeItem,
  type WorktreeStatus,
} from '../api'
import { v12 } from '../api/v12client'
import { fmtDateTime } from '../labels'
import { useToast } from '../state/toast'
import { Icon } from './Icon'

const WT_STATUS: Record<WorktreeStatus, { label: string; cls: string }> = {
  coding: { label: '编码中', cls: 'b-pri' },
  review: { label: '待评审', cls: 'b-warn' },
  idle: { label: '空闲', cls: '' },
  merged: { label: '已合并', cls: 'b-ok' },
  rejected: { label: '已退回', cls: 'b-red' },
}

const shortSha = (sha?: string | null) => (sha ? sha.slice(0, 7) : '—')

interface Props {
  session: Session
  worktrees: WorktreeItem[]
  agents: SessionAgent[]
  myId: string
  isOwner: boolean
  isSystemOwner?: boolean
  onUpdated(wt: WorktreeItem): void
  onSessionUpdated?(s: Session): void
  onRequestPrivateVerify?(wt: WorktreeItem): void
}

/**
 * 任务工作副本面板（整合创新点 A 真实合并验证 + 创新点 B 接口意图与四组合验证 + 创新点 C 快捷入口）
 */
export function WorktreePanel({
  session,
  worktrees,
  agents,
  myId,
  isOwner,
  isSystemOwner,
  onUpdated,
  onSessionUpdated,
  onRequestPrivateVerify,
}: Props) {
  const sessionId = session.id
  const baseBranch = session.base_branch || 'main'
  const mirrorConfigured = Boolean(session.server_repo_configured)
  const toast = useToast()

  const [openDiff, setOpenDiff] = useState<string | null>(null)
  const [publishTarget, setPublishTarget] = useState<WorktreeItem | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [staleWts, setStaleWts] = useState<Record<string, string>>({})
  const [testRuns, setTestRuns] = useState<TestRun[]>([])
  const [comboRuns, setComboRuns] = useState<ComboRun[]>([])

  // 登记工作副本
  const [adding, setAdding] = useState(false)
  const [branch, setBranch] = useState('')
  const allowedAgents = agents.filter((agent) => isOwner || agent.mine)
  const [agentId, setAgentId] = useState('')

  // 镜像仓库配置（WP3）
  const [mirrorOpen, setMirrorOpen] = useState(false)
  const [mirrorUrl, setMirrorUrl] = useState(session.repo_url || '')
  const [mirrorCmd, setMirrorCmd] = useState(session.test_command || 'pytest -q')
  const [mirrorPush, setMirrorPush] = useState(Boolean(session.push_enabled))

  // 接口意图编辑抽屉（WP4）
  const [intentTarget, setIntentTarget] = useState<WorktreeItem | null>(null)
  const [usesText, setUsesText] = useState('')
  const [changesText, setChangesText] = useState('')
  const [savingIntent, setSavingIntent] = useState(false)

  // 四组合冲突详情抽屉（WP4）
  const [conflictPair, setConflictPair] = useState<{ a: WorktreeItem; b: WorktreeItem } | null>(null)
  const [comboRunning, setComboRunning] = useState(false)

  // 测试历史抽屉（WP3）
  const [historyWt, setHistoryWt] = useState<WorktreeItem | null>(null)

  const loadRuns = useCallback(async () => {
    try {
      const [runs, combos] = await Promise.all([
        v12.testRuns(sessionId).catch(() => []),
        v12.comboRuns(sessionId).catch(() => []),
      ])
      setTestRuns(runs)
      setComboRuns(combos)
    } catch { /* ignore */ }
  }, [sessionId])

  useEffect(() => { loadRuns() }, [loadRuns])

  async function saveMirror() {
    setBusyId('mirror')
    try {
      const updated = await v12.configureMirror(sessionId, {
        remote_url: mirrorUrl.trim() || undefined,
        test_command: mirrorCmd.trim(),
        push_enabled: mirrorPush,
      })
      onSessionUpdated?.(updated)
      setMirrorOpen(false)
      toast('服务器端镜像仓库与测试配方已保存')
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  async function verify(wt: WorktreeItem) {
    setBusyId(`verify:${wt.id}`)
    try {
      const res = await v12.verifyWorktree(sessionId, wt.id, { fetch: true })
      onUpdated(res.worktree)
      setTestRuns((prev) => [res.test_run, ...prev.filter((r) => r.id !== res.test_run.id)])
      setStaleWts((prev) => {
        const copy = { ...prev }
        delete copy[wt.id]
        return copy
      })
      const vLabel = res.test_run.verdict === 'passed'
        ? (res.test_run.tested_without_suite ? '合并成功（未跑测试）' : '真实合并验证通过')
        : res.test_run.verdict === 'conflict' ? '检测到真实合并冲突' : '真实合并验证测试失败'
      toast(`${wt.worktree_branch}：${vLabel}（#${res.test_run.id}）`)
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  async function merge(wt: WorktreeItem, password?: string) {
    setBusyId(wt.id)
    try {
      const updated = await v12.mergeWorktree(
        sessionId,
        wt.id,
        mirrorConfigured ? { run_id: wt.last_run_id ?? undefined, confirm_password: password } : {},
      )
      setPublishTarget(null)
      onUpdated(updated)
      toast(updated.source === 'verified' ? `已原子发布合并（绑定 #${wt.last_run_id}）` : '已手工登记为已合并')
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.code === 'recheck_required') {
        setStaleWts((prev) => ({ ...prev, [wt.id]: e.message || '主分支或任务分支已更新，需要重新验证' }))
        toast('主分支或本分支已变化，需要重新验证后再批准合并')
      } else {
        toast((e as Error).message)
      }
    } finally {
      setBusyId(null)
    }
  }

  async function createMergeApproval(wt: WorktreeItem) {
    if (!wt.last_run_id) return toast('请先运行真实合并验证生成测试记录')
    setBusyId(`ap:${wt.id}`)
    try {
      await v12.createApproval(sessionId, {
        kind: 'git_merge',
        risk: 'high',
        require_reauth: true,
        worktree_id: wt.id,
        run_id: wt.last_run_id,
        agent_id: wt.agent_id ?? undefined,
        agent_name: wt.agent_name,
        title: `批准合并 ${wt.worktree_branch} → ${wt.base_branch}（绑定 #${wt.last_run_id}）`,
        command: `git update-ref refs/heads/${wt.base_branch} ${shortSha(wt.tested_sha)}`,
        detail: `测过的候选提交 = ${wt.base_branch}(${shortSha(wt.last_base_sha)}) + ${wt.worktree_branch}(${shortSha(wt.last_head_sha)}) → ${shortSha(wt.tested_sha)}`,
      })
      toast(`已发起绑定 #${wt.last_run_id} 的高风险合并审批`)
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
      toast(`已退回 ${wt.agent_name}`)
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  async function addWorktree() {
    if (!branch.trim()) return toast('请填写工作副本分支名，例如 wt/codex-fix')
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
      toast(`已登记任务工作副本 ${created.worktree_branch}`)
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusyId(null)
    }
  }

  function openIntentEditor(wt: WorktreeItem) {
    setIntentTarget(wt)
    setUsesText((wt.intent_uses ?? []).join('\n'))
    setChangesText((wt.intent_changes ?? []).join('\n'))
  }

  async function saveIntent() {
    if (!intentTarget) return
    setSavingIntent(true)
    try {
      const uses = usesText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
      const changes = changesText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
      const res = await v12.updateWorktreeIntent(sessionId, intentTarget.id, { uses, changes })
      onUpdated(res.worktree)
      // 刷新全部 worktrees 以显示双边提醒
      const all = await v12.worktrees(sessionId).catch(() => null)
      all?.forEach(onUpdated)
      setIntentTarget(null)
      toast(res.conflicts.length > 0 ? `接口意图已保存，检测到 ${res.conflicts.length} 对潜在冲突！` : '接口意图声明已保存')
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setSavingIntent(false)
    }
  }

  async function runCombo(a: WorktreeItem, b: WorktreeItem) {
    setComboRunning(true)
    try {
      const report = await v12.comboVerify(sessionId, { worktree_a_id: a.id, worktree_b_id: b.id, fetch: false })
      setComboRuns((prev) => [report, ...prev])
      toast(report.interaction_failure ? '四组合验证确认：仅在 A+B 合并时失败！' : '四组合验证完成')
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setComboRunning(false)
    }
  }

  const latestComboFor = (aId: string, bId: string) =>
    comboRuns.find(
      (c) =>
        (c.worktree_a_id === aId && c.worktree_b_id === bId) ||
        (c.worktree_a_id === bId && c.worktree_b_id === aId),
    )

  const latestRunFor = (wt: WorktreeItem) =>
    (wt.last_run_id ? testRuns.find((r) => r.id === wt.last_run_id) : undefined) ??
    testRuns.find((r) => r.worktree_id === wt.id)

  return (
    <div className="dpane-col">
      <StepUpSheet open={Boolean(publishTarget)} title="确认发布合并" description="输入当前密码确认合入已验证的提交。" onCancel={() => setPublishTarget(null)} onConfirm={async password => { if (publishTarget) await merge(publishTarget, password) }} />
      <div className="dpane-head">
        <span className="sec-t" style={{ margin: 0 }}>任务工作副本 · 合并验证</span>
        <div className="row" style={{ gap: 4 }}>
          {(isOwner || isSystemOwner) && (
            <button className="btn btn-quiet sm" onClick={() => setMirrorOpen((v) => !v)} title="配置服务器镜像仓库与测试配方">
              <Icon name="gear" size={11} />仓库
            </button>
          )}
          <button className="btn btn-quiet sm" onClick={() => setAdding((v) => !v)}>
            <Icon name="plus" size={11} />登记
          </button>
        </div>
      </div>

      {/* 仓库镜像模式状态提示 */}
      <div className="row wrap" style={{ fontSize: 11 }}>
        {mirrorConfigured ? (
          <span className="badge b-ok"><Icon name="shield" size={11} />真实合并验证已启用 · {session.test_command || '仅合并（未配测试）'}</span>
        ) : (
          <span className="badge b-mute">未配置服务器仓库 · 旧房间手工登记模式</span>
        )}
      </div>

      {mirrorOpen && (
        <div className="wt-add">
          <b style={{ fontSize: 12 }}>服务器端镜像仓库配置（WP3）</b>
          <input className="input sm mono" value={mirrorUrl} onChange={(e) => setMirrorUrl(e.target.value)} placeholder="https://github.com/org/repo.git" />
          <input className="input sm mono" value={mirrorCmd} onChange={(e) => setMirrorCmd(e.target.value)} placeholder="测试配方，如 pytest -q（留空为未跑测试）" />
          <label className="row" style={{ fontSize: 11.5 }}>
            <input type="checkbox" checked={mirrorPush} onChange={(e) => setMirrorPush(e.target.checked)} />
            合并发布时自动推送远端（--force-with-lease）
          </label>
          <div className="row">
            <button className="btn btn-pri sm" disabled={busyId === 'mirror'} onClick={saveMirror}>保存配置</button>
            <button className="btn btn-quiet sm" onClick={() => setMirrorOpen(false)}>取消</button>
          </div>
        </div>
      )}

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
        const canDecide = isOwner || wt.owner_id === myId
        const isDone = wt.status === 'merged' || wt.status === 'rejected'
        const diffVisible = openDiff === wt.id
        const latestRun = latestRunFor(wt)
        const staleMsg = staleWts[wt.id]
        const isManualLegacy = wt.status === 'merged' && wt.source === 'manual'
        const isVerifiedPassed = !staleMsg && latestRun?.verdict === 'passed'
        const alerts = wt.intent_alerts ?? []

        return (
          <div key={wt.id} className={`wt-card ${staleMsg || alerts.length ? 'warnline' : ''}`}>
            <div className="row wrap">
              <span className="ag-sq" style={{ background: wt.agent_color }}>{wt.agent_name.slice(0, 1).toUpperCase()}</span>
              <b className="wt-agent">{wt.agent_name}</b>
              <span className="faint" style={{ fontSize: 10.5 }}>{wt.owner_name}</span>
              <span className="sp" />
              <span className={`badge ${st.cls}`}>{st.label}</span>
              {isManualLegacy && <span className="badge b-mute">手工登记</span>}
            </div>

            <div className="wt-br mono">{wt.worktree_branch} ← {wt.base_branch}</div>

            {/* 创新点 A：真实合并验证记录块 (.vrec) */}
            {isManualLegacy ? (
              <div className="vrec mute">
                <span className="badge b-mute">手工登记 · 无测试记录</span>
                <div className="faint" style={{ fontSize: 11, marginTop: 3 }}>
                  {wt.merged_by_name || '成员'} {wt.merged_at ? fmtDateTime(wt.merged_at) : ''} 手工登记为已合并
                </div>
              </div>
            ) : (latestRun || wt.tested_sha || staleMsg) ? (
              <div className={`vrec ${staleMsg ? 'warn' : latestRun?.verdict === 'passed' ? (latestRun.tested_without_suite ? 'warn' : 'ok') : latestRun ? 'bad' : ''}`}>
                <div className="row wrap">
                  {staleMsg ? (
                    <span className="badge b-warn">↻ 需要重新验证</span>
                  ) : latestRun?.verdict === 'passed' ? (
                    latestRun.tested_without_suite
                      ? <span className="badge b-warn">⚠ 合并通过 · 未跑测试</span>
                      : <span className="badge b-ok">✓ 验证通过</span>
                  ) : latestRun?.verdict === 'conflict' ? (
                    <span className="badge b-red">✕ 合并冲突</span>
                  ) : latestRun?.verdict === 'failed' ? (
                    <span className="badge b-red">✕ 测试失败</span>
                  ) : (
                    <span className="badge">已验证</span>
                  )}
                  {wt.last_run_id && <span className="mono faint" style={{ fontSize: 10.5 }}>#{wt.last_run_id}</span>}
                  <span className="sp" />
                  <button className="link-btn" style={{ fontSize: 11 }} onClick={() => setHistoryWt(wt)}>记录</button>
                </div>

                <div className="mono" style={{ fontSize: 11, marginTop: 4 }}>
                  测过的提交 = {wt.base_branch} <span className="sha-pill">{shortSha(latestRun?.base_sha || wt.last_base_sha)}</span> + 分支 <span className="sha-pill">{shortSha(latestRun?.head_sha || wt.last_head_sha)}</span> → <b className="sha-pill">{shortSha(latestRun?.candidate_sha || wt.tested_sha)}</b>
                </div>
                {latestRun && (
                  <div className="faint" style={{ fontSize: 11, marginTop: 3 }}>
                    测试配方：<code className="mono">{latestRun.recipe}</code> · {latestRun.detail}
                  </div>
                )}
                {staleMsg && (
                  <div style={{ color: 'var(--warn)', fontSize: 11.5, marginTop: 4 }}>{staleMsg}</div>
                )}
              </div>
            ) : null}

            {/* 创新点 B：接口意图声明与互相提醒 */}
            {((wt.intent_uses?.length ?? 0) > 0 || (wt.intent_changes?.length ?? 0) > 0) && (
              <div className="intent-list">
                {wt.intent_uses?.map((ref) => (
                  <span key={`u-${ref}`} className="intent-chip use mono"><em>依赖</em>{ref}</span>
                ))}
                {wt.intent_changes?.map((ref) => (
                  <span key={`c-${ref}`} className="intent-chip chg mono"><em>改变</em>{ref}</span>
                ))}
              </div>
            )}

            {alerts.length > 0 && (
              <div className="col gap1">
                {alerts.map((al, idx) => {
                  const peer = worktrees.find((x) => x.id === al.peer_worktree_id)
                  const existingCombo = peer ? latestComboFor(wt.id, peer.id) : undefined
                  return (
                    <button
                      key={`${al.peer_worktree_id}-${idx}`}
                      type="button"
                      className={`conflict-pill ${existingCombo?.interaction_failure ? 'confirmed' : ''}`}
                      onClick={() => peer && setConflictPair({ a: wt, b: peer })}
                    >
                      <Icon name="warn" size={13} />
                      <span className="grow" style={{ textAlign: 'left' }}>
                        <b>{existingCombo?.interaction_failure ? '已确认组合冲突' : '可能接口冲突'}</b>：{al.summary}
                      </span>
                      <span style={{ fontSize: 11, whiteSpace: 'nowrap' }}>四组合 →</span>
                    </button>
                  )
                })}
              </div>
            )}

            {diffVisible && wt.diff_preview && (
              <div className="diff-view compact">
                {wt.diff_preview.split('\n').map((line, i) => (
                  <span key={i} className={`dln ${line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : line.startsWith('@@') ? 'hd' : ''}`}>{line}</span>
                ))}
              </div>
            )}

            {/* 行内操作区 */}
            <div className="row wrap" style={{ marginTop: 4 }}>
              {wt.diff_preview && (
                <button className="btn btn-quiet sm" onClick={() => setOpenDiff(diffVisible ? null : wt.id)}>
                  {diffVisible ? '收起 Diff' : 'Diff'}
                </button>
              )}
              {!isDone && canDecide && (
                <button className="btn btn-quiet sm" onClick={() => openIntentEditor(wt)}>
                  接口意图
                </button>
              )}
              {!isDone && onRequestPrivateVerify && (
                <button className="btn btn-quiet sm" onClick={() => onRequestPrivateVerify(wt)}>
                  请人验收
                </button>
              )}
              {!isDone && mirrorConfigured && (
                <button
                  className={`btn sm ${staleMsg || !latestRun || latestRun.verdict !== 'passed' ? 'btn-pri' : 'btn-quiet'}`}
                  disabled={busyId === `verify:${wt.id}`}
                  onClick={() => verify(wt)}
                >
                  {busyId === `verify:${wt.id}` ? '验证中…' : staleMsg ? '重新验证' : '合并验证'}
                </button>
              )}
              {!isDone && canDecide && mirrorConfigured && (
                <>
                  <button
                    className="btn btn-pri sm"
                    disabled={busyId === wt.id || !isVerifiedPassed}
                    title={!isVerifiedPassed ? '请先完成真实合并验证且通过后再批准合并' : `原子合并并绑定 #${wt.last_run_id}`}
                    onClick={() => mirrorConfigured ? setPublishTarget(wt) : merge(wt)}
                  >
                    <Icon name="merge" size={11} />
                    {wt.last_run_id ? `批准合并 · #${wt.last_run_id}` : '先运行验证'}
                  </button>
                  {isVerifiedPassed && (
                    <button
                      className="btn btn-quiet sm"
                      disabled={busyId === `ap:${wt.id}`}
                      onClick={() => createMergeApproval(wt)}
                    >
                      送审
                    </button>
                  )}
                </>
              )}
              {!isDone && canDecide && !mirrorConfigured && (
                <button className="btn btn-quiet sm" disabled={busyId === wt.id || wt.status === 'coding'} onClick={() => mirrorConfigured ? setPublishTarget(wt) : merge(wt)}>
                  <Icon name="merge" size={11} />手工登记已合并
                </button>
              )}
              {!isDone && canDecide && (
                <button className="btn btn-quiet sm" disabled={busyId === wt.id} onClick={() => reject(wt)}>退回</button>
              )}
              {wt.status === 'merged' && wt.source === 'verified' && (
                <span className="badge b-ok">✓ 真实验证合并 · {shortSha(wt.merged_sha)}</span>
              )}
            </div>
          </div>
        )
      })}

      {!worktrees.length && <p className="side-empty">尚未登记任务工作副本。</p>}

      {/* 创新点 B：接口意图编辑抽屉 */}
      {intentTarget && (
        <div className="scrim sheet-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget && !savingIntent) setIntentTarget(null) }}>
          <div className="sheet sheet-drawer" role="dialog" aria-modal="true" aria-labelledby="intent-title">
            <div className="sheet-handle" aria-hidden />
            <div className="sheet-head">
              <div>
                <h2 id="intent-title">编辑接口意图声明</h2>
                <small className="faint mono">{intentTarget.worktree_branch}</small>
              </div>
              <button className="icon-btn" onClick={() => setIntentTarget(null)} aria-label="关闭"><Icon name="x" /></button>
            </div>
            <div className="sheet-body col gap3">
              <p className="faint" style={{ fontSize: 12 }}>
                OpenAPI 标识格式（每行一条）：<code className="mono">METHOD /path</code>、<code className="mono">METHOD /path#field</code> 或 <code className="mono">METHOD /path#field=enum_value</code>。
              </p>
              <div className="field">
                <label htmlFor="int-uses">依赖的接口行为（uses）</label>
                <textarea id="int-uses" className="input mono" rows={3} value={usesText} onChange={(e) => setUsesText(e.target.value)} placeholder="GET /api/orders#mode=detail" />
              </div>
              <div className="field">
                <label htmlFor="int-chg">要改变的接口行为（changes）</label>
                <textarea id="int-chg" className="input mono" rows={3} value={changesText} onChange={(e) => setChangesText(e.target.value)} placeholder="POST /api/refunds#retry_after" />
              </div>
              <p className="faint" style={{ fontSize: 11.5 }}>提示：接口意图声明仅作提前冲突提醒，最终是否可合并一律以真实合并验证结果为准。</p>
            </div>
            <div className="sheet-foot">
              <button className="btn btn-quiet" onClick={() => setIntentTarget(null)} disabled={savingIntent}>取消</button>
              <button className="btn btn-pri" onClick={saveIntent} disabled={savingIntent}>
                {savingIntent ? '保存中…' : '保存并检测冲突'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 创新点 B：冲突对四组合验证抽屉 */}
      {conflictPair && (() => {
        const report = latestComboFor(conflictPair.a.id, conflictPair.b.id)
        const cells = report ? [
          { key: 'baseline', label: '原版 (baseline)', data: report.combinations.baseline },
          { key: 'only_a', label: `仅 A (${conflictPair.a.worktree_branch})`, data: report.combinations.only_a },
          { key: 'only_b', label: `仅 B (${conflictPair.b.worktree_branch})`, data: report.combinations.only_b },
          { key: 'both', label: 'A + B 合并', data: report.combinations.both },
        ] : []
        return (
          <div className="scrim sheet-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget && !comboRunning) setConflictPair(null) }}>
            <div className="sheet sheet-drawer" style={{ maxWidth: 680 }} role="dialog" aria-modal="true" aria-labelledby="combo-title">
              <div className="sheet-handle" aria-hidden />
              <div className="sheet-head">
                <div>
                  <h2 id="combo-title">接口冲突对 · 四组合验证</h2>
                  <small className="faint mono">{conflictPair.a.worktree_branch} ⇄ {conflictPair.b.worktree_branch}</small>
                </div>
                <button className="icon-btn" onClick={() => setConflictPair(null)} aria-label="关闭"><Icon name="x" /></button>
              </div>
              <div className="sheet-body col gap3">
                {report ? (
                  <>
                    {report.interaction_failure ? (
                      <div className="auth-alert bad">
                        <Icon name="warn" size={15} />
                        <span><b>已确认组合失效：</b>原版、仅 A、仅 B 均通过，但 A+B 同时合入时失败！</span>
                      </div>
                    ) : (
                      <div className="auth-alert ok">
                        <Icon name="check" size={15} />
                        <span>四组合验证完成（运行编号 #{report.id}）。</span>
                      </div>
                    )}

                    <div className="grid4">
                      {cells.map((c) => {
                        const ok = c.data.verdict === 'passed'
                        return (
                          <div key={c.key} className={`combo-cell ${ok ? 'ok' : 'bad'}`}>
                            <div className="row">
                              <b style={{ fontSize: 12 }}>{c.label}</b>
                              <span className="sp" />
                              <span className={`badge ${ok ? 'b-ok' : 'b-red'}`}>
                                {ok ? '✓ 通过' : c.data.verdict === 'conflict' ? '✕ 冲突' : '✕ 失败'}
                              </span>
                            </div>
                            {c.data.candidate_sha && <div className="mono faint" style={{ fontSize: 10.5 }}>SHA {shortSha(c.data.candidate_sha)}</div>}
                            <div className="mono" style={{ fontSize: 11, marginTop: 4, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{c.data.output}</div>
                          </div>
                        )
                      })}
                    </div>

                    {report.reproducible_failure && (
                      <div className="col gap1">
                        <div className="row">
                          <b style={{ fontSize: 12.5 }}>可复现失败详情</b>
                          <span className="sp" />
                          <button
                            className="btn btn-quiet sm"
                            onClick={() => { navigator.clipboard?.writeText(report.reproducible_failure).catch(() => {}); toast('已复制复现详情') }}
                          >
                            <Icon name="copy" size={11} />复制
                          </button>
                        </div>
                        <pre className="repro-box mono">{report.reproducible_failure}</pre>
                      </div>
                    )}
                    <p className="faint" style={{ fontSize: 11.5 }}>{report.advisory_note}</p>
                  </>
                ) : (
                  <p className="muted">尚未对此冲突对执行四组合验证。点击下方按钮将分别测试「原版 / 仅 A / 仅 B / A+B」。</p>
                )}
              </div>
              <div className="sheet-foot">
                <button className="btn btn-quiet" onClick={() => setConflictPair(null)}>关闭</button>
                <button className="btn btn-pri" disabled={comboRunning} onClick={() => runCombo(conflictPair.a, conflictPair.b)}>
                  {comboRunning ? '正在执行四组合…' : report ? '重跑四组合验证' : '执行四组合验证'}
                </button>
              </div>
            </div>
          </div>
        )
      })()}

      {/* 创新点 A：测试验证历史记录抽屉 */}
      {historyWt && (
        <div className="scrim sheet-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) setHistoryWt(null) }}>
          <div className="sheet sheet-drawer" role="dialog" aria-modal="true" aria-labelledby="hist-title">
            <div className="sheet-handle" aria-hidden />
            <div className="sheet-head">
              <div>
                <h2 id="hist-title">合并验证记录</h2>
                <small className="faint mono">{historyWt.worktree_branch}</small>
              </div>
              <button className="icon-btn" onClick={() => setHistoryWt(null)} aria-label="关闭"><Icon name="x" /></button>
            </div>
            <div className="sheet-body col gap2">
              {testRuns.filter((r) => r.worktree_id === historyWt.id).map((r) => (
                <div key={r.id} className={`vrec ${r.verdict === 'passed' ? (r.tested_without_suite ? 'warn' : 'ok') : 'bad'}`}>
                  <div className="row wrap">
                    <span className={`badge ${r.verdict === 'passed' ? (r.tested_without_suite ? 'b-warn' : 'b-ok') : 'b-red'}`}>
                      {r.verdict === 'passed' ? (r.tested_without_suite ? '未跑测试' : '通过') : r.verdict === 'conflict' ? '冲突' : '失败'}
                    </span>
                    <span className="mono">#{r.id}</span>
                    <span className="sp" />
                    <span className="faint mono" style={{ fontSize: 11 }}>{fmtDateTime(r.created_at)}</span>
                  </div>
                  <div className="mono" style={{ fontSize: 11, marginTop: 4 }}>
                    base {shortSha(r.base_sha)} + head {shortSha(r.head_sha)} → candidate {shortSha(r.candidate_sha)}
                  </div>
                  <div className="faint" style={{ fontSize: 11.5, marginTop: 3 }}>{r.recipe} · {r.detail}</div>
                </div>
              ))}
              {!testRuns.some((r) => r.worktree_id === historyWt.id) && <p className="faint">暂无历史测试记录。</p>}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
