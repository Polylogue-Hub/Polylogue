import { req } from './client'
import type { AgentRun, AgentRunEvent, Runner, RunInput } from './types'

const room = (id: string) => '/api/sessions/' + encodeURIComponent(id) + '/agent-runs'
const run = (rid: string, id: string) => room(rid) + '/' + encodeURIComponent(id)

export const httpRunner = {
  devices: () => req<Runner[]>('GET', '/api/runners'),
  register: (name: string) => req<{ runner: Runner; token: string }>('POST', '/api/runners', { name }),
  revoke: (id: string) => req<void>('DELETE', '/api/runners/' + encodeURIComponent(id)),
  list: (rid: string) => req<AgentRun[]>('GET', room(rid)),
  create: (rid: string, input: RunInput) => req<AgentRun>('POST', room(rid), input),
  detail: (rid: string, id: string) => req<AgentRun>('GET', run(rid, id)),
  cancel: (rid: string, id: string) => req<AgentRun>('POST', run(rid, id) + '/cancel'),
  events: (rid: string, id: string, after: number) =>
    req<{ events: AgentRunEvent[]; last_seq: number; status: AgentRun['status'] }>('GET', run(rid, id) + '/events?after_seq=' + after),
}
