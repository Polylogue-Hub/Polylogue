import { useEffect, useMemo, useState } from 'react'
import type { CostOverview } from '../api'
import { v12 } from '../api/v12client'
import { AllBillsPanel, cny, SessionCostPanel } from '../components/CostPanels'
import { Icon } from '../components/Icon'
import { ProviderBillingPanel, WorkbenchUsagePanel } from '../components/WorkbenchUsage'

type Tab = 'overview' | 'sessions' | 'bills' | 'detail' | 'tokens'
type Range = 'week' | 'month' | 'all'
type SplitMode = 'member' | 'agent' | 'session'

const PROVIDER_META: Record<string, { label: string; color: string }> = {
  anthropic: { label: 'Anthropic', color: '#c9744a' },
  openai: { label: 'OpenAI', color: '#2f8f6f' },
  gemini: { label: 'Google', color: '#4a73d9' },
  deepseek: { label: 'DeepSeek', color: '#5b5ee0' },
  zhipu: { label: '智谱 GLM', color: '#3d6fe0' },
  moonshot: { label: 'Kimi', color: '#5d6b82' },
  dashscope: { label: '通义千问', color: '#7a52c7' },
  apikey_fan: { label: '中转站', color: '#7a52c7' },
  compatible: { label: '兼容 API', color: '#0e8a9a' },
}

