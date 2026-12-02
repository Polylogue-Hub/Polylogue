import { useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { api, USE_MOCK } from '../api'
import { BrandMark, Icon } from '../components/Icon'
import { useSession } from '../state/session'

export function LoginPage() {
  const { user, setUser } = useSession()
  const nav = useNavigate()
  const { search } = useLocation()
  const [code, setCode] = useState<string[]>(Array(6).fill(''))
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const boxes = useRef<(HTMLInputElement | null)[]>([])

  if (user) return <Navigate to={{ pathname: '/', search }} replace />

  const setAt = (i: number, v: string) => {
    const ch = v.replace(/[^0-9a-z]/gi, '').slice(-1).toUpperCase()
    setCode((c) => c.map((x, j) => (j === i ? ch : x)))
    if (ch && i < 5) boxes.current[i + 1]?.focus()
  }
  const onKey = (i: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !code[i] && i > 0) boxes.current[i - 1]?.focus()
  }
  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const t = e.clipboardData.getData('text').replace(/[^0-9a-z]/gi, '').toUpperCase().slice(0, 6)
    if (!t) return
    e.preventDefault()
    setCode(Array.from({ length: 6 }, (_, i) => t[i] ?? ''))
    boxes.current[Math.min(t.length, 5)]?.focus()
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    const c = code.join('')
    if (c.length !== 6) return setError('邀请码是 6 位')
    if (!name.trim()) return setError('填写你在团队中的昵称')
    setBusy(true)
    setError('')
    try {
      setUser(await api.login(c, name.trim()))
      nav({ pathname: '/', search })
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="login">
      <div className="login-art" aria-hidden>
        <div className="login-showcase">
          <div className="ls-head">
            <span className="badge b-ok"><span className="dot d-ok" />多人多 Agent 协作中</span>
            <span className="branch-pill mono"><Icon name="branch" size={12} />acme/pay-gateway · main</span>
          </div>
          <div className="ls-flow">
            <div className="ls-step done"><span className="ag-box" style={{ background: '#c9744a' }}>C</span><div><b>Claude Opus</b><small>架构规划 · @委托子任务</small></div></div>
            <div className="ls-step active"><span className="ag-box" style={{ background: '#2f8f6f' }}>X</span><div><b>Codex</b><small>独立 Worktree 编码 · +128 −31</small></div></div>
            <div className="ls-step"><span className="ag-box" style={{ background: '#4a73d9' }}>G</span><div><b>Gemini 2.5 Pro</b><small>交叉验证审查 · 写入共享记忆</small></div></div>
          </div>
          <div className="ls-foot">
            <span><Icon name="shield" size={13} />危险命令与 Git Push 审批闸门</span>
            <span><Icon name="bolt" size={13} />费用归属透明</span>
          </div>
        </div>
        <p className="caption">从「一个人和 AI 聊天」到「一支混编团队在同一个仓库里开发」：人类与各自 Agent 共处同一时间线、独立 Worktree 隔离改动、共享架构记忆。</p>
      </div>
      <form className="login-form" onSubmit={submit}>
        <BrandMark size={44} />
        <div>
          <h1>Polylogue</h1>
          <p className="lede" style={{ marginTop: 10 }}>多人多 Agent 合作开发工作台。使用团队邀请码登录，带上你的 Agent 加入协作房间。</p>
        </div>
        <div className="field">
          <label htmlFor="c0">团队邀请码</label>
          <div className="code-boxes">
            {code.map((v, i) => (
              <input key={i} id={`c${i}`} ref={(el) => { boxes.current[i] = el }} value={v} maxLength={2} inputMode="text" autoCapitalize="characters" autoCorrect="off" spellCheck={false} autoComplete="off"
                aria-label={`邀请码第 ${i + 1} 位`} onChange={(e) => setAt(i, e.target.value)} onKeyDown={(e) => onKey(i, e)} onPaste={onPaste} />
            ))}
          </div>
        </div>
        <div className="field" style={{ maxWidth: 320 }}>
          <label htmlFor="nick">你的团队昵称</label>
          <input className="input" id="nick" value={name} onChange={(e) => setName(e.target.value)} autoComplete="nickname" placeholder="例如：林" />
        </div>
        {error && <div className="error-text" role="alert">{error}</div>}
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <button className="btn btn-pri btn-lg" type="submit" disabled={busy}>{busy ? '进入工作台…' : '登录工作台'}</button>
          <span className="hint">{USE_MOCK ? '演示模式：任意 6 位邀请码即可进入。' : '同一邀请码与昵称可在电脑、手机、平板多端登录，已配置的模型自动随账号同步。'}</span>
        </div>
      </form>
    </section>
  )
}
