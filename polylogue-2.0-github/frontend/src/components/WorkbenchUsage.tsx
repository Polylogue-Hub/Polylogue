import { useEffect, useState, type FormEvent } from 'react'
import { USE_MOCK, ws, type ProviderBill, type ProviderBillRow, type ProviderPricing, type UsageRange, type WorkbenchUsage } from '../api'
import { useWorkspace } from '../state/workspace'

const ranges = { week: '本周', month: '本月', all: '全部' } as const
const number = (value: number | null) => value == null ? '—' : value.toLocaleString('zh-CN')
const dollars = (value: string | null) => value == null ? '暂无数据' : `$${value}`

export function WorkbenchUsagePanel() {
  const [range, setRange] = useState<UsageRange>('month')
  const [usage, setUsage] = useState<WorkbenchUsage | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    setUsage(null)
    setError('')
    ws.workbenchUsage(range).then((data) => { if (active) setUsage(data) })
      .catch((e: Error) => { if (active) setError(e.message) })
    return () => { active = false }
  }, [range])

  return (
    <>
      <div className="billing-controls">
        <p className="muted">统计你通过工作台发起的调用。预估费用仅汇总有报价的请求。</p>
        <div className="seg" role="group" aria-label="工作台时间范围">
          {(Object.keys(ranges) as UsageRange[]).map((item) => (
            <button key={item} aria-pressed={range === item} onClick={() => setRange(item)}>{ranges[item]}</button>
          ))}
        </div>
      </div>
      {USE_MOCK && <p className="muted">当前显示示例用量。</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
      {!usage && !error && <p role="status">正在读取用量…</p>}
      {usage && ([['按 Agent', usage.by_agent], ['按会话', usage.by_session]] as const).map(([title, rows]) => (
        <section className="panel billing-panel" key={title}>
          <h2>{title}</h2>
          {!rows.length ? <p className="muted">这个时间范围暂无调用记录。</p> : (
            <div className="pv-table-wrap"><table className="pv-table">
              <thead><tr><th>名称</th><th>请求</th><th>已记录用量</th><th>输入 Token</th><th>输出 Token</th>
                <th>缓存读取</th><th>缓存写入</th><th>预计费用（元）</th><th>已估价</th></tr></thead>
              <tbody>{rows.map((row) => <tr key={row.id}>
                <th scope="row">{row.name}</th><td>{number(row.requests)}</td>
                <td>{row.measured_requests}/{row.requests}</td><td>{number(row.input_tokens)}</td>
                <td>{number(row.output_tokens)}</td><td>{number(row.cache_read_tokens)}</td>
                <td>{number(row.cache_creation_tokens)}</td>
                <td title={row.estimated_cost_cny == null ? '这个模型没有公开单价（例如 APIKEY.FAN、兼容地址）。后端升级后按供应商报价补算' : ''}>{row.estimated_cost_cny == null ? <span className="unpriced">未定价</span> : row.estimated_cost_cny.toLocaleString('zh-CN', { maximumFractionDigits: 4 })}</td>
                <td>{row.priced_requests}/{row.requests}</td>
              </tr>)}</tbody>
            </table></div>
          )}
        </section>
      ))}
    </>
  )
}

function BillTable({ title, label, rows }: { title: string; label: string; rows: [string, ProviderBillRow][] }) {
  return (
    <section className="panel billing-panel">
      <h2>{title}</h2>
      {!rows.length ? <p className="muted">供应商未返回明细。</p> : (
        <div className="pv-table-wrap"><table className="pv-table">
          <thead><tr><th>{label}</th><th>请求</th><th>输入 Token</th><th>输出 Token</th><th>总 Token</th>
            <th>缓存读取</th><th>缓存写入</th><th>实际扣费（美元）</th></tr></thead>
          <tbody>{rows.map(([name, row], index) => <tr key={`${name}-${index}`}>
            <th scope="row">{name}</th><td>{number(row.requests)}</td><td>{number(row.input_tokens)}</td>
            <td>{number(row.output_tokens)}</td><td>{number(row.total_tokens)}</td><td>{number(row.cache_read_tokens)}</td>
            <td>{number(row.cache_creation_tokens)}</td><td>{dollars(row.actual_cost_usd)}</td>
          </tr>)}</tbody>
        </table></div>
      )}
    </section>
  )
}

