import type { Lobby, SessionMemory, SessionPhase, SessionPolicy } from './v12'

export interface Invite {
  code: string
  note: string
  created_at: string
  /** null = 永久有效 */
  expires_at: string | null
  used_by: string | null
}
export type InviteTtl = number | null

export type Mode = 'round' | 'pipe' | 'cross' | 'debate'
export type ApprovalMode = 'none' | 'risky_and_push' | 'every_command'
export type BranchStatus = 'active' | 'review' | 'merged'
export type WorktreeStatus = 'coding' | 'review' | 'idle' | 'merged' | 'rejected'
export type ApprovalDecision = 'approve' | 'reject' | 'once'

export interface User {
  id: string
  name: string
  short: string
  color: string
  is_admin: boolean
  monthly_limit_cny: number | null
}

export interface AiMember {
  id: string
  name: string
  short: string
  color: string
  model: string
  role: string
  system_prompt: string
  temperature: number
  max_chars: number | null
  monthly_budget_cny: number | null
  can_mention: boolean
  can_run_code: boolean
  month_cost_cny: number
}
export type AiMemberInput = Omit<AiMember, 'id' | 'month_cost_cny'>

export interface ModelOption {
  id: string
  label: string
  provider: string
  available: boolean
  supports_temperature: boolean
  supports_tools: boolean
}

export type Duty =
  | 'speaker' | 'summarizer'
  | 'planner' | 'executor' | 'reviewer'
  | 'answerer' | 'judge'
  | 'pro' | 'con'

export interface Seat {
  id: string
  kind: 'human' | 'ai'
  name: string
  short: string
  color: string
  duty: Duty | null
  role: string | null
}

export type RoomStatus = 'idle' | 'running' | 'paused' | 'finished' | 'budget_exceeded' | 'error'

export interface RoomSummary {
  id: string
  title: string
  mode: Mode
  status: RoomStatus
  seats: Seat[]
  last_preview: string
  updated_at: string
  cost_cny: number
  budget_cny: number
  created_by: string
}

export interface Room extends RoomSummary {
  topic: string
  rounds: number
}

export interface PipeTask {
  id: string
  stage: 'plan' | 'exec' | 'review' | 'merge'
  title: string
  assignee_id: string
  status: 'queued' | 'running' | 'done' | 'needs_fix'
  rework_count: number
}

export interface ModeState {
  tasks?: PipeTask[]
  phase?: 'answer' | 'review' | 'verdict' | 'done'
  score_pro?: number | null
}

export interface RoomState {
  status: RoomStatus
  round: number
  total_rounds: number
  speaker_id: string | null
  next_speaker_id: string | null
  cost_cny: number
  budget_cny: number
  context_tokens: number
  summarized_until_round: number
  mode_state: ModeState
}

export type MessageKind = 'chat' | 'summary' | 'verdict' | 'steer' | 'system' | 'run'

export type RunLanguage = 'python' | 'node' | 'html'
export interface RunFile { path: string; content: string }
export type RunStatus = 'queued' | 'running' | 'ok' | 'error' | 'timeout' | 'cancelled' | 'unavailable'
export interface CodeRun {
  language: RunLanguage
  files: RunFile[]
  test: string | null
  status: RunStatus
  exit_code: number | null
  stdout: string
  stderr: string
  console: { level: 'log' | 'info' | 'warn' | 'error'; text: string }[]
  page_errors: string[]
  truncated: boolean
  duration_ms: number | null
}
export interface SandboxStatus {
  enabled: boolean
  available: boolean
  languages: RunLanguage[]
  reason: string | null
}

export interface MessageMeta {
  task_id?: string
  verdict?: 'approved' | 'needs_fix'
  phase?: 'answer' | 'review' | 'verdict'
  anon_label?: string
  side?: 'pro' | 'con' | 'judge'
  agreements?: string[]
  disagreements?: string[]
  run?: CodeRun
}

export interface Message {
  id: string
  seq: number
  room_id: string
  author_id: string | null
  kind: MessageKind
  content: string
  round: number
  created_at: string
  mentions: string[]
  reply_to: string | null
  cost_cny: number | null
  interrupted: boolean
  streaming: boolean
  meta: MessageMeta
}

