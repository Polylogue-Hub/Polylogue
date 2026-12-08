import { useRef, useState } from 'react'
import { runnerApi, type Runner, type RunnerAgent, type RunnerAgentInput, type SessionAgent } from '../api'

const examples = [
  ['规划', '你负责规划，不写实现代码。分析需求，给出技术方案（要改哪些文件、怎么改）和可以逐条核对的验收标准。不要修改仓库里的文件，把完整方案写在最终回复里，它会被保存为交接文档交给执行方。'],
  ['执行', '你负责执行并自测。先读交接文档里的方案和验收标准，按方案实现，补上必要的测试并运行。最终回复里写明：改了什么、跑了哪些测试及结果、与方案不一致的地方、没有完成或没有验证的部分。'],
  ['检测', '你负责检测，不修改代码。先读交接文档里的方案和执行方的报告，然后做三件事：审查代码改动；按验收标准逐条验证功能，能运行的测试都运行；检查安全问题。最终回复的第一行写「结论：通过」或「结论：需要返工」，后面逐条列出问题和依据。'],
]

const blank: RunnerAgentInput = { name: '', role: '', runner_id: '', workspace_id: '', driver: '', model: null }

/** N4：新建表单在设备列表到了之后再填默认的设备、工作区和 Driver；已经选了设备就不动。 */
export function withDeviceDefaults(draft: RunnerAgentInput, devices: Runner[]): RunnerAgentInput {
  if (draft.runner_id) return draft
  const first = devices[0]
  return { ...draft, runner_id: first?.id ?? '', workspace_id: first?.workspaces[0]?.id ?? '',
    driver: first?.drivers[0]?.name ?? '' }
}

