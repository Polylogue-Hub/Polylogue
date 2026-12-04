import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { USE_MOCK, type PoolAgent, type WorktreeItem } from '../api'
import { roomLinkApi, type RoomLinks } from '../api/links'
import { v12 } from '../api/v12client'
import { HEALTH } from '../components/AgentForm'
import { Avatar } from '../components/Avatar'
import { Icon } from '../components/Icon'
import { timeAgo } from '../labels'
import { getOutboxForSession } from '../state/outbox'
import { useSession } from '../state/session'
import { useWorkspace } from '../state/workspace'

/* ===== 2.2 架构演进路线图（与 docs/roadmap-v2.2.md 一一对应） ===== */
const ROADMAP = [
  {
    key: 'push',
    no: '模块 1',
    title: 'Web Push 与房间事件断线补拉',
    icon: 'bell',
    goal: '收不漏、发不丢、不重复：待审批/被 @/任务完成推送到已安装的 PWA；重连按 seq 补拉而非整页快照。',
    tech: ['room_events 表：房间内单调递增 seq', 'WS ?after_seq= 补发 + replay_done；游标过旧回退快照', 'push_subscriptions（VAPID，可选依赖 pywebpush）', 'SW push / notificationclick；推送不含正文', '发件箱 client_id 回填去重，先补拉再补发'],
    phases: ['1a 事件日志 + seq', '1b after_seq + 发件箱对齐', '1c 订阅 + 投递 + SW'],
  },
  {
    key: 'coord',
    no: '模块 2',
    title: '多实例共享在线状态与登录限速',
    icon: 'cloud',
    goal: '配置 POLYLOGUE_REDIS_URL 即多实例共享在线状态、限速与广播；未配置时与 2.1 行为逐字节一致。',
    tech: ['coord.py：Memory / Redis 两种协调器', 'presence ZSET + 10 秒心跳续期，实例崩溃 30 秒自然过期', '滑动窗口限速（Lua 原子），保留渐进退避', 'Pub/Sub room:{rid} / user:{uid} 跨实例广播', 'Redis 故障熔断回内存模式，限速不“失败即放行”'],
    phases: ['2a 协调层纯重构', '2b Redis 协调器 + fakeredis 测试', '2c 熔断与 healthz'],
  },
  {
    key: 'queue',
    no: '模块 3',
    title: '合并队列：批量与二分',
    icon: 'merge',
    goal: 'N 个分支合成一批只测一次，失败二分定位坏提交，测试次数约 1 + log₂N；测过的提交 = 合入的提交。',
    tech: ['merge_queue / merge_batches 表，入队锁定 head_sha', 'build_batch_candidate → verify_batch → bisect_batch', '通过前缀可先发布，其余以新 base 重新组批', 'update-ref 事务 + --force-with-lease，回执幂等', '仅坏分支收到压缩后的失败日志，自动修复 ≤ 2 次'],
    phases: ['3a 批量候选', '3b 二分 + 部分发布', '3c 并发回退 + Redis 锁'],
  },
  {
    key: 'lease',
    no: '模块 4',
    title: '租约容错与 Agent 地图',
    icon: 'device',
    goal: '任务以租约下发，节点掉线 60 秒自动改派；fencing token 阻止旧节点回写；多机多 Agent 能力卡上报。',
    tech: ['link_jobs 增加 lease_owner / lease_expires / lease_ttl / fencing_token', 'claim / heartbeat / complete 三个接口，令牌不匹配 409', '以 git 提交为检查点，接管节点从 checkpoint 继续', '能力卡（参考 A2A Agent Card）+ /api/agent-map', '可解释调度打分，系统提方案、人确认'],
    phases: ['4a 租约协议 + 回收', '4b 能力卡 + 地图接口', '4c 调度打分'],
  },
] as const

const LEASE_TTL = 60
const HEARTBEAT = 20

type Tab = 'map' | 'queue' | 'sync' | 'roadmap'

