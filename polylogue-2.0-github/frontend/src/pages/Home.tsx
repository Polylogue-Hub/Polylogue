import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ws, type ApprovalMode, type Flow } from '../api'
import { AgentForm } from '../components/AgentForm'
import { Avatar } from '../components/Avatar'
import { BrandMark, Icon, ModeGlyph } from '../components/Icon'
import { FLOW_NAME } from '../components/Timeline'
import { FLOW_MIN, saveFlow } from '../components/WorkComposer'
import { timeAgo } from '../labels'
import { useSession } from '../state/session'
import { useToast } from '../state/toast'
import { useWorkspace } from '../state/workspace'

const FLOW_ORDER: Flow[] = ['pipe', 'cross', 'direct', 'round', 'debate']
const FLOW_DESC: Record<Flow, string> = {
  pipe: '规划 → 编码 → 审查，多 Agent 分工接力',
  cross: '多 Agent 独立验证，最后由裁判汇总分歧',
  direct: '自由讨论，@ 提及谁就由谁响应',
  round: '按顺序轮流发言与方案收敛',
  debate: '正反方交替质询，裁判给出结论',
}
const APPROVAL_LABELS: Record<ApprovalMode, string> = {
  every_command: '全部审批',
  risky_and_push: '危险命令+Push',
  none: '自动放行',
}

export function HomePage() {
  const { user } = useSession()
  const { agents, sessions, refreshSessions } = useWorkspace()
  const toast = useToast()
  const nav = useNavigate()
  const loc = useLocation()
  const candidate = new URLSearchParams(loc.search).get('join') ?? ''
  const invite = /^[A-Z2-9]{6}$/.test(candidate) ? candidate : ''
  const [start, setStart] = useState<'create' | 'join' | null>(invite ? 'join' : null)
  const [newAgent, setNewAgent] = useState(false)

  useEffect(() => { refreshSessions().catch(() => {}) }, [refreshSessions])
  const hour = new Date().getHours()
  const hello = hour < 6 ? '夜深了' : hour < 12 ? '早上好' : hour < 18 ? '下午好' : '晚上好'

  return (
    <section className="view home">
      <div className="page">
        <header className="home-head">
          <BrandMark size={36} />
          <div className="grow">
            <h1>{hello}，{user?.name}</h1>
            <p>多人多 Agent 合作开发工作台 · 同一仓库、独立 Worktree、危险命令审批闸门与透明费用归属。</p>
          </div>
          <div className="row">
            <button className="btn btn-quiet" onClick={() => setStart('join')}><Icon name="enter" size={14} />邀请码加入</button>
            <button className="btn btn-pri" onClick={() => setStart('create')}><Icon name="plus" size={14} />新建合作房间</button>
          </div>
        </header>

        <div className="entries">
          <button className="entry" onClick={() => setStart('create')}>
            <span className="entry-ic pri"><Icon name="branch" size={22} /></span>
            <div className="entry-text">
              <h2>创建合作开发房间</h2>
              <p>绑定 Git 仓库与基准分支，设置预算上限与审批档位，邀请队友带上各自 Agent 进入等待室。</p>
              <span className="entry-cta">配置仓库与规则 <Icon name="chevron" size={13} /></span>
            </div>
          </button>
          <button className="entry" onClick={() => setStart('join')}>
            <span className="entry-ic ok"><Icon name="team" size={22} /></span>
            <div className="entry-text">
              <h2>加入团队协作房间</h2>
              <p>输入房主分享的 6 位邀请码，勾选你要贡献的 Agent，与团队共享时间线、Worktree 与架构记忆。</p>
              <span className="entry-cta">输入邀请码加入 <Icon name="chevron" size={13} /></span>
            </div>
          </button>
        </div>

        <div className="home-cols">
          <div>
            <div className="list-head">
              <h2 className="section-title">进行中的合作房间</h2>
              <span className="faint" style={{ fontSize: 12 }}>共 {sessions.length} 个房间</span>
            </div>
            <div className="recent-list">
              {sessions.map((s) => {
                const cost = s.cost_cny ?? 0
                const budget = s.budget_cny
                const ratio = budget ? Math.min(100, Math.round((cost / budget) * 100)) : 0
                return (
                  <button key={s.id} className="room-row-card" onClick={() => nav(`/s/${s.id}`)}>
                    <div className="rr-head">
                      <span className="badge b-ok"><span className={`dot ${s.busy ? 'd-ok' : 'd-warn'}`} />{s.busy ? '协作中' : '就绪'}</span>
                      <b className="rr-title">{s.title}</b>
                      {s.repo_name && <span className="branch-pill mono rr-repo"><Icon name="branch" size={11} />{s.repo_name} · {s.base_branch || 'main'}</span>}
                      <span className="rr-meta-right">
                        {(s.pending_approvals ?? 0) > 0 && <span className="badge b-warn"><Icon name="shield" size={10} />{s.pending_approvals} 待审批</span>}
                        <span className="faint mono rr-time">{timeAgo(s.updated_at)}</span>
                      </span>
                    </div>
                    <p className="rr-prev">{s.last_preview || '房间已就绪，点击进入协作工作台或等待室'}</p>
                    <div className="row rr-foot">
                      <span>{s.member_count} 成员 · {s.agent_count} Agent{s.branch_count ? ` · ${s.branch_count} 分支` : ''}{s.file_count ? ` · ${s.file_count} 文件` : ''}</span>
                      <span className="sp" />
                      {budget != null && (
                        <span className="cost-inline mono">
                          ¥{cost.toFixed(2)} / ¥{budget.toFixed(0)}
                          <span className="meter"><i style={{ width: `${ratio}%`, background: ratio >= 100 ? 'var(--bad)' : ratio >= 80 ? 'var(--warn)' : 'var(--ok)' }} /></span>
                        </span>
                      )}
                    </div>
                  </button>
                )
              })}
              {!sessions.length && (
                <div className="card empty-card">
                  <b>还没有合作房间</b>
                  <p className="faint">点击上方「创建合作开发房间」绑定仓库开始冲刺，或输入队友的 6 位邀请码加入。</p>
                </div>
              )}
            </div>
          </div>

          <aside className="home-side">
            <div className="card panel-card">
              <div className="row">
                <h2 className="card-h">我的 Agent</h2>
                <span className="sp" />
                <Link to="/agents" className="link-pri">团队池 →</Link>
              </div>
              <div className="my-agents">
                {agents.slice(0, 6).map((a) => (
                  <div key={a.id} className="ma-row">
                    <Avatar name={a.name} short={a.short} color={a.color} kind="ai" size="sm" />
                    <span className="grow">
                      <b>{a.name}</b>
                      <small className="mono">{a.model}</small>
                    </span>
                    {a.shared && <span className="badge b-ok" style={{ fontSize: 10 }}>共享</span>}
                    <span className={`dot-health ${a.health}`} title={a.health_message ?? ''} />
                  </div>
                ))}
                {!agents.length && <p className="faint" style={{ fontSize: 12 }}>还没有配置 Agent，先添加一个即可带入合作房间。</p>}
              </div>
              <button className="btn btn-quiet sm" onClick={() => setNewAgent(true)}><Icon name="plus" size={12} />接入新 Agent</button>
            </div>

            <Link to="/settings" className="card adv-link">
              <Icon name="gear" size={16} />
              <div className="grow">
                <b>团队设置</b>
                <small>合作成员与登录邀请码</small>
              </div>
              <Icon name="chevron" size={14} />
            </Link>
          </aside>
        </div>
      </div>

      {start && (
        <StartSheet
          initialTab={start}
          invite={invite}
          onClose={() => { setStart(null); if (invite) nav('/', { replace: true }) }}
          onDone={(id) => { refreshSessions().catch(() => {}); nav(`/s/${id}`) }}
          toast={toast}
        />
      )}
      {newAgent && <AgentForm onClose={() => setNewAgent(false)} />}
    </section>
  )
}

