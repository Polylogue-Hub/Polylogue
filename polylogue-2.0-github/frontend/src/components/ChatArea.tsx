import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ws, type Session, type SessionFile, type Task } from '../api'
import { v12 } from '../api/v12client'
import type { useOutbox } from '../state/outbox'
import { useSession } from '../state/session'
import { useToast } from '../state/toast'
import type { useBench } from '../state/workspace'
import { FileList, FilePreview } from './Files'
import { Icon } from './Icon'
import { Thread, type Lookup } from './Timeline'
import { WorkComposer } from './WorkComposer'

type Bench = ReturnType<typeof useBench>
type Outbox = ReturnType<typeof useOutbox>

/** Chat 区：成员之间说话、传文件，也可以 @ 房间里的模型 Agent 让它回话。不显示 Runner 的东西。 */
export function ChatArea({
  session: s, bench: b, myId, outbox, filesOpen, setFilesOpen, disabled, onAgentSettings,
}: {
  session: Session
  bench: Bench
  myId: string
  outbox: Outbox
  filesOpen: boolean
  setFilesOpen(open: boolean): void
  disabled: boolean
  onAgentSettings(agentId: string): void
}) {
  const { user } = useSession()
  const toast = useToast()
  const [attached, setAttached] = useState<string[]>([])
  const [preview, setPreview] = useState<string | null>(null)
  const [relay, setRelay] = useState<Task | null>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const stick = useRef(true)

  const onScroll = () => { const el = stageRef.current; if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140 }
  useLayoutEffect(() => { const el = stageRef.current; if (el && stick.current) el.scrollTop = el.scrollHeight }, [b.posts, b.tasks, outbox.items.length])

  const { taskById, tasksByPost, dependentTasks } = useMemo(() => {
    const taskById = new Map(b.tasks.map((task) => [task.id, task]))
    const tasksByPost = new Map<string, Task[]>()
    const dependentTasks = new Map<string, Task[]>()
    for (const task of b.tasks) {
      const entries = tasksByPost.get(task.post_id) ?? []
      entries.push(task)
      tasksByPost.set(task.post_id, entries)
      for (const dependency of task.depends_on) {
        if (taskById.get(dependency)?.post_id === task.post_id) continue
        const next = dependentTasks.get(dependency) ?? []
        next.push(task)
        dependentTasks.set(dependency, next)
      }
    }
    return { taskById, tasksByPost, dependentTasks }
  }, [b.tasks])

  const look: Lookup = useMemo(() => {
    const files = new Map(b.files.map((file) => [file.id, file]))
    return {
      agent: (aid) => s.agents.find((agent) => agent.agent_id === aid),
      file: (fid) => files.get(fid),
      task: (tid) => taskById.get(tid),
      person: (uid) => s.members.find((member) => member.user_id === uid) ?? (uid === user?.id && user ? user : undefined),
    }
  }, [s, b.files, taskById, user])

  const jump = useCallback((tid: string) => {
    const el = document.getElementById(`task-${tid}`)
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash')
  }, [])

  // 全部帖子都显示（不再按任务分支过滤），按时间排
  const posts = [...b.posts].sort((x, y) => Date.parse(x.created_at) - Date.parse(y.created_at))

  const pinMemoryFromTask = async (t: Task) => {
    const snippet = t.content.replace(/\s+/g, ' ').trim().slice(0, 220)
    if (!snippet) return
    try {
      await v12.addMemory(s.id, { content: snippet, kind: 'decision', scope: t.private ? 'user' : 'session', confirmed: true })
      toast(t.private ? '已写入个人记忆' : '已写入房间共享记忆')
    } catch (e) { toast((e as Error).message) }
  }
  const cancel = async (t: Task) => { try { await ws.cancelTask(s.id, t.id); toast('已取消') } catch (e) { toast((e as Error).message) } }
  const retry = async (t: Task) => { try { await ws.retryTask(s.id, t.id); toast(`${look.agent(t.agent_id)?.name} 重新开始`) } catch (e) { toast((e as Error).message) } }
  const openFile = (f: SessionFile) => setPreview(f.id)
  const pf = preview ? b.files.find((f) => f.id === preview) : null

  return (<>
    <div className={`wb-grid no-right ${filesOpen ? '' : 'no-left'}`}>
      {filesOpen && <div className="wb-scrim" onClick={() => setFilesOpen(false)} />}

      {/* 左栏：共享文件 */}
      {filesOpen && (
        <aside className="wb-left" aria-label="共享文件">
          <div className="wb-left-sec files-sec">
            <div className="dpane-head">
              <span className="sec-t" style={{ margin: 0 }}>共享文件 / 附件 ({b.files.length})</span>
              <button className="icon-btn xs show-m" aria-label="关闭面板" title="关闭面板" onClick={() => setFilesOpen(false)}><Icon name="x" size={13} /></button>
            </div>
            <FileList files={b.files} team myId={myId} selected={attached} onOpen={openFile}
              onToggle={(fid) => setAttached((current) => current.includes(fid) ? current.filter((x) => x !== fid) : [...current, fid])} />
          </div>
        </aside>
      )}

      {/* 中栏：帖子 + 离线发件箱气泡 + 发言框 */}
      <main className="wb-center">
        <div className="stage" ref={stageRef} onScroll={onScroll}>
          <div className="stage-inner wide">
            {!posts.length && !outbox.items.length ? (
              <div className="bench-empty">
                <h3>还没有消息</h3>
                <p>在这里和房间成员说话、传文件。<b>@ 房间里的模型 Agent</b> 可以让它直接回一段话；交给 Runner Agent 干活请到 Work。</p>
              </div>
            ) : (
              posts.map(post => (
                <Thread
                  key={post.id}
                  post={post}
                  tasks={tasksByPost.get(post.id) ?? []}
                  dependentTasks={dependentTasks}
                  session={s}
                  myId={myId}
                  look={look}
                  onCancel={cancel}
                  onRetry={retry}
                  onRelay={(t) => { setRelay(t); stick.current = true }}
                  onJump={jump}
                  onOpenFile={openFile}
                  onPinMemory={pinMemoryFromTask}
                  onAgentSettings={onAgentSettings}
                />
              ))
            )}

            {/* 离线发件箱气泡（sending / queued / sent / failed） */}
            {outbox.items.map((ob) => (
              <div key={ob.client_id} className={`outbox-bubble ${ob.status}`}>
                <div className="row wrap">
                  <b>{user?.name || '我'}</b>
                  <span className="sp" />
                  {ob.status === 'sending' && <span className="badge b-pri">发送中…</span>}
                  {ob.status === 'queued' && <span className="badge b-warn">待发送 · 已存入发件箱</span>}
                  {ob.status === 'sent' && <span className="badge b-ok">✓ 已发送</span>}
                  {ob.status === 'failed' && <span className="badge b-red">✕ 发送失败</span>}
                </div>
                <p style={{ marginTop: 4, whiteSpace: 'pre-wrap' }}>{ob.input.content}</p>
                {ob.status === 'failed' && (
                  <div className="row wrap" style={{ marginTop: 6 }}>
                    {ob.error && <span className="error-text">{ob.error}</span>}
                    <span className="sp" />
                    <button className="btn btn-quiet sm" onClick={() => outbox.remove(ob.client_id)}>删除</button>
                    <button className="btn btn-pri sm" onClick={() => outbox.retry(ob)}>重试发送</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        <WorkComposer
          sessionId={s.id}
          agents={s.agents}
          runnerAgents={[]}
          refreshRunnerAgents={async () => []}
          continuedRun={null}
          onClearContinuedRun={() => {}}
          onRun={() => {}}
          files={b.files}
          team
          disabled={disabled}
          budgetExceeded={s.budget_exceeded}
          autoReply={s.policy?.auto_reply}
          attached={attached}
          setAttached={setAttached}
          relay={relay}
          relayAgentName={relay ? look.agent(relay.agent_id)?.name : undefined}
          onClearRelay={() => setRelay(null)}
          onSent={() => { stick.current = true }}
        />
      </main>
    </div>

    {pf && (
      <FilePreview f={pf} sessionId={s.id} team mine={pf.uploader_id === myId} agents={s.agents}
        onClose={() => setPreview(null)} onAttach={(fid) => setAttached((current) => current.includes(fid) ? current : [...current, fid])} />
    )}
  </>)
}
