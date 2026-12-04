import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  type ApprovalItem,
  type ReviewConclusion,
  type TestRun,
  type WorktreeItem,
} from '../api'
import { v12 } from '../api/v12client'
import { ApprovalDrawer, canUserDecideApproval, KIND_LABEL } from '../components/ApprovalPanel'
import { Icon } from '../components/Icon'
import { fmtDateTime } from '../labels'
import { useSession } from '../state/session'
import { useToast } from '../state/toast'
import { useWorkspace } from '../state/workspace'

const LiteCodeEditor = lazy(() => import('../components/LiteCodeEditor'))

const shortSha = (sha?: string | null) => (sha ? sha.slice(0, 8) : '—')

/**
 * 审阅页（创新点 D 待复核结论 + 待审批/待合并工作副本 + 响应式单栏/并排 Diff 查看器 + 懒加载轻量编辑器）
 */
export function ReviewsPage() {
  const { user, subscribeUserEvents } = useSession()
  const { sessions, refreshSessions } = useWorkspace()
  const toast = useToast()

  const [sessionId, setSessionId] = useState('')
  const [tab, setTab] = useState<'conclusions' | 'approvals' | 'diff'>('conclusions')
  const [conclusions, setConclusions] = useState<ReviewConclusion[]>([])
  const [approvals, setApprovals] = useState<ApprovalItem[]>([])
  const [worktrees, setWorktrees] = useState<WorktreeItem[]>([])
  const [testRuns, setTestRuns] = useState<TestRun[]>([])
  const [loading, setLoading] = useState(true)

  // 查看测试弹窗 & 查看 diff 焦点
  const [viewTest, setViewTest] = useState<TestRun | null>(null)
  const [activeWtId, setActiveWtId] = useState<string | null>(null)
  const [activeApproval, setActiveApproval] = useState<ApprovalItem | null>(null)

  // 新建审阅结论抽屉
  const [newOpen, setNewOpen] = useState(false)
  const [rcText, setRcText] = useState('')
  const [rcSha, setRcSha] = useState('')
  const [rcFiles, setRcFiles] = useState('')
  const [rcApis, setRcApis] = useState('')
  const [rcTestId, setRcTestId] = useState('')

  // 重新确认抽屉
  const [reconfirmItem, setReconfirmItem] = useState<ReviewConclusion | null>(null)
  const [reconfirmSha, setReconfirmSha] = useState('')
  const [reconfirmNote, setReconfirmNote] = useState('')

  // 懒加载轻量编辑器
  const [editorTarget, setEditorTarget] = useState<{ filename: string; content: string } | null>(null)

  useEffect(() => {
    refreshSessions().catch(() => {})
  }, [refreshSessions])

  useEffect(() => {
    if (!sessionId && sessions.length > 0) {
      setSessionId(sessions[0].id)
    }
  }, [sessions, sessionId])

  const loadRoom = useCallback(async (rid: string) => {
    if (!rid) { setLoading(false); return }
    setLoading(true)
    try {
      const [revs, aps, wts, runs] = await Promise.all([
        v12.reviews(rid).catch(() => []),
        v12.approvals(rid).catch(() => []),
        v12.worktrees(rid).catch(() => []),
        v12.testRuns(rid).catch(() => []),
      ])
      setConclusions(revs)
      setApprovals(aps)
      setWorktrees(wts)
      setTestRuns(runs)
      if (!activeWtId && wts.length > 0) setActiveWtId(wts[0].id)
    } finally {
      setLoading(false)
    }
  }, [activeWtId])

  useEffect(() => {
    if (sessionId) loadRoom(sessionId)
  }, [sessionId, loadRoom])

  // 监听跨设备审批同步和待复核事件
  useEffect(() => {
    return subscribeUserEvents((ev) => {
      if (ev.type === 'approval_synced' && ev.session_id === sessionId) {
        setApprovals((prev) =>
          prev.map((a) =>
            a.id === ev.approval_id
              ? { ...a, status: ev.status, decision: ev.decision, decided_by: ev.decided_by, decided_by_name: ev.decided_by_name, decided_device: ev.decided_device, decided_at: ev.decided_at }
              : a,
          ),
        )
      }
      if (ev.type === 'review_stale' && ev.session_id === sessionId) {
        setConclusions((prev) => {
          const i = prev.findIndex((c) => c.id === ev.conclusion.id)
          if (i < 0) return [ev.conclusion, ...prev]
          const copy = prev.slice()
          copy[i] = ev.conclusion
          return copy
        })
      }
    })
  }, [sessionId, subscribeUserEvents])

  const curSession = sessions.find((s) => s.id === sessionId)
  const staleList = useMemo(() => conclusions.filter((c) => c.status === 'needs_review'), [conclusions])
  const validList = useMemo(() => conclusions.filter((c) => c.status === 'valid'), [conclusions])
  const pendingApprovals = useMemo(() => approvals.filter((a) => a.status === 'pending'), [approvals])
  const activeWt = worktrees.find((w) => w.id === activeWtId) ?? worktrees[0] ?? null

  function openTestForConclusion(c: ReviewConclusion) {
    const matched =
      (c.test_case_id ? testRuns.find((r) => r.id === c.test_case_id) : undefined) ??
      (c.worktree_id ? testRuns.find((r) => r.worktree_id === c.worktree_id) : undefined) ??
      testRuns[0] ??
      null
    if (!matched) {
      toast(c.test_case_id ? `对应测试编号：${c.test_case_id}（当前房间暂无详情日志）` : '该结论未关联具体测试运行')
      return
    }
    setViewTest(matched)
  }

  function openDiffForConclusion(c: ReviewConclusion) {
    const wt = (c.worktree_id ? worktrees.find((w) => w.id === c.worktree_id) : null) ?? worktrees[0]
    if (wt) setActiveWtId(wt.id)
    setTab('diff')
  }

  async function submitNewConclusion() {
    if (!sessionId) return
    if (!rcText.trim() || rcSha.trim().length < 4) return toast('请填写结论内容和已验证提交 SHA')
    try {
      const created = await v12.createReview(sessionId, {
        text: rcText.trim(),
        verified_sha: rcSha.trim(),
        depends_files: rcFiles.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean),
        depends_apis: rcApis.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
        test_case_id: rcTestId.trim() || undefined,
        worktree_id: activeWt?.id,
      })
      setConclusions((prev) => [created, ...prev])
      setNewOpen(false)
      setRcText(''); setRcFiles(''); setRcApis(''); setRcTestId('')
      toast('已记录审阅结论，后续相关改动将自动提醒复核')
    } catch (e) {
      toast((e as Error).message)
    }
  }

  async function submitReconfirm() {
    if (!reconfirmItem || !sessionId) return
    if (reconfirmSha.trim().length < 4) return toast('请填写当前已验证的新 SHA')
    try {
      const updated = await v12.reconfirmReview(sessionId, reconfirmItem.id, {
        verified_sha: reconfirmSha.trim(),
        note: reconfirmNote.trim() || undefined,
      })
      setConclusions((prev) => prev.map((c) => (c.id === updated.id ? updated : c)))
      setReconfirmItem(null)
      setReconfirmNote('')
      toast('结论已重新确认，状态恢复为「仍有效」')
    } catch (e) {
      toast((e as Error).message)
    }
  }

  return (
    <section className="view">
      <div className="page" style={{ maxWidth: 980 }}>
        <header className="page-head">
          <div>
            <h1>审阅收件箱</h1>
            <p>集中处理待复核结论、高风险合并审批与逐文件 Diff 审阅。</p>
          </div>
          <div className="row wrap">
            {sessions.length > 0 && (
              <select
                className="select"
                style={{ minWidth: 200 }}
                value={sessionId}
                onChange={(e) => setSessionId(e.target.value)}
                aria-label="选择合作房间"
              >
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>{s.title}</option>
                ))}
              </select>
            )}
            {sessionId && (
              <Link className="btn btn-quiet sm" to={`/s/${sessionId}`}>进入房间</Link>
            )}
          </div>
        </header>

        <div className="row wrap" style={{ marginBottom: 14 }}>
          <div className="seg sm" role="tablist">
            <button role="tab" aria-selected={tab === 'conclusions'} aria-pressed={tab === 'conclusions'} onClick={() => setTab('conclusions')}>
              待复核结论 {staleList.length > 0 && <span className="q-badge">{staleList.length}</span>}
            </button>
            <button role="tab" aria-selected={tab === 'approvals'} aria-pressed={tab === 'approvals'} onClick={() => setTab('approvals')}>
              待审批 {pendingApprovals.length > 0 && <span className="q-badge">{pendingApprovals.length}</span>}
            </button>
            <button role="tab" aria-selected={tab === 'diff'} aria-pressed={tab === 'diff'} onClick={() => setTab('diff')}>
              Diff 与轻量编辑
            </button>
          </div>
          <span className="sp" />
          {tab === 'conclusions' && sessionId && (
            <button
              className="btn btn-pri sm"
              onClick={() => {
                setRcSha(activeWt?.tested_sha || testRuns[0]?.candidate_sha || 'a81d0e41')
                setRcTestId(activeWt?.last_run_id || testRuns[0]?.id || '')
                setNewOpen(true)
              }}
            >
              <Icon name="plus" size={12} />记录审阅结论
            </button>
          )}
        </div>

        {loading ? (
          <div className="col gap3"><div className="skeleton-card" /><div className="skeleton-card" /></div>
        ) : !sessionId ? (
          <div className="card empty-card">
            <b>还没有合作房间</b>
            <p className="faint">先去任务首页创建一个合作开发房间。</p>
            <Link className="btn btn-pri sm" to="/">去任务首页</Link>
          </div>
        ) : tab === 'conclusions' ? (
          <div className="col gap3">
            {staleList.length > 0 && (
              <div className="auth-alert warn">
                <Icon name="warn" size={15} />
                <span>
                  有 <b>{staleList.length} 条审阅结论</b>受新提交或接口变动影响，已自动标为「待复核」。请打开对应测试与 Diff 核对后重新确认。
                </span>
              </div>
            )}

            {[...staleList, ...validList].map((c) => {
              const isStale = c.status === 'needs_review'
              const lastReason = c.stale_reasons?.[c.stale_reasons.length - 1]
              const canReconfirm = user && (user.id === c.owner_id || user.id === curSession?.owner_id)
              return (
                <article key={c.id} className={`card tight ${isStale ? 'warnline' : 'okline'}`}>
                  <div className="row wrap">
                    <span className={`badge ${isStale ? 'b-warn' : 'b-ok'}`}>
                      {isStale ? '⚠ 待复核' : '✓ 仍有效'}
                    </span>
                    <span className="faint" style={{ fontSize: 12 }}>负责人：{c.owner_name}</span>
                    {c.test_case_id && <span className="badge mono">测试 #{c.test_case_id}</span>}
                    <span className="sp" />
                    <span className="mono faint" style={{ fontSize: 11.5 }}>
                      验证于 {isStale && lastReason ? (
                        <>
                          <s style={{ opacity: 0.6 }}>{shortSha(c.verified_sha)}</s> → <b style={{ color: 'var(--warn)' }}>{shortSha(lastReason.to_sha)}</b>
                        </>
                      ) : shortSha(c.verified_sha)}
                    </span>
                  </div>

                  <p style={{ fontSize: 14, fontWeight: 500, marginTop: 2 }}>{c.text}</p>

                  <div className="row wrap" style={{ fontSize: 11.5 }}>
                    {c.depends_files.map((f) => <span key={f} className="sha-pill mono">{f}</span>)}
                    {c.depends_apis.map((a) => <span key={a} className="intent-chip use mono">{a}</span>)}
                  </div>

                  {isStale && lastReason && (
                    <div className="vrec warn" style={{ marginTop: 4 }}>
                      <div style={{ fontSize: 12, color: 'var(--warn)', fontWeight: 600 }}>
                        变更范围：<code className="mono">{lastReason.diff_range}</code>
                      </div>
                      {lastReason.changed_files.length > 0 && (
                        <div className="faint" style={{ fontSize: 11.5 }}>命中改动文件：{lastReason.changed_files.join('、')}</div>
                      )}
                      {lastReason.matched_apis.length > 0 && (
                        <div className="faint" style={{ fontSize: 11.5 }}>
                          命中接口变更：{lastReason.matched_apis.map((m) => `${m.change} 影响 ${m.depends}`).join('；')}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="row wrap" style={{ marginTop: 4 }}>
                    <button className="btn btn-quiet sm" onClick={() => openTestForConclusion(c)}>
                      <Icon name="bolt" size={12} />打开对应测试
                    </button>
                    <button className="btn btn-quiet sm" onClick={() => openDiffForConclusion(c)}>
                      <Icon name="code" size={12} />查看变更 Diff
                    </button>
                    <span className="sp" />
                    {isStale && canReconfirm && (
                      <button
                        className="btn btn-pri sm"
                        onClick={() => {
                          setReconfirmItem(c)
                          setReconfirmSha(lastReason?.to_sha || activeWt?.tested_sha || c.verified_sha)
                        }}
                      >
                        <Icon name="check" size={12} />重新确认
                      </button>
                    )}
                  </div>
                </article>
              )
            })}

            {!conclusions.length && (
              <div className="card empty-card">
                <b>还没有审阅结论</b>
                <p className="faint">看完 Diff 后，把确认过的关键结论记下来，后续相关文件或接口变化时会自动标为「待复核」。</p>
              </div>
            )}
          </div>
        ) : tab === 'approvals' ? (
          <div className="col gap3">
            {staleList.length > 0 && (
              <div className="auth-alert warn">
                <Icon name="warn" size={15} />
                <span>当前房间有 {staleList.length} 条待复核结论，建议先复核后再批准合并。</span>
                <button className="btn btn-quiet sm" style={{ marginLeft: 'auto' }} onClick={() => setTab('conclusions')}>去复核</button>
              </div>
            )}
            {approvals.map((ap) => {
              const perm = canUserDecideApproval(user, curSession?.owner_id ?? '', [user?.id ?? ''], ap)
              return (
                <div key={ap.id} className="card tight">
                  <div className="row wrap">
                    <span className={`badge ${ap.risk === 'high' ? 'b-red' : 'b-warn'}`}>{ap.risk === 'high' ? '高风险' : '敏感'}</span>
                    <span className="badge">{KIND_LABEL[ap.kind] ?? ap.kind}</span>
                    {ap.run_id && <span className="badge b-ok mono">绑定 #{ap.run_id}</span>}
                    <span className="sp" />
                    <span className={`badge ${ap.status === 'pending' ? 'b-warn' : ap.status === 'rejected' ? 'b-red' : 'b-ok'}`}>
                      {ap.status === 'pending' ? '待处理' : ap.status === 'rejected' ? '已驳回' : '已批准'}
                    </span>
                  </div>
                  <b>{ap.title}</b>
                  {ap.command && <div className="approve-cmd mono">$ {ap.command}</div>}
                  <div className="row wrap">
                    <span className="faint" style={{ fontSize: 12 }}>{ap.agent_name} · {fmtDateTime(ap.created_at)}</span>
                    <span className="sp" />
                    {ap.status === 'pending' && perm.allowed && (
                      <button
                        className="btn btn-pri sm"
                        disabled={ap.kind === 'git_merge' && staleList.length > 0}
                        title={ap.kind === 'git_merge' && staleList.length > 0 ? `请先复核 ${staleList.length} 条待复核结论` : undefined}
                        onClick={() => setActiveApproval(ap)}
                      >
                        {ap.kind === 'git_merge' && staleList.length > 0
                          ? `批准合并（先复核 ${staleList.length} 条）`
                          : ap.run_id ? `去审批 · #${ap.run_id}` : '打开审批抽屉'}
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
            {!approvals.length && <div className="card empty-card"><b>当前房间暂无审批项</b></div>}
          </div>
        ) : (
          <div className="col gap3">
            <div className="row wrap">
              {worktrees.map((w) => (
                <button
                  key={w.id}
                  className={`btn sm ${activeWt?.id === w.id ? 'btn-pri' : 'btn-quiet'}`}
                  onClick={() => setActiveWtId(w.id)}
                >
                  <span className="mono">{w.worktree_branch}</span>
                </button>
              ))}
              <span className="sp" />
              {activeWt?.diff_preview && (
                <button
                  className="btn btn-quiet sm"
                  onClick={() => setEditorTarget({ filename: `${activeWt.worktree_branch}.patch`, content: activeWt.diff_preview || '' })}
                >
                  <Icon name="edit" size={12} />轻量单文件编辑
                </button>
              )}
            </div>

            {activeWt ? (
              <div className="card tight">
                <div className="row wrap">
                  <b className="mono">{activeWt.worktree_branch} ← {activeWt.base_branch}</b>
                  <span className="mono add-c">+{activeWt.additions}</span>
                  <span className="mono del-c">−{activeWt.deletions}</span>
                  <span className="faint" style={{ fontSize: 12 }}>· {activeWt.files_changed} 文件</span>
                </div>
                {activeWt.diff_preview ? (
                  <div className="diff-view responsive-diff">
                    {activeWt.diff_preview.split('\n').map((line, i) => (
                      <div key={i} className={`dln ${line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : line.startsWith('@@') ? 'hd' : ''}`}>
                        <span className="dln-no mono">{i + 1}</span>
                        <span className="dln-code mono">{line}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="faint">该工作副本暂无 Diff 预览。</p>
                )}
              </div>
            ) : (
              <div className="card empty-card"><b>暂无可审阅的工作副本</b></div>
            )}
          </div>
        )}
      </div>

      {/* 测试记录详情抽屉 */}
      {viewTest && (
        <div className="scrim sheet-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) setViewTest(null) }}>
          <div className="sheet sheet-drawer" role="dialog" aria-modal="true" aria-labelledby="tr-detail-title">
            <div className="sheet-handle" aria-hidden />
            <div className="sheet-head">
              <div>
                <h2 id="tr-detail-title">对应测试记录 #{viewTest.id}</h2>
                <small className="faint mono">{viewTest.recipe}</small>
              </div>
              <button className="icon-btn" onClick={() => setViewTest(null)} aria-label="关闭"><Icon name="x" /></button>
            </div>
            <div className="sheet-body col gap3">
              <div className="row wrap">
                <span className={`badge ${viewTest.verdict === 'passed' ? (viewTest.tested_without_suite ? 'b-warn' : 'b-ok') : 'b-red'}`}>
                  {viewTest.verdict === 'passed' ? (viewTest.tested_without_suite ? '未跑测试' : '通过') : viewTest.verdict === 'conflict' ? '冲突' : '失败'}
                </span>
                <span className="faint mono" style={{ fontSize: 12 }}>{fmtDateTime(viewTest.created_at)}</span>
              </div>
              <div className="card tight mono" style={{ fontSize: 12 }}>
                <div>target: {viewTest.target_ref} ({shortSha(viewTest.base_sha)})</div>
                <div>source: {viewTest.source_ref} ({shortSha(viewTest.head_sha)})</div>
                <div>candidate: {shortSha(viewTest.candidate_sha)}</div>
              </div>
              <pre className="repro-box mono">{viewTest.detail}</pre>
            </div>
            <div className="sheet-foot">
              <button className="btn btn-pri block" onClick={() => setViewTest(null)}>关闭</button>
            </div>
          </div>
        </div>
      )}

      {/* 记录新结论抽屉 */}
      {newOpen && (
        <div className="scrim sheet-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) setNewOpen(false) }}>
          <div className="sheet sheet-drawer" role="dialog" aria-modal="true" aria-labelledby="new-rc-title">
            <div className="sheet-handle" aria-hidden />
            <div className="sheet-head">
              <h2 id="new-rc-title">记录审阅结论</h2>
              <button className="icon-btn" onClick={() => setNewOpen(false)} aria-label="关闭"><Icon name="x" /></button>
            </div>
            <div className="sheet-body col gap3">
              <div className="field">
                <label htmlFor="rc-text">审阅结论描述</label>
                <textarea id="rc-text" className="input" rows={3} value={rcText} onChange={(e) => setRcText(e.target.value)} placeholder="例如：旧客户端调用 GET /api/orders 仍能正常解析" />
              </div>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="rc-sha">已验证提交 SHA</label>
                  <input id="rc-sha" className="input mono" value={rcSha} onChange={(e) => setRcSha(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="rc-tid">关联测试编号（可选）</label>
                  <input id="rc-tid" className="input mono" value={rcTestId} onChange={(e) => setRcTestId(e.target.value)} />
                </div>
              </div>
              <div className="field">
                <label htmlFor="rc-files">依赖文件（逗号或换行分隔）</label>
                <input id="rc-files" className="input mono" value={rcFiles} onChange={(e) => setRcFiles(e.target.value)} placeholder="auth.py, orders_api.py" />
              </div>
              <div className="field">
                <label htmlFor="rc-apis">依赖 OpenAPI 接口（每行一条，可选）</label>
                <textarea id="rc-apis" className="input mono" rows={2} value={rcApis} onChange={(e) => setRcApis(e.target.value)} placeholder="GET /api/orders#mode=detail" />
              </div>
            </div>
            <div className="sheet-foot">
              <button className="btn btn-quiet" onClick={() => setNewOpen(false)}>取消</button>
              <button className="btn btn-pri" onClick={submitNewConclusion}>保存结论</button>
            </div>
          </div>
        </div>
      )}

      {/* 重新确认抽屉 */}
      {reconfirmItem && (
        <div className="scrim sheet-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) setReconfirmItem(null) }}>
          <div className="sheet sheet-drawer" role="dialog" aria-modal="true" aria-labelledby="reconf-title">
            <div className="sheet-handle" aria-hidden />
            <div className="sheet-head">
              <h2 id="reconf-title">重新确认审阅结论</h2>
              <button className="icon-btn" onClick={() => setReconfirmItem(null)} aria-label="关闭"><Icon name="x" /></button>
            </div>
            <div className="sheet-body col gap3">
              <p className="muted">{reconfirmItem.text}</p>
              <div className="field">
                <label htmlFor="reconf-sha">重新验证的提交 SHA</label>
                <input id="reconf-sha" className="input mono" value={reconfirmSha} onChange={(e) => setReconfirmSha(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="reconf-note">复核备注（可选）</label>
                <input id="reconf-note" className="input" value={reconfirmNote} onChange={(e) => setReconfirmNote(e.target.value)} placeholder="例如：已核对最新 diff 与测试通过" />
              </div>
            </div>
            <div className="sheet-foot">
              <button className="btn btn-quiet" onClick={() => setReconfirmItem(null)}>取消</button>
              <button className="btn btn-pri" onClick={submitReconfirm}>确认有效</button>
            </div>
          </div>
        </div>
      )}

      {/* 审批抽屉 */}
      {activeApproval && (
        <ApprovalDrawer
          item={activeApproval}
          sessionId={sessionId}
          identity={canUserDecideApproval(user, curSession?.owner_id ?? '', [user?.id ?? ''], activeApproval).identity}
          canDecide={canUserDecideApproval(user, curSession?.owner_id ?? '', [user?.id ?? ''], activeApproval).allowed}
          onClose={() => setActiveApproval(null)}
          onUpdated={(updated) => setApprovals((prev) => prev.map((a) => (a.id === updated.id ? updated : a)))}
        />
      )}

      {/* 懒加载轻量单文件编辑器 */}
      {editorTarget && (
        <Suspense fallback={<div className="scrim"><div className="card" style={{ padding: 20 }}>正在加载轻量编辑器…</div></div>}>
          <LiteCodeEditor
            filename={editorTarget.filename}
            initialContent={editorTarget.content}
            onClose={() => setEditorTarget(null)}
            onSave={(_next, summary) => {
              toast(`已保存小改动：「${summary}」`)
            }}
          />
        </Suspense>
      )}
    </section>
  )
}
