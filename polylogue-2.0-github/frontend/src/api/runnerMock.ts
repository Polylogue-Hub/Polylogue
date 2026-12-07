import type { httpRunner } from './runner'
import type { AgentRun, AgentRunEvent, Runner } from './types'
import { MOCK_ME, emitMockRunner } from './workspaceMock'

const devices: Runner[] = []
const runs = new Map<string, AgentRun>()
const histories = new Map<string, AgentRunEvent[]>()
const DEMO_REMOTE = 'github.com/demo/demo'
function device(name: string): Runner {
  return { id: crypto.randomUUID(), name, owner_id: MOCK_ME.id, online: true, revoked_at: null,
    drivers: [{ name: 'mock', version: '1', available: true }],
    workspaces: [{ id: 'ws_000000000001', name: 'Demo', default_branch: 'main', remote: { name: 'origin', id: DEMO_REMOTE } },
      { id: 'ws_000000000002', name: '另一个仓库', default_branch: 'main', remote: { name: 'origin', id: 'github.com/demo/other' } }] }
}
devices.push(device('演示设备'))

function record(run: AgentRun, type: string, payload: Partial<AgentRunEvent> = {}) {
  const event = { ...payload, seq: ++run.last_seq, type, at: new Date().toISOString() }
  histories.get(run.id)!.push(event)
  emitMockRunner(run.session_id, { type: 'agent_run_event', agent_run_id: run.id, event })
  emitMockRunner(run.session_id, { type: 'agent_run', agent_run: { ...run } })
}

function find(rid: string, id: string) {
  const run = runs.get(id)
  if (!run || run.session_id !== rid) throw new Error('找不到运行')
  return run
}

export const runnerMock: typeof httpRunner = {
  devices: async () => structuredClone(devices),
  register: async name => {
    const runner = device(name)
    devices.push(runner)
    return { runner, token: runner.id + '.demo-token' }
  },
  revoke: async id => {
    const runner = devices.find(x => x.id === id)!
    runner.online = false
    runner.revoked_at = new Date().toISOString()
    for (const run of runs.values()) {
      if (run.runner_id === id && ['queued', 'running', 'claimed'].includes(run.status)) {
        run.status = 'failed'
        run.error = { code: 'runner_revoked', message: '设备已撤销' }
        record(run, 'run.terminal', { status: run.status })
      }
    }
  },
  list: async rid => structuredClone([...runs.values()].filter(r => r.session_id === rid).reverse()),
  detail: async (rid, id) => structuredClone(find(rid, id)),
  events: async (rid, id, after) => {
    const r = find(rid, id)
    return { events: histories.get(id)!.filter(e => e.seq > after), status: r.status, last_seq: r.last_seq }
  },
  create: async (rid, input) => {
    const runner = devices.find(d => d.id === input.runner_id && d.online)
    if (!runner) throw new Error('设备离线')
    const id = crypto.randomUUID()
    const previous = input.continue_from ? find(rid, input.continue_from) : undefined
    const space = runner.workspaces.find(w => w.id === input.workspace_id)
    if (previous && !previous.handoff) throw new Error('这次运行还没有推送，不能接手')
    if (previous && space?.remote?.id !== previous.remote_id) throw new Error('工作区不是同一个仓库的克隆')
    const run: AgentRun = { id, session_id: rid, created_by: MOCK_ME.id, created_at: new Date().toISOString(),
      runner_id: runner.id, runner_name: runner.name, workspace_name: space?.name || 'Demo', driver: input.driver, prompt: input.prompt,
      work_branch: previous?.work_branch || 'polylogue/arun/' + id.slice(-8), base_ref: previous?.base_ref || input.base_ref || 'main',
      task_id: previous?.task_id || id, continue_from: previous?.id || null, remote_id: space?.remote?.id || null, handoff: null,
      status: 'queued', cancel_requested_at: null, result: null,
      error: null, events_truncated: false, last_seq: 0 }
    runs.set(id, run)
    histories.set(id, [])
    record(run, 'run.queued')
    setTimeout(() => {
      if (run.status !== 'queued') return
      run.status = 'running'
      record(run, 'run.started')
      const item = { id: 'demo', kind: 'agent_message', title: 'Mock', status: 'in_progress' }
      record(run, 'item.started', { item })
      emitMockRunner(rid, { type: 'agent_run_delta', agent_run_id: id, item_id: item.id, channel: 'text', text: input.prompt })
      setTimeout(() => {
        if (run.status !== 'running') return
        record(run, 'item.completed', { item: { ...item, status: 'completed', text: input.prompt } })
        run.status = 'succeeded'
        const number = String([...runs.values()].filter(r => r.task_id === run.task_id && r.handoff).length + 1).padStart(2, '0')
        const path = 'handoff/' + run.work_branch.slice(-8) + '/' + number + '.md'
        run.result = { base_sha: 'demo', head_sha: 'demo', work_branch: run.work_branch, no_changes: false,
          commits: 1, files_changed: 1, additions: 30, deletions: 0, diff_preview: '', final_message: input.prompt,
          pushed: true, remote: 'origin', handoff_path: path }
        run.handoff = { path, pull_command: ['git fetch origin ' + run.work_branch, 'git switch ' + run.work_branch, 'git merge --ff-only FETCH_HEAD'].join('\n'),
          compare_url: 'https://' + run.remote_id + '/compare/' + run.base_ref + '...' + run.work_branch + '?expand=1' }
        record(run, 'run.terminal', { status: run.status })
      }, 1200)
    }, 600)
    return { ...run }
  },
  cancel: async (rid, id) => {
    const run = find(rid, id)
    if (!['queued', 'claimed', 'running'].includes(run.status)) throw new Error('运行已结束')
    run.status = 'cancelled'
    record(run, 'run.terminal', { status: run.status })
    return { ...run }
  },
}
