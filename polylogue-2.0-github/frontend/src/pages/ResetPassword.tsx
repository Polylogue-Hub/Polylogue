import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, ApiError, USE_MOCK } from '../api'
import { CodeBox } from '../components/CodeBox'
import { BrandMark, Icon } from '../components/Icon'
import { PasswordField, PasswordRules, passwordRulesAllPass } from '../components/PasswordField'
import { useToast } from '../state/toast'

export function ResetPasswordPage() {
  const nav = useNavigate()
  const toast = useToast()

  const [username, setUsername] = useState('')
  const [resetCode, setResetCode] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState('')
  const [blacklistError, setBlacklistError] = useState('')
  const [busy, setBusy] = useState(false)
  const [doneUser, setDoneUser] = useState<string | null>(null)

  const cleanCode = resetCode.replace(/[^0-9a-z]/gi, '').toUpperCase()
  const pwOk = passwordRulesAllPass(newPassword)
  const confirmOk = confirmPassword.length > 0 && confirmPassword === newPassword
  const canSubmit = !busy && cleanCode.length >= 8 && pwOk && confirmOk

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    setBlacklistError('')
    if (cleanCode.length < 8) return setError('请完整输入管理员生成的 12 位一次性重置码')
    if (!pwOk) return setError('新密码未满足长度与字符要求')
    if (!confirmOk) return setError('两次输入的新密码不一致')

    setBusy(true)
    try {
      const res = await api.resetPassword({
        username: username.trim() || undefined,
        reset_code: cleanCode,
        new_password: newPassword,
        confirm_password: confirmPassword,
      })
      setDoneUser(res.username || username.trim() || '你的账号')
      toast('密码已重置，其他设备已全部退出登录')
    } catch (err) {
      if (err instanceof ApiError && err.code === 'weak_password') {
        setBlacklistError(err.message)
      } else {
        setError((err as Error).message || '重置密码失败，请核对重置码后重试')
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
            <h1 style={{ fontSize: '1.35rem' }}>使用重置码设新密码</h1>
            <p className="faint" style={{ fontSize: 12.5 }}>向团队管理员申请 24 小时一次性重置码</p>
          </div>
        </div>

        {doneUser ? (
          <div className="auth-stack">
            <div className="auth-alert ok">
              <Icon name="check" size={16} />
              <span>账号 <b>{doneUser}</b> 密码已更新，一次性重置码已作废，所有旧设备会话已下线。</span>
            </div>
            <button type="button" className="btn btn-pri btn-lg block" onClick={() => nav('/login', { replace: true })}>
              使用新密码登录
            </button>
          </div>
        ) : (
          <>
            <div className="field">
              <div className="row">
                <label htmlFor="rst-user">用户名（选填但建议填写）</label>
              </div>
              <input
                id="rst-user"
                className="input"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                autoCapitalize="none"
                placeholder="例如：xiaoyu"
                disabled={busy}
              />
            </div>

            <div className="field">
              <div className="row">
                <label htmlFor="rst-code">12 位一次性重置码</label>
                <span className="sp" />
                <small className="faint">支持整段粘贴</small>
              </div>
              <CodeBox
                id="rst-code"
                value={resetCode}
                onChange={(v) => { setResetCode(v); if (error) setError('') }}
                length={12}
                groupSize={4}
                label="重置码"
                disabled={busy}
              />
              {USE_MOCK && (
                <small className="faint">演示可用重置码：<code className="mono">RST123456789</code>（对应 xiaoyu）</small>
              )}
            </div>

            <div className="field">
              <label htmlFor="rst-pw">新密码</label>
              <PasswordField
                id="rst-pw"
                value={newPassword}
                onChange={(v) => { setNewPassword(v); if (blacklistError) setBlacklistError(''); if (error) setError('') }}
                autoComplete="new-password"
                placeholder="6–64 位，含大小写字母与数字"
                error={Boolean(blacklistError)}
                disabled={busy}
              />
              <PasswordRules password={newPassword} blacklistError={blacklistError} />
            </div>

            <div className="field">
              <label htmlFor="rst-pw2">确认新密码</label>
              <PasswordField
                id="rst-pw2"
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
              {busy ? '正在重置…' : '确认重设密码'}
            </button>

            <div className="auth-links">
              <Link to="/login">← 返回登录</Link>
            </div>
          </>
        )}
      </form>
    </section>
  )
}