export function ProviderBillingPanel() {
  const { agents } = useWorkspace()
  const eligible = agents.filter((agent) => agent.provider_id === 'apikey_fan' && agent.credential.configured
    && /^https:\/\/(api\.)?apikey\.fan\/v1\/?$/.test(agent.base_url))
  const [selection, setSelection] = useState('')
  const agentId = eligible.some((agent) => agent.id === selection) ? selection : eligible[0]?.id ?? ''
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [bill, setBill] = useState<ProviderBill | null>(null)
  const [pricing, setPricing] = useState<ProviderPricing | null>(null)
  const [busy, setBusy] = useState(false)
  const [loadingPrices, setLoadingPrices] = useState(false)
  const [error, setError] = useState('')
  const [pricingError, setPricingError] = useState('')

  async function query(event: FormEvent) {
    event.preventDefault()
    setError('')
    setBill(null)
    if (!agentId) return
    if (Boolean(start) !== Boolean(end) || (start && end && start > end)) {
      setError('请填写起始与结束日期，或留空以查询最近 30 天。')
      return
    }
    setBusy(true)
    try { setBill(await ws.billing(agentId, start && end ? { start_date: start, end_date: end } : undefined)) }
    catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }

  async function loadPrices() {
    setLoadingPrices(true)
    setPricingError('')
    try { setPricing(await ws.providerPricing()) }
    catch (e) { setPricingError((e as Error).message) }
    finally { setLoadingPrices(false) }
  }

  return (
    <>
      <section className="panel billing-panel">
        <h2>APIKEY.FAN 账单</h2>
        <p className="muted">覆盖这把 Key 在各应用中的调用。多个 Agent 共用一把 Key 时，账单相同。</p>
        {eligible.length === 0 ? <p className="muted">先在「我的 Agent」中保存 APIKEY.FAN 的 API Key。</p> : (
          <form className="billing-controls" onSubmit={query}>
            <label>Agent<select className="select" value={agentId} disabled={busy} onChange={(e) => { setSelection(e.target.value); setBill(null); setError('') }}>
              {eligible.map((agent) => <option key={agent.id} value={agent.id}>{agent.name} · {agent.model}</option>)}
            </select></label>
            <label>起始日期<input className="input" type="date" value={start} max={end || undefined} disabled={busy} onChange={(e) => setStart(e.target.value)} /></label>
            <label>结束日期<input className="input" type="date" value={end} min={start || undefined} disabled={busy} onChange={(e) => setEnd(e.target.value)} /></label>
            <button className="btn btn-ink" type="submit" disabled={busy}>{busy ? '正在查询…' : '查询账单'}</button>
            <small className="muted">日期留空时查最近 30 天，按北京时间。</small>
          </form>
        )}
        {error && <p className="error-text" role="alert">{error}</p>}
        {bill && <div className="billing-total" aria-live="polite">
          <div><span className="muted">{bill.simulated ? '模拟账单' : '实际扣费（美元）'}</span><strong>{dollars(bill.total.actual_cost_usd)}</strong></div>
          <div><span className="muted">请求数</span><strong>{number(bill.total.requests)}</strong></div>
          <div><span className="muted">总 Token</span><strong>{number(bill.total.total_tokens)}</strong></div>
          <div><span className="muted">查询区间</span><strong>{bill.start_date} 至 {bill.end_date}</strong></div>
        </div>}
      </section>
      {bill && <>
        <BillTable title="每日明细" label="日期" rows={bill.daily.map((day) => [day.date, day])} />
        <BillTable title="按模型" label="模型" rows={bill.models.map((model) => [model.model, model])} />
      </>}
      <section className="panel billing-panel">
        <div className="billing-controls">
          <h2>供应商分组报价</h2>
          <button className="btn btn-quiet" disabled={loadingPrices} onClick={loadPrices}>
            {loadingPrices ? '正在读取…' : '读取分组报价'}
          </button>
        </div>
        <p className="muted">分组倍率来自公开报价。各模型的单位价格和计费档位见供应商价格页。</p>
        <a href="https://apikey.fan/pricing" target="_blank" rel="noreferrer">打开 APIKEY.FAN 价格页</a>
        {pricingError && <p className="error-text" role="alert">{pricingError}</p>}
        {pricing?.simulated && <p className="muted">当前是模拟模式。</p>}
        {pricing && (pricing.groups.length ? <div className="pv-table-wrap"><table className="pv-table">
          <thead><tr><th>分组</th><th>标价倍率</th><th>模型</th></tr></thead>
          <tbody>{pricing.groups.map((group) => <tr key={group.id}><th scope="row">{group.name}</th>
            <td>{group.rate_multiplier == null ? '—' : `${group.rate_multiplier}×`}</td>
            <td className="billing-models">{group.models.join('、') || '—'}</td>
          </tr>)}</tbody>
        </table></div> : <p className="muted">暂无可显示的分组报价。</p>)}
      </section>
    </>
  )
}
