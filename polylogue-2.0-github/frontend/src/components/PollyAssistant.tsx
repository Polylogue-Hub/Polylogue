import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { USE_MOCK } from '../api'
import { req } from '../api/client'
import { useSession } from '../state/session'
import { useTheme } from '../state/theme'
import { useToast } from '../state/toast'
import { useWorkspace } from '../state/workspace'
import { Icon } from './Icon'
import { POLLY_KB, QUICK_QUESTIONS, searchKb } from './pollyKnowledge'

/* ---------- 形象：public/polly.png 是 1600×560 的四态设计稿，按状态裁切成精灵图 ---------- */
export type PollyMood = 'idle' | 'think' | 'note' | 'alert'
const MOOD_X: Record<PollyMood, number> = { idle: 200, think: 600, note: 1010, alert: 1400 }
const CROP = 260

export function PollyFace({ mood = 'idle', size = 56 }: { mood?: PollyMood; size?: number }) {
  const k = size / CROP
  const style: CSSProperties = {
    width: size,
    height: size,
    backgroundImage: 'url(/polly.png)',
    backgroundSize: `${1600 * k}px ${560 * k}px`,
    backgroundPosition: `${-(MOOD_X[mood] - CROP / 2) * k}px ${-150 * k}px`,
  }
  return <span className="polly-face" style={style} aria-hidden />
}

/* ---------- 本地持久化（按账号隔离，不上传；2.2 起随账号同步） ---------- */
function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch { return fallback }
}
function save(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* 存储已满或隐私模式 */ }
}

interface ChatMsg { id: number; from: 'me' | 'polly'; text: string; source?: string; route?: string; via?: string }
type MeetingKind = '记录' | '决定' | '待办' | '问题'
interface MeetingEntry { at: string; kind: MeetingKind; text: string }
interface Meeting { recording: boolean; title: string; room: string; started_at: string; entries: MeetingEntry[] }
const EMPTY_MEETING: Meeting = { recording: false, title: '', room: '', started_at: '', entries: [] }

type Tab = 'ask' | 'act' | 'notes'
let msgSeq = 1
/** 只要后端尚未提供 /api/assistant/chat，本会话内不再重复请求 */
let assistantApiMissing = false

/** 明确拒绝的越权/高风险请求：小波只给出入口说明，不代为执行 */
const FORBIDDEN = /(帮我|替我|代我|你去|你来|直接|给我|请你?).{0,12}(删除|移除|踢出|批准|驳回|合并|推送|预算|密钥|api ?key|转让|角色|权限|重置密码)|^(删除|移除|踢出|批准|驳回|推送|转让)/i

