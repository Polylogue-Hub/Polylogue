import type { SessionEvent } from '../api'

/** 房间页的两个区 */
export type Area = 'work' | 'chat'

/** 已经见过的帖子、任务状态、运行状态。只放在页面内存里，不存已读。 */
export interface Seen {
  posts: Set<string>
  tasks: Map<string, string>
  runs: Map<string, string>
}

export function emptySeen(): Seen {
  return { posts: new Set(), tasks: new Map(), runs: new Map() }
}

/**
 * 未读规则（方案 D6）：这条服务端事件让哪个区亮点，不亮返回 null。
 * - Chat：别人发的新帖子；或任务是新的、状态变了（模型 Agent 的回复以任务事件到达）。
 * - Work：运行是新的或状态变了，不论是谁的。
 * - 自己发的帖子不算；重连后的整份快照不算。
 */
export function unreadArea(event: SessionEvent, seen: Seen, myId: string): Area | null {
  switch (event.type) {
    case 'post':
      return event.post.author_id !== myId && !seen.posts.has(event.post.id) ? 'chat' : null
    case 'task':
      return seen.tasks.get(event.task.id) !== event.task.status ? 'chat' : null
    case 'agent_run':
      return seen.runs.get(event.agent_run.id) !== event.agent_run.status ? 'work' : null
    default:
      return null
  }
}

/** 把事件记进已见状态（快照整份重置）。在 unreadArea 之后调用。 */
export function rememberEvent(seen: Seen, event: SessionEvent): void {
  switch (event.type) {
    case 'snapshot':
      seen.posts = new Set(event.posts.map(post => post.id))
      seen.tasks = new Map(event.tasks.map(task => [task.id, task.status]))
      seen.runs = new Map((event.agent_runs ?? []).map(run => [run.id, run.status]))
      break
    case 'post': seen.posts.add(event.post.id); break
    case 'task': seen.tasks.set(event.task.id, event.task.status); break
    case 'agent_run': seen.runs.set(event.agent_run.id, event.agent_run.status); break
  }
}
