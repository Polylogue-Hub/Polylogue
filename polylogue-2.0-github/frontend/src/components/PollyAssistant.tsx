import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { USE_MOCK } from '../api'
import { req } from '../api/client'
import { useSession } from '../state/session'
import { useTheme } from '../state/theme'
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

interface ChatMsg {
  id: number
  from: 'me' | 'polly'
  text: string
  source?: string
  route?: string
  via?: string
  errorHint?: string
}
type MeetingKind = '记录' | '决定' | '待办' | '问题'
interface MeetingEntry { at: string; kind: MeetingKind; text: string }
interface Meeting { recording: boolean; title: string; room: string; started_at: string; entries: MeetingEntry[] }
interface Pos { x: number; y: number }
const EMPTY_MEETING: Meeting = { recording: false, title: '', room: '', started_at: '', entries: [] }

type Tab = 'ask' | 'act' | 'notes'
let msgSeq = 1
const DRAG_THRESHOLD = 6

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

function clampPos(x: number, y: number, size: number, withBottomNav: boolean): Pos {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 390
  const vh = typeof window !== 'undefined' ? window.innerHeight : 844
  const pad = 10
  const topMin = vw < 600 ? 58 : pad
  const bottomReserve = vw < 600 && withBottomNav ? 68 : pad
  const maxX = Math.max(pad, vw - size - pad)
  const maxY = Math.max(topMin, vh - size - bottomReserve)
  return {
    x: Math.min(Math.max(x, pad), maxX),
    y: Math.min(Math.max(y, topMin), maxY),
  }
}

