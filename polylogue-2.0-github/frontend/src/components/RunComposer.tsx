import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { runnerApi, type AgentRun, type RunnerAgent } from '../api'
import { useSession } from '../state/session'
import { useToast } from '../state/toast'
import { Icon } from './Icon'

interface Props {
  sessionId: string
  runnerAgents: RunnerAgent[]
  refreshRunnerAgents(): Promise<RunnerAgent[]>
  continuedRun: { run: AgentRun } | null
  onClearContinuedRun(): void
  onRun(run: AgentRun): void
  disabled?: boolean
}

/** Work 区的发言框：只能 @ 自己的 Runner Agent 发起运行，或在运行卡片上「接着做」。 */
export function RunComposer({
  sessionId, runnerAgents, refreshRunnerAgents, continuedRun, onClearContinuedRun, onRun, disabled,
}: Props) {
  const { user } = useSession()
  const toast = useToast()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [runnerId, setRunnerId] = useState('')
  const sending = useRef(false)
  const requestId = useRef<{ key: string; id: string } | null>(null)
  const [query, setQuery] = useState<string | null>(null)
  const [idx, setIdx] = useState(0)
  const ref = useRef<HTMLTextAreaElement>(null)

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
  const prompt = selectedRunner ? removeRunnerMention(text, selectedRunner.name) : text
  const runKey = JSON.stringify([runnerId, source?.id, prompt])
  useEffect(() => {
    if (requestId.current?.key !== runKey) requestId.current = null
  }, [runKey])

  const refresh = () => { void refreshRunnerAgents().catch(() => {}) }
  const matches = (name: string) => name.toLowerCase().includes(query?.toLowerCase() ?? '')
  const list = query == null ? [] : choices.filter(a => matches(a.name)).map(agent => ({ agent, enabled: agent.online }))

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

  const canSend = !disabled && !busy && Boolean(selectedRunner?.online && prompt.trim())

  async function send() {
    if (sending.current) return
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
      onClearContinuedRun()
      if (ref.current) ref.current.style.height = 'auto'
      onRun(run)
    } catch (err) { toast((err as Error).message) }
    finally { sending.current = false; setBusy(false) }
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
          chooseRunner(item.agent, true)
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
    <div className="wcomposer">
      {list.length > 0 && (
        <div className="mention-pop" role="listbox" aria-label="点名 Runner Agent">
          {list.map((item, i) => (
            <button type="button" key={item.agent.id} role="option" aria-selected={i === idx}
              className={i === idx ? 'on' : ''} disabled={!item.enabled || busy}
              onMouseDown={e => e.preventDefault()} onClick={() => chooseRunner(item.agent, true)}>
              <span>{item.agent.name}</span>
              <span className="faint">Runner · {item.agent.runner_name ?? '设备不可用'}{item.enabled ? '' : ' · 离线'}</span>
            </button>
          ))}
        </div>
      )}

      <div className="wc-box">
        {source && <div className="wc-relay">
          <Icon name="relay" size={13} />
          <span>接着任务 <b>{source.work_branch.split('/').at(-1)}</b>（上一步：{source.agent_name ?? '直接下发'} · {source.created_by_name}）</span>
          <button type="button" className="icon-btn xs" disabled={busy} aria-label="取消接手"
            onClick={() => { setRunnerId(''); onClearContinuedRun() }}><Icon name="x" size={13} /></button>
        </div>}

        <textarea
          ref={ref}
          rows={2}
          value={text}
          disabled={disabled}
          readOnly={busy}
          onFocus={() => { if (!source) refresh() }}
          aria-label="发起运行"
          placeholder={source ? '写下这一步要做什么，Enter / ⌘↵ 发送' : '@ 你的 Runner Agent 并描述任务，Enter / ⌘↵ 发送'}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKey}
        />

        <div className="wc-tools">
          <div className="wc-tools-scroll">
            <div className="wc-chips">
              {choices.map(agent => <button type="button" className={'tchip' + (runnerId === agent.id ? ' on' : '')}
                key={agent.id} aria-pressed={runnerId === agent.id} disabled={!agent.online || busy}
                onClick={() => chooseRunner(agent)} title={agent.runner_name ?? '设备不可用'}>
                @{agent.name} · Runner{agent.runner_name ? ' · ' + agent.runner_name : ''}{agent.online ? '' : ' · 离线'}
              </button>)}
            </div>
          </div>

          <div className="wc-send-bar">
            <span className="kbd hide-s">⌘ ↵</span>
            <button className="btn btn-pri sm wc-send-btn" onClick={send} disabled={!canSend}>
              <Icon name="send" size={12} />发送
            </button>
          </div>
        </div>
      </div>

      <div className="wc-hint">
        <span>{selectedRunner?.online
          ? '将在 ' + selectedRunner.runner_name + ' 的 ' + selectedRunner.workspace_name + ' 工作区运行。'
          : '请选择一名在线的 Runner Agent。'}
          {runnerId && !selectedRunner?.online && <button type="button" className="btn btn-quiet sm" disabled={busy}
            onClick={() => setRunnerId('')}>取消选择</button>}
        </span>
      </div>
    </div>
  )
}

/** 发起运行时从任务描述里去掉 `@名称`（连同后面一个空白）。 */
export function removeRunnerMention(text: string, name: string) {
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
