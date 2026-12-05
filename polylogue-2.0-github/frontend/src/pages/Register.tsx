import { useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { api, ApiError, USE_MOCK } from '../api'
import { CodeBox } from '../components/CodeBox'
import { BrandMark, Icon } from '../components/Icon'
import { PasswordField, PasswordRules, passwordRulesAllPass } from '../components/PasswordField'
import { useSession } from '../state/session'

const USERNAME_RE = /^[A-Za-z0-9_]{3,32}$/

export function RegisterPage() {
  const { user, setUser } = useSession()
  const nav = useNavigate()
  const { search } = useLocation()
  const prefill = new URLSearchParams(search).get('invite') ?? ''

  const [inviteCode, setInviteCode] = useState(() => prefill.replace(/[^0-9a-z]/gi, '').toUpperCase().slice(0, 12))
  const [username, setUsername] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState('')
  const [blacklistError, setBlacklistError] = useState('')
  const [busy, setBusy] = useState(false)

  if (user) {
    if (user.needs_migration) return <Navigate to="/migrate" replace />
    return <Navigate to="/" replace />
  }

  const cleanInvite = inviteCode.replace(/[^0-9a-z]/gi, '').toUpperCase()
  const usernameValid = USERNAME_RE.test(username.trim())
  const pwOk = passwordRulesAllPass(password)
  const confirmOk = confirmPassword.length > 0 && confirmPassword === password
  const canSubmit = !busy && cleanInvite.length >= 6 && usernameValid && name.trim().length >= 1 && pwOk && confirmOk

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    setBlacklistError('')
    if (cleanInvite.length < 6) return setError('请完整输入团队邀请码（兼容旧 6 位及新版 10 位码）')
    if (!usernameValid) return setError('用户名必须为 3–32 位字母、数字或下划线')
    if (!name.trim()) return setError('请填写你在团队中的显示名')
    if (!pwOk) return setError('密码未满足长度与字符要求')
    if (!confirmOk) return setError('两次输入的密码不一致')

    setBusy(true)
    try {
      const u = await api.register({
        invite_code: cleanInvite,
        username: username.trim(),
        name: name.trim(),
        password,
        confirm_password: confirmPassword,
      })
      setUser(u)
      nav('/', { replace: true })
    } catch (err) {
      if (err instanceof ApiError && err.code === 'weak_password') {
        setBlacklistError(err.message)
      } else {
        setError((err as Error).message || '注册失败，请检查信息后重试')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="auth-page">
      <form className="auth-card" onSubmit={submit} noValidate>
        <div className="row" style={{ gap: 12 }}>
          <BrandMark size={36} />
          <div>
            <h1 style={{ fontSize: '1.35rem' }}>用邀请码加入团队</h1>
            <p className="faint" style={{ fontSize: 12.5 }}>邀请码仅用于注册，此后请使用用户名和密码登录</p>
          </div>
        </div>

        <div className="field">
          <div className="row">
            <label htmlFor="reg-invite">团队邀请码</label>
            <span className="sp" />
            <small className="faint">支持整段粘贴自动分格 · 兼容 6–10 位</small>
          </div>
          <CodeBox
            id="reg-invite"
            value={inviteCode}
            onChange={(v) => { setInviteCode(v); if (error) setError('') }}
            length={10}
            groupSize={5}
            label="团队邀请码"
            disabled={busy}
            autoFocus={!prefill}
          />
          {USE_MOCK && (
            <small className="faint">演示可用邀请码：<code className="mono">K7QM2XPA9B</code></small>
          )}
        </div>

        <div className="field">
          <div className="row">
            <label htmlFor="reg-username">用户名</label>
            <span className="sp" />
            <small className="faint">登录用，3–32 位字母/数字/下划线，注册后不可改</small>
          </div>
          <input
            id="reg-username"
            className={`input ${username && !usernameValid ? 'err' : ''}`}
            type="text"
            value={username}
            onChange={(e) => { setUsername(e.target.value); if (error) setError('') }}
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="例如：alice_dev"
            disabled={busy}
          />
          {username && !usernameValid && (
            <small className="error-text">用户名只能包含字母、数字和下划线，长度 3–32 位</small>
          )}
        </div>

        <div className="field">
          <div className="row">
            <label htmlFor="reg-name">显示名</label>
            <span className="sp" />
            <small className="faint">房间内展示的名称，随时可改</small>
          </div>
          <input
            id="reg-name"
            className="input"
            type="text"
            value={name}
            maxLength={32}
            onChange={(e) => setName(e.target.value)}
            autoComplete="nickname"
            placeholder="例如：陈晨"
            disabled={busy}
          />
        </div>

        <div className="field">
          <label htmlFor="reg-pw">设置密码</label>
          <PasswordField
            id="reg-pw"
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
          <label htmlFor="reg-pw2">确认密码</label>
          <PasswordField
            id="reg-pw2"
            value={confirmPassword}
            onChange={(v) => { setConfirmPassword(v); if (error) setError('') }}
            autoComplete="new-password"
            placeholder="再次输入密码"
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
          {busy ? '正在创建账号…' : '注册并登录'}
        </button>

        <div className="auth-links">
          <span className="faint">已有账号？</span>
          <Link to={`/login${search}`}>去登录</Link>
        </div>
      </form>
    </section>
  )
}
