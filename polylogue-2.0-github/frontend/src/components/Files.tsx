import { useEffect, useMemo, useState } from 'react'
import { ws, type SessionAgent, type SessionFile } from '../api'
import { fileBlockReason, fmtDuration, fmtSize, KIND_COLOR, KIND_NAME, MODALITY_NAME, STATUS_NAME, STATUS_TONE } from '../api/fileKinds'
import { timeAgo } from '../labels'
import { useToast } from '../state/toast'
import { Icon } from './Icon'
import { MarkdownText } from './RichText'

export function FileIcon({ f, size = 34 }: { f: Pick<SessionFile, 'ext' | 'kind'>; size?: number }) {
  return (
    <span className="file-icon" style={{ background: KIND_COLOR[f.kind], width: size, height: size * 1.2 }} aria-hidden>
      {size >= 20 ? (f.ext || '?').slice(0, 4).toUpperCase() : ''}
    </span>
  )
}

export function FileStatusBadge({ f }: { f: SessionFile }) {
  const tone = STATUS_TONE[f.status]
  const pct = f.progress != null ? ` ${Math.round(f.progress * 100)}%` : ''
  return <span className={`fstatus ${tone}`}>{tone === 'run' && <span className="run-spin" />}{STATUS_NAME[f.status]}{pct}</span>
}

/** 这个文件能交给会话里的哪些 Agent。三种能力分开显示：上传 / 预览 / 模型理解 */
export function Abilities({ f, agents }: { f: SessionFile; agents: SessionAgent[] }) {
  const p = f.processing
  const preview = !p ? '—' : p.preview === 'native' ? '可以预览' : p.preview === 'converted' ? '转换后预览' : '不能预览'
  const extract = !p ? '—' : ({ text: '已提取文字', ocr: '已识别文字', transcript: '已转写', listing: '已列出内容', none: '未提取文字' } as const)[p.extracted]
  const model = !p ? '—' : p.model_input ? `按${MODALITY_NAME[p.model_input]}交给模型` : '模型不能直接读取'
  return (
    <div className="abilities">
      <div className="ab-row">
        <span className="ab ok"><Icon name="check" size={12} />已上传</span>
        <span className={`ab ${p?.preview === 'none' ? '' : 'ok'}`}>{preview}</span>
        <span className={`ab ${p?.extracted === 'none' ? '' : 'ok'}`}>{extract}</span>
        <span className={`ab ${p?.model_input ? 'ok' : ''}`}>{model}</span>
      </div>
      {p && p.model_input && agents.length > 0 && (
        <div className="ab-agents">
          {agents.map((a) => {
            const why = fileBlockReason(f, a.capabilities)
            const viaText = why && (p.extracted === 'transcript' || p.extracted === 'text')
            return (
              <span key={a.agent_id} className={`ab-agent ${why ? (viaText ? 'partial' : 'no') : 'yes'}`} title={why ?? '可以读取'}>
                <i style={{ background: a.color }} />{a.name}
                <em>{!why ? '能读取' : viaText ? '只读文字' : '当前模型不支持该模态'}</em>
              </span>
            )
          })}
        </div>
      )}
      {p?.limits.map((l) => <p key={l} className="note warn"><Icon name="warn" size={13} />{l}</p>)}
    </div>
  )
}

/* ---------------- 侧栏：本会话文件列表 ---------------- */

interface ListProps {
  files: SessionFile[]
  team: boolean
  myId: string
  selected: string[]
  onToggle(id: string): void
  onOpen(f: SessionFile): void
}

