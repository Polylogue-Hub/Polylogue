import { useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { api, USE_MOCK } from '../api'
import { useSession } from '../state/session'
import { useWorkspace } from '../state/workspace'
import { Avatar } from './Avatar'
import { BrandMark, Icon } from './Icon'

export function Layout() {
  const { user, setUser } = useSession()
  const { sessions } = useWorkspace()
  const [open, setOpen] = useState(false)
  const nav = useNavigate()
  const loc = useLocation()
  const p = loc.pathname
  const inBench = p.startsWith('/s/')
  const recent = sessions.slice(0, 10)

  const title = p === '/' ? '合作大厅' : inBench ? '协作工作台' : p.startsWith('/extensions') ? '扩展与技能'
    : p.startsWith('/agents') ? '团队 Agent 池' : p.startsWith('/usage') ? '账单与用量' : '设置'

  return (
    <div className={`app desk ${inBench ? 'in-bench' : ''}`}>
      <aside className={`sidebar ${open ? 'open' : ''}`} onClick={(e) => { if ((e.target as HTMLElement).closest('a')) setOpen(false) }}>
        <div className="brand">
          <BrandMark />
          <div>
            <b>Polylogue</b>
            <small className="brand-sub">多 Agent 协作开发台</small>
          </div>
        </div>
        <NavLink className="nav-item" to="/" end><Icon name="home" size={16} />合作大厅</NavLink>
        <NavLink className="nav-item" to="/agents"><Icon name="agent" size={16} />团队 Agent 池</NavLink>
        <NavLink className="nav-item" to="/usage"><Icon name="chart" size={16} />账单与用量</NavLink>
        <NavLink className="nav-item" to="/extensions"><Icon name="puzzle" size={16} />MCP 与技能</NavLink>
        <NavLink className={`nav-item ${p.startsWith('/settings') ? 'active-group' : ''}`} to="/settings"><Icon name="gear" size={16} />设置</NavLink>

        <div className="side-group">
          <span>合作房间</span>
          <span className="count">{sessions.length}</span>
        </div>
        <div className="side-rooms">
          {recent.map((s) => (
            <NavLink key={s.id} to={`/s/${s.id}`} className="nav-item room-link">
              <span className="mini-space team" title={s.repo_name || '合作房间'}><Icon name="branch" size={12} /></span>
              <span className="room-link-text">
                <span className="ellipsis">{s.title}</span>
                {s.repo_name && <small className="ellipsis mono">{s.repo_name}</small>}
              </span>
              {(s.pending_approvals ?? 0) > 0 && <span className="nav-badge warn" title="待审批">{s.pending_approvals}</span>}
              {s.busy && <span className="live" title="协作执行中" />}
            </NavLink>
          ))}
          {!recent.length && <p className="side-empty">还没有合作房间</p>}
        </div>

        {user && (
          <div className="side-foot">
            <Avatar name={user.name} short={user.short} color={user.color} kind="human" />
            <div className="meta">
              <b>{user.name}</b>
              <span className="faint">{USE_MOCK ? '演示模式' : user.is_admin ? '团队管理员' : '团队成员'}</span>
            </div>
            <button className="icon-btn" style={{ marginLeft: 'auto' }} aria-label="退出登录" title="退出登录"
              onClick={async () => { await api.logout(); setUser(null); nav('/login') }}>
              <Icon name="logout" size={15} />
            </button>
          </div>
        )}
      </aside>

      <main className="main">
        <div className="mobile-bar">
          <button className="icon-btn" onClick={() => setOpen((o) => !o)} aria-label="打开菜单"><Icon name="menu" /></button>
          <b>{title}</b>
        </div>
        <Outlet />
      </main>
      {open && <div className="nav-scrim" onClick={() => setOpen(false)} />}
    </div>
  )
}
