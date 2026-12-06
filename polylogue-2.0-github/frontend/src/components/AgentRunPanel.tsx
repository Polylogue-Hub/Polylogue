import { useEffect, useMemo, useRef, useState } from 'react'
import { runnerApi, type AgentRun, type AgentRunEvent, type Runner, type RunnerEvent, type Session } from '../api'

type Subscribe = (fn: (event: RunnerEvent) => void) => () => void
const labels: Record<AgentRun['status'], string> = {
  queued: '排队中', claimed: '已领取', running: '运行中', succeeded: '已完成', failed: '失败', cancelled: '已取消',
}
function Timeline({ run, version, subscribe }: { run: AgentRun; version: number; subscribe: Subscribe }) {
  const rows = useRef(new Map<number, AgentRunEvent>())
  const cursor = useRef(0)
  const [events, setEvents] = useState<AgentRunEvent[]>([])
  const [deltas, setDeltas] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const completed = useRef(new Set<string>())
  useEffect(() => {
    let active = true
    let fetching = false
    const merge = (incoming: AgentRunEvent[]) => {
      for (const e of incoming) {
        rows.current.set(e.seq, e)
        if (e.type === 'item.completed' && e.item) completed.current.add(e.item.id)
      }
      while (rows.current.has(cursor.current + 1)) cursor.current++
      setEvents([...rows.current.values()].sort((a, b) => a.seq - b.seq))
    }
    const catchUp = async () => {
      if (fetching) return
      fetching = true
      try {
        while (active) {
          const page = await runnerApi.events(run.session_id, run.id, cursor.current)
          if (!active) return
          merge(page.events)
          if (!page.events.length || cursor.current >= page.last_seq) break
        }
        if (active) setError('')
      } catch (err) { if (active) setError((err as Error).message) } finally { fetching = false }
    }
    const off = subscribe(e => {
      if (e.type === 'agent_run' || e.agent_run_id !== run.id) return
      if (e.type === 'agent_run_event') {
        merge([e.event])
        if (e.event.seq > cursor.current) void catchUp()
      } else if (!completed.current.has(e.item_id)) {
        const key = e.item_id + '/' + e.channel
        setDeltas(prev => ({ ...prev, [key]: ((prev[key] || '') + e.text).slice(-8000) }))
      }
    })
    void catchUp()
    return () => { active = false; off() }
  }, [run.id, run.session_id, version, subscribe])
  return <div className="col gap2">
    {error && <p role="alert">{error}</p>}
    {run.events_truncated && <small>事件已达到保留上限。</small>}
    {events.map(e => {
      const item = e.item
      if (item && e.type === 'item.started' && completed.current.has(item.id)) return null
      const body = item ? (e.type === 'item.completed' ? (item.text || item.output_tail) :
        (deltas[item.id + '/text'] || deltas[item.id + '/output'] || item.text || item.output_tail)) : null
      return <div key={e.seq}><small className="faint">#{e.seq} · {e.type}</small>
        <div>{item?.title || e.message || (e.status && labels[e.status]) || e.request?.decision ||
          (e.usage && ('输入 ' + e.usage.input_tokens + ' · 输出 ' + e.usage.output_tokens))}</div>
        {body && <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{body}</pre>}
        {item?.files?.map(f => <small key={f.path}>{f.change} {f.path} </small>)}
      </div>
    })}
  </div>
}

