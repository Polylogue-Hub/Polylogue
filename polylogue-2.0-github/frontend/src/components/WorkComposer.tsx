import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from 'react'
import { runnerApi, ws, type AgentRun, type RunnerAgent, type AttachmentRoute, type Flow, type SessionAgent, type SessionFile, type Task } from '../api'
import { ACCEPT, fileBlockReason } from '../api/fileKinds'
import { MODE_FIT } from '../labels'
import { useSession } from '../state/session'
import { sendWithOutbox } from '../state/outbox'
import { useToast } from '../state/toast'
import { useWorkspace } from '../state/workspace'
import { Avatar } from './Avatar'
import { FileIcon, FileStatusBadge } from './Files'
import { Icon } from './Icon'
import { FLOW_NAME } from './Timeline'

const MIN: Record<Flow, number> = { direct: 0, round: 2, pipe: 2, cross: 3, debate: 3 }
const FLOW_KEY = 'polylogue.sessionFlow.v1'
const FLOWS: Flow[] = ['direct', 'round', 'pipe', 'cross', 'debate']

export function readFlow(sessionId: string): Flow {
  try { const f = JSON.parse(localStorage.getItem(FLOW_KEY) ?? '{}')[sessionId]; return FLOWS.includes(f) ? f : 'direct' } catch { return 'direct' }
}
export function saveFlow(sessionId: string, flow: Flow) {
  try { const all = JSON.parse(localStorage.getItem(FLOW_KEY) ?? '{}'); all[sessionId] = flow; localStorage.setItem(FLOW_KEY, JSON.stringify(all)) } catch { /* ignore */ }
}
export { MIN as FLOW_MIN }

const FLOW_HINT: Record<Flow, string> = {
  direct: '自由协作：不点名只记录发言，点选或 @ 提及指定 Agent 并行处理',
  pipe: `${MODE_FIT.pipe}。按顺序：规划 → 编码 → 审查`,
  cross: `${MODE_FIT.cross}。并行独立验证，最后由裁判汇总`,
  round: `${MODE_FIT.round}。按顺序轮流发表意见`,
  debate: `${MODE_FIT.debate}。正反交替，最后裁判`,
}

interface Props {
  sessionId: string
  branchId?: string | null
  agents: SessionAgent[]
  runnerAgents: RunnerAgent[]
  refreshRunnerAgents(): Promise<RunnerAgent[]>
  continuedRun: { run: AgentRun } | null
  onClearContinuedRun(): void
  onRun(run: AgentRun): void
  files: SessionFile[]
  team: boolean
  disabled?: boolean
  budgetExceeded?: boolean
  attached: string[]
  setAttached: (next: string[] | ((current: string[]) => string[])) => void
  relay: Task | null
  relayAgentName?: string
  autoReply?: boolean
  onClearRelay(): void
  onSent?(): void
}