function StartSheet({ initialTab, invite, onClose, onDone, toast }: { initialTab: 'create' | 'join'; invite: string; onClose(): void; onDone(id: string): void; toast(m: string): void }) {
  const { agents, prefs, updatePrefs } = useWorkspace()
  const [tab, setTab] = useState<'create' | 'join'>(invite ? 'join' : initialTab)
  const [title, setTitle] = useState('')
  const [repoUrl, setRepoUrl] = useState('')
  const [baseBranch, setBaseBranch] = useState('main')
  const [budget, setBudget] = useState('100')
  const [approvalMode, setApprovalMode] = useState<ApprovalMode>('risky_and_push')
  const [picked, setPicked] = useState<string[]>([])
  const [code, setCode] = useState(invite)
  const [busy, setBusy] = useState(false)
  const [newAgent, setNewAgent] = useState(false)
  const [error, setError] = useState('')
  const [flow, setFlow] = useState<Flow>('pipe')

  useEffect(() => {
    const saved = prefs.default_agent_ids.filter((id) => agents.some((a) => a.id === id))
    setPicked(saved.length ? saved : agents.filter((a) => a.health === 'ok').slice(0, 2).map((a) => a.id))
  }, [agents.length, prefs.default_agent_ids.join(',')]) // eslint-disable-line react-hooks/exhaustive-deps

  async function create() {
    const budgetVal = budget.trim() === '' ? null : Number(budget)
    if (budgetVal !== null && (Number.isNaN(budgetVal) || budgetVal < 0)) return setError('预算上限必须是非负数字')
    setBusy(true); setError('')
    try {
      const s = await ws.createSession({
        space: 'team',
        title: title.trim() || undefined,
        agent_ids: picked,
        flow,
        repo_url: repoUrl.trim(),
        base_branch: baseBranch.trim() || 'main',
        budget_cny: budgetVal,
        approval_mode: approvalMode,
      })
      saveFlow(s.id, flow)
      updatePrefs({ default_agent_ids: picked, session_flows: { [s.id]: flow } }).catch(() => {})
      onDone(s.id)
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  async function join() {
    if (code.trim().length < 6) return setError('邀请码是 6 位')
    setBusy(true); setError('')
    try {
      const s = await ws.joinSession(code)
      toast(`已加入「${s.title}」`)
      onDone(s.id)
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="sheet start-sheet" role="dialog" aria-modal="true" aria-labelledby="start-title">
        <div className="sheet-head">
          <h2 id="start-title">合作开发房间</h2>
          <button className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="x" /></button>
        </div>
        <div style={{ padding: '12px 24px 0' }}>
          <div className="seg" role="group">
            <button aria-pressed={tab === 'create'} onClick={() => { setTab('create'); setError('') }}>创建合作房间</button>
            <button aria-pressed={tab === 'join'} onClick={() => { setTab('join'); setError('') }}>邀请码加入</button>
          </div>
        </div>
        <div className="sheet-body">
          {tab === 'join' ? (
            <div className="field">
              <label htmlFor="join-code">房主分享的 6 位邀请码</label>
              <input id="join-code" className="input code-input mono" value={code} maxLength={6} placeholder="例如 TEAM42" autoFocus
                onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                onKeyDown={(e) => { if (e.key === 'Enter') join() }} />
              <p className="faint" style={{ fontSize: 12 }}>加入后会进入协作等待室，可挑选你要贡献的 Agent 并查看房间规则与预算。</p>
            </div>
          ) : (
            <div className="form-sections">
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="s-title">房间 / 冲刺名称</label>
                  <input id="s-title" className="input" value={title} placeholder="例如：支付网关重构 · 冲刺 23" onChange={(e) => setTitle(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="s-branch">基准分支</label>
                  <input id="s-branch" className="input mono" value={baseBranch} placeholder="main" onChange={(e) => setBaseBranch(e.target.value)} />
                </div>
                <div className="field full">
                  <label htmlFor="s-repo">Git 仓库地址（可选）</label>
                  <input id="s-repo" className="input mono" value={repoUrl} placeholder="git@github.com:org/repo.git 或 org/repo" onChange={(e) => setRepoUrl(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="s-budget">本场预算上限（¥ CNY）</label>
                  <input id="s-budget" className="input mono" value={budget} placeholder="100" onChange={(e) => setBudget(e.target.value)} />
                </div>
                <div className="field">
                  <label>命令审批档位</label>
                  <div className="seg sm" role="group">
                    {(['every_command', 'risky_and_push', 'none'] as ApprovalMode[]).map((m) => (
                      <button key={m} type="button" aria-pressed={approvalMode === m} onClick={() => setApprovalMode(m)}>
                        {APPROVAL_LABELS[m]}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="field">
                <label>默认协作方式</label>
                <div className="flow-cards">
                  {FLOW_ORDER.map((f) => (
                    <button key={f} type="button" aria-checked={flow === f} role="radio" className="flow-card" onClick={() => setFlow(f)}>
                      <span className="fc-glyph">{f === 'direct' ? <Icon name="send" size={15} /> : <ModeGlyph mode={f} size={18} />}</span>
                      <b>{FLOW_NAME[f]}</b>
                      <small>{FLOW_DESC[f]}</small>
                      <em>{FLOW_MIN[f] > 1 ? `≥ ${FLOW_MIN[f]} Agent` : '随时 @'}</em>
                    </button>
                  ))}
                </div>
              </div>

              <div className="field">
                <label>带入等待室的 Agent（组员加入后也会带入自己的 Agent）</label>
                <div className="pick-agents">
                  {agents.map((a) => {
                    const on = picked.includes(a.id)
                    return (
                      <button key={a.id} type="button" className="pm" role="checkbox" aria-checked={on}
                        onClick={() => setPicked(on ? picked.filter((x) => x !== a.id) : [...picked, a.id])}>
                        <Avatar name={a.name} short={a.short} color={a.color} kind="ai" size="sm" />
                        <div><b>{a.name}</b><small className="mono">{a.model}</small></div>
                      </button>
                    )
                  })}
                  <button type="button" className="pm ghost" onClick={() => setNewAgent(true)}>
                    <Icon name="plus" size={14} /><div><b>新建 Agent</b><small>配置 API Key</small></div>
                  </button>
                </div>
              </div>
            </div>
          )}
          {error && <p className="error-text" role="alert" style={{ marginTop: 10 }}>{error}</p>}
        </div>
        <div className="sheet-foot">
          <span className="faint" style={{ fontSize: 12 }}>{tab === 'create' ? '创建后进入等待室：邀请成员、确认 Agent 池与规则后开始。' : ''}</span>
          <div className="row">
            <button className="btn btn-quiet" onClick={onClose}>取消</button>
            {tab === 'join'
              ? <button className="btn btn-pri" onClick={join} disabled={busy}>{busy ? '加入中…' : '加入等待室'}</button>
              : <button className="btn btn-pri" onClick={create} disabled={busy}>{busy ? '创建中…' : '创建并进入等待室'}</button>}
          </div>
        </div>
      </div>
      {newAgent && <AgentForm onClose={() => setNewAgent(false)} onSaved={(a) => setPicked((p) => [...p, a.id])} />}
    </div>
  )
}
