import { useMemo, useState } from 'react'
import { DEFAULT_POLICY, ws, type ApprovalMode, type ContextMode, type InviteTtl, type LobbyAgent, type Session, type SessionPolicy } from '../api'
import { v12 } from '../api/v12client'
import { MODALITY_NAME } from '../api/fileKinds'
import { useToast } from '../state/toast'
import { useWorkspace } from '../state/workspace'
import { HEALTH } from './AgentForm'
import { Avatar } from './Avatar'
import { Icon } from './Icon'

export const TTL_CHOICES: [string, string][] = [['1', '临时 24h'], ['7', '7 天'], ['30', '30 天'], ['forever', '永久']]
export const ttlValue = (v: string): InviteTtl => (v === 'forever' ? null : Number(v))

const CONTEXT_OPTS: { value: ContextMode; label: string }[] = [
  { value: 'recent', label: '仅本会话' },
  { value: 'memory', label: '房间共享' },
  { value: 'full', label: '完整上下文' },
]

const APPROVAL_OPTS: { value: ApprovalMode; label: string }[] = [
  { value: 'every_command', label: '全部审批' },
  { value: 'risky_and_push', label: '危险+Push' },
  { value: 'none', label: '无需登记' },
]

const BASE_BRANCHES = ['main', 'develop', 'release']

interface Props {
  session: Session
  myId: string
  onSession(s: Session): void
}

