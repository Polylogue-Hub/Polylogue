import { req } from './client'
import type { AgentRun, AgentRunEvent, Runner, RunInput, RunnerAgent, RunnerAgentInput, RunnerAgentRunInput } from './types'

const room = (id: string) => '/api/sessions/' + encodeURIComponent(id) + '/agent-runs'
const run = (rid: string, id: string) => room(rid) + '/' + encodeURIComponent(id)

const agents = (rid: string) => '/api/sessions/' + encodeURIComponent(rid) + '/runner-agents'
const agent = (rid: string, id: string) => agents(rid) + '/' + encodeURIComponent(id)

export const httpRunner = {
  agents: (rid: string) => req<RunnerAgent[]>('GET', agents(rid)),
  createAgent: (rid: string, input: RunnerAgentInput) => req<RunnerAgent>('POST', agents(rid), input),
  updateAgent: (rid: string, id: string, input: RunnerAgentInput) => req<RunnerAgent>('PUT', agent(rid, id), input),
  removeAgent: (rid: string, id: string) => req<void>('DELETE', agent(rid, id)),
  runAgent: (rid: string, id: string, input: RunnerAgentRunInput) => req<AgentRun>('POST', agent(rid, id) + '/runs', input),
  devices: () => req<Runner[]>('GET', '/api/runners'),
  register: (name: string) => req<{ runner: Runner; token: string }>('POST', '/api/runners', { name }),
  revoke: (id: string) => req<void>('DELETE', '/api/runners/' + encodeURIComponent(id)),
  list: (rid: string) => req<AgentRun[]>('GET', room(rid)),
  create: (rid: string, input: RunInput) => req<AgentRun>('POST', room(rid), input),
  detail: (rid: string, id: string) => req<AgentRun>('GET', run(rid, id)),
  cancel: (rid: string, id: string) => req<AgentRun>('POST', run(rid, id) + '/cancel'),
  steer: (rid: string, id: string, message: string) =>
    req<{ steer_id: number; agent_run: AgentRun }>('POST', run(rid, id) + '/steer', { message }),
  events: (rid: string, id: string, after: number) =>
    req<{ events: AgentRunEvent[]; last_seq: number; status: AgentRun['status'] }>('GET', run(rid, id) + '/events?after_seq=' + after),
}
