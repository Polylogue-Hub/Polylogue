import { useLayoutEffect, useRef, useState } from 'react'
import { ws, type Agent, type AgentRun, type RunnerAgent, type Session } from '../api'
import { MODALITY_NAME } from '../api/fileKinds'
import { useToast } from '../state/toast'
import type { useBench } from '../state/workspace'
import { AgentRunPanel } from './AgentRunPanel'
import { HEALTH } from './AgentForm'
import { Avatar } from './Avatar'
import { Icon } from './Icon'
import { MemoryPanel } from './MemoryPanel'
import { RunCard } from './RunCard'
import { RunnerAgents } from './RunnerAgents'
import { TASK_STATUS } from './Timeline'
import { WorkComposer } from './WorkComposer'

type DrawerTab = 'runs' | 'memory' | 'models' | 'people'
type Bench = ReturnType<typeof useBench>

/** Work 区：成员和自己的 Runner Agent 打交道。中栏只有运行卡片，右侧抽屉是运行、记忆、模型、成员。 */
export function WorkArea({
  session: s, bench: b, myId, isOwner, drawerOpen, setDrawerOpen, disabled, refreshRunnerAgents,
  available, adding, setAdding, onAddAgent, onNewAgent, onAgentSettings, onInvite,
}: {
  session: Session
  bench: Bench
  myId: string
  isOwner: boolean
  drawerOpen: boolean
  setDrawerOpen(open: boolean): void
  disabled: boolean
  refreshRunnerAgents(): Promise<RunnerAgent[]>
  available: Agent[]
  adding: boolean
  setAdding(next: boolean | ((current: boolean) => boolean)): void
  onAddAgent(agentId: string): Promise<void>
  onNewAgent(): void
  onAgentSettings(agentId: string): void
  onInvite(): void
}) {
  const { apply } = b
  const toast = useToast()
  const [tab, setTab] = useState<DrawerTab>('runs')
  const [continuedRun, setContinuedRun] = useState<{ run: AgentRun } | null>(null)
  const [focusRun, setFocusRun] = useState<{ id: string } | null>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const stick = useRef(true)

  const onScroll = () => { const el = stageRef.current; if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140 }
  useLayoutEffect(() => { const el = stageRef.current; if (el && stick.current) el.scrollTop = el.scrollHeight }, [b.agentRuns])

  const roomMemberIds = s.members.map((m) => m.user_id)
  const runnerAgents = b.runnerAgents.filter(a => roomMemberIds.includes(a.owner_id))
  const runs = [...b.agentRuns].sort((x, y) => Date.parse(x.created_at) - Date.parse(y.created_at))

  const setState = async (aid: string, state: 'active' | 'paused') => { try { await ws.setSessionAgent(s.id, aid, state) } catch (e) { toast((e as Error).message) } }
  const removeAgent = async (aid: string) => {
    const name = s.agents.find((agent) => agent.agent_id === aid)?.name
    if (!confirm(`把 ${name} 移出本房间？`)) return
    try { await ws.removeSessionAgent(s.id, aid); toast(`${name} 已移出`) } catch (e) { toast((e as Error).message) }
  }
  const kick = async (uid: string, name: string) => {
    if (!confirm(`把 ${name} 移出房间？其带入的 Agent 也会移出。`)) return
    try { await ws.removeMember(s.id, uid); toast(`${name} 已移出`) } catch (e) { toast((e as Error).message) }
  }

  return (
    <div className={`wb-grid no-left ${drawerOpen ? '' : 'no-right'}`}>
      {drawerOpen && <div className="wb-scrim" onClick={() => setDrawerOpen(false)} />}

      {/* 中栏：运行卡片 + 发起运行的发言框 */}
      <main className="wb-center">
        <div className="stage" ref={stageRef} onScroll={onScroll}>
          <div className="stage-inner wide">
            {!runs.length ? (
              <div className="bench-empty">
                <h3>还没有运行</h3>
                <p>先在右侧「运行」页签<b>新建你的 Runner Agent</b>：起个名字、写清分工说明，选好设备、工作区和 Driver。</p>
                <p>然后在下方发言框输入 <b>@名称</b> 加任务描述发起运行。运行推送到任务分支后，其他成员可以在运行卡片上点「接着做」。</p>
              </div>
            ) : (
              runs.map(run => (
                <RunCard key={run.id} run={run} userId={myId} ownerId={s.owner_id}
                  onOpen={() => { setFocusRun({ id: run.id }); setTab('runs'); setDrawerOpen(true) }}
                  onContinue={() => setContinuedRun({ run })}
                  onUpdate={agent_run => apply({ type: 'agent_run', agent_run })} />
              ))
            )}
          </div>
        </div>

        <WorkComposer
          sessionId={s.id}
          agents={[]}
          runnerAgents={runnerAgents}
          refreshRunnerAgents={refreshRunnerAgents}
          continuedRun={continuedRun}
          onClearContinuedRun={() => setContinuedRun(null)}
          onRun={agent_run => { stick.current = true; apply({ type: 'agent_run', agent_run }) }}
          files={[]}
          team
          disabled={disabled}
          attached={[]}
          setAttached={() => {}}
          relay={null}
          onClearRelay={() => {}}
        />
      </main>

      {/* 右侧抽屉：运行 / 记忆 / 模型 / 成员 */}
      {drawerOpen && (
        <aside className="wb-right" aria-label="Work 抽屉">
          <div className="dtabs" role="tablist">
            <button className={`dtab ${tab === 'runs' ? 'on' : ''}`} onClick={() => setTab('runs')}>运行</button>
            <button className={`dtab ${tab === 'memory' ? 'on' : ''}`} onClick={() => setTab('memory')}>记忆</button>
            <button className={`dtab ${tab === 'models' ? 'on' : ''}`} onClick={() => setTab('models')}>模型</button>
            <button className={`dtab ${tab === 'people' ? 'on' : ''}`} onClick={() => setTab('people')}>成员</button>
            <button className="icon-btn xs show-m" style={{ marginLeft: 'auto', flexShrink: 0 }} aria-label="关闭抽屉" title="关闭抽屉" onClick={() => setDrawerOpen(false)}><Icon name="x" size={13} /></button>
          </div>

          <div className="wb-right-body">
            {tab === 'runs' && <div className="dpane-col">
              <RunnerAgents roomId={s.id} userId={myId} refresh={refreshRunnerAgents}
                agents={runnerAgents} models={s.agents} />
              <AgentRunPanel room={s} userId={myId} runs={b.agentRuns}
                version={b.snapshotVersion} subscribe={b.subscribeRuns} focusRun={focusRun} />
            </div>}

            {tab === 'memory' && <MemoryPanel sessionId={s.id} pushed={b.memory} />}

            {tab === 'models' && (
              <div className="dpane-col">
                <div className="dpane-head">
                  <span className="sec-t" style={{ margin: 0 }}>房间里的模型 ({s.agents.length})</span>
                  <button className="btn btn-quiet sm" onClick={() => setAdding((v) => !v)}><Icon name="plus" size={11} />加入</button>
                </div>
                <p className="faint" style={{ fontSize: 11, margin: 0 }}>Runner Agent 要借用模型，先把模型加入房间。在 Chat 里 @ 模型可以让它直接回话。</p>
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
                        {a.mine && <button className="btn btn-quiet sm" onClick={() => onAgentSettings(a.agent_id)}>设置</button>}
                        {(a.mine || isOwner) && <button className="btn btn-quiet sm" onClick={() => removeAgent(a.agent_id)}>移出</button>}
                      </div>
                    </div>
                  )
                })}
                {adding && (
                  <div className="wt-add">
                    <span className="faint" style={{ fontSize: 11 }}>把我的 Agent 加入当前房间</span>
                    {available.map((a) => (
                      <button key={a.id} className="add-row" onClick={() => onAddAgent(a.id)}>
                        <Avatar name={a.name} short={a.short} color={a.color} kind="ai" size="sm" />
                        <span className="grow">{a.name}</span>
                        <small className="mono faint">{a.model}</small>
                      </button>
                    ))}
                    {!available.length && <span className="faint" style={{ fontSize: 11 }}>你的所有 Agent 都已在本房间。</span>}
                    <button className="btn btn-pri sm" onClick={onNewAgent}><Icon name="plus" size={11} />新建 Agent</button>
                  </div>
                )}
              </div>
            )}

            {tab === 'people' && (
              <div className="dpane-col">
                <div className="dpane-head">
                  <span className="sec-t" style={{ margin: 0 }}>房间成员 ({s.members.length})</span>
                  {isOwner && <button className="btn btn-pri sm" onClick={onInvite}><Icon name="plus" size={11} />邀请</button>}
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
  )
}