export function PollyAssistant({ withBottomNav, inBench, compact }: { withBottomNav: boolean; inBench: boolean; compact: boolean }) {
  const { user, notifications, unreadCount, pendingTransfer } = useSession()
  const { agents, sessions } = useWorkspace()
  const { resolved, setPref } = useTheme()
  const nav = useNavigate()
  const loc = useLocation()
  const uid = user?.id ?? 'anon'
  const isAdmin = user?.role === 'owner' || user?.role === 'admin'

  const [open, setOpen] = useState(false)
  const [docked, setDocked] = useState<boolean>(() => load(`polly.docked.${uid}`, false))
  const [tab, setTab] = useState<Tab>('ask')
  const [modelPref, setModelPref] = useState<string | null>(() => load<string | null>(`polly.model.${uid}`, null))
  const [msgs, setMsgs] = useState<ChatMsg[]>([])
  const [input, setInput] = useState('')
  const [thinking, setThinking] = useState(false)
  const [notes, setNotes] = useState<string>(() => load(`polly.notes.${uid}`, ''))
  const [meeting, setMeeting] = useState<Meeting>(() => load(`polly.meeting.${uid}`, EMPTY_MEETING))
  const [entryKind, setEntryKind] = useState<MeetingKind>('记录')
  const [entryText, setEntryText] = useState('')
  const [lastUndo, setLastUndo] = useState<{ label: string; undo(): void } | null>(null)
  const [inlineNotice, setInlineNotice] = useState<string>('')
  const [customPos, setCustomPos] = useState<Pos | null>(() => load<Pos | null>(`polly.pos.${uid}`, null))
  const [dragging, setDragging] = useState(false)

  const listRef = useRef<HTMLDivElement>(null)
  const noticeTimer = useRef<number | null>(null)
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    origX: number
    origY: number
    size: number
    moved: boolean
  } | null>(null)
  const suppressClick = useRef(false)

  const showNotice = useCallback((text: string) => {
    setInlineNotice(text)
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => setInlineNotice(''), 3200)
  }, [])

  useEffect(() => () => { if (noticeTimer.current) window.clearTimeout(noticeTimer.current) }, [])
  useEffect(() => save(`polly.docked.${uid}`, docked), [uid, docked])
  useEffect(() => { if (modelPref !== null) save(`polly.model.${uid}`, modelPref) }, [uid, modelPref])
  useEffect(() => save(`polly.meeting.${uid}`, meeting), [uid, meeting])
  useEffect(() => { save(`polly.pos.${uid}`, customPos) }, [uid, customPos])
  useEffect(() => {
    const t = setTimeout(() => save(`polly.notes.${uid}`, notes), 400)
    return () => clearTimeout(t)
  }, [uid, notes])
  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight }) }, [msgs, thinking])

  // 默认自动选用首个健康的已配置 Agent；用户若显式选了离线知识库则保留 ""
  const defaultHealthyAgent = useMemo(
    () => agents.find((a) => a.health === 'ok') ?? agents.find((a) => a.health === 'unknown') ?? null,
    [agents],
  )
  const modelId = modelPref === null ? (defaultHealthyAgent?.id ?? '') : modelPref
  const model = agents.find((a) => a.id === modelId) ?? null
  useEffect(() => {
    if (modelPref && agents.length && !agents.some((a) => a.id === modelPref)) setModelPref('')
  }, [agents, modelPref])

  // 窗口尺寸变化或底部导航切换时自动把自定义位置夹在可视区域内
  useEffect(() => {
    if (!customPos) return
    const sync = () => {
      const size = docked ? 40 : (window.innerWidth < 600 ? 52 : 60)
      setCustomPos((p) => {
        if (!p) return null
        const c = clampPos(p.x, p.y, size, withBottomNav)
        return c.x === p.x && c.y === p.y ? p : c
      })
    }
    sync()
    window.addEventListener('resize', sync)
    return () => window.removeEventListener('resize', sync)
  }, [customPos !== null, docked, withBottomNav]) // eslint-disable-line react-hooks/exhaustive-deps

  // Esc 收起面板
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const reviewTodo = sessions.reduce((acc, s) => acc + (s.pending_approvals ?? 0), 0)
  const noticeBadge = unreadCount + (pendingTransfer?.to_user_id === user?.id ? 1 : 0)
  const alertCount = reviewTodo + noticeBadge
  const roomId = loc.pathname.startsWith('/s/') ? loc.pathname.slice(3).split('/')[0] : ''
  const roomTitle = sessions.find((s) => s.id === roomId)?.title ?? ''

  const mood: PollyMood = thinking ? 'think' : meeting.recording ? 'note' : alertCount > 0 ? 'alert' : 'idle'

  /* ---------- 拖拽定位（鼠标 + 触控 PointerEvents） ---------- */
  function onFabPointerDown(e: ReactPointerEvent<HTMLButtonElement>) {
    if (e.button === 2) return
    const rect = e.currentTarget.getBoundingClientRect()
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: rect.left,
      origY: rect.top,
      size: Math.max(rect.width, rect.height, 44),
      moved: false,
    }
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* ignore */ }
  }

  function onFabPointerMove(e: ReactPointerEvent<HTMLButtonElement>) {
    const d = dragRef.current
    if (!d || d.pointerId !== e.pointerId) return
    const dx = e.clientX - d.startX
    const dy = e.clientY - d.startY
    if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return
    if (!d.moved) {
      d.moved = true
      setDragging(true)
    }
    const next = clampPos(d.origX + dx, d.origY + dy, d.size, withBottomNav)
    setCustomPos(next)
  }

  function onFabPointerEnd(e: ReactPointerEvent<HTMLButtonElement>) {
    const d = dragRef.current
    if (!d || d.pointerId !== e.pointerId) return
    try { e.currentTarget.releasePointerCapture(e.pointerId) } catch { /* ignore */ }
    if (d.moved) {
      suppressClick.current = true
      window.setTimeout(() => { suppressClick.current = false }, 80)
    }
    dragRef.current = null
    setDragging(false)
  }

  /* ---------- 受控动作注册表：反馈严格留在对话框内 ---------- */
  const actions = useMemo(() => {
    const go = (to: string, label: string) => ({
      id: `go:${to}`,
      label,
      icon: 'enter',
      run: () => {
        nav(to)
        return `已打开「${label.replace(/^打开/, '')}」`
      },
    })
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
    showNotice(`${done}（由小波代为执行）`)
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
    const prevHistory = msgs.slice(-8).map((m) => ({
      role: m.from === 'me' ? ('user' as const) : ('assistant' as const),
      content: m.text.slice(0, 1200),
    }))
    setMsgs((m) => [...m, { id: msgSeq++, from: 'me', text: q }])
    setInput('')

    if (FORBIDDEN.test(q)) {
      setMsgs((m) => [...m, {
        id: msgSeq++,
        from: 'polly',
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
      if (model) {
        if (USE_MOCK) {
          await new Promise((r) => setTimeout(r, 260))
          if (hits.length) {
            const [top, ...rest] = hits
            const more = rest.length ? `\n\n相关主题：${rest.map((r) => `「${r.title}」`).join('、')}` : ''
            setMsgs((m) => [...m, {
              id: msgSeq++,
              from: 'polly',
              text: `${top.answer}${more}`,
              source: top.source,
              route: top.route,
              via: `${model.name} · ${model.model}（演示 API）`,
            }])
          } else {
            const roomCtx = roomTitle ? `当前位于房间「${roomTitle}」。` : ''
            setMsgs((m) => [...m, {
              id: msgSeq++,
              from: 'polly',
              text: `${roomCtx}已通过 ${model.name}（${model.model}）收到你的提问：「${q}」。在正式后端部署中，小波会直接调用该 Agent 配置的真实 API Key 与模型接口应答，并把结果限制在本对话框内。`,
              via: `${model.name} · ${model.model}（演示 API）`,
            }])
          }
          return
        }
        try {
          const r = await req<{ reply: string; source?: string; model?: string; agent_name?: string; cost_cny?: number | null }>(
            'POST',
            '/api/assistant/chat',
            {
              agent_id: model.id,
              message: q,
              history: prevHistory,
              context: hits.map((h) => ({ title: h.title, answer: h.answer, source: h.source })),
              room_id: roomId || undefined,
            },
          )
          const costTag = typeof r.cost_cny === 'number' && r.cost_cny > 0 ? ` · ¥${r.cost_cny.toFixed(4)}` : ''
          setMsgs((m) => [...m, {
            id: msgSeq++,
            from: 'polly',
            text: r.reply,
            source: r.source ?? hits[0]?.source,
            route: hits[0]?.route,
            via: `${r.agent_name || model.name} · ${r.model || model.model}${costTag}`,
          }])
          return
        } catch (err) {
          const reason = (err as Error)?.message || '模型接口调用失败'
          if (hits.length) {
            const [top] = hits
            setMsgs((m) => [...m, {
              id: msgSeq++,
              from: 'polly',
              text: top.answer,
              source: top.source,
              route: top.route,
              via: '离线知识库兜底',
              errorHint: `${model.name} API 调用失败（${reason}），已自动回退到离线知识库。`,
            }])
          } else {
            setMsgs((m) => [...m, {
              id: msgSeq++,
              from: 'polly',
              text: `调用 ${model.name}（${model.model}）失败：${reason}。\n\n你可以在上方下拉框切换其他健康模型或「离线内置知识库」，或前往「团队 Agent 池」检查 API Key 配置。`,
              route: '/agents',
              via: `${model.name} · 调用异常`,
            }])
          }
          return
        }
      }

      // 离线内置知识库模式
      await new Promise((r) => setTimeout(r, 180))
      const via = '内置知识库 · 离线'
      if (!hits.length) {
        setMsgs((m) => [...m, {
          id: msgSeq++,
          from: 'polly',
          via,
          text: '这个问题在离线知识库里暂时没有直接条目。你可以在上方选择一个已配置 API 的模型来直接问答，或换个关键词试试。',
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

  /* ---------- 会议记录（状态严格在对话框内展示，不弹全局悬浮条） ---------- */
  function startMeeting() {
    setMeeting({
      recording: true,
      title: roomTitle ? `${roomTitle} · 会议` : '团队会议',
      room: roomTitle,
      started_at: new Date().toISOString(),
      entries: [],
    })
    showNotice('已开始会议记录，记录内容保存在小波对话框内')
  }
  function stopMeeting() {
    setMeeting((m) => ({ ...m, recording: false }))
    showNotice('已停止记录，可保存或导出 Markdown')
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
    showNotice('已导出会议记录 Markdown')
  }
  function exportNotes() {
    download(`小波笔记-${new Date().toISOString().slice(0, 10)}.md`, `# 个人笔记 · ${user?.name ?? ''}\n\n${notes}\n`)
    showNotice('已导出个人笔记 Markdown')
  }

  if (!user) return null

  const posClass = [
    'polly',
    withBottomNav ? 'with-bnav' : '',
    inBench ? 'in-bench' : '',
    compact && !open ? 'compact' : '',
    open ? 'is-open' : '',
    dragging ? 'is-dragging' : '',
    customPos ? 'is-custom-pos' : '',
  ].filter(Boolean).join(' ')

  // 自定义拖拽位置样式：仅控制未展开时的悬浮球坐标；展开后的面板在桌面智能靠边、在手机底部居中抽屉
  const fabAnchorStyle: CSSProperties | undefined = !open && customPos
    ? { left: `${customPos.x}px`, top: `${customPos.y}px`, right: 'auto', bottom: 'auto' }
    : undefined

  // 桌面端如果拖动过位置，打开面板时尽量就近定位且夹在视口内
  const panelStyle: CSSProperties | undefined = useMemo(() => {
    if (!open || !customPos || typeof window === 'undefined' || window.innerWidth < 600) return undefined
    const pw = Math.min(390, window.innerWidth - 32)
    const ph = Math.min(590, window.innerHeight - 80)
    const left = Math.min(Math.max(customPos.x - pw + 60, 16), window.innerWidth - pw - 16)
    const top = Math.min(Math.max(customPos.y - ph + 60, 16), window.innerHeight - ph - 16)
    return { position: 'fixed', left: `${left}px`, top: `${top}px`, right: 'auto', bottom: 'auto', margin: 0 }
  }, [open, customPos])

  return (
    <>
      {open && <div className="polly-scrim" onClick={() => setOpen(false)} aria-hidden />}

      <div className={posClass} style={fabAnchorStyle}>
        {open && (
          <section className="polly-panel card" style={panelStyle} role="dialog" aria-modal="true" aria-label="小助手小波">
            <header className="polly-head">
              <PollyFace mood={mood} size={38} />
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="row" style={{ gap: 6 }}>
                  <b>小波 Polly</b>
                  {meeting.recording && (
                    <span className="badge b-red" style={{ fontSize: 10, padding: '1px 6px' }}>
                      <span className="rec-dot" />记录中
                    </span>
                  )}
                </div>
                <small className="faint ellipsis">
                  {thinking ? '思考中…' : model ? `${model.name} · ${model.model}` : '离线知识库模式'}
                </small>
              </div>
              {customPos && (
                <button
                  className="icon-btn sm"
                  title="复位小波悬浮球位置"
                  aria-label="复位悬浮球位置"
                  onClick={() => { setCustomPos(null); showNotice('已复位悬浮球默认位置') }}
                >
                  <Icon name="retry" size={14} />
                </button>
              )}
              <button className="icon-btn sm" title="静默收起到边缘" aria-label="静默收起" onClick={() => { setDocked(true); setOpen(false) }}>
                <Icon name="down" size={15} />
              </button>
              <button className="icon-btn sm" title="关闭面板" aria-label="关闭面板" onClick={() => setOpen(false)}>
                <Icon name="x" size={15} />
              </button>
            </header>

            <div className="seg sm polly-tabs" role="tablist">
              {([['ask', '问答'], ['act', '快捷操作'], ['notes', '笔记与会议']] as [Tab, string][]).map(([k, label]) => (
                <button key={k} role="tab" aria-pressed={tab === k} aria-selected={tab === k} onClick={() => setTab(k)}>{label}</button>
              ))}
            </div>

            {inlineNotice && (
              <div className="polly-inline-notice" role="status" aria-live="polite">
                <Icon name="check" size={12} />
                <span>{inlineNotice}</span>
              </div>
            )}

            {tab === 'ask' && (
              <>
                <label className="polly-model">
                  <span className="faint">API 模型</span>
                  <select
                    className="select sm"
                    value={modelId}
                    onChange={(e) => setModelPref(e.target.value)}
                    aria-label="小波使用的模型"
                  >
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
                      <p>
                        你好，我是小波。{model ? `当前已接入「${model.name}」API，直接发问即可` : '当前使用离线知识库，也可在上方选择已配置的 Agent API'}。
                        所有回答仅展示在当前对话框内；按住小波图标可自由拖动位置。
                      </p>
                      <div className="polly-quick">
                        {QUICK_QUESTIONS.map((q) => (
                          <button key={q.id} className="chip" onClick={() => void ask(q.title)}>{q.title}</button>
                        ))}
                      </div>
                    </div>
                  )}
                  {msgs.map((m) => (
                    <div key={m.id} className={`polly-msg from-${m.from}`}>
                      {m.errorHint && <div className="polly-err-note">{m.errorHint}</div>}
                      <div className="polly-bubble">{m.text}</div>
                      {(m.source || m.route || m.via) && (
                        <div className="polly-meta">
                          {m.source && <span>出处：{m.source}</span>}
                          {m.route && (
                            <button className="linkish" onClick={() => { runAction(() => { nav(m.route!); return '已打开对应页面' }); if (window.innerWidth < 600) setOpen(false) }}>
                              带我去 →
                            </button>
                          )}
                          {m.via && <span className="faint">{m.via}</span>}
                        </div>
                      )}
                    </div>
                  ))}
                  {thinking && <div className="polly-msg from-polly"><div className="polly-bubble polly-typing"><i /><i /><i /></div></div>}
                </div>

                <form className="polly-input" onSubmit={submit}>
                  <input
                    className="input"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder={model ? `向 ${model.name} 提问…` : '问小波，例如：怎么合并验证？'}
                    aria-label="向小波提问"
                    maxLength={500}
                  />
                  <button className="btn btn-pri" type="submit" disabled={!input.trim() || thinking} aria-label="发送">
                    <Icon name="send" size={14} />
                  </button>
                </form>
              </>
            )}

            {tab === 'act' && (
              <div className="polly-scroll">
                <p className="faint polly-tip">只做低风险、你本人本就有权限的操作；删除、批准、预算、密钥等请你亲自操作。</p>
                <div className="polly-actions">
                  <button className="btn" onClick={() => runAction(toggleTheme)}>
                    <Icon name={resolved === 'light' ? 'moon' : 'sun'} size={14} /> 切换{resolved === 'light' ? '深色' : '浅色'}主题
                  </button>
                  {actions.map((a) => (
                    <button key={a.id} className="btn" onClick={() => { runAction(a.run); if (window.innerWidth < 600) setOpen(false) }}>
                      <Icon name={a.icon} size={14} /> {a.label}
                      {a.id === 'go:/notifications' && noticeBadge > 0 && <span className="nav-badge bad">{noticeBadge}</span>}
                      {a.id === 'go:/reviews' && reviewTodo > 0 && <span className="nav-badge warn">{reviewTodo}</span>}
                    </button>
                  ))}
                </div>
                {lastUndo && (
                  <div className="polly-undo">
                    <span>{lastUndo.label}</span>
                    <button className="btn sm" onClick={() => { lastUndo.undo(); setLastUndo(null); showNotice('已撤销上次切换') }}>撤销</button>
                  </div>
                )}
                <h4 className="polly-sub">未读通知 {noticeBadge > 0 ? `（${noticeBadge}）` : ''}</h4>
                {notifications.filter((n) => !n.read).slice(0, 5).map((n) => (
                  <button key={n.id} className="polly-notice" onClick={() => { runAction(() => { nav(n.sessionId ? `/s/${n.sessionId}` : '/notifications'); return '已打开通知' }); if (window.innerWidth < 600) setOpen(false) }}>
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
                  <p className="faint polly-tip">记录状态与内容仅在小波对话框内维护，支持一键导出 Markdown。{roomTitle ? `当前房间：${roomTitle}` : ''}</p>
                )}
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  {meeting.recording
                    ? <button className="btn btn-no sm" onClick={stopMeeting}><Icon name="stop" size={12} /> 停止记录</button>
                    : <button className="btn btn-pri sm" onClick={startMeeting}><Icon name="play" size={12} /> 开始团队会议记录</button>}
                  <button className="btn sm" onClick={() => { save(`polly.meeting.${uid}`, meeting); showNotice('会议记录已保存') }} disabled={!meeting.entries.length}>保存</button>
                  <button className="btn sm" onClick={exportMeeting} disabled={!meeting.entries.length}><Icon name="download" size={12} /> 导出 Markdown</button>
                  {!meeting.recording && meeting.entries.length > 0 && (
                    <button className="btn sm" onClick={() => { setMeeting(EMPTY_MEETING); showNotice('已清空本次会议记录') }}>清空</button>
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

        {/* 展开对话框时隐藏悬浮球，避免遮挡对话框内按钮与快捷问题 */}
        {!open && (
          docked ? (
            <button
              className="polly-dot"
              onPointerDown={onFabPointerDown}
              onPointerMove={onFabPointerMove}
              onPointerUp={onFabPointerEnd}
              onPointerCancel={onFabPointerEnd}
              onClick={() => { if (suppressClick.current) return; setDocked(false); setOpen(true) }}
              title="拖动可移动位置 · 点击唤醒小波"
              aria-label="唤醒小波"
            >
              <PollyFace mood={mood} size={28} />
              {(alertCount > 0 || meeting.recording) && <span className={`polly-dot-badge ${meeting.recording ? 'rec' : ''}`} aria-hidden />}
            </button>
          ) : (
            <button
              className={`polly-fab mood-${mood} ${dragging ? 'dragging' : ''}`}
              onPointerDown={onFabPointerDown}
              onPointerMove={onFabPointerMove}
              onPointerUp={onFabPointerEnd}
              onPointerCancel={onFabPointerEnd}
              onClick={() => { if (suppressClick.current) return; setOpen(true) }}
              onContextMenu={(e) => { e.preventDefault(); setDocked(true); setOpen(false) }}
              title="小波 Polly · 按住可拖动位置，右键静默收起"
              aria-label={`打开小助手小波${alertCount ? `，${alertCount} 项提醒` : ''}`}
              aria-expanded={open}
            >
              <PollyFace mood={mood} size={50} />
              {meeting.recording && <span className="polly-rec-pip" aria-label="正在记录会议" />}
              {alertCount > 0 && <span className="polly-badge">{alertCount > 99 ? '99+' : alertCount}</span>}
            </button>
          )
        )}
      </div>
    </>
  )
}

/** 供 Agent 地图等页面引用知识库条目数量 */
export const POLLY_KB_SIZE = POLLY_KB.length
