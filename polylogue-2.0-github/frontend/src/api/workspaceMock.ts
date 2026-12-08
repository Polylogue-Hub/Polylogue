/**
 * 工作台的模拟后端（VITE_MOCK=1）。行为就是契约 v1.0 第 7–10 节的参考实现。
 *
 * 安全约定：模拟后端收到的 api_key 只用来算出"••••末四位"的提示，随后丢弃，
 * 不写进内存里的 Agent 对象、不写进 localStorage、不打印日志。
 */
import type { ConnStatus } from './client'
import { extOf, kindOf } from './fileKinds'
import type {
  Agent, AgentCapabilities, AgentInput, AgentTestInput, AgentTestResult, FileKind, FileProcessing, Flow,
  Modality, Post, PostInput, ProviderPreset, Session, SessionAgent, SessionEvent, SessionFile, SessionInvite, SessionMember,
  SessionSummary, Task, TaskErrorCode, User,
} from './types'
import { ApiError } from './types'
import { DEFAULT_POLICY, type LobbyAgent } from './v12'
import type { CreateSessionInput, SessionConnection, UploadOptions, WorkspaceApi } from './workspace'

/* ---------------- 基础 ---------------- */

let counter = 5000
const uid = (p: string) => `${p}${(counter++).toString(36)}`
const now = () => new Date().toISOString()
const ago = (min: number) => new Date(Date.now() - min * 60000).toISOString()
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const clone = <T>(x: T): T => structuredClone(x)
const delay = async <T>(v: T, ms = 120): Promise<T> => { await sleep(ms); return clone(v) }
const round4 = (n: number) => Math.round(n * 10000) / 10000

/** 模拟模式的"我"。桌面客户端里这是本机账户；合作模式下其他人是组员 */
export const MOCK_ME: User = {
  id: 'u_lin',
  username: 'lin',
  name: '林小舟',
  short: '林',
  color: '#FFD8A8',
  role: 'owner',
  is_admin: true,
  disabled: false,
  needs_migration: false,
  monthly_limit_cny: 500,
}
const PEOPLE: Record<string, { name: string; short: string; color: string }> = {
  u_lin: { name: '林', short: '林', color: '#FFD8A8' },
  u_zhe: { name: '阿哲', short: '哲', color: '#CDE8FF' },
  u_yu: { name: '小雨', short: '雨', color: '#D9F2DF' },
}

/* ---------------- 渠道预设 ---------------- */