export function AgentRunPanel({ room, userId, runs, version, subscribe }: {
  room: Session; userId: string; runs: AgentRun[]; version: number; subscribe: Subscribe
}) {
  const [devices, setDevices] = useState<Runner[]>([])
  const [saved, setSaved] = useState<AgentRun[]>([])
  const [selected, setSelected] = useState('')
  const [deviceId, setDevice] = useState('')
  const [workspace, setWorkspace] = useState('')
  const [driver, setDriver] = useState('')
  const [prompt, setPrompt] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const requestId = useRef({ key: '', id: '' })
  useEffect(() => {
    let valid = true
    Promise.all([runnerApi.devices(), runnerApi.list(room.id)]).then(([items, history]) => {
      if (valid) { setDevices(items); setSaved(history) }
    }).catch(e => { if (valid) setError(e.message) })
    return () => { valid = false }
  }, [room.id, version])
  const all = useMemo(() => {
    const map = new Map(saved.map(r => [r.id, r]))
    runs.forEach(r => { if (r.last_seq >= (map.get(r.id)?.last_seq ?? 0)) map.set(r.id, r) })
    return [...map.values()].sort((a,b) => b.created_at.localeCompare(a.created_at))
  }, [runs, saved])
  const online = devices.filter(d => d.online && !d.revoked_at)
  const device = online.find(d => d.id === deviceId) || online[0]
  const ws = device?.workspaces.find(w => w.id === workspace) || device?.workspaces[0]
  const available = device?.drivers.filter(d => d.available) || []
  const drv = available.find(d => d.name === driver) || available[0]
  const chosen = all.find(r => r.id === selected) || all[0]
  const remember = (r: AgentRun) => setSaved(prev => [...prev.filter(x => x.id !== r.id), r])
  return <section className="col gap3"><h3>Agent 运行</h3>
    <form className="col gap2" onSubmit={async e => {
      e.preventDefault()
      if (!device || !ws || !drv) return
      const form = new FormData(e.currentTarget)
      const input = { runner_id: device.id, workspace_id: ws.id, driver: drv.name, prompt: prompt.trim(),
        base_ref: String(form.get('base') || room.base_branch || 'main'), model: String(form.get('model') || '') || undefined,
        mode: form.get('mode') as 'read_only' | 'workspace_write', timeout_s: Number(form.get('timeout')) }
      const key = JSON.stringify(input)
      if (requestId.current.key !== key) requestId.current = { key, id: crypto.randomUUID() }
      setBusy(true); setError('')
      try {
        const run = await runnerApi.create(room.id, { ...input, client_id: requestId.current.id })
        remember(run); setSelected(run.id); setPrompt(''); requestId.current.key = ''
      } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
    }}>
      <label>设备 <select value={device?.id || ''} onChange={e => setDevice(e.target.value)}>
        {online.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
      {!online.length && <small>请在设置中添加设备并启动 Runner。</small>}
      <button type="button" className="btn sm" onClick={() => runnerApi.devices().then(setDevices).catch(e => setError(e.message))}>刷新设备</button>
      <label>工作区 <select value={ws?.id || ''} onChange={e => setWorkspace(e.target.value)}>
        {device?.workspaces.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
      <label>Driver <select value={drv?.name || ''} onChange={e => setDriver(e.target.value)}>
        {available.map(d => <option key={d.name}>{d.name}</option>)}</select></label>
      <textarea aria-label="运行任务" placeholder="描述要在仓库中完成的任务" required maxLength={15000} value={prompt} onChange={e => setPrompt(e.target.value)} />
      <details><summary>执行设置</summary><div className="col gap2">
        <label>基准分支 <input name="base" defaultValue={room.base_branch || 'main'} /></label>
        <label>模型 <input name="model" placeholder="使用 Driver 默认模型" /></label>
        <label>权限 <select name="mode" defaultValue="workspace_write"><option value="workspace_write">允许修改工作区</option><option value="read_only">只读</option></select></label>
        <label>超时（秒） <input name="timeout" type="number" min={60} max={7200} defaultValue={1800} required /></label>
      </div></details>
      <button className="btn btn-primary sm" disabled={busy || !prompt.trim() || !ws || !drv || room.phase === 'lobby'}>下发运行</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {all.length > 0 && <label>运行记录 <select value={chosen?.id} onChange={e => setSelected(e.target.value)}>
      {all.map(r => <option key={r.id} value={r.id}>{labels[r.status]} · {r.prompt.slice(0,42)}</option>)}</select></label>}
    {chosen && <><b>{labels[chosen.status]} · {chosen.runner_name}</b><p>{chosen.prompt}</p>
      {['queued','claimed','running'].includes(chosen.status) && [room.owner_id, chosen.created_by].includes(userId) &&
        <button className="btn sm" disabled={Boolean(chosen.cancel_requested_at)} onClick={() => runnerApi.cancel(room.id, chosen.id).then(remember).catch(e => setError(e.message))}>
          {chosen.cancel_requested_at ? '正在取消' : '取消运行'}</button>}
      <Timeline key={chosen.id} run={chosen} subscribe={subscribe} version={version} />
      {chosen.error && <p role="alert">{chosen.error.code} · {chosen.error.message}</p>}
      {chosen.result && <div className="card col gap2"><b>运行结果</b><code>{chosen.work_branch}</code>
        <code>{chosen.result.head_sha}</code><small>{chosen.result.commits} 个提交 · {chosen.result.files_changed} 个文件 · +{chosen.result.additions} / −{chosen.result.deletions}</small>
        <p>{chosen.result.final_message}</p>{chosen.result.diff_preview && <details><summary>查看 diff</summary>
          <pre style={{ overflow: 'auto' }}>{chosen.result.diff_preview}</pre></details>}</div>}
    </>}
  </section>
}
