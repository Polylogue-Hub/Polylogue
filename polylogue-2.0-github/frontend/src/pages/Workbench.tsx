import { USE_MOCK } from '../api'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { DEFAULT_POLICY, ws, type Agent, type ApprovalMode, type BranchStatus, type Session, type SessionFile, type SessionPolicy, type Task, type TaskBranch } from '../api'
import { MODALITY_NAME } from '../api/fileKinds'
import { v12 } from '../api/v12client'
import { AgentForm, HEALTH } from '../components/AgentForm'
import { ApprovalPanel, InlineApprovalCard } from '../components/ApprovalPanel'
import { Avatar } from '../components/Avatar'
import { FileList, FilePreview } from '../components/Files'
import { Icon } from '../components/Icon'
import { Lobby, TTL_CHOICES, ttlValue } from '../components/Lobby'
import { MemoryPanel } from '../components/MemoryPanel'
import { FLOW_NAME, TASK_STATUS, Thread, type Lookup } from '../components/Timeline'
import { fmtDateTime } from '../labels'
import { WorkComposer } from '../components/WorkComposer'
import { WorktreePanel } from '../components/WorktreePanel'
import { useSession } from '../state/session'
import { useToast } from '../state/toast'
import { useBench, useWorkspace } from '../state/workspace'

type DrawerTab = 'worktree' | 'memory' | 'approvals' | 'agents' | 'people'

const APPROVAL_LABEL: Record<ApprovalMode, string> = {
  every_command: '全部审批',
  risky_and_push: '危险命令+Push',
  none: '无需登记',
}

export function WorkbenchPage() {
  const { id = '' } = useParams()
  return <Workbench key={id} id={id} />
}

