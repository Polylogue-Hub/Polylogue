import { useEffect, useState } from 'react'
import type { MemoryActor, MemoryChange, MemoryItem, MemoryKind, MemoryScope, SessionMemory } from '../api'
import { NotReadyError, v12 } from '../api/v12client'
import { useToast } from '../state/toast'
import { Icon } from './Icon'

const KIND: Record<MemoryKind, string> = { decision: '约定', fact: '事实', preference: '偏好', todo: '待办', summary: '摘要' }
const ORDER: MemoryKind[] = ['decision', 'todo', 'fact', 'preference', 'summary']
const ACTION: Record<MemoryChange['action'], string> = { create: '新增', update: '修改', delete: '删除' }

function actorName(actor: MemoryActor) {
  if (actor.agent_name) return actor.agent_name + '（' + actor.user_name + '）'
  return actor.run_id ? 'Runner（' + actor.user_name + '）' : actor.user_name
}

function revision(item: MemoryItem, hasSource = true) {
  if (item.version === undefined || item.version <= 1) return ''
  const editor = item.updated_by ? ' · ' + actorName(item.updated_by) + ' 修改' : ''
  return (hasSource ? ' · ' : '') + '第 ' + item.version + ' 版' + editor
}

function preview(content: string) {
  return Array.from(content).slice(0, 80).join('')
}

