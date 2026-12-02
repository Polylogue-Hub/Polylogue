import { lazy, StrictMode, Suspense, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { Layout } from './components/Layout'
import { AgentsPage } from './pages/Agents'
import { ExtensionsPage } from './pages/Extensions'
import { HomePage } from './pages/Home'
import { LoginPage } from './pages/Login'
import { SettingsPage } from './pages/Settings'
import { UsagePage } from './pages/Usage'
import { SessionProvider, useSession } from './state/session'
import { ToastProvider } from './state/toast'
import { WorkspaceProvider } from './state/workspace'
import './styles.css'

const WorkbenchPage = lazy(() => import('./pages/Workbench').then(({ WorkbenchPage }) => ({ default: WorkbenchPage })))

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useSession()
  const location = useLocation()
  if (loading) return <div className="center-fill">加载中…</div>
  if (!user) return <Navigate to={{ pathname: '/login', search: location.search }} replace />
  return <>{children}</>
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <SessionProvider>
          <WorkspaceProvider>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route element={<RequireAuth><Layout /></RequireAuth>}>
                <Route path="/" element={<HomePage />} />
                <Route path="/s/:id" element={<Suspense fallback={<div className="center-fill">加载工作台…</div>}><WorkbenchPage /></Suspense>} />
                <Route path="/agents" element={<AgentsPage />} />
                <Route path="/extensions" element={<ExtensionsPage />} />
                <Route path="/usage" element={<UsagePage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="/settings/advanced" element={<Navigate to="/settings" replace />} />
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </WorkspaceProvider>
        </SessionProvider>
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>,
)
