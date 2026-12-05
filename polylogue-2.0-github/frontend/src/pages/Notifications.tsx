import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { ApprovalItem, PrivateVerification } from '../api'
import { v12 } from '../api/v12client'
import { ApprovalDrawer, canUserDecideApproval } from '../components/ApprovalPanel'
import { Icon } from '../components/Icon'
import { fmtDateTime } from '../labels'
import { useSession } from '../state/session'
import { useToast } from '../state/toast'
import { useWorkspace } from '../state/workspace'

export function NotificationsPage() {
  const { user, notifications, pendingTransfer, markAllRead, markRead, subscribeUserEvents } = useSession()
  const { sessions } = useWorkspace()
  const toast = useToast()

  const [filter, setFilter] = useState<'all' | 'todo' | 'system'>('all')
  const [pendingApprovals, setPendingApprovals] = useState<{ sessionId: string; sessionTitle: string; ownerId: string; item: ApprovalItem }[]>([])
  const [pendingVerifies, setPendingVerifies] = useState<{ sessionId: string; sessionTitle: string; item: PrivateVerification }[]>([])
  const [openApproval, setOpenApproval] = useState<{ sessionId: string; ownerId: string; item: ApprovalItem } | null>(null)

  const loadPending = useCallback(async () => {
    if (!sessions.length) return
    const aps: typeof pendingApprovals = []
    const pvs: typeof pendingVerifies = []
    await Promise.all(
      sessions.slice(0, 6).map(async (s) => {
        const [roomAps, roomPvs] = await Promise.all([
          v12.approvals(s.id).catch(() => []),
          v12.privateVerifications(s.id).catch(() => []),
        ])
        roomAps
          .filter((a) => a.status === 'pending')
          .forEach((item) => aps.push({ sessionId: s.id, sessionTitle: s.title, ownerId: s.owner_id, item }))
        roomPvs
          .filter((pv) => pv.status === 'pending_approval' && pv.owner_id === user?.id)
          .forEach((item) => pvs.push({ sessionId: s.id, sessionTitle: s.title, item }))
      }),
    )
    setPendingApprovals(aps)
    setPendingVerifies(pvs)
  }, [sessions, user?.id])

  useEffect(() => { loadPending() }, [loadPending])

  useEffect(() => {
    return subscribeUserEvents((ev) => {
      if (ev.type === 'approval_synced') {
        setPendingApprovals((prev) => prev.filter((x) => x.item.id !== ev.approval_id))
      }
      if (ev.type === 'approval_requested' || ev.type === 'private_verify_requested') {
        loadPending().catch(() => {})
      }
    })
  }, [subscribeUserEvents, loadPending])

  async function quickDecidePv(sessionId: string, pv: PrivateVerification, decision: 'approve' | 'reject') {
    try {
      await v12.decidePrivateVerification(sessionId, pv.id, { decision })
      setPendingVerifies((prev) => prev.filter((x) => x.item.id !== pv.id))
      toast(decision === 'approve' ? `已批准 ${pv.requester_name} 的私有验收申请` : '已拒绝该私有验收申请')
    } catch (e) {
      toast((e as Error).message)
    }
  }

  const todoCount = pendingApprovals.length + pendingVerifies.length + (pendingTransfer?.to_user_id === user?.id ? 1 : 0)
  const visibleNotices = filter === 'todo'
    ? notifications.filter((n) => ['approval', 'verify', 'transfer', 'review_stale', 'conflict'].includes(n.kind))
    : filter === 'system'
      ? notifications.filter((n) => n.kind === 'role' || n.kind === 'info')
      : notifications

  return (
    <section className="view">
      <div className="page" style={{ maxWidth: 860 }}>
        <header className="page-head">
          <div>
            <h1>通知中心</h1>
            <p>审批请求、私有验收申请、主管理员转让、待复核结论与权限变更实时推送。</p>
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

          {/* 待我处理的审批（点一下直达底部审批抽屉，≤3 步） */}
          {filter !== 'system' && pendingApprovals.map(({ sessionId, sessionTitle, ownerId, item }) => (
            <div key={item.id} className="card tight warnline">
              <div className="row wrap">
                <span className="badge b-red">待审批</span>
                <b>{item.title}</b>
                <span className="sp" />
                <span className="faint" style={{ fontSize: 11.5 }}>{sessionTitle}</span>
              </div>
              {item.command && <div className="approve-cmd mono">$ {item.command}</div>}
              <div className="row wrap">
                <span className="faint" style={{ fontSize: 12 }}>{item.agent_name} · {fmtDateTime(item.created_at)}</span>
                <span className="sp" />
                <button className="btn btn-pri sm" onClick={() => setOpenApproval({ sessionId, ownerId, item })}>
                  立即审批
                </button>
              </div>
            </div>
          ))}

          {/* 待我审批的借出验收申请（B 侧） */}
          {filter !== 'system' && pendingVerifies.map(({ sessionId, sessionTitle, item }) => (
            <div key={item.id} className="card tight warnline">
              <div className="row wrap">
                <span className="badge b-info">请人验收</span>
                <b>{item.requester_name} 请求运行私有套件「{item.test_suite_name}」</b>
                <span className="sp" />
                <span className="faint" style={{ fontSize: 11.5 }}>{sessionTitle}</span>
              </div>
              <div className="faint mono" style={{ fontSize: 12 }}>
                候选提交 {item.candidate_sha.slice(0, 10)} · 预算上限 ¥{item.budget_limit_cny} · 仅回传 4 脱敏字段
              </div>
              <div className="row wrap">
                <button className="btn btn-no sm" onClick={() => quickDecidePv(sessionId, item, 'reject')}>拒绝</button>
                <span className="sp" />
                <button className="btn btn-pri sm" onClick={() => quickDecidePv(sessionId, item, 'approve')}>批准运行</button>
              </div>
            </div>
          ))}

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
                  <Link className="btn btn-quiet sm" to={n.kind === 'review_stale' ? '/reviews' : `/s/${n.sessionId}`}>
                    前往查看 →
                  </Link>
                </div>
              )}
            </div>
          ))}

          {todoCount === 0 && visibleNotices.length === 0 && (
            <div className="card empty-card">
              <b>没有新通知</b>
              <p className="faint">有人需要你审批、请求验收、或有审阅结论变为待复核时，会第一时间出现在这里。</p>
            </div>
          )}
        </div>
      </div>

      {openApproval && (
        <ApprovalDrawer
          item={openApproval.item}
          sessionId={openApproval.sessionId}
          identity={canUserDecideApproval(user, openApproval.ownerId, [user?.id ?? ''], openApproval.item).identity}
          canDecide={canUserDecideApproval(user, openApproval.ownerId, [user?.id ?? ''], openApproval.item).allowed}
          onClose={() => setOpenApproval(null)}
          onUpdated={() => {
            setPendingApprovals((prev) => prev.filter((x) => x.item.id !== openApproval.item.id))
            setOpenApproval(null)
          }}
        />
      )}
    </section>
  )
}
