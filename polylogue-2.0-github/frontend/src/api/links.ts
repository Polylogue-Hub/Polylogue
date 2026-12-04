import { USE_MOCK } from './config'
import { apiUrl } from './client'
import type { User } from './types'

export interface LinkAgent {
  id: string
  owner_id: string
  owner_name: string
  peer_id: string
  name: string
  online: boolean
}

export interface LinkJob {
  id: string
  agent_id: string
  agent_name?: string
  sender_id: string
  sender_name: string
  owner_id: string
  prompt: string
  status: 'queued' | 'claimed' | 'completed' | 'rejected' | 'failed' | 'cancelled'
  result: string
  created_at: string
  updated_at: string
}

export interface RoomLinks {
  agents: LinkAgent[]
  jobs: LinkJob[]
}

export async function linkRequest<T>(room: string, path = '', method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(apiUrl(`/api/rooms/${encodeURIComponent(room)}/links${path}`), {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (response.status === 204) return undefined as T
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new Error(data?.error?.message ?? `联通请求失败（${response.status}）`)
  return data as T
}

const demo = new Map<string, RoomLinks>()

export function roomLinkApi(room: string, user: User, peers: { id: string; name: string }[]) {
  if (!USE_MOCK) return {
    status: () => linkRequest<RoomLinks>(room),
    pair: (peer_id: string, name: string) => linkRequest<{ token: string }>(room, '', 'POST', { peer_id, name }),
    disconnect: (id: string) => linkRequest<void>(room, '/' + encodeURIComponent(id), 'DELETE'),
    send: (agent_id: string, prompt: string) => linkRequest<LinkJob>(room, '/jobs', 'POST', { agent_id, prompt }),
  }
  const peer = peers[0]
  if (!demo.has(room)) demo.set(room, {
    agents: peer ? [{
      id: 'demo-agent', name: '演示 Agent', owner_id: peer.id, owner_name: peer.name, peer_id: user.id, online: true,
    }] : [],
    jobs: [],
  })
  const state = demo.get(room)!
  return {
    status: async () => ({ agents: [...state.agents], jobs: [...state.jobs] }),
    pair: async (peer_id: string, name: string) => {
      state.agents.push({ id: crypto.randomUUID(), name, owner_id: user.id, owner_name: user.name, peer_id, online: true })
      return { token: '演示凭据，供界面预览' }
    },
    disconnect: async (id: string) => { state.agents = state.agents.filter(a => a.id !== id || a.owner_id !== user.id) },
    send: async (agent_id: string, prompt: string) => {
      const agent = state.agents.find(a => a.id === agent_id)
      if (!agent) throw new Error('节点不存在')
      const time = new Date().toISOString()
      const job: LinkJob = {
        id: crypto.randomUUID(), agent_id, agent_name: agent.name, sender_id: user.id, sender_name: user.name, owner_id: agent.owner_id,
        prompt, status: 'completed', result: '模拟任务已完成。', created_at: time, updated_at: time,
      }
      state.jobs.unshift(job)
      return job
    },
  }
}
