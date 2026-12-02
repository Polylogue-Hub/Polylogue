import { Fragment, useEffect, useMemo, useState } from 'react'
import { ws, type AllBills, type CostOverview, type ProviderAccountBill, type SessionCost } from '../api'
import { NotReadyError, v12 } from '../api/v12client'
import { useWorkspace } from '../state/workspace'
import { Icon } from './Icon'

type Range = 'week' | 'month' | 'all'
const RANGE: Record<Range, string> = { week: '本周', month: '本月', all: '全部' }
export const cny = (v: number | null | undefined, d = 2) => (v == null ? '—' : `¥${v.toLocaleString('zh-CN', { minimumFractionDigits: d, maximumFractionDigits: d })}`)
const money = (v: number | null, cur: 'USD' | 'CNY') => (v == null ? '—' : cur === 'USD' ? `$${v.toFixed(2)}` : `¥${v.toFixed(2)}`)
const tk = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))

/* ---------------- 会话费用 ---------------- */

/** 旧后端只有 /api/workbench/usage：按会话的总数还能显示，每个 Agent 的拆分要等升级 */
async function legacyOverview(range: Range): Promise<CostOverview & { legacy: true }> {
  const u = await ws.workbenchUsage(range)
  const sessions: SessionCost[] = u.by_session.map((r) => ({
    session_id: r.id, title: r.name, space: 'team', total_cny: r.estimated_cost_cny, requests: r.requests, priced_requests: r.priced_requests,
    tokens: (r.input_tokens ?? 0) + (r.output_tokens ?? 0), agents: [], updated_at: '',
  }))
  return { legacy: true, range, total_cny: sessions.reduce((a, s) => a + (s.total_cny ?? 0), 0), requests: sessions.reduce((a, s) => a + s.requests, 0),
    unpriced_requests: sessions.reduce((a, s) => a + s.requests - s.priced_requests, 0), tokens: sessions.reduce((a, s) => a + s.tokens, 0), sessions, by_day: [] }
}

