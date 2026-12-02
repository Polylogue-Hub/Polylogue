import { useEffect, useState } from 'react'
import { BUILTIN_ROLES, createCustomRole, deleteCustomRole, listCustomRoles, presetsAreLocal, updateCustomRole, type RolePreset } from '../api/rolePresets'
import { useToast } from '../state/toast'
import { Icon } from './Icon'

interface Props {
  role: string
  setRole(v: string): void
  /** 选预设时，如果名字还空着就顺便填上 */
  onPickName?(name: string): void
}

/**
 * Agent 的角色：选内置预设、选自己的预设，或者「自定义」直接写。
 * 写好的自定义角色可以「存为预设」，之后所有 Agent 都能选。
 */
export function RolePicker({ role, setRole, onPickName }: Props) {
  const toast = useToast()
  const [custom, setCustom] = useState<RolePreset[]>([])
  const [mode, setMode] = useState<'pick' | 'save' | 'manage'>('pick')
  const [draftName, setDraftName] = useState('')
  const [editing, setEditing] = useState<RolePreset | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => { listCustomRoles().then(setCustom).catch((e) => toast((e as Error).message)) }, [toast])

  const all = [...BUILTIN_ROLES, ...custom]
  const current = all.find((r) => r.prompt === role.trim())
  const isCustomText = !!role.trim() && !current

  function pick(r: RolePreset) {
    setRole(r.prompt)
    onPickName?.(r.name)
  }

  async function saveAsPreset() {
    const name = draftName.trim()
    if (!name) return toast('给这个角色起个名字')
    if (!role.trim()) return toast('先写角色说明')
    if (all.some((r) => r.name === name)) return toast('已有同名角色，换个名字')
    setBusy(true)
    try {
      const item = await createCustomRole({ name, prompt: role.trim() })
      setCustom((c) => [...c, item])
      setMode('pick'); setDraftName('')
      toast(`已存为角色预设「${name}」${presetsAreLocal() ? '（暂存在本机）' : ''}`)
    } catch (e) { toast((e as Error).message) } finally { setBusy(false) }
  }

  async function saveEdit() {
    if (!editing) return
    if (!editing.name.trim() || !editing.prompt.trim()) return toast('名称和说明都不能为空')
    setBusy(true)
    try {
      const item = await updateCustomRole(editing.id, { name: editing.name.trim(), prompt: editing.prompt.trim() })
      setCustom((c) => c.map((r) => (r.id === item.id ? item : r)))
      setEditing(null)
    } catch (e) { toast((e as Error).message) } finally { setBusy(false) }
  }

  async function remove(r: RolePreset) {
    if (!confirm(`删除角色预设「${r.name}」？已经用了它的 Agent 不受影响。`)) return
    try { await deleteCustomRole(r.id); setCustom((c) => c.filter((x) => x.id !== r.id)) }
    catch (e) { toast((e as Error).message) }
  }

  return (
    <div className="role-picker">
      <div className="rp-group">
        <span className="rp-label">常用角色</span>
        <div className="preset-chips">
          {BUILTIN_ROLES.map((r) => (
            <button key={r.id} type="button" className="chip" aria-pressed={current?.id === r.id} title={r.prompt} onClick={() => pick(r)}>{r.name}</button>
          ))}
        </div>
      </div>
      <div className="rp-group">
        <span className="rp-label">我的角色</span>
        <div className="preset-chips">
          {custom.map((r) => (
            <button key={r.id} type="button" className="chip mine" aria-pressed={current?.id === r.id} title={r.prompt} onClick={() => pick(r)}>{r.name}</button>
          ))}
          <button type="button" className={`chip add ${isCustomText || !role.trim() ? 'emph' : ''}`} aria-pressed={isCustomText}
            onClick={() => { if (current) setRole(''); setMode('pick'); document.getElementById('ag-role')?.focus() }}>
            <Icon name="plus" size={12} />自定义
          </button>
          {custom.length > 0 && <button type="button" className="chip ghost" onClick={() => setMode(mode === 'manage' ? 'pick' : 'manage')}>{mode === 'manage' ? '完成' : '管理'}</button>}
        </div>
      </div>

      <textarea id="ag-role" className="textarea" style={{ minHeight: 84 }} value={role}
        placeholder="自定义角色：它负责什么、怎么做、不做什么。例如：只检查数字和引用是否准确，不改写文字。"
        onChange={(e) => setRole(e.target.value)} />

      <div className="rp-foot">
        <span className="faint">{current ? <>当前：<b>{current.name}</b>{current.builtin ? '（常用）' : '（我的）'}，可直接修改上面的文字</> : role.trim() ? '当前：自定义角色' : '不选也可以，Agent 会作为通用助手回答'}</span>
        {isCustomText && mode !== 'save' && <button type="button" className="btn btn-quiet sm" onClick={() => setMode('save')}><Icon name="plus" size={12} />存为我的角色</button>}
      </div>

      {mode === 'save' && (
        <div className="rp-save">
          <input className="input" autoFocus value={draftName} maxLength={16} placeholder="角色名称，例如：数据核对"
            onChange={(e) => setDraftName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); saveAsPreset() } }} />
          <button type="button" className="btn btn-quiet sm" onClick={() => { setMode('pick'); setDraftName('') }}>取消</button>
          <button type="button" className="btn btn-ink sm" disabled={busy} onClick={saveAsPreset}>保存</button>
        </div>
      )}

      {mode === 'manage' && (
        <ul className="rp-manage">
          {custom.map((r) => editing?.id === r.id ? (
            <li key={r.id} className="editing">
              <input className="input" value={editing.name} maxLength={16} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
              <textarea className="textarea" style={{ minHeight: 64 }} value={editing.prompt} onChange={(e) => setEditing({ ...editing, prompt: e.target.value })} />
              <div className="rp-row-actions">
                <button type="button" className="btn btn-quiet sm" onClick={() => setEditing(null)}>取消</button>
                <button type="button" className="btn btn-ink sm" disabled={busy} onClick={saveEdit}>保存</button>
              </div>
            </li>
          ) : (
            <li key={r.id}>
              <div className="grow"><b>{r.name}</b><small>{r.prompt}</small></div>
              <button type="button" className="btn btn-quiet sm" onClick={() => setEditing(r)}>编辑</button>
              <button type="button" className="btn btn-quiet sm danger" onClick={() => remove(r)}>删除</button>
            </li>
          ))}
          {presetsAreLocal() && <li className="faint" style={{ fontSize: 12 }}>自定义角色暂存在这台电脑。服务器升级后会改为随账户保存。</li>}
        </ul>
      )}
    </div>
  )
}