export function UsagePage() {
  const [tab, setTab] = useState<Tab>('overview')
  const [range, setRange] = useState<Range>('month')
  const [split, setSplit] = useState<SplitMode>('member')
  const [overview, setOverview] = useState<CostOverview | null>(null)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (tab !== 'overview') return
    let active = true
    setErr('')
    v12.costOverview(range)
      .then((d) => { if (active) setOverview(d) })
      .catch((e: Error) => { if (active) setErr(e.message) })
    return () => { active = false }
  }, [tab, range])

  const splitRows = useMemo(() => {
    if (!overview) return []
    if (split === 'member') {
      return (overview.by_member ?? []).map((m) => ({
        id: m.user_id,
        name: m.name,
        sub: `发起 ¥${m.triggered_cny.toFixed(2)}`,
        value: m.billed_cny,
        color: m.color || '#7c8cff',
      }))
    }
    if (split === 'agent') {
      const map = new Map<string, { id: string; name: string; sub: string; value: number; color: string }>()
      for (const s of overview.sessions) {
        for (const a of s.agents) {
          const cur = map.get(a.agent_id) ?? { id: a.agent_id, name: a.name, sub: `${a.owner_name} 扣费`, value: 0, color: a.color }
          cur.value += a.cost_cny ?? 0
          map.set(a.agent_id, cur)
        }
      }
      return [...map.values()].sort((a, b) => b.value - a.value)
    }
    return overview.sessions.map((s) => ({
      id: s.session_id,
      name: s.title,
      sub: s.repo_name || '合作房间',
      value: s.total_cny ?? 0,
      color: 'var(--pri)',
    }))
  }, [overview, split])

  const maxSplit = Math.max(0.01, ...splitRows.map((r) => r.value))
  const providers = overview?.by_provider ?? []
  const providerSum = Math.max(0.01, providers.reduce((acc, p) => acc + p.cost_cny, 0))
  const avgSession = overview && overview.sessions.length ? overview.total_cny / overview.sessions.length : 0

  return (
    <section className="view">
      <div className="page">
        <div className="page-head">
          <div>
            <h1>账单与费用分摊</h1>
            <p>按成员归属、Agent 与合作房间三维追踪花费，并同步各供应商实际账单。</p>
          </div>
          <div className="seg" role="group" aria-label="视图切换">
            <button aria-pressed={tab === 'overview'} onClick={() => setTab('overview')}>分摊总览</button>
            <button aria-pressed={tab === 'sessions'} onClick={() => setTab('sessions')}>会话明细</button>
            <button aria-pressed={tab === 'bills' || tab === 'detail'} onClick={() => setTab('bills')}>供应商账单</button>
            <button aria-pressed={tab === 'tokens'} onClick={() => setTab('tokens')}>Token 账本</button>
          </div>
        </div>

        {tab === 'overview' && (
          <>
            <div className="row" style={{ marginBottom: 14 }}>
              <span className="faint" style={{ fontSize: 12 }}>统计口径：按 Agent 归属人扣费，同时记录发起调用方（caller_id）</span>
              <span className="sp" />
              <div className="seg sm" role="group">
                {(['week', 'month', 'all'] as Range[]).map((r) => (
                  <button key={r} aria-pressed={range === r} onClick={() => setRange(r)}>{{ week: '本周', month: '本月', all: '全部' }[r]}</button>
                ))}
              </div>
            </div>

            {err && <p className="error-text">{err}</p>}
            {!overview && !err && <div className="center-fill" style={{ minHeight: 180 }}>正在汇总团队费用…</div>}

            {overview && (
              <>
                <div className="bgrid">
                  <div className="card kpi">
                    <div className="l">本期团队总费用</div>
                    <div className="v">{cny(overview.total_cny)}</div>
                    <div className="dl faint">{overview.requests} 次调用</div>
                  </div>
                  <div className="card kpi">
                    <div className="l">合作房间数</div>
                    <div className="v">{overview.sessions.length}</div>
                    <div className="dl faint">均 {cny(avgSession)} / 场</div>
                  </div>
                  <div className="card kpi">
                    <div className="l">总 Token 消耗</div>
                    <div className="v">{overview.tokens >= 1e6 ? `${(overview.tokens / 1e6).toFixed(2)}M` : `${Math.round(overview.tokens / 1000)}k`}</div>
                    <div className="dl faint">{overview.unpriced_requests ? `${overview.unpriced_requests} 次未定价` : '全部已估价'}</div>
                  </div>
                  <div className="card kpi">
                    <div className="l">缓存命中率</div>
                    <div className="v" style={{ color: 'var(--ok)' }}>{Math.round((overview.cache_hit_ratio ?? 0) * 100)}%</div>
                    <div className="dl faint">缓存读 {Math.round((overview.cache_read_tokens ?? 0) / 1000)}k tok</div>
                  </div>
                </div>

                <div className="two-col">
                  <div className="card panel-card">
                    <div className="row">
                      <h2 className="card-h">分摊明细</h2>
                      <span className="sp" />
                      <div className="seg sm" role="group">
                        <button aria-pressed={split === 'member'} onClick={() => setSplit('member')}>按成员</button>
                        <button aria-pressed={split === 'agent'} onClick={() => setSplit('agent')}>按 Agent</button>
                        <button aria-pressed={split === 'session'} onClick={() => setSplit('session')}>按房间</button>
                      </div>
                    </div>
                    <div className="hbar">
                      {splitRows.map((r) => (
                        <div key={r.id} className="hbar-row">
                          <span className="hbar-lbl" title={`${r.name} · ${r.sub}`}>
                            <b>{r.name}</b>
                            <small className="faint">{r.sub}</small>
                          </span>
                          <span className="hbar-track"><i style={{ width: `${Math.max(4, (r.value / maxSplit) * 100)}%`, background: r.color }} /></span>
                          <span className="hbar-num mono">{cny(r.value)}</span>
                        </div>
                      ))}
                      {!splitRows.length && <p className="side-empty">当前时间范围暂无费用记录。</p>}
                    </div>
                  </div>

                  <div className="card panel-card">
                    <div className="row">
                      <h2 className="card-h">多供应商分布</h2>
                      <span className="sp" />
                      <button className="link-pri" onClick={() => setTab('bills')}>拉取真实账单 →</button>
                    </div>
                    {providers.length > 0 ? (
                      <>
                        <div className="stack-bar">
                          {providers.map((p) => {
                            const meta = PROVIDER_META[p.provider_id] ?? { label: p.provider_id, color: '#7c8cff' }
                            return <i key={p.provider_id} style={{ flex: Math.max(1, Math.round((p.cost_cny / providerSum) * 100)), background: meta.color }} title={`${meta.label}: ${cny(p.cost_cny)}`} />
                          })}
                        </div>
                        <div className="legend-row">
                          {providers.map((p) => {
                            const meta = PROVIDER_META[p.provider_id] ?? { label: p.provider_id, color: '#7c8cff' }
                            return <span key={p.provider_id}><i style={{ background: meta.color }} />{meta.label}</span>
                          })}
                        </div>
                        <div className="prov-list">
                          {providers.map((p) => {
                            const meta = PROVIDER_META[p.provider_id] ?? { label: p.provider_id, color: '#7c8cff' }
                            return (
                              <div key={p.provider_id} className="prov-row">
                                <b style={{ width: 88 }}>{meta.label}</b>
                                <span className="mono">{cny(p.cost_cny)}</span>
                                <span className="sp" />
                                <span className="badge">{p.requests} 次 · {Math.round(p.tokens / 1000)}k tok</span>
                              </div>
                            )
                          })}
                        </div>
                      </>
                    ) : <p className="side-empty">暂无多供应商消耗数据。</p>}
                  </div>
                </div>
              </>
            )}
          </>
        )}

        {tab === 'sessions' && <SessionCostPanel />}
        {tab === 'bills' && <AllBillsPanel onDetail={() => setTab('detail')} />}
        {tab === 'detail' && (
          <>
            <button className="link-quiet back-link" onClick={() => setTab('bills')}>
              <Icon name="back" size={14} />返回供应商账单
            </button>
            <ProviderBillingPanel />
          </>
        )}
        {tab === 'tokens' && <WorkbenchUsagePanel />}
      </div>
    </section>
  )
}