function download(filename: string, text: string) {
  const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
const stamp = (iso: string) => new Date(iso).toLocaleString('zh-CN', { hour12: false })

export function PollyAssistant({ withBottomNav, inBench, compact }: { withBottomNav: boolean; inBench: boolean; compact: boolean }) {
  const { user, notifications, unreadCount, pendingTransfer } = useSession()
  const { agents, sessions } = useWorkspace()
  const { resolved, setPref } = useTheme()
  const toast = useToast()
  const nav = useNavigate()
  const loc = useLocation()
  const uid = user?.id ?? 'anon'
  const isAdmin = user?.role === 'owner' || user?.role === 'admin'

  const [open, setOpen] = useState(false)
  const [docked, setDocked] = useState<boolean>(() => load(`polly.docked.${uid}`, false))
  const [tab, setTab] = useState<Tab>('ask')
  const [modelId, setModelId] = useState<string>(() => load(`polly.model.${uid}`, ''))
  const [msgs, setMsgs] = useState<ChatMsg[]>([])
  const [input, setInput] = useState('')
  const [thinking, setThinking] = useState(false)
  const [notes, setNotes] = useState<string>(() => load(`polly.notes.${uid}`, ''))
  const [meeting, setMeeting] = useState<Meeting>(() => load(`polly.meeting.${uid}`, EMPTY_MEETING))
  const [entryKind, setEntryKind] = useState<MeetingKind>('记录')
  const [entryText, setEntryText] = useState('')
  const [lastUndo, setLastUndo] = useState<{ label: string; undo(): void } | null>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => save(`polly.docked.${uid}`, docked), [uid, docked])
  useEffect(() => save(`polly.model.${uid}`, modelId), [uid, modelId])
  useEffect(() => save(`polly.meeting.${uid}`, meeting), [uid, meeting])
  useEffect(() => {
    const t = setTimeout(() => save(`polly.notes.${uid}`, notes), 400)
    return () => clearTimeout(t)
  }, [uid, notes])
  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight }) }, [msgs, thinking])

  // Esc 收起面板
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const model = agents.find((a) => a.id === modelId) ?? null
  // 账号里已删除的模型：自动回退到离线知识库
  useEffect(() => { if (modelId && agents.length && !model) setModelId('') }, [agents, model, modelId])

  const reviewTodo = sessions.reduce((acc, s) => acc + (s.pending_approvals ?? 0), 0)
  const noticeBadge = unreadCount + (pendingTransfer?.to_user_id === user?.id ? 1 : 0)
  const alertCount = reviewTodo + noticeBadge
  const roomId = loc.pathname.startsWith('/s/') ? loc.pathname.slice(3).split('/')[0] : ''
  const roomTitle = sessions.find((s) => s.id === roomId)?.title ?? ''

  const mood: PollyMood = thinking ? 'think' : meeting.recording ? 'note' : alertCount > 0 ? 'alert' : 'idle'

  /* ---------- 受控动作注册表：只有低风险、当前账号本就能做的操作 ---------- */
  const actions = useMemo(() => {
    const go = (to: string, label: string) => ({ id: `go:${to}`, label, icon: 'enter', run: () => { nav(to); return `已打开「${label.replace(/^打开/, '')}」` } })
    const list = [
      go('/reviews', '打开审阅'),
      go('/agent-map', '打开 Agent 地图'),
      go('/agents', '打开模型 / Agent 池'),
      go('/me', '打开我的与设置'),
      go('/notifications', '查看未读通知'),
      go('/usage', '打开账单与用量'),
      go('/extensions', '打开 MCP 与技能'),
    ]
    if (isAdmin) list.push(go('/admin/members', '打开成员与角色'), go('/admin/audit', '打开审计日志'))
    return list
  }, [nav, isAdmin])

  function toggleTheme() {
    const prev = resolved
    const next = resolved === 'light' ? 'dark' : 'light'
    setPref(next)
    setLastUndo({ label: `已切换为${next === 'dark' ? '深色' : '浅色'}主题`, undo: () => setPref(prev) })
    return `已切换为${next === 'dark' ? '深色' : '浅色'}主题`
  }

  function runAction(run: () => string) {
    const done = run()
    toast(`${done} · 由小波代为执行`)
    return done
  }

  /* ---------- 自然语言里的低风险指令 ---------- */
  function tryCommand(text: string): string | null {
    const t = text.toLowerCase()
    if (/(切换|换成|改成|打开|开启).*(深色|浅色|暗色|夜间|主题)|主题.*(切换|换)/.test(t)) return runAction(toggleTheme)
    if (/(打开|跳转|去|进入|看看|查看)/.test(t)) {
      const map: [RegExp, string][] = [
        [/审阅|审批|待办/, '/reviews'], [/地图|节点|拓扑|租约/, '/agent-map'], [/模型|agent ?池|agent/, '/agents'],
        [/通知|未读/, '/notifications'], [/设置|我的|账号/, '/me'], [/用量|账单|费用/, '/usage'], [/mcp|技能|扩展/, '/extensions'],
      ]
      const hit = map.find(([re]) => re.test(t))
      if (hit) {
        const action = actions.find((a) => a.id === `go:${hit[1]}`)
        if (action) return runAction(action.run)
      }
    }
    return null
  }

  async function ask(text: string) {
    const q = text.trim()
    if (!q) return
    setMsgs((m) => [...m, { id: msgSeq++, from: 'me', text: q }])
    setInput('')

    if (FORBIDDEN.test(q)) {
      setMsgs((m) => [...m, {
        id: msgSeq++, from: 'polly',
        text: '这类操作（删除、批准/推送、预算、密钥、角色变更等）属于中高风险，我不会代你执行。我可以带你到对应页面，由你本人确认操作；需要再次验证身份的地方会要求输入密码，并写入审计日志。',
        source: '小波 › 动作注册表（风险分级）；方案 10.5',
      }])
      return
    }
    const cmd = tryCommand(q)
    if (cmd) {
      setMsgs((m) => [...m, { id: msgSeq++, from: 'polly', text: `${cmd}。（低风险操作，已直接执行）`, via: '受控快捷操作' }])
      return
    }

    setThinking(true)
    try {
      const hits = searchKb(q)
      // 选择了账号里的模型时，优先请求后端小助手接口；接口未上线或失败时回退到离线知识库
      if (model && !USE_MOCK && !assistantApiMissing) {
        try {
          const r = await req<{ reply: string; source?: string }>('POST', '/api/assistant/chat', {
            agent_id: model.id,
            message: q,
            context: hits.map((h) => ({ title: h.title, answer: h.answer, source: h.source })),
          })
          setMsgs((m) => [...m, { id: msgSeq++, from: 'polly', text: r.reply, source: r.source ?? hits[0]?.source, via: `${model.name} · ${model.model}` }])
          return
        } catch {
          assistantApiMissing = true
        }
      }
      await new Promise((r) => setTimeout(r, 220))
      const via = model ? `内置知识库（${model.name} 应答需后端 /api/assistant，2.2 上线）` : '内置知识库 · 离线'
      if (!hits.length) {
        setMsgs((m) => [...m, {
          id: msgSeq++, from: 'polly', via,
          text: '这个我不确定，知识库里没有找到对应条目，我不想编造。可以换个说法，或试试下面的快捷问题。',
        }])
      } else {
        const [top, ...rest] = hits
        const more = rest.length ? `\n\n相关：${rest.map((r) => `「${r.title}」`).join('、')}` : ''
        setMsgs((m) => [...m, { id: msgSeq++, from: 'polly', text: top.answer + more, source: top.source, route: top.route, via }])
      }
    } finally {
      setThinking(false)
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!thinking) void ask(input)
  }

  /* ---------- 会议记录 ---------- */
  function startMeeting() {
    setMeeting({
      recording: true,
      title: roomTitle ? `${roomTitle} · 会议` : '团队会议',
      room: roomTitle,
      started_at: new Date().toISOString(),
      entries: [],
    })
    toast('小波开始记录 · 页面顶部会对所有人显示提示')
  }
  function stopMeeting() {
    setMeeting((m) => ({ ...m, recording: false }))
    toast('已停止记录，可保存或导出 Markdown')
  }
  function addEntry(e: FormEvent) {
    e.preventDefault()
    const text = entryText.trim()
    if (!text) return
    setMeeting((m) => ({ ...m, entries: [...m.entries, { at: new Date().toISOString(), kind: entryKind, text }] }))
    setEntryText('')
  }
  function meetingMarkdown(m: Meeting) {
    const by = (k: MeetingKind) => m.entries.filter((x) => x.kind === k)
    const sec = (title: string, k: MeetingKind) => {
      const items = by(k)
      return `## ${title}\n\n${items.length ? items.map((x) => `- ${x.text}（${stamp(x.at)}）`).join('\n') : '- （无）'}\n`
    }
    return [
      `# ${m.title || '团队会议记录'}`,
      '',
      `- 房间：${m.room || '—'}`,
      `- 开始：${m.started_at ? stamp(m.started_at) : '—'}`,
      `- 记录人：${user?.name ?? ''}（由小波 Polly 协助）`,
      '',
      sec('决定', '决定'),
      sec('待办', '待办'),
      sec('未决问题', '问题'),
      sec('过程记录', '记录'),
    ].join('\n')
  }
  function exportMeeting() {
    const date = (meeting.started_at || new Date().toISOString()).slice(0, 10)
    download(`会议记录-${date}.md`, meetingMarkdown(meeting))
  }
  function exportNotes() {
    download(`小波笔记-${new Date().toISOString().slice(0, 10)}.md`, `# 个人笔记 · ${user?.name ?? ''}\n\n${notes}\n`)
  }

  if (!user) return null

  const pos = ['polly', withBottomNav ? 'with-bnav' : '', inBench ? 'in-bench' : '', compact ? 'compact' : ''].join(' ')

  return (
    <>
      {meeting.recording && (
        <div className="polly-recording" role="status" aria-live="polite">
          <span className="rec-dot" aria-hidden />
          <span className="ellipsis">小波正在记录{meeting.title ? ` · ${meeting.title}` : ''}</span>
          <button className="polly-rec-stop" onClick={stopMeeting}>停止</button>
        </div>
      )}

      <div className={pos}>
        {open && (
          <section className="polly-panel card" role="dialog" aria-label="小助手小波">
            <header className="polly-head">
              <PollyFace mood={mood} size={40} />
              <div className="grow" style={{ minWidth: 0 }}>
                <b>小波 Polly</b>
                <small className="faint ellipsis">{thinking ? '思考中…' : meeting.recording ? '正在记录会议' : model ? `${model.name} · ${model.model}` : '离线知识库模式'}</small>
              </div>
              <button className="icon-btn" title="静默收起到边缘" aria-label="静默收起" onClick={() => { setDocked(true); setOpen(false) }}>
                <Icon name="down" size={15} />
              </button>
              <button className="icon-btn" title="关闭面板" aria-label="关闭面板" onClick={() => setOpen(false)}>
                <Icon name="x" size={15} />
              </button>
            </header>

            <div className="seg sm polly-tabs" role="tablist">
              {([['ask', '问答'], ['act', '快捷操作'], ['notes', '笔记与会议']] as [Tab, string][]).map(([k, label]) => (
                <button key={k} role="tab" aria-pressed={tab === k} aria-selected={tab === k} onClick={() => setTab(k)}>{label}</button>
              ))}
            </div>

            {tab === 'ask' && (
              <>
                <label className="polly-model">
                  <span className="faint">模型</span>
                  <select className="select sm" value={modelId} onChange={(e) => setModelId(e.target.value)} aria-label="小波使用的模型">
                    <option value="">离线内置知识库（不消耗额度）</option>
                    {agents.map((a) => (
                      <option key={a.id} value={a.id} disabled={a.health !== 'ok' && a.health !== 'unknown'}>
                        {a.name} · {a.model}{a.health !== 'ok' && a.health !== 'unknown' ? '（不可用）' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="polly-msgs" ref={listRef}>
                  {!msgs.length && (
                    <div className="polly-hello">
                      <p>你好，我是小波。可以问我 Polylogue 2.1 的任何用法，或说「切换主题」「打开审阅」。</p>
                      <div className="polly-quick">
                        {QUICK_QUESTIONS.map((q) => (
                          <button key={q.id} className="chip" onClick={() => void ask(q.title)}>{q.title}</button>
                        ))}
                      </div>
                    </div>
                  )}
                  {msgs.map((m) => (
                    <div key={m.id} className={`polly-msg ${m.from}`}>
                      <div className="polly-bubble">{m.text}</div>
                      {(m.source || m.route || m.via) && (
                        <div className="polly-meta">
                          {m.source && <span>出处：{m.source}</span>}
                          {m.route && <button className="linkish" onClick={() => runAction(() => { nav(m.route!); return '已打开对应页面' })}>带我去 →</button>}
                          {m.via && <span className="faint">{m.via}</span>}
                        </div>
                      )}
                    </div>
                  ))}
                  {thinking && <div className="polly-msg polly"><div className="polly-bubble polly-typing"><i /><i /><i /></div></div>}
                </div>
                <form className="polly-input" onSubmit={submit}>
                  <input className="input" value={input} onChange={(e) => setInput(e.target.value)} placeholder="问小波，例如：怎么合并验证？" aria-label="向小波提问" maxLength={500} />
                  <button className="btn btn-pri" type="submit" disabled={!input.trim() || thinking} aria-label="发送"><Icon name="send" size={14} /></button>
                </form>
              </>
            )}

            {tab === 'act' && (
              <div className="polly-scroll">
                <p className="faint polly-tip">只做低风险、你本人本就有权限的操作；执行后会提示「由小波代为执行」。删除、批准、预算、密钥等请你亲自操作。</p>
                <div className="polly-actions">
                  <button className="btn" onClick={() => runAction(toggleTheme)}>
                    <Icon name={resolved === 'light' ? 'moon' : 'sun'} size={14} /> 切换{resolved === 'light' ? '深色' : '浅色'}主题
                  </button>
                  {actions.map((a) => (
                    <button key={a.id} className="btn" onClick={() => runAction(a.run)}>
                      <Icon name={a.icon} size={14} /> {a.label}
                      {a.id === 'go:/notifications' && noticeBadge > 0 && <span className="nav-badge bad">{noticeBadge}</span>}
                      {a.id === 'go:/reviews' && reviewTodo > 0 && <span className="nav-badge warn">{reviewTodo}</span>}
                    </button>
                  ))}
                </div>
                {lastUndo && (
                  <div className="polly-undo">
                    <span>{lastUndo.label}</span>
                    <button className="btn sm" onClick={() => { lastUndo.undo(); setLastUndo(null); toast('已撤销') }}>撤销</button>
                  </div>
                )}
                <h4 className="polly-sub">未读通知 {noticeBadge > 0 ? `（${noticeBadge}）` : ''}</h4>
                {notifications.filter((n) => !n.read).slice(0, 5).map((n) => (
                  <button key={n.id} className="polly-notice" onClick={() => runAction(() => { nav(n.sessionId ? `/s/${n.sessionId}` : '/notifications'); return '已打开通知' })}>
                    <b className="ellipsis">{n.title}</b>
                    <small className="faint ellipsis">{n.body}</small>
                  </button>
                ))}
                {!notifications.some((n) => !n.read) && <p className="faint polly-tip">没有未读通知。</p>}
              </div>
            )}

            {tab === 'notes' && (
              <div className="polly-scroll">
                <h4 className="polly-sub">个人笔记 <small className="faint">仅自己可见 · 自动保存在本设备</small></h4>
                <textarea className="textarea polly-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="随手记点什么…" aria-label="个人笔记" />
                <div className="row">
                  <button className="btn sm" onClick={exportNotes} disabled={!notes.trim()}><Icon name="download" size={12} /> 导出 Markdown</button>
                </div>

                <h4 className="polly-sub">团队会议记录</h4>
                {!meeting.recording && (
                  <p className="faint polly-tip">开启后，页面顶部会显示「小波正在记录」提示，避免成员不知情。{roomTitle ? `当前房间：${roomTitle}` : ''}</p>
                )}
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  {meeting.recording
                    ? <button className="btn btn-no sm" onClick={stopMeeting}><Icon name="stop" size={12} /> 停止记录</button>
                    : <button className="btn btn-pri sm" onClick={startMeeting}><Icon name="play" size={12} /> 开始团队会议记录</button>}
                  <button className="btn sm" onClick={() => { save(`polly.meeting.${uid}`, meeting); toast('会议记录已保存') }} disabled={!meeting.entries.length}>保存</button>
                  <button className="btn sm" onClick={exportMeeting} disabled={!meeting.entries.length}><Icon name="download" size={12} /> 导出 Markdown</button>
                  {!meeting.recording && meeting.entries.length > 0 && (
                    <button className="btn sm" onClick={() => setMeeting(EMPTY_MEETING)}>清空</button>
                  )}
                </div>
                {meeting.recording && (
                  <>
                    <input className="input sm" value={meeting.title} onChange={(e) => setMeeting((m) => ({ ...m, title: e.target.value }))} aria-label="会议标题" />
                    <form className="polly-entry" onSubmit={addEntry}>
                      <select className="select sm" value={entryKind} onChange={(e) => setEntryKind(e.target.value as MeetingKind)} aria-label="条目类型">
                        {(['记录', '决定', '待办', '问题'] as MeetingKind[]).map((k) => <option key={k}>{k}</option>)}
                      </select>
                      <input className="input sm" value={entryText} onChange={(e) => setEntryText(e.target.value)} placeholder="例如：待办 · 林 周五前补测试" aria-label="会议条目" />
                      <button className="btn sm btn-pri" type="submit" disabled={!entryText.trim()}>记下</button>
                    </form>
                  </>
                )}
                {meeting.entries.length > 0 && (
                  <ul className="polly-entries">
                    {meeting.entries.map((x, i) => (
                      <li key={i}><span className={`badge k-${x.kind}`}>{x.kind}</span> {x.text}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </section>
        )}

        {docked && !open ? (
          <button className="polly-dot" onClick={() => setDocked(false)} title="唤醒小波" aria-label="唤醒小波">
            <PollyFace mood={mood} size={28} />
            {alertCount > 0 && <span className="polly-dot-badge" aria-hidden />}
          </button>
        ) : (
          <button
            className={`polly-fab ${open ? 'on' : ''} mood-${mood}`}
            onClick={() => setOpen((v) => !v)}
            onContextMenu={(e) => { e.preventDefault(); setDocked(true); setOpen(false) }}
            title={open ? '收起小波' : '小波 Polly · 右键静默收起'}
            aria-label={open ? '收起小助手小波' : `打开小助手小波${alertCount ? `，${alertCount} 项提醒` : ''}`}
            aria-expanded={open}
          >
            <PollyFace mood={mood} size={52} />
            {alertCount > 0 && !open && <span className="polly-badge">{alertCount > 99 ? '99+' : alertCount}</span>}
          </button>
        )}
      </div>
    </>
  )
}

/** 供 Agent 地图等页面引用知识库条目数量 */
export const POLLY_KB_SIZE = POLLY_KB.length
