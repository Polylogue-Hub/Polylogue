import { useEffect, useState } from 'react'
import { ws, type Agent, type PoolAgent } from '../api'
import { MODALITY_NAME } from '../api/fileKinds'
import { BUILTIN_ROLES, listCustomRoles, type RolePreset } from '../api/rolePresets'
import { v12 } from '../api/v12client'
import { AgentForm, HEALTH } from '../components/AgentForm'
import { Avatar } from '../components/Avatar'
import { Icon } from '../components/Icon'
import { timeAgo } from '../labels'
import { useSession } from '../state/session'
import { useToast } from '../state/toast'
import { useWorkspace } from '../state/workspace'

const CHANNEL = { official: '官方 API', compatible: '兼容地址', apikey_fan: '中转站 APIKEY.FAN', cli: '联通节点' } as const

/** 团队 Agent 池：来源、健康度、归属人与扣费归属、额度进度、角色预设 */
export function AgentsPage() {
  const { agents, presets, refreshAgents } = useWorkspace()
  const { user } = useSession()
  const toast = useToast()
  const [pool, setPool] = useState<PoolAgent[]>([])
  const [filter, setFilter] = useState<'all' | 'mine' | 'shared'>('all')
  const [editing, setEditing] = useState<Agent | 'new' | null>(null)
  const [testing, setTesting] = useState<string | null>(null)
  const [customRoles, setCustomRoles] = useState<RolePreset[]>([])

  const loadPool = () => {
    v12.agentPool()
      .then(setPool)
      .catch(() => {
        // 兼容旧后端 fallback
        setPool(agents.map((a) => ({
          ...a,
          owner_name: user?.name ?? '我',
          owner_short: user?.short ?? '我',
          owner_color: user?.color ?? '#f4b860',
          mine: true,
        })))
      })
  }

  useEffect(() => { loadPool() }, [agents]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { listCustomRoles().then(setCustomRoles).catch(() => {}) }, [])

  const shown = pool.filter((a) => filter === 'all' || (filter === 'mine' ? a.mine : !a.mine))
  const mineCount = pool.filter((a) => a.mine).length
  const sharedCount = pool.filter((a) => !a.mine).length

  async function test(a: PoolAgent) {
    const owned = agents.find((x) => x.id === a.id)
    if (!owned) return
    setTesting(a.id)
    try {
      const r = await ws.testAgent({ provider_id: owned.provider_id, channel: owned.channel, base_url: owned.base_url, model: owned.model, agent_id: owned.id })
      await refreshAgents()
      toast(`${a.name}：${HEALTH[r.status].label}`)
    } catch (e) { toast((e as Error).message) } finally { setTesting(null) }
  }

  async function toggleShared(a: PoolAgent) {
    if (!a.mine) return
    try {
      await ws.updateAgent(a.id, { shared: !a.shared })
      await refreshAgents()
      toast(a.shared ? `${a.name} 已设为仅自己可用` : `${a.name} 已向队友开放调用`)
    } catch (e) { toast((e as Error).message) }
  }

  async function remove(a: PoolAgent) {
    if (!confirm(`删除 ${a.name}？它会从所有合作房间移出，已完成记录保留。`)) return
    try { await ws.deleteAgent(a.id); await refreshAgents(); toast('已删除') } catch (e) { toast((e as Error).message) }
  }

  return (
    <section className="view">
      <div className="page">
        <div className="page-head">
          <div>
            <div className="row" style={{ gap: 10 }}>
              <h1>团队 Agent 池</h1>
              <span className="badge b-ok"><span className="dot d-ok" />随账号云端同步</span>
            </div>
            <p>汇集你和队友共享的协作 Agent。同一账号在电脑、手机和平板登录时自动同步全部模型配置与加密密钥。</p>
          </div>
          <button className="btn btn-pri" onClick={() => setEditing('new')}><Icon name="plus" size={14} />接入 Agent</button>
        </div>

        <div className="who-pays">
          <Icon name="bolt" size={15} style={{ color: 'var(--info)' }} />
          <span><b>计费归属原则：</b>谁的 Agent 被调用，就扣 <b>归属人</b> 的额度；组员看不到任何 API Key，所有调用在工作台时间线与账单页均有清晰溯源。</span>
        </div>

        <div className="row" style={{ marginBottom: 14, flexWrap: 'wrap' }}>
          <div className="seg" role="group">
            <button aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>全部 {pool.length}</button>
            <button aria-pressed={filter === 'mine'} onClick={() => setFilter('mine')}>我的 {mineCount}</button>
            <button aria-pressed={filter === 'shared'} onClick={() => setFilter('shared')}>队友共享 {sharedCount}</button>
          </div>
        </div>

        <div className="pool-grid">
          {shown.map((a) => {
            const h = HEALTH[a.health]
            const p = presets.find((x) => x.id === a.provider_id)
            const cost = a.month_cost_cny ?? 0
            const budget = a.monthly_budget_cny
            const pct = budget && budget > 0 ? Math.min(100, Math.round((cost / budget) * 100)) : 0
            const owned = agents.find((x) => x.id === a.id)

            return (
              <div key={a.id} className="card acard">
                <div className="acard-top">
                  <Avatar name={a.name} short={a.short} color={a.color} kind="ai" />
                  <div className="grow" style={{ minWidth: 0 }}>
                    <b>{a.name}</b>
                    <div className="faint row" style={{ fontSize: 11, gap: 4 }}>
                      <Icon name={a.channel === 'official' ? 'cloud' : 'link'} size={11} />
                      <span>{p?.label ?? a.provider_id} · {CHANNEL[a.channel] ?? a.channel}</span>
                    </div>
                  </div>
                  <span className={`badge ${h.tone === 'ok' ? 'b-ok' : h.tone === 'warn' ? 'b-warn' : h.tone === 'bad' ? 'b-red' : ''}`}>
                    <span className={`dot ${h.tone === 'ok' ? 'd-ok' : h.tone === 'warn' ? 'd-warn' : 'd-off'}`} />
                    {h.label}
                  </span>
                </div>

                <p className="acard-role">{a.role || '通用协作开发 Agent'}</p>

                <div className="tags">
                  <span className="tag mono">{a.model}</span>
                  {(a.tags ?? []).map((t) => <span key={t} className="tag">{t}</span>)}
                  {a.capabilities && <span className="tag">{a.capabilities.input.map((m) => MODALITY_NAME[m]).join(' · ')}</span>}
                </div>

                <dl className="kv">
                  <dt>归属人 / 扣费方</dt>
                  <dd>{a.mine ? `${a.owner_name}（我）` : a.owner_name}</dd>
                  <dt>本月消耗</dt>
                  <dd className="mono" style={pct >= 85 ? { color: 'var(--warn)' } : undefined}>
                    ¥{cost.toFixed(2)}{budget != null ? ` / ¥${budget.toFixed(0)}` : '（不限）'}
                  </dd>
                </dl>

                {budget != null && budget > 0 && (
                  <div className="quota">
                    <i style={{ width: `${pct}%`, background: pct >= 90 ? 'var(--bad)' : pct >= 75 ? 'var(--warn)' : 'var(--pri)' }} />
                  </div>
                )}

                <div className="row acard-foot">
                  {a.mine ? (
                    <>
                      <span className="faint" style={{ fontSize: 11 }}>{a.checked_at ? `${timeAgo(a.checked_at)}测试` : '未测试'}</span>
                      <span className="sp" />
                      <span className="faint" style={{ fontSize: 11 }}>开放队友调用</span>
                      <button className="toggle sm" role="switch" aria-checked={a.shared} aria-label="开放队友调用" onClick={() => toggleShared(a)} />
                    </>
                  ) : (
                    <>
                      <span className="faint" style={{ fontSize: 11 }}>调用时扣 {a.owner_name} 额度</span>
                      <span className="sp" />
                      <span className="badge b-ok" style={{ fontSize: 10 }}>开放调用</span>
                    </>
                  )}
                </div>

                {a.mine && owned && (
                  <div className="row acard-acts">
                    <button className="btn btn-quiet sm" onClick={() => test(a)} disabled={testing === a.id}>
                      <Icon name="pulse" size={11} />{testing === a.id ? '测试中…' : '测速'}
                    </button>
                    <button className="btn btn-quiet sm" onClick={() => setEditing(owned)}><Icon name="gear" size={11} />配置</button>
                    <span className="sp" />
                    <button className="icon-btn xs" onClick={() => remove(a)} aria-label={`删除 ${a.name}`}><Icon name="trash" size={13} /></button>
                  </div>
                )}
              </div>
            )
          })}
          {!shown.length && (
            <div className="card empty-card" style={{ gridColumn: '1 / -1' }}>
              <b>{filter === 'shared' ? '暂无队友共享的 Agent' : '还没有接入 Agent'}</b>
              <p className="faint">点击右上角「接入 Agent」，填写模型与密钥后即可带入协作房间。</p>
            </div>
          )}
        </div>

        <div className="card panel-card" style={{ marginTop: 18 }}>
          <div className="row" style={{ marginBottom: 8 }}>
            <h2 className="card-h">开发角色预设</h2>
            <span className="faint" style={{ fontSize: 12 }}>在 Agent 配置中可一键套用系统提示词与协作职责</span>
          </div>
          <table className="roletbl">
            <thead>
              <tr><th>角色</th><th>说明 / 系统提示</th><th>来源</th></tr>
            </thead>
            <tbody>
              {[...BUILTIN_ROLES.slice(0, 6), ...customRoles].map((r) => (
                <tr key={r.id}>
                  <td><b>{r.name}</b></td>
                  <td className="faint">{r.prompt}</td>
                  <td><span className={`badge ${r.builtin ? 'b-info' : 'b-pri'}`}>{r.builtin ? '内置' : '自定义'}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {editing && <AgentForm agent={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </section>
  )
}