export function MemoryPanel({ sessionId, pushed }: { sessionId: string; pushed?: SessionMemory | null }) {
  const toast = useToast()
  const [mem, setMem] = useState<SessionMemory | null>(null)
  const [missing, setMissing] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [text, setText] = useState('')
  const [kind, setKind] = useState<MemoryKind>('decision')
  const [scope, setScope] = useState<MemoryScope>('session')
  const [q, setQ] = useState('')
  const [showOld, setShowOld] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [history, setHistory] = useState<{ sessionId: string; changes?: MemoryChange[]; error?: string } | null>(null)

  useEffect(() => {
    if (pushed) return
    let active = true
    v12.memory(sessionId).then((memory) => { if (active) setMem(memory) }).catch((e) => {
      if (active) {
        if (e instanceof NotReadyError) setMissing(e.message)
        else toast((e as Error).message)
      }
    })
    return () => { active = false }
  }, [sessionId, pushed, toast])
  useEffect(() => { if (pushed) setMem(pushed) }, [pushed])
  const items = mem?.items
  useEffect(() => {
    if (!showHistory || !items) return
    let active = true
    v12.memoryHistory(sessionId).then(({ changes }) => {
      if (active) setHistory({ sessionId, changes })
    }).catch((error: Error) => {
      if (active) setHistory({ sessionId, error: error.message })
    })
    return () => { active = false }
  }, [showHistory, sessionId, items])
  const roomHistory = history?.sessionId === sessionId ? history : null

  if (missing) return (
    <div className="mem-missing">
      <Icon name="memory" size={22} />
      <p><b>共享记忆等待后端支持</b></p>
      <p className="faint">{missing}</p>
    </div>
  )
  if (!mem) return <p className="faint" style={{ padding: 16 }}>正在读取共享记忆…</p>

  const now = Date.now()
  const live = (m: MemoryItem) => !m.superseded_by && (!m.expires_at || new Date(m.expires_at).getTime() > now)
  const match = (m: MemoryItem) => !q.trim() || m.content.toLowerCase().includes(q.trim().toLowerCase())
  const filtered = mem.items.filter((m) => (showOld || live(m)) && match(m))
  const confirmed = filtered.filter((m) => m.confirmed !== false && m.kind !== 'todo')
  const pendingAi = filtered.filter((m) => m.confirmed === false)
  const todos = filtered.filter((m) => m.confirmed !== false && m.kind === 'todo')
  const old = mem.items.filter((m) => !live(m)).length

  async function add() {
    if (!text.trim()) return
    try {
      const it = await v12.addMemory(sessionId, { content: text.trim(), kind, scope, confirmed: true })
      setMem((m) => (m ? { ...m, items: [it, ...m.items.filter((item) => item.id !== it.id)] } : m))
      setText(''); setAdding(false)
      toast('已写入共享记忆')
    } catch (e) { toast((e as Error).message) }
  }

  async function confirmItem(m: MemoryItem) {
    try {
      const it = await v12.confirmMemory(sessionId, m.id)
      setMem((x) => (x ? { ...x, items: x.items.map((y) => (y.id === it.id ? it : y)) } : x))
      toast('已确认入库，将注入后续 Agent 上下文')
    } catch (e) { toast((e as Error).message) }
  }

  async function pin(m: MemoryItem) {
    try {
      const it = await v12.updateMemory(sessionId, m.id, { pinned: !m.pinned })
      setMem((x) => (x ? { ...x, items: x.items.map((y) => (y.id === it.id ? it : y)) } : x))
    } catch (e) { toast((e as Error).message) }
  }

  async function forget(m: MemoryItem) {
    try {
      await v12.forgetMemory(sessionId, m.id)
      setMem((x) => (x ? { ...x, items: x.items.filter((y) => y.id !== m.id) } : x))
    } catch (e) { toast((e as Error).message) }
  }

  async function exportMd() {
    setExporting(true)
    try {
      const res = await v12.exportMemory(sessionId)
      const blob = new Blob([res.markdown], { type: 'text/markdown;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = res.filename || 'POLYLOGUE.md'
      a.click()
      URL.revokeObjectURL(url)
      toast('已导出 POLYLOGUE.md')
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="dpane-col mem">
      <div className="mem-tools">
        <input className="input sm" value={q} placeholder="搜索共享记忆…" onChange={(e) => setQ(e.target.value)} />
        <button className="btn btn-quiet sm" onClick={() => setAdding((a) => !a)}><Icon name="plus" size={11} />记一条</button>
        <button className="btn btn-quiet sm" disabled={exporting} onClick={exportMd} title="导出为仓库 POLYLOGUE.md">
          <Icon name="download" size={11} />导出
        </button>
      </div>

      {adding && (
        <div className="wt-add">
          <textarea className="textarea" style={{ minHeight: 56 }} autoFocus value={text} placeholder="例如：金额一律用 int64 分，禁止 float" onChange={(e) => setText(e.target.value)} />
          <div className="row">
            <select className="select sm" value={kind} onChange={(e) => setKind(e.target.value as MemoryKind)}>{ORDER.map((k) => <option key={k} value={k}>{KIND[k]}</option>)}</select>
            <select className="select sm" value={scope} onChange={(e) => setScope(e.target.value as MemoryScope)}>
              <option value="session">房间共享</option><option value="user">个人跨房间</option>
            </select>
            <button className="btn btn-pri sm" onClick={add}>保存</button>
          </div>
        </div>
      )}

      <div className="sec-t">长期架构约定与共识</div>
      {confirmed.length > 0 ? (
        <div className="mem-cards">
          {[...confirmed].sort((a, b) => Number(b.pinned) - Number(a.pinned)).map((m) => (
            <div key={m.id} className={`mem-card ${m.pinned ? 'pinned' : ''} ${live(m) ? '' : 'stale'}`}>
              <div className="row" style={{ alignItems: 'flex-start' }}>
                <span className={`badge mk-${m.kind}`}>{KIND[m.kind]}</span>
                <div className="grow mem-txt">{m.content}</div>
                <button className="icon-btn xs" title={m.pinned ? '取消置顶' : '置顶'} disabled={m.can_edit === false} onClick={() => pin(m)}><Icon name="pin" size={12} /></button>
                <button className="icon-btn xs" title="删除" disabled={m.can_edit === false} onClick={() => forget(m)}><Icon name="x" size={12} /></button>
              </div>
              <div className="mem-src">
                {m.source?.author || '团队'}{m.pinned ? ' · 置顶' : ''}{m.scope === 'user' ? ' · 跨房间' : ''}{m.confirmed_by ? ` · ${m.confirmed_by} 确认` : ''}{revision(m)}
              </div>
            </div>
          ))}
        </div>
      ) : <p className="side-empty">还没有已确认的长期约定。</p>}

      {pendingAi.length > 0 && (
        <>
          <div className="row" style={{ marginTop: 4 }}>
            <span className="sec-t" style={{ margin: 0 }}>自动提炼的共识</span>
            <span className="badge b-pri" style={{ fontSize: 10 }}>AI 待确认</span>
          </div>
          <div className="mem-cards">
            {pendingAi.map((m) => (
              <div key={m.id} className="mem-card ai-pending">
                <div className="mem-txt">{m.content}</div>
                <div className="row mem-src">
                  <span>来自 {m.source?.author || 'AI 提炼'}</span>
                  <span className="sp" />
                  <button className="link-pri" disabled={m.can_edit === false} onClick={() => confirmItem(m)}>确认入库</button>
                  <button className="link-quiet" disabled={m.can_edit === false} onClick={() => forget(m)}>忽略</button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {todos.length > 0 && (
        <>
          <div className="sec-t" style={{ marginTop: 4 }}>待办</div>
          <div className="todo-list">
            {todos.map((m) => (
              <div key={m.id} className="todo-row">
                <input type="checkbox" checked={false} disabled={m.can_edit === false} onChange={() => forget(m)} aria-label={`完成 ${m.content}`} />
                <div className="grow">
                  <div>{m.content}</div>
                  {(m.source?.author || revision(m, false)) && (
                    <div className="mem-src">{m.source?.author}{revision(m, Boolean(m.source?.author))}</div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      <div className="mem-foot faint">
        <Icon name="memory" size={12} /> 仅已确认的记忆会注入 Agent 上下文{mem.context_tokens ? `（约 ${mem.context_tokens.toLocaleString()} Token）` : ''}
      </div>
      {old > 0 && <button className="link-quiet" onClick={() => setShowOld((v) => !v)}>{showOld ? '隐藏' : '显示'}已过期或被取代的 {old} 条</button>}
      <button className="link-quiet" aria-expanded={showHistory} onClick={() => setShowHistory((v) => !v)}>
        变更记录
      </button>
      {showHistory && (
        <section className="mem-cards" aria-label="共享记忆变更记录">
          {!roomHistory && <p className="side-empty" role="status">正在读取变更记录…</p>}
          {roomHistory?.error && <p className="side-empty" role="status">{roomHistory.error}</p>}
          {roomHistory?.changes?.length === 0 && <p className="side-empty">暂无变更记录。</p>}
          {roomHistory?.changes?.map((change) => (
            <div className="mem-card" key={change.id}>
              <div className="mem-src">
                <time dateTime={change.at}>{new Date(change.at).toLocaleString()}</time>
                {' · '}{actorName(change.by)}{' · '}{ACTION[change.action]}{' · '}{KIND[change.kind]}
              </div>
              <div className="mem-txt">{preview(change.content)}</div>
            </div>
          ))}
        </section>
      )}
    </div>
  )
}
