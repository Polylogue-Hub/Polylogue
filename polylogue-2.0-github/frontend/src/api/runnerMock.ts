import type { httpRunner } from './runner'
import type { AgentRun, AgentRunEvent, BorrowedModel, Runner, RunnerAgent, RunnerAgentInput, RunInput } from './types'
import { MOCK_ME, emitMockRunner, mockRunnerSession } from './workspaceMock'

const devices: Runner[] = []
const runs = new Map<string, AgentRun>()
const histories = new Map<string, AgentRunEvent[]>()
const agents = new Map<string, RunnerAgent>()
const requests = new Map<string, string>()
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

function agentView(agent: RunnerAgent): RunnerAgent {
  const runner = devices.find(d => d.id === agent.runner_id && !d.revoked_at)
  const workspace = runner?.workspaces.find(w => w.id === agent.workspace_id)
  return { ...agent, runner_name: runner?.name ?? null, workspace_name: workspace?.name ?? null,
    remote_id: workspace?.remote?.id ?? null, online: Boolean(runner?.online && workspace),
    borrow_model: borrowedModel(agent.session_id, agent.borrow_model_id) }
}

function borrowedModel(rid: string, id?: string | null): BorrowedModel | null {
  if (!id) return null
  const model = mockRunnerSession(rid).agents.find(agent => agent.agent_id === id)
  return { id, name: model?.name ?? null, model: model?.model ?? null, owner_id: model?.owner_id ?? null,
    owner_name: model?.owner_name ?? null }
}

function roomAgents(rid: string) {
  const session = mockRunnerSession(rid)
  return [...agents.values()].filter(a => a.session_id === rid && session.members.some(m => m.user_id === a.owner_id))
    .map(agentView)
}

function ownedAgent(rid: string, id: string) {
  const agent = agents.get(id)
  if (!agent || agent.session_id !== rid || agent.owner_id !== MOCK_ME.id) throw new Error('找不到 Runner Agent')
  return agent
}

function saveAgent(rid: string, input: RunnerAgentInput, existing?: RunnerAgent) {
  const runner = devices.find(d => d.id === input.runner_id && !d.revoked_at)
  if (!runner || !runner.workspaces.some(w => w.id === input.workspace_id) || !runner.drivers.some(d => d.name === input.driver)) {
    throw new Error('请选择已登记的设备、工作区和 Driver')
  }
  const role = input.role.trim()
  if (!/^[^\s@]{1,16}$/u.test(input.name) || !role || Array.from(role).length > 2000 || input.model === '') {
    throw new Error('请检查名称、分工说明和模型')
  }
  if (input.borrow_model_id) {
    const model = mockRunnerSession(rid).agents.find(agent => agent.agent_id === input.borrow_model_id)
    if (!model || model.state !== 'active') throw new Error('此房间中的模型不可借用')
    if (model.provider_id === 'anthropic') throw new Error('此模型不支持 Responses API')
  }
  const mine = roomAgents(rid).filter(a => a.owner_id === MOCK_ME.id)
  if (mine.some(a => a.name === input.name && a.id !== existing?.id)) throw new Error('已有同名 Runner Agent')
  if (!existing && mine.length >= 8) throw new Error('每位成员最多创建 8 个 Runner Agent')
  const now = new Date().toISOString()
  const agent = agentView({ ...input, id: existing?.id ?? 'ragent_' + crypto.randomUUID(), role,
    model: input.borrow_model_id ? null : input.model ?? null,
    session_id: rid, owner_id: MOCK_ME.id, owner_name: MOCK_ME.name, runner_name: null,
    workspace_name: null, remote_id: null, online: false, created_at: existing?.created_at ?? now, updated_at: now })
  agents.set(agent.id, agent)
  emitMockRunner(rid, { type: 'runner_agents', runner_agents: roomAgents(rid) })
  return agent
}

function requestKey(rid: string, clientId: string) {
  return JSON.stringify([rid, MOCK_ME.id, clientId])
}

function replay(rid: string, clientId?: string) {
  const id = clientId && requests.get(requestKey(rid, clientId))
  return id ? { ...find(rid, id) } : undefined
}

export const runnerMock: typeof httpRunner = {
  agents: async rid => roomAgents(rid),
  createAgent: async (rid, input) => saveAgent(rid, input),
  updateAgent: async (rid, id, input) => saveAgent(rid, input, ownedAgent(rid, id)),
  removeAgent: async (rid, id) => {
    agents.delete(ownedAgent(rid, id).id)
    emitMockRunner(rid, { type: 'runner_agents', runner_agents: roomAgents(rid) })
  },
  runAgent: async (rid, id, input) => {
    const session = mockRunnerSession(rid)
    if (session.phase === 'lobby') throw new Error('请等待房主开始协作')
    const prior = replay(rid, input.client_id)
    if (prior) return prior
    const agent = ownedAgent(rid, id)
    const { runner_id, workspace_id, driver, model } = agent
    return startRun(rid, { ...input, runner_id, workspace_id, driver, model: model ?? undefined,
      base_ref: session.base_branch ?? undefined }, agent)
  },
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
  create: async (rid, input) => startRun(rid, input),
  cancel: async (rid, id) => {
    const run = find(rid, id)
    if (!['queued', 'claimed', 'running'].includes(run.status)) throw new Error('运行已结束')
    run.status = 'cancelled'
    record(run, 'run.terminal', { status: run.status })
    return { ...run }
  },
  steer: async (rid, id, message) => {
    const run = find(rid, id)
    if (!['claimed', 'running'].includes(run.status)) throw new Error('只有运行中的任务可以插话')
    record(run, 'run.steer_requested', { message })
    return { steer_id: run.last_seq, agent_run: { ...run } }
  },
}

