import { AgentRunPanel } from '../components/AgentRunPanel'
import { RunnerAgents } from '../components/RunnerAgents'
import { RunCard } from '../components/RunCard'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  DEFAULT_POLICY,
  runnerApi,
  USE_MOCK,
  ws,
  type Agent,
  type AgentRun,
  type ApprovalMode,
  type BranchStatus,
  type Session,
  type SessionFile,
  type SessionPolicy,
  type Task,
  type TaskBranch,
  type WorktreeItem,
} from '../api'
import { MODALITY_NAME } from '../api/fileKinds'
import { v12 } from '../api/v12client'
import { AgentForm, HEALTH } from '../components/AgentForm'
import { ApprovalPanel, canUserDecideApproval, InlineApprovalCard } from '../components/ApprovalPanel'
import { Avatar } from '../components/Avatar'
import { FileList, FilePreview } from '../components/Files'
import { Icon } from '../components/Icon'
import { Lobby, TTL_CHOICES, ttlValue } from '../components/Lobby'
import { MemoryPanel } from '../components/MemoryPanel'
import { PrivateVerifyPanel } from '../components/PrivateVerifyPanel'
import { FLOW_NAME, TASK_STATUS, Thread, type Lookup } from '../components/Timeline'
import { WorkComposer } from '../components/WorkComposer'
import { WorktreePanel } from '../components/WorktreePanel'
import { fmtDateTime } from '../labels'
import { useOutbox } from '../state/outbox'
import { useSession } from '../state/session'
import { useToast } from '../state/toast'
import { useBench, useWorkspace } from '../state/workspace'

type DrawerTab = 'runs' | 'worktree' | 'verify' | 'memory' | 'approvals' | 'agents' | 'people'

const APPROVAL_LABEL: Record<ApprovalMode, string> = {
  every_command: '全部审批',
  risky_and_push: '危险+Push',
  none: '自动放行',
}

export function WorkbenchPage() {
  const { id = '' } = useParams()
  return <Workbench key={id} id={id} />
}