export function FileList({ files, team, myId, selected, onToggle, onOpen }: ListProps) {
  const [q, setQ] = useState('')
  const shown = files.filter((f) => !q || f.name.toLowerCase().includes(q.toLowerCase()))
  if (!files.length) return <p className="side-empty">把文件拖到输入框，或点回形针选择。可以一次选多个。</p>
  return (
    <>
      {files.length > 6 && (
        <div className="side-search"><Icon name="search" size={14} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索文件" aria-label="搜索文件" /></div>
      )}
      <ul className="file-list">
        {shown.map((f) => {
          const usable = f.status !== 'uploading' && f.status !== 'parsing' && f.status !== 'failed' && !!f.processing?.model_input
          return (
            <li key={f.id} className={selected.includes(f.id) ? 'sel' : ''}>
              <input type="checkbox" aria-label={`把 ${f.name} 附加到下一条消息`} checked={selected.includes(f.id)} disabled={!usable}
                title={usable ? '附加到下一条消息' : f.status === 'failed' ? '解析失败，不能附加' : !f.processing ? '还在处理' : '模型不能直接读取这个文件'}
                onChange={() => onToggle(f.id)} />
              <button className="file-row" onClick={() => onOpen(f)}>
                <FileIcon f={f} size={26} />
                <span className="fr-main">
                  <b title={f.name}>{f.name}</b>
                  <small>
                    {KIND_NAME[f.kind]} · {fmtSize(f.size)} · {f.uploader_id === myId ? '我' : f.uploader_name}
                    {team && <> · {f.shared ? <span className="shared-tag">已共享</span> : <span className="private-tag">仅自己</span>}</>}
                  </small>
                </span>
                <FileStatusBadge f={f} />
              </button>
            </li>
          )
        })}
      </ul>
    </>
  )
}

/* ---------------- 预览窗口 ---------------- */

interface PreviewProps {
  f: SessionFile
  sessionId: string
  team: boolean
  mine: boolean
  agents: SessionAgent[]
  onClose(): void
  onAttach(id: string): void
}