function startRun(rid: string, input: RunInput, agent?: RunnerAgent): AgentRun {
  const session = mockRunnerSession(rid)
  if (session.phase === 'lobby') throw new Error('请等待房主开始协作')
  const prior = replay(rid, input.client_id)
  if (prior) return prior
  const prompt = input.prompt.trim()
  if (!prompt || prompt.length > 15000) throw new Error('任务长度应为 1 到 15000 字')
  if ([...runs.values()].filter(run => run.session_id === rid && ['queued', 'claimed', 'running'].includes(run.status)).length >= 3) {
    throw new Error('房间已有三次活动运行')
  }
  const runner = devices.find(d => d.id === input.runner_id && d.online)
  if (!runner) throw new Error('设备离线')
  const id = crypto.randomUUID()
  const previous = input.continue_from ? find(rid, input.continue_from) : undefined
  const space = runner.workspaces.find(w => w.id === input.workspace_id)
  if (!space) throw new Error('找不到工作区')
  if (!runner.drivers.some(d => d.name === input.driver && d.available)) throw new Error('Driver 不可用')
  if (previous && (!previous.handoff || input.mode === 'read_only')) throw new Error('这次运行还没有推送，不能接手')
  if (previous && space?.remote?.id !== previous.remote_id) throw new Error('工作区不是同一个仓库的克隆')
  if (agent?.borrow_model_id && !session.agents.some(model =>
    model.agent_id === agent.borrow_model_id && model.state === 'active' && model.provider_id !== 'anthropic'
  )) throw new Error('此房间中的模型不可借用')
  const run: AgentRun = { id, session_id: rid, created_by: MOCK_ME.id, created_by_name: MOCK_ME.name, created_at: new Date().toISOString(),
    agent_id: agent?.id ?? null, agent_name: agent?.name ?? null, agent_role: agent?.role ?? null,
    borrowed_model: borrowedModel(rid, agent?.borrow_model_id),
    policy: { mode: input.mode ?? 'workspace_write', timeout_s: input.timeout_s ?? 1800 },
    runner_id: runner.id, runner_name: runner.name, workspace_name: space?.name || 'Demo', driver: input.driver, prompt,
    work_branch: previous?.work_branch || 'polylogue/arun/' + id.slice(-8), base_ref: previous?.base_ref || input.base_ref || 'main',
    task_id: previous?.task_id || id, continue_from: previous?.id || null, remote_id: space?.remote?.id || null, handoff: null,
    status: 'queued', cancel_requested_at: null, result: null,
    error: null, events_truncated: false, last_seq: 0 }
  runs.set(id, run)
  if (input.client_id) requests.set(requestKey(rid, input.client_id), id)
  histories.set(id, [])
  record(run, 'run.queued')
  setTimeout(() => {
    if (run.status !== 'queued') return
    run.status = 'running'
    record(run, 'run.started')
    const item = { id: 'demo', kind: 'agent_message', title: 'Mock', status: 'in_progress' }
    record(run, 'item.started', { item })
    emitMockRunner(rid, { type: 'agent_run_delta', agent_run_id: id, item_id: item.id, channel: 'text', text: prompt })
    setTimeout(() => {
      if (run.status !== 'running') return
      record(run, 'item.completed', { item: { ...item, status: 'completed', text: prompt } })
      run.status = 'succeeded'
      const pushed = run.policy.mode === 'workspace_write' && Boolean(run.remote_id)
      const number = String([...runs.values()].filter(r => r.task_id === run.task_id && r.handoff).length + 1).padStart(2, '0')
      const path = 'handoff/' + run.work_branch.slice(-8) + '/' + number + '.md'
      run.result = { base_sha: 'demo', head_sha: 'demo', work_branch: run.work_branch, no_changes: false,
        commits: pushed ? 1 : 0, files_changed: pushed ? 1 : 0, additions: pushed ? 30 : 0, deletions: 0, diff_preview: '', final_message: prompt,
        pushed, remote: space.remote?.name, handoff_path: pushed ? path : null }
      if (pushed) run.handoff = { path, pull_command: ['git fetch origin ' + run.work_branch, 'git switch ' + run.work_branch, 'git merge --ff-only FETCH_HEAD'].join('\n'),
        compare_url: 'https://' + run.remote_id + '/compare/' + run.base_ref + '...' + run.work_branch + '?expand=1' }
      record(run, 'run.terminal', { status: run.status })
    }, 1200)
  }, 600)
  return { ...run }
}

const demoRunner = devices[0]
const demoAgent = saveAgent('r_pay', {
  name: '复核', role: '核对改动和测试结果。', driver: 'mock', runner_id: demoRunner.id,
  workspace_id: demoRunner.workspaces[0].id, borrow_model_id: 'ag_zhe_trans',
})
startRun('r_pay', {
  prompt: '复核退款流程的测试摘要。', driver: demoAgent.driver, runner_id: demoAgent.runner_id,
  workspace_id: demoAgent.workspace_id, mode: 'read_only',
}, demoAgent)
