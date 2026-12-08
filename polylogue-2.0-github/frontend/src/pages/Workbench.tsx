import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, Navigate, NavLink, useParams } from 'react-router-dom'
import { DEFAULT_POLICY, runnerApi, ws, type Agent, type Session, type SessionPolicy } from '../api'
import { v12 } from '../api/v12client'
import { AgentForm } from '../components/AgentForm'
import { Avatar } from '../components/Avatar'
import { ChatArea } from '../components/ChatArea'
import { Icon } from '../components/Icon'
import { Lobby, TTL_CHOICES, ttlValue } from '../components/Lobby'
import { FLOW_NAME } from '../components/Timeline'
import { WorkArea } from '../components/WorkArea'
import { useOutbox } from '../state/outbox'
import { useSession } from '../state/session'
import { useToast } from '../state/toast'
import { emptySeen, rememberEvent, unreadArea, type Area } from '../state/unread'
import { useBench, useWorkspace } from '../state/workspace'

/** 房间页：`/s/<id>` 是 Work，`/s/<id>/chat` 是 Chat，同一个组件，切换不重连。 */
export function WorkbenchPage() {
  const { id = '', '*': rest = '' } = useParams()
  const sub = rest.replace(/\/+$/, '')
  if (sub && sub !== 'chat') return <Navigate to={`/s/${id}`} replace />
  return <Workbench key={id} id={id} area={sub === 'chat' ? 'chat' : 'work'} />
}

function Workbench({ id, area }: { id: string; area: Area }) {
  const b = useBench(id)
  const { apply } = b
  const refreshRunnerAgents = useCallback(async () => {
    const runner_agents = await runnerApi.agents(id)
    apply({ type: 'runner_agents', runner_agents })
    return runner_agents
  }, [id, apply])
  const { user } = useSession()
  const { agents: myAgents, refreshAgents } = useWorkspace()
  const outbox = useOutbox(id, user?.id ?? '')
  const toast = useToast()

  // 侧栏开关：Work 区是右侧抽屉，Chat 区是左侧文件栏，按区分别记住
  const [panels, setPanels] = useState<Record<Area, boolean>>(() => ({
    work: window.innerWidth > 1180,
    chat: window.innerWidth > 1024,
  }))
  const setPanel = useCallback((which: Area, open: boolean) => setPanels(cur => ({ ...cur, [which]: open })), [])
  const [editing, setEditing] = useState<Agent | 'new' | null>(null)
  const [adding, setAdding] = useState(false)
  const [invite, setInvite] = useState<{ code: string; link: string; expires_at: string | null } | null>(null)
  const [inviteTtl, setInviteTtl] = useState('1')

  // 未读圆点（方案 D6）：只在内存里，切到那个区就清掉
  const [unread, setUnread] = useState<Record<Area, boolean>>({ work: false, chat: false })
  const areaRef = useRef(area)
  areaRef.current = area
  const seen = useRef(emptySeen())
  const myId = user?.id ?? ''
  useEffect(() => { setUnread(cur => (cur[area] ? { ...cur, [area]: false } : cur)) }, [area])
  useEffect(() => b.subscribeEvents(event => {
    const hit = unreadArea(event, seen.current, myId)
    rememberEvent(seen.current, event)
    if (hit && hit !== areaRef.current) setUnread(cur => (cur[hit] ? cur : { ...cur, [hit]: true }))
  }), [b.subscribeEvents, myId])

  const s = b.session

  if (b.conn.status === 'closed' && !s) return <div className="center-fill"><div>{b.conn.reason ?? '合作房间不存在'} · <Link to="/">回到大厅</Link></div></div>
  if (!s) return <div className="center-fill">正在进入合作工作台…</div>

  const applySession = (next: Session) => b.apply({ type: 'session', session: next })
  if (s.phase === 'lobby' && s.lobby) return <Lobby session={s} myId={myId} onSession={applySession} />

  const isOwner = s.owner_id === myId
  const policy: SessionPolicy = s.policy ?? DEFAULT_POLICY
  const running = b.tasks.filter((t) => t.status === 'running')
  const available = myAgents.filter((a) => !s.agents.some((x) => x.agent_id === a.id))
  const composerDisabled = b.conn.status === 'closed' && outbox.online
  const panelOpen = panels[area]

  const cost = s.cost_cny ?? 0
  const budget = s.budget_cny
  const costPct = budget && budget > 0 ? Math.min(100, Math.round((cost / budget) * 100)) : 0

  const togglePolicy = async (patch: Partial<SessionPolicy>) => {
    if (!isOwner) return toast('只有房主可以修改协作规则')
    try { applySession(await v12.setPolicy(s.id, patch)) } catch (e) { toast((e as Error).message) }
  }

  const settingsOf = (aid: string) => { const a = myAgents.find((x) => x.id === aid); if (a) setEditing(a) }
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

        <nav className="wb-areas" aria-label="房间分区">
          <NavLink end to={`/s/${s.id}`} className={({ isActive }) => `wb-area ${isActive ? 'on' : ''}`}>
            Work{unread.work && <i className="area-dot" aria-label="有新动态" />}
          </NavLink>
          <NavLink to={`/s/${s.id}/chat`} className={({ isActive }) => `wb-area ${isActive ? 'on' : ''}`}>
            Chat{unread.chat && <i className="area-dot" aria-label="有新消息" />}
          </NavLink>
        </nav>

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
          {isOwner && (
            <button className="btn btn-quiet sm wb-invite-btn" onClick={() => makeInvite()} aria-label="邀请成员" title="邀请成员">
              <Icon name="plus" size={12} /><span className="wb-invite-lbl">邀请</span>
            </button>
          )}

          {area === 'work' ? (
            <button className="icon-btn sm wb-nav-btn" aria-pressed={panelOpen} onClick={() => setPanel('work', !panelOpen)} aria-label="切换右侧工作面板" title="切换右侧工作面板">
              <Icon name="panel" size={15} />
            </button>
          ) : (
            <button className="icon-btn sm wb-nav-btn" aria-pressed={panelOpen} onClick={() => setPanel('chat', !panelOpen)} aria-label="切换文件栏" title="切换左侧文件栏">
              <Icon name="branch" size={15} />
            </button>
          )}
        </div>
      </header>

      {/* 状态条：花费与预算、协作规则 */}
      <div className="statusstrip" role="region" aria-label="房间实时状态">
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

      {area === 'work' ? (
        <WorkArea
          session={s}
          bench={b}
          myId={myId}
          isOwner={isOwner}
          drawerOpen={panelOpen}
          setDrawerOpen={(open) => setPanel('work', open)}
          disabled={composerDisabled}
          refreshRunnerAgents={refreshRunnerAgents}
          available={available}
          adding={adding}
          setAdding={setAdding}
          onAddAgent={addAgent}
          onNewAgent={() => setEditing('new')}
          onAgentSettings={settingsOf}
          onInvite={() => makeInvite()}
        />
      ) : (
        <ChatArea
          session={s}
          bench={b}
          myId={myId}
          outbox={outbox}
          filesOpen={panelOpen}
          setFilesOpen={(open) => setPanel('chat', open)}
          disabled={composerDisabled}
          onAgentSettings={settingsOf}
        />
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