export interface CreateRoomInput {
  topic: string
  title?: string
  mode: Mode
  ai_member_ids: string[]
  human_user_ids: string[]
  duties?: Record<string, Duty>
  rounds: number
  budget_cny: number
  auto_start: boolean
}

export type UsageRange = 'week' | 'month' | 'all'
export interface ProviderBillRow {
  requests: number | null
  input_tokens: number | null
  output_tokens: number | null
  total_tokens: number | null
  cache_creation_tokens: number | null
  cache_read_tokens: number | null
  actual_cost_usd: string | null
}
export interface ProviderBill {
  start_date: string
  end_date: string
  total: ProviderBillRow
  daily: (ProviderBillRow & { date: string })[]
  models: (ProviderBillRow & { model: string })[]
  simulated: boolean
}
export interface ProviderPricing {
  groups: { id: number; name: string; rate_multiplier: string | null; models: string[] }[]
  simulated: boolean
}
export interface WorkbenchUsageRow {
  id: string
  name: string
  owner_id?: string | null
  owner_name?: string | null
  requests: number
  measured_requests: number
  priced_requests: number
  input_tokens: number | null
  output_tokens: number | null
  cache_creation_tokens: number | null
  cache_read_tokens: number | null
  estimated_cost_cny: number | null
}
export interface WorkbenchUsage {
  by_agent: WorkbenchUsageRow[]
  by_session: WorkbenchUsageRow[]
  by_member?: WorkbenchUsageRow[]
}
export interface Usage {
  range: UsageRange
  total_cny: number
  team_budget_cny: number | null
  tokens_in: number
  tokens_out: number
  by_day: { date: string; by_member: Record<string, number> }[]
  by_user: { user_id: string; cost_cny: number; limit_cny: number | null }[]
  by_room: { room_id: string; title: string; mode: Mode; cost_cny: number; budget_cny: number }[]
}

export type ClientEvent =
  | { type: 'hello'; last_seq: number }
  | { type: 'say'; content: string; mentions: string[]; client_id: string }
  | { type: 'steer'; content: string }
  | { type: 'start' }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'interrupt' }
  | { type: 'skip' }
  | { type: 'run'; language: RunLanguage; files: RunFile[]; test?: string; reply_to?: string }

export type ServerEvent =
  | { type: 'snapshot'; messages: Message[]; state: RoomState; online: string[] }
  | { type: 'state'; state: RoomState }
  | { type: 'message'; message: Message; client_id?: string }
  | { type: 'message_start'; message: Message }
  | { type: 'message_delta'; id: string; delta: string }
  | { type: 'message_end'; id: string; content: string; cost_cny: number | null; interrupted: boolean; meta?: MessageMeta }
  | { type: 'presence'; online: string[] }
  | { type: 'error'; code: string; message: string }

export class ApiError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

/* ================= 多人多 Agent 合作开发工作台 ================= */

export type Space = 'team'
export type Flow = 'direct' | Mode
export type Modality = 'text' | 'image' | 'audio' | 'video'

export type ChannelKind = 'official' | 'compatible' | 'apikey_fan' | 'cli'

export interface ProviderPreset {
  id: string
  channel: ChannelKind
  label: string
  base_url: string | null
  needs_key: boolean
  models: { id: string; label: string }[]
  verified: boolean
}

export type AgentHealth = 'unknown' | 'ok' | 'invalid_key' | 'model_unavailable' | 'quota' | 'rate_limited' | 'network'

export interface AgentCapabilities {
  input: Modality[]
  tools: boolean
  context_tokens: number | null
}

export interface Agent {
  id: string
  owner_id: string
  name: string
  short: string
  color: string
  role: string
  provider_id: string
  channel: ChannelKind
  base_url: string
  model: string
  credential: { configured: boolean; hint: string | null; updated_at: string | null }
  capabilities: AgentCapabilities | null
  health: AgentHealth
  health_message: string | null
  checked_at: string | null
  shared: boolean
  monthly_budget_cny?: number | null
  month_cost_cny?: number
  tags?: string[]
}