export function RunnerAgents({ roomId, userId, agents, models, refresh }: {
  roomId: string
  userId: string
  agents: RunnerAgent[]
  models: SessionAgent[]
  refresh(): Promise<RunnerAgent[]>
}) {
  const [devices, setDevices] = useState<Runner[]>([])
  const [loadingDevices, setLoadingDevices] = useState(false)
  const loadSeq = useRef(0)
  const [editing, setEditing] = useState<'new' | RunnerAgent | null>(null)
  const [draft, setDraft] = useState<RunnerAgentInput>(blank)
  const [borrowing, setBorrowing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const mine = agents.filter(a => a.owner_id === userId)
  const others = agents.filter(a => a.owner_id !== userId)
  const device = devices.find(d => d.id === draft.runner_id)
  const availableModels = models.filter(model => model.provider_id !== 'anthropic')
  const missingModel = draft.borrow_model_id && !availableModels.some(model => model.agent_id === draft.borrow_model_id)

  // N4：每次打开「新建」或「编辑」都重新取一次设备列表，表单开着时新登记的设备下次打开就能看到。
  function loadDevices(agent: 'new' | RunnerAgent) {
    const seq = ++loadSeq.current
    setLoadingDevices(true)
    runnerApi.devices().then(items => {
      if (seq !== loadSeq.current) return
      const list = items.filter(d => !d.revoked_at)
      setDevices(list)
      if (agent === 'new') setDraft(current => withDeviceDefaults(current, list))
    }).catch(e => {
      if (seq === loadSeq.current) setError('读取设备失败：' + (e as Error).message)
    }).finally(() => {
      if (seq === loadSeq.current) setLoadingDevices(false)
    })
  }

  function edit(agent: 'new' | RunnerAgent) {
    setError('')
    setEditing(agent)
    setBorrowing(agent !== 'new' && Boolean(agent.borrow_model?.id ?? agent.borrow_model_id))
    if (agent === 'new') {
      setDraft(blank)
    } else {
      const { name, role, runner_id, workspace_id, driver, model, borrow_model } = agent
      setDraft({ name, role, runner_id, workspace_id, driver, model,
        borrow_model_id: borrow_model?.id ?? agent.borrow_model_id })
    }
    loadDevices(agent)
  }

  async function save() {
    if (!editing || busy) return
    setBusy(true)
    setError('')
    try {
      const input = borrowing ? { ...draft, model: null } : { ...draft, borrow_model_id: null }
      if (editing === 'new') await runnerApi.createAgent(roomId, input)
      else await runnerApi.updateAgent(roomId, editing.id, input)
      setEditing(null)
      await refresh()
    } catch (err) { setError((err as Error).message) }
    finally { setBusy(false) }
  }

  async function remove(agent: RunnerAgent) {
    if (busy || !window.confirm('删除 Runner Agent @' + agent.name + '？')) return
    setBusy(true)
    setError('')
    try {
      await runnerApi.removeAgent(roomId, agent.id)
      if (editing !== 'new' && editing?.id === agent.id) setEditing(null)
      await refresh()
    } catch (err) { setError((err as Error).message) }
    finally { setBusy(false) }
  }

  return <section className="col gap3">
    <div className="row gap2">
      <h3 className="grow">我的 Runner Agent</h3>
      <button type="button" className="btn sm" disabled={busy || mine.length >= 8} onClick={() => edit('new')}>新建</button>
    </div>
    {mine.map(agent => <div className="wt-card" key={agent.id}>
      <div className="row gap2"><b className="grow">@{agent.name}</b><small>{agent.online ? '在线' : '离线'}</small></div>
      <small>{agent.runner_name ?? '设备不可用'} · {agent.workspace_name ?? '工作区不可用'} · {agent.driver}
        {' · '}{agent.borrow_model
          ? `模型：${agent.borrow_model.name ?? '已移除'}（借用 ${agent.borrow_model.owner_name ?? '未知成员'}）`
          : agent.model ?? '默认模型'}</small>
      <div className="row gap2">
        <button type="button" className="btn btn-quiet sm" disabled={busy} onClick={() => edit(agent)}>编辑</button>
        <button type="button" className="btn btn-quiet sm" disabled={busy} onClick={() => void remove(agent)}>删除</button>
      </div>
    </div>)}
    {editing && <form className="wt-card" onSubmit={event => { event.preventDefault(); void save() }}>
      <label>名称 <input required value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
      <label className="col gap2">分工说明<textarea required rows={4} value={draft.role}
        onChange={e => setDraft({ ...draft, role: e.target.value })} /></label>
      <div className="row gap2">{examples.map(([name, role]) => <button type="button" className="btn sm"
        key={name} onClick={() => setDraft({ ...draft, name: draft.name || name, role })}>{name}</button>)}</div>
      <label>设备 <select required disabled={loadingDevices} value={device?.id ?? ''} onChange={e => {
        const next = devices.find(d => d.id === e.target.value)
        setDraft({ ...draft, runner_id: next?.id ?? '', workspace_id: next?.workspaces[0]?.id ?? '', driver: next?.drivers[0]?.name ?? '' })
      }}>
        <option value="">{loadingDevices ? '加载中…' : '选择设备'}</option>
        {devices.map(d => <option key={d.id} value={d.id}>{d.name}{d.online ? '' : ' · 离线'}</option>)}
      </select></label>
      <label>工作区 <select required disabled={loadingDevices} value={draft.workspace_id} onChange={e => setDraft({ ...draft, workspace_id: e.target.value })}>
        <option value="">{loadingDevices ? '加载中…' : '选择工作区'}</option>
        {device?.workspaces.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
      </select></label>
      <label>Driver <select required disabled={loadingDevices} value={draft.driver} onChange={e => setDraft({ ...draft, driver: e.target.value })}>
        <option value="">{loadingDevices ? '加载中…' : '选择 Driver'}</option>
        {device?.drivers.map(d => <option key={d.name} value={d.name}>{d.name}</option>)}
      </select></label>
      <label>模型来源 <select value={borrowing ? 'room' : 'local'} onChange={e => setBorrowing(e.target.value === 'room')}>
        <option value="local">本机 Codex 登录</option>
        <option value="room">借用房间里的模型</option>
      </select></label>
      {borrowing ? <label>模型 <select required value={draft.borrow_model_id ?? ''}
        onChange={e => setDraft({ ...draft, borrow_model_id: e.target.value || null })}>
        <option value="">选择房间模型</option>
        {missingModel && <option value={draft.borrow_model_id ?? ''} disabled>原模型已不可选</option>}
        {availableModels.map(model => <option key={model.agent_id} value={model.agent_id}>
          {model.name} · {model.owner_name}
        </option>)}
      </select></label> : <label>模型 <input placeholder="Driver 默认模型" value={draft.model ?? ''}
        onChange={e => setDraft({ ...draft, model: e.target.value || null })} /></label>}
      <div className="row gap2">
        <button className="btn btn-pri sm" disabled={busy || loadingDevices}>保存</button>
        <button type="button" className="btn sm" disabled={busy} onClick={() => setEditing(null)}>取消</button>
      </div>
    </form>}
    {error && <p role="alert">{error}</p>}
    {others.length > 0 && <>
      <h3>其他成员的 Runner Agent</h3>
      {others.map(agent => <div className="wt-card" key={agent.id}>
        <b>{agent.owner_name} · @{agent.name}</b>
        {agent.borrow_model && <small>模型：{agent.borrow_model.name ?? '已移除'}（借用 {agent.borrow_model.owner_name ?? '未知成员'}）</small>}
        <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{agent.role}</p>
      </div>)}
    </>}
  </section>
}
