import { useState } from 'react'
import { runnerApi, type AgentRun } from '../api'

export const runStatus: Record<AgentRun['status'], string> = {
  queued: '排队中', claimed: '已领取', running: '运行中', succeeded: '已完成', failed: '失败', cancelled: '已取消',
}

export function runInProgress(run: AgentRun) {
  return run.status === 'queued' || run.status === 'claimed' || run.status === 'running'
}

export function unpublishedReason(run: AgentRun) {
  if (run.policy.mode === 'read_only') return '只读运行，无提交。'
  if (run.error?.code === 'push_failed') return '推送失败，提交留在发起人电脑的任务分支上。'
  if (run.status !== 'succeeded') return '运行未完成，任务未推送。已有改动保留在发起人电脑的任务分支上。'
  return '工作区没有远端，或 Runner 版本较旧。'
}

export function RunCard({ run, userId, ownerId, onOpen, onContinue, onUpdate }: {
  run: AgentRun
  userId: string
  ownerId: string
  onOpen(): void
  onContinue(): void
  onUpdate(run: AgentRun): void
}) {
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [steering, setSteering] = useState(false)
  const [steerOpen, setSteerOpen] = useState(false)
  const [steerText, setSteerText] = useState('')
  const { handoff, result } = run
  const active = runInProgress(run)
  const running = run.status === 'claimed' || run.status === 'running'
  const overlaps = run.file_overlaps ?? []
  const final = result?.final_message
  const long = Boolean(final && (final.length > 500 || final.split('\n').length > 6))

  async function copy(command: string) {
    setError('')
    try { await navigator.clipboard.writeText(command); setCopied(true) }
    catch { setError('复制失败，请选中命令手动复制。') }
  }

  async function cancel() {
    setCancelling(true)
    setError('')
    try { onUpdate(await runnerApi.cancel(run.session_id, run.id)) }
    catch (err) { setError((err as Error).message) }
    finally { setCancelling(false) }
  }

  async function sendSteer() {
    const msg = steerText.trim()
    if (!msg) return
    setSteering(true)
    setError('')
    try {
      const res = await runnerApi.steer(run.session_id, run.id, msg)
      onUpdate(res.agent_run)
      setSteerText('')
      setSteerOpen(false)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSteering(false)
    }
  }

  return <article className="wt-card col gap2 runner-run-card">
    <header className="row wrap gap2">
      <b>{run.created_by_name}</b>
      <span>{run.agent_name ? '@' + run.agent_name : '直接下发'}</span>
      <span className="badge">{runStatus[run.status]}</span>
      <span className="faint">任务 <code>{run.work_branch.split('/').at(-1)}</code></span>
    </header>
    {run.borrowed_model && <small>模型：{run.borrowed_model.name ?? run.borrowed_model.model}（借用 {run.borrowed_model.owner_name ?? '未知成员'}）</small>}
    <p className="runner-run-text">{run.prompt}</p>
    {final && (long ? <details><summary>Agent 回复</summary><p className="runner-run-text">{final}</p></details>
      : <p className="runner-run-text">{final}</p>)}
    {result && <small>{result.commits} 次提交 · {result.files_changed} 个文件 · +{result.additions} / −{result.deletions}</small>}
    {run.error && <p className="runner-run-text" role="alert">{run.error.code} · {run.error.message}</p>}
    {overlaps.length > 0 && <p className="runner-run-text" role="status">
      ⚠ 活跃文件冲突提醒：{Array.from(new Set(overlaps.flatMap(o => o.paths))).join('、')} 同时被其他运行修改中
    </p>}
    {handoff ? <div className="col gap2">
      {handoff.path && <small>交接文档 <code>{handoff.path}</code></small>}
      <pre className="runner-run-command">{handoff.pull_command}</pre>
      <div className="row wrap gap2">
        <button type="button" className="btn sm" onClick={() => void copy(handoff.pull_command)}>
          {copied ? '已复制' : '复制拉取命令'}
        </button>
        {handoff.compare_url && <a className="btn sm" href={handoff.compare_url} target="_blank" rel="noreferrer">在 GitHub 上开 PR</a>}
        <button type="button" className="btn btn-pri sm" onClick={onContinue}>接着做</button>
      </div>
    </div> : !active && <small>{unpublishedReason(run)}</small>}
    <div className="row gap2">
      {running && (userId === ownerId || userId === run.created_by) && <button type="button" className="btn sm"
        onClick={() => setSteerOpen(v => !v)}>{steerOpen ? '收起插话' : '插话改方向'}</button>}
      {active && (userId === ownerId || userId === run.created_by) && <button type="button" className="btn sm"
        disabled={cancelling || Boolean(run.cancel_requested_at)} onClick={() => void cancel()}>
        {run.cancel_requested_at ? '正在取消' : '取消'}</button>}
      <button type="button" className="btn sm" onClick={onOpen}>查看过程</button>
    </div>
    {running && steerOpen && <div className="row gap2">
      <input type="text" className="grow" placeholder="给运行中的 Agent 补充指令或纠正方向…"
        value={steerText} onChange={e => setSteerText(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && !steering) void sendSteer() }} />
      <button type="button" className="btn btn-pri sm" disabled={steering || !steerText.trim()}
        onClick={() => void sendSteer()}>{steering ? '发送中' : '发送'}</button>
    </div>}
    {error && <p role="alert">{error}</p>}
  </article>
}