function Workbench({ id }: { id: string }) {
  const b = useBench(id)
  const { apply } = b
  const refreshRunnerAgents = useCallback(async () => {
    const runner_agents = await runnerApi.agents(id)
    apply({ type: 'runner_agents', runner_agents })
    return runner_agents
  }, [id, apply])
  const { user, subscribeUserEvents } = useSession()
  const { agents: myAgents, refreshAgents } = useWorkspace()
  const outbox = useOutbox(id, user?.id ?? '')
  const toast = useToast()

  const [tab, setTab] = useState<DrawerTab>('worktree')
  const [leftOpen, setLeftOpen] = useState(() => window.innerWidth > 1024)
  const [rightOpen, setRightOpen] = useState(() => window.innerWidth > 1180)
  const [pvPrefill, setPvPrefill] = useState<WorktreeItem | null>(null)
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
  const [continuedRun, setContinuedRun] = useState<{ run: AgentRun } | null>(null)
  const [focusRun, setFocusRun] = useState<{ id: string } | null>(null)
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

  // 订阅账号级 WebSocket 的 approval_synced，确保跨设备处理后本房间卡片立即消失
  useEffect(() => {
    return subscribeUserEvents((ev) => {
      if (ev.type === 'approval_synced' && ev.session_id === id) {
        b.apply(ev)
      }
    })
  }, [id, subscribeUserEvents, b.apply])

  const onScroll = () => { const el = stageRef.current; if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140 }
  useLayoutEffect(() => { const el = stageRef.current; if (el && stick.current) el.scrollTop = el.scrollHeight }, [b.posts, b.agentRuns, b.tasks, b.approvals, outbox.items.length])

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
  const roomMemberIds = s.members.map((m) => m.user_id)

  const visiblePosts = activeBranchId && b.branches.length > 1
    ? b.posts.filter((p) => !p.branch_id || p.branch_id === activeBranchId)
    : b.posts
  const timeline = [
    ...visiblePosts.map(post => ({ kind: 'post' as const, at: post.created_at, post })),
    ...b.agentRuns.map(run => ({ kind: 'run' as const, at: run.created_at, run })),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const runnerAgents = b.runnerAgents.filter(a => roomMemberIds.includes(a.owner_id))

  const cost = s.cost_cny ?? 0
  const budget = s.budget_cny
  const costPct = budget && budget > 0 ? Math.min(100, Math.round((cost / budget) * 100)) : 0
  const onlineCount = s.members.filter((m) => m.online).length

  // 4 段流程进度（计划 -> 实现 -> 验证 -> 合并）
  const stageIdx = activeBranch?.status === 'merged' ? 4
    : activeBranch?.status === 'review' ? 3
      : running.length > 0 || visiblePosts.length > 0 ? 2 : 1
  const stageNames = ['计划', '实现', '验证', '合并']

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
      {/* 顶栏 */}
      <header className="wb-topbar">
        <Link className="icon-btn sm wb-nav-btn" to="/" aria-label="返回任务首页"><Icon name="back" size={16} /></Link>
        <div className="wb-room-meta">
          <div className="wb-title-row">
            <b className="wb-title">{s.title}</b>
            <span className="badge b-ok wb-live-badge"><span className="dot d-ok" />{running.length ? `${running.length} 执行` : '协作中'}</span>
          </div>
          <div className="wb-repo-row faint">
            <span className="branch-pill mono ellipsis"><Icon name="branch" size={11} />{s.repo_name || '未绑定仓库'}</span>
            <span className="mono wb-base-branch">{s.base_branch || 'main'}</span>
          </div>
        </div>

        <span className="sp wb-top-sp" />

        <div className="avs" title="房间成员">
          {s.members.map((m) => (
            <span key={m.user_id} className="av-wrap" title={`${m.name}${m.role === 'owner' ? '（房主）' : ''} · ${m.online ? '在线' : '离线'}`}>
              <Avatar name={m.name} short={m.short} color={m.color} kind="human" size="sm" />
              <i className={`av-st ${m.online ? 'on' : ''}`} />
            </span>
          ))}
        </div>

        <div className="wb-top-acts">
          <button className="badge clickable wb-approve-pill" onClick={() => { setTab('approvals'); setRightOpen(true) }} title="查看审批与联通节点">
            <Icon name="shield" size={11} />{pendingApprovals.length > 0 ? `${pendingApprovals.length} 待批` : `${onlineCount}/${s.members.length} 人`}
          </button>

          {isOwner && (
            <button className="btn btn-quiet sm wb-invite-btn" onClick={() => makeInvite()} aria-label="邀请成员" title="邀请成员">
              <Icon name="plus" size={12} /><span className="wb-invite-lbl">邀请</span>
            </button>
          )}

          <button className="icon-btn sm wb-nav-btn" aria-pressed={leftOpen} onClick={toggleLeft} aria-label="切换分支与文件栏" title="切换左侧分支/文件栏">
            <Icon name="branch" size={15} />
          </button>
          <button className="icon-btn sm wb-nav-btn" aria-pressed={rightOpen} onClick={toggleRight} aria-label="切换右侧工作面板" title="切换右侧工作面板">
            <Icon name="panel" size={15} />
          </button>
        </div>
      </header>

      {/* 状态条（方案 7.5：审批模式、流程进度、预算在小屏改紧凑胶囊，永不隐藏！） */}
      <div className="statusstrip" role="region" aria-label="房间实时状态">
        <button type="button" className="status-chip warn" onClick={() => { setTab('approvals'); setRightOpen(true) }} title="点击查看审批队列">
          <Icon name="shield" size={12} />
          <span>审批: <b>{APPROVAL_LABEL[approvalMode]}</b></span>
        </button>

        <span className="status-chip pri" title="当前任务流程阶段">
          <span className="mini-steps" aria-hidden>
            {[1, 2, 3, 4].map((step) => (
              <i key={step} className={step < stageIdx ? 'done' : step === stageIdx ? 'cur' : ''} />
            ))}
          </span>
          <span><b>{stageNames[stageIdx - 1]}</b> {stageIdx}/4</span>
        </span>

        <span className={`status-chip mono ${s.budget_exceeded ? 'bad' : s.budget_warning ? 'warn' : ''}`} title="本场实时花费与预算">
          <b>¥{cost.toFixed(1)}</b>
          {budget != null && (
            <>
              <span className="meter"><i style={{ width: `${costPct}%` }} /></span>
              <span>/¥{budget.toFixed(0)}</span>
            </>
          )}
        </span>

        <span className="sp" />

        <div className="row desktop-rules">
          <button className="rule-chip" disabled={!isOwner} onClick={() => togglePolicy({ agents_open: !policy.agents_open })}>
            <span className={`sw ${policy.agents_open ? 'on' : ''}`} />开放调用
          </button>
          <button className="rule-chip" disabled={!isOwner} onClick={() => togglePolicy({ agent_to_agent: !policy.agent_to_agent })}>
            <span className={`sw ${policy.agent_to_agent ? 'on' : ''}`} />自动委托
          </button>
          <button className="rule-chip" disabled={!isOwner} onClick={() => togglePolicy({ memory_auto: !(policy.memory_auto ?? true) })}>
            <span className={`sw ${policy.memory_auto !== false ? 'on' : ''}`} />记忆提炼
          </button>
        </div>
      </div>

      {/* 离线与补发横幅（方案 7.5.3） */}
      {!outbox.online && (
        <div className="offline-banner warn" role="status">
          <Icon name="wifiOff" size={14} />
          <span>离线中，发送的消息会存入本地发件箱并在联网后自动补发（不重复）</span>
        </div>
      )}
      {outbox.online && outbox.reconnectedCount != null && (
        <div className="offline-banner ok" role="status">
          <Icon name="check" size={14} />
          <span>已恢复连接，已自动补发 {outbox.reconnectedCount} 条消息</span>
        </div>
      )}
      {b.conn.status === 'reconnecting' && outbox.online && (
        <div className="conn-banner">连接断开，正在重连…已完成的结果不会丢失</div>
      )}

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
                  <button className="icon-btn xs" aria-label="新建任务分支" title="新建任务分支" onClick={() => setNewBranchOpen((v) => !v)}><Icon name="plus" size={13} /></button>
                  <button className="icon-btn xs show-m" aria-label="关闭面板" title="关闭面板" onClick={() => setLeftOpen(false)}><Icon name="x" size={13} /></button>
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

        {/* 中栏：分支头 + 协同时间线 + 离线发件箱气泡 + 发言框 */}
        <main className="wb-center">
          <div className="wb-thead">
            <b>{activeBranch?.title || s.title}</b>
            {activeBranch && <span className="branch-pill mono">{activeBranch.branch_name}</span>}
            <span className="badge b-pri">{FLOW_NAME[s.flow]}</span>
            <span className="sp" />
            {activeBranch && activeBranch.status !== 'merged' && (
              <div className="row">
                {activeBranch.status === 'active' && (
                  <button className="btn btn-quiet sm" onClick={() => setBranchStatus(activeBranch, 'review')}>提交评审</button>
                )}
                <Link className="btn btn-quiet sm" to="/reviews">去审阅</Link>
              </div>
            )}
          </div>

          <div className="stage" ref={stageRef} onScroll={onScroll}>
            <div className="stage-inner wide">
              {pendingApprovals.map((ap) => {
                const perm = canUserDecideApproval(user, s.owner_id, roomMemberIds, ap)
                return (
                  <InlineApprovalCard
                    key={ap.id}
                    item={ap}
                    sessionId={s.id}
                    canDecide={perm.allowed}
                    identity={perm.identity}
                    onUpdated={(updated) => b.apply({ type: 'approval', approval: updated })}
                  />
                )
              })}

              {!timeline.length ? (
                <div className="bench-empty">
                  <h3>协作工作台已就绪</h3>
                  <p>使用下方发言框 <b>@ 提及成员或 Agent</b>，推进当前任务分支。合并前可执行真实合并验证、检查接口意图冲突并请队友验收。</p>
                  <div className="empty-steps">
                    <span><Icon name="branch" size={14} />真实合并验证与四组合冲突检测</span>
                    <span><Icon name="shield" size={14} />账号级跨设备高风险审批</span>
                    <span><Icon name="memory" size={14} />待复核审阅结论追踪</span>
                  </div>
                </div>
              ) : (
                timeline.map(entry => entry.kind === 'run' ? (
                  <RunCard key={entry.run.id} run={entry.run} userId={myId} ownerId={s.owner_id}
                    onOpen={() => {
                      if (window.innerWidth <= 1024) setLeftOpen(false)
                      setFocusRun({ id: entry.run.id }); setTab('runs'); setRightOpen(true)
                    }}
                    onContinue={() => setContinuedRun({ run: entry.run })}
                    onUpdate={agent_run => apply({ type: 'agent_run', agent_run })} />
                ) : (
                  <Thread
                    key={entry.post.id}
                    post={entry.post}
                    tasks={tasksByPost.get(entry.post.id) ?? []}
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

              {/* 离线发件箱气泡（sending / queued / sent / failed） */}
              {outbox.items.map((ob) => (
                <div key={ob.client_id} className={`outbox-bubble ${ob.status}`}>
                  <div className="row wrap">
                    <b>{user?.name || '我'}</b>
                    <span className="sp" />
                    {ob.status === 'sending' && <span className="badge b-pri">发送中…</span>}
                    {ob.status === 'queued' && <span className="badge b-warn">待发送 · 已存入发件箱</span>}
                    {ob.status === 'sent' && <span className="badge b-ok">✓ 已发送</span>}
                    {ob.status === 'failed' && <span className="badge b-red">✕ 发送失败</span>}
                  </div>
                  <p style={{ marginTop: 4, whiteSpace: 'pre-wrap' }}>{ob.input.content}</p>
                  {ob.status === 'failed' && (
                    <div className="row wrap" style={{ marginTop: 6 }}>
                      {ob.error && <span className="error-text">{ob.error}</span>}
                      <span className="sp" />
                      <button className="btn btn-quiet sm" onClick={() => outbox.remove(ob.client_id)}>删除</button>
                      <button className="btn btn-pri sm" onClick={() => outbox.retry(ob)}>重试发送</button>
                    </div>
                  )}
                </div>
              ))}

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
            runnerAgents={runnerAgents}
            refreshRunnerAgents={refreshRunnerAgents}
            continuedRun={continuedRun}
            onClearContinuedRun={() => setContinuedRun(null)}
            onRun={agent_run => { stick.current = true; apply({ type: 'agent_run', agent_run }) }}
            files={b.files}
            team
            disabled={b.conn.status === 'closed' && outbox.online}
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

        {/* 右侧协作抽屉：工作副本（A+B） / 请人验收（C） / 记忆 / 审批 / Agent / 成员 */}
        {rightOpen && (
          <aside className="wb-right" aria-label="协作抽屉">
            <div className="dtabs" role="tablist">
              <button className={`dtab ${tab === 'runs' ? 'on' : ''}`} onClick={() => setTab('runs')}>运行</button>
              <button className={`dtab ${tab === 'worktree' ? 'on' : ''}`} onClick={() => setTab('worktree')}>工作副本</button>
              <button className={`dtab ${tab === 'verify' ? 'on' : ''}`} onClick={() => setTab('verify')}>验收</button>
              <button className={`dtab ${tab === 'approvals' ? 'on' : ''}`} onClick={() => setTab('approvals')}>
                审批{pendingApprovals.length > 0 && <span className="q-badge">{pendingApprovals.length}</span>}
              </button>
              <button className={`dtab ${tab === 'memory' ? 'on' : ''}`} onClick={() => setTab('memory')}>记忆</button>
              <button className={`dtab ${tab === 'agents' ? 'on' : ''}`} onClick={() => setTab('agents')}>Agent</button>
              <button className={`dtab ${tab === 'people' ? 'on' : ''}`} onClick={() => setTab('people')}>成员</button>
              <button className="icon-btn xs show-m" style={{ marginLeft: 'auto', flexShrink: 0 }} aria-label="关闭抽屉" title="关闭抽屉" onClick={() => setRightOpen(false)}><Icon name="x" size={13} /></button>
            </div>

            <div className="wb-right-body">
              {tab === 'runs' && <div className="dpane-col">
                <RunnerAgents roomId={s.id} userId={myId} refresh={refreshRunnerAgents}
                  agents={runnerAgents} models={s.agents} />
                <AgentRunPanel room={s} userId={myId} runs={b.agentRuns}
                  version={b.snapshotVersion} subscribe={b.subscribeRuns} focusRun={focusRun} />
              </div>}
              {tab === 'worktree' && (
                <WorktreePanel
                  session={s}
                  worktrees={b.worktrees}
                  agents={s.agents}
                  myId={myId}
                  isOwner={isOwner}
                  isSystemOwner={user?.role === 'owner'}
                  onUpdated={(wt) => b.apply({ type: 'worktree', worktree: wt })}
                  onSessionUpdated={applySession}
                  onRequestPrivateVerify={(wt) => { setPvPrefill(wt); setTab('verify') }}
                />
              )}

              {tab === 'verify' && (
                <PrivateVerifyPanel
                  sessionId={s.id}
                  members={s.members}
                  worktrees={b.worktrees}
                  myId={myId}
                  prefillWorktree={pvPrefill}
                  onClearPrefill={() => setPvPrefill(null)}
                />
              )}

              {tab === 'memory' && <MemoryPanel sessionId={s.id} pushed={b.memory} />}

              {tab === 'approvals' && (
                <ApprovalPanel
                  sessionId={s.id}
                  approvals={b.approvals}
                  roomLike={roomLike}
                  roomMemberIds={roomMemberIds}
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
                          <button className="toggle sm" role="switch" aria-checked={a.state === 'active'} aria-label={`切换 ${a.name} 状态`}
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
        <div className="scrim sheet-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) setInvite(null) }}>
          <div className="sheet sheet-drawer invite-sheet" role="dialog" aria-modal="true" aria-labelledby="inv-title">
            <div className="sheet-handle" aria-hidden />
            <div className="sheet-head"><h2 id="inv-title">邀请成员加入协作</h2><button className="icon-btn" onClick={() => setInvite(null)} aria-label="关闭"><Icon name="x" /></button></div>
            <div className="sheet-body">
              <p className="muted">将邀请码发送给队友。他在任务首页点「邀请码加入」即可带着自己的 Agent 进入房间。</p>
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