export function SessionCostPanel() {
  const [range, setRange] = useState<Range>('month')
  const [data, setData] = useState<(CostOverview & { legacy?: true }) | null>(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    setData(null); setError('')
    v12.costOverview(range).catch((e) => (e instanceof NotReadyError ? legacyOverview(range) : Promise.reject(e)))
      .then((d) => { if (live) { setData(d); setOpen(d.sessions[0]?.session_id ?? null) } })
      .catch((e: Error) => { if (live) setError(e.message) })
    return () => { live = false }
  }, [range])

  const maxDay = data ? Math.max(0.01, ...data.by_day.map((d) => d.cost_cny)) : 1
  const sorted = useMemo(() => (data ? [...data.sessions].sort((a, b) => (b.total_cny ?? -1) - (a.total_cny ?? -1)) : []), [data])
  const maxSession = Math.max(0.01, ...sorted.map((s) => s.total_cny ?? 0))

  return (
    <>
      <div className="cost-bar">
        <p className="muted">按会话汇总工作台里每次调用的预计费用，点开看每个 Agent 花了多少。实际扣费以「供应商账单」为准。</p>
        <div className="seg" role="group" aria-label="时间范围">
          {(Object.keys(RANGE) as Range[]).map((r) => <button key={r} aria-pressed={range === r} onClick={() => setRange(r)}>{RANGE[r]}</button>)}
        </div>
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
      {!data && !error && <div className="center-fill" style={{ minHeight: 200 }}>正在计算…</div>}
      {data && (
        <>
          <div className="cost-tiles">
            <div className="ct main"><span>预计花费</span><b className="num">{cny(data.total_cny)}</b><small>{RANGE[range]} · {data.sessions.length} 个会话</small></div>
            <div className="ct"><span>调用次数</span><b className="num">{data.requests.toLocaleString()}</b><small>{data.unpriced_requests ? `${data.unpriced_requests} 次没有单价，未计入` : '全部已估价'}</small></div>
            <div className="ct"><span>Token</span><b className="num">{tk(data.tokens)}</b><small>输入加输出</small></div>
            <div className="ct"><span>平均每次</span><b className="num">{cny(data.requests - data.unpriced_requests ? data.total_cny / (data.requests - data.unpriced_requests) : null, 3)}</b><small>只算已估价的调用</small></div>
          </div>

          {data.by_day.length > 0 && (
            <div className="panel cost-chart">
              <div className="cc-head"><b>每日花费</b><span className="faint">单位：元</span></div>
              <div className="cc-bars">
                {data.by_day.map((d, i) => (
                  <div key={d.date} className="cc-col" title={`${d.date}：${cny(d.cost_cny)}`}>
                    <i style={{ height: `${(d.cost_cny / maxDay) * 100}%` }} />
                    {(i % Math.ceil(data.by_day.length / 8) === 0 || i === data.by_day.length - 1) && <em>{i === data.by_day.length - 1 ? '今天' : `${Number(d.date.slice(8))}日`}</em>}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="panel cost-sessions">
            <div className="cs-row head"><span>会话</span><span>花费</span><span>调用</span><span>Token</span><span /></div>
            {sorted.map((s) => {
              const isOpen = open === s.session_id
              const sum = Math.max(0.0001, s.agents.reduce((a, x) => a + (x.cost_cny ?? 0), 0))
              return (
                <Fragment key={s.session_id}>
                  <button className={`cs-row ${isOpen ? 'open' : ''}`} onClick={() => setOpen(isOpen ? null : s.session_id)} aria-expanded={isOpen}>
                    <span className="cs-title"><span className="space-tag team">合作</span><b>{s.title}</b></span>
                    <span className="cs-amt num"><b>{s.total_cny == null ? '未定价' : cny(s.total_cny)}</b><i className="cs-meter"><em style={{ width: `${((s.total_cny ?? 0) / maxSession) * 100}%` }} /></i></span>
                    <span className="num">{s.requests}{s.priced_requests < s.requests && <small className="warn"> · {s.requests - s.priced_requests} 未定价</small>}</span>
                    <span className="num">{tk(s.tokens)}</span>
                    <span><Icon name={isOpen ? 'down' : 'chevron'} size={14} /></span>
                  </button>
                  {isOpen && (
                    <div className="cs-agents">
                      {s.agents.length ? (
                        <>
                          <div className="cs-stack" aria-hidden>{s.agents.filter((a) => a.cost_cny).map((a) => <i key={a.agent_id} style={{ width: `${((a.cost_cny ?? 0) / sum) * 100}%`, background: a.color }} />)}</div>
                          {s.agents.map((a) => (
                            <div key={a.agent_id} className="csa-row">
                              <span className="csa-name"><i style={{ background: a.color }} /><b>{a.name}</b><small className="faint">{a.owner_name} 的</small></span>
                              <span className="num">{a.cost_cny == null ? <span className="unpriced" title={a.unpriced_reason ?? ''}>未定价<Icon name="warn" size={11} /></span> : cny(a.cost_cny)}</span>
                              <span className="num faint">{a.requests} 次</span>
                              <span className="num faint">{tk(a.tokens)}</span>
                              <span className="faint csa-share">{a.cost_cny ? `${Math.round((a.cost_cny / sum) * 100)}%` : ''}</span>
                            </div>
                          ))}
                          {s.agents.some((a) => a.unpriced_reason) && <p className="faint csa-note">「未定价」：{[...new Set(s.agents.map((a) => a.unpriced_reason).filter(Boolean))].join('；')}</p>}
                        </>
                      ) : <p className="faint csa-note">每个 Agent 的花费需要后端升级到 v1.2 后显示。</p>}
                    </div>
                  )}
                </Fragment>
              )
            })}
            {!sorted.length && <p className="faint" style={{ padding: 20, textAlign: 'center' }}>这个时间范围还没有调用记录。</p>}
          </div>
          {data.legacy && <p className="note"><Icon name="warn" size={13} />当前后端还是旧版：每日走势、每个 Agent 的拆分、合作房间标识都要升级后才有。「未定价」的调用也要升级后按供应商报价补算。</p>}
        </>
      )}
    </>
  )
}

/* ---------------- 所有供应商账单 ---------------- */

/** 旧后端：只能逐个查 APIKEY.FAN；其他供应商显示「需要升级」 */
async function legacyBills(agents: ReturnType<typeof useWorkspace>['agents'], dates?: { start_date: string; end_date: string }): Promise<AllBills> {
  const groups = new Map<string, typeof agents>()
  for (const a of agents) {
    if (!a.credential.configured && a.provider_id !== 'ollama') continue
    const key = `${a.provider_id}|${a.credential.hint ?? a.id}`
    groups.set(key, [...(groups.get(key) ?? []), a])
  }
  const accounts: ProviderAccountBill[] = await Promise.all([...groups.entries()].map(async ([key, list]) => {
    const a = list[0]
    const base: ProviderAccountBill = { account_id: key, provider_id: a.provider_id, provider_label: a.provider_id === 'apikey_fan' ? 'APIKEY.FAN' : a.provider_id, key_hint: a.credential.hint,
      agent_names: list.map((x) => x.name), status: 'unsupported', message: '需要后端升级到 v1.2 才能拉取这个供应商的账单', console_url: null, currency: 'USD',
      total_cost: null, balance: null, requests: null, total_tokens: null, daily: [] }
    if (a.provider_id === 'ollama') return { ...base, status: 'ok', message: '本机模型，不产生费用', total_cost: 0 }
    if (a.provider_id !== 'apikey_fan') return base
    try {
      const b = await ws.billing(a.id, dates)
      return { ...base, status: 'ok', message: null, console_url: 'https://apikey.fan', total_cost: b.total.actual_cost_usd == null ? null : Number(b.total.actual_cost_usd),
        requests: b.total.requests, total_tokens: b.total.total_tokens, daily: b.daily.map((d) => ({ date: d.date, cost: d.actual_cost_usd == null ? null : Number(d.actual_cost_usd) })) }
    } catch (e) { return { ...base, status: 'error', message: (e as Error).message } }
  }))
  const end = new Date().toISOString().slice(0, 10)
  return { start_date: dates?.start_date ?? new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10), end_date: dates?.end_date ?? end, usd_cny_rate: 7.2, accounts }
}

const STATUS: Record<ProviderAccountBill['status'], { label: string; tone: string }> = {
  ok: { label: '已同步', tone: 'ok' }, error: { label: '拉取失败', tone: 'bad' }, unsupported: { label: '无法自动拉取', tone: 'mute' }, subscription: { label: '订阅', tone: 'sub' },
}

export function AllBillsPanel({ onDetail }: { onDetail(): void }) {
  const { agents } = useWorkspace()
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [data, setData] = useState<AllBills | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [legacy, setLegacy] = useState(false)

  async function load() {
    if (Boolean(start) !== Boolean(end) || (start && end && start > end)) return setError('起止日期要么都填，要么都留空（默认最近 30 天）')
    setBusy(true); setError('')
    const dates = start && end ? { start_date: start, end_date: end } : undefined
    try { setData(await v12.allBills(dates)); setLegacy(false) }
    catch (e) {
      if (e instanceof NotReadyError) { setData(await legacyBills(agents, dates)); setLegacy(true) }
      else setError((e as Error).message)
    } finally { setBusy(false) }
  }
  useEffect(() => { load() }, [agents.length]) // eslint-disable-line react-hooks/exhaustive-deps

  const totalUsd = data ? data.accounts.reduce((a, x) => a + (x.status === 'ok' && x.currency === 'USD' ? x.total_cost ?? 0 : 0), 0) : 0
  const totalCny = data ? data.accounts.reduce((a, x) => a + (x.status === 'ok' && x.currency === 'CNY' ? x.total_cost ?? 0 : 0), 0) : 0
  const synced = data?.accounts.filter((x) => x.status === 'ok').length ?? 0

  return (
    <>
      <div className="cost-bar">
        <p className="muted">一次拉取所有已保存 Key 的账单。同一把 Key 只算一次，即使多个 Agent 共用它。</p>
        <div className="bill-range">
          <input className="input sm" type="date" value={start} max={end || undefined} onChange={(e) => setStart(e.target.value)} aria-label="起始日期" />
          <span className="faint">至</span>
          <input className="input sm" type="date" value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} aria-label="结束日期" />
          <button className="btn btn-ink" onClick={load} disabled={busy}><Icon name="retry" size={14} />{busy ? '正在拉取…' : '拉取全部账单'}</button>
        </div>
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
      {data && (
        <>
          <div className="cost-tiles">
            <div className="ct main"><span>实际扣费合计</span><b className="num">{cny(totalUsd * data.usd_cny_rate + totalCny)}</b><small>{totalUsd ? `$${totalUsd.toFixed(2)} 按 ${data.usd_cny_rate} 折算` : ''}{totalUsd && totalCny ? ' + ' : ''}{totalCny ? `¥${totalCny.toFixed(2)}` : ''}{!totalUsd && !totalCny ? '没有可汇总的账单' : ''}</small></div>
            <div className="ct"><span>账户</span><b className="num">{synced} / {data.accounts.length}</b><small>已同步 / 全部</small></div>
            <div className="ct"><span>区间</span><b className="num" style={{ fontSize: 17 }}>{data.start_date.slice(5)} 至 {data.end_date.slice(5)}</b><small>北京时间</small></div>
          </div>
          <div className="bill-grid">
            {data.accounts.map((a) => {
              const st = STATUS[a.status]
              const max = Math.max(0.0001, ...a.daily.map((d) => d.cost ?? 0))
              return (
                <div key={a.account_id} className={`bill-card ${a.status}`}>
                  <div className="bc-head">
                    <div className="grow"><b>{a.provider_label}</b><small className="faint">{a.key_hint ? <span className="mono">{a.key_hint}</span> : null}{a.key_hint ? ' · ' : ''}{a.agent_names.join('、')}</small></div>
                    <span className={`bc-status ${st.tone}`}>{st.label}</span>
                  </div>
                  <div className="bc-nums">
                    <div><span>扣费</span><b className="num">{money(a.total_cost, a.currency)}</b></div>
                    {a.balance != null && <div><span>余额</span><b className="num">{money(a.balance, a.currency)}</b></div>}
                    {a.requests != null && <div><span>请求</span><b className="num">{a.requests.toLocaleString()}</b></div>}
                    {a.total_tokens != null && <div><span>Token</span><b className="num">{tk(a.total_tokens)}</b></div>}
                  </div>
                  {a.daily.length > 1 && <div className="bc-spark" aria-hidden>{a.daily.map((d) => <i key={d.date} style={{ height: `${((d.cost ?? 0) / max) * 100}%` }} title={`${d.date} ${money(d.cost, a.currency)}`} />)}</div>}
                  {a.message && <p className="bc-msg">{a.message}</p>}
                  <div className="bc-foot">
                    {a.console_url && <a className="link-quiet" href={a.console_url} target="_blank" rel="noreferrer">打开供应商后台<Icon name="chevron" size={12} /></a>}
                    {a.provider_id === 'apikey_fan' && a.status === 'ok' && <button className="link-quiet" onClick={onDetail}>每日与按模型明细</button>}
                  </div>
                </div>
              )
            })}
            {!data.accounts.length && <p className="faint">还没有保存过 API Key。去「我的 Agent」添加后再来拉取。</p>}
          </div>
          {legacy && <p className="note"><Icon name="warn" size={13} />当前后端还是旧版，只能自动拉取 APIKEY.FAN。OpenAI、Anthropic、DeepSeek 等账单和余额要升级后端后才能拉取。</p>}
        </>
      )}
    </>
  )
}
