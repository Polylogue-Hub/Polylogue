import { Fragment, useEffect, useState } from 'react'
import type { Post, PostFlow, Session, SessionAgent, SessionFile, Task, TaskStatus } from '../api'
import { fmtDateTime, yuan } from '../labels'
import { Avatar } from './Avatar'
import { FileIcon } from './Files'
import { Icon } from './Icon'
import { HumanText, MarkdownText } from './RichText'

/** 帖子上的协作方式标签，旧模式的帖子照常显示 */
export const FLOW_NAME: Record<PostFlow, string> = { direct: '自由协作', round: '圆桌讨论', pipe: '流水线', cross: '交叉验证', debate: '辩论' }

export const TASK_STATUS: Record<TaskStatus, { label: string; tone: 'run' | 'ok' | 'bad' | 'mute' | 'wait' }> = {
  waiting: { label: '等待中', tone: 'wait' },
  queued: { label: '排队中', tone: 'wait' },
  running: { label: '执行中', tone: 'run' },
  done: { label: '已完成', tone: 'ok' },
  failed: { label: '失败', tone: 'bad' },
  cancelled: { label: '已取消', tone: 'mute' },
}

const ERR_HINT: Record<string, string> = {
  invalid_key: '打开这个 Agent 的设置更换密钥，再点重试。',
  quota: '到服务商后台充值或换一个 Agent 接手。',
  rate_limited: '稍等一会儿再点重试。',
  model_unavailable: '在 Agent 设置里换一个可用的模型 ID。',
  network: '检查网络或 API 地址后重试。',
  unsupported_modality: '换一个能读取这种文件的 Agent。',
}

const clock = (iso: string) => fmtDateTime(iso)

