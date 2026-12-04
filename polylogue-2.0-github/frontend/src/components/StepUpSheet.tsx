import { useEffect, useState, type FormEvent } from 'react'
import { Icon } from './Icon'
import { PasswordField } from './PasswordField'

export interface StepUpProps {
  open: boolean
  title: string
  description: string
  confirmLabel?: string
  danger?: boolean
  onCancel(): void
  /** 返回 Promise；若后端返回密码错误（403 reauth_failed），抛出错误将在抽屉内直接显示 */
  onConfirm(password: string): Promise<void>
}

/**
 * 敏感操作当场验证抽屉（StepUpSheet）：
 * 按第一阶段方案要求：每一次敏感操作都必须当场重新输入密码（不做 5 分钟免验证缓存）。
 * 通行密钥（Passkey / WebAuthn）按钮保留占位并标注“即将支持”。
 */
export function StepUpSheet({
  open,
  title,
  description,
  confirmLabel = '确认并执行',
  danger = false,
  onCancel,
  onConfirm,
}: StepUpProps) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) {
      setPassword('')
      setError('')
      setBusy(false)
      return
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, busy, onCancel])

  if (!open) return null

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!password) {
      setError('请输入当前登录密码以完成当场验证')
      return
    }
    if (busy) return
    setBusy(true)
    setPassword('')
    setError('')
    try {
      await onConfirm(password)
    } catch (err) {
      setError((err as Error).message || '密码验证失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="scrim sheet-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onCancel() }}>
      <form className="sheet sheet-drawer stepup-sheet" role="dialog" aria-modal="true" aria-labelledby="stepup-title" onSubmit={submit}>
        <div className="sheet-handle" aria-hidden />
        <div className="sheet-head">
          <div className="row">
            <Icon name="shield" size={18} style={{ color: danger ? 'var(--bad)' : 'var(--warn)' }} />
            <h2 id="stepup-title">{title}</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onCancel} disabled={busy} aria-label="关闭">
            <Icon name="x" size={16} />
          </button>
        </div>

        <div className="sheet-body">
          <div className={`stepup-banner ${danger ? 'bad' : 'warn'}`}>
            <p>{description}</p>
            <small>安全保护：每次敏感操作都需要当场重新输入密码确认。</small>
          </div>

          <div className="field" style={{ marginTop: 12 }}>
            <label htmlFor="stepup-pw">当前账号密码</label>
            <PasswordField
              id="stepup-pw"
              value={password}
              onChange={(v) => { setPassword(v); if (error) setError('') }}
              autoComplete="current-password"
              placeholder="输入当前登录密码"
              error={Boolean(error)}
              disabled={busy}
              autoFocus
            />
            {error && <div className="error-text" role="alert" style={{ marginTop: 6 }}>{error}</div>}
          </div>

          <button type="button" className="btn btn-quiet block" disabled style={{ marginTop: 10 }}>
            <Icon name="lock" size={14} />
            使用通行密钥验证（即将支持）
          </button>
        </div>

        <div className="sheet-foot">
          <button type="button" className="btn btn-quiet" onClick={onCancel} disabled={busy}>取消</button>
          <button type="submit" className={`btn ${danger ? 'btn-danger-solid' : 'btn-pri'}`} disabled={busy || !password}>
            {busy ? '验证中…' : confirmLabel}
          </button>
        </div>
      </form>
    </div>
  )
}
