import { useCallback, useEffect, useState } from 'react'
import { api, type Invite } from '../api'
import { Avatar } from '../components/Avatar'
import { useSession } from '../state/session'
import { useToast } from '../state/toast'

const TTL_OPTIONS: [string, string][] = [['1', '1 天'], ['7', '7 天'], ['30', '30 天'], ['90', '90 天'], ['forever', '永久有效']]
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })

export function SettingsPage() {
  const { user, users } = useSession()
  const toast = useToast()
  const [invites, setInvites] = useState<Invite[] | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [fresh, setFresh] = useState<string | null>(null)
  const [ttl, setTtl] = useState<string>('7')
  const [editing, setEditing] = useState<string | null>(null)

  const loadInvites = useCallback(() => api.invites().then(setInvites).catch((e) => toast(e.message)), [toast])
  useEffect(() => { if (user?.is_admin) loadInvites() }, [user, loadInvites])

  async function create() {
    setBusy(true)
    try {
      const inv = await api.createInvite(note.trim(), ttl === 'forever' ? null : Number(ttl))
      setNote('')
      setFresh(inv.code)
      await loadInvites()
      copy(inv.code)
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  async function revoke(code: string) {
    if (!confirm(`作废邀请码 ${code}？作废后不能再用它登录。`)) return
    try {
      await api.revokeInvite(code)
      await loadInvites()
      toast('已作废')
    } catch (e) {
      toast((e as Error).message)
    }
  }
  async function setExpiry(code: string, value: string) {
    try {
      await api.updateInvite(code, { ttl_days: value === 'forever' ? null : Number(value) })
      setEditing(null)
      await loadInvites()
      toast(value === 'forever' ? `${code} 已设为永久有效` : `${code} 改为从现在起 ${value} 天内有效`)
    } catch (e) { toast((e as Error).message) }
  }
  function copy(code: string) {
    navigator.clipboard?.writeText(code).then(() => toast(`邀请码 ${code} 已复制`), () => toast(`邀请码：${code}`))
  }

  return (
    <section className="view">
      <div className="page" style={{ maxWidth: 860 }}>
        <div className="page-head"><div><h1>设置</h1><p>这些设置对整个团队生效。{user?.is_admin ? '' : '只有管理员能修改。'}</p></div></div>

        <div className="settings-sec">
          <h2 className="settings-h">朋友与邀请</h2>
          <div className="group">
            {users.map((u) => (
              <div className="group-row" key={u.id}>
                <Avatar {...u} kind="human" />
                <div className="grow">{u.name}</div>
                {u.id === user?.id && <span className="faint">{user.is_admin ? '管理员 · 当前账号' : '当前账号'}</span>}
              </div>
            ))}
          </div>

          {user?.is_admin ? (
            <>
              <div className="group" style={{ marginTop: 16 }}>
                <div className="group-row">
                  <div className="grow">生成邀请码<small>第一次登录时绑定名字，之后这个人可以一直用它登录。有效期只限制「还没被使用」的码</small></div>
                  <select className="select" style={{ width: 110 }} value={ttl} onChange={(e) => setTtl(e.target.value)} aria-label="有效期">
                    {TTL_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                  <input className="input" style={{ width: 160 }} placeholder="备注，例如：给小雨" value={note} maxLength={40}
                    onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') create() }} aria-label="邀请码备注" />
                  <button className="btn btn-ink" onClick={create} disabled={busy}>{busy ? '生成中…' : '生成'}</button>
                </div>
                {invites?.map((inv) => {
                  const expired = !inv.used_by && inv.expires_at != null && new Date(inv.expires_at).getTime() < Date.now()
                  const forever = inv.expires_at == null
                  const owner = inv.used_by ? users.find((u) => u.id === inv.used_by)?.name ?? '某人' : null
                  return (
                    <div className="group-row" key={inv.used_by ?? inv.code} style={inv.code === fresh ? { background: 'var(--signal-soft)' } : undefined}>
                      <span className="invite-code" style={expired ? { opacity: 0.45, textDecoration: 'line-through' } : undefined}>{inv.code}</span>
                      <div className="grow">
                        {inv.note || <span className="faint">无备注</span>}
                        <small>{owner ? `已被 ${owner} 使用` : forever ? <><span className="forever-tag">永久</span>{fmtDate(inv.created_at)} 生成</> : expired ? `${fmtDate(inv.expires_at!)} 已过期` : `${fmtDate(inv.created_at)} 生成，${fmtDate(inv.expires_at!)} 前有效`}</small>
                      </div>
                      {!owner && (editing === inv.code ? (
                        <select className="select" style={{ width: 120 }} autoFocus defaultValue="" aria-label={`修改 ${inv.code} 的有效期`}
                          onChange={(e) => e.target.value && setExpiry(inv.code, e.target.value)} onBlur={() => setEditing(null)}>
                          <option value="" disabled>改为…</option>
                          {TTL_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        </select>
                      ) : <button className="btn btn-quiet" onClick={() => setEditing(inv.code)}>{expired ? '续期' : '改有效期'}</button>)}
                      {!owner && !expired && <button className="btn btn-quiet" onClick={() => copy(inv.code)}>复制</button>}
                      {!owner && <button className="btn btn-quiet" style={{ color: 'var(--bad)' }} onClick={() => revoke(inv.code)}>作废</button>}
                    </div>
                  )
                })}
                {invites && !invites.length && <div className="group-row faint" style={{ fontSize: 13 }}>还没有生成过邀请码</div>}
              </div>
              <p className="group-note">已使用的邀请码不能作废。要移除一个人，目前需要在服务器上操作。</p>
            </>
          ) : (
            <p className="group-note" style={{ marginTop: 12 }}>需要邀请朋友加入时，请联系管理员生成邀请码。</p>
          )}
        </div>
      </div>
    </section>
  )
}