export function FilePreview({ f, sessionId, team, mine, agents, onClose, onAttach }: PreviewProps) {
  const toast = useToast()
  const [picked, setPicked] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => { setPicked([]) }, [f.id])
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])

  async function share(v: boolean) {
    try { await ws.updateFile(sessionId, f.id, { shared: v }); toast(v ? '已共享给房间里的组员' : '已改为仅自己可见') }
    catch (e) { toast((e as Error).message) }
  }
  async function extract() {
    setBusy(true)
    try { const out = await ws.extractArchive(sessionId, f.id, picked); toast(`已取出 ${out.length} 个文件，正在解析`); setPicked([]) }
    catch (e) { toast((e as Error).message) } finally { setBusy(false) }
  }
  async function remove() {
    if (!confirm(`删除「${f.name}」？已经交给 Agent 的结果会保留。`)) return
    try { await ws.deleteFile(sessionId, f.id); onClose() } catch (e) { toast((e as Error).message) }
  }

  const meta = [KIND_NAME[f.kind], fmtSize(f.size), f.meta.pages ? `${f.meta.pages} 页` : null, f.meta.duration_sec ? fmtDuration(f.meta.duration_sec) : null,
    f.meta.width ? `${f.meta.width} × ${f.meta.height}` : null, `${f.uploader_name} 上传于 ${timeAgo(f.created_at)}`, f.from_archive ? `取自 ${f.from_archive}` : null].filter(Boolean)
  const usable = !!f.processing?.model_input && (f.status === 'previewable' || f.status === 'text_extracted' || f.status === 'transcribed')

  return (
    <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="sheet preview-sheet" role="dialog" aria-modal="true" aria-labelledby="pv-title">
        <div className="pv-head">
          <FileIcon f={f} />
          <div className="grow">
            <h2 id="pv-title" title={f.name}>{f.name}</h2>
            <small className="faint">{meta.join(' · ')}</small>
          </div>
          <FileStatusBadge f={f} />
          <button className="icon-btn" onClick={onClose} aria-label="关闭预览"><Icon name="x" /></button>
        </div>
        <div className="pv-body">
          <div className="pv-stage"><Stage f={f} picked={picked} setPicked={setPicked} /></div>
          <aside className="pv-side">
            {f.summary && <p className="pv-summary">{f.summary}</p>}
            {f.status === 'failed' ? (
              <div className="test-result bad"><b>解析失败</b><span>{f.error}</span><small>文件仍保留在列表里，可以删除后重新上传。</small></div>
            ) : f.processing ? <Abilities f={f} agents={agents} /> : <p className="faint" style={{ fontSize: 13 }}>处理完成后，这里会显示能否预览、是否提取了文字，以及哪些 Agent 能读取。</p>}
            {team && (
              <div className="pv-share">
                <b>{f.shared ? '已共享给组员' : '仅自己可见'}</b>
                <small>{f.shared ? '房间里的组员能看到并把它交给自己的 Agent。' : '组员看不到这个文件，只有你能把它交给 Agent。'}</small>
                {mine ? <button className="btn btn-quiet" onClick={() => share(!f.shared)}><Icon name={f.shared ? 'lock' : 'share'} size={14} />{f.shared ? '改为仅自己' : '共享给组员'}</button>
                  : <small className="faint">由 {f.uploader_name} 管理共享设置</small>}
              </div>
            )}
            <div className="pv-actions">
              <button className="btn btn-ink" disabled={!usable} onClick={() => { onAttach(f.id); onClose() }}><Icon name="clip" size={14} />附加到下一条消息</button>
              {mine && <button className="btn btn-quiet" style={{ color: 'var(--bad)' }} onClick={remove}><Icon name="trash" size={14} />删除</button>}
            </div>
            {f.kind === 'archive' && f.entries && (
              <div className="pv-extract">
                <b>已选 {picked.length} 个文件</b>
                <button className="btn btn-ink" disabled={!picked.length || busy} onClick={extract}>{busy ? '取出中…' : '取出选中的文件'}</button>
                <small className="faint">取出的文件会作为新文件加入本会话，再按类型解析。</small>
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  )
}

function Stage({ f, picked, setPicked }: { f: SessionFile; picked: string[]; setPicked(v: string[]): void }) {
  const [tab, setTab] = useState<'view' | 'text'>('view')
  const hasText = !!f.text
  const md = f.ext === 'md' || f.ext === 'markdown'

  if (f.status === 'uploading' || f.status === 'parsing') {
    return (
      <div className="pv-empty">
        <span className="run-spin big" />
        <b>{f.status === 'uploading' ? '正在上传' : '正在解析'}{f.progress != null ? ` ${Math.round(f.progress * 100)}%` : ''}</b>
        {f.progress != null && <div className="meter" style={{ width: 240 }}><i style={{ width: `${f.progress * 100}%`, background: 'var(--signal)' }} /></div>}
        <small>{f.status === 'parsing' ? (f.kind === 'audio' || f.kind === 'video' ? '音视频正在转写，时间约为时长的十分之一。' : '正在提取文字和结构。') : '可以先继续聊天，上传完会自动解析。'}</small>
      </div>
    )
  }
  if (f.status === 'failed') {
    return <div className="pv-empty"><Icon name="warn" size={34} style={{ color: 'var(--bad)' }} /><b>这个文件没能解析</b><small>{f.error}</small></div>
  }

  const tabs = (labelView: string) => hasText && (
    <div className="seg pv-tabs" role="group" aria-label="查看方式">
      <button aria-pressed={tab === 'view'} onClick={() => setTab('view')}>{labelView}</button>
      <button aria-pressed={tab === 'text'} onClick={() => setTab('text')}>{f.processing?.extracted === 'transcript' ? '转写文字' : '提取的文字'}</button>
    </div>
  )
  if (tab === 'text' && hasText) return <>{tabs('预览')}<pre className="pv-text">{f.text}</pre></>

  switch (f.kind) {
    case 'text':
      return md ? <div className="pv-doc"><MarkdownText text={f.text ?? ''} /></div> : <pre className="pv-text">{f.text}</pre>
    case 'data':
      if (f.table) return <>{tabs('表格')}<DataTable rows={f.table} /></>
      return <pre className="pv-text">{f.text}</pre>
    case 'sheet':
      return (
        <>
          {f.meta.sheets && <div className="sheet-tabs">{f.meta.sheets.map((s, i) => <span key={s} className={i === 0 ? 'on' : ''}>{s}</span>)}</div>}
          {f.table ? <DataTable rows={f.table} /> : <NoPreview f={f} />}
        </>
      )
    case 'image':
      return f.preview_url ? <div className="pv-img"><img src={f.preview_url} alt={f.name} /></div>
        : <div className="pv-empty"><Icon name="file" size={34} /><b>后端正在把 HEIC 转成 JPG</b><small>转码完成前不能预览，但能看图的模型已经可以读取它。</small></div>
    case 'pdf':
      return (
        <>
          {tabs('页面')}
          {f.preview_url ? <iframe className="pv-frame" src={f.preview_url} title={f.name} /> : <Outline f={f} unit="页" />}
        </>
      )
    case 'doc':
    case 'slides':
      return <>{tabs(f.kind === 'slides' ? '幻灯片' : '文档结构')}<Outline f={f} unit={f.kind === 'slides' ? '张' : '节'} /></>
    case 'audio':
    case 'video':
      return (
        <>
          {f.preview_url ? (f.kind === 'audio' ? <audio className="pv-audio" controls src={f.preview_url} /> : <video className="pv-video" controls src={f.preview_url} />)
            : <div className="pv-media-ph"><Icon name="play" size={26} /><span>{f.meta.duration_sec ? fmtDuration(f.meta.duration_sec) : ''}</span><small>模拟数据没有真实媒体，接入后端后可以播放</small></div>}
          {f.transcript && (
            <div className="transcript">
              <b>转写</b>
              {f.transcript.map((l) => <p key={l.start}><time>{fmtDuration(l.start)}</time>{l.text}</p>)}
            </div>
          )}
        </>
      )
    case 'archive':
      return <ArchiveTree f={f} picked={picked} setPicked={setPicked} />
    default:
      return <NoPreview f={f} />
  }
}

function NoPreview({ f }: { f: SessionFile }) {
  return <div className="pv-empty"><FileIcon f={f} size={44} /><b>这种文件不能在软件里预览</b><small>{f.processing?.model_input ? '模型仍然可以读取它提取出的内容。' : '可以下载后用本机软件打开。'}</small></div>
}

function DataTable({ rows }: { rows: string[][] }) {
  const [head, ...body] = rows
  return (
    <div className="pv-table-wrap">
      <table className="pv-table">
        <thead><tr><th className="rn" />{head?.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
        <tbody>{body.map((r, i) => <tr key={i}><td className="rn">{i + 1}</td>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  )
}

function Outline({ f, unit }: { f: SessionFile; unit: string }) {
  if (!f.outline?.length) {
    return <div className="pv-empty"><Icon name="file" size={34} /><b>没有提取到文字</b><small>{f.processing?.limits[0] ?? '后端没有返回可显示的内容。'}</small></div>
  }
  return (
    <div className="pv-outline">
      {f.outline.map((o, i) => (
        <section key={i}><h4><span>{i + 1}</span>{o.title}</h4><p>{o.text}</p></section>
      ))}
      {f.meta.pages && f.outline.length < f.meta.pages && <p className="faint" style={{ fontSize: 12.5 }}>共 {f.meta.pages} {unit}，这里显示后端挑出的重点{unit === '页' ? '页' : ''}。</p>}
    </div>
  )
}

function ArchiveTree({ f, picked, setPicked }: { f: SessionFile; picked: string[]; setPicked(v: string[]): void }) {
  const groups = useMemo(() => {
    const m = new Map<string, NonNullable<SessionFile['entries']>>()
    for (const e of f.entries ?? []) {
      const dir = e.path.includes('/') ? e.path.slice(0, e.path.lastIndexOf('/')) : '（根目录）'
      m.set(dir, [...(m.get(dir) ?? []), e])
    }
    return [...m.entries()]
  }, [f.entries])
  const selectable = (f.entries ?? []).filter((e) => e.selectable).map((e) => e.path)
  return (
    <div className="archive">
      <div className="archive-bar">
        <span>{f.entries?.length ?? 0} 个文件</span>
        {selectable.length > 0 && <button className="btn btn-quiet" onClick={() => setPicked(picked.length === selectable.length ? [] : selectable)}>{picked.length === selectable.length ? '全不选' : '全选可取出的文件'}</button>}
      </div>
      {groups.map(([dir, list]) => (
        <div key={dir} className="archive-dir">
          <b><Icon name="file" size={14} />{dir}</b>
          {list.map((e) => (
            <label key={e.path} className={`archive-entry ${e.selectable ? '' : 'off'}`}>
              <input type="checkbox" disabled={!e.selectable} checked={picked.includes(e.path)}
                onChange={() => setPicked(picked.includes(e.path) ? picked.filter((p) => p !== e.path) : [...picked, e.path])} />
              <FileIcon f={{ ext: e.path.split('.').pop() ?? '', kind: e.kind }} size={20} />
              <span className="grow">{e.path.split('/').pop()}</span>
              <small>{fmtSize(e.size)}</small>
              {!e.selectable && <small className="faint">{e.kind === 'other' ? '不支持的类型' : '不能取出'}</small>}
            </label>
          ))}
        </div>
      ))}
    </div>
  )
}
