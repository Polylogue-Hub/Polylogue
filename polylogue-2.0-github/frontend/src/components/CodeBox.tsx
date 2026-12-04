import { useRef, useState } from 'react'

interface CodeBoxProps {
  id?: string
  value: string
  onChange(v: string): void
  /** 最大位数：邀请码默认 10（兼容旧 6 位/8 位/新 10 位），重置码 12 */
  length?: number
  /** 分组大小（用于短横线分隔展示），默认 5（10位）或 4（8/12位） */
  groupSize?: number
  label?: string
  disabled?: boolean
  error?: boolean
  autoFocus?: boolean
}

/**
 * 分格码输入组件：
 * 底层使用单个真实 <input autocomplete="one-time-code">，完美支持系统粘贴、密码管理器与读屏器。
 * 整段粘贴时自动去除空格、横杠并转为大写自动分格；兼容旧 6 位邀请码、8 位码、新 10 位邀请码和 12 位重置码。
 */
export function CodeBox({
  id,
  value,
  onChange,
  length = 10,
  groupSize,
  label = '邀请码',
  disabled,
  error,
  autoFocus,
}: CodeBoxProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [focused, setFocused] = useState(false)
  const clean = value.replace(/[^0-9a-z]/gi, '').toUpperCase().slice(0, length)
  const gSize = groupSize ?? (length === 6 ? 3 : length === 10 ? 5 : 4)

  const handleText = (raw: string) => {
    const cleaned = raw.replace(/[^0-9a-z]/gi, '').toUpperCase().slice(0, length)
    onChange(cleaned)
  }

  return (
    <div
      className={`codebox ${focused ? 'is-focus' : ''} ${error ? 'is-err' : ''} ${disabled ? 'is-dis' : ''}`}
      onClick={() => inputRef.current?.focus()}
    >
      <input
        ref={inputRef}
        id={id}
        className="codebox-real"
        type="text"
        value={clean}
        maxLength={length + 4}
        inputMode="text"
        autoCapitalize="characters"
        autoCorrect="off"
        autoComplete="one-time-code"
        spellCheck={false}
        disabled={disabled}
        autoFocus={autoFocus}
        aria-label={`${label}，最多 ${length} 位`}
        aria-invalid={error || undefined}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => handleText(e.target.value)}
        onPaste={(e) => {
          const text = e.clipboardData.getData('text')
          if (text) {
            e.preventDefault()
            handleText(text)
          }
        }}
      />
      <div className="codebox-cells" aria-hidden>
        {Array.from({ length }, (_, idx) => {
          const ch = clean[idx] ?? ''
          const isCur = focused && (idx === clean.length || (clean.length === length && idx === length - 1))
          const showSep = idx > 0 && idx % gSize === 0
          return (
            <span key={idx} className="codebox-unit">
              {showSep && <span className="codebox-sep">–</span>}
              <span className={`codebox-cell mono ${ch ? 'filled' : ''} ${isCur ? 'cur' : ''}`}>{ch}</span>
            </span>
          )
        })}
      </div>
    </div>
  )
}
