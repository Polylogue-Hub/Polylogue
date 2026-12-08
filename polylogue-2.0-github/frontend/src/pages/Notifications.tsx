import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from '../components/Icon'
import { fmtDateTime } from '../labels'
import { useSession } from '../state/session'

export function NotificationsPage() {
  const { user, notifications, pendingTransfer, markAllRead, markRead } = useSession()

  const [filter, setFilter] = useState<'all' | 'todo' | 'system'>('all')
  const todoCount = pendingTransfer?.to_user_id === user?.id ? 1 : 0
  const visibleNotices = filter === 'todo'
    ? notifications.filter((n) => n.kind === 'transfer')
    : filter === 'system'
      ? notifications.filter((n) => n.kind === 'role' || n.kind === 'info')
      : notifications

  return (
    <section className="view">
      <div className="page" style={{ maxWidth: 860 }}>
        <header className="page-head">
          <div>
            <h1>通知中心</h1>
            <p>主管理员转让与权限变更实时推送。</p>
          </div>
          {notifications.some((n) => !n.read) && (
            <button className="btn btn-quiet sm" onClick={markAllRead}>全部已读</button>
          )}
        </header>

        <div className="row wrap" style={{ marginBottom: 14 }}>
          <div className="seg sm" role="group">
            <button aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>全部</button>
            <button aria-pressed={filter === 'todo'} onClick={() => setFilter('todo')}>
              待我处理 {todoCount > 0 && <span className="q-badge">{todoCount}</span>}
            </button>
            <button aria-pressed={filter === 'system'} onClick={() => setFilter('system')}>系统与权限</button>
          </div>
        </div>

        <div className="col gap3">
          {/* 待确认的主管理员转让 */}
          {filter !== 'system' && pendingTransfer && pendingTransfer.to_user_id === user?.id && (
            <div className="card tight warnline">
              <div className="row wrap">
                <Icon name="crown" size={16} style={{ color: 'var(--warn)' }} />
                <b>收到主管理员身份转让请求</b>
                <span className="badge b-warn">待确认</span>
                <span className="sp" />
                <Link className="btn btn-pri sm" to="/transfer-owner">查看并处理</Link>
              </div>
              <p className="muted" style={{ fontSize: 12.5 }}>
                {pendingTransfer.from_user_name} 发起将主管理员转让给你（有效至 {fmtDateTime(pendingTransfer.expires_at)}）。
              </p>
            </div>
          )}

          {/* 实时推送事件列表 */}
          {visibleNotices.map((n) => (
            <div
              key={n.id}
              className="card tight"
              style={!n.read ? { borderColor: 'color-mix(in srgb, var(--pri) 45%, var(--border))' } : undefined}
              onClick={() => markRead(n.id)}
            >
              <div className="row wrap">
                {!n.read && <span className="dot d-ok" style={{ background: 'var(--pri)' }} />}
                <b>{n.title}</b>
                <span className="sp" />
                <span className="faint mono" style={{ fontSize: 11.5 }}>{fmtDateTime(n.at)}</span>
              </div>
              <p className="muted" style={{ fontSize: 12.5 }}>{n.body}</p>
              {n.sessionId && (
                <div className="row">
                  <Link className="btn btn-quiet sm" to={`/s/${n.sessionId}`}>
                    前往查看 →
                  </Link>
                </div>
              )}
            </div>
          ))}

          {todoCount === 0 && visibleNotices.length === 0 && (
            <div className="card empty-card">
              <b>没有新通知</b>
              <p className="faint">有主管理员转让或权限变更时，会第一时间出现在这里。</p>
            </div>
          )}
        </div>
      </div>

    </section>
  )
}
