import { useCallback, useEffect, useState } from 'react'
import { ws, type PostInput } from '../api'

export type OutboxStatus = 'sending' | 'queued' | 'sent' | 'failed'

export interface OutboxEntry {
  client_id: string
  owner_id: string
  session_id: string
  input: PostInput
  status: OutboxStatus
  error?: string
  created_at: string
}

const STORAGE_KEY = 'polylogue.outbox.v1'

export function genClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `c_${crypto.randomUUID()}`
  }
  return `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

function readAll(): OutboxEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as OutboxEntry[]) : []
  } catch {
    return []
  }
}

function writeAll(entries: OutboxEntry[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(-80)))
  } catch { /* ignore */ }
}

const listeners = new Set<() => void>()
function notify() { listeners.forEach((fn) => fn()) }

export function getOutboxForSession(sessionId: string, ownerId: string): OutboxEntry[] {
  return readAll().filter((x) => x.owner_id === ownerId && x.session_id === sessionId)
}

function upsertEntry(entry: OutboxEntry) {
  const all = readAll()
  const idx = all.findIndex((x) => x.client_id === entry.client_id)
  if (idx >= 0) all[idx] = entry
  else all.push(entry)
  writeAll(all)
  notify()
}

export function removeOutboxEntry(clientId: string) {
  writeAll(readAll().filter((x) => x.client_id !== clientId))
  notify()
}

export async function sendWithOutbox(sessionId: string, ownerId: string, rawInput: PostInput, existingClientId?: string): Promise<OutboxEntry> {
  const client_id = existingClientId || rawInput.client_id || genClientId()
  const input: PostInput = { ...rawInput, client_id, expected_author_id: ownerId }
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false

  const entry: OutboxEntry = {
    client_id,
    owner_id: ownerId,
    session_id: sessionId,
    input,
    status: offline ? 'queued' : 'sending',
    created_at: new Date().toISOString(),
  }
  upsertEntry(entry)

  if (offline) return entry

  try {
    await ws.post(sessionId, input)
    const done: OutboxEntry = { ...entry, status: 'sent', error: undefined }
    upsertEntry(done)
    // 2.5 秒后清理已确认发送的临时气泡（后端时间线已呈现真实消息）
    setTimeout(() => removeOutboxEntry(client_id), 2500)
    return done
  } catch (err) {
    const isNetwork = typeof navigator !== 'undefined' && !navigator.onLine
    const failed: OutboxEntry = {
      ...entry,
      status: isNetwork ? 'queued' : 'failed',
      error: isNetwork ? undefined : ((err as Error).message || '发送失败'),
    }
    upsertEntry(failed)
    return failed
  }
}

export async function flushSessionOutbox(sessionId: string, ownerId: string): Promise<number> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return 0
  const queued = readAll().filter((x) => x.owner_id === ownerId && x.session_id === sessionId && x.status === 'queued')
  let sentCount = 0
  for (const item of queued) {
    if (!getOutboxForSession(sessionId, ownerId).some(x => x.client_id === item.client_id && x.status === 'queued')) continue
    const res = await sendWithOutbox(sessionId, ownerId, item.input, item.client_id)
    if (res.status === 'sent') sentCount++
  }
  return sentCount
}

export function useOutbox(sessionId: string, ownerId: string) {
  const [items, setItems] = useState<OutboxEntry[]>(() => getOutboxForSession(sessionId, ownerId))
  const [online, setOnline] = useState<boolean>(() => (typeof navigator === 'undefined' ? true : navigator.onLine))
  const [reconnectedCount, setReconnectedCount] = useState<number | null>(null)

  const sync = useCallback(() => setItems(getOutboxForSession(sessionId, ownerId)), [sessionId, ownerId])

  useEffect(() => {
    sync()
    listeners.add(sync)
    return () => { listeners.delete(sync) }
  }, [sync])

  useEffect(() => {
    const onOffline = () => setOnline(false)
    const onOnline = async () => {
      setOnline(true)
      const count = await flushSessionOutbox(sessionId, ownerId)
      if (count > 0) {
        setReconnectedCount(count)
        setTimeout(() => setReconnectedCount(null), 2600)
      }
    }
    window.addEventListener('offline', onOffline)
    window.addEventListener('online', onOnline)
    return () => {
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('online', onOnline)
    }
  }, [sessionId, ownerId])

  const retry = useCallback((entry: OutboxEntry) => sendWithOutbox(sessionId, ownerId, entry.input, entry.client_id), [sessionId, ownerId])
  const remove = useCallback((clientId: string) => removeOutboxEntry(clientId), [])

  return { items, online, reconnectedCount, retry, remove }
}
