import { useState } from 'react'
import { Icon } from './Icon'

export function checkPasswordRules(pw: string) {
  return {
    length: pw.length >= 6 && pw.length <= 64,
    upper: /[A-Z]/.test(pw),
    lower: /[a-z]/.test(pw),
    digit: /[0-9]/.test(pw),
  }
}

export function passwordRulesAllPass(pw: string): boolean {
  const r = checkPasswordRules(pw)
  return r.length && r.upper && r.lower && r.digit
}

interface PasswordFieldProps {
  id: string
  value: string
  onChange(v: string): void
  autoComplete: 'current-password' | 'new-password'
  placeholder?: string
  disabled?: boolean
  error?: boolean
  describedBy?: string
  autoFocus?: boolean
}

export function PasswordField({
  id,
  value,
  onChange,
  autoComplete,
  placeholder,
  disabled,
  error,
  describedBy,
  autoFocus,
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false)
  return (
    <div className={`pw-wrap ${error ? 'err' : ''}`}>
      <input
        id={id}
        className="input pw-input"
        type={visible ? 'text' : 'password'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        placeholder={placeholder}
        disabled={disabled}
        autoFocus={autoFocus}
        aria-invalid={error || undefined}
        aria-describedby={describedBy}
      />
      <button
        type="button"
        className="pw-eye"
        aria-label={visible ? '隐藏密码' : '显示密码'}
        aria-pressed={visible}
        onClick={() => setVisible((v) => !v)}
        disabled={disabled}
      >
        <Icon name={visible ? 'eyeOff' : 'eye'} size={17} />
      </button>
    </div>
  )
}

export function PasswordRules({ password, blacklistError }: { password: string; blacklistError?: string }) {
  const r = checkPasswordRules(password)
  const touched = password.length > 0
  const items: { key: keyof typeof r; label: string }[] = [
    { key: 'length', label: '6–64 位长度' },
    { key: 'upper', label: '包含大写字母 (A-Z)' },
    { key: 'lower', label: '包含小写字母 (a-z)' },
    { key: 'digit', label: '包含数字 (0-9)' },
  ]
  return (
    <div className="pw-rules-wrap" aria-live="polite">
      <div className="pw-rules">
        {items.map((it) => {
          const ok = r[it.key]
          const cls = !touched ? 'idle' : ok ? 'ok' : 'bad'
          return (
            <span key={it.key} className={`pw-rule ${cls}`}>
              <i aria-hidden>{!touched ? '·' : ok ? '✓' : '✕'}</i>
              {it.label}
            </span>
          )
        })}
      </div>
      {blacklistError && (
        <div className="pw-blacklist-alert" role="alert">
          <Icon name="warn" size={14} />
          <span>{blacklistError}</span>
        </div>
      )}
    </div>
  )
}
