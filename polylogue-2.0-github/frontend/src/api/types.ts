import type { Lobby, SessionMemory, SessionPhase, SessionPolicy } from './v12'

export type UserRole = 'owner' | 'admin' | 'member'
export type InviteStatus = 'active' | 'exhausted' | 'expired' | 'revoked'

export interface InviteUse {
  user_id: string
  username?: string | null
  name: string
  used_at: string
}

export interface Invite {
  code: string
  note: string
  created_by?: string | null
  created_by_name?: string | null
  created_at: string
  /** null = 长期有效 */
  expires_at: string | null
  /** null = 不限次数 */
  max_uses: number | null
  used_count: number
  remaining_uses: number | null
  uses: InviteUse[]
  status: InviteStatus
  revoked_at?: string | null
  revoked_by?: string | null
  revoked_by_name?: string | null
  used_by?: string | null
}
export type InviteTtl = number | null

export interface AuthSession {
  id: string
  device_name: string
  ip: string
  created_at: string
  last_active_at: string
  expires_at: string
  current: boolean
}

export interface AdminCodeInfo {
  code: string
  used: boolean
}

export interface ResetCodeResult {
  code: string
  user_id: string
  username?: string | null
  expires_at: string
}

export interface OwnerTransferPending {
  from_user_id: string
  from_user_name: string
  to_user_id: string
  to_user_name: string
  created_at: string
  expires_at: string
}

export interface TeamBudgets {
  team_budget_cny: number | null
  per_user_limit_cny: number | null
}

export interface GlobalSettings {
  default_model: string
  egress_whitelist: string[]
  compliance_strict: boolean
  high_cost_modes_enabled: boolean
}

export interface AuditLogItem {
  id: string
  at: string
  actor_id: string
  actor_name: string
  actor_role: string
  action: string
  target_type: string
  target_id: string
  ip: string
  device_name: string
  detail: Record<string, unknown>
}

export type Mode = 'round' | 'pipe' | 'cross' | 'debate'

export interface User {
  id: string
  username: string | null
  name: string
  short: string
  color: string
  role: UserRole
  is_admin: boolean
  disabled?: boolean
  needs_migration?: boolean
  monthly_limit_cny: number | null
  passkeys?: unknown[]
  created_at?: string
  updated_at?: string
  month_cost_cny?: number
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
  detail?: Record<string, unknown>
  constructor(status: number, code: string, message: string, detail?: Record<string, unknown>) {
    super(message)
    this.status = status
    this.code = code
    this.detail = detail
  }
}

/* ================= 多人多 Agent 合作开发工作台 ================= */

export type Space = 'team'
/** 新帖只用自由协作 */
export type Flow = 'direct'
/** 帖子上记录的协作方式：旧帖子可能是已删除的圆桌、流水线、交叉验证、辩论，只用于显示 */
export type PostFlow = Flow | 'round' | 'pipe' | 'cross' | 'debate'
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
  author_id: string
  content: string
  created_at: string
  flow: PostFlow
  agent_ids: string[]
  attachments: AttachmentRoute[]
  handoff_task_id: string | null
  client_id?: string | null
}

export type TaskStatus = 'waiting' | 'queued' | 'running' | 'done' | 'failed' | 'cancelled'
export type TaskErrorCode = 'invalid_key' | 'model_unavailable' | 'quota' | 'rate_limited' | 'network' | 'unsupported_modality' | 'timeout' | 'internal'

export interface Task {
  id: string
  private?: boolean
  session_id: string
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
  expected_author_id?: string
  content: string
  flow: Flow
  agent_ids: string[]
  attachments: AttachmentRoute[]
  handoff_task_id?: string
  client_id?: string
}

export interface Runner {
  id: string
  name: string
  owner_id: string
  online: boolean
  revoked_at: string | null
  drivers: { name: string; available: boolean; version: string | null }[]
  /** remote 只有支持推送的 Runner 才上报；id 相同表示是同一个仓库的克隆。 */
  workspaces: { id: string; name: string; default_branch: string; remote?: { name: string; id: string } | null }[]
}

export interface RunInput {
  runner_id: string
  workspace_id: string
  driver: string
  prompt: string
  base_ref?: string
  model?: string
  mode?: 'read_only' | 'workspace_write'
  timeout_s?: number
  client_id?: string
  /** 接着这次运行继续做：沿用它的任务分支。 */
  continue_from?: string
}

export interface RunnerAgentInput {
  name: string
  role: string
  runner_id: string
  workspace_id: string
  driver: string
  model?: string | null
  borrow_model_id?: string | null
}

export interface BorrowedModel {
  id: string
  name: string | null
  model: string | null
  owner_id: string | null
  owner_name: string | null
}

