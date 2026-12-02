import { useEffect, useRef, useState } from 'react'
import type { Extension, ExtensionImport, ExtensionKind, ExtensionPermission, ExtensionScope } from '../api'
import { NotReadyError, v12 } from '../api/v12client'
import { Icon } from '../components/Icon'
import { useToast } from '../state/toast'
import { useWorkspace } from '../state/workspace'

const KIND: Record<ExtensionKind, string> = { skill: 'Claude Skill', mcp: 'MCP 工具', builtin: '内置能力' }
const PERM: Record<ExtensionPermission, { label: string; cls: string }> = {
  files: { label: '读写文件', cls: '' },
  network: { label: '联网', cls: 'b-info' },
  shell: { label: '执行命令', cls: 'b-warn' },
}

export function ExtensionsPage() {
  const toast = useToast()
  const { agents } = useWorkspace()
  const [list, setList] = useState<Extension[] | null>(null)
  const [missing, setMissing] = useState<string | null>(null)
  const [filter, setFilter] = useState<'all' | 'mcp' | 'skill'>('all')
  const [importing, setImporting] = useState(false)

  const load = () => v12.extensions().then(setList).catch((e) => (e instanceof NotReadyError ? setMissing(e.message) : toast((e as Error).message)))
  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const patch = async (x: Extension, p: { enabled?: boolean; scope?: ExtensionScope; agent_ids?: string[] }) => {
    setList((l) => l?.map((y) => (y.id === x.id ? { ...y, ...p } : y)) ?? l)
    try {
      const saved = await v12.updateExtension(x.id, p)
      setList((l) => l?.map((y) => (y.id === x.id ? saved : y)) ?? l)
    } catch (e) { toast((e as Error).message); load() }
  }

  const remove = async (x: Extension) => {
    if (!confirm(`移除「${x.name}」？之后相关 Agent 将无法调用。`)) return
    try { await v12.removeExtension(x.id); setList((l) => l?.filter((y) => y.id !== x.id) ?? l); toast('已移除') } catch (e) { toast((e as Error).message) }
  }

  const mcps = (list ?? []).filter((x) => x.kind === 'mcp')
  const skills = (list ?? []).filter((x) => x.kind === 'skill' || x.kind === 'builtin')

  const renderCard = (x: Extension) => (
    <div key={x.id} className={`ext-item ${x.enabled ? '' : 'off'}`}>
      <span className={`ext-ic ${x.kind}`}>
        <Icon name={x.kind === 'mcp' ? 'puzzle' : x.kind === 'builtin' ? 'memory' : 'file'} size={15} />
      </span>
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="row" style={{ flexWrap: 'wrap', gap: 5 }}>
          <b>{x.name}</b>
          {x.version && <span className="faint mono" style={{ fontSize: 11 }}>v{x.version}</span>}
          <span className={`badge ${x.scope === 'team' ? 'b-info' : ''}`} style={{ fontSize: 10 }}>
            {x.scope === 'team' ? '团队共享' : `${x.owner_name || '个人'}·个人`}
          </span>
          {x.status === 'error' && <span className="badge b-red" style={{ fontSize: 10 }}>出错</span>}
          {x.permissions.map((p) => PERM[p] && <span key={p} className={`badge ${PERM[p].cls}`} style={{ fontSize: 10 }}>{PERM[p].label}</span>)}
        </div>
        <p className="ext-desc">{x.description}</p>
        {x.error && <p className="error-text" style={{ fontSize: 11.5 }}>{x.error}</p>}
        <div className="faint mono" style={{ fontSize: 10.5 }}>
          {x.source}{x.tools.length ? ` · 工具：${x.tools.slice(0, 5).join('、')}${x.tools.length > 5 ? ` 等 ${x.tools.length} 个` : ''}` : ''}
        </div>
        <div className="ext-agents">
          <span className="faint" style={{ fontSize: 11 }}>授权 Agent：</span>
          {agents.map((a) => {
            const on = x.agent_ids.includes(a.id)
            return (
              <button key={a.id} className={`tchip ${on ? 'on' : ''}`} aria-pressed={on} style={{ ['--seat' as string]: a.color }} disabled={!x.enabled || x.mine === false}
                onClick={() => patch(x, { agent_ids: on ? x.agent_ids.filter((y) => y !== a.id) : [...x.agent_ids, a.id] })}>
                {on ? <Icon name="check" size={10} /> : <i />}{a.name}
              </button>
            )
          })}
          {!agents.length && <span className="faint" style={{ fontSize: 11 }}>暂无可用 Agent</span>}
        </div>
      </div>
      <div className="ext-acts">
        <button className="toggle sm" role="switch" disabled={x.mine === false} aria-checked={x.enabled} aria-label={`${x.enabled ? '停用' : '启用'} ${x.name}`}
          onClick={() => patch(x, { enabled: !x.enabled })} />
        {x.kind !== 'builtin' && x.mine !== false && (
          <button className="icon-btn xs" aria-label={`移除 ${x.name}`} onClick={() => remove(x)}><Icon name="trash" size={13} /></button>
        )}
      </div>
    </div>
  )

  return (
    <section className="view">
      <div className="page">
        <div className="page-head">
          <div>
            <h1>MCP 工具与 Claude Skills</h1>
            <p>统一管理团队共享与个人 MCP 插件、Claude Skills 技能包，并按需授权给协作 Agent。</p>
          </div>
          <button className="btn btn-pri" onClick={() => setImporting(true)} disabled={!!missing}><Icon name="plus" size={14} />导入 MCP / 技能</button>
        </div>

        {missing ? (
          <div className="card empty-card"><b>插件与技能等待后端就绪</b><p className="faint">{missing}</p></div>
        ) : !list ? <div className="center-fill" style={{ minHeight: 200 }}>加载中…</div> : (
          <>
            <div className="row" style={{ marginBottom: 14 }}>
              <div className="seg" role="group">
                <button aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>分栏总览</button>
                <button aria-pressed={filter === 'mcp'} onClick={() => setFilter('mcp')}>MCP 工具 ({mcps.length})</button>
                <button aria-pressed={filter === 'skill'} onClick={() => setFilter('skill')}>Claude Skills ({skills.length})</button>
              </div>
            </div>

            {filter === 'all' ? (
              <div className="two-col">
                <div className="card panel-card">
                  <div className="row"><h2 className="card-h">MCP 工具</h2><span className="sp" /><span className="faint" style={{ fontSize: 11 }}>{mcps.length} 个</span></div>
                  <div className="ext-col">
                    {mcps.map(renderCard)}
                    {!mcps.length && <p className="side-empty">还没有接入 MCP 工具，点右上角导入 HTTPS / 本机 MCP。</p>}
                  </div>
                </div>
                <div className="card panel-card">
                  <div className="row"><h2 className="card-h">Claude Skills 技能包</h2><span className="sp" /><span className="faint" style={{ fontSize: 11 }}>{skills.length} 个</span></div>
                  <div className="ext-col">
                    {skills.map(renderCard)}
                    {!skills.length && <p className="side-empty">还没有技能包，支持上传 SKILL.md / zip 或从 GitHub 导入。</p>}
                  </div>
                </div>
              </div>
            ) : (
              <div className="card panel-card">
                <div className="ext-col">
                  {(filter === 'mcp' ? mcps : skills).map(renderCard)}
                  {!(filter === 'mcp' ? mcps : skills).length && <p className="side-empty">暂无 {KIND[filter]}，点右上角导入。</p>}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {importing && (
        <ImportSheet
          onClose={() => setImporting(false)}
          onDone={(x) => { setList((l) => [...(l ?? []), x]); setImporting(false); toast(`已导入「${x.name}」`) }}
        />
      )}
    </section>
  )
}

function ImportSheet({ onClose, onDone }: { onClose(): void; onDone(x: Extension): void }) {
  const [kind, setKind] = useState<'skill' | 'mcp'>('skill')
  const [scope, setScope] = useState<ExtensionScope>('team')
  const [text, setText] = useState('')
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const file = useRef<HTMLInputElement>(null)

  async function submit() {
    setError('')
    let input: ExtensionImport
    if (kind === 'skill') {
      if (Boolean(text.trim()) === Boolean(url.trim())) return setError('请只提供 SKILL.md 内容或 GitHub 链接中的一项')
      input = { kind, scope, text: text.trim() || undefined, url: url.trim() || undefined }
    } else {
      if (!name.trim()) return setError('请填写 MCP 名称')
      if (!url.trim().startsWith('https://')) return setError('远程 MCP 地址必须以 https:// 开头')
      input = { kind, scope, mcp: { name: name.trim(), transport: 'http', url: url.trim() } }
    }
    setBusy(true)
    try { onDone(await v12.importExtension(input)) } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  async function upload(f: File | undefined) {
    if (!f) return
    setBusy(true); setError('')
    try { onDone(await v12.uploadSkill(f, scope)) } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="imp-title">
        <div className="sheet-head"><h2 id="imp-title">导入 MCP 工具或 Claude Skill</h2><button className="icon-btn" onClick={onClose} aria-label="关闭"><Icon name="x" /></button></div>
        <div className="row" style={{ padding: '12px 24px 0', justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <div className="seg" role="group">
            <button aria-pressed={kind === 'skill'} onClick={() => setKind('skill')}>Claude Skill</button>
            <button aria-pressed={kind === 'mcp'} onClick={() => setKind('mcp')}>MCP 工具</button>
          </div>
          <div className="seg sm" role="group" aria-label="可见范围">
            <button aria-pressed={scope === 'team'} onClick={() => setScope('team')}>团队共享</button>
            <button aria-pressed={scope === 'personal'} onClick={() => setScope('personal')}>仅个人</button>
          </div>
        </div>
        <div className="sheet-body">
          {kind === 'skill' ? (
            <>
              <button className="drop-zone" onClick={() => file.current?.click()} disabled={busy}>
                <Icon name="upload" size={18} /><b>上传 .zip 技能包或 SKILL.md</b><small className="faint">兼容 Claude Skills 规范</small>
              </button>
              <input ref={file} type="file" accept=".zip,.md" hidden onChange={(e) => upload(e.target.files?.[0])} />
              <div className="or-line"><span>或</span></div>
              <div className="field" style={{ marginBottom: 12 }}>
                <label htmlFor="sk-url">GitHub 地址</label>
                <input id="sk-url" className="input mono" value={url} placeholder="https://github.com/org/skills" onChange={(e) => setUrl(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="sk-text">粘贴 SKILL.md</label>
                <textarea id="sk-text" className="textarea mono" style={{ minHeight: 130, fontSize: 12 }} value={text} onChange={(e) => setText(e.target.value)}
                  placeholder={'---\nname: go-code-style\ndescription: 团队 Go 代码规范与审查清单\n---\n\n1. 金额一律使用 int64 分…'} />
              </div>
            </>
          ) : (
            <div className="form-grid">
              <div className="field"><label htmlFor="mcp-name">名称</label><input id="mcp-name" className="input" value={name} placeholder="GitLab / Postgres" onChange={(e) => setName(e.target.value)} /></div>
              <div className="field full"><label htmlFor="mcp-url">HTTPS MCP 地址</label><input id="mcp-url" className="input mono" value={url} placeholder="https://mcp.example.com/mcp" onChange={(e) => setUrl(e.target.value)} /></div>
            </div>
          )}
          {error && <p className="error-text" role="alert" style={{ marginTop: 10 }}>{error}</p>}
        </div>
        <div className="sheet-foot">
          <span className="faint" style={{ fontSize: 12 }}>导入后请在列表中勾选授权的 Agent。</span>
          <div className="row">
            <button className="btn btn-quiet" onClick={onClose}>取消</button>
            <button className="btn btn-pri" onClick={submit} disabled={busy}>{busy ? '导入中…' : '确认导入'}</button>
          </div>
        </div>
      </div>
    </div>
  )
}
