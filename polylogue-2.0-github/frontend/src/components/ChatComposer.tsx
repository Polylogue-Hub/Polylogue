import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from 'react'
import { ws, type AttachmentRoute, type PostInput, type SessionAgent, type SessionFile, type Task } from '../api'
import { ACCEPT, fileBlockReason } from '../api/fileKinds'
import { useSession } from '../state/session'
import { sendWithOutbox } from '../state/outbox'
import { useToast } from '../state/toast'
import { useWorkspace } from '../state/workspace'
import { Avatar } from './Avatar'
import { FileIcon, FileStatusBadge } from './Files'
import { Icon } from './Icon'

const DIRECT_HINT = '自由协作：不点名只记录发言，点选或 @ 提及指定 Agent 并行处理'

/** Chat 的发帖请求：只用自由协作（direct），不带任务分支，由后端退回房间当前的分支。 */
export function chatPostInput(content: string, agentIds: string[], attachments: AttachmentRoute[], handoffTaskId?: string): PostInput {
  return { content, flow: 'direct', agent_ids: agentIds, attachments, handoff_task_id: handoffTaskId }
}

interface Props {
  sessionId: string
  agents: SessionAgent[]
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

/** Chat 区的发言框：文字、@ 模型 Agent、附件与投递、接力、预算拦截。没有模式切换，也没有 Runner。 */
export function ChatComposer({
  sessionId, agents, files, team, disabled, budgetExceeded,
  attached, setAttached, relay, relayAgentName, onClearRelay, onSent, autoReply,
}: Props) {
  const { user } = useSession()
  const toast = useToast()
  const { prefs, updatePrefs } = useWorkspace()
  const active = agents.filter((a) => a.state === 'active')
  const syncedTargets = prefs.session_targets[sessionId]
  const [targets, setTargets] = useState<string[]>(() => (syncedTargets ?? []).filter((id) => active.some((a) => a.agent_id === id)))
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
  const sending = useRef(false)
  const [query, setQuery] = useState<string | null>(null)
  const [idx, setIdx] = useState(0)
  const ref = useRef<HTMLTextAreaElement>(null)
  const pick = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setTargets((t) => t.filter((id) => active.some((a) => a.agent_id === id)))
  }, [active.map((a) => a.agent_id).join(',')]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!relay) return
    const other = active.find((a) => a.agent_id !== relay.agent_id)
    if (other) setTargets([other.agent_id])
    if (relay.input_files.length) setAttached((current) => [...new Set([...current, ...relay.input_files])])
    ref.current?.focus()
  }, [relay?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const matches = (name: string) => name.toLowerCase().includes(query?.toLowerCase() ?? '')
  const list = query == null ? [] : active.filter(a => matches(a.name))
  const fileOf = (id: string) => files.find((f) => f.id === id)
  const routeFor = (id: string) => (routes[id] ?? targets).filter((t) => targets.includes(t))

  function onChange(v: string) {
    setText(v)
    const el = ref.current
    if (el) { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 160)}px` }
    const m = v.match(/@([^@\s]{0,16})$/u)
    setQuery(m ? m[1] : null)
    setIdx(0)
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
    if (!fileList.length) return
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

  const free = !targets.length
  const blockedByBudget = Boolean(budgetExceeded && targets.length > 0)
  const canSend = !disabled && !busy && !blockedByBudget && Boolean(text.trim() || attached.length || relay)

  async function send() {
    if (sending.current) return
    if (blockedByBudget) {
      toast('本房间花费已达预算上限，请房主提高预算后再调用 Agent')
      return
    }
    if (!canSend) return
    const attachments: AttachmentRoute[] = attached.filter((id) => fileOf(id)).map((id) => ({ file_id: id, agent_ids: routeFor(id) }))
      .filter((r) => free || r.agent_ids.length)
    sending.current = true
    setBusy(true)
    try {
      if (!user) return
      const res = await sendWithOutbox(sessionId, user.id, chatPostInput(text.trim(), targets, attachments, relay?.id))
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
        setIdx((idx + direction + list.length) % list.length)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        const item = list[idx] ?? list[0]
        if (item) {
          e.preventDefault()
          mention(item)
        }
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
      onDragEnter={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDrag(true) } }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault() }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrag(false) }}
      onDrop={onDrop}>
      {drag && <div className="drop-hint"><Icon name="upload" size={20} />松开上传到共享文件区</div>}

      {blockedByBudget && (
        <div className="budget-banner">
          <Icon name="warn" size={14} />本房间花费已达预算上限，无法继续调用 Agent；取消选中的 Agent 后仍可发送团队讨论消息，或请房主提高预算。
        </div>
      )}

      {list.length > 0 && (
        <div className="mention-pop" role="listbox" aria-label="点名 Agent">
          {list.map((a, i) => (
            <button type="button" key={a.agent_id} role="option" aria-selected={i === idx} className={i === idx ? 'on' : ''} disabled={busy} onMouseDown={e => e.preventDefault()} onClick={() => mention(a)}>
              <Avatar name={a.name} short={a.short} color={a.color} kind="ai" size="sm" />
              <span>{a.name}</span>
              <span className="faint" style={{ marginLeft: 'auto', fontSize: 11 }}>{a.owner_name}</span>
            </button>
          ))}
        </div>
      )}

      <div className="wc-box">
        {relay && (
          <div className="wc-relay">
            <Icon name="relay" size={13} />
            <span>接力 <b>{relayAgentName}</b> 的输出，交给下方选中的 Agent 继续</span>
            <button className="icon-btn xs" onClick={onClearRelay} aria-label="取消接力"><Icon name="x" size={13} /></button>
          </div>
        )}

        {attached.length > 0 && (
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
          aria-label="协作发言"
          placeholder={relay ? '补充接力要求，例如：按审查建议修复失败用例并补充单测' : '发言… 使用 @ 提及 Agent，拖入或粘贴附件，Enter / ⌘↵ 发送'}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKey}
          onPaste={onPaste}
        />

        <div className="wc-tools">
          <div className="wc-tools-scroll">
            <div className="wc-chips">
              {agents.map((a) => {
                const on = targets.includes(a.agent_id)
                return (
                  <button key={a.agent_id} className={`tchip ${on ? 'on' : ''}`} aria-pressed={on} disabled={busy || a.state !== 'active'}
                    style={{ ['--seat' as string]: a.color }} onClick={() => toggleTarget(a.agent_id)}
                    title={`${a.owner_name} 的 Agent · 扣 ${a.owner_name} 额度`}>
                    <i />@{a.name}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="wc-send-bar">
            <button className="tchip ghost wc-clip-btn" disabled={busy} onClick={() => pick.current?.click()} title="上传附件" aria-label="上传附件">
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
        {blocked.length > 0 ? (
          <span className="warn"><Icon name="warn" size={12} />{blocked.map((b) => `${b.a.name}：「${b.f.name}」${b.why}`).join('；')}</span>
        ) : (
          <span>{free && autoReply ? '未指定 Agent 时将由协调者自动分派。' : DIRECT_HINT}</span>
        )}
        <label className="share-toggle">
          <input type="checkbox" checked={shareUploads} disabled={busy} onChange={(e) => setShareUploads(e.target.checked)} />
          附件共享给房间成员
        </label>
      </div>
    </div>
  )
}