export interface RunnerAgent extends RunnerAgentInput {
  id: string
  session_id: string
  owner_id: string
  owner_name: string
  runner_name: string | null
  online: boolean
  workspace_name: string | null
  remote_id: string | null
  model: string | null
  borrow_model?: BorrowedModel | null
  created_at: string
  updated_at: string
}

export type RunnerAgentRunInput = Pick<RunInput, 'prompt' | 'continue_from' | 'client_id'>

export interface FileOverlapAlert {
  paths: string[]
  at: string
  runs: { id: string; agent_name?: string | null; created_by_name?: string | null; work_branch?: string | null }[]
}

export interface AgentRun {
  id: string
  session_id: string
  runner_id: string
  created_by: string
  created_by_name: string
  created_at: string
  agent_id: string | null
  agent_name: string | null
  agent_role: string | null
  borrowed_model?: BorrowedModel | null
  policy: { mode: NonNullable<RunInput['mode']>; timeout_s: number }
  runner_name: string
  workspace_name: string
  prompt: string
  driver: string
  work_branch: string
  base_ref?: string
  /** 任务链第一次运行的 id；同一任务的运行共用一条分支。 */
  task_id?: string
  continue_from?: string | null
  remote_id?: string | null
  /** 分支已推送到远端后才有：交接文档路径、拉取命令（多行，每行一条）、开 PR 的链接（仅 GitHub）。 */
  handoff?: { path: string | null; pull_command: string; compare_url: string | null } | null
  active_files?: string[]
  file_overlaps?: FileOverlapAlert[]
  status: 'queued' | 'claimed' | 'running' | 'succeeded' | 'cancelled' | 'failed'
  last_seq: number
  events_truncated: boolean
  cancel_requested_at: string | null
  error: { code: string; message: string } | null
  result: { base_sha: string; head_sha: string; work_branch: string; commits: number; no_changes: boolean
    files_changed: number; additions: number; deletions: number; diff_preview: string; final_message: string
    pushed?: boolean; remote?: string | null; handoff_path?: string | null } | null
}

export interface AgentRunItem {
  id: string
  kind: string
  status: string
  title: string
  text?: string | null
  command?: string | null
  output_tail?: string | null
  exit_code?: number | null
  files?: { path: string; change: string }[] | null
}

export interface AgentRunEvent {
  seq: number
  at: string
  type: string
  item?: AgentRunItem
  message?: string
  status?: AgentRun['status']
  request?: { kind: string; decision: string }
  usage?: { input_tokens: number; output_tokens: number }
}

export type RunnerEvent =
  | { type: 'agent_run'; agent_run: AgentRun }
  | { type: 'agent_run_event'; agent_run_id: string; event: AgentRunEvent }
  | { type: 'agent_run_delta'; agent_run_id: string; item_id: string; channel: 'text' | 'output'; text: string }

export type SessionEvent =
  | RunnerEvent
  | { type: 'runner_agents'; runner_agents: RunnerAgent[]; seq?: number }
  | {
      type: 'snapshot'
      seq?: number
      agent_runs?: AgentRun[]
      runner_agents?: RunnerAgent[]
      session: Session
      posts: Post[]
      tasks: Task[]
      files: SessionFile[]
      memory?: SessionMemory
    }
  | { type: 'replay_done'; seq: number }
  | ({ type: 'file_overlap'; seq?: number } & FileOverlapAlert)
  | { type: 'session'; session: Session; seq?: number }
  | { type: 'post'; post: Post; seq?: number }
  | { type: 'task'; task: Task; seq?: number }
  | { type: 'task_delta'; id: string; delta: string }
  | { type: 'file'; file: SessionFile; seq?: number }
  | { type: 'file_removed'; id: string; seq?: number }
  | { type: 'presence'; online: string[] }
  | { type: 'memory'; memory: SessionMemory; seq?: number }
  | { type: 'error'; code: string; message: string }

export type UserEvent =
  | { type: 'hello'; user: User }
  | { type: 'role_changed'; user_id: string; old_role: UserRole; new_role: UserRole; close_admin_ui: boolean }
  | { type: 'admin_notice'; action: string; actor_id: string; actor_name: string; target_id: string; target_name: string; old_role: UserRole; new_role: UserRole }
  | { type: 'owner_transfer_pending'; transfer: OwnerTransferPending }

/* ---------- 高级设置 ---------- */

export interface UserPreferences {
  default_agent_ids: string[]
  session_targets: Record<string, string[]>
}

export interface UserDirectoryEntry {
  id: string
  username?: string | null
  name: string
  short: string
  color: string
  role?: UserRole
  disabled?: boolean
  monthly_limit_cny?: number | null
}
