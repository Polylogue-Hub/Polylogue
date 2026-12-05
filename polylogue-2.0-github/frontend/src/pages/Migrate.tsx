import { useState, type FormEvent } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { api, ApiError } from '../api'
import { BrandMark, Icon } from '../components/Icon'
import { PasswordField, PasswordRules, passwordRulesAllPass } from '../components/PasswordField'
import { useSession } from '../state/session'
import { useToast } from '../state/toast'

const USERNAME_RE = /^[A-Za-z0-9_]{3,32}$/

/**
 * 老用户强制迁移向导（needs_migration === true 时必须完成，不可返回进入其他页面）。
 */
export function MigratePage() {
  const { user, setUser } = useSession()
  const toast = useToast()
  const nav = useNavigate()

  const [username, setUsername] = useState('')
  const [name, setName] = useState(user?.name ?? '')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState('')
  const [blacklistError, setBlacklistError] = useState('')
  const [busy, setBusy] = useState(false)

  if (!user) return <Navigate to="/login" replace />
  if (!user.needs_migration) return <Navigate to="/" replace />

  const usernameValid = USERNAME_RE.test(username.trim())
  const pwOk = passwordRulesAllPass(password)
  const confirmOk = confirmPassword.length > 0 && confirmPassword === password
  const canSubmit = !busy && usernameValid && name.trim().length >= 1 && pwOk && confirmOk

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    setBlacklistError('')
    if (!usernameValid) return setError('用户名必须为 3–32 位字母、数字或下划线')
    if (!pwOk) return setError('新密码未满足长度与字符要求')
    if (!confirmOk) return setError('两次输入的密码不一致')

    setBusy(true)
    try {
      const updated = await api.migrate({
        username: username.trim(),
        password,
        confirm_password: confirmPassword,
        name: name.trim() || undefined,
      })
      setUser(updated)
      toast('账号迁移完成！其他旧设备会话已自动下线')
      nav('/', { replace: true })
    } catch (err) {
      if (err instanceof ApiError && err.code === 'weak_password') {
        setBlacklistError(err.message)
      } else {
        setError((err as Error).message || '迁移失败，请重试')
      }
    } finally {
      setBusy(false)
    }
  }

  async function signOut() {
    await api.logout().catch(() => {})
    setUser(null)
    nav('/login', { replace: true })
  }

  return (
    <section className="auth-page">
      <form className="auth-card" onSubmit={submit} noValidate>
        <div className="row" style={{ gap: 12 }}>
          <BrandMark size={36} />
          <div className="grow">
            <h1 style={{ fontSize: '1.35rem' }}>升级你的老账号</h1>
            <p className="faint" style={{ fontSize: 12.5 }}>完成用户名和密码设置后即可继续使用工作台</p>
          </div>
          <button type="button" className="btn btn-quiet sm" onClick={signOut}>退出登录</button>
        </div>

        <ol className="timeline-steps" aria-label="迁移进度">
          <li className="done"><span className="tl-dot">✓</span><span>已验证旧账号身份（{user.name}）</span></li>
          <li className="cur"><span className="tl-dot">2</span><span>设置独立用户名和密码</span></li>
          <li><span className="tl-dot">3</span><span>进入工作台（通行密钥即将支持）</span></li>
        </ol>

        <div className="auth-alert warn">
          <Icon name="shield" size={15} />
          <span>为保障账号安全，完成迁移前暂时无法进入其他页面；提交后你在其他设备上的旧会话会自动退出。</span>
        </div>

        <div className="field">
          <div className="row">
            <label htmlFor="mig-username">用户名</label>
            <span className="sp" />
            <small className="faint">3–32 位字母/数字/下划线，设定后不可修改</small>
          </div>
          <input
            id="mig-username"
            className={`input ${username && !usernameValid ? 'err' : ''}`}
            type="text"
            value={username}
            onChange={(e) => { setUsername(e.target.value); if (error) setError('') }}
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            placeholder="例如：laowang_dev"
            disabled={busy}
            autoFocus
          />
          {username && !usernameValid && <small className="error-text">用户名必须为 3–32 位字母、数字或下划线</small>}
        </div>

        <div className="field">
          <label htmlFor="mig-name">显示名</label>
          <input
            id="mig-name"
            className="input"
            value={name}
            maxLength={32}
            onChange={(e) => setName(e.target.value)}
            disabled={busy}
          />
        </div>

        <div className="field">
          <label htmlFor="mig-pw">设置新密码</label>
          <PasswordField
            id="mig-pw"
            value={password}
            onChange={(v) => { setPassword(v); if (blacklistError) setBlacklistError(''); if (error) setError('') }}
            autoComplete="new-password"
            placeholder="6–64 位，含大小写字母与数字"
            error={Boolean(blacklistError)}
            disabled={busy}
          />
          <PasswordRules password={password} blacklistError={blacklistError} />
        </div>

        <div className="field">
          <label htmlFor="mig-pw2">确认新密码</label>
          <PasswordField
            id="mig-pw2"
            value={confirmPassword}
            onChange={(v) => { setConfirmPassword(v); if (error) setError('') }}
            autoComplete="new-password"
            placeholder="再次输入新密码"
            error={Boolean(confirmPassword && !confirmOk)}
            disabled={busy}
          />
          {confirmPassword && !confirmOk && <small className="error-text">两次输入的密码不一致</small>}
        </div>

        {error && (
          <div className="auth-alert bad" role="alert">
            <Icon name="warn" size={15} />
            <span>{error}</span>
          </div>
        )}

        <button className="btn btn-pri btn-lg block" type="submit" disabled={!canSubmit}>
          {busy ? '正在保存…' : '完成迁移并进入工作台'}
        </button>
      </form>
    </section>
  )
}