export interface PoolAgent {
  id: string
  owner_id: string
  owner_name: string
  owner_short?: string
  owner_color?: string
  mine: boolean
  name: string
  short: string
  color: string
  role: string
  provider_id: string
  channel: ChannelKind
  model: string
  base_url?: string
  credential?: { configured: boolean; hint: string | null; updated_at: string | null }
  capabilities: AgentCapabilities | null
  health: AgentHealth
  health_message: string | null
  checked_at: string | null
  shared: boolean
  tags?: string[]
  monthly_budget_cny?: number | null
  month_cost_cny?: number
}

export interface AgentInput {
  name: string
  role: string
  provider_id: string
  channel: ChannelKind
  base_url: string
  model: string
  shared: boolean
  monthly_budget_cny?: number | null
  tags?: string[]
  api_key?: string
}

export interface AgentTestInput {
  provider_id: string
  channel: ChannelKind
  base_url: string
  model: string
  api_key?: string
  agent_id?: string
}

export interface AgentTestResult {
  status: Exclude<AgentHealth, 'unknown'>
  message: string
  latency_ms: number | null
  capabilities: AgentCapabilities | null
}

export interface SessionAgent {
  agent_id: string
  owner_id: string
  owner_name: string
  name: string
  short: string
  color: string
  role: string
  state: 'active' | 'paused'
  health: AgentHealth
  capabilities: AgentCapabilities | null
  mine: boolean
  model?: string
  provider_id?: string
  channel?: ChannelKind
}

/* ---------- 合作房间 ---------- */

export interface SessionMember {
  user_id: string
  name: string
  short: string
  color: string
  role: 'owner' | 'member'
  online: boolean
  joined_at?: string
}

export interface SessionSummary {
  id: string
  title: string
  space: Space
  flow: Flow
  owner_id: string
  updated_at: string
  last_preview: string
  agent_count: number
  member_count: number
  file_count: number
  busy: boolean
  repo_url?: string
  repo_name?: string
  base_branch?: string
  budget_cny?: number | null
  cost_cny?: number
  budget_warning?: boolean
  budget_exceeded?: boolean
  approval_mode?: ApprovalMode
  active_branch_id?: string | null
  branch_count?: number
  worktree_count?: number
  pending_approvals?: number
}

export interface Session extends SessionSummary {
  members: SessionMember[]
  agents: SessionAgent[]
  phase?: SessionPhase
  policy?: SessionPolicy
  lobby?: Lobby | null
}

export interface SessionInvite {
  code: string
  session_id: string
  expires_at: string | null
  link: string
}

/* ---------- 任务分支、Worktree、审批队列 ---------- */

export interface TaskBranch {
  id: string
  session_id: string
  title: string
  branch_name: string
  base_branch: string
  status: BranchStatus
  created_by: string
  created_at: string
  updated_at: string
}

export interface WorktreeItem {
  id: string
  session_id: string
  branch_id?: string | null
  agent_id?: string | null
  agent_name: string
  agent_color: string
  owner_id: string
  owner_name: string
  worktree_branch: string
  base_branch: string
  status: WorktreeStatus
  files_changed: number
  additions: number
  deletions: number
  commits_ahead: number
  ci_status: 'none' | 'running' | 'passed' | 'failed'
  conflict_status: 'clean' | 'conflict'
  diff_preview?: string
  review_note?: string | null
  merged_by_name?: string | null
  rejected_by_name?: string | null
  created_at: string
  updated_at: string
}

export interface ApprovalItem {
  id: string
  session_id: string
  branch_id?: string | null
  task_id?: string | null
  agent_id?: string | null
  agent_name: string
  agent_color?: string
  owner_id: string
  owner_name: string
  node_name?: string
  kind: 'git_push' | 'shell_command' | 'file_edit' | 'other'
  risk: 'low' | 'medium' | 'high'
  title: string
  command: string
  detail?: string
  status: 'pending' | 'approved' | 'rejected' | 'once'
  decision?: ApprovalDecision | null
  requested_by: string
  decided_by?: string | null
  decided_by_name?: string | null
  decision_note?: string | null
  created_at: string
  decided_at?: string | null
}

export interface RoomEventItem {
  id: string
  session_id: string
  kind: string
  summary: string
  actor_id: string
  actor_name: string
  data?: Record<string, unknown>
  created_at: string
}