interface PushProbe {
  sw: boolean
  swRegistered: boolean
  push: boolean
  notification: NotificationPermission | 'unsupported'
  subscribed: boolean
  standalone: boolean
}

async function probePush(): Promise<PushProbe> {
  const sw = typeof navigator !== 'undefined' && 'serviceWorker' in navigator
  const push = typeof window !== 'undefined' && 'PushManager' in window
  const notification: PushProbe['notification'] = typeof Notification === 'undefined' ? 'unsupported' : Notification.permission
  const standalone = typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true)
  let swRegistered = false
  let subscribed = false
  if (sw) {
    try {
      const reg = await navigator.serviceWorker.getRegistration()
      swRegistered = Boolean(reg)
      if (reg && push) subscribed = Boolean(await reg.pushManager.getSubscription())
    } catch { /* 隐私模式等 */ }
  }
  return { sw, swRegistered, push, notification, subscribed, standalone }
}

export function AgentMapPage() {
  const { user } = useSession()
  const { agents, sessions } = useWorkspace()
  const nav = useNavigate()
  const [tab, setTab] = useState<Tab>('map')
  const [rid, setRid] = useState<string>('')
  const [pool, setPool] = useState<PoolAgent[]>([])
  const [links, setLinks] = useState<RoomLinks | null>(null)
  const [linksErr, setLinksErr] = useState(false)
  const [worktrees, setWorktrees] = useState<WorktreeItem[]>([])
  const [wtErr, setWtErr] = useState(false)
  const [probe, setProbe] = useState<PushProbe | null>(null)
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine)
  const [tick, setTick] = useState(0)

  useEffect(() => { if (!rid && sessions.length) setRid(sessions[0].id) }, [sessions, rid])

  // Agent 池（含他人共享）；旧后端回退为“我的 Agent”
  useEffect(() => {
    v12.agentPool().then(setPool).catch(() => setPool(agents.map((a) => ({
      ...a, owner_name: user?.name ?? '我', owner_short: user?.short, owner_color: user?.color, mine: true,
    }))))
  }, [agents, user])

  // 房间维度：联通节点 + 合并队列；每 15 秒刷新（只读请求）
  useEffect(() => {
    if (!rid || !user) return
    let alive = true
    const load = () => {
      roomLinkApi(rid, user, []).status()
        .then((r) => { if (alive) { setLinks(r); setLinksErr(false) } })
        .catch(() => { if (alive) { setLinks(null); setLinksErr(true) } })
      v12.worktrees(rid)
        .then((w) => { if (alive) { setWorktrees(w); setWtErr(false) } })
        .catch(() => { if (alive) { setWorktrees([]); setWtErr(true) } })
    }
    load()
    const t = setInterval(() => { load(); setTick((x) => x + 1) }, 15000)
    return () => { alive = false; clearInterval(t) }
  }, [rid, user])

  useEffect(() => { probePush().then(setProbe) }, [])
  useEffect(() => {
    const up = () => setOnline(true)
    const down = () => setOnline(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down) }
  }, [])

  const room = sessions.find((s) => s.id === rid) ?? null
  const cloudAgents = pool.filter((a) => a.channel !== 'cli')
  const cliAgents = pool.filter((a) => a.channel === 'cli')
  const linkNodes = links?.agents ?? []
  const jobs = links?.jobs ?? []
  const leases = jobs.filter((j) => j.status === 'queued' || j.status === 'claimed')
  const owners = useMemo(() => {
    const m = new Map<string, { name: string; nodes: typeof linkNodes }>()
    for (const n of linkNodes) {
      const cur = m.get(n.owner_id) ?? { name: n.owner_name, nodes: [] }
      cur.nodes.push(n)
      m.set(n.owner_id, cur)
    }
    return [...m.entries()]
  }, [linkNodes])

  const queue = worktrees.filter((w) => w.status === 'review' || w.status === 'coding' || w.status === 'idle')
  const ready = queue.filter((w) => w.status === 'review' && w.conflict_status === 'clean')
  const blocked = queue.filter((w) => w.conflict_status === 'conflict')
  const n = ready.length
  const bisectRounds = n <= 1 ? n : 1 + Math.ceil(Math.log2(n))
  const outbox = rid && user ? getOutboxForSession(rid, user.id) : []
  const pendingOutbox = outbox.filter((o) => o.status !== 'sent')

  async function askPermission() {
    if (typeof Notification === 'undefined') return
    await Notification.requestPermission()
    setProbe(await probePush())
  }

  const healthOf = (h: PoolAgent['health']) => HEALTH[h] ?? HEALTH.unknown

  return (
    <section className="view">
      <div className="page amap">
        <div className="page-head">
          <div>
            <h1>Agent 地图</h1>
            <p>团队的设备节点、Agent 能力卡、任务租约与合并队列一览；以及 2.2 架构演进路线。</p>
          </div>
          <label className="amap-room">
            <span className="faint">房间</span>
            <select className="select sm" value={rid} onChange={(e) => setRid(e.target.value)} aria-label="选择房间">
              {!sessions.length && <option value="">还没有合作房间</option>}
              {sessions.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
            </select>
          </label>
        </div>

        <div className="seg amap-tabs" role="tablist">
          {([['map', 'Agent 地图'], ['queue', '合并队列'], ['sync', '同步状态'], ['roadmap', '2.2 路线图']] as [Tab, string][]).map(([k, l]) => (
            <button key={k} role="tab" aria-selected={tab === k} aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</button>
          ))}
        </div>

        {tab === 'map' && (
          <>
            <div className="amap-stats">
              <Stat label="Agent（池）" value={pool.length} sub={`我的 ${pool.filter((a) => a.mine).length} · 共享 ${pool.filter((a) => !a.mine).length}`} />
              <Stat label="设备节点" value={1 + linkNodes.length} sub={`在线 ${1 + linkNodes.filter((x) => x.online).length}`} />
              <Stat label="活动租约" value={leases.filter((j) => j.status === 'claimed').length} sub={`待领取 ${leases.filter((j) => j.status === 'queued').length}`} />
              <Stat label="协作中房间" value={sessions.filter((s) => s.busy).length} sub={`共 ${sessions.length} 个`} />
            </div>

            <div className="amap-topo">
              {/* 云端主节点 */}
              <article className="card amap-node hub">
                <header>
                  <span className="amap-node-ic"><Icon name="cloud" size={16} /></span>
                  <div className="grow">
                    <b>云端主节点</b>
                    <small className="faint">后端 · 调度 / 合并验证 / 模型代理</small>
                  </div>
                  <span className="amap-pill ok">在线</span>
                </header>
                <div className="amap-cards">
                  {cloudAgents.map((a) => (
                    <div key={a.id} className="amap-agent">
                      <Avatar name={a.name} short={a.short} color={a.color} kind="ai" />
                      <div className="grow" style={{ minWidth: 0 }}>
                        <b className="ellipsis">{a.name}</b>
                        <small className="faint ellipsis mono">{a.model}</small>
                        <small className="faint ellipsis">{a.role || '通用'} · {a.mine ? '我' : a.owner_name}{a.shared ? ' · 已共享' : ''}</small>
                      </div>
                      <span className={`amap-pill ${healthOf(a.health).tone}`}>{healthOf(a.health).label}</span>
                    </div>
                  ))}
                  {!cloudAgents.length && <p className="faint amap-empty">还没有 API Agent，<button className="linkish" onClick={() => nav('/agents')}>去添加</button></p>}
                </div>
              </article>

              {/* 成员设备节点 */}
              {owners.map(([oid, o]) => (
                <article key={oid} className="card amap-node">
                  <header>
                    <span className="amap-node-ic"><Icon name="device" size={16} /></span>
                    <div className="grow">
                      <b>{o.name} 的设备</b>
                      <small className="faint">成员执行节点 · 心跳 {HEARTBEAT}s · 租约 {LEASE_TTL}s</small>
                    </div>
                  </header>
                  <div className="amap-cards">
                    {o.nodes.map((nd) => {
                      const running = jobs.filter((j) => j.agent_id === nd.id && j.status === 'claimed').length
                      return (
                        <div key={nd.id} className={`amap-agent ${nd.online ? '' : 'off'}`}>
                          <span className={`amap-hb ${nd.online ? 'on' : ''}`} aria-hidden />
                          <div className="grow" style={{ minWidth: 0 }}>
                            <b className="ellipsis">{nd.name}</b>
                            <small className="faint">{nd.online ? '心跳正常' : '心跳超时 · 离线'}{running ? ` · 持有 ${running} 个租约` : ''}</small>
                          </div>
                          <span className={`amap-pill ${nd.online ? 'ok' : 'mute'}`}>{nd.online ? '在线' : '离线'}</span>
                        </div>
                      )
                    })}
                  </div>
                </article>
              ))}

              {cliAgents.length > 0 && (
                <article className="card amap-node">
                  <header>
                    <span className="amap-node-ic"><Icon name="terminal" size={16} /></span>
                    <div className="grow">
                      <b>联通节点 Agent</b>
                      <small className="faint">本机 CLI 通道（Agent 池登记）</small>
                    </div>
                  </header>
                  <div className="amap-cards">
                    {cliAgents.map((a) => (
                      <div key={a.id} className="amap-agent">
                        <Avatar name={a.name} short={a.short} color={a.color} kind="ai" />
                        <div className="grow" style={{ minWidth: 0 }}>
                          <b className="ellipsis">{a.name}</b>
                          <small className="faint ellipsis">{a.model} · {a.mine ? '我' : a.owner_name}</small>
                        </div>
                        <span className={`amap-pill ${healthOf(a.health).tone}`}>{healthOf(a.health).label}</span>
                      </div>
                    ))}
                  </div>
                </article>
              )}

              {!owners.length && (
                <article className="card amap-node ghost">
                  <header>
                    <span className="amap-node-ic"><Icon name="link" size={16} /></span>
                    <div className="grow">
                      <b>成员设备（未联通）</b>
                      <small className="faint">{linksErr ? '当前后端未开放房间联通接口' : '在工作台右栏「联通」中配对本机 Agent 后，这里会自动出现'}</small>
                    </div>
                  </header>
                </article>
              )}
            </div>

            <h3 className="amap-h">任务租约与心跳 {room ? <small className="faint">· {room.title}</small> : null}</h3>
            <div className="card amap-table">
              <div className="amap-tr head"><span>任务</span><span>节点</span><span>状态</span><span>租约 / 心跳</span><span>更新</span></div>
              {jobs.slice(0, 12).map((j) => {
                const node = linkNodes.find((x) => x.id === j.agent_id)
                const lease = j.status === 'claimed'
                  ? (node?.online ? `持有中 · TTL ${LEASE_TTL}s` : '心跳丢失 · 待回收改派')
                  : j.status === 'queued' ? '等待领取' : '已释放'
                return (
                  <div key={j.id} className="amap-tr">
                    <span className="ellipsis" title={j.prompt}>{j.prompt || '（无描述）'}</span>
                    <span className="ellipsis">{j.agent_name ?? node?.name ?? '—'}</span>
                    <span><span className={`amap-pill ${j.status === 'completed' ? 'ok' : j.status === 'claimed' ? 'info' : j.status === 'queued' ? 'warn' : 'mute'}`}>{JOB_LABEL[j.status]}</span></span>
                    <span className="faint">{lease}</span>
                    <span className="faint">{timeAgo(j.updated_at)}</span>
                  </div>
                )
              })}
              {!jobs.length && <p className="faint amap-empty">这个房间还没有派给设备节点的任务。fencing token 与自动改派随 2.2 租约协议上线。</p>}
            </div>
          </>
        )}

        {tab === 'queue' && (
          <>
            <div className="amap-stats">
              <Stat label="可组批" value={n} sub="审阅中 · 无冲突" />
              <Stat label="预计测试次数" value={n ? `1 / ≤${bisectRounds}` : '0'} sub={n ? `全过 1 次；1 个坏提交最多 ${bisectRounds} 次` : '—'} />
              <Stat label="逐个验证需" value={n} sub="2.1 当前方式" />
              <Stat label="冲突剔除" value={blocked.length} sub="先解决冲突再入队" />
            </div>
            {room && !room.server_repo_configured && (
              <p className="card amap-note"><Icon name="warn" size={14} /> 当前房间未配置服务器端仓库，合并为「手工登记」；配置仓库与测试命令后才能真实验证与组批。</p>
            )}
            <div className="card amap-table">
              <div className="amap-tr head q"><span>分支</span><span>Agent / 成员</span><span>阶段</span><span>测试</span><span>批次计划</span></div>
              {queue.map((w) => {
                const idx = ready.findIndex((r) => r.id === w.id)
                const plan = w.conflict_status === 'conflict' ? '冲突 · 剔除'
                  : idx >= 0 ? `批次 #1 · 第 ${idx + 1} 位${n > 1 ? `（二分：${idx < Math.ceil(n / 2) ? '左' : '右'}半）` : ''}`
                    : '尚未进入审阅'
                return (
                  <div key={w.id} className="amap-tr q">
                    <span className="ellipsis mono" title={w.worktree_branch}>{w.worktree_branch}</span>
                    <span className="ellipsis">{w.agent_name} · {w.owner_name}</span>
                    <span>{WT_LABEL[w.status] ?? w.status}</span>
                    <span><span className={`amap-pill ${w.ci_status === 'passed' ? 'ok' : w.ci_status === 'failed' ? 'bad' : w.ci_status === 'running' ? 'info' : 'mute'}`}>{CI_LABEL[w.ci_status]}</span></span>
                    <span className="faint">{plan}</span>
                  </div>
                )
              })}
              {!queue.length && <p className="faint amap-empty">{wtErr ? '无法读取该房间的工作树。' : '队列为空：没有进行中或待审阅的工作树。'}</p>}
            </div>
            <p className="faint amap-foot">批量与二分由 2.2 后端执行（merge_verify.py 扩展 build_batch_candidate / verify_batch / bisect_batch）；当前页面只做只读预览，审批与合并仍在工作台和审阅页完成。</p>
          </>
        )}

        {tab === 'sync' && (
          <div className="amap-sync">
            <article className="card amap-panel">
              <h3><Icon name="bell" size={15} /> Web Push 浏览器能力</h3>
              <Row k="Service Worker" v={probe ? (probe.sw ? (probe.swRegistered ? '已注册' : '支持 · 未注册（开发模式不注册）') : '不支持') : '检测中…'} tone={probe?.swRegistered ? 'ok' : 'mute'} />
              <Row k="Push API" v={probe ? (probe.push ? '支持' : '不支持') : '…'} tone={probe?.push ? 'ok' : 'warn'} />
              <Row k="通知权限" v={probe ? PERM_LABEL[probe.notification] : '…'} tone={probe?.notification === 'granted' ? 'ok' : probe?.notification === 'denied' ? 'bad' : 'mute'} />
              <Row k="安装形态" v={probe ? (probe.standalone ? '已安装（独立窗口）' : '浏览器标签页') : '…'} tone={probe?.standalone ? 'ok' : 'mute'} />
              <Row k="推送订阅" v={probe?.subscribed ? '已订阅' : '占位 · 等待 2.2 VAPID 接口'} tone={probe?.subscribed ? 'ok' : 'mute'} />
              <p className="faint amap-tip">iPhone / iPad 需 iOS 16.4+ 且先「添加到主屏幕」才能接收网页推送。推送内容只含类型与编号，不含消息正文。</p>
              {probe?.notification === 'default' && <button className="btn sm" onClick={askPermission}>允许通知（仅授权，不订阅）</button>}
            </article>

            <article className="card amap-panel">
              <h3><Icon name="retry" size={15} /> 断线事件补拉</h3>
              <Row k="网络" v={online ? '在线' : '离线'} tone={online ? 'ok' : 'bad'} />
              <Row k="补拉协议" v="2.1：重连发送完整快照 → 2.2：?after_seq= 按序补发" tone="mute" />
              <Row k="当前游标" v={room ? 'after_seq 未启用（快照恢复）' : '—'} tone="mute" />
              <Row k="离线发件箱" v={room ? `${pendingOutbox.length} 条待发${outbox.length ? ` / 共 ${outbox.length}` : ''}` : '—'} tone={pendingOutbox.length ? 'warn' : 'ok'} />
              <p className="faint amap-tip">重连顺序：先按 seq 补拉错过的事件，再补发发件箱；服务器按 client_id 去重，同一条消息只出现一次。</p>
            </article>

            <article className="card amap-panel">
              <h3><Icon name="cloud" size={15} /> 多实例模式</h3>
              <Row k="协调器" v={USE_MOCK ? '演示数据' : '单实例 · 进程内内存（2.1 默认）'} tone="ok" />
              <Row k="在线状态" v="本实例 WebSocket 连接集合" tone="mute" />
              <Row k="登录限速" v="进程内渐进退避（账号 + IP，15 分钟窗口）" tone="mute" />
              <Row k="跨实例广播" v="未启用 · 配置 POLYLOGUE_REDIS_URL 后自动开启" tone="mute" />
              <p className="faint amap-tip">未配置 Redis 时保持零依赖；Redis 故障会自动熔断回内存模式，限速不会因此放行。房间数据每 15 秒自动刷新{tick ? `（已刷新 ${tick} 次）` : ''}。</p>
            </article>
          </div>
        )}

        {tab === 'roadmap' && (
          <div className="amap-roadmap">
            {ROADMAP.map((m) => (
              <article key={m.key} className="card amap-rm">
                <header>
                  <span className="amap-node-ic"><Icon name={m.icon} size={16} /></span>
                  <div className="grow">
                    <small className="faint">{m.no}</small>
                    <b>{m.title}</b>
                  </div>
                </header>
                <p className="amap-goal">{m.goal}</p>
                <ul>{m.tech.map((t) => <li key={t}>{t}</li>)}</ul>
                <div className="amap-phases">
                  {m.phases.map((p) => <span key={p} className="badge">{p}</span>)}
                </div>
              </article>
            ))}
            <p className="faint amap-foot">完整工程规划见仓库 docs/roadmap-v2.2.md（数据模型、协议、排期与验收标准，约 6 周 / 两人）。</p>
          </div>
        )}
      </div>
    </section>
  )
}

const JOB_LABEL: Record<string, string> = { queued: '排队', claimed: '执行中', completed: '完成', rejected: '已拒绝', failed: '失败', cancelled: '已取消' }
const WT_LABEL: Record<string, string> = { coding: '编码中', review: '待审阅', idle: '空闲', merged: '已合并', rejected: '已驳回' }
const CI_LABEL: Record<WorktreeItem['ci_status'], string> = { none: '未测试', running: '测试中', passed: '通过', failed: '失败' }
const PERM_LABEL: Record<PushProbe['notification'], string> = { granted: '已允许', denied: '已拒绝', default: '未询问', unsupported: '不支持' }

function Stat({ label, value, sub }: { label: string; value: number | string; sub: string }) {
  return (
    <div className="card amap-stat">
      <small className="faint">{label}</small>
      <b>{value}</b>
      <small className="faint ellipsis">{sub}</small>
    </div>
  )
}

function Row({ k, v, tone }: { k: string; v: string; tone: 'ok' | 'warn' | 'bad' | 'mute' }) {
  return (
    <div className="amap-row">
      <span className="faint">{k}</span>
      <span className={`amap-pill ${tone}`}>{v}</span>
    </div>
  )
}