export function Lobby({ session: s, myId, onSession }: Props) {
  const toast = useToast()
  const { agents: myAgents } = useWorkspace()
  const lb = s.lobby!
  const policy: SessionPolicy = s.policy ?? DEFAULT_POLICY
  const isOwner = s.owner_id === myId
  const [invite, setInvite] = useState<{ code: string; expires_at: string | null } | null>(null)
  const [ttl, setTtl] = useState('1')
  const [busy, setBusy] = useState(false)
  const [picking, setPicking] = useState(false)
  const [repoUrl, setRepoUrl] = useState(s.repo_url ?? '')
  const [budgetStr, setBudgetStr] = useState(s.budget_cny != null ? String(s.budget_cny) : '100')

  const me = lb.members.find((m) => m.user_id === myId)
  const joined = s.members.length
  const ready = lb.members.filter((m) => m.ready).length
  const expected = lb.expected_members
  const allReady = ready === joined && (expected == null || joined >= expected)
  const approvalMode: ApprovalMode = s.approval_mode ?? policy.approval_mode ?? 'risky_and_push'

  const byOwner = useMemo(() => {
    const groups = new Map<string, LobbyAgent[]>()
    for (const c of lb.candidates) groups.set(c.owner_id, [...(groups.get(c.owner_id) ?? []), c])
    return s.members.map((m) => ({ member: m, agents: groups.get(m.user_id) ?? [] }))
  }, [lb.candidates, s.members])

  const run = async (f: () => Promise<Session>, ok?: string) => {
    setBusy(true)
    try { onSession(await f()); if (ok) toast(ok) } catch (e) { toast((e as Error).message) } finally { setBusy(false) }
  }

  const makeInvite = async (value = ttl) => {
    try {
      const inv = await v12.createSessionInvite(s.id, ttlValue(value))
      setInvite({ code: inv.code, expires_at: inv.expires_at })
      navigator.clipboard?.writeText(inv.code).catch(() => {})
      toast('邀请码已复制')
    } catch (e) { toast((e as Error).message) }
  }

  const toggleSelect = (aid: string) => {
    const next = lb.selected.includes(aid) ? lb.selected.filter((x) => x !== aid) : [...lb.selected, aid]
    run(() => v12.selectAgents(s.id, next))
  }

  const toggleOffer = (aid: string) => {
    const cur = me?.offered ?? []
    run(() => v12.offerAgents(s.id, cur.includes(aid) ? cur.filter((x) => x !== aid) : [...cur, aid]))
  }

  const setPolicy = (patch: Partial<SessionPolicy>) => run(() => v12.setPolicy(s.id, patch))

  const saveRepo = () => {
    if (!isOwner) return
    run(() => ws.updateSession(s.id, { repo_url: repoUrl.trim() }), '仓库配置已更新')
  }

  const saveBranch = (branch: string) => {
    if (!isOwner) return
    run(() => ws.updateSession(s.id, { base_branch: branch }))
  }

  const saveBudget = () => {
    if (!isOwner) return
    const v = budgetStr.trim() === '' ? null : Number(budgetStr)
    if (v !== null && (Number.isNaN(v) || v < 0)) return toast('请输入有效的预算金额')
    run(() => ws.updateSession(s.id, { budget_cny: v }), '预算上限已保存')
  }

  const start = () => {
    if (!lb.selected.length) return toast('至少勾选一个 Agent 进入协作')
    if (!allReady && !confirm(`还有 ${joined - ready} 人未就绪${expected && joined < expected ? `，还差 ${expected - joined} 人未加入` : ''}。仍然开始协作？`)) return
    run(() => v12.startSession(s.id), '协作工作台已启动')
  }

  return (
    <div className="lobby">
      <div className="lobby-inner">
        <div className="steps-h">
          <span className={s.repo_url ? 'ok' : 'cur'}><span className="n">{s.repo_url ? '✓' : '1'}</span>仓库</span>
          <span className="arrow">—</span>
          <span className={joined > 1 ? 'ok' : 'cur'}><span className="n">{joined > 1 ? '✓' : '2'}</span>邀请成员</span>
          <span className="arrow">—</span>
          <span className={lb.selected.length ? 'ok' : 'cur'}><span className="n">{lb.selected.length ? '✓' : '3'}</span>挑选 Agent</span>
          <span className="arrow">—</span>
          <span className="cur"><span className="n">4</span>协作规则</span>
          <span className="arrow">—</span>
          <span><span className="n">5</span>开始</span>
        </div>

        <div className="lobby-grid-2">
          {/* 左栏：仓库、基准分支、成员与 Agent、邀请码 */}
          <div className="card panel-card">
            <div className="row">
              <h1 className="lobby-title">{s.title}</h1>
              <span className="sp" />
              <span className="badge b-warn">等待室</span>
            </div>

            <div className="field">
              <label>Git 仓库</label>
              <div className="row">
                <div className="inp-wrap grow">
                  <Icon name="branch" size={13} style={{ color: 'var(--mfg)' }} />
                  <input className="inp-bare mono" value={repoUrl} disabled={!isOwner}
                    placeholder="git@github.com:org/repo.git 或 org/repo"
                    onChange={(e) => setRepoUrl(e.target.value)}
                    onBlur={() => { if (repoUrl.trim() !== (s.repo_url ?? '')) saveRepo() }}
                    onKeyDown={(e) => { if (e.key === 'Enter') saveRepo() }} />
                </div>
                {isOwner && repoUrl.trim() !== (s.repo_url ?? '') && (
                  <button className="btn btn-quiet sm" onClick={saveRepo}>保存</button>
                )}
              </div>
            </div>

            <div className="field">
              <label>基准分支</label>
              <div className="seg" role="group" aria-label="基准分支">
                {BASE_BRANCHES.map((b) => (
                  <button key={b} aria-pressed={(s.base_branch || 'main') === b} disabled={!isOwner} onClick={() => saveBranch(b)}>
                    {b}
                  </button>
                ))}
              </div>
            </div>

            <div className="field">
              <div className="row">
                <label style={{ margin: 0 }}>成员与带入的 Agent（{ready}/{expected ?? joined} 就绪）</label>
                <span className="sp" />
                {isOwner && (
                  <select className="select xs" value={expected ?? ''} aria-label="期望人数"
                    onChange={(e) => run(() => v12.setExpected(s.id, e.target.value ? Number(e.target.value) : null))}>
                    <option value="">人数不限</option>
                    {[2, 3, 4, 5, 6, 8].map((k) => <option key={k} value={k}>共 {k} 人</option>)}
                  </select>
                )}
              </div>

              <div className="lobby-members-col">
                {byOwner.map(({ member, agents }) => {
                  const st = lb.members.find((x) => x.user_id === member.user_id)
                  const isMe = member.user_id === myId
                  return (
                    <div key={member.user_id} className="lobby-member-card">
                      <span className="pres-av">
                        <Avatar name={member.name} short={member.short} color={member.color} kind="human" />
                        <i className={member.online ? 'on' : ''} />
                      </span>
                      <div className="grow" style={{ minWidth: 0 }}>
                        <div className="row">
                          <b>{isMe ? `${member.name}（我）` : member.name}</b>
                          {member.role === 'owner' && <span className="badge" style={{ fontSize: 10 }}>房主</span>}
                          <span className="sp" />
                          <span className={`badge ${st?.ready ? 'b-ok' : 'b-warn'}`}>{st?.ready ? '✓ 就绪' : '挑选中…'}</span>
                        </div>
                        <div className="ags-row">
                          {agents.map((a) => {
                            const selected = lb.selected.includes(a.agent_id)
                            const h = HEALTH[a.health]
                            return (
                              <button key={a.agent_id} className={`agchip ${selected ? 'on' : ''}`} disabled={!isOwner || busy}
                                onClick={() => toggleSelect(a.agent_id)} title={`${a.model} · ${h.label} · 点击${selected ? '移出' : '选入'}协作池`}>
                                <span className="ag-sq" style={{ background: a.color }}>{a.short.slice(0, 1)}</span>
                                <span>{a.name}</span>
                                <small className="faint mono">{a.model.split('/').pop()}</small>
                                {selected && <Icon name="check" size={11} style={{ color: 'var(--pri)' }} />}
                              </button>
                            )
                          })}
                          {isMe && (
                            <button className="agchip dashed" onClick={() => setPicking((p) => !p)}>
                              {picking ? '完成' : '＋ 调整我的 Agent'}
                            </button>
                          )}
                          {!agents.length && !isMe && <span className="faint" style={{ fontSize: 11 }}>暂未带入 Agent</span>}
                        </div>
                        {isMe && picking && (
                          <div className="la-pick">
                            {myAgents.map((a) => {
                              const offered = me?.offered.includes(a.id) ?? false
                              return (
                                <button key={a.id} className={`tchip ${offered ? 'on' : ''}`} aria-pressed={offered}
                                  style={{ ['--seat' as string]: a.color }} onClick={() => toggleOffer(a.id)}>
                                  {offered && <Icon name="check" size={11} />}<i />{a.name}
                                  {a.capabilities && <small className="faint">({a.capabilities.input.map((x) => MODALITY_NAME[x]).join('/')})</small>}
                                </button>
                              )
                            })}
                            {!myAgents.length && <span className="faint" style={{ fontSize: 12 }}>还没有 Agent，先去「团队 Agent 池」添加。</span>}
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            {isOwner && (
              <div className="invite-box">
                <Icon name="team" size={16} style={{ color: 'var(--pri)' }} />
                <div className="grow">
                  <div className="faint" style={{ fontSize: 11 }}>房间邀请码</div>
                  <div className="invite-code-mono">{invite ? invite.code : '点击生成 6 位邀请码'}</div>
                </div>
                <div className="seg sm" role="group">
                  {[['1', '临时 24h'], ['forever', '永久']].map(([v, l]) => (
                    <button key={v} aria-pressed={ttl === v} onClick={() => { setTtl(v); if (invite) makeInvite(v) }}>{l}</button>
                  ))}
                </div>
                {invite ? (
                  <button className="btn btn-quiet sm" onClick={() => { navigator.clipboard?.writeText(invite.code).catch(() => {}); toast('邀请码已复制') }}>
                    <Icon name="copy" size={11} />复制
                  </button>
                ) : (
                  <button className="btn btn-pri sm" onClick={() => makeInvite()}>生成</button>
                )}
              </div>
            )}
          </div>

          {/* 右栏：协作规则、审批档位、预算上限、节点自检 */}
          <div className="lobby-right-col">
            <div className="card panel-card">
              <h2 className="card-h">协作规则</h2>
              <div className="rules">
                <Rule on={policy.agents_open} disabled={!isOwner} onChange={(v) => setPolicy({ agents_open: v })}
                  title="开放调用" desc="成员可调用他人共享的 Agent，费用记在归属人名下" />
                <Rule on={policy.agent_to_agent} disabled={!isOwner} onChange={(v) => setPolicy({ agent_to_agent: v })}
                  title="Agent 间自动委托" desc="允许 @委托 子任务，最多 3 层" />
                <Rule on={policy.isolated_worktree !== false} disabled={!isOwner} onChange={(v) => setPolicy({ isolated_worktree: v })}
                  title="独立 Worktree" desc="每个编码 Agent 隔离分支，由房主确认合并" />
                <Rule on={policy.memory_auto !== false} disabled={!isOwner} onChange={(v) => setPolicy({ memory_auto: v })}
                  title="共享记忆自动提炼" desc="自动提取架构约定，人工确认后入库" />
              </div>

              <div className="field">
                <label>上下文记忆策略</label>
                <div className="seg" role="group">
                  {CONTEXT_OPTS.map((o) => (
                    <button key={o.value} aria-pressed={policy.context === o.value} disabled={!isOwner}
                      onClick={() => setPolicy({ context: o.value })}>{o.label}</button>
                  ))}
                </div>
              </div>

              <div className="field">
                <label>命令审批档位</label>
                <div className="seg" role="group">
                  {APPROVAL_OPTS.map((o) => (
                    <button key={o.value} aria-pressed={approvalMode === o.value} disabled={!isOwner}
                      onClick={() => setPolicy({ approval_mode: o.value })}>{o.label}</button>
                  ))}
                </div>
              </div>

              <div className="field">
                <label>本场预算上限（CNY）</label>
                <div className="row">
                  <div className="inp-wrap grow">
                    <span className="mono faint">¥</span>
                    <input className="inp-bare mono" value={budgetStr} disabled={!isOwner} placeholder="不限"
                      onChange={(e) => setBudgetStr(e.target.value)}
                      onBlur={saveBudget}
                      onKeyDown={(e) => { if (e.key === 'Enter') saveBudget() }} />
                    <span className="faint" style={{ fontSize: 11, whiteSpace: 'nowrap' }}>超 80% 提醒房主</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="card panel-card">
              <div className="sec-t" style={{ margin: 0 }}>成员在线自检</div>
              {s.members.map((m) => (
                <div key={m.user_id} className="row" style={{ fontSize: 12 }}>
                  <span className={`dot ${m.online ? 'd-ok' : 'd-off'}`} />
                  <span>{m.name}{m.role === 'owner' ? ' · 房主' : ''}</span>
                  <span className="sp" />
                  <span className="mono faint">{m.online ? '已连接' : '离线'}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="card lobby-ready-bar">
          <div className="avs">
            {s.members.map((m) => <Avatar key={m.user_id} name={m.name} short={m.short} color={m.color} kind="human" size="sm" />)}
          </div>
          <span style={{ fontSize: 12.5 }}>
            {ready}/{joined} 成员就绪 · <b>{lb.selected.length}</b> 个已选 Agent · 审批档位 <b className="mono">{APPROVAL_OPTS.find((x) => x.value === approvalMode)?.label}</b>
          </span>
          <span className="sp" />
          {isOwner ? (
            <button className="btn btn-pri" disabled={busy || !lb.selected.length} onClick={start}>
              <Icon name="play" size={12} />{allReady ? '全员就绪 · 开始协作' : '开始协作'}
            </button>
          ) : (
            <button className={`btn ${me?.ready ? 'btn-quiet' : 'btn-pri'}`} disabled={busy} onClick={() => run(() => v12.setReady(s.id, !me?.ready))}>
              {me?.ready ? '取消就绪' : <><Icon name="check" size={12} />我已就绪</>}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function Rule({ on, title, desc, disabled, onChange }: { on: boolean; title: string; desc: string; disabled: boolean; onChange(v: boolean): void }) {
  return (
    <div className="rule-row">
      <div className="grow"><b>{title}</b><small>{desc}</small></div>
      <button className="toggle" role="switch" aria-checked={on} aria-label={title} disabled={disabled} onClick={() => onChange(!on)} />
    </div>
  )
}
