import { useEffect, useState } from 'react'
import { runnerApi, type Runner } from '../api'

export function RunnerSettings() {
  const [devices, setDevices] = useState<Runner[]>([])
  const [name, setName] = useState('')
  const [token, setToken] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const refresh = () => runnerApi.devices().then(setDevices)
  useEffect(() => { refresh().catch(e => setError(e.message)) }, [])
  return <section className="card col gap3">
    <h2>我的 Runner</h2>
    <form className="row gap2" onSubmit={async e => {
      e.preventDefault()
      setBusy(true)
      try {
        const res = await runnerApi.register(name.trim())
        setToken(res.token); setName(''); setError(''); await refresh()
      } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
    }}>
      <input aria-label="设备名称" placeholder="设备名称" required maxLength={100} value={name} onChange={e => setName(e.target.value)} />
      <button className="btn btn-primary sm" disabled={busy || !name.trim()}>创建设备</button>
    </form>
    {token && <div className="col gap2"><p>在 Runner 目录运行以下命令，登录时粘贴一次性显示的令牌。</p>
      <code style={{ overflowWrap: 'anywhere' }}>{token}</code>
      <pre>{'python -m polylogue_runner login --server ' + location.origin +
        (location.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(location.hostname) ? ' --local-http' : '') +
        '\npython -m polylogue_runner workspace add "你的仓库路径"\npython -m polylogue_runner run'}</pre>
      <button className="btn sm" onClick={() => setToken('')}>已保存，隐藏令牌</button></div>}
    <button className="btn btn-no sm" onClick={() => refresh().catch(e => setError(e.message))}>刷新设备状态</button>
    {devices.filter(r => !r.revoked_at).map(r => <div key={r.id} className="row gap2"><div className="grow">
      <b>{r.name}</b> · {r.online ? '在线' : '离线'}
      <div className="faint">{[...r.drivers.filter(d => d.available).map(d => d.name), ...r.workspaces.map(w => w.name)].join(' · ')}</div></div>
      <button className="btn sm" disabled={busy} onClick={async () => {
        if (!window.confirm('撤销设备将结束它的活跃运行。继续？')) return
        setBusy(true)
        try { await runnerApi.revoke(r.id); setToken(''); await refresh() } catch (err) {
          setError((err as Error).message)
        } finally { setBusy(false) }
      }}>撤销</button></div>)}
    {error && <p role="alert">{error}</p>}
  </section>
}
