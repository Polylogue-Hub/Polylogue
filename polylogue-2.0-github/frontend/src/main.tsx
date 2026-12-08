import { lazy, StrictMode, Suspense, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { initApi } from './api'
import { Layout } from './components/Layout'
import { recordAppOpen } from './components/PwaInstallGuide'
import { HomePage } from './pages/Home'
import { LoginPage } from './pages/Login'
import { SessionProvider, useSession } from './state/session'
import { ThemeProvider } from './state/theme'
import { ToastProvider } from './state/toast'
import { WorkspaceProvider } from './state/workspace'
import './styles.css'

/* 非首屏路由全部懒加载，控制首屏 JS 体积 */
const RegisterPage = lazy(() => import('./pages/Register').then((m) => ({ default: m.RegisterPage })))
const MigratePage = lazy(() => import('./pages/Migrate').then((m) => ({ default: m.MigratePage })))
const ResetPasswordPage = lazy(() => import('./pages/ResetPassword').then((m) => ({ default: m.ResetPasswordPage })))
const WorkbenchPage = lazy(() => import('./pages/Workbench').then((m) => ({ default: m.WorkbenchPage })))
const ReviewsPage = lazy(() => import('./pages/Reviews').then((m) => ({ default: m.ReviewsPage })))
const NotificationsPage = lazy(() => import('./pages/Notifications').then((m) => ({ default: m.NotificationsPage })))
const SettingsPage = lazy(() => import('./pages/Settings').then((m) => ({ default: m.SettingsPage })))
const OwnerTransferPage = lazy(() => import('./pages/OwnerTransfer').then((m) => ({ default: m.OwnerTransferPage })))
const AdminInvitesPage = lazy(() => import('./pages/AdminInvites').then((m) => ({ default: m.AdminInvitesPage })))
const AdminMembersPage = lazy(() => import('./pages/AdminMembers').then((m) => ({ default: m.AdminMembersPage })))
const AdminAuditPage = lazy(() => import('./pages/AdminAudit').then((m) => ({ default: m.AdminAuditPage })))
const AdminSettingsPage = lazy(() => import('./pages/AdminSettings').then((m) => ({ default: m.AdminSettingsPage })))
const AgentsPage = lazy(() => import('./pages/Agents').then((m) => ({ default: m.AgentsPage })))
const ExtensionsPage = lazy(() => import('./pages/Extensions').then((m) => ({ default: m.ExtensionsPage })))
const UsagePage = lazy(() => import('./pages/Usage').then((m) => ({ default: m.UsagePage })))
const AgentMapPage = lazy(() => import('./pages/AgentMap').then((m) => ({ default: m.AgentMapPage })))

const Fallback = ({ label = '加载中…' }: { label?: string }) => (
  <div className="center-fill">{label}</div>
)

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useSession()
  const location = useLocation()
  if (loading) return <Fallback />
  if (!user) return <Navigate to={{ pathname: '/login', search: location.search }} replace />
  /* 未完成老账号迁移（needs_migration）强制进入迁移页，其他页面均不可用 */
  if (user.needs_migration) return <Navigate to="/migrate" replace />
  return <>{children}</>
}

async function bootstrap() {
  recordAppOpen()
  await initApi()

  // 注册 PWA Service Worker（仅缓存应用外壳，不缓存 API 与代码数据）
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {})
    })
  }

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ThemeProvider>
        <BrowserRouter>
          <ToastProvider>
            <SessionProvider>
              <WorkspaceProvider>
                <Routes>
                  <Route path="/login" element={<LoginPage />} />
                  <Route path="/register" element={<Suspense fallback={<Fallback />}><RegisterPage /></Suspense>} />
                  <Route path="/reset-password" element={<Suspense fallback={<Fallback />}><ResetPasswordPage /></Suspense>} />
                  <Route path="/migrate" element={<Suspense fallback={<Fallback />}><MigratePage /></Suspense>} />

                  <Route element={<RequireAuth><Layout /></RequireAuth>}>
                    <Route path="/" element={<HomePage />} />
                    <Route path="/s/:id/*" element={<Suspense fallback={<Fallback label="加载工作台…" />}><WorkbenchPage /></Suspense>} />
                    <Route path="/reviews" element={<Suspense fallback={<Fallback label="加载审阅页…" />}><ReviewsPage /></Suspense>} />
                    <Route path="/notifications" element={<Suspense fallback={<Fallback />}><NotificationsPage /></Suspense>} />
                    <Route path="/me" element={<Suspense fallback={<Fallback />}><SettingsPage /></Suspense>} />
                    <Route path="/settings" element={<Suspense fallback={<Fallback />}><SettingsPage /></Suspense>} />
                    <Route path="/settings/advanced" element={<Navigate to="/me" replace />} />
                    <Route path="/transfer-owner" element={<Suspense fallback={<Fallback />}><OwnerTransferPage /></Suspense>} />
                    <Route path="/admin/invites" element={<Suspense fallback={<Fallback />}><AdminInvitesPage /></Suspense>} />
                    <Route path="/admin/members" element={<Suspense fallback={<Fallback />}><AdminMembersPage /></Suspense>} />
                    <Route path="/admin/audit" element={<Suspense fallback={<Fallback />}><AdminAuditPage /></Suspense>} />
                    <Route path="/admin/settings" element={<Suspense fallback={<Fallback />}><AdminSettingsPage /></Suspense>} />
                    <Route path="/agents" element={<Suspense fallback={<Fallback />}><AgentsPage /></Suspense>} />
                    <Route path="/extensions" element={<Suspense fallback={<Fallback />}><ExtensionsPage /></Suspense>} />
                    <Route path="/usage" element={<Suspense fallback={<Fallback />}><UsagePage /></Suspense>} />
                    <Route path="/agent-map" element={<Suspense fallback={<Fallback label="加载 Agent 地图…" />}><AgentMapPage /></Suspense>} />
                  </Route>
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </WorkspaceProvider>
            </SessionProvider>
          </ToastProvider>
        </BrowserRouter>
      </ThemeProvider>
    </StrictMode>,
  )
}

bootstrap()