const PRESETS: ProviderPreset[] = [
  { id: 'anthropic', channel: 'official', label: 'Anthropic 官方', base_url: 'https://api.anthropic.com', needs_key: true, verified: true,
    models: [{ id: 'claude-opus-5-5', label: 'Claude Opus 5.5' }, { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' }, { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' }] },
  { id: 'openai', channel: 'official', label: 'OpenAI 官方', base_url: 'https://api.openai.com/v1', needs_key: true, verified: true,
    models: [{ id: 'gpt-5', label: 'GPT-5' }, { id: 'gpt-5-mini', label: 'GPT-5 mini' }] },
  { id: 'gemini', channel: 'official', label: 'Google Gemini 官方', base_url: 'https://generativelanguage.googleapis.com', needs_key: true, verified: true,
    models: [{ id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' }, { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' }] },
  { id: 'deepseek', channel: 'official', label: 'DeepSeek 官方', base_url: 'https://api.deepseek.com', needs_key: true, verified: true,
    models: [{ id: 'deepseek-chat', label: 'DeepSeek Chat' }, { id: 'deepseek-reasoner', label: 'DeepSeek Reasoner' }] },
  { id: 'zhipu', channel: 'official', label: '智谱 GLM（Z.ai）', base_url: 'https://api.z.ai/api/paas/v4', needs_key: true, verified: true,
    models: [{ id: 'glm-5.4', label: 'GLM-5.4' }] },
  { id: 'moonshot', channel: 'official', label: 'Kimi（Moonshot）', base_url: 'https://api.moonshot.ai/v1', needs_key: true, verified: true,
    models: [{ id: 'kimi-k3.1-pro', label: 'Kimi K3.1 Pro' }] },
  { id: 'dashscope', channel: 'official', label: '通义千问（Model Studio 国际站）', base_url: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', needs_key: true, verified: true,
    models: [{ id: 'qwen4-max', label: 'Qwen4 Max' }, { id: 'qwen-plus', label: 'Qwen Plus' }] },
  { id: 'ollama', channel: 'official', label: 'Ollama 本机', base_url: 'http://localhost:11434', needs_key: false, verified: true,
    models: [{ id: 'llama3.1:8b', label: 'Llama 3.1 8B' }, { id: 'qwen2.5:7b', label: 'Qwen 2.5 7B' }] },
  // APIKEY.FAN：地址和模型列表等后端核实。这里只是可编辑的占位
  { id: 'apikey_fan', channel: 'apikey_fan', label: 'APIKEY.FAN', base_url: 'https://api.apikey.fan/v1', needs_key: true, verified: true, models: [{ id: 'gpt-6.2-sol', label: 'gpt-6.2-sol' }] },
  { id: 'compatible', channel: 'compatible', label: '自定义 OpenAI 兼容地址', base_url: null, needs_key: true, verified: true, models: [] },
  // 本机 CLI 订阅：不需要 Key，用 claude / codex 已登录的账号
  { id: 'claude_code_cli', channel: 'cli', label: 'Claude Code 订阅', base_url: 'cli://claude', needs_key: false, verified: true,
    models: [{ id: 'default', label: '默认' }, { id: 'claude-opus-5-5', label: 'Opus 5.5' }, { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' }] },
  { id: 'codex_cli', channel: 'cli', label: 'Codex 订阅', base_url: 'cli://codex', needs_key: false, verified: true,
    models: [{ id: 'default', label: '默认' }, { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' }] },
]

/** 模拟"后端按模型返回能力"。真实后端应以服务商的模型元数据为准 */
function capsFor(model: string): AgentCapabilities {
  const m = model.toLowerCase()
  const input: Modality[] = ['text']
  if (/claude|gpt-5|gpt-4o|gemini|vl|vision/.test(m)) input.push('image')
  if (/gemini|gpt-4o-audio|audio/.test(m)) input.push('audio')
  if (/gemini/.test(m)) input.push('video')
  return { input, tools: !/llama3\.1:8b/.test(m), context_tokens: /gemini/.test(m) ? 1000000 : /claude/.test(m) ? 200000 : 128000 }
}

/* ---------------- Agent ---------------- */

const hint = (key: string) => `••••${key.trim().slice(-4)}`
const mkAgent = (a: Omit<Agent, 'short' | 'credential' | 'checked_at' | 'health_message'> & Partial<Agent>): Agent => ({
  short: a.name.slice(0, 1), credential: { configured: true, hint: '••••' + Math.random().toString(16).slice(2, 6), updated_at: ago(60 * 24 * 3) },
  checked_at: ago(30), health_message: null, ...a,
})

let agents: Agent[] = [
  mkAgent({ id: 'ag_reader', owner_id: 'u_lin', name: '资料整理', color: '#C9842F', role: '把材料读完，整理成结构清楚的要点和原文出处，不下结论。',
    provider_id: 'anthropic', channel: 'official', base_url: 'https://api.anthropic.com', model: 'claude-sonnet-5-5',
    capabilities: capsFor('claude-sonnet-5-5'), health: 'ok', shared: true }),
  mkAgent({ id: 'ag_analyst', owner_id: 'u_lin', name: '分析', color: '#14996F', role: '基于材料做分析：找出关键数字、趋势和风险，给出可执行的建议。',
    provider_id: 'openai', channel: 'official', base_url: 'https://api.openai.com/v1', model: 'gpt-5',
    capabilities: capsFor('gpt-5'), health: 'ok', shared: true }),
  mkAgent({ id: 'ag_review', owner_id: 'u_lin', name: '审查', color: '#36458F', role: '逐条核对上游结论与原文是否一致，指出错误、遗漏和夸大，不重写全文。',
    provider_id: 'deepseek', channel: 'official', base_url: 'https://api.deepseek.com', model: 'deepseek-chat',
    capabilities: capsFor('deepseek-chat'), health: 'ok', shared: false }),
  mkAgent({ id: 'ag_vision', owner_id: 'u_lin', name: '看图', color: '#3C78F0', role: '描述图片、截图和视频里的内容，标出文字、版式和可能的问题。',
    provider_id: 'gemini', channel: 'official', base_url: 'https://generativelanguage.googleapis.com', model: 'gemini-2.5-pro',
    capabilities: capsFor('gemini-2.5-pro'), health: 'ok', shared: true }),
  mkAgent({ id: 'ag_fan', owner_id: 'u_lin', name: '备用分析', color: '#8659E8', role: '和「分析」相同，用于对比不同模型的结论。',
    provider_id: 'apikey_fan', channel: 'apikey_fan', base_url: 'https://api.apikey.fan/v1', model: 'gpt-6.2-sol',
    capabilities: capsFor('gpt-5-mini'), health: 'quota', health_message: '余额不足或已到用量上限（模拟）', shared: false }),
  mkAgent({ id: 'ag_local', owner_id: 'u_lin', name: '本地草稿', color: '#3A3A3E', role: '快速写第一版草稿，不追求完美。',
    provider_id: 'ollama', channel: 'official', base_url: 'http://localhost:11434', model: 'llama3.1:8b',
    credential: { configured: false, hint: null, updated_at: null }, capabilities: capsFor('llama3.1:8b'), health: 'unknown', checked_at: null, shared: false }),
]
/** 组员的 Agent：只保留公开字段 */
const TEAM_AGENTS: SessionAgent[] = [
  { agent_id: 'ag_zhe_trans', owner_id: 'u_zhe', owner_name: '阿哲', name: '翻译', short: '译', color: '#0E8A9A', role: '中英互译，保留术语原文。',
    state: 'active', health: 'ok', capabilities: { input: ['text'], tools: false, context_tokens: 128000 }, mine: false,
    model: 'gpt-5-mini', provider_id: 'openai', channel: 'official' },
]

function toSessionAgent(a: Agent, state: 'active' | 'paused' = 'active'): SessionAgent {
  return { agent_id: a.id, owner_id: a.owner_id, owner_name: PEOPLE[a.owner_id]?.name ?? '', name: a.name, short: a.short, color: a.color, role: a.role,
    state, health: a.health, capabilities: a.capabilities, mine: a.owner_id === MOCK_ME.id,
    model: a.model, provider_id: a.provider_id, channel: a.channel }
}

function lobbyAgent(a: Agent): LobbyAgent {
  return { agent_id: a.id, owner_id: a.owner_id, owner_name: PEOPLE[a.owner_id]?.name ?? '', name: a.name, short: a.short, color: a.color,
    role: a.role, model: a.model, health: a.health, capabilities: a.capabilities }
}
/** 组员在等待室里带来的 Agent（模拟） */
const GUEST_AGENTS: Record<string, LobbyAgent[]> = {
  u_zhe: [
    { agent_id: 'ag_zhe_trans', owner_id: 'u_zhe', owner_name: '阿哲', name: '翻译', short: '译', color: '#0E8A9A', role: '中英互译，保留术语原文。', model: 'claude-opus-5-5', health: 'ok', capabilities: { input: ['text'], tools: false, context_tokens: 200000 } },
    { agent_id: 'ag_zhe_code', owner_id: 'u_zhe', owner_name: '阿哲', name: '前端工程', short: '前', color: '#D6453D', role: '写 React 组件，给出可运行的代码。', model: 'gpt-6.2-sol', health: 'ok', capabilities: { input: ['text', 'image'], tools: true, context_tokens: 400000 } },
  ],
  u_yu: [
    { agent_id: 'ag_yu_design', owner_id: 'u_yu', owner_name: '小雨', name: '视觉设计', short: '设', color: '#8659E8', role: '看海报和截图，给出排版、配色建议。', model: 'gemini-2.5-pro', health: 'ok', capabilities: { input: ['text', 'image'], tools: false, context_tokens: 1000000 } },
  ],
}

/* ---------------- 文件处理（模拟） ---------------- */

const SAMPLE_IMG = (title: string, bg: string, fg: string) => 'data:image/svg+xml;utf8,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200" viewBox="0 0 900 1200"><rect width="900" height="1200" fill="${bg}"/>` +
  `<circle cx="660" cy="300" r="190" fill="${fg}" opacity=".9"/><rect x="80" y="640" width="560" height="26" rx="13" fill="#fff" opacity=".9"/>` +
  `<rect x="80" y="690" width="380" height="18" rx="9" fill="#fff" opacity=".55"/><text x="80" y="580" font-family="sans-serif" font-size="88" font-weight="700" fill="#fff">${title}</text>` +
  `<rect x="80" y="1020" width="240" height="72" rx="36" fill="#fff"/><text x="200" y="1066" text-anchor="middle" font-family="sans-serif" font-size="30" font-weight="600" fill="${bg}">立即预约</text></svg>`)

const PDF_PAGES = [
  { title: '第 1 页 · 概览', text: '2026 年第三季度营收 4.82 亿元，同比增长 18.4%；毛利率 41.2%，较上季度下降 1.3 个百分点。' },
  { title: '第 3 页 · 分产品', text: '企业订阅收入 2.95 亿元，占比 61%；硬件收入 1.12 亿元，同比下降 6%，主要受渠道库存调整影响。' },
  { title: '第 5 页 · 费用', text: '销售费用率 22.7%，研发费用率 19.5%。管理层预计第四季度销售费用率回落至 21% 左右。' },
  { title: '第 8 页 · 风险', text: '应收账款周转天数由 63 天增至 78 天；前五大客户收入占比 34%。' },
]

function processFile(f: SessionFile, raw?: { text?: string; url?: string }): Partial<SessionFile> {
  const n = f.name.toLowerCase()
  const k = f.kind
  const ok = (p: FileProcessing, rest: Partial<SessionFile>, status: SessionFile['status']): Partial<SessionFile> => ({ status, processing: p, progress: null, ...rest })
  if (f.size > 200 * 1024 * 1024) return { status: 'failed', progress: null, error: '文件超过 200 MB，后端拒绝处理', processing: null }
  if (/损坏|broken|corrupt/.test(n)) return { status: 'failed', progress: null, error: '文件已损坏，无法打开。请重新导出后上传', processing: null }
  switch (k) {
    case 'text': {
      const text = raw?.text ?? '（模拟文本）'
      return ok({ preview: 'native', extracted: 'text', model_input: 'text', limits: [] }, { text: text.slice(0, 20000), summary: `${text.length} 个字符的文本` }, 'previewable')
    }
    case 'data': {
      const ext = f.ext
      const text = raw?.text ?? ''
      if (ext === 'json') {
        try {
          const pretty = JSON.stringify(JSON.parse(text || '{"示例":"模拟 JSON"}'), null, 2)
          return ok({ preview: 'native', extracted: 'text', model_input: 'text', limits: [] }, { text: pretty.slice(0, 20000), summary: 'JSON 已格式化' }, 'previewable')
        } catch {
          return { status: 'failed', progress: null, error: 'JSON 格式不正确，第一处错误附近无法解析', processing: null }
        }
      }
      const sep = ext === 'tsv' ? '\t' : ','
      const rows = (text || '月份,收入,成本\n7月,1.52,0.89\n8月,1.61,0.95\n9月,1.69,0.99').split(/\r?\n/).filter(Boolean).slice(0, 51).map((l) => l.split(sep))
      return ok({ preview: 'native', extracted: 'text', model_input: 'text', limits: rows.length > 50 ? ['只显示前 50 行，模型读取完整文件'] : [] },
        { table: rows, text: text.slice(0, 20000), summary: `${rows.length - 1} 行 × ${rows[0]?.length ?? 0} 列` }, 'previewable')
    }
    case 'pdf': {
      if (/扫描|scan/.test(n)) return ok({ preview: 'native', extracted: 'none', model_input: 'image', limits: ['扫描版 PDF，后端未做文字识别（OCR）。只有能看图的模型可以读取每一页的图像'] },
        { preview_url: raw?.url ?? null, meta: { pages: 12 }, summary: '12 页扫描件' }, 'previewable')
      const pages = /经营|报告|q3/.test(n) ? PDF_PAGES : [{ title: '第 1 页', text: '（模拟模式没有真正解析 PDF。接入后端后，这里显示每一页提取出的文字。）' }]
      return ok({ preview: 'native', extracted: 'text', model_input: 'text', limits: [] },
        { preview_url: raw?.url ?? null, outline: pages, text: pages.map((p) => p.text).join('\n\n'), meta: { pages: pages === PDF_PAGES ? 18 : 6 }, summary: pages === PDF_PAGES ? '18 页，已提取正文和 3 张表格' : '6 页，已提取正文' }, 'text_extracted')
    }
    case 'doc': {
      const legacy = f.ext === 'doc'
      return ok({ preview: legacy ? 'none' : 'converted', extracted: 'text', model_input: 'text', limits: legacy ? ['旧版 Word（.doc）只提取了正文，表格、批注和图片已忽略'] : [] },
        { outline: [{ title: '一、背景', text: '本文件说明新版客户端的功能范围和验收标准。' }, { title: '二、范围', text: '包括单人模式、合作模式和多模态文件。' }], text: '本文件说明新版客户端的功能范围和验收标准。包括单人模式、合作模式和多模态文件。', summary: legacy ? '旧版 Word，仅正文' : '4 个章节，约 3200 字' }, 'text_extracted')
    }
    case 'sheet': {
      const legacy = f.ext === 'xls'
      return ok({ preview: 'converted', extracted: 'text', model_input: 'text', limits: legacy ? ['旧版 Excel（.xls）不保留公式，只读取计算后的值'] : ['公式按计算后的值读取'] },
        { table: [['产品', '单价', '竞品 A', '竞品 B'], ['基础版', '99', '89', '109'], ['专业版', '299', '279', '329'], ['团队版', '899', '799', '—']], meta: { sheets: ['价格', '渠道', '备注'] }, summary: '3 个工作表，首表 4 行' }, 'text_extracted')
    }
    case 'slides': {
      const legacy = f.ext === 'ppt'
      return ok({ preview: 'converted', extracted: 'text', model_input: 'text', limits: legacy ? ['旧版 PowerPoint（.ppt）只提取了文字，版式和图片没有保留'] : ['图片和图表只保留了标题文字'] },
        { outline: [{ title: '幻灯片 1', text: '新品发布计划' }, { title: '幻灯片 2', text: '目标人群与价格' }, { title: '幻灯片 3', text: '上线节奏：11 月内测，12 月公测' }], summary: '12 张幻灯片' }, 'text_extracted')
    }
    case 'image': {
      const heic = f.ext === 'heic' || f.ext === 'heif'
      return ok({ preview: heic ? 'converted' : 'native', extracted: 'none', model_input: 'image', limits: heic ? ['HEIC 由后端转成 JPG 后预览和发送给模型'] : [] },
        { preview_url: heic ? null : raw?.url ?? null, meta: { width: 1080, height: 1440 }, summary: heic ? 'HEIC 照片，等待转码预览' : '1080 × 1440' }, 'previewable')
    }
    case 'audio':
    case 'video': {
      const lines = [
        { start: 0, text: '好，我们先说一下这次访谈的背景。' },
        { start: 7.5, text: '用户最常提到的问题是导出太慢，尤其是超过一百页的报告。' },
        { start: 19.2, text: '第二个是权限，团队里谁能看到什么，大家不太清楚。' },
        { start: 31.8, text: '价格方面，多数人能接受专业版的定价。' },
      ]
      return ok({ preview: 'native', extracted: 'transcript', model_input: k, limits: k === 'video' ? ['不能看视频的模型只会收到转写文字'] : ['不能听音频的模型只会收到转写文字'] },
        { preview_url: raw?.url ?? null, transcript: lines, text: lines.map((l) => l.text).join(''), meta: { duration_sec: k === 'video' ? 96 : 42 * 60 + 18 }, summary: k === 'video' ? '1 分 36 秒，已转写语音' : '42 分钟，已转写' }, 'transcribed')
    }
    case 'archive': {
      const rar = f.ext === 'rar'
      return ok({ preview: 'native', extracted: 'listing', model_input: null, limits: rar ? ['RAR 目前只能列出文件，不能取出。需要时请在本机解压后上传'] : ['压缩包本身不会发给模型，请选择要取出的文件'] }, {
        entries: [
          { path: '资料/访谈提纲.md', size: 4200, kind: 'text', selectable: !rar },
          { path: '资料/用户名单.csv', size: 18200, kind: 'data', selectable: !rar },
          { path: '资料/海报初稿.png', size: 820000, kind: 'image', selectable: !rar },
          { path: '资料/合同.pdf', size: 1200000, kind: 'pdf', selectable: !rar },
          { path: '工具/setup.exe', size: 31000000, kind: 'other', selectable: false },
        ], summary: '5 个文件，2 个文件夹',
      }, 'previewable')
    }
    default:
      return { status: 'failed', progress: null, error: `不支持 .${f.ext || '无扩展名'} 文件。支持文本、数据、Office、PDF、图片、音视频和压缩包`, processing: null }
  }
}

function seedFile(sessionId: string, name: string, size: number, uploader: string, extra: Partial<SessionFile> = {}, raw?: { text?: string; url?: string }): SessionFile {
  const ext = extOf(name)
  const base: SessionFile = {
    id: uid('f_'), session_id: sessionId, name, ext, mime: '', size, kind: kindOf(name), uploader_id: uploader, uploader_name: PEOPLE[uploader]?.name ?? '',
    created_at: ago(90), status: 'parsing', progress: null, error: null, shared: true, processing: null, preview_url: null, summary: null, text: null,
    table: null, outline: null, transcript: null, entries: null, meta: {}, from_archive: null,
  }
  return { ...base, ...processFile(base, raw), ...extra }
}

/* ---------------- 会话 ---------------- */

interface Store {
  session: Session
  posts: Post[]
  tasks: Task[]
  files: SessionFile[]
  listeners: Set<(e: SessionEvent) => void>
  runnerAgents?: import('./types').RunnerAgent[]
  agentRuns?: import('./types').AgentRun[]
}
const stores = new Map<string, Store>()
const invites = new Map<string, string>() // code → session id

function newStore(s: Omit<Session, 'agent_count' | 'member_count' | 'file_count' | 'busy'>): Store {
  const st: Store = { session: { ...s, agent_count: 0, member_count: 0, file_count: 0, busy: false }, posts: [], tasks: [], files: [], listeners: new Set() }
  stores.set(s.id, st)
  return st
}
function me(): SessionMember { return { user_id: MOCK_ME.id, name: MOCK_ME.name, short: MOCK_ME.short, color: MOCK_ME.color, role: 'owner', online: true } }
function member(id: string, online: boolean): SessionMember { const p = PEOPLE[id]; return { user_id: id, ...p, role: 'member', online } }

function refreshCounts(st: Store) {
  const s = st.session
  s.agent_count = s.agents.length
  s.member_count = s.members.length
  s.file_count = st.files.filter((f) => visible(st, f)).length
  s.busy = st.tasks.some((t) => ['waiting', 'queued', 'running'].includes(t.status))
}
const visible = (_st: Store, f: SessionFile) => f.shared || f.uploader_id === MOCK_ME.id
function emit(st: Store, e: SessionEvent) {
  const copy = clone(e)
  st.listeners.forEach((l) => setTimeout(() => l(copy), 0))
}
export function mockRunnerSession(id: string) {
  return store(id).session
}

export function emitMockRunner(id: string, event: SessionEvent) {
  const st = store(id)
  if (event.type === 'runner_agents') st.runnerAgents = clone(event.runner_agents)
  if (event.type === 'agent_run') {
    st.agentRuns = [...(st.agentRuns ?? []).filter(run => run.id !== event.agent_run.id), clone(event.agent_run)]
  }
  emit(st, event)
}
function touch(st: Store, preview?: string) {
  st.session.updated_at = now()
  if (preview) st.session.last_preview = preview.replace(/[*#>\n`]/g, ' ').slice(0, 60)
  refreshCounts(st)
  emit(st, { type: 'session', session: st.session })
}

/* ---- 种子 ---- */

function seedTask(st: Store, p: Post, agentId: string, step: number, stage: string | null, content: string, extra: Partial<Task> = {}): Task {
  const t: Task = {
    id: uid('t_'), session_id: st.session.id, post_id: p.id, agent_id: agentId, stage, step, status: 'done', note: null, content, error: null,
    input_files: p.attachments.filter((a) => a.agent_ids.includes(agentId)).map((a) => a.file_id), skipped_files: [], depends_on: [],
    created_at: p.created_at, started_at: p.created_at, finished_at: p.created_at, attempt: 1, cost_cny: 0.0213, ...extra,
  }
  st.tasks.push(t)
  return t
}

function seed() {
  // 0. 主演示合作开发房间（含真实合并验证、接口意图冲突、借出验收、待复核结论）
  const pay = newStore({
    id: 'r_pay',
    title: '支付网关重构 · 冲刺 23',
    space: 'team',
    flow: 'pipe',
    owner_id: 'u_lin',
    updated_at: ago(5),
    last_preview: 'Codex：已完成退款幂等与重试改造，等待真实合并验证与审批',
    repo_url: 'https://github.com/acme/pay-gateway.git',
    repo_name: 'acme/pay-gateway',
    base_branch: 'main',
    budget_cny: 100,
    cost_cny: 38.62,
    approval_mode: 'risky_and_push',
    pending_approvals: 2,
    server_repo_configured: true,
    test_command: 'pytest -q',
    push_enabled: true,
    members: [me(), member('u_zhe', true), member('u_yu', true)],
    agents: [toSessionAgent(agents[0]), toSessionAgent(agents[1]), toSessionAgent(agents[3]), TEAM_AGENTS[0]],
  })
  const payPost: Post = {
    id: uid('p_'),
    session_id: pay.session.id,
    author_id: 'u_lin',
    content: '@资料整理 @分析 推进退款幂等与 Webhook 签名校验，合并前执行真实合并验证并关注接口意图冲突。',
    created_at: ago(25),
    flow: 'pipe',
    agent_ids: ['ag_reader', 'ag_analyst'],
    attachments: [],
    handoff_task_id: null,
  }
  pay.posts.push(payPost)
  const pt1 = seedTask(pay, payPost, 'ag_reader', 0, '规划', '已梳理 `refund.go` 与 `webhook.go` 的改动边界：\n1. 退款接口保持 `GET /api/orders#mode=detail` 兼容\n2. Webhook 签名校验新增 HMAC-SHA256 常量时间比对', { cost_cny: 0.14 })
  seedTask(pay, payPost, 'ag_analyst', 1, '编码', '已在独立 Worktree `wt/codex-refund` 完成幂等 Key 与重试退避，单测 18/18 通过，请进行真实合并验证并批准。', { depends_on: [pt1.id], cost_cny: 0.28 })
  refreshCounts(pay)

  // 1. 合作：PDF 分析 + 审查（已完成，作为最近会话展示）
  const a = newStore({ id: 'r_solo_pdf', title: 'Q3 经营报告要点核对', space: 'team', flow: 'pipe', owner_id: 'u_lin', updated_at: ago(40),
    last_preview: '审查：第 2 条把硬件收入降幅写成了 16%，原文是 6%', members: [me()], agents: [toSessionAgent(agents[1]), toSessionAgent(agents[2])] })
  const pdf = seedFile(a.session.id, '2026Q3-经营报告.pdf', 2_480_000, 'u_lin', { created_at: ago(52) })
  a.files.push(pdf)
  const p1: Post = { id: uid('p_'), session_id: a.session.id, author_id: 'u_lin', content: '读一下这份报告，列出最重要的 5 个数字和背后的风险。审查一遍再给我。',
    created_at: ago(50), flow: 'pipe', agent_ids: ['ag_analyst', 'ag_review'], attachments: [{ file_id: pdf.id, agent_ids: ['ag_analyst', 'ag_review'] }], handoff_task_id: null }
  a.posts.push(p1)
  const t1 = seedTask(a, p1, 'ag_analyst', 0, '分析', '**最重要的 5 个数字**\n\n1. 营收 4.82 亿元，同比 +18.4%（第 1 页）\n2. 硬件收入 1.12 亿元，同比 −16%（第 3 页）\n3. 毛利率 41.2%，环比 −1.3 个百分点（第 1 页）\n4. 应收账款周转天数 63 → 78 天（第 8 页）\n5. 前五大客户收入占比 34%（第 8 页）\n\n**风险**：回款变慢叠加客户集中，第四季度现金流承压。', { cost_cny: 0.0412 })
  seedTask(a, p1, 'ag_review', 1, '审查', '核对了 5 条，**4 条与原文一致**。\n\n- **有误**：第 2 条：原文第 3 页写的是硬件收入**同比下降 6%**，不是 16%。\n- **存疑**："现金流承压"是推断，报告里没有现金流数据，建议写成"可能"。\n\n其余数字和页码都对得上。', { depends_on: [t1.id], cost_cny: 0.0061 })
  refreshCounts(a)

  // 2. 合作：音频转写 + 部分失败
  const b = newStore({ id: 'r_solo_audio', title: '用户访谈录音整理', space: 'team', flow: 'direct', owner_id: 'u_lin', updated_at: ago(60 * 5),
    last_preview: '资料整理：用户最常提到的问题是导出太慢', members: [me()], agents: [toSessionAgent(agents[0]), toSessionAgent(agents[4])] })
  const audio = seedFile(b.session.id, '访谈-1124.m4a', 38_400_000, 'u_lin', { created_at: ago(60 * 5 + 3) })
  b.files.push(audio)
  const p2: Post = { id: uid('p_'), session_id: b.session.id, author_id: 'u_lin', content: '把这段访谈整理成问题清单，按出现次数排序。', created_at: ago(60 * 5),
    flow: 'direct', agent_ids: ['ag_reader', 'ag_fan'], attachments: [{ file_id: audio.id, agent_ids: ['ag_reader', 'ag_fan'] }], handoff_task_id: null }
  b.posts.push(p2)
  seedTask(b, p2, 'ag_reader', 0, null, '**问题清单**（按出现次数）\n\n1. 导出太慢，超过 100 页的报告尤其明显（00:07）\n2. 团队权限不清楚（00:19）\n3. 价格：多数人能接受专业版（00:31）\n\n> 资料整理读的是转写文字，没有听原音频。', {
    skipped_files: [], cost_cny: 0.0188 })
  seedTask(b, p2, 'ag_fan', 0, null, '', { status: 'failed', error: { code: 'quota', message: 'APIKEY.FAN 返回余额不足（模拟）。其他 Agent 的结果不受影响' }, finished_at: ago(60 * 5), cost_cny: null })
  refreshCounts(b)

  // 3. 文件样例：所有类别和状态
  const c = newStore({ id: 'r_solo_files', title: '文件格式样例', space: 'team', flow: 'direct', owner_id: 'u_lin', updated_at: ago(60 * 26),
    last_preview: '包含全部支持的文件类别和处理状态，方便检查预览界面', members: [me()], agents: [toSessionAgent(agents[0]), toSessionAgent(agents[2]), toSessionAgent(agents[3])] })
  const id = c.session.id
  c.files.push(
    seedFile(id, '会议纪要.md', 3_200, 'u_lin', {}, { text: '# 周会纪要\n\n- 单人模式先做完，合作模式下周联调\n- 文件预览要覆盖压缩包\n- APIKEY.FAN 的地址等后端确认' }),
    seedFile(id, '配置.json', 860, 'u_lin', {}, { text: '{"theme":"light","agents":["资料整理","审查"],"max_parallel":2}' }),
    seedFile(id, '月度营收.csv', 1_420, 'u_lin', {}, { text: '月份,收入(亿元),成本(亿元),毛利率\n7月,1.52,0.89,41.4%\n8月,1.61,0.95,41.0%\n9月,1.69,0.99,41.4%' }),
    seedFile(id, '渠道明细.tsv', 980, 'u_lin', {}, { text: '渠道\t订单\t退款率\n官网\t1820\t1.2%\n代理\t960\t3.4%\n电商\t2410\t2.1%' }),
    seedFile(id, '合同-扫描版.pdf', 9_800_000, 'u_lin'),
    seedFile(id, '需求说明.docx', 240_000, 'u_lin'),
    seedFile(id, '旧版预算.doc', 180_000, 'u_lin'),
    seedFile(id, '价格对比.xlsx', 52_000, 'u_lin'),
    seedFile(id, '发布计划.pptx', 4_600_000, 'u_lin'),
    seedFile(id, '海报初稿.png', 820_000, 'u_lin', {}, { url: SAMPLE_IMG('冬季新品', '#2F55E4', '#FFB547') }),
    seedFile(id, '现场照片.heic', 2_900_000, 'u_lin'),
    seedFile(id, '访谈片段.mp3', 4_100_000, 'u_lin'),
    seedFile(id, '产品演示.mp4', 48_000_000, 'u_lin'),
    seedFile(id, '资料包.zip', 33_000_000, 'u_lin'),
    seedFile(id, '旧资料.rar', 12_000_000, 'u_lin'),
    seedFile(id, '导出记录-损坏.xlsx', 4_000, 'u_lin'),
    seedFile(id, '发布会录像.mov', 412_000_000, 'u_lin', { status: 'parsing', processing: null, progress: 0.62, summary: '视频较长，转写约需 3 分钟' }),
    seedFile(id, '原始素材.webm', 96_000_000, 'u_lin', { status: 'uploading', processing: null, progress: 0.38 }),
  )
  // 413 MB 的 mov 用来展示"解析中"，不要让它因为超过 200MB 变成失败
  refreshCounts(c)

  // 4. 合作房间：阿哲在线，已有一份共享表格
  const d = newStore({ id: 'r_team_poster', title: '冬季新品海报评审', space: 'team', flow: 'direct', owner_id: 'u_lin', updated_at: ago(60 * 2),
    last_preview: '阿哲：价格表我放上来了，海报等林传', members: [me(), member('u_zhe', true)],
    agents: [toSessionAgent(agents[3]), toSessionAgent(agents[1]), TEAM_AGENTS[0]] })
  const sheet = seedFile(d.session.id, '竞品价格.xlsx', 52_000, 'u_zhe', { created_at: ago(60 * 2 + 5) })
  d.files.push(sheet)
  d.posts.push({ id: uid('p_'), session_id: d.session.id, author_id: 'u_zhe', content: '价格表我放上来了，海报等林传。@翻译 先把表头翻成英文。', created_at: ago(60 * 2),
    flow: 'direct', agent_ids: ['ag_zhe_trans'], attachments: [{ file_id: sheet.id, agent_ids: ['ag_zhe_trans'] }], handoff_task_id: null })
  seedTask(d, d.posts[0], 'ag_zhe_trans', 0, null, '| 中文 | English |\n|---|---|\n| 产品 | Product |\n| 单价 | Unit price |\n| 竞品 A | Competitor A |\n| 竞品 B | Competitor B |', { cost_cny: 0.0032 })
  invites.set('TEAM42', d.session.id)
  refreshCounts(d)
}
seed()

/* ---------------- 任务引擎 ---------------- */

const MAX_PARALLEL = 2
const STAGE: Record<Flow, (i: number, n: number) => { stage: string | null; step: number }> = {
  direct: () => ({ stage: null, step: 0 }),
  pipe: (i, n) => (n === 2 ? [{ stage: '分析', step: 0 }, { stage: '审查', step: 1 }][i]
    : i === 0 ? { stage: '规划', step: 0 } : i === n - 1 ? { stage: '审查', step: 2 } : { stage: '执行', step: 1 }),
  round: (i) => ({ stage: '第 1 轮', step: i }),
  cross: (i, n) => (i === n - 1 ? { stage: '裁判', step: 1 } : { stage: '独立回答', step: 0 }),
  debate: (i, n) => (i === n - 1 ? { stage: '裁判', step: 2 } : i % 2 === 0 ? { stage: '正方', step: 0 } : { stage: '反方', step: 1 }),
}

function agentById(st: Store, id: string) { return st.session.agents.find((a) => a.agent_id === id) }

function fileUsable(f: SessionFile, caps: AgentCapabilities | null): string | null {
  if (f.status === 'failed') return '解析失败'
  if (f.status === 'uploading' || f.status === 'parsing') return '还没处理完'
  const need = f.processing?.model_input
  if (!need) return '模型无法读取这个文件'
  if (caps && !caps.input.includes(need)) {
    if (f.processing?.extracted === 'transcript' || f.processing?.extracted === 'text') return null // 用转写或提取的文字代替
    return `模型不支持${{ text: '文字', image: '图片', audio: '音频', video: '视频' }[need]}`
  }
  return null
}

function compose(st: Store, t: Task, post: Post): string {
  const ag = agentById(st, t.agent_id)
  const files = t.input_files.map((id) => st.files.find((f) => f.id === id)).filter((f): f is SessionFile => !!f)
  const ups = t.depends_on.map((id) => st.tasks.find((x) => x.id === id)).filter((x): x is Task => !!x && x.status === 'done')
  const upNames = ups.map((u) => agentById(st, u.agent_id)?.name ?? 'Agent')
  const role = ag?.name ?? ''
  const fileLine = files.length ? `读取了 ${files.map((f) => `「${f.name}」`).join('、')}。` : ''
  const skipped = t.skipped_files.length ? `\n\n> 有 ${t.skipped_files.length} 个附件没有读取：${t.skipped_files.map((s) => s.reason).join('；')}。` : ''
  const isReport = files.some((f) => /经营|报告|q3/i.test(f.name))
  const img = files.find((f) => f.kind === 'image')

  if (/审查/.test(t.stage ?? '') || /审查/.test(role)) {
    if (!ups.length) return `${fileLine}没有上游结果可以审查，我直接检查了原始材料：\n\n- 数字和单位前后一致\n- 有 1 处说法缺少出处，建议补充页码${skipped}`
    return `核对了 ${upNames.join('、')} 的结果。${fileLine}\n\n` + (isReport
      ? '- **有误**：硬件收入写成"同比 −16%"，原文第 3 页是**同比下降 6%**。\n- **存疑**："现金流承压"是推断，报告里没有现金流数据。\n- **无误**：其余 4 个数字和页码都与原文一致。\n\n**结论**：改正第 2 条后可以使用。'
      : '- **无误**：主要结论有材料支撑。\n- **存疑**：有 1 处把"可能"写成了"一定"，建议改回原文语气。\n- 没有发现遗漏的关键点。') + skipped
  }
  if (img && /看图|vision/i.test(role + (ag?.capabilities?.input.includes('image') ? 'vision' : ''))) {
    return `看了「${img.name}」。\n\n- **主标题**"冬季新品"字号足够，但和背景蓝色的对比度偏低，远看不清。\n- 右上角的橙色圆形抢了标题的视线，建议缩小 30% 或降低饱和度。\n- 底部按钮"立即预约"没有写时间和地点，用户不知道预约什么。\n\n**建议优先改**：补充活动时间，把按钮文字改成"12 月 6 日到店预约"。${skipped}`
  }
  if (ups.length) return `接着 ${upNames.join('、')} 的结果继续。${fileLine}\n\n**补充**\n\n1. 上游结论成立，但缺少时间维度，建议补一列"出现时间"。\n2. 我把可执行的部分整理成了下一步：先改第 1 条，再找 3 位用户确认。${skipped}`
  if (isReport) return `${fileLine}\n\n**最重要的 5 个数字**\n\n1. 营收 4.82 亿元，同比 +18.4%（第 1 页）\n2. 硬件收入 1.12 亿元，同比 −16%（第 3 页）\n3. 毛利率 41.2%，环比 −1.3 个百分点（第 1 页）\n4. 应收账款周转天数 63 → 78 天（第 8 页）\n5. 前五大客户收入占比 34%（第 8 页）\n\n**风险**：回款变慢叠加客户集中，第四季度现金流承压。${skipped}`
  const q = post.content.slice(0, 40)
  return `${fileLine}关于"${q}${post.content.length > 40 ? '……' : ''}"，我从「${role}」的角度看：\n\n1. 先确认目标和衡量方式，否则后面的讨论没有标准。\n2. 材料里最值得注意的是变化最大的那一项，建议单独拿出来看。\n3. 下一步可以交给审查类 Agent 核对一遍。\n\n> 这是模拟结果。接入后端后由真实模型生成。${skipped}`
}

const failureOf = (a: SessionAgent | undefined): { code: TaskErrorCode; message: string } | null => {
  if (!a) return { code: 'internal', message: '这个 Agent 已被移出会话' }
  const map: Partial<Record<SessionAgent['health'], { code: TaskErrorCode; message: string }>> = {
    invalid_key: { code: 'invalid_key', message: `${a.name} 的 API Key 无效，请在 Agent 设置里更换密钥` },
    quota: { code: 'quota', message: `${a.name} 余额不足或已到用量上限` },
    rate_limited: { code: 'rate_limited', message: `${a.name} 请求太频繁，被服务商限流。稍后重试` },
    model_unavailable: { code: 'model_unavailable', message: `${a.name} 配置的模型不可用` },
    network: { code: 'network', message: `连不上 ${a.name} 的 API 地址` },
  }
  return map[a.health] ?? null
}

/** 调度：按 step 顺序，依赖全部完成的任务才能开始，同时最多 MAX_PARALLEL 个 */
function schedule(st: Store) {
  const running = st.tasks.filter((t) => t.status === 'running').length
  let slots = MAX_PARALLEL - running
  const ready = st.tasks.filter((t) => t.status === 'waiting' || t.status === 'queued')
  let queuedAhead = 0
  for (const t of ready) {
    const deps = t.depends_on.map((id) => st.tasks.find((x) => x.id === id))
    const failed = deps.find((d) => d && (d.status === 'failed' || d.status === 'cancelled'))
    if (failed) {
      const name = agentById(st, failed.agent_id)?.name ?? '上游'
      const note = `${name}${failed.status === 'failed' ? '失败了' : '已取消'}，重试它之后这里会自动继续`
      if (t.status !== 'waiting' || t.note !== note) { t.status = 'waiting'; t.note = note; emit(st, { type: 'task', task: t }) }
      continue
    }
    if (deps.some((d) => d && d.status !== 'done')) {
      const pending = deps.filter((d) => d && d.status !== 'done').map((d) => agentById(st, d!.agent_id)?.name ?? '上游')
      const note = `等待 ${pending.join('、')} 完成`
      if (t.status !== 'waiting' || t.note !== note) { t.status = 'waiting'; t.note = note; emit(st, { type: 'task', task: t }) }
      continue
    }
    if (slots > 0) {
      slots--
      void execute(st, t)
    } else {
      const note = `排队中，前面还有 ${running + queuedAhead} 个任务（同时最多运行 ${MAX_PARALLEL} 个）`
      queuedAhead++
      if (t.status !== 'queued' || t.note !== note) { t.status = 'queued'; t.note = note; emit(st, { type: 'task', task: t }) }
    }
  }
  refreshCounts(st)
  emit(st, { type: 'session', session: st.session })
}

async function execute(st: Store, t: Task) {
  t.status = 'running'
  t.note = null
  t.started_at = now()
  t.content = ''
  t.error = null
  emit(st, { type: 'task', task: t })
  const post = st.posts.find((p) => p.id === t.post_id)!
  const ag = agentById(st, t.agent_id)
  await sleep(700)
  if (t.status !== 'running') return
  const fail = failureOf(ag)
  if (fail) {
    t.status = 'failed'
    t.error = fail
    t.finished_at = now()
    emit(st, { type: 'task', task: t })
    return schedule(st)
  }
  const full = compose(st, t, post)
  let pos = 0
  while (pos < full.length) {
    await sleep(35)
    if (t.status !== 'running') return // 被取消：保留已输出部分
    const step = 4 + Math.floor(Math.random() * 4)
    const delta = full.slice(pos, pos + step)
    pos += step
    t.content += delta
    emit(st, { type: 'task_delta', id: t.id, delta })
  }
  t.status = 'done'
  t.finished_at = now()
  t.cost_cny = round4(full.length * 0.00011)
  emit(st, { type: 'task', task: t })
  touch(st, `${ag?.name ?? 'Agent'}：${full}`)
  schedule(st)
}

/* ---------------- 上传 ---------------- */

async function readRaw(file: File, kind: FileKind): Promise<{ text?: string; url?: string }> {
  if (kind === 'text' || kind === 'data') return { text: (await file.text()).slice(0, 200000) }
  if (['image', 'audio', 'video', 'pdf'].includes(kind)) return { url: URL.createObjectURL(file) }
  return {}
}

/* ---------------- 实现 ---------------- */

/** 模拟：阿哲 2 秒后进来并带两个 Agent，小雨 5 秒后进来，再过 2 秒点「准备好了」 */
function simulateGuests(st: Store) {
  const join = (uid: string, ms: number, readyAfter: number) => setTimeout(() => {
    const lb = st.session.lobby
    if (!lb || st.session.phase !== 'lobby' || st.session.members.some((m) => m.user_id === uid)) return
    st.session.members.push({ ...member(uid, true), joined_at: now() })
    lb.members.push({ user_id: uid, ready: false, offered: GUEST_AGENTS[uid].map((a) => a.agent_id) })
    lb.candidates.push(...GUEST_AGENTS[uid])
    touch(st)
    setTimeout(() => { const m = st.session.lobby?.members.find((x) => x.user_id === uid); if (m) { m.ready = true; touch(st) } }, readyAfter)
  }, ms)
  join('u_zhe', 2000, 1500)
  join('u_yu', 5000, 2000)
}

export function lobbyStore(id: string) { return store(id) }
export function lobbyTouch(id: string) { touch(store(id)) }
export function lobbySimulate(id: string) { simulateGuests(store(id)) }
export function mockAgentsForLobby() { return agents }
export { lobbyAgent as toLobbyAgent }

function store(id: string): Store {
  const st = stores.get(id)
  if (!st) throw new ApiError(404, 'not_found', '会话不存在或你已被移出')
  return st
}

/** 组员视角：其他人的私有文件不出现在列表里 */
const visibleFiles = (st: Store) => st.files.filter((f) => visible(st, f))


export const workspaceMock: WorkspaceApi = {
  async presets() { return delay(PRESETS) },
  async agents() { return delay(agents) },
  async preferences() {
    try {
      const raw = JSON.parse(localStorage.getItem('polylogue.mockPrefs.v1') ?? '{}')
      return delay({
        default_agent_ids: Array.isArray(raw.default_agent_ids) ? raw.default_agent_ids : [],
        session_flows: raw.session_flows && typeof raw.session_flows === 'object' ? raw.session_flows : {},
        session_targets: raw.session_targets && typeof raw.session_targets === 'object' ? raw.session_targets : {},
      })
    } catch {
      return delay({ default_agent_ids: [], session_flows: {}, session_targets: {} })
    }
  },
  async savePreferences(patch) {
    const cur = await workspaceMock.preferences()
    const next = {
      default_agent_ids: patch.default_agent_ids ?? cur.default_agent_ids,
      session_flows: { ...cur.session_flows, ...(patch.session_flows ?? {}) },
      session_targets: { ...cur.session_targets, ...(patch.session_targets ?? {}) },
    }
    try { localStorage.setItem('polylogue.mockPrefs.v1', JSON.stringify(next)) } catch { /* ignore */ }
    return delay(next)
  },
  async billing(_id, dates) {
    const end = new Date()
    const start = new Date(end.getTime() - 29 * 86400000)
    const end_date = dates?.end_date ?? end.toISOString().slice(0, 10)
    const start_date = dates?.start_date ?? start.toISOString().slice(0, 10)
    const total = { requests: 8, input_tokens: 14000, output_tokens: 3200, total_tokens: 17200,
      cache_creation_tokens: null, cache_read_tokens: 4000, actual_cost_usd: '0.120300' }
    return delay({ start_date, end_date, total, daily: [{ date: end_date, ...total }],
      models: [{ model: 'gpt-6.2-sol', ...total }], simulated: true })
  },
  async providerPricing() {
    return delay({ simulated: true, groups: [{ id: 1, name: '示例分组', rate_multiplier: '0.5', models: ['gpt-6.2-sol'] }] })
  },
  async workbenchUsage() {
    const row = { requests: 4, measured_requests: 3, priced_requests: 2, input_tokens: 1600, output_tokens: 720,
      cache_creation_tokens: null, cache_read_tokens: 250, estimated_cost_cny: 0.029 }
    return delay({ by_agent: [{ ...row, id: 'ag_analyst', name: '分析' }], by_session: [{ ...row, id: 'r_demo', name: '示例工作台会话' }] })
  },
  async createAgent(input: AgentInput) {
    const { api_key, ...rest } = input
    const preset = PRESETS.find((p) => p.id === input.provider_id)
    if (!rest.name.trim()) throw new ApiError(400, 'invalid_name', 'Agent 名称不能为空')
    if (!rest.model.trim()) throw new ApiError(400, 'invalid_model', '请填写模型 ID')
    if (preset?.needs_key !== false && !api_key?.trim()) throw new ApiError(400, 'missing_key', '请填写 API Key')
    const colors = ['#C9842F', '#14996F', '#3C78F0', '#36458F', '#8659E8', '#D6453D', '#0E8A9A']
    const a: Agent = {
      ...rest, name: rest.name.trim(), id: uid('ag_'), owner_id: MOCK_ME.id, short: rest.name.trim().slice(0, 1), color: colors[agents.length % colors.length],
      credential: api_key?.trim() ? { configured: true, hint: hint(api_key), updated_at: now() } : { configured: false, hint: null, updated_at: null },
      capabilities: capsFor(rest.model), health: 'unknown', health_message: null, checked_at: null,
    }
    agents.push(a)
    return delay(a, 300)
  },
  async updateAgent(id, patch) {
    const i = agents.findIndex((a) => a.id === id)
    if (i < 0) throw new ApiError(404, 'not_found', 'Agent 不存在')
    const modelChanged = patch.model && patch.model !== agents[i].model
    agents[i] = { ...agents[i], ...patch, short: (patch.name ?? agents[i].name).slice(0, 1) }
    if (modelChanged) { agents[i].capabilities = capsFor(agents[i].model); agents[i].health = 'unknown'; agents[i].checked_at = null }
    syncAgent(agents[i])
    return delay(agents[i], 200)
  },
  async rotateAgentKey(id, api_key) {
    const a = agents.find((x) => x.id === id)
    if (!a) throw new ApiError(404, 'not_found', 'Agent 不存在')
    if (!api_key.trim()) throw new ApiError(400, 'missing_key', '新密钥不能为空')
    a.credential = { configured: true, hint: hint(api_key), updated_at: now() }
    a.health = 'unknown'
    a.health_message = null
    syncAgent(a)
    return delay(a, 300)
  },
  async deleteAgent(id) {
    agents = agents.filter((a) => a.id !== id)
    for (const st of stores.values()) {
      if (st.session.agents.some((a) => a.agent_id === id)) { st.session.agents = st.session.agents.filter((a) => a.agent_id !== id); touch(st) }
    }
  },
  /**
   * 模拟规则（只为演示四种结果）：密钥含 bad → 密钥无效；模型 ID 含 missing → 模型不可用；
   * 密钥含 quota → 余额不足；密钥含 limit → 限流；地址为空或不是 http(s) → 连不上。其他情况成功。
   */
  async testAgent(input: AgentTestInput) {
    await sleep(900)
    const saved = input.agent_id ? agents.find((a) => a.id === input.agent_id) : undefined
    const key = input.api_key ?? (saved?.credential.configured ? 'saved' : '')
    const preset = PRESETS.find((p) => p.id === input.provider_id)
    const res = (status: AgentTestResult['status'], message: string): AgentTestResult =>
      ({ status, message, latency_ms: status === 'ok' ? 420 + Math.round(Math.random() * 500) : null, capabilities: status === 'ok' ? capsFor(input.model) : null })
    let r: AgentTestResult
    if (!/^https?:\/\/[^\s/（]+/.test(input.base_url.trim())) r = res('network', '连不上这个 API 地址。请检查地址是否完整，例如 https://example.com/v1')
    else if (preset?.needs_key !== false && !key) r = res('invalid_key', '还没有填写 API Key')
    else if (/bad/i.test(key)) r = res('invalid_key', '服务商拒绝了这个密钥（401）。请确认密钥没有过期或被删除')
    else if (/missing/i.test(input.model)) r = res('model_unavailable', `模型 ${input.model} 不存在，或当前密钥没有它的使用权限`)
    else if (/quota/i.test(key)) r = res('quota', '余额不足或已到用量上限（402 / 429 insufficient_quota）')
    else if (/limit/i.test(key)) r = res('rate_limited', '请求太频繁，被限流（429）。稍等一分钟再试')
    else r = res('ok', '连接成功')
    if (saved && !input.api_key) {
      saved.health = r.status
      saved.health_message = r.status === 'ok' ? null : r.message
      saved.checked_at = now()
      if (r.capabilities) saved.capabilities = r.capabilities
      syncAgent(saved)
    }
    return clone(r)
  },

  async sessions() {
    const list: SessionSummary[] = [...stores.values()].map((st) => { refreshCounts(st); const { members: _m, agents: _a, ...s } = st.session; return s })
    return delay(list.sort((a, b) => b.updated_at.localeCompare(a.updated_at)))
  },
  async createSession(input: CreateSessionInput) {
    const ags = input.agent_ids.map((id) => agents.find((a) => a.id === id)).filter((a): a is Agent => !!a)
    if (input.space === 'team') ags.forEach((a) => { a.shared = true })
    const repoName = input.repo_name || (input.repo_url ? input.repo_url.replace(/^.*[:/]([^/]+\/[^/]+?)(?:\.git)?$/, '$1') : '')
    const st = newStore({
      id: uid('r_'), title: input.title?.trim() || '新的合作房间', space: 'team', flow: input.flow ?? 'direct',
      owner_id: MOCK_ME.id, updated_at: now(), last_preview: '', members: [{ ...me(), joined_at: now() }], agents: [],
      repo_url: input.repo_url ?? '', repo_name: repoName, base_branch: input.base_branch ?? 'main',
      budget_cny: input.budget_cny ?? 100, cost_cny: 0, approval_mode: input.approval_mode ?? 'risky_and_push',
      phase: 'lobby' as const, policy: { ...DEFAULT_POLICY, approval_mode: input.approval_mode ?? 'risky_and_push' },
      lobby: { members: [{ user_id: MOCK_ME.id, ready: true, offered: ags.map((a) => a.id) }],
        candidates: ags.map(lobbyAgent), selected: ags.map((a) => a.id), expected_members: 3, started_at: null },
    })
    refreshCounts(st)
    return delay(st.session, 200)
  },
  async session(id) { return delay(store(id).session) },
  async renameSession(id, title) { const st = store(id); st.session.title = title.trim() || st.session.title; touch(st); return delay(st.session) },
  async updateSession(id, patch) {
    const st = store(id)
    Object.assign(st.session, patch)
    if (patch.repo_url && !patch.repo_name) {
      st.session.repo_name = patch.repo_url.replace(/^.*[:/]([^/]+\/[^/]+?)(?:\.git)?$/, '$1')
    }
    if (patch.approval_mode && st.session.policy) {
      st.session.policy = { ...st.session.policy, approval_mode: patch.approval_mode }
    }
    touch(st)
    return delay(st.session)
  },
  async deleteSession(id) { stores.delete(id) },
  async joinSession(code) {
    const sid = invites.get(code.trim().toUpperCase())
    if (!sid || !stores.has(sid)) throw new ApiError(404, 'invite_invalid', '邀请码无效或已过期。请让房主重新生成')
    return delay(store(sid).session, 400)
  },
  async createInvite(id) {
    const st = store(id)
    if (st.session.space !== 'team') throw new ApiError(400, 'solo_session', '单人会话不能邀请组员')
    const code = Array.from({ length: 6 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('')
    invites.set(code, id)
    if (st.session.phase === 'lobby') { simulateGuests(st); const inv: SessionInvite = { code, session_id: id, expires_at: null, link: `polylogue://join/${code}` }; return delay(inv) }
    // 模拟：几秒后小雨用这个邀请码加入
    if (!st.session.members.some((m) => m.user_id === 'u_yu')) {
      setTimeout(() => {
        if (!stores.has(id) || st.session.members.some((m) => m.user_id === 'u_yu')) return
        st.session.members.push(member('u_yu', true))
        touch(st)
        emit(st, { type: 'presence', online: st.session.members.filter((m) => m.online).map((m) => m.user_id) })
      }, 4000)
    }
    const inv: SessionInvite = { code, session_id: id, expires_at: new Date(Date.now() + 7 * 86400000).toISOString(), link: `polylogue://join/${code}` }
    return delay(inv)
  },
  async removeMember(id, userId) {
    const st = store(id)
    if (userId === st.session.owner_id) throw new ApiError(400, 'owner', '不能移除房主')
    st.session.members = st.session.members.filter((m) => m.user_id !== userId)
    st.session.agents = st.session.agents.filter((a) => a.owner_id !== userId)
    touch(st)
    return delay(st.session)
  },
  async addSessionAgent(id, agentId) {
    const st = store(id)
    const a = agents.find((x) => x.id === agentId)
    if (!a) throw new ApiError(404, 'not_found', 'Agent 不存在')
    if (st.session.agents.some((x) => x.agent_id === agentId)) return delay(st.session)
    if (st.session.space === 'team' && !a.shared) a.shared = true
    st.session.agents.push(toSessionAgent(a))
    touch(st)
    return delay(st.session)
  },
  async setSessionAgent(id, agentId, state) {
    const st = store(id)
    const a = st.session.agents.find((x) => x.agent_id === agentId)
    if (!a) throw new ApiError(404, 'not_found', '这个 Agent 不在会话里')
    if (!a.mine && st.session.owner_id !== MOCK_ME.id) throw new ApiError(403, 'forbidden', '只能暂停自己的 Agent')
    a.state = state
    touch(st)
    return delay(st.session)
  },
  async removeSessionAgent(id, agentId) {
    const st = store(id)
    st.session.agents = st.session.agents.filter((a) => a.agent_id !== agentId)
    // 移除后，它还没开始的任务取消；已完成的结果保留
    for (const t of st.tasks) if (t.agent_id === agentId && ['waiting', 'queued', 'running'].includes(t.status)) {
      t.status = 'cancelled'; t.note = 'Agent 已被移出会话'; t.finished_at = now(); emit(st, { type: 'task', task: t })
    }
    touch(st)
    schedule(st)
    return delay(st.session)
  },

  async uploadFile(id, file, opts: UploadOptions) {
    const st = store(id)
    const kind = kindOf(file.name)
    const f: SessionFile = {
      id: uid('f_'), session_id: id, name: file.name, ext: extOf(file.name), mime: file.type, size: file.size, kind, uploader_id: MOCK_ME.id, uploader_name: MOCK_ME.name,
      created_at: now(), status: 'uploading', progress: 0, error: null, shared: opts.shared, processing: null, preview_url: null,
      summary: null, text: null, table: null, outline: null, transcript: null, entries: null, meta: {}, from_archive: null,
    }
    st.files.push(f)
    emit(st, { type: 'file', file: f })
    // 上传进度：按文件大小模拟，最少 0.8 秒
    const steps = 8
    for (let i = 1; i <= steps; i++) {
      await sleep(Math.min(260, 100 + file.size / 2e6))
      if (opts.signal?.aborted) {
        st.files = st.files.filter((x) => x.id !== f.id)
        emit(st, { type: 'file_removed', id: f.id })
        throw new ApiError(0, 'aborted', '已取消上传')
      }
      f.progress = i / steps
      opts.onProgress?.(f.progress)
      emit(st, { type: 'file', file: f })
    }
    f.status = 'parsing'
    f.progress = null
    emit(st, { type: 'file', file: f })
    const raw = await readRaw(file, kind)
    setTimeout(() => {
      Object.assign(f, processFile(f, raw))
      emit(st, { type: 'file', file: f })
      touch(st)
    }, kind === 'audio' || kind === 'video' ? 2600 : kind === 'pdf' || kind === 'archive' ? 1600 : 900)
    touch(st)
    return clone(f)
  },
  async updateFile(id, fileId, patch) {
    const st = store(id)
    const f = st.files.find((x) => x.id === fileId)
    if (!f) throw new ApiError(404, 'not_found', '文件不存在')
    if (f.uploader_id !== MOCK_ME.id) throw new ApiError(403, 'forbidden', '只有上传者能修改共享设置')
    f.shared = patch.shared
    emit(st, { type: 'file', file: f })
    touch(st)
    return delay(f)
  },
  async deleteFile(id, fileId) {
    const st = store(id)
    st.files = st.files.filter((f) => f.id !== fileId)
    emit(st, { type: 'file_removed', id: fileId })
    touch(st)
  },
  async extractArchive(id, fileId, paths) {
    const st = store(id)
    const zip = st.files.find((f) => f.id === fileId)
    if (!zip?.entries) throw new ApiError(404, 'not_found', '压缩包不存在')
    const out: SessionFile[] = []
    for (const p of paths) {
      const e = zip.entries.find((x) => x.path === p)
      if (!e?.selectable) continue
      const name = p.split('/').pop()!
      const f = seedFile(id, name, e.size, MOCK_ME.id, { created_at: now(), shared: zip.shared, from_archive: zip.name },
        e.kind === 'image' ? { url: SAMPLE_IMG('海报初稿', '#1E9E61', '#FFE3B3') } : e.kind === 'text' ? { text: '# 访谈提纲\n\n1. 你现在怎么导出报告？\n2. 团队里谁需要看到报告？' } : e.kind === 'data' ? { text: '姓名,城市,是否付费\n王,上海,是\n李,杭州,否' } : undefined)
      st.files.push(f)
      out.push(f)
      emit(st, { type: 'file', file: f })
    }
    touch(st)
    return delay(out, 600)
  },

  async post(id, input: PostInput) {
    const st = store(id)
    if (!input.content.trim() && !input.attachments.length) throw new ApiError(400, 'empty', '消息不能为空')
    if (input.client_id) {
      const existing = st.posts.find((x) => x.author_id === MOCK_ME.id && x.client_id === input.client_id)
      if (existing) return delay(existing, 40)
    }
    const active = input.agent_ids.filter((aid) => agentById(st, aid)?.state === 'active')
    if (!active.length && input.flow !== 'direct') throw new ApiError(400, 'no_agent', '至少选择一个已启用的 Agent')
    const minimum: Partial<Record<Flow, number>> = { pipe: 2, cross: 3, debate: 3, round: 2 }
    if (active.length < (minimum[input.flow] ?? 0)) throw new ApiError(400, 'invalid_flow', `${{ direct: '', pipe: '流水线', cross: '交叉验证', debate: '辩论', round: '圆桌' }[input.flow]}至少需要 ${minimum[input.flow]} 个 Agent`)
    const p: Post = { id: uid('p_'), session_id: id, author_id: MOCK_ME.id, content: input.content, created_at: now(), flow: input.flow,
      agent_ids: active, attachments: input.attachments, handoff_task_id: input.handoff_task_id ?? null, client_id: input.client_id ?? null }
    st.posts.push(p)
    st.session.flow = input.flow
    emit(st, { type: 'post', post: p })

    const created: Task[] = []
    active.forEach((aid, i) => {
      const { stage, step } = STAGE[input.flow](i, active.length)
      const ag = agentById(st, aid)!
      const routed = input.attachments.filter((a) => a.agent_ids.includes(aid))
      const input_files: string[] = []
      const skipped_files: Task['skipped_files'] = []
      for (const r of routed) {
        const f = st.files.find((x) => x.id === r.file_id)
        if (!f) continue
        const why = fileUsable(f, ag.capabilities)
        if (why) skipped_files.push({ file_id: f.id, reason: `「${f.name}」${why}` })
        else input_files.push(f.id)
      }
      // 同一流程里，后一步依赖前一步的全部任务；接力消息依赖被接力的那条结果
      const prev = created.filter((t) => t.step === step - 1 || (input.flow === 'round' && t.step < step && t.step === step - 1))
      const depends_on = [...(input.handoff_task_id ? [input.handoff_task_id] : []), ...prev.map((t) => t.id)]
      const t: Task = { id: uid('t_'), session_id: id, post_id: p.id, agent_id: aid, stage, step, status: 'waiting', note: null, content: '', error: null,
        input_files, skipped_files, depends_on, created_at: now(), started_at: null, finished_at: null, attempt: 1, cost_cny: null }
      created.push(t)
      st.tasks.push(t)
      emit(st, { type: 'task', task: t })
    })
    touch(st, `${MOCK_ME.name}：${input.content}`)
    schedule(st)
    return delay(p, 60)
  },
  async cancelTask(id, taskId) {
    const st = store(id)
    const t = st.tasks.find((x) => x.id === taskId)
    if (!t) throw new ApiError(404, 'not_found', '任务不存在')
    if (!['waiting', 'queued', 'running'].includes(t.status)) throw new ApiError(400, 'not_cancellable', '这个任务已经结束')
    t.status = 'cancelled'
    t.note = t.content ? '已取消，保留了取消前的输出' : '已取消'
    t.finished_at = now()
    emit(st, { type: 'task', task: t })
    schedule(st)
    return delay(t)
  },
  async retryTask(id, taskId) {
    const st = store(id)
    const t = st.tasks.find((x) => x.id === taskId)
    if (!t) throw new ApiError(404, 'not_found', '任务不存在')
    if (t.status !== 'failed' && t.status !== 'cancelled') throw new ApiError(400, 'not_retryable', '只有失败或已取消的任务可以重试')
    t.attempt++
    t.status = 'waiting'
    t.error = null
    t.note = null
    t.content = ''
    t.started_at = null
    t.finished_at = null
    emit(st, { type: 'task', task: t })
    schedule(st)
    return delay(t)
  },

  connectSession(id, opts: { onEvent(e: SessionEvent): void; onStatus(s: ConnStatus, reason?: string): void }): SessionConnection {
    const st = stores.get(id)
    let closed = false
    if (!st) { setTimeout(() => opts.onStatus('closed', '会话不存在或你已被移出'), 0); return { close() {} } }
    const l = (e: SessionEvent) => {
      if (closed) return
      // 组员视角下，别人的私有文件不推送
      if (e.type === 'file' && !visible(st, e.file)) return
      opts.onEvent(e)
    }
    opts.onStatus('connecting')
    setTimeout(() => {
      if (closed) return
      st.listeners.add(l)
      opts.onStatus('open')
      refreshCounts(st)
      opts.onEvent(clone({ type: 'snapshot', session: st.session, posts: st.posts, tasks: st.tasks, files: visibleFiles(st),
        runner_agents: st.runnerAgents ?? [],
        agent_runs: (st.agentRuns ?? []).slice().sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).slice(0, 20) }))
    }, 120)
    return { close() { closed = true; st.listeners.delete(l) } }
  },

}

/** Agent 配置变化后，同步到它所在的会话（只同步公开字段） */
function syncAgent(a: Agent) {
  for (const st of stores.values()) {
    const s = st.session.agents.find((x) => x.agent_id === a.id)
    if (!s) continue
    Object.assign(s, { name: a.name, short: a.short, role: a.role, health: a.health, capabilities: a.capabilities })
    touch(st)
  }
}

