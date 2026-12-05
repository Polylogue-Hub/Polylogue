import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, type AuditLogItem } from '../api'
import { AdminGuard } from '../components/AdminGuard'
import { Icon } from '../components/Icon'
import { fmtDateTime } from '../labels'
import { useSession } from '../state/session'
import { useToast } from '../state/toast'

export function AdminAuditPage() {
  return (
    <AdminGuard pageName="审计日志">
      <AdminAuditInner />
    </AdminGuard>
  )
}

function AdminAuditInner() {
  const { user } = useSession()
  const toast = useToast()
  const isOwner = user?.role === 'owner'
  const [logs, setLogs] = useState<AuditLogItem[]>([])
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [exporting, setExporting] = useState(false)

  const load = useCallback(async () => {
    try {
      setLogs(await api.auditLogs(200))
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => { load() }, [load])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return logs
    return logs.filter((l) =>
      `${l.action} ${l.actor_name} ${l.target_type} ${l.target_id} ${l.device_name} ${JSON.stringify(l.detail)}`.toLowerCase().includes(q),
    )
  }, [logs, query])

  async function doExport(format: 'json' | 'csv') {
    if (!isOwner) return
    setExporting(true)
    try {
      const res = await api.exportAuditLogs(format)
      const blob = new Blob([res.content], { type: res.mime })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = res.filename
      a.click()
      URL.revokeObjectURL(url)
      toast(`已导出 ${res.filename}`)
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setExporting(false)
    }
  }

  return (
    <section className="view">
      <div className="page" style={{ maxWidth: 980 }}>
        <header className="page-head">
          <div>
            <h1>审计日志</h1>
            <p>所有权限变更、邀请码操作、审批决策、密码重置与合并验证均永久留痕，任何人不可删除。</p>
          </div>
          <div className="row wrap">
            {isOwner ? (
              <>
                <button className="btn btn-quiet sm" disabled={exporting} onClick={() => doExport('json')}>
                  <Icon name="download" size={13} />导出 JSON
                </button>
                <button className="btn btn-pri sm" disabled={exporting} onClick={() => doExport('csv')}>
                  <Icon name="download" size={13} />导出 CSV
                </button>
              </>
            ) : (
              <span className="badge b-mute"><Icon name="lock" size={11} /> 授权管理员只读，导出需主管理员</span>
            )}
          </div>
        </header>

        <div className="row" style={{ marginBottom: 12 }}>
          <input
            className="input grow"
            placeholder="按操作类型、操作人、目标 ID 或设备筛选…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="筛选审计日志"
          />
          <button className="btn btn-quiet" onClick={load}>刷新</button>
        </div>

        {loading ? (
          <div className="col gap3"><div className="skeleton-card" /><div className="skeleton-card" /></div>
        ) : !filtered.length ? (
          <div className="card empty-card"><b>暂无匹配的审计记录</b></div>
        ) : (
          <div className="col gap2">
            {filtered.map((row) => (
              <div key={row.id} className="card tight">
                <div className="row wrap">
                  <span className="badge b-pri mono">{row.action}</span>
                  <b>{row.actor_name}</b>
                  <span className="badge">{row.actor_role}</span>
                  <span className="faint mono" style={{ fontSize: 12 }}>{row.target_type}:{row.target_id}</span>
                  <span className="sp" />
                  <span className="faint mono" style={{ fontSize: 11.5 }}>{fmtDateTime(row.at)}</span>
                </div>
                <div className="row wrap faint" style={{ fontSize: 12 }}>
                  <span>设备：{row.device_name || '未知'}</span>
                  {row.ip && <span>· IP：{row.ip}</span>}
                  {Object.keys(row.detail || {}).length > 0 && (
                    <span className="mono ellipsis" style={{ maxWidth: '100%' }}>
                      · {JSON.stringify(row.detail)}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
