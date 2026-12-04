import { useMemo, useState } from 'react'
import { Icon } from './Icon'

interface Props {
  filename: string
  initialContent: string
  onClose(): void
  onSave(nextContent: string, summary: string): Promise<void> | void
}

/**
 * 轻量单文件编辑器（通过 React.lazy 按需加载，不进首屏 JS 包）：
 * 适用于移动端或审阅页快速修改几行文案/配置/拼写，并生成简洁提交说明。
 */
export function LiteCodeEditor({ filename, initialContent, onClose, onSave }: Props) {
  const [content, setContent] = useState(initialContent)
  const [summary, setSummary] = useState(`fix: 小幅修改 ${filename}`)
  const [saving, setSaving] = useState(false)

  const stats = useMemo(() => {
    const oldLines = initialContent.split('\n')
    const newLines = content.split('\n')
    let changed = 0
    const max = Math.max(oldLines.length, newLines.length)
    for (let i = 0; i < max; i++) {
      if (oldLines[i] !== newLines[i]) changed++
    }
    return { total: newLines.length, changed }
  }, [initialContent, content])

  async function submit() {
    setSaving(true)
    try {
      await onSave(content, summary.trim() || `update ${filename}`)
      onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="scrim sheet-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget && !saving) onClose() }}>
      <div className="sheet sheet-drawer" style={{ maxWidth: 720 }} role="dialog" aria-modal="true" aria-labelledby="lite-ed-title">
        <div className="sheet-handle" aria-hidden />
        <div className="sheet-head">
          <div>
            <h2 id="lite-ed-title" className="mono" style={{ fontSize: 15 }}>{filename}</h2>
            <small className="faint">轻量单文件编辑 · 共 {stats.total} 行 · 改动 {stats.changed} 行</small>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="x" /></button>
        </div>

        <div className="sheet-body col gap3">
          <textarea
            className="input mono lite-editor-area"
            rows={12}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            spellCheck={false}
            aria-label={`编辑 ${filename}`}
          />
          <div className="field">
            <label htmlFor="lite-ed-msg">提交说明</label>
            <input
              id="lite-ed-msg"
              className="input"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
            />
          </div>
        </div>

        <div className="sheet-foot">
          <button className="btn btn-quiet" onClick={onClose} disabled={saving}>取消</button>
          <button className="btn btn-pri" onClick={submit} disabled={saving || content === initialContent}>
            <Icon name="check" size={13} />{saving ? '提交中…' : '保存小改动'}
          </button>
        </div>
      </div>
    </div>
  )
}

export default LiteCodeEditor
