import { useEffect, useMemo, useState } from 'react'
import { roomLinkApi, type LinkJob, type RoomLinks as LinkState } from '../api/links'
import type { Room, User } from '../api'
import { fmtDateTime } from '../labels'

const labels: Record<LinkJob['status'], string> = {
  queued: '待领取', claimed: '等待主人审批或执行中', completed: '已完成',
  rejected: '已拒绝', failed: '失败', cancelled: '已取消',
}

export function RoomLinks({ room, user }: { room: Room; user: User }) {
  const peers = useMemo(() => room.seats.filter(s => s.kind === 'human' && s.id !== user.id), [room.seats, user.id])
  const [service] = useState(() => roomLinkApi(room.id, user, peers))
  const [expanded, setExpanded] = useState(false)
  const [state, setState] = useState<LinkState>({ agents: [], jobs: [] })
  const [peer, setPeer] = useState('')
  const [name, setName] = useState('')
  const [token, setToken] = useState('')
  const [target, setTarget] = useState('')
  const [prompt, setPrompt] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!expanded) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const next = await service.status()
        if (active) setState(next)
      } catch {
        // 下次轮询重试，保留已经显示的状态。
      }
      if (active) timer = setTimeout(poll, 2000)
    }
    void poll()
    return () => { active = false; clearTimeout(timer) }
  }, [expanded, service])

  const own = state.agents.filter(a => a.owner_id === user.id)
  const choose = state.agents.find(a => a.id === target) ?? state.agents[0]
  const selectedPeer = peers.some((person) => person.id === peer) ? peer : user.id
  const activeJob = state.jobs.some(j => j.agent_id === choose?.id && ['queued', 'claimed'].includes(j.status))

  async function act(operation: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await operation()
      setState(await service.status())
    } catch (err) {
      setError(err instanceof Error ? err.message : '联通请求失败')
    } finally {
      setBusy(false)
    }
  }

  return <details className="ins-block link-panel" onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary>联通</summary>
    {own.map(agent => <div key={agent.id} className="member-mini">
      <span>{agent.name} · {agent.online ? '在线' : '离线'}</span>
      <button type="button" className="btn btn-quiet" disabled={busy}
        onClick={() => void act(async () => { await service.disconnect(agent.id); setToken('') })}>断开</button>
    </div>)}
    <form onSubmit={e => {
      e.preventDefault()
      void act(async () => {
        setToken((await service.pair(selectedPeer, name.trim())).token)
        setName('')
      })
    }}>
      <label>谁可以调用<select value={selectedPeer} onChange={e => setPeer(e.target.value)}>
        <option value={user.id}>仅自己</option>
        {peers.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></label>
      <label>本机 Agent 名称<input value={name} maxLength={64} required onChange={e => setName(e.target.value)} /></label>
      <div>
        <button className="btn btn-quiet" disabled={busy || !name.trim()}>添加 Agent 并生成凭据</button>
      </div>
    </form>
    {token && <label>节点凭据（24 小时有效，仅供本人使用）
      <input readOnly value={token} onFocus={e => e.target.select()} />
      <button type="button" className="btn btn-quiet" onClick={() => setToken('')}>隐藏凭据</button>
    </label>}
    {state.agents.length > 0 && <form onSubmit={e => {
      e.preventDefault()
      if (choose) void act(async () => { await service.send(choose.id, prompt.trim()); setPrompt('') })
    }}>
      <label>调用 Agent<select value={choose?.id ?? ''} onChange={e => setTarget(e.target.value)}>
        {state.agents.map(a => <option key={a.id} value={a.id}>{a.owner_name} · {a.name} · {a.online ? '在线' : '离线'}</option>)}
      </select></label>
      <label>任务<textarea value={prompt} required maxLength={4000} onChange={e => setPrompt(e.target.value)} /></label>
      <button className="btn btn-ink" disabled={busy || activeJob || !choose?.online || !prompt.trim()}>提交给 Agent</button>
    </form>}
    {error && <p role="alert">{error}</p>}
    {state.jobs.map(job => <details className="link-job" key={job.id}>
      <summary>{job.sender_name} → {job.agent_name ?? state.agents.find(a => a.id === job.agent_id)?.name ?? 'Agent'} · {labels[job.status]}</summary>
      <time dateTime={job.created_at}>{fmtDateTime(job.created_at)}</time>
      <pre>{job.prompt}</pre>
      {job.result && <pre>{job.result}</pre>}
      {job.result && <button className="btn btn-quiet" type="button"
        onClick={() => setPrompt(previous => `${previous ? previous + '\n\n' : ''}${job.result}`.slice(0, 4000))}>
        用于后续任务
      </button>}
    </details>)}
  </details>
}