export function WorkComposer({
  sessionId, branchId, agents, files, team, disabled, budgetExceeded,
  attached, setAttached, relay, relayAgentName, onClearRelay, onSent, autoReply,
  runnerAgents, refreshRunnerAgents, continuedRun, onClearContinuedRun, onRun,
}: Props) {
  const { user } = useSession()
  const toast = useToast()
  const { prefs, updatePrefs } = useWorkspace()
  const active = agents.filter((a) => a.state === 'active')
  const syncedFlow = prefs.session_flows[sessionId]
  const syncedTargets = prefs.session_targets[sessionId]
  const [targets, setTargets] = useState<string[]>(() => (syncedTargets ?? []).filter((id) => active.some((a) => a.agent_id === id)))
  const [flow, setFlowState] = useState<Flow>(() => syncedFlow ?? readFlow(sessionId))
  const setFlow = (f: Flow) => {
    setFlowState(f)
    saveFlow(sessionId, f)
    updatePrefs({ session_flows: { [sessionId]: f } }).catch(() => {})
  }
  useEffect(() => {
    setFlowState(syncedFlow ?? readFlow(sessionId))
  }, [sessionId, syncedFlow])
  useEffect(() => {
    if (!syncedTargets) return
    const valid = syncedTargets.filter((id) => active.some((a) => a.agent_id === id))
    setTargets((cur) => (cur.join(',') === valid.join(',') ? cur : valid))
  }, [sessionId, syncedTargets?.join(','), active.map((a) => a.agent_id).join(',')]) // eslint-disable-line react-hooks/exhaustive-deps
  const [text, setText] = useState('')
  const [routes, setRoutes] = useState<Record<string, string[] | undefined>>({})
  const [routeOpen, setRouteOpen] = useState<string | null>(null)
  const [shareUploads, setShareUploads] = useState(true)
  const [drag, setDrag] = useState(false)
  const [busy, setBusy] = useState(false)
  const [runnerId, setRunnerId] = useState('')
  const sending = useRef(false)
  const requestId = useRef<{ key: string; id: string } | null>(null)
  const [query, setQuery] = useState<string | null>(null)
  const [idx, setIdx] = useState(0)
  const ref = useRef<HTMLTextAreaElement>(null)
  const pick = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setTargets((t) => {
      const kept = t.filter((id) => active.some((a) => a.agent_id === id))
      return kept.length || flow === 'direct' ? kept : active.map((a) => a.agent_id)
    })
  }, [active.map((a) => a.agent_id).join(',')]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!relay) return
    const other = active.find((a) => a.agent_id !== relay.agent_id)
    if (other) setTargets([other.agent_id])
    setFlowState('direct')
    if (relay.input_files.length) setAttached((current) => [...new Set([...current, ...relay.input_files])])
    ref.current?.focus()
  }, [relay?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!continuedRun) return
    let current = true
    setRunnerId('')
    setQuery(null)
    ref.current?.focus()
    refreshRunnerAgents().then(items => {
      if (!current) return
      const remote = continuedRun.run.remote_id
      const candidates = items.filter(a => a.owner_id === user?.id && a.online && remote && a.remote_id === remote)
      if (candidates.length === 1) setRunnerId(id => id || candidates[0].id)
    }).catch(err => { if (current) toast((err as Error).message) })
    return () => { current = false }
  }, [continuedRun, refreshRunnerAgents, user?.id, toast])

  const source = continuedRun?.run
  const choices = runnerAgents.filter(a => a.owner_id === user?.id &&
    (!source || (source.remote_id && a.remote_id === source.remote_id)))
  const selectedRunner = choices.find(a => a.id === runnerId)
  const runMode = Boolean(runnerId || source)
  const prompt = selectedRunner ? removeRunnerMention(text, selectedRunner.name) : text
  const runKey = JSON.stringify([runnerId, source?.id, prompt])
  useEffect(() => {
    if (requestId.current?.key !== runKey) requestId.current = null
  }, [runKey])

  const refresh = () => { void refreshRunnerAgents().catch(() => {}) }
  const matches = (name: string) => name.toLowerCase().includes(query?.toLowerCase() ?? '')
  const list = query == null ? [] : [
    ...choices.filter(a => matches(a.name)).map(agent => ({ kind: 'runner' as const, agent, enabled: agent.online })),
    ...(runMode ? [] : active.filter(a => matches(a.name)))
      .map(agent => ({ kind: 'model' as const, agent, enabled: true })),
  ]
  const fileOf = (id: string) => files.find((f) => f.id === id)
  const routeFor = (id: string) => (routes[id] ?? targets).filter((t) => targets.includes(t))

  function onChange(v: string) {
    setText(v)
    const el = ref.current
    if (el) { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 160)}px` }
    const m = v.match(/@([^@\s]{0,16})$/u)
    if (m && query == null) refresh()
    setQuery(m ? m[1] : null)
    setIdx(0)
  }

  function chooseRunner(agent: RunnerAgent, fromMention = false) {
    if (sending.current || !agent.online) return
    if (fromMention) setText(value => value.replace(/@([^@\s]{0,16})$/u, () => '@' + agent.name + ' '))
    setRunnerId(current => !fromMention && current === agent.id ? '' : agent.id)
    setQuery(null)
    ref.current?.focus()
  }

  function mention(a: SessionAgent) {
    setText((t) => t.replace(/@([^@\s]{0,16})$/u, `@${a.name} `))
    setTargets((t) => (t.includes(a.agent_id) ? t : [...t, a.agent_id]))
    setQuery(null)
    ref.current?.focus()
  }

  function toggleTarget(id: string) {
    setTargets((t) => {
      const next = t.includes(id) ? t.filter((x) => x !== id) : [...t, id]
      updatePrefs({ session_targets: { [sessionId]: next } }).catch(() => {})
      return next
    })
  }

  async function upload(fileList: File[]) {
    if (!fileList.length || runMode) return
    for (const file of fileList) {
      ws.uploadFile(sessionId, file, { shared: team ? shareUploads : true })
        .then((f) => setAttached((current) => [...current, f.id]))
        .catch((e) => toast(`${file.name}：${(e as Error).message}`))
    }
    toast(fileList.length > 1 ? `正在上传 ${fileList.length} 个文件` : `正在上传 ${fileList[0].name}`)
  }

  function onDrop(e: DragEvent) {
    e.preventDefault()
    setDrag(false)
    upload([...e.dataTransfer.files])
  }

  function onPaste(e: ClipboardEvent) {
    if (runMode) return
    const imgs = [...e.clipboardData.files]
    if (!imgs.length) return
    e.preventDefault()
    const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, '')
    upload(imgs.map((f, i) => (f.name === 'image.png' ? new File([f], `截图-${stamp}${i ? `-${i}` : ''}.png`, { type: f.type }) : f)))
  }

  const blocked = useMemo(() => attached.flatMap((id) => {
    const f = fileOf(id)
    if (!f) return []
    return routeFor(id).map((aid) => ({ f, a: active.find((x) => x.agent_id === aid)!, why: fileBlockReason(f, active.find((x) => x.agent_id === aid)?.capabilities) })).filter((x) => x.a && x.why)
  }), [attached, files, targets, routes, active]) // eslint-disable-line react-hooks/exhaustive-deps

  const need = MIN[flow]
  const free = flow === 'direct' && !targets.length
  const blockedByBudget = Boolean(!runMode && budgetExceeded && targets.length > 0)
  const canSend = !disabled && !busy && (runMode
    ? Boolean(selectedRunner?.online && prompt.trim())
    : !blockedByBudget && targets.length >= need && Boolean(text.trim() || attached.length || relay))

  async function send() {
    if (sending.current) return
    if (runMode) {
      if (!canSend || !selectedRunner || !user) return
      if (requestId.current?.key !== runKey) requestId.current = { key: runKey, id: crypto.randomUUID() }
      sending.current = true
      setBusy(true)
      try {
        const run = await runnerApi.runAgent(sessionId, selectedRunner.id, {
          prompt, continue_from: source?.id, client_id: requestId.current.id,
        })
        requestId.current = null
        setText('')
        setQuery(null)
        setRunnerId('')
        setAttached([])
        setRoutes({})
        onClearRelay()
        onClearContinuedRun()
        if (ref.current) ref.current.style.height = 'auto'
        onRun(run)
      } catch (err) { toast((err as Error).message) }
      finally { sending.current = false; setBusy(false) }
      return
    }
    if (blockedByBudget) {
      toast('本房间花费已达预算上限，请房主提高预算后再调用 Agent')
      return
    }
    if (!canSend) {
      if (targets.length < need) toast(`${FLOW_NAME[flow]}至少需要选择 ${need} 个 Agent`)
      return
    }
    const attachments: AttachmentRoute[] = attached.filter((id) => fileOf(id)).map((id) => ({ file_id: id, agent_ids: routeFor(id) }))
      .filter((r) => free || r.agent_ids.length)
    sending.current = true
    setBusy(true)
    try {
      if (!user) return
      const res = await sendWithOutbox(sessionId, user.id, {
        content: text.trim(),
        flow,
        agent_ids: targets,
        attachments,
        handoff_task_id: relay?.id,
        branch_id: branchId ?? undefined,
      })
      setText('')
      setAttached([])
      setRoutes({})
      onClearRelay()
      if (ref.current) ref.current.style.height = 'auto'
      onSent?.()
      if (res.status === 'queued') toast('当前离线，消息已存入发件箱，联网后将自动补发')
      else if (res.status === 'failed' && res.error) toast(res.error)
    } finally { sending.current = false; setBusy(false) }
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Enter' && (e.repeat || sending.current)) { e.preventDefault(); return }
    if (list.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const direction = e.key === 'ArrowDown' ? 1 : -1
        for (let offset = 1; offset <= list.length; offset++) {
          const next = (idx + direction * offset + list.length) % list.length
          if (list[next].enabled) { setIdx(next); break }
        }
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        const item = list[idx]?.enabled ? list[idx] : list.find(a => a.enabled)
        if (item) {
          e.preventDefault()
          if (item.kind === 'runner') chooseRunner(item.agent, true)
          else mention(item.agent)
        } else if (e.key === 'Enter') e.preventDefault()
        return
      }
      if (e.key === 'Escape') { setQuery(null); return }
    }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || !e.shiftKey)) {
      e.preventDefault()
      void send()
    }
  }

  return (
    <div className={`wcomposer ${drag ? 'drag' : ''}`}
      onDragEnter={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); if (!runMode) setDrag(true) } }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault() }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrag(false) }}
      onDrop={onDrop}>
      {drag && !runMode && <div className="drop-hint"><Icon name="upload" size={20} />松开上传到共享文件区</div>}

      {blockedByBudget && (
        <div className="budget-banner">
          <Icon name="warn" size={14} />本房间花费已达预算上限，无法继续调用 Agent；取消选中的 Agent 后仍可发送团队讨论消息，或请房主提高预算。
        </div>
      )}

      {list.length > 0 && (
        <div className="mention-pop" role="listbox" aria-label="点名 Agent">
          {list.map((item, i) => {
            if (item.kind === 'runner') return (
              <button type="button" key={item.agent.id} role="option" aria-selected={i === idx}
                className={i === idx ? 'on' : ''} disabled={!item.enabled || busy}
                onMouseDown={e => e.preventDefault()} onClick={() => chooseRunner(item.agent, true)}>
                <span>{item.agent.name}</span>
                <span className="faint">Runner · {item.agent.runner_name ?? '设备不可用'}{item.enabled ? '' : ' · 离线'}</span>
              </button>
            )
            const a = item.agent
            return (
              <button type="button" key={a.agent_id} role="option" aria-selected={i === idx} className={i === idx ? 'on' : ''} disabled={busy} onMouseDown={e => e.preventDefault()} onClick={() => mention(a)}>
                <Avatar name={a.name} short={a.short} color={a.color} kind="ai" size="sm" />
                <span>{a.name}</span>
                <span className="faint" style={{ marginLeft: 'auto', fontSize: 11 }}>{a.owner_name}</span>
            </button>
            )
          })}
        </div>
      )}

      <div className="wc-box">
        {source && <div className="wc-relay">
          <Icon name="relay" size={13} />
          <span>接着任务 <b>{source.work_branch.split('/').at(-1)}</b>（上一步：{source.agent_name ?? '直接下发'} · {source.created_by_name}）</span>
          <button type="button" className="icon-btn xs" disabled={busy} aria-label="取消接手"
            onClick={() => { setRunnerId(''); onClearContinuedRun() }}><Icon name="x" size={13} /></button>
        </div>}
        {relay && !runMode && (
          <div className="wc-relay">
            <Icon name="relay" size={13} />
            <span>接力 <b>{relayAgentName}</b> 的输出，交给下方选中的 Agent 继续</span>
            <button className="icon-btn xs" onClick={onClearRelay} aria-label="取消接力"><Icon name="x" size={13} /></button>
          </div>
        )}

        {!runMode && attached.length > 0 && (
          <div className="wc-atts">
            {attached.map((id) => {
              const f = fileOf(id)
              if (!f) return null
              const r = routeFor(id)
              return (
                <div key={id} className="wc-att">
                  <FileIcon f={f} size={16} />
                  <span className="att-name" title={f.name}>{f.name}</span>
                  {(f.status === 'uploading' || f.status === 'parsing' || f.status === 'failed') && <FileStatusBadge f={f} />}
                  <button className="att-route" onClick={() => setRouteOpen(routeOpen === id ? null : id)}>
                    → {r.length === targets.length ? '全部目标' : r.length ? r.map((x) => agents.find((a) => a.agent_id === x)?.name).join('、') : '仅共享'}
                    <Icon name="down" size={11} />
                  </button>
                  <button className="icon-btn xs" onClick={() => setAttached(attached.filter((x) => x !== id))} aria-label={`移除 ${f.name}`}><Icon name="x" size={11} /></button>
                  {routeOpen === id && targets.length > 0 && (
                    <div className="route-menu">
                      <p className="faint">投递给哪些 Agent</p>
                      {targets.map((aid) => {
                        const a = agents.find((x) => x.agent_id === aid)!
                        const why = fileBlockReason(f, a.capabilities)
                        const on = r.includes(aid)
                        return (
                          <label key={aid} className={why ? 'warn' : ''}>
                            <input type="checkbox" checked={on} onChange={() => setRoutes({ ...routes, [id]: on ? r.filter((x) => x !== aid) : [...r, aid] })} />
                            <i style={{ background: a.color }} />{a.name}
                            {why && <small>{why}</small>}
                          </label>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        <textarea
          ref={ref}
          rows={2}
          value={text}
          disabled={disabled}
          readOnly={runMode && busy}
          onFocus={() => { if (!source) refresh() }}
          aria-label="协作发言"
          placeholder={relay ? '补充接力要求，例如：按审查建议修复失败用例并补充单测' : '发言… 使用 @ 提及 Agent，拖入或粘贴附件，Enter / ⌘↵ 发送'}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKey}
          onPaste={onPaste}
        />

        <div className="wc-tools">
          <div className="wc-tools-scroll">
            <div className="modes-seg" role="group" aria-label="协作模式">
              {(['pipe', 'cross', 'direct'] as Flow[]).map((f) => (
                <button key={f} className={flow === f ? 'on' : ''} disabled={runMode || busy} onClick={() => {
                  setFlow(f)
                  if (f !== 'direct' && targets.length < MIN[f]) setTargets(active.map((a) => a.agent_id))
                }}>{FLOW_NAME[f]}</button>
              ))}
            </div>

            <div className="wc-chips">
              {choices.map(agent => <button type="button" className={'tchip' + (runnerId === agent.id ? ' on' : '')}
                key={agent.id} aria-pressed={runnerId === agent.id} disabled={!agent.online || busy}
                onClick={() => chooseRunner(agent)} title={agent.runner_name ?? '设备不可用'}>
                @{agent.name} · Runner{agent.runner_name ? ' · ' + agent.runner_name : ''}{agent.online ? '' : ' · 离线'}
              </button>)}
              {agents.map((a) => {
                const on = targets.includes(a.agent_id)
                const order = flow !== 'direct' && on ? targets.indexOf(a.agent_id) + 1 : null
                return (
                  <button key={a.agent_id} className={`tchip ${on ? 'on' : ''}`} aria-pressed={on} disabled={runMode || busy || a.state !== 'active'}
                    style={{ ['--seat' as string]: a.color }} onClick={() => toggleTarget(a.agent_id)}
                    title={`${a.owner_name} 的 Agent · 扣 ${a.owner_name} 额度`}>
                    {order && <em>{order}</em>}
                    <i />@{a.name}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="wc-send-bar">
            <button className="tchip ghost wc-clip-btn" disabled={runMode || busy} onClick={() => pick.current?.click()} title="上传附件" aria-label="上传附件">
              <Icon name="clip" size={12} /><span className="wc-clip-lbl">附件</span>
            </button>
            <input ref={pick} type="file" multiple accept={ACCEPT} hidden onChange={(e) => { upload([...(e.target.files ?? [])]); e.target.value = '' }} />
            <span className="kbd hide-s">⌘ ↵</span>
            <button className="btn btn-pri sm wc-send-btn" onClick={send} disabled={!canSend}>
              <Icon name="send" size={12} />发送
            </button>
          </div>
        </div>
      </div>

      <div className={`wc-hint ${blocked.length > 0 ? 'has-warn' : ''}`}>
        {runMode ? (
          <span>{selectedRunner?.online
            ? '将在 ' + selectedRunner.runner_name + ' 的 ' + selectedRunner.workspace_name + ' 工作区运行。'
            : '请选择一名在线的 Runner Agent。'}
            {runnerId && !selectedRunner?.online && <button type="button" className="btn btn-quiet sm" disabled={busy}
              onClick={() => setRunnerId('')}>取消选择</button>}
          </span>
        ) : blocked.length > 0 ? (
          <span className="warn"><Icon name="warn" size={12} />{blocked.map((b) => `${b.a.name}：「${b.f.name}」${b.why}`).join('；')}</span>
        ) : (
          <span>{free ? (autoReply ? '未指定 Agent 时将由协调者自动分派。' : FLOW_HINT.direct) : FLOW_HINT[flow]}</span>
        )}
        <label className="share-toggle">
          <input type="checkbox" checked={shareUploads} disabled={runMode || busy} onChange={(e) => setShareUploads(e.target.checked)} />
          附件共享给房间成员
        </label>
      </div>
    </div>
  )
}

function removeRunnerMention(text: string, name: string) {
  const mention = '@' + name
  let start = text.indexOf(mention)
  while (start !== -1) {
    const end = start + mention.length
    if (end === text.length) return text.slice(0, start)
    if (/\s/.test(text[end])) return text.slice(0, start) + text.slice(end + 1)
    start = text.indexOf(mention, end)
  }
  return text
}