/* ---------- 文件 ---------- */

export type FileKind = 'text' | 'data' | 'pdf' | 'doc' | 'sheet' | 'slides' | 'image' | 'audio' | 'video' | 'archive' | 'other'
export type FileStatus = 'uploading' | 'parsing' | 'previewable' | 'text_extracted' | 'transcribed' | 'failed'

export interface FileProcessing {
  preview: 'native' | 'converted' | 'none'
  extracted: 'text' | 'ocr' | 'transcript' | 'listing' | 'none'
  model_input: Modality | null
  limits: string[]
}

export interface ArchiveEntry { path: string; size: number; kind: FileKind; selectable: boolean }

export interface SessionFile {
  id: string
  session_id: string
  name: string
  ext: string
  mime: string
  size: number
  kind: FileKind
  uploader_id: string
  uploader_name: string
  created_at: string
  status: FileStatus
  progress: number | null
  error: string | null
  shared: boolean
  processing: FileProcessing | null
  preview_url: string | null
  summary: string | null
  text: string | null
  table: string[][] | null
  outline: { title: string; text: string }[] | null
  transcript: { start: number; text: string }[] | null
  entries: ArchiveEntry[] | null
  meta: { pages?: number; duration_sec?: number; width?: number; height?: number; sheets?: string[] }
  from_archive: string | null
}

/* ---------- 消息与任务 ---------- */

export interface AttachmentRoute { file_id: string; agent_ids: string[] }

export interface Post {
  id: string
  private?: boolean
  session_id: string
  branch_id?: string | null
  author_id: string
  content: string
  created_at: string
  flow: Flow
  agent_ids: string[]
  attachments: AttachmentRoute[]
  handoff_task_id: string | null
}

export type TaskStatus = 'waiting' | 'queued' | 'running' | 'done' | 'failed' | 'cancelled'
export type TaskErrorCode = 'invalid_key' | 'model_unavailable' | 'quota' | 'rate_limited' | 'network' | 'unsupported_modality' | 'timeout' | 'internal'

export interface Task {
  id: string
  private?: boolean
  session_id: string
  branch_id?: string | null
  post_id: string
  agent_id: string
  caller_id?: string
  owner_id?: string
  owner_name?: string
  stage: string | null
  step: number
  status: TaskStatus
  note: string | null
  content: string
  error: { code: TaskErrorCode; message: string } | null
  input_files: string[]
  skipped_files: { file_id: string; reason: string }[]
  depends_on: string[]
  created_at: string
  started_at: string | null
  finished_at: string | null
  attempt: number
  cost_cny: number | null
}

export interface PostInput {
  content: string
  flow: Flow
  agent_ids: string[]
  attachments: AttachmentRoute[]
  handoff_task_id?: string
  branch_id?: string | null
}

export type SessionEvent =
  | {
      type: 'snapshot'
      session: Session
      posts: Post[]
      tasks: Task[]
      files: SessionFile[]
      branches?: TaskBranch[]
      worktrees?: WorktreeItem[]
      approvals?: ApprovalItem[]
      events?: RoomEventItem[]
      memory?: SessionMemory
    }
  | { type: 'session'; session: Session }
  | { type: 'post'; post: Post }
  | { type: 'task'; task: Task }
  | { type: 'task_delta'; id: string; delta: string }
  | { type: 'file'; file: SessionFile }
  | { type: 'file_removed'; id: string }
  | { type: 'presence'; online: string[] }
  | { type: 'memory'; memory: SessionMemory }
  | { type: 'branches'; active_branch_id: string | null; branches: TaskBranch[] }
  | { type: 'worktree'; worktree: WorktreeItem }
  | { type: 'approval'; approval: ApprovalItem }
  | { type: 'room_event'; event: RoomEventItem }
  | { type: 'error'; code: string; message: string }

/* ---------- 高级设置 ---------- */

export interface UserPreferences {
  default_agent_ids: string[]
  session_flows: Record<string, Flow>
  session_targets: Record<string, string[]>
}

export type UserDirectoryEntry = Pick<User, 'id' | 'name' | 'short' | 'color'>
