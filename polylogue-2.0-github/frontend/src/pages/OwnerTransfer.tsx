import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api } from '../api'
import { Icon } from '../components/Icon'
import { fmtDateTime } from '../labels'
import { useSession } from '../state/session'
import { useToast } from '../state/toast'

/**
 * 主管理员转让接收方确认页（两步确认第二步）。
 */
export function OwnerTransferPage() {
  const { user, setUser, pendingTransfer, refreshTransfer } = useSession()
  const toast = useToast()
  const nav = useNavigate()
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    refreshTransfer().catch(() => {})
  }, [refreshTransfer])

  const isTarget = Boolean(pendingTransfer && user && pendingTransfer.to_user_id === user.id)
  const isSender = Boolean(pendingTransfer && user && pendingTransfer.from_user_id === user.id)

  async function accept() {
    setBusy(true)
    try {
      const res = await api.acceptOwnerTransfer()
      setUser(res.new_owner)
      await refreshTransfer()
      toast('你已正式成为团队主管理员！')
      nav('/admin/members', { replace: true })
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function cancel() {
    setBusy(true)
    try {
      await api.cancelOwnerTransfer()
      await refreshTransfer()
      toast(isTarget ? '已婉拒主管理员转让请求' : '已撤回主管理员转让请求')
      nav('/me', { replace: true })
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="view">
      <div className="page" style={{ maxWidth: 640 }}>
        <header className="page-head">
          <div>
            <h1>主管理员身份转让</h1>
            <p>主管理员是团队最高权限持有者，转让需要双方确认，生效后原主管理员自动转为授权管理员。</p>
          </div>
        </header>

        {!pendingTransfer ? (
          <div className="card empty-card">
            <b>当前没有待处理的主管理员转让请求</b>
            <p className="faint">如果对方刚刚发起，请刷新页面或检查通知列表。</p>
            <Link className="btn btn-pri sm" to="/me">返回我的页面</Link>
          </div>
        ) : (
          <div className="card panel-card" style={{ borderColor: 'color-mix(in srgb, var(--warn) 55%, var(--border))' }}>
            <div className="row">
              <Icon name="crown" size={20} style={{ color: 'var(--warn)' }} />
              <b>{pendingTransfer.from_user_name} → {pendingTransfer.to_user_name}</b>
              <span className="sp" />
              <span className="badge b-warn">待确认</span>
            </div>

            <div className="col gap1" style={{ fontSize: 13 }}>
              <p className="muted">接受后，你将负责以下团队治理权限：</p>
              <ul style={{ paddingLeft: 18, color: 'var(--ink-2)', lineHeight: 1.7 }}>
                <li>授予或撤销授权管理员、永久删除账号</li>
                <li>生成长期有效 / 不限次数邀请码、查看与更换初始管理员码</li>
                <li>设置团队总预算与单人月度上限、修改全局合规设置</li>
                <li>跨所有房间代为审批、导出团队审计日志</li>
              </ul>
              <p className="faint" style={{ fontSize: 12, marginTop: 6 }}>
                有效期至：{fmtDateTime(pendingTransfer.expires_at)}（原主管理员将自动变为授权管理员）
              </p>
            </div>

            <div className="row wrap" style={{ marginTop: 8 }}>
              {isTarget && (
                <>
                  <button className="btn btn-quiet" disabled={busy} onClick={cancel}>婉拒</button>
                  <span className="sp" />
                  <button className="btn btn-pri" disabled={busy} onClick={accept}>
                    {busy ? '处理中…' : '确认接受主管理员身份'}
                  </button>
                </>
              )}
              {isSender && (
                <>
                  <span className="faint" style={{ fontSize: 12.5 }}>等待 {pendingTransfer.to_user_name} 在其设备上确认…</span>
                  <span className="sp" />
                  <button className="btn btn-no" disabled={busy} onClick={cancel}>撤回转让</button>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
