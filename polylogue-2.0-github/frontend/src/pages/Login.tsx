import { useEffect, useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { api, ApiError, USE_MOCK } from '../api'
import { CodeBox } from '../components/CodeBox'
import { BrandMark, Icon } from '../components/Icon'
import { PasswordField } from '../components/PasswordField'
import { useSession } from '../state/session'

export function LoginPage() {
  const { user, setUser } = useSession()
  const nav = useNavigate()
  const { search } = useLocation()
  const [mode, setMode] = useState<'password' | 'legacy'>('password')

  // 用户名 + 密码
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')

  // 老用户迁移过渡期登录
  const [legacyCode, setLegacyCode] = useState('')
  const [legacyName, setLegacyName] = useState('')
  const [legacyClosed, setLegacyClosed] = useState(false)

  const [error, setError] = useState('')
  const [retryAfter, setRetryAfter] = useState(0)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (retryAfter <= 0) return
    const t = setInterval(() => setRetryAfter((s) => (s > 1 ? s - 1 : 0)), 1000)
    return () => clearInterval(t)
  }, [retryAfter])

  if (user) {
    if (user.needs_migration) return <Navigate to="/migrate" replace />
    return <Navigate to={{ pathname: '/', search }} replace />
  }

  async function submitPassword(e: FormEvent) {
    e.preventDefault()
    if (!username.trim() || !password) return setError('请输入用户名和密码')
    if (retryAfter > 0) return
    setBusy(true)
    setError('')
    try {
      const u = await api.loginPassword(username.trim(), password)
      setUser(u)
      nav(u.needs_migration ? '/migrate' : { pathname: '/', search }, { replace: true })
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'login_rate_limited') {
          const sec = Number(err.detail?.retry_after ?? 30)
          setRetryAfter(Number.isFinite(sec) && sec > 0 ? Math.ceil(sec) : 30)
          setError('登录尝试过于频繁，等待时间会随失败次数增加，但不会永久锁定。')
        } else if (err.code === 'invalid_credentials') {
          setError('用户名或密码错误')
        } else {
          setError(err.message)
        }
      } else {
        setError((err as Error).message || '网络异常，请检查连接后重试')
      }
    } finally {
      setBusy(false)
    }
  }

  async function submitLegacy(e: FormEvent) {
    e.preventDefault()
    const clean = legacyCode.replace(/[^0-9a-z]/gi, '').toUpperCase()
    if (clean.length < 6) return setError('请输入旧版 6 位邀请码')
    if (!legacyName.trim()) return setError('请填写原来使用的昵称')
    setBusy(true)
    setError('')
    try {
      const u = await api.loginLegacy(clean, legacyName.trim())
      setUser(u)
      nav(u.needs_migration ? '/migrate' : { pathname: '/', search }, { replace: true })
    } catch (err) {
      if (err instanceof ApiError && err.code === 'legacy_login_closed') {
        setLegacyClosed(true)
        setError('旧登录方式过渡期已结束，请联系管理员生成一次性重置码。')
      } else {
        setError((err as Error).message || '老账号验证失败')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="login">
      <div className="login-art" aria-hidden>
        <div className="login-showcase">
          <div className="ls-head">
            <span className="badge b-ok"><span className="dot d-ok" />多人多 Agent 协作中</span>
            <span className="branch-pill mono"><Icon name="branch" size={12} />acme/pay-gateway · main</span>
          </div>
          <div className="ls-flow">
            <div className="ls-step done"><span className="ag-box" style={{ background: '#c9744a' }}>C</span><div><b>Claude Opus</b><small>真实合并验证 · 绑定测试记录 #run_901</small></div></div>
            <div className="ls-step active"><span className="ag-box" style={{ background: '#2f8f6f' }}>X</span><div><b>Codex</b><small>接口意图声明 · 四组合冲突前置检测</small></div></div>
            <div className="ls-step"><span className="ag-box" style={{ background: '#4a73d9' }}>G</span><div><b>Gemini 2.5 Pro</b><small>审阅结论追踪 · 变更自动标待复核</small></div></div>
          </div>
          <div className="ls-foot">
            <span><Icon name="shield" size={13} />账号级跨设备审批与当场验证</span>
            <span><Icon name="bolt" size={13} />手机 / 平板 / 电脑全端协同</span>
          </div>
        </div>
        <p className="caption">
          账号与邀请码解耦：随时在电脑、手机、平板用自己的用户名和密码登录，多设备会话独立管理，审批进度实时同步。
        </p>
      </div>

      <div className="login-form">
        <div className="row" style={{ gap: 12 }}>
          <BrandMark size={40} />
          <div>
            <h1 style={{ fontSize: '1.5rem' }}>登录 Polylogue</h1>
            <p className="faint" style={{ fontSize: 13 }}>多人多 Agent 合作开发工作台</p>
          </div>
        </div>

        {mode === 'password' ? (
          <form className="auth-stack" onSubmit={submitPassword} noValidate>
            <div className="field">
              <label htmlFor="login-username">用户名</label>
              <input
                id="login-username"
                className="input"
                type="text"
                value={username}
                onChange={(e) => { setUsername(e.target.value); if (error) setError('') }}
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder="例如：lin"
                aria-invalid={Boolean(error) || undefined}
                disabled={busy}
              />
            </div>

            <div className="field">
              <label htmlFor="login-password">密码</label>
              <PasswordField
                id="login-password"
                value={password}
                onChange={(v) => { setPassword(v); if (error) setError('') }}
                autoComplete="current-password"
                placeholder="输入登录密码"
                error={Boolean(error)}
                disabled={busy}
              />
            </div>

            {error && (
              <div className="auth-alert bad" role="alert">
                <Icon name="warn" size={15} />
                <span>{error}</span>
              </div>
            )}

            <button className="btn btn-pri btn-lg block" type="submit" disabled={busy || retryAfter > 0}>
              {busy ? '正在登录…' : retryAfter > 0 ? `${retryAfter} 秒后可重试` : '登录'}
            </button>

            <button type="button" className="btn btn-quiet block" disabled>
              <Icon name="lock" size={14} />用通行密钥登录（即将支持）
            </button>

            <div className="auth-links">
              <Link to={`/register${search}`}>用邀请码注册</Link>
              <span className="faint">·</span>
              <Link to="/reset-password">我有重置码</Link>
              <span className="faint">·</span>
              <button type="button" className="link-btn" onClick={() => { setMode('legacy'); setError('') }}>
                老用户迁移登录
              </button>
            </div>

            {USE_MOCK && (
              <div className="mock-hint-box">
                <b>演示账号（密码均为 DemoPassword1）</b>
                <div className="row wrap" style={{ marginTop: 6 }}>
                  {([
                    ['lin', '主管理员'],
                    ['azhe', '授权管理员'],
                    ['xiaoyu', '普通成员'],
                  ] as const).map(([u, role]) => (
                    <button
                      key={u}
                      type="button"
                      className="btn btn-quiet sm"
                      onClick={() => { setUsername(u); setPassword('DemoPassword1'); setError('') }}
                    >
                      {u}（{role}）
                    </button>
                  ))}
                  <button
                    type="button"
                    className="btn btn-quiet sm"
                    onClick={() => { setMode('legacy'); setLegacyCode('RT7K2M'); setLegacyName('老王'); setError('') }}
                  >
                    体验老用户迁移
                  </button>
                </div>
              </div>
            )}
          </form>
        ) : (
          <form className="auth-stack" onSubmit={submitLegacy} noValidate>
            <div className="auth-alert warn">
              <Icon name="warn" size={15} />
              <span>
                {legacyClosed
                  ? '旧登录方式过渡期已结束，请联系管理员生成重置码。'
                  : '过渡期老账号登录：验证原邀请码和昵称后，系统将引导你设置独立的用户名与密码。'}
              </span>
            </div>

            <div className="field">
              <label htmlFor="legacy-code">旧版 6 位邀请码</label>
              <CodeBox
                id="legacy-code"
                value={legacyCode}
                onChange={setLegacyCode}
                length={6}
                groupSize={3}
                label="旧版邀请码"
                disabled={busy || legacyClosed}
              />
            </div>

            <div className="field">
              <label htmlFor="legacy-name">原团队昵称</label>
              <input
                id="legacy-name"
                className="input"
                value={legacyName}
                onChange={(e) => setLegacyName(e.target.value)}
                autoComplete="nickname"
                placeholder="例如：老王"
                disabled={busy || legacyClosed}
              />
            </div>

            {error && (
              <div className="auth-alert bad" role="alert">
                <Icon name="warn" size={15} />
                <span>{error}</span>
              </div>
            )}

            <button className="btn btn-pri btn-lg block" type="submit" disabled={busy || legacyClosed}>
              {busy ? '验证中…' : '验证并进入账号迁移'}
            </button>

            <div className="auth-links">
              <button type="button" className="link-btn" onClick={() => { setMode('password'); setError('') }}>
                ← 返回用户名密码登录
              </button>
              <span className="faint">·</span>
              <Link to="/reset-password">我有重置码</Link>
            </div>
          </form>
        )}
      </div>
    </section>
  )
}
