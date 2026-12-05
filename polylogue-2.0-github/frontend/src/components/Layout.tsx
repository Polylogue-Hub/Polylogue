import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { api, USE_MOCK } from '../api'
import { useSession } from '../state/session'
import { useTheme } from '../state/theme'
import { useWorkspace } from '../state/workspace'
import { Avatar } from './Avatar'
import { BrandMark, Icon } from './Icon'
import { PollyAssistant } from './PollyAssistant'

const ROLE_TAG = { owner: '主管理员', admin: '授权管理员', member: '团队成员' }

export function Layout() {
  const { user, setUser, unreadCount, pendingTransfer } = useSession()
  const { resolved, setPref } = useTheme()
  const { sessions } = useWorkspace()
  const [open, setOpen] = useState(false)
  const [inputFocused, setInputFocused] = useState(false)
  const nav = useNavigate()
  const loc = useLocation()
  const p = loc.pathname
  const inBench = p.startsWith('/s/')
  const recent = sessions.slice(0, 8)
  const isAdmin = user?.role === 'owner' || user?.role === 'admin'

  const reviewTodo = sessions.reduce((acc, s) => acc + (s.pending_approvals ?? 0), 0)
  const noticeBadge = unreadCount + (pendingTransfer?.to_user_id === user?.id ? 1 : 0)

  // 手机端软键盘弹出（输入框聚焦）时自动隐藏底部导航
  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') setInputFocused(true)
    }
    const onFocusOut = () => setInputFocused(false)
    window.addEventListener('focusin', onFocusIn)
    window.addEventListener('focusout', onFocusOut)
    return () => {
      window.removeEventListener('focusin', onFocusIn)
      window.removeEventListener('focusout', onFocusOut)
    }
  }, [])

  const title = p === '/' ? '任务'
    : inBench ? '协作工作台'
      : p.startsWith('/reviews') ? '审阅'
        : p.startsWith('/notifications') ? '通知'
          : p.startsWith('/admin/invites') ? '邀请码管理'
            : p.startsWith('/admin/members') ? '成员与角色'
              : p.startsWith('/admin/audit') ? '审计日志'
                : p.startsWith('/admin/settings') ? '全局设置'
                  : p.startsWith('/transfer-owner') ? '主管理员转让'
                    : p.startsWith('/extensions') ? 'MCP 与技能'
                      : p.startsWith('/agents') ? '团队 Agent 池'
                        : p.startsWith('/agent-map') ? 'Agent 地图'
                        : p.startsWith('/usage') ? '账单与用量' : '我的与设置'

  const showBottomNav = !inBench && !inputFocused

  return (
    <div className={`app desk ${inBench ? 'in-bench' : ''} ${showBottomNav ? 'has-bnav' : ''}`}>
      {/* 电脑端 232px 侧边栏 / 平板端 80px 导航栏 */}
      <aside className={`sidebar ${open ? 'open' : ''}`} onClick={(e) => { if ((e.target as HTMLElement).closest('a')) setOpen(false) }}>
        <div className="brand">
          <BrandMark />
          <div className="rail-hide">
            <b>Polylogue</b>
            <small className="brand-sub">多 Agent 协作工作站</small>
          </div>
        </div>

        <NavLink className="nav-item" to="/" end title="任务">
          <Icon name="home" size={18} />
          <span className="nav-lbl">任务</span>
        </NavLink>
        <NavLink className="nav-item" to="/reviews" title="审阅" aria-label={reviewTodo > 0 ? `审阅，${reviewTodo} 项待办` : '审阅'}>
          <Icon name="review" size={18} />
          <span className="nav-lbl">审阅</span>
          {reviewTodo > 0 && <span className="nav-badge warn">{reviewTodo}</span>}
        </NavLink>
        <NavLink className="nav-item" to="/notifications" title="通知" aria-label={noticeBadge > 0 ? `通知，${noticeBadge} 条未读` : '通知'}>
          <Icon name="bell" size={18} />
          <span className="nav-lbl">通知</span>
          {noticeBadge > 0 && <span className="nav-badge bad">{noticeBadge}</span>}
        </NavLink>
        <NavLink className="nav-item" to="/agents" title="团队 Agent 池">
          <Icon name="agent" size={18} />
          <span className="nav-lbl">团队</span>
        </NavLink>
        <NavLink className="nav-item" to="/agent-map" title="Agent 地图 · 合并队列 · 2.2 路线图">
          <Icon name="device" size={18} />
          <span className="nav-lbl">地图</span>
        </NavLink>
        <NavLink className="nav-item rail-hide-item" to="/usage" title="账单与用量">
          <Icon name="chart" size={18} />
          <span className="nav-lbl">用量</span>
        </NavLink>
        <NavLink className="nav-item rail-hide-item" to="/extensions" title="MCP 与技能">
          <Icon name="puzzle" size={18} />
          <span className="nav-lbl">技能</span>
        </NavLink>
        <NavLink className={`nav-item ${p === '/me' || p === '/settings' ? 'active' : ''}`} to="/me" title="我的与设置">
          <Icon name="gear" size={18} />
          <span className="nav-lbl">我的</span>
        </NavLink>

        {/* 管理分组：仅 owner / admin 可见，普通成员不渲染入口 */}
        {isAdmin && (
          <>
            <div className="side-group rail-hide">
              <span>团队管理</span>
              <span className="count">{user?.role === 'owner' ? '主' : '授'}</span>
            </div>
            <NavLink className="nav-item" to="/admin/invites" title="邀请码管理">
              <Icon name="key" size={16} />
              <span className="nav-lbl">邀请码</span>
            </NavLink>
            <NavLink className="nav-item" to="/admin/members" title="成员与角色">
              <Icon name="team" size={16} />
              <span className="nav-lbl">成员</span>
            </NavLink>
            <NavLink className="nav-item rail-hide-item" to="/admin/audit" title="审计日志">
              <Icon name="audit" size={16} />
              <span className="nav-lbl">审计</span>
            </NavLink>
            <NavLink className="nav-item rail-hide-item" to="/admin/settings" title="全局设置">
              <Icon name="shield" size={16} />
              <span className="nav-lbl">全局</span>
            </NavLink>
          </>
        )}

        <div className="side-group rail-hide">
          <span>合作房间</span>
          <span className="count">{sessions.length}</span>
        </div>
        <div className="side-rooms rail-hide">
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
            <div className="meta rail-hide">
              <b>{user.name}</b>
              <span className="faint">{USE_MOCK ? `演示 · ${ROLE_TAG[user.role]}` : ROLE_TAG[user.role]}</span>
            </div>
            <button
              className="icon-btn rail-hide"
              style={{ marginLeft: 'auto' }}
              aria-label={resolved === 'light' ? '切换到深色主题' : '切换到浅色主题'}
              title={resolved === 'light' ? '切换深色主题' : '切换浅色主题'}
              onClick={() => setPref(resolved === 'light' ? 'dark' : 'light')}
            >
              <Icon name={resolved === 'light' ? 'moon' : 'sun'} size={15} />
            </button>
            <button className="icon-btn rail-hide" aria-label="退出登录" title="退出登录"
              onClick={async () => { await api.logout(); setUser(null); nav('/login') }}>
              <Icon name="logout" size={15} />
            </button>
          </div>
        )}
      </aside>

      <main className="main">
        {!inBench && (
          <div className="mobile-bar">
            <BrandMark size={24} />
            <b className="grow">{title}</b>
            <button
              className="icon-btn"
              aria-label={resolved === 'light' ? '切换到深色主题' : '切换到浅色主题'}
              onClick={() => setPref(resolved === 'light' ? 'dark' : 'light')}
            >
              <Icon name={resolved === 'light' ? 'moon' : 'sun'} size={18} />
            </button>
          </div>
        )}
        <Outlet />
      </main>

      {/* 手机端（<600px）四项底部导航：任务 / 审阅(待办数) / 通知(未读数) / 我的 */}
      {showBottomNav && (
        <nav className="bnav" aria-label="底部主导航">
          <NavLink to="/" end className={({ isActive }) => (isActive ? 'on' : '')}>
            <Icon name="home" size={22} />
            <span>任务</span>
          </NavLink>
          <NavLink to="/reviews" className={({ isActive }) => (isActive ? 'on' : '')} aria-label={reviewTodo > 0 ? `审阅，${reviewTodo} 项待办` : '审阅'}>
            <Icon name="review" size={22} />
            <span>审阅</span>
            {reviewTodo > 0 && <span className="cnt">{reviewTodo}</span>}
          </NavLink>
          <NavLink to="/notifications" className={({ isActive }) => (isActive ? 'on' : '')} aria-label={noticeBadge > 0 ? `通知，${noticeBadge} 条未读` : '通知'}>
            <Icon name="bell" size={22} />
            <span>通知</span>
            {noticeBadge > 0 && <span className="cnt">{noticeBadge}</span>}
          </NavLink>
          <NavLink to="/me" className={({ isActive }) => (isActive || p.startsWith('/admin') || p.startsWith('/settings') ? 'on' : '')}>
            <Icon name="user" size={22} />
            <span>我的</span>
          </NavLink>
        </nav>
      )}

      {/* 小助手小波：全局右下角悬浮，手机端避开底部导航，软键盘弹出时缩小 */}
      <PollyAssistant withBottomNav={showBottomNav} inBench={inBench} compact={inputFocused} />

      {open && <div className="nav-scrim" onClick={() => setOpen(false)} />}
    </div>
  )
}