function Workbench({ id }: { id: string }) {
  const b = useBench(id)
  const { user } = useSession()
  const { agents: myAgents, refreshAgents } = useWorkspace()
  const toast = useToast()

  const [tab, setTab] = useState<DrawerTab>('worktree')
  const [leftOpen, setLeftOpen] = useState(() => window.innerWidth > 1024)
  const [rightOpen, setRightOpen] = useState(() => window.innerWidth > 1180)
  const toggleLeft = () => setLeftOpen((v) => {
    const next = !v
    if (next && window.innerWidth <= 1024) setRightOpen(false)
    return next
  })
  const toggleRight = () => setRightOpen((v) => {
    const next = !v
    if (next && window.innerWidth <= 1024) setLeftOpen(false)
    return next
  })
  const [attached, setAttached] = useState<string[]>([])
  const [preview, setPreview] = useState<string | null>(null)
  const [relay, setRelay] = useState<Task | null>(null)
  const [editing, setEditing] = useState<Agent | 'new' | null>(null)
  const [adding, setAdding] = useState(false)
  const [newBranchOpen, setNewBranchOpen] = useState(false)
  const [branchTitle, setBranchTitle] = useState('')
  const [branchSlug, setBranchSlug] = useState('')
  const [invite, setInvite] = useState<{ code: string; link: string; expires_at: string | null } | null>(null)
  const [inviteTtl, setInviteTtl] = useState('1')
  const stageRef = useRef<HTMLDivElement>(null)
  const stick = useRef(true)

  const s = b.session
  const myId = user?.id ?? ''

  useEffect(() => {
    if (!USE_MOCK || b.conn.status !== 'open') return
    const apply = b.apply
    let active = true
    Promise.all([v12.branches(id), v12.worktrees(id), v12.approvals(id)]).then(([branches, worktrees, approvals]) => {
      if (!active) return
      apply({ type: 'branches', ...branches })
      worktrees.forEach((worktree) => apply({ type: 'worktree', worktree }))
      approvals.forEach((approval) => apply({ type: 'approval', approval }))
    }).catch(() => {})
    return () => { active = false }
  }, [id, b.apply, b.conn.status])

  const onScroll = () => { const el = stageRef.current; if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140 }
  useLayoutEffect(() => { const el = stageRef.current; if (el && stick.current) el.scrollTop = el.scrollHeight }, [b.posts, b.tasks, b.approvals])

  const { taskById, tasksByPost, dependentTasks } = useMemo(() => {
    const taskById = new Map(b.tasks.map((task) => [task.id, task]))
    const tasksByPost = new Map<string, Task[]>()
    const dependentTasks = new Map<string, Task[]>()
    for (const task of b.tasks) {
      const entries = tasksByPost.get(task.post_id) ?? []
      entries.push(task)
      tasksByPost.set(task.post_id, entries)
      for (const dependency of task.depends_on) {
        if (taskById.get(dependency)?.post_id === task.post_id) continue
        const next = dependentTasks.get(dependency) ?? []
        next.push(task)
        dependentTasks.set(dependency, next)
      }
    }
    return { taskById, tasksByPost, dependentTasks }
  }, [b.tasks])
  const look: Lookup = useMemo(() => {
    const files = new Map(b.files.map((file) => [file.id, file]))
    return {
      agent: (aid) => s?.agents.find((agent) => agent.agent_id === aid),
      file: (fid) => files.get(fid),
      task: (tid) => taskById.get(tid),
      person: (uid) => s?.members.find((member) => member.user_id === uid) ?? (uid === user?.id && user ? user : undefined),
    }
  }, [s, b.files, taskById, user])

  const jump = useCallback((tid: string) => {
    const el = document.getElementById(`task-${tid}`)
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash')
  }, [])

  if (b.conn.status === 'closed' && !s) return <div className="center-fill"><div>{b.conn.reason ?? '合作房间不存在'} · <Link to="/">回到大厅</Link></div></div>
  if (!s) return <div className="center-fill">正在进入合作工作台…</div>

  const applySession = (next: Session) => b.apply({ type: 'session', session: next })
  if (s.phase === 'lobby' && s.lobby) return <Lobby session={s} myId={myId} onSession={applySession} />

  const isOwner = s.owner_id === myId
  const policy: SessionPolicy = s.policy ?? DEFAULT_POLICY
  const approvalMode: ApprovalMode = s.approval_mode ?? policy.approval_mode ?? 'risky_and_push'
  const activeBranchId = s.active_branch_id ?? b.branches[0]?.id ?? null
  const activeBranch = b.branches.find((x) => x.id === activeBranchId) ?? null
  const pendingApprovals = b.approvals.filter((a) => a.status === 'pending')
  const running = b.tasks.filter((t) => t.status === 'running')
  const available = myAgents.filter((a) => !s.agents.some((x) => x.agent_id === a.id))

  const visiblePosts = activeBranchId && b.branches.length > 1
    ? b.posts.filter((p) => !p.branch_id || p.branch_id === activeBranchId)
    : b.posts

  const cost = s.cost_cny ?? 0
  const budget = s.budget_cny
  const costPct = budget && budget > 0 ? Math.min(100, Math.round((cost / budget) * 100)) : 0
  const onlineCount = s.members.filter((m) => m.online).length

  const togglePolicy = async (patch: Partial<SessionPolicy>) => {
    if (!isOwner) return toast('只有房主可以修改协作规则')
    try { applySession(await v12.setPolicy(s.id, patch)) } catch (e) { toast((e as Error).message) }
  }

  const switchBranch = async (br: TaskBranch) => {
    try {
      await v12.createBranch(s.id, { branch_id: br.id, switch: true })
      if (USE_MOCK) b.apply({ type: 'branches', active_branch_id: br.id, branches: b.branches })
      toast(`已切换到任务分支：${br.title}`)
    } catch (e) { toast((e as Error).message) }
  }

  const createBranch = async () => {
    if (!branchTitle.trim()) return toast('请填写任务分支标题')
    try {
      const created = await v12.createBranch(s.id, {
        title: branchTitle.trim(),
        branch_name: branchSlug.trim() || undefined,
        base_branch: s.base_branch || 'main',
        switch: true,
      })
      if (USE_MOCK) b.apply({ type: 'branches', active_branch_id: created.id, branches: [created, ...b.branches] })
      setBranchTitle(''); setBranchSlug(''); setNewBranchOpen(false)
      toast(`已新建分支 ${created.branch_name}`)
    } catch (e) { toast((e as Error).message) }
  }

  const setBranchStatus = async (br: TaskBranch, status: BranchStatus) => {
    try {
      const updated = await v12.updateBranch(s.id, br.id, { status })
      if (USE_MOCK) b.apply({ type: 'branches', active_branch_id: activeBranchId, branches: b.branches.map((x) => (x.id === br.id ? updated : x)) })
      toast(`分支状态已更新为 ${status === 'merged' ? '已合并' : status === 'review' ? '待评审' : '进行中'}`)
    } catch (e) { toast((e as Error).message) }
  }

  const pinMemoryFromTask = async (t: Task) => {
    const snippet = t.content.replace(/\s+/g, ' ').trim().slice(0, 220)
    if (!snippet) return
    try {
      await v12.addMemory(s.id, { content: snippet, kind: 'decision', scope: t.private ? 'user' : 'session', confirmed: true })
      toast(t.private ? '已写入个人记忆' : '已写入房间共享记忆')
    } catch (e) { toast((e as Error).message) }
  }

  const cancel = async (t: Task) => { try { await ws.cancelTask(s.id, t.id); toast('已取消') } catch (e) { toast((e as Error).message) } }
  const retry = async (t: Task) => { try { await ws.retryTask(s.id, t.id); toast(`${look.agent(t.agent_id)?.name} 重新开始`) } catch (e) { toast((e as Error).message) } }
  const openFile = (f: SessionFile) => setPreview(f.id)
  const settingsOf = (aid: string) => { const a = myAgents.find((x) => x.id === aid); if (a) setEditing(a) }
  const setState = async (aid: string, state: 'active' | 'paused') => { try { await ws.setSessionAgent(s.id, aid, state) } catch (e) { toast((e as Error).message) } }
  const removeAgent = async (aid: string) => {
    const name = look.agent(aid)?.name
    if (!confirm(`把 ${name} 移出本房间？`)) return
    try { await ws.removeSessionAgent(s.id, aid); toast(`${name} 已移出`) } catch (e) { toast((e as Error).message) }
  }
  const addAgent = async (aid: string) => {
    try { await ws.addSessionAgent(s.id, aid); setAdding(false); toast('已加入房间') } catch (e) { toast((e as Error).message) }
  }
  const makeInvite = async (ttl = inviteTtl) => {
    try {
      const inv = await v12.createSessionInvite(s.id, ttlValue(ttl))
      const link = new URL(import.meta.env.BASE_URL, window.location.origin)
      link.searchParams.set('join', inv.code)
      setInvite({ code: inv.code, link: link.href, expires_at: inv.expires_at })
      navigator.clipboard?.writeText(inv.code).catch(() => {})
    } catch (e) { toast((e as Error).message) }
  }
  const kick = async (uid: string, name: string) => {
    if (!confirm(`把 ${name} 移出房间？其带入的 Agent 也会移出。`)) return
    try { await ws.removeMember(s.id, uid); toast(`${name} 已移出`) } catch (e) { toast((e as Error).message) }
  }

  const pf = preview ? b.files.find((f) => f.id === preview) : null
  const roomLike = {
    id: s.id, title: s.title, mode: 'round' as const, status: 'idle' as const, last_preview: '',
    updated_at: s.updated_at, cost_cny: cost, budget_cny: budget ?? 0, created_by: s.owner_id, topic: '', rounds: 1,
    seats: s.members.map((m) => ({ id: m.user_id, kind: 'human' as const, name: m.name, short: m.short, color: m.color, duty: null, role: null })),
  }

  const groupedBranches = {
    active: b.branches.filter((x) => x.status === 'active'),
    review: b.branches.filter((x) => x.status === 'review'),
    merged: b.branches.filter((x) => x.status === 'merged'),
  }

  return (
    <div className="wb-shell">
      {/* 顶栏：房间 / 仓库 / 在线成员 / 节点 / 邀请 */}
      <header className="wb-topbar">
        <Link className="icon-btn sm" to="/" aria-label="返回大厅"><Icon name="back" size={16} /></Link>
        <div className="wb-room-meta">
          <div className="row" style={{ gap: 6 }}>
            <b className="wb-title">{s.title}</b>
            <span className="badge b-ok"><span className="dot d-ok" />{running.length ? `协作中 · ${running.length} 执行` : '协作中'}</span>
          </div>
          <div className="row faint" style={{ fontSize: 11, gap: 6 }}>
            <span className="branch-pill mono"><Icon name="branch" size={11} />{s.repo_name || '未绑定仓库'}</span>
            <span className="mono">base: {s.base_branch || 'main'}</span>
          </div>
        </div>

        <span className="sp" />

        <div className="avs" title="房间成员">
          {s.members.map((m) => (
            <span key={m.user_id} className="av-wrap" title={`${m.name}${m.role === 'owner' ? '（房主）' : ''} · ${m.online ? '在线' : '离线'}`}>
              <Avatar name={m.name} short={m.short} color={m.color} kind="human" size="sm" />
              <i className={`av-st ${m.online ? 'on' : ''}`} />
            </span>
          ))}
        </div>

        <button className="badge clickable" onClick={() => { setTab('approvals'); setRightOpen(true) }} title="查看联通节点与审批队列">
          <Icon name="monitor" size={11} />成员 {onlineCount}/{s.members.length}
        </button>

        {isOwner && (
          <button className="btn btn-quiet sm" onClick={() => makeInvite()}>
            <Icon name="plus" size={12} /><span className="hide-s">邀请</span>
          </button>
        )}

        <button className="icon-btn sm" aria-pressed={leftOpen} onClick={toggleLeft} title="切换左侧分支/文件栏">
          <Icon name="branch" size={15} />
        </button>
        <button className="icon-btn sm" aria-pressed={rightOpen} onClick={toggleRight} title="切换右侧抽屉">
          <Icon name="panel" size={15} />
        </button>
      </header>

      {/* 规则与实时费用栏 */}
      <div className="wb-rulebar">
        <button className="rule-chip" disabled={!isOwner} onClick={() => togglePolicy({ agents_open: !policy.agents_open })}>
          <span className={`sw ${policy.agents_open ? 'on' : ''}`} />开放调用
        </button>
        <button className="rule-chip" disabled={!isOwner} onClick={() => togglePolicy({ agent_to_agent: !policy.agent_to_agent })}>
          <span className={`sw ${policy.agent_to_agent ? 'on' : ''}`} />Agent 自动委托
        </button>
        <button className="rule-chip" disabled={!isOwner} onClick={() => togglePolicy({ memory_auto: !(policy.memory_auto ?? true) })}>
          <span className={`sw ${policy.memory_auto !== false ? 'on' : ''}`} />记忆自动提炼
        </button>
        <span className="rule-chip hide-s">
          <Icon name="shield" size={12} style={{ color: 'var(--warn)' }} />
          审批：<b style={{ color: 'var(--warn)' }}>{APPROVAL_LABEL[approvalMode]}</b>
        </span>
        <span className="sp" />
        <div className={`cost-meter-bar mono ${s.budget_exceeded ? 'bad' : s.budget_warning ? 'warn' : ''}`} title="本场实时花费与预算">
          <span className="faint">本场</span>
          <b>¥{cost.toFixed(2)}</b>
          {budget != null && (
            <>
              <span className="meter"><i style={{ width: `${costPct}%` }} /></span>
              <span className="faint">/¥{budget.toFixed(0)}</span>
            </>
          )}
        </div>
      </div>

      {b.conn.status === 'reconnecting' && <div className="conn-banner">连接断开，正在重连…已完成的结果不会丢失</div>}

      {/* 三栏协作主体 */}
      <div className={`wb-grid ${leftOpen ? '' : 'no-left'} ${rightOpen ? '' : 'no-right'}`}>
        {(leftOpen || rightOpen) && (
          <div className="wb-scrim" onClick={() => { setLeftOpen(false); setRightOpen(false) }} />
        )}
        {/* 左栏：任务分支 + 共享文件 */}
        {leftOpen && (
          <aside className="wb-left">
            <div className="wb-left-sec">
              <div className="dpane-head">
                <span className="sec-t" style={{ margin: 0 }}>任务分支</span>
                <div className="row" style={{ gap: 4 }}>
                  <button className="icon-btn xs" title="新建任务分支" onClick={() => setNewBranchOpen((v) => !v)}><Icon name="plus" size={13} /></button>
                  <button className="icon-btn xs show-m" title="关闭面板" onClick={() => setLeftOpen(false)}><Icon name="x" size={13} /></button>
                </div>
              </div>

              {newBranchOpen && (
                <div className="wt-add" style={{ marginBottom: 8 }}>
                  <input className="input sm" value={branchTitle} placeholder="任务标题，如：退款幂等" onChange={(e) => setBranchTitle(e.target.value)} />
                  <input className="input sm mono" value={branchSlug} placeholder="feat/refund-idem（可选）" onChange={(e) => setBranchSlug(e.target.value)} />
                  <div className="row">
                    <button className="btn btn-pri sm" onClick={createBranch}>创建</button>
                    <button className="btn btn-quiet sm" onClick={() => setNewBranchOpen(false)}>取消</button>
                  </div>
                </div>
              )}

              {([['active', '进行中', 'var(--pri)'], ['review', '待评审', 'var(--warn)'], ['merged', '已合并', 'var(--ok)']] as const).map(([key, label, dotColor]) => (
                groupedBranches[key].length > 0 && (
                  <div key={key} className="branch-group">
                    <div className="grp-h"><span>{label}</span><span>{groupedBranches[key].length}</span></div>
                    {groupedBranches[key].map((br) => (
                      <button key={br.id} className={`titem ${br.id === activeBranchId ? 'on' : ''} ${key === 'merged' ? 'merged' : ''}`}
                        onClick={() => switchBranch(br)}>
                        <span className="dot" style={{ background: dotColor, marginTop: 5 }} />
                        <span className="titem-body">
                          <div className="nm">{br.title}</div>
                          <div className="meta mono">{br.branch_name}</div>
                        </span>
                      </button>
                    ))}
                  </div>
                )
              ))}
              {!b.branches.length && <p className="side-empty">点右上角 ＋ 创建第一个任务分支。</p>}
            </div>

            <div className="wb-left-sec files-sec">
              <div className="sec-t">共享文件 / 附件 ({b.files.length})</div>
              <FileList files={b.files} team myId={myId} selected={attached} onOpen={openFile}
                onToggle={(fid) => setAttached((current) => current.includes(fid) ? current.filter((x) => x !== fid) : [...current, fid])} />
            </div>
          </aside>
        )}

        {/* 中栏：分支头 + 流水线进度 + 协同时间线 + 底部发言框 */}
        <main className="wb-center">
          <div className="wb-thead">
            <b>{activeBranch?.title || s.title}</b>
            {activeBranch && <span className="branch-pill mono">{activeBranch.branch_name}</span>}
            <span className="badge b-pri">{FLOW_NAME[s.flow]}</span>
            <div className="pipe-steps hide-s">
              <span className={`pstep ${visiblePosts.length ? 'done' : ''}`}>规划</span>
              <span className="arrow">→</span>
              <span className={`pstep ${running.length ? 'act' : visiblePosts.length ? 'done' : ''}`}>编码</span>
              <span className="arrow">→</span>
              <span className={`pstep ${activeBranch?.status === 'merged' ? 'done' : activeBranch?.status === 'review' ? 'act' : ''}`}>审查</span>
            </div>
            <span className="sp" />
            {activeBranch && activeBranch.status !== 'merged' && (
              <div className="row">
                {activeBranch.status === 'active' && (
                  <button className="btn btn-quiet sm" onClick={() => setBranchStatus(activeBranch, 'review')}>提交评审</button>
                )}
                {isOwner && (
                  <button className="btn btn-ok sm" onClick={() => setBranchStatus(activeBranch, 'merged')}>标记已合并</button>
                )}
              </div>
            )}
          </div>

          <div className="stage" ref={stageRef} onScroll={onScroll}>
            <div className="stage-inner wide">
              {pendingApprovals.map((ap) => (
                <InlineApprovalCard
                  key={ap.id}
                  item={ap}
                  sessionId={s.id}
                  canDecide={isOwner || ap.owner_id === myId}
                  onUpdated={(updated) => b.apply({ type: 'approval', approval: updated })}
                />
              ))}

              {!visiblePosts.length ? (
                <div className="bench-empty">
                  <h3>协作工作台已就绪</h3>
                  <p>使用下方发言框 <b>@ 提及成员或 Agent</b>，选择「流水线 / 交叉验证 / 自由协作」推进当前任务分支。所有 Agent 输出都会标注节点归属与扣费方。</p>
                  <div className="empty-steps">
                    <span><Icon name="branch" size={14} />登记 Worktree 评审状态</span>
                    <span><Icon name="shield" size={14} />提交高危命令与 Push 审批</span>
                    <span><Icon name="memory" size={14} />共识沉淀到共享记忆并导出 POLYLOGUE.md</span>
                  </div>
                </div>
              ) : (
                visiblePosts.map((p) => (
                  <Thread
                    key={p.id}
                    post={p}
                    tasks={tasksByPost.get(p.id) ?? []}
                    dependentTasks={dependentTasks}
                    session={s}
                    myId={myId}
                    look={look}
                    onCancel={cancel}
                    onRetry={retry}
                    onRelay={(t) => { setRelay(t); stick.current = true }}
                    onJump={jump}
                    onOpenFile={openFile}
                    onPinMemory={pinMemoryFromTask}
                    onAgentSettings={settingsOf}
                  />
                ))
              )}

              {b.events.slice(-3).map((ev) => (
                <div key={ev.id} className="room-event-pill">
                  <Icon name="bolt" size={11} />
                  <span>{ev.summary}</span>
                  <span className="faint mono">{fmtDateTime(ev.created_at)}</span>
                </div>
              ))}
            </div>
          </div>

          <WorkComposer
            sessionId={s.id}
            branchId={activeBranchId}
            agents={s.agents}
            files={b.files}
            team
            disabled={b.conn.status === 'closed'}
            budgetExceeded={s.budget_exceeded}
            autoReply={s.policy?.auto_reply}
            attached={attached}
            setAttached={setAttached}
            relay={relay}
            relayAgentName={relay ? look.agent(relay.agent_id)?.name : undefined}
            onClearRelay={() => setRelay(null)}
            onSent={() => { stick.current = true }}
          />
        </main>

        {/* 右侧协作抽屉：Worktree / 共享记忆 / 审批与节点 / Agent / 成员 */}
        {rightOpen && (
          <aside className="wb-right" aria-label="协作抽屉">
            <div className="dtabs" role="tablist">
              <button className={`dtab ${tab === 'worktree' ? 'on' : ''}`} onClick={() => setTab('worktree')}>Worktree</button>
              <button className={`dtab ${tab === 'memory' ? 'on' : ''}`} onClick={() => setTab('memory')}>记忆</button>
              <button className={`dtab ${tab === 'approvals' ? 'on' : ''}`} onClick={() => setTab('approvals')}>
                审批{pendingApprovals.length > 0 && <span className="q-badge">{pendingApprovals.length}</span>}
              </button>
              <button className={`dtab ${tab === 'agents' ? 'on' : ''}`} onClick={() => setTab('agents')}>Agent</button>
              <button className={`dtab ${tab === 'people' ? 'on' : ''}`} onClick={() => setTab('people')}>成员</button>
              <button className="icon-btn xs show-m" style={{ marginLeft: 'auto', flexShrink: 0 }} title="关闭抽屉" onClick={() => setRightOpen(false)}><Icon name="x" size={13} /></button>
            </div>

            <div className="wb-right-body">
              {tab === 'worktree' && (
                <WorktreePanel
                  sessionId={s.id}
                  baseBranch={s.base_branch || 'main'}
                  worktrees={b.worktrees}
                  agents={s.agents}
                  myId={myId}
                  isOwner={isOwner}
                  onUpdated={(wt) => b.apply({ type: 'worktree', worktree: wt })}
                />
              )}

              {tab === 'memory' && <MemoryPanel sessionId={s.id} pushed={b.memory} />}

              {tab === 'approvals' && (
                <ApprovalPanel
                  sessionId={s.id}
                  approvals={b.approvals}
                  roomLike={roomLike}
                  user={user}
                  onUpdated={(ap) => b.apply({ type: 'approval', approval: ap })}
                />
              )}

              {tab === 'agents' && (
                <div className="dpane-col">
                  <div className="dpane-head">
                    <span className="sec-t" style={{ margin: 0 }}>房间 Agent ({s.agents.length})</span>
                    <button className="btn btn-quiet sm" onClick={() => setAdding((v) => !v)}><Icon name="plus" size={11} />加入</button>
                  </div>
                  {s.agents.map((a) => {
                    const h = HEALTH[a.health]
                    const busy = b.tasks.filter((x) => x.agent_id === a.agent_id && ['running', 'queued', 'waiting'].includes(x.status))
                    return (
                      <div key={a.agent_id} className={`wt-card ${a.state === 'paused' ? 'paused' : ''}`}>
                        <div className="row">
                          <Avatar name={a.name} short={a.short} color={a.color} kind="ai" size="sm" />
                          <div className="grow" style={{ minWidth: 0 }}>
                            <b style={{ fontSize: 12.5 }}>{a.name}</b>
                            <div className="faint" style={{ fontSize: 10.5 }}>{a.owner_name} · 扣 {a.owner_name} 额度</div>
                          </div>
                          <button className="toggle sm" role="switch" aria-checked={a.state === 'active'}
                            disabled={!a.mine && !isOwner} onClick={() => setState(a.agent_id, a.state === 'active' ? 'paused' : 'active')} />
                        </div>
                        <div className="row" style={{ fontSize: 11 }}>
                          <span className={`health ${h.tone}`}><i />{h.label}</span>
                          <span className="faint">{a.state === 'paused' ? '已暂停' : busy.length ? TASK_STATUS[busy[0].status].label : '空闲'}</span>
                          {a.capabilities && <span className="faint" style={{ marginLeft: 'auto' }}>{a.capabilities.input.map((m) => MODALITY_NAME[m]).join('/')}</span>}
                        </div>
                        <div className="row">
                          {a.mine && <button className="btn btn-quiet sm" onClick={() => settingsOf(a.agent_id)}>设置</button>}
                          {(a.mine || isOwner) && <button className="btn btn-quiet sm" onClick={() => removeAgent(a.agent_id)}>移出</button>}
                        </div>
                      </div>
                    )
                  })}
                  {adding && (
                    <div className="wt-add">
                      <span className="faint" style={{ fontSize: 11 }}>把我的 Agent 加入当前房间</span>
                      {available.map((a) => (
                        <button key={a.id} className="add-row" onClick={() => addAgent(a.id)}>
                          <Avatar name={a.name} short={a.short} color={a.color} kind="ai" size="sm" />
                          <span className="grow">{a.name}</span>
                          <small className="mono faint">{a.model}</small>
                        </button>
                      ))}
                      {!available.length && <span className="faint" style={{ fontSize: 11 }}>你的所有 Agent 都已在本房间。</span>}
                      <button className="btn btn-pri sm" onClick={() => setEditing('new')}><Icon name="plus" size={11} />新建 Agent</button>
                    </div>
                  )}
                </div>
              )}

              {tab === 'people' && (
                <div className="dpane-col">
                  <div className="dpane-head">
                    <span className="sec-t" style={{ margin: 0 }}>房间成员 ({s.members.length})</span>
                    {isOwner && <button className="btn btn-pri sm" onClick={() => makeInvite()}><Icon name="plus" size={11} />邀请</button>}
                  </div>
                  {s.members.map((m) => (
                    <div key={m.user_id} className="wt-card">
                      <div className="row">
                        <span className="pres-av">
                          <Avatar name={m.name} short={m.short} color={m.color} kind="human" size="sm" />
                          <i className={m.online ? 'on' : ''} />
                        </span>
                        <div className="grow">
                          <b style={{ fontSize: 12.5 }}>{m.user_id === myId ? `${m.name}（我）` : m.name}</b>
                          <div className="faint" style={{ fontSize: 11 }}>
                            {m.role === 'owner' ? '房主' : '成员'} · {m.online ? '在线' : '离线'} · {s.agents.filter((a) => a.owner_id === m.user_id).length} Agent
                          </div>
                        </div>
                        {isOwner && m.user_id !== myId && <button className="btn btn-quiet sm" onClick={() => kick(m.user_id, m.name)}>移出</button>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      {pf && (
        <FilePreview f={pf} sessionId={s.id} team mine={pf.uploader_id === myId} agents={s.agents}
          onClose={() => setPreview(null)} onAttach={(fid) => setAttached((current) => current.includes(fid) ? current : [...current, fid])} />
      )}
      {editing && (
        <AgentForm agent={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)}
          onSaved={async (a) => { await refreshAgents(); if (editing === 'new') await addAgent(a.id) }} />
      )}
      {invite && (
        <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) setInvite(null) }}>
          <div className="sheet invite-sheet" role="dialog" aria-modal="true" aria-labelledby="inv-title">
            <div className="sheet-head"><h2 id="inv-title">邀请成员加入协作</h2><button className="icon-btn" onClick={() => setInvite(null)} aria-label="关闭"><Icon name="x" /></button></div>
            <div className="sheet-body">
              <p className="muted">将 6 位邀请码发送给队友。他在大厅点「邀请码加入」即可带着自己的 Agent 进入房间。</p>
              <div className="invite-big mono">{invite.code}</div>
              <div className="invite-link">
                <span className="mono">{invite.link}</span>
                <button className="btn btn-quiet sm" onClick={() => { navigator.clipboard?.writeText(invite.link).catch(() => {}); toast('链接已复制') }}>
                  <Icon name="link" size={12} />复制链接
                </button>
              </div>
              <div className="invite-ttl">
                <span>有效期</span>
                <div className="seg sm" role="group">
                  {TTL_CHOICES.map(([v, l]) => <button key={v} aria-pressed={inviteTtl === v} onClick={() => { setInviteTtl(v); makeInvite(v) }}>{l}</button>)}
                </div>
              </div>
            </div>
            <div className="sheet-foot">
              <span className="faint" style={{ fontSize: 12 }}>邀请码已自动复制</span>
              <button className="btn btn-pri" onClick={() => setInvite(null)}>完成</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export { FLOW_NAME }