function useTick(on: boolean) {
  const [, set] = useState(0)
  useEffect(() => {
    if (!on) return
    const t = setInterval(() => set((x) => x + 1), 1000)
    return () => clearInterval(t)
  }, [on])
}
const secs = (a: string, b?: string | null) => Math.max(0, Math.round(((b ? new Date(b).getTime() : Date.now()) - new Date(a).getTime()) / 1000))
const dur = (s: number) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${s % 60}s`)

export interface Lookup {
  agent(id: string): SessionAgent | undefined
  file(id: string): SessionFile | undefined
  task(id: string): Task | undefined
  person(id: string): { name: string; short: string; color: string; role?: 'owner' | 'admin' | 'member' } | undefined
}

interface CardProps {
  t: Task
  look: Lookup
  downstream: Task[]
  canAct: boolean
  onCancel(t: Task): void
  onRetry(t: Task): void
  onRelay(t: Task): void
  onJump(id: string): void
  onOpenFile(f: SessionFile): void
  onPinMemory?(t: Task): void
  onAgentSettings?(agentId: string): void
}

export function TaskCard({ t, look, downstream, canAct, onCancel, onRetry, onRelay, onJump, onOpenFile, onPinMemory, onAgentSettings }: CardProps) {
  const a = look.agent(t.agent_id)
  const st = TASK_STATUS[t.status]
  useTick(t.status === 'running')
  const [copied, setCopied] = useState(false)
  const name = a?.name ?? '已移除的 Agent'
  const color = a?.color ?? '#7c8cff'
  const ownerName = t.owner_name || a?.owner_name || '成员'
  const time = t.status === 'running' && t.started_at ? `已用 ${dur(secs(t.started_at))}`
    : t.finished_at && t.started_at ? `${clock(t.finished_at)} · 耗时 ${dur(secs(t.started_at, t.finished_at))}` : clock(t.created_at)
  const ups = t.depends_on.map((id) => look.task(id)).filter((x): x is Task => !!x)

  return (
    <article id={`task-${t.id}`} className={`task-card ${st.tone} ${t.status}`} style={{ ['--seat' as string]: color }} aria-label={`${name}：${st.label}`}>
      <header>
        <Avatar name={name} short={a?.short ?? '?'} color={color} kind="ai" size="sm" />
        <b>{name}</b>
        {t.stage && <span className="badge b-pri">{t.stage}</span>}
        <span className="faint owner-billing">{ownerName} 的节点 · 扣 {ownerName} 额度</span>
        <span className={`tstatus ${st.tone}`}>
          {st.tone === 'run' ? <span className="run-spin" /> : <i />}
          {st.label}{t.attempt > 1 ? ` · 第 ${t.attempt} 次` : ''}
        </span>
      </header>

      {ups.length > 0 && (
        <div className="deleg-line">
          <Icon name="relay" size={12} />
          <span>@委托接力自</span>
          {ups.map((u) => (
            <button key={u.id} className="ref-chip" onClick={() => onJump(u.id)}>
              {look.agent(u.agent_id)?.name ?? 'Agent'}
            </button>
          ))}
        </div>
      )}

      {(t.input_files.length > 0 || t.skipped_files.length > 0) && (
        <div className="task-files">
          {t.input_files.map((id) => {
            const f = look.file(id)
            return f && (
              <button key={id} className="att-chip mini" onClick={() => onOpenFile(f)} title="交给它的附件">
                <FileIcon f={f} size={13} />{f.name}
              </button>
            )
          })}
          {t.skipped_files.map((s) => (
            <span key={s.file_id} className="att-chip mini skipped" title={s.reason}>
              <Icon name="x" size={11} />{s.reason}
            </span>
          ))}
        </div>
      )}

      <div className="task-body">
        {t.status === 'waiting' || t.status === 'queued' ? (
          <p className="task-note"><Icon name={t.status === 'queued' ? 'more' : 'relay'} size={14} />{t.note ?? (t.status === 'queued' ? '排队中' : '等待上游完成')}</p>
        ) : t.status === 'failed' && t.error ? (
          <div className="task-error">
            <b>{t.error.message}</b>
            {ERR_HINT[t.error.code] && <span>{ERR_HINT[t.error.code]}</span>}
            <span className="faint">同一条消息里其他 Agent 的执行不受影响。</span>
          </div>
        ) : null}
        {t.content && <MarkdownText text={t.content} />}
        {t.status === 'running' && !t.content && <p className="task-note"><span className="run-spin" />正在读取上下文与代码文件…</p>}
        {t.status === 'running' && t.content && <span className="caret" />}
        {t.status === 'cancelled' && <p className="task-note">{t.note ?? '已取消'}</p>}
      </div>

      <footer>
        <span className="faint num mono">{time}{t.cost_cny != null ? ` · ${yuan(t.cost_cny, 4)}` : ''}</span>
        {downstream.length > 0 && (
          <span className="downstream">
            已委托给 {downstream.map((d) => <button key={d.id} className="ref-chip" onClick={() => onJump(d.id)}>{look.agent(d.agent_id)?.name ?? 'Agent'}</button>)}
          </span>
        )}
        <span className="task-acts">
          {canAct && (t.status === 'running' || t.status === 'queued' || t.status === 'waiting') && (
            <button className="btn btn-quiet sm" onClick={() => onCancel(t)}><Icon name="stop" size={11} />取消</button>
          )}
          {canAct && (t.status === 'failed' || t.status === 'cancelled') && (
            <button className="btn btn-quiet sm" onClick={() => onRetry(t)}><Icon name="retry" size={11} />重试</button>
          )}
          {t.status === 'failed' && t.error && ['invalid_key', 'model_unavailable'].includes(t.error.code) && a?.mine && onAgentSettings && (
            <button className="btn btn-quiet sm" onClick={() => onAgentSettings(t.agent_id)}><Icon name="key" size={11} />Agent 设置</button>
          )}
          {t.status === 'done' && (
            <>
              {onPinMemory && (
                <button className="btn btn-quiet sm" onClick={() => onPinMemory(t)} title="将关键结论写入房间共享记忆">
                  <Icon name="pin" size={11} />记入共享记忆
                </button>
              )}
              <button className="btn btn-quiet sm" onClick={() => { navigator.clipboard?.writeText(t.content).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }, () => {}) }}>
                <Icon name="copy" size={11} />{copied ? '已复制' : '复制'}
              </button>
              <button className="btn btn-pri sm" onClick={() => onRelay(t)} title="把结果和附件接力给下一个 Agent">
                <Icon name="relay" size={11} />接力给…
              </button>
            </>
          )}
        </span>
      </footer>
    </article>
  )
}

interface ThreadProps extends Omit<CardProps, 't' | 'downstream' | 'canAct'> {
  post: Post
  tasks: Task[]
  dependentTasks: ReadonlyMap<string, Task[]>
  session: Session
  myId: string
}

export function Thread({ post, tasks, dependentTasks, session, myId, look, ...rest }: ThreadProps) {
  const who = look.person(post.author_id)
  const src = post.handoff_task_id ? look.task(post.handoff_task_id) : undefined
  const steps = [...new Set(tasks.map((t) => t.step))].sort((a, b) => a - b)
  const done = tasks.filter((t) => t.status === 'done').length
  const failed = tasks.filter((t) => t.status === 'failed').length
  const active = tasks.filter((t) => ['running', 'queued', 'waiting'].includes(t.status)).length
  const canAct = post.author_id === myId || session.owner_id === myId
  const sideBySide = post.flow === 'direct' || post.flow === 'cross'

  return (
    <section className="thread" id={`post-${post.id}`}>
      <div className="post">
        {who && <Avatar name={who.name} short={who.short} color={who.color} kind="human" />}
        <div className="post-body">
          <div className="post-meta">
            <b>{post.author_id === myId ? `${who?.name ?? '我'}（我）` : who?.name}</b>
            {who?.role === 'owner' && <span className="badge" style={{ fontSize: 10 }}>房主</span>}
            <span className="faint mono" style={{ fontSize: 11 }}>{clock(post.created_at)}</span>
            <span className="to">
              {post.flow !== 'direct' && <span className="badge b-pri">{FLOW_NAME[post.flow]}</span>}
              {post.agent_ids.length ? (
                <>
                  {post.agent_ids.map((id, i) => (
                    <Fragment key={id}>
                      {i > 0 && <span className="faint">{post.flow === 'pipe' ? ' → ' : ' · '}</span>}
                      <span className="to-agent" style={{ ['--seat' as string]: look.agent(id)?.color }}>
                        @{look.agent(id)?.name ?? '已移除'}
                      </span>
                    </Fragment>
                  ))}
                </>
              ) : <span className="faint">团队讨论</span>}
            </span>
          </div>

          {src && (
            <button className="relay-quote" onClick={() => rest.onJump(src.id)}>
              <span><Icon name="relay" size={12} />接力自 <b>{look.agent(src.agent_id)?.name}</b> 的输出</span>
              <em>{src.content.replace(/[#*>`|-]/g, ' ').slice(0, 90)}…</em>
            </button>
          )}

          {post.content && (
            <div className="post-text">
              <HumanText text={post.content} seats={[
                ...session.agents.map((a) => ({ name: a.name })),
                ...session.members.map((m) => ({ name: m.name })),
              ]} />
            </div>
          )}

          {post.attachments.length > 0 && (
            <div className="post-atts">
              {post.attachments.map((r) => {
                const f = look.file(r.file_id)
                return (
                  <button key={r.file_id} className="att-chip" onClick={() => f && rest.onOpenFile(f)} disabled={!f}>
                    {f ? <FileIcon f={f} size={15} /> : <Icon name="file" size={13} />}
                    <span className="att-name">{f?.name ?? '文件已删除'}</span>
                    <span className="att-to">→ {r.agent_ids.map((id) => look.agent(id)?.name ?? '?').join('、')}</span>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {steps.map((s) => {
        const group = tasks.filter((t) => t.step === s)
        return (
          <div key={s} className={`task-group ${sideBySide && group.length > 1 ? 'grid' : ''}`}>
            {group.map((t) => (
              <TaskCard
                key={t.id}
                t={t}
                look={look}
                canAct={canAct}
                downstream={dependentTasks.get(t.id) ?? []}
                {...rest}
              />
            ))}
          </div>
        )
      })}

      {tasks.length > 1 && failed > 0 && (
        <p className="partial-note">
          <Icon name="warn" size={13} />{done} 个完成，{failed} 个失败{active ? `，${active} 个进行中` : ''}。已完成的结果可以继续复制和接力。
        </p>
      )}
    </section>
  )
}
