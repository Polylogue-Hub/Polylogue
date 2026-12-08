import { useEffect, useMemo, useRef, useState } from 'react'
import { runnerApi, type AgentRun, type AgentRunEvent, type RunnerEvent, type Session } from '../api'
import { runInProgress, runStatus as labels, unpublishedReason } from './RunCard'

type Subscribe = (fn: (event: RunnerEvent) => void) => () => void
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

export function AgentRunPanel({ room, userId, runs, version, subscribe, focusRun }: {
  room: Session; userId: string; runs: AgentRun[]; version: number; subscribe: Subscribe
  focusRun?: { id: string } | null
}) {
  const [saved, setSaved] = useState<AgentRun[]>([])
  const [selected, setSelected] = useState('')
  const [error, setError] = useState('')
  const [copied, setCopied] = useState('')
  useEffect(() => {
    let valid = true
    runnerApi.list(room.id).then(history => {
      if (valid) setSaved(history)
    }).catch(e => { if (valid) setError(e.message) })
    return () => { valid = false }
  }, [room.id, version])
  useEffect(() => {
    if (focusRun) setSelected(focusRun.id)
  }, [focusRun])
  const all = useMemo(() => {
    const map = new Map(saved.map(r => [r.id, r]))
    runs.forEach(r => { if (r.last_seq >= (map.get(r.id)?.last_seq ?? 0)) map.set(r.id, r) })
    return [...map.values()].sort((a,b) => b.created_at.localeCompare(a.created_at))
  }, [runs, saved])
  const tasks = new Map<string, AgentRun[]>()
  all.forEach(r => tasks.set(r.task_id || r.id, [...(tasks.get(r.task_id || r.id) || []), r]))
  const chosen = all.find(r => r.id === selected) || all[0]
  const remember = (r: AgentRun) => setSaved(prev => [...prev.filter(x => x.id !== r.id), r])
  // 运行由 Work 区的发言框发起；接手走运行卡片上的「接着做」。
  return <section className="col gap3"><h3>Agent 运行</h3>
    {error && <p role="alert">{error}</p>}
    {all.length > 0 && <label>运行记录 <select value={chosen?.id} onChange={e => setSelected(e.target.value)}>
      {[...tasks.values()].map(group => group.length === 1
        ? <option key={group[0].id} value={group[0].id}>{labels[group[0].status]} · {group[0].prompt.slice(0,42)}</option>
        : <optgroup key={group[0].task_id} label={'任务 ' + group[0].work_branch.split('/').pop() + '（' + group.length + ' 次运行）'}>
          {group.map(r => <option key={r.id} value={r.id}>{labels[r.status]} · {r.prompt.slice(0,42)}</option>)}</optgroup>)}</select></label>}
    {chosen && <><b>{labels[chosen.status]} · {chosen.runner_name}</b><p>{chosen.prompt}</p>
      {runInProgress(chosen) && [room.owner_id, chosen.created_by].includes(userId) &&
        <button className="btn sm" disabled={Boolean(chosen.cancel_requested_at)} onClick={() => runnerApi.cancel(room.id, chosen.id).then(remember).catch(e => setError(e.message))}>
          {chosen.cancel_requested_at ? '正在取消' : '取消运行'}</button>}
      <Timeline key={chosen.id} run={chosen} subscribe={subscribe} version={version} />
      {chosen.error && <p role="alert">{chosen.error.code} · {chosen.error.message}</p>}
      {chosen.result && <div className="card col gap2"><b>运行结果</b><code>{chosen.work_branch}</code>
        <code>{chosen.result.head_sha}</code><small>{chosen.result.commits} 个提交 · {chosen.result.files_changed} 个文件 · +{chosen.result.additions} / −{chosen.result.deletions}</small>
        <p>{chosen.result.final_message}</p>{chosen.result.diff_preview && <details><summary>查看 diff</summary>
          <pre style={{ overflow: 'auto' }}>{chosen.result.diff_preview}</pre></details>}
        {chosen.handoff ? <div className="col gap2"><b>已推送，可以交接</b>
          {chosen.handoff.path && <small>交接文档：<code>{chosen.handoff.path}</code></small>}
          <pre style={{ overflow: 'auto', margin: 0 }}>{chosen.handoff.pull_command}</pre>
          <div className="row gap2"><button type="button" className="btn sm" onClick={() => navigator.clipboard.writeText(chosen.handoff!.pull_command)
            .then(() => setCopied(chosen.id), () => setError('复制失败，请手动选择命令复制'))}>{copied === chosen.id ? '已复制' : '复制拉取命令'}</button>
            {chosen.handoff.compare_url && <a className="btn sm" href={chosen.handoff.compare_url} target="_blank" rel="noreferrer">在 GitHub 上开 PR</a>}</div></div>
          : null}</div>}
      {!chosen.handoff && !runInProgress(chosen) && <small>{unpublishedReason(chosen)}</small>}
    </>}
  </section>
}
