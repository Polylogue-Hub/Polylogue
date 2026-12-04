import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useSession } from '../state/session'
import { Icon } from './Icon'

export function AdminGuard({ children, pageName = '此管理页面' }: { children: ReactNode; pageName?: string }) {
  const { user } = useSession()
  if (!user || (user.role !== 'owner' && user.role !== 'admin')) {
    return (
      <section className="view">
        <div className="page" style={{ maxWidth: 640 }}>
          <div className="card empty-card" style={{ padding: 28, textAlign: 'center', gap: 12 }}>
            <div style={{ margin: '0 auto', width: 48, height: 48, borderRadius: 14, display: 'grid', placeItems: 'center', background: 'color-mix(in srgb, var(--bad) 12%, transparent)', color: 'var(--bad)' }}>
              <Icon name="lock" size={22} />
            </div>
            <h1 style={{ fontSize: '1.2rem' }}>无权限访问</h1>
            <p className="muted">你当前是普通成员，没有权限访问{pageName}。需要协助请联系团队管理员。</p>
            <div className="row" style={{ justifyContent: 'center', marginTop: 6 }}>
              <Link className="btn btn-pri" to="/">返回任务首页</Link>
              <Link className="btn btn-quiet" to="/me">前往我的页面</Link>
            </div>
          </div>
        </div>
      </section>
    )
  }
  return <>{children}</>
}
