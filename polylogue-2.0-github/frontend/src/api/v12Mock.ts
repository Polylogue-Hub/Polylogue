/**
 * V12 扩展接口模拟实现（仅在 VITE_MOCK === '1' 时动态加载，不进入生产包）。
 */
import {
  ApiError,
  type ApprovalItem,
  type ComboConflictMatch,
  type ComboRun,
  type PoolAgent,
  type PrivateVerification,
  type ReviewConclusion,
  type TaskBranch,
  type TestRun,
  type WorktreeItem,
} from './types'
import type { Extension, MemoryActor, MemoryChange, MemoryItem, SessionMemory } from './v12'
import type { V12Api } from './v12client'
import { emitMockUserEvent } from './mock'
import { lobbySimulate, lobbyStore, lobbyTouch, mockAgentsForLobby, toLobbyAgent } from './workspaceMock'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const clone = <T,>(x: T): T => structuredClone(x)
const delay = async <T,>(v: T, ms = 90): Promise<T> => { await sleep(ms); return clone(v) }
const nowIso = () => new Date().toISOString()
const agoIso = (min: number) => new Date(Date.now() - min * 60000).toISOString()
const aheadIso = (min: number) => new Date(Date.now() + min * 60000).toISOString()
let n = 9000
const nid = (p: string) => `${p}${(n++).toString(36)}`
const curUid = () => localStorage.getItem('rt_mock_user') || 'u_lin'
const NAME_OF: Record<string, string> = { u_lin: '林小舟', u_zhe: '阿哲', u_yu: '小雨', u_kai: '凯文', u_legacy: '老王' }
const HIGH_RISK_KINDS = new Set(['git_merge', 'git_push', 'delete', 'budget_increase'])

function lobbyOf(id: string) {
  const st = lobbyStore(id)
  if (!st.session.lobby) throw new ApiError(409, 'not_lobby', '房间已经开始协作')
  return st
}

const branchMap = new Map<string, { active: string | null; list: TaskBranch[] }>()
function branchesOf(rid: string) {
  let entry = branchMap.get(rid)
  if (!entry) {
    const b1: TaskBranch = { id: 'br_refund', session_id: rid, title: '退款幂等与重试', branch_name: 'feat/refund-idem', base_branch: 'main', status: 'active', created_by: 'u_lin', created_at: agoIso(90), updated_at: agoIso(5) }
    const b2: TaskBranch = { id: 'br_checkout', session_id: rid, title: '订单列表模式清理', branch_name: 'feat/order-mode-clean', base_branch: 'main', status: 'active', created_by: 'u_zhe', created_at: agoIso(120), updated_at: agoIso(20) }
    const b3: TaskBranch = { id: 'br_webhook', session_id: rid, title: 'Webhook 签名校验', branch_name: 'fix/webhook-sig', base_branch: 'main', status: 'review', created_by: 'u_yu', created_at: agoIso(200), updated_at: agoIso(40) }
    const b4: TaskBranch = { id: 'br_go', session_id: rid, title: '升级 Go 1.23（旧记录）', branch_name: 'chore/go-1.23', base_branch: 'main', status: 'merged', created_by: 'u_lin', created_at: agoIso(1500), updated_at: agoIso(900) }
    entry = { active: b1.id, list: [b1, b2, b3, b4] }
    branchMap.set(rid, entry)
  }
  return entry
}

const wtMap = new Map<string, WorktreeItem[]>()
const runMap = new Map<string, TestRun[]>()
const comboMap = new Map<string, ComboRun[]>()
const pvMap = new Map<string, PrivateVerification[]>()
const reviewMap = new Map<string, ReviewConclusion[]>()

function wtsOf(rid: string): WorktreeItem[] {
  let list = wtMap.get(rid)
  if (!list) {
    list = [
      {
        id: 'wt_codex',
        session_id: rid,
        branch_id: 'br_refund',
        agent_id: 'ag_analyst',
        agent_name: 'Codex',
        agent_color: '#2f8f6f',
        owner_id: 'u_zhe',
        owner_name: '阿哲',
        worktree_branch: 'wt/codex-refund',
        base_branch: 'main',
        status: 'review',
        files_changed: 5,
        additions: 128,
        deletions: 31,
        commits_ahead: 4,
        ci_status: 'passed',
        conflict_status: 'clean',
        source: null,
        tested_sha: '9f3c21a8e4b0',
        last_run_id: 'run_901',
        last_base_sha: 'a81d0e41bc22',
        last_head_sha: '3f9a2c17de88',
        tested_without_suite: false,
        intent_uses: ['GET /api/orders#mode=detail', 'POST /api/refunds#idempotency_key'],
        intent_changes: ['POST /api/refunds#retry_after'],
        intent_alerts: [
          {
            peer_worktree_id: 'wt_gemini',
            peer_branch: 'wt/gemini-order-clean',
            change_ref: 'GET /api/orders#mode=detail',
            use_ref: 'GET /api/orders#mode=detail',
            role: 'consumer',
            summary: 'wt/gemini-order-clean 声明修改 GET /api/orders#mode=detail，可能影响 wt/codex-refund 依赖的 GET /api/orders#mode=detail',
            detected_at: agoIso(8),
          },
        ],
        diff_preview: '--- a/refund.py\n+++ b/refund.py\n@@ -58,9 +58,20 @@ def refund(req):\n-  order = repo.get(req.order_id)\n+  key = f"refund:idem:{req.idempotency_key}"\n+  if not redis.setnx(key, "1", ex=86400):\n+    return repo.last_result(req.idempotency_key)\n+  order = api.get("/api/orders", params={"mode": "detail"})',
        created_at: agoIso(30),
        updated_at: agoIso(2),
      },
      {
        id: 'wt_gemini',
        session_id: rid,
        branch_id: 'br_checkout',
        agent_id: 'ag_vision',
        agent_name: 'Gemini',
        agent_color: '#4a73d9',
        owner_id: 'u_lin',
        owner_name: '林小舟',
        worktree_branch: 'wt/gemini-order-clean',
        base_branch: 'main',
        status: 'review',
        files_changed: 3,
        additions: 64,
        deletions: 18,
        commits_ahead: 2,
        ci_status: 'passed',
        conflict_status: 'clean',
        tested_sha: '7b2e19c4d110',
        last_run_id: 'run_902',
        last_base_sha: 'a81d0e41bc22',
        last_head_sha: '6c4d88e2fa01',
        tested_without_suite: false,
        intent_uses: [],
        intent_changes: ['GET /api/orders#mode=detail'],
        intent_alerts: [
          {
            peer_worktree_id: 'wt_codex',
            peer_branch: 'wt/codex-refund',
            change_ref: 'GET /api/orders#mode=detail',
            use_ref: 'GET /api/orders#mode=detail',
            role: 'changer',
            summary: 'wt/gemini-order-clean 声明修改 GET /api/orders#mode=detail，可能影响 wt/codex-refund 依赖的 GET /api/orders#mode=detail',
            detected_at: agoIso(8),
          },
        ],
        diff_preview: '--- a/orders_api.py\n+++ b/orders_api.py\n@@ -12,6 +12,5 @@ class OrderMode(str, Enum):\n   summary = "summary"\n-  detail = "detail"\n+  full = "full"',
        created_at: agoIso(80),
        updated_at: agoIso(10),
      },
      {
        id: 'wt_legacy_manual',
        session_id: rid,
        branch_id: 'br_go',
        agent_id: 'ag_reader',
        agent_name: 'Claude',
        agent_color: '#c9744a',
        owner_id: 'u_yu',
        owner_name: '小雨',
        worktree_branch: 'chore/go-1.23',
        base_branch: 'main',
        status: 'merged',
        source: 'manual',
        merged_by_name: '林小舟',
        merged_at: agoIso(900),
        files_changed: 2,
        additions: 14,
        deletions: 6,
        commits_ahead: 1,
        ci_status: 'none',
        conflict_status: 'clean',
        diff_preview: '',
        created_at: agoIso(1200),
        updated_at: agoIso(900),
      },
    ]
    wtMap.set(rid, list)
  }
  return list
}

function runsOf(rid: string): TestRun[] {
  let list = runMap.get(rid)
  if (!list) {
    list = [
      {
        id: 'run_901',
        session_id: rid,
        worktree_id: 'wt_codex',
        target_ref: 'refs/heads/main',
        source_ref: 'refs/heads/wt/codex-refund',
        base_sha: 'a81d0e41bc22',
        head_sha: '3f9a2c17de88',
        candidate_sha: '9f3c21a8e4b0',
        recipe: 'cmd:pytest -q',
        verdict: 'passed',
        detail: '18 passed in 4.12s',
        tested_without_suite: false,
        created_by: 'u_lin',
        created_at: agoIso(5),
      },
      {
        id: 'run_902',
        session_id: rid,
        worktree_id: 'wt_gemini',
        target_ref: 'refs/heads/main',
        source_ref: 'refs/heads/wt/gemini-order-clean',
        base_sha: 'a81d0e41bc22',
        head_sha: '6c4d88e2fa01',
        candidate_sha: '7b2e19c4d110',
        recipe: 'cmd:pytest -q',
        verdict: 'passed',
        detail: '14 passed in 3.05s',
        tested_without_suite: false,
        created_by: 'u_lin',
        created_at: agoIso(12),
      },
    ]
    runMap.set(rid, list)
  }
  return list
}

function combosOf(rid: string): ComboRun[] {
  let list = comboMap.get(rid)
  if (!list) {
    list = [
      {
        id: 'cmb_demo1',
        session_id: rid,
        worktree_a_id: 'wt_codex',
        worktree_a_branch: 'wt/codex-refund',
        worktree_b_id: 'wt_gemini',
        worktree_b_branch: 'wt/gemini-order-clean',
        base_branch: 'main',
        base_sha: 'a81d0e41bc22',
        head_a_sha: '3f9a2c17de88',
        head_b_sha: '6c4d88e2fa01',
        matches: [{
          changer_id: 'wt_gemini',
          changer_branch: 'wt/gemini-order-clean',
          user_id_wt: 'wt_codex',
          user_branch: 'wt/codex-refund',
          change_ref: 'GET /api/orders#mode=detail',
          use_ref: 'GET /api/orders#mode=detail',
        }],
        combinations: {
          baseline: { verdict: 'passed', candidate_sha: 'a81d0e41bc22', output: '12 passed in 2.4s' },
          only_a: { verdict: 'passed', candidate_sha: '9f3c21a8e4b0', output: '18 passed in 4.1s' },
          only_b: { verdict: 'passed', candidate_sha: '7b2e19c4d110', output: '14 passed in 3.0s' },
          both: { verdict: 'failed', candidate_sha: 'e41a88c01234', output: 'FAILED tests/test_refund.py::test_refund_detail_mode\nHTTP 422 Unprocessable Entity: GET /api/orders?mode=detail -> invalid enum value "detail" (allowed: summary, full)' },
        },
        interaction_failure: true,
        reproducible_failure: 'FAILED tests/test_refund.py::test_refund_detail_mode\nHTTP 422 Unprocessable Entity: GET /api/orders?mode=detail -> invalid enum value "detail" (allowed: summary, full)',
        advisory_note: '接口意图声明仅作提前提醒，最终合入以真实合并后的完整测试为准',
        created_by: 'u_lin',
        created_at: agoIso(6),
      },
    ]
    comboMap.set(rid, list)
  }
  return list
}

function pvsOf(rid: string): PrivateVerification[] {
  let list = pvMap.get(rid)
  if (!list) {
    list = [
      {
        id: 'pv_done1',
        op: 'verify',
        session_id: rid,
        worktree_id: 'wt_codex',
        requester_id: 'u_zhe',
        requester_name: '阿哲',
        owner_id: 'u_yu',
        owner_name: '小雨',
        link_id: 'lnk_yu',
        candidate_sha: '9f3c21a8e4b0',
        test_suite_name: 'bank-compat-v2',
        budget_limit_cny: 10,
        status: 'completed',
        result: {
          case_id: 'bank-compat-v2',
          passed: true,
          sanitized_summary: '12/12 私有兼容性用例通过（脱敏摘要，无敏感测试数据回传）',
          commit_sha: '9f3c21a8e4b0',
        },
        stale_ignored: false,
        decision_note: '批准在隔离容器执行',
        created_at: agoIso(25),
        expires_at: aheadIso(35),
        approved_at: agoIso(22),
        claimed_at: agoIso(21),
        completed_at: agoIso(19),
        revoked_at: null,
        updated_at: agoIso(19),
      },
      {
        id: 'pv_pending',
        op: 'verify',
        session_id: rid,
        worktree_id: 'wt_gemini',
        requester_id: 'u_zhe',
        requester_name: '阿哲',
        owner_id: 'u_lin',
        owner_name: '林小舟',
        link_id: null,
        candidate_sha: '7b2e19c4d110',
        test_suite_name: 'legacy-client-smoke',
        budget_limit_cny: 15,
        status: 'pending_approval',
        result: null,
        stale_ignored: false,
        decision_note: null,
        created_at: agoIso(7),
        expires_at: aheadIso(53),
        approved_at: null,
        claimed_at: null,
        completed_at: null,
        revoked_at: null,
        updated_at: agoIso(7),
      },
      {
        id: 'pv_wait',
        op: 'verify',
        session_id: rid,
        worktree_id: 'wt_codex',
        requester_id: 'u_lin',
        requester_name: '林小舟',
        owner_id: 'u_yu',
        owner_name: '小雨',
        link_id: null,
        candidate_sha: '9f3c21a8e4b0',
        test_suite_name: 'settlement-e2e',
        budget_limit_cny: 20,
        status: 'waiting_for_owner_online',
        result: null,
        stale_ignored: false,
        decision_note: '已批准，等待小雨节点上线自动领取',
        created_at: agoIso(15),
        expires_at: aheadIso(45),
        approved_at: agoIso(12),
        claimed_at: null,
        completed_at: null,
        revoked_at: null,
        updated_at: agoIso(12),
      },
    ]
    pvMap.set(rid, list)
  }
  return list
}

function reviewsOf(rid: string): ReviewConclusion[] {
  let list = reviewMap.get(rid)
  if (!list) {
    list = [
      {
        id: 'rc_stale1',
        session_id: rid,
        worktree_id: 'wt_codex',
        owner_id: 'u_lin',
        owner_name: '林小舟',
        text: '旧客户端调用 GET /api/orders?mode=detail 仍可正常解析响应体',
        depends_files: ['refund.py', 'orders_api.py'],
        depends_apis: ['GET /api/orders#mode=detail'],
        test_case_id: 'run_901',
        verified_sha: 'a81d0e41bc22',
        status: 'needs_review',
        stale_reasons: [
          {
            from_sha: 'a81d0e41bc22',
            to_sha: '7b2e19c4d110',
            diff_range: 'a81d0e41bc22..7b2e19c4d110',
            changed_files: ['orders_api.py'],
            matched_apis: [{ change: 'GET /api/orders#mode=detail', depends: 'GET /api/orders#mode=detail' }],
            detected_at: agoIso(10),
          },
        ],
        created_by: 'u_lin',
        created_at: agoIso(60),
        updated_at: agoIso(10),
        reconfirmed_at: null,
        reconfirm_note: null,
      },
      {
        id: 'rc_valid1',
        session_id: rid,
        worktree_id: 'wt_codex',
        owner_id: 'u_zhe',
        owner_name: '阿哲',
        text: '退款幂等 Key 并发竞争下不会重复扣款，Redis 异常时有安全降级',
        depends_files: ['refund.py'],
        depends_apis: ['POST /api/refunds#idempotency_key'],
        test_case_id: 'run_901',
        verified_sha: '9f3c21a8e4b0',
        status: 'valid',
        stale_reasons: [],
        created_by: 'u_zhe',
        created_at: agoIso(14),
        updated_at: agoIso(14),
        reconfirmed_at: null,
        reconfirm_note: null,
      },
    ]
    reviewMap.set(rid, list)
  }
  return list
}

const apMap = new Map<string, ApprovalItem[]>()
function apsOf(rid: string): ApprovalItem[] {
  let list = apMap.get(rid)
  if (!list) {
    list = [
      {
        id: 'ap_merge',
        session_id: rid,
        branch_id: 'br_refund',
        worktree_id: 'wt_codex',
        run_id: 'run_901',
        agent_name: 'Codex',
        agent_color: '#2f8f6f',
        owner_id: 'u_zhe',
        owner_name: '阿哲',
        node_name: '阿哲的节点',
        kind: 'git_merge',
        risk: 'high',
        require_reauth: true,
        title: '批准真实合并到 main（绑定 #run_901）',
        command: 'git update-ref refs/heads/main 9f3c21a8e4b0 a81d0e41bc22',
        detail: '测过的候选提交 9f3c21a8 = main(a81d0e41) + wt/codex-refund(3f9a2c17)，pytest 18/18 通过',
        status: 'pending',
        requested_by: 'u_zhe',
        created_at: agoIso(4),
      },
      {
        id: 'ap_push',
        session_id: rid,
        branch_id: 'br_refund',
        agent_name: 'Codex',
        agent_color: '#2f8f6f',
        owner_id: 'u_zhe',
        owner_name: '阿哲',
        node_name: '阿哲的节点',
        kind: 'git_push',
        risk: 'high',
        require_reauth: true,
        title: 'Git Push 触发远端 CI',
        command: 'git push origin wt/codex-refund:feat/refund-idem --force-with-lease',
        detail: '将 worktree 推送到远端以触发 CI 测试',
        status: 'pending',
        requested_by: 'u_zhe',
        created_at: agoIso(2),
      },
    ]
    apMap.set(rid, list)
  }
  return list
}

const memories = new Map<string, SessionMemory>()
const memoryChanges = new Map<string, MemoryChange[]>()

function memoryActor(): MemoryActor {
  return { user_id: curUid(), user_name: NAME_OF[curUid()] ?? '林小舟', agent_name: null, run_id: null }
}

function recordMemoryChange(id: string, item: MemoryItem, action: MemoryChange['action'], by: MemoryActor, at = nowIso()) {
  if (item.scope !== 'session') return
  const changes = memoryChanges.get(id) ?? []
  changes.unshift({
    id: nid('mh_'), session_id: id, memory_id: item.id, version: item.version ?? 1,
    action, kind: item.kind, content: item.content, at, by,
  })
  memoryChanges.set(id, changes)
}
function memOf(id: string): SessionMemory {
  let m = memories.get(id)
  if (!m) {
    const planner = { user_id: 'u_yu', user_name: '小雨', agent_name: '规划', run_id: 'arun_mock_plan' }
    const reviewer = { ...planner, agent_name: '检测', run_id: 'arun_mock_review' }
    const decision: MemoryItem = {
      id: nid('m_'), scope: 'session', kind: 'decision', content: '金额一律用 int64 分，禁止 float。',
      source: { author: '规划（小雨）', run_id: planner.run_id },
      version: 2, updated_by: reviewer, created_at: agoIso(120), updated_at: agoIso(15),
      expires_at: null, superseded_by: null, pinned: true, confirmed: true, confirmed_by: null,
    }
    recordMemoryChange(id, { ...decision, version: 1, content: '金额用 int64 分。' }, 'create', planner, decision.created_at)
    recordMemoryChange(id, decision, 'update', reviewer, decision.updated_at)
    m = {
      profile: { static: ['金额一律用 int64 分，禁止 float', '外部调用统一走 pkg/httpx，带超时与熔断'], dynamic: ['正在推进退款幂等与重试', '需协调 GET /api/orders#mode=detail 兼容性'], updated_at: agoIso(8) },
      items: [
        decision,
        { id: nid('m_'), scope: 'session', kind: 'fact', content: '外部调用统一走 pkg/httpx，带超时与熔断。', source: { author: '小雨' }, created_at: agoIso(80), updated_at: agoIso(80), expires_at: null, superseded_by: null, pinned: false, confirmed: true, confirmed_by: '小雨' },
        { id: nid('m_'), scope: 'session', kind: 'decision', content: '幂等 key 写入 DB 失败时必须回滚删除 Redis key，防止重试被永久拦截。', source: { author: 'Gemini 审查' }, created_at: agoIso(10), updated_at: agoIso(10), expires_at: null, superseded_by: null, pinned: false, confirmed: false, confirmed_by: null },
      ],
      context_tokens: 2180,
    }
    memories.set(id, m)
  }
  return m
}

let extensions: Extension[] = [
  { id: 'ext_memory', kind: 'builtin', name: '共享记忆', description: '读取和写入房间共享架构约定、已确认决策与成员长期偏好。', version: '2.0', source: 'Polylogue 内置', scope: 'team', owner_name: '团队', enabled: true, agent_ids: ['ag_reader', 'ag_analyst', 'ag_review', 'ag_vision'], tools: ['memory.recall', 'memory.export'], status: 'ok', error: null, permissions: [], created_at: agoIso(9000) },
  { id: 'ext_gitlab', kind: 'mcp', name: 'GitLab', description: '查询 MR、Issue、CI 日志与仓库变更。', version: '1.2', source: 'https://mcp.acme.cn/gitlab', scope: 'team', owner_name: '林小舟', mine: true, enabled: true, agent_ids: ['ag_reader', 'ag_analyst'], tools: ['list_mr', 'get_ci_log', 'read_file'], status: 'ok', error: null, permissions: ['network'], created_at: agoIso(600) },
  { id: 'ext_pci', kind: 'skill', name: '支付合规检查', description: 'PCI-DSS 规则校验与敏感字段脱敏清单。', version: '1.4', source: '团队 SKILL.md', scope: 'team', owner_name: '林小舟', mine: true, enabled: true, agent_ids: ['ag_review'], tools: [], status: 'ok', error: null, permissions: ['files'], created_at: agoIso(400) },
]

function normalizeIntentRef(ref: string): string {
  const m = ref.trim().match(/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\/[^#\s]*)(?:#([A-Za-z0-9_.\-[\]]+)(?:=([^\s#]+))?)?$/i)
  if (!m) throw new ApiError(400, 'invalid_intent_ref', `接口意图标识格式无效：${ref}（示例：GET /api/orders#mode=detail）`)
  return `${m[1].toUpperCase()} ${m[2]}${m[3] ? `#${m[3]}${m[4] ? `=${m[4]}` : ''}` : ''}`
}

function refsConflict(ch: string, us: string): boolean {
  const parse = (r: string) => {
    const m = r.match(/^([A-Z]+)\s+([^#]+)(?:#([^=]+)(?:=(.+))?)?$/)
    return m ? { method: m[1], path: m[2], field: m[3] || null, val: m[4] || null } : null
  }
  const c = parse(ch); const u = parse(us)
  if (!c || !u || c.method !== u.method || c.path !== u.path) return false
  if (!c.field || !u.field) return true
  if (c.field !== u.field) return false
  if (!c.val || !u.val) return true
  return c.val === u.val
}

function recomputeConflicts(list: WorktreeItem[]) {
  const active = list.filter((w) => w.status !== 'merged' && w.status !== 'rejected')
  const pairs: { worktree_a_id: string; worktree_b_id: string; matches: ComboConflictMatch[] }[] = []
  list.forEach((w) => { w.intent_alerts = [] })
  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const a = active[i]; const b = active[j]
      const matches: ComboConflictMatch[] = []
      for (const ch of a.intent_changes ?? []) for (const us of b.intent_uses ?? []) {
        if (refsConflict(ch, us)) matches.push({ changer_id: a.id, changer_branch: a.worktree_branch, user_id_wt: b.id, user_branch: b.worktree_branch, change_ref: ch, use_ref: us })
      }
      for (const ch of b.intent_changes ?? []) for (const us of a.intent_uses ?? []) {
        if (refsConflict(ch, us)) matches.push({ changer_id: b.id, changer_branch: b.worktree_branch, user_id_wt: a.id, user_branch: a.worktree_branch, change_ref: ch, use_ref: us })
      }
      if (!matches.length) continue
      pairs.push({ worktree_a_id: a.id, worktree_b_id: b.id, matches })
      for (const m of matches) {
        const summary = `${m.changer_branch} 声明修改 ${m.change_ref}，可能影响 ${m.user_branch} 依赖的 ${m.use_ref}`
        a.intent_alerts!.push({ peer_worktree_id: b.id, peer_branch: b.worktree_branch, change_ref: m.change_ref, use_ref: m.use_ref, role: m.changer_id === a.id ? 'changer' : 'consumer', summary, detected_at: nowIso() })
        b.intent_alerts!.push({ peer_worktree_id: a.id, peer_branch: a.worktree_branch, change_ref: m.change_ref, use_ref: m.use_ref, role: m.changer_id === b.id ? 'changer' : 'consumer', summary, detected_at: nowIso() })
      }
    }
  }
  return pairs
}

export const mockV12: V12Api = {
  async createSessionInvite(id, ttl_days) {
    const code = Array.from({ length: 6 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('')
    const st = lobbyStore(id)
    if (st.session.phase === 'lobby') lobbySimulate(id)
    return delay({ code, session_id: id, expires_at: ttl_days == null ? null : new Date(Date.now() + ttl_days * 86400000).toISOString(), link: `polylogue://join/${code}` })
  },
  async offerAgents(id, agentIds) {
    const st = lobbyOf(id); const lb = st.session.lobby!
    const me = curUid()
    const m = lb.members.find((x) => x.user_id === me) ?? lb.members[0]
    if (m) m.offered = agentIds
    const mine = mockAgentsForLobby().filter((a) => agentIds.includes(a.id)).map(toLobbyAgent)
    lb.candidates = [...lb.candidates.filter((c) => c.owner_id !== me), ...mine]
    lb.selected = lb.selected.filter((sid) => lb.candidates.some((c) => c.agent_id === sid))
    lobbyTouch(id); return delay(st.session)
  },
  async setReady(id, ready) { const st = lobbyOf(id); const m = st.session.lobby!.members.find((x) => x.user_id === curUid()) ?? st.session.lobby!.members[0]; if (m) m.ready = ready; lobbyTouch(id); return delay(st.session) },
  async selectAgents(id, agentIds) { const st = lobbyOf(id); st.session.lobby!.selected = agentIds; lobbyTouch(id); return delay(st.session) },
  async setExpected(id, nMembers) { const st = lobbyOf(id); st.session.lobby!.expected_members = nMembers; lobbyTouch(id); return delay(st.session) },
  async setPolicy(id, patch) { const st = lobbyStore(id); st.session.policy = { ...st.session.policy!, ...patch }; if (patch.approval_mode) st.session.approval_mode = patch.approval_mode; lobbyTouch(id); return delay(st.session) },
  async startSession(id) {
    const st = lobbyOf(id); const lb = st.session.lobby!
    if (!lb.selected.length) throw new ApiError(400, 'no_agents', '至少选一个 Agent 进入协作')
    st.session.agents = lb.candidates.filter((c) => lb.selected.includes(c.agent_id)).map((c) => ({ agent_id: c.agent_id, owner_id: c.owner_id, owner_name: c.owner_name, name: c.name,
      short: c.short, color: c.color, role: c.role, model: c.model, state: 'active' as const, health: c.health, capabilities: c.capabilities, mine: c.owner_id === curUid() }))
    st.session.phase = 'active'
    lb.started_at = nowIso()
    lobbyTouch(id); return delay(st.session)
  },

  async branches(id) { const b = branchesOf(id); return delay({ active_branch_id: b.active, branches: b.list }) },
  async createBranch(id, input) {
    const b = branchesOf(id)
    if (input.branch_id) {
      const found = b.list.find((x) => x.id === input.branch_id)
      if (!found) throw new ApiError(404, 'branch_not_found', '任务分支不存在')
      if (input.status) found.status = input.status
      if (input.title) found.title = input.title
      if (input.switch !== false) b.active = found.id
      found.updated_at = nowIso()
      return delay(found)
    }
    const item: TaskBranch = { id: nid('br_'), session_id: id, title: input.title || '新任务分支', branch_name: input.branch_name || `feat/${nid('t')}`, base_branch: input.base_branch || 'main', status: input.status || 'active', created_by: curUid(), created_at: nowIso(), updated_at: nowIso() }
    b.list.unshift(item)
    if (input.switch !== false) b.active = item.id
    return delay(item)
  },
  async updateBranch(id, bid, patch) {
    const b = branchesOf(id)
    const found = b.list.find((x) => x.id === bid)
    if (!found) throw new ApiError(404, 'branch_not_found', '任务分支不存在')
    Object.assign(found, { ...(patch.title ? { title: patch.title } : {}), ...(patch.status ? { status: patch.status } : {}), updated_at: nowIso() })
    if (patch.switch) b.active = bid
    return delay(found)
  },

  async worktrees(id) { return delay(wtsOf(id)) },
  async upsertWorktree(id, input) {
    const list = wtsOf(id)
    const uid = curUid()
    const wt: WorktreeItem = {
      id: nid('wt_'),
      session_id: id,
      agent_name: input.agent_name || 'Agent',
      agent_color: '#4a73d9',
      owner_id: uid,
      owner_name: NAME_OF[uid] ?? '成员',
      worktree_branch: input.worktree_branch,
      base_branch: input.base_branch || 'main',
      status: input.status || 'coding',
      files_changed: input.files_changed || 0,
      additions: input.additions || 0,
      deletions: input.deletions || 0,
      commits_ahead: input.commits_ahead || 0,
      ci_status: input.ci_status || 'none',
      conflict_status: input.conflict_status || 'clean',
      diff_preview: input.diff_preview || '',
      intent_uses: (input.intent_uses ?? []).map(normalizeIntentRef),
      intent_changes: (input.intent_changes ?? []).map(normalizeIntentRef),
      intent_alerts: [],
      created_at: nowIso(),
      updated_at: nowIso(),
    }
    list.unshift(wt)
    recomputeConflicts(list)
    return delay(wt)
  },
  async configureMirror(id, input) {
    const st = lobbyStore(id)
    st.session.server_repo_configured = true
    if (input.remote_url) st.session.repo_url = input.remote_url
    if (input.test_command !== undefined) st.session.test_command = input.test_command
    if (input.push_enabled !== undefined) st.session.push_enabled = input.push_enabled
    lobbyTouch(id)
    return delay(st.session)
  },
  async verifyWorktree(id, wid, input) {
    const wt = wtsOf(id).find((x) => x.id === wid)
    if (!wt) throw new ApiError(404, 'worktree_not_found', 'Worktree 不存在')
    const st = lobbyStore(id)
    const cmd = input?.test_command ?? st.session.test_command ?? 'pytest -q'
    const noSuite = !cmd.trim()
    const sha = Math.random().toString(16).slice(2, 14)
    const run: TestRun = {
      id: nid('run_'),
      session_id: id,
      worktree_id: wid,
      target_ref: `refs/heads/${wt.base_branch}`,
      source_ref: `refs/heads/${wt.worktree_branch}`,
      base_sha: wt.last_base_sha || 'a81d0e41bc22',
      head_sha: wt.last_head_sha || '5c9e12ab34ff',
      candidate_sha: sha,
      recipe: noSuite ? 'merge-only' : `cmd:${cmd}`,
      verdict: 'passed',
      detail: noSuite ? '合并成功（未跑测试：未配置测试配方）' : '22 passed in 3.8s',
      tested_without_suite: noSuite,
      created_by: curUid(),
      created_at: nowIso(),
    }
    runsOf(id).unshift(run)
    wt.tested_sha = sha
    wt.last_run_id = run.id
    wt.last_base_sha = run.base_sha
    wt.last_head_sha = run.head_sha
    wt.ci_status = 'passed'
    wt.conflict_status = 'clean'
    wt.tested_without_suite = noSuite
    wt.updated_at = nowIso()
    return delay({ test_run: run, worktree: wt }, 350)
  },
  async testRuns(id, wid) {
    const all = runsOf(id)
    return delay(wid ? all.filter((r) => r.worktree_id === wid) : all)
  },
  async mergeWorktree(id, wid, opts) {
    const wt = wtsOf(id).find((x) => x.id === wid)
    if (!wt) throw new ApiError(404, 'worktree_not_found', 'Worktree 不存在')
    const st = lobbyStore(id)
    const o = typeof opts === 'string' ? { reason: opts } : (opts ?? {})
    const uid = curUid()
    if (st.session.server_repo_configured) {
      const runId = o.run_id || wt.last_run_id
      if (!runId) throw new ApiError(409, 'verification_required', '配置了服务器仓库的房间必须先通过真实合并验证再合入')
      wt.source = 'verified'
      wt.merged_sha = wt.tested_sha || '9f3c21a8e4b0'
      wt.publish_result = wt.status === 'merged' ? 'already_merged' : 'merged'
    } else {
      wt.source = 'manual'
    }
    wt.status = 'merged'
    wt.merged_by_name = NAME_OF[uid] ?? '林小舟'
    wt.merged_at = nowIso()
    wt.review_note = o.reason ?? null
    wt.updated_at = nowIso()
    return delay(wt)
  },
  async rejectWorktree(id, wid, reason) {
    const wt = wtsOf(id).find((x) => x.id === wid)
    if (!wt) throw new ApiError(404, 'worktree_not_found', 'Worktree 不存在')
    wt.status = 'rejected'
    wt.rejected_by_name = NAME_OF[curUid()] ?? '林小舟'
    wt.review_note = reason ?? '已退回修改'
    wt.updated_at = nowIso()
    return delay(wt)
  },

  async updateWorktreeIntent(id, wid, input) {
    const list = wtsOf(id)
    const wt = list.find((x) => x.id === wid)
    if (!wt) throw new ApiError(404, 'worktree_not_found', 'Worktree 不存在')
    wt.intent_uses = input.uses.filter((x) => x.trim()).map(normalizeIntentRef)
    wt.intent_changes = input.changes.filter((x) => x.trim()).map(normalizeIntentRef)
    wt.updated_at = nowIso()
    const conflicts = recomputeConflicts(list)
    return delay({ worktree: wt, conflicts })
  },
  async openapiDiff(_id, before, after) {
    const bp = (before.paths as Record<string, unknown>) || {}
    const ap = (after.paths as Record<string, unknown>) || {}
    const changes: { ref: string; change: string; detail: string }[] = []
    for (const p of Object.keys(bp)) {
      if (!(p in ap)) changes.push({ ref: `GET ${p}`, change: 'removed_operation', detail: `接口 GET ${p} 已删除或改名` })
    }
    if (!changes.length) {
      changes.push({ ref: 'GET /api/orders#mode=detail', change: 'removed_enum', detail: '接口 GET /api/orders 的 mode 移除了枚举值 detail' })
    }
    return delay({ changes, refs: changes.map((c) => c.ref) })
  },
  async comboVerify(id, input) {
    const list = wtsOf(id)
    const a = list.find((x) => x.id === input.worktree_a_id)
    const b = list.find((x) => x.id === input.worktree_b_id)
    if (!a || !b) throw new ApiError(404, 'worktree_not_found', 'Worktree 不存在')
    const pairs = recomputeConflicts(list)
    const pair = pairs.find((p) => (p.worktree_a_id === a.id && p.worktree_b_id === b.id) || (p.worktree_a_id === b.id && p.worktree_b_id === a.id))
    if (!pair) throw new ApiError(400, 'no_declared_conflict', '组合验证只针对存在接口意图冲突的一对任务执行')
    const report: ComboRun = {
      id: nid('cmb_'),
      session_id: id,
      worktree_a_id: a.id,
      worktree_a_branch: a.worktree_branch,
      worktree_b_id: b.id,
      worktree_b_branch: b.worktree_branch,
      base_branch: a.base_branch || 'main',
      base_sha: 'a81d0e41bc22',
      head_a_sha: a.last_head_sha || '3f9a2c17de88',
      head_b_sha: b.last_head_sha || '6c4d88e2fa01',
      matches: pair.matches,
      combinations: {
        baseline: { verdict: 'passed', candidate_sha: 'a81d0e41bc22', output: '12 passed in 2.3s' },
        only_a: { verdict: 'passed', candidate_sha: a.tested_sha || '9f3c21a8e4b0', output: '18 passed in 4.0s' },
        only_b: { verdict: 'passed', candidate_sha: b.tested_sha || '7b2e19c4d110', output: '14 passed in 3.1s' },
        both: { verdict: 'failed', candidate_sha: 'e41a88c01234', output: `FAILED: ${pair.matches[0].change_ref} 与 ${pair.matches[0].use_ref} 在合并后触发 422 校验错误` },
      },
      interaction_failure: true,
      reproducible_failure: `curl -i "http://localhost:8000/api/orders?mode=detail"\n# HTTP/1.1 422 Unprocessable Entity\n# {"error":{"code":"invalid_enum","message":"mode=detail removed in ${b.worktree_branch}"}}`,
      advisory_note: '接口意图声明仅作提前提醒，最终合入以真实合并后的完整测试为准',
      created_by: curUid(),
      created_at: nowIso(),
    }
    combosOf(id).unshift(report)
    return delay(report, 450)
  },
  async comboRuns(id) { return delay(combosOf(id)) },

  async privateVerifications(id) { return delay(pvsOf(id)) },
  async requestPrivateVerification(id, input) {
    const uid = curUid()
    const rec: PrivateVerification = {
      id: nid('pv_'),
      op: 'verify',
      session_id: id,
      worktree_id: input.worktree_id ?? null,
      requester_id: uid,
      requester_name: NAME_OF[uid] ?? '成员',
      owner_id: input.owner_id,
      owner_name: NAME_OF[input.owner_id] ?? '成员',
      link_id: input.link_id ?? null,
      candidate_sha: input.candidate_sha,
      test_suite_name: input.test_suite_name,
      budget_limit_cny: input.budget_limit_cny ?? 10,
      status: 'pending_approval',
      result: null,
      stale_ignored: false,
      decision_note: null,
      created_at: nowIso(),
      expires_at: aheadIso(input.ttl_minutes ?? 60),
      approved_at: null,
      claimed_at: null,
      completed_at: null,
      revoked_at: null,
      updated_at: nowIso(),
    }
    pvsOf(id).unshift(rec)
    emitMockUserEvent({ type: 'private_verify_requested', verification: rec })
    return delay(rec)
  },
  async decidePrivateVerification(id, vid, input) {
    const rec = pvsOf(id).find((x) => x.id === vid)
    if (!rec) throw new ApiError(404, 'verify_not_found', '验收申请不存在')
    if (rec.owner_id !== curUid()) throw new ApiError(403, 'forbidden', '只有验收用例主人可以审批')
    if (input.decision === 'reject') {
      rec.status = 'rejected'
      rec.decision_note = input.note ?? '已拒绝'
    } else {
      rec.status = 'queued'
      rec.approved_at = nowIso()
      rec.decision_note = input.note ?? '已批准执行'
      // 模拟 1.8 秒后 B 的节点跑完并只回传严格 4 字段脱敏结果
      setTimeout(() => {
        if (rec.status === 'revoked') return
        rec.status = 'completed'
        rec.completed_at = nowIso()
        rec.updated_at = nowIso()
        rec.result = {
          case_id: rec.test_suite_name,
          passed: true,
          sanitized_summary: '8/8 私有兼容性用例通过（隔离容器执行，无源码/用例泄露）',
          commit_sha: rec.candidate_sha,
        }
        emitMockUserEvent({ type: 'private_verify_completed', verification: clone(rec) })
      }, 1800)
    }
    rec.updated_at = nowIso()
    return delay(rec)
  },
  async revokePrivateVerification(id, vid) {
    const rec = pvsOf(id).find((x) => x.id === vid)
    if (!rec) throw new ApiError(404, 'verify_not_found', '验收申请不存在')
    if (rec.owner_id !== curUid()) throw new ApiError(403, 'forbidden', '只有用例主人可以撤销')
    rec.status = 'revoked'
    rec.revoked_at = nowIso()
    rec.updated_at = nowIso()
    return delay(rec)
  },

  async reviews(id, status) {
    const all = reviewsOf(id)
    return delay(status ? all.filter((r) => r.status === status) : all)
  },
  async createReview(id, input) {
    const uid = curUid()
    const oid = input.owner_id || uid
    const item: ReviewConclusion = {
      id: nid('rc_'),
      session_id: id,
      worktree_id: input.worktree_id ?? null,
      owner_id: oid,
      owner_name: NAME_OF[oid] ?? '成员',
      text: input.text,
      depends_files: input.depends_files ?? [],
      depends_apis: (input.depends_apis ?? []).filter((x) => x.trim()).map(normalizeIntentRef),
      test_case_id: input.test_case_id ?? null,
      verified_sha: input.verified_sha,
      status: 'valid',
      stale_reasons: [],
      created_by: uid,
      created_at: nowIso(),
      updated_at: nowIso(),
      reconfirmed_at: null,
      reconfirm_note: null,
    }
    reviewsOf(id).unshift(item)
    return delay(item)
  },
  async reconfirmReview(id, cid, input) {
    const item = reviewsOf(id).find((x) => x.id === cid)
    if (!item) throw new ApiError(404, 'review_not_found', '审阅结论不存在')
    item.status = 'valid'
    item.verified_sha = input.verified_sha
    if (input.test_case_id !== undefined) item.test_case_id = input.test_case_id
    item.reconfirm_note = input.note ?? null
    item.reconfirmed_at = nowIso()
    item.updated_at = nowIso()
    return delay(item)
  },
  async checkStaleReviews(id, input) {
    const marked: ReviewConclusion[] = []
    for (const item of reviewsOf(id)) {
      if (item.status !== 'valid') continue
      const hitFiles = (input.changed_files ?? []).filter((f) => item.depends_files.includes(f))
      const hitApis = (input.changed_apis ?? []).flatMap((ch) => item.depends_apis.filter((d) => refsConflict(ch, d)).map((d) => ({ change: ch, depends: d })))
      if (!hitFiles.length && !hitApis.length) continue
      item.status = 'needs_review'
      item.stale_reasons.push({ from_sha: item.verified_sha, to_sha: input.new_sha, diff_range: `${item.verified_sha}..${input.new_sha}`, changed_files: hitFiles, matched_apis: hitApis, detected_at: nowIso() })
      item.updated_at = nowIso()
      marked.push(item)
    }
    return delay({ marked_count: marked.length, marked })
  },

  async approvals(id) { return delay(apsOf(id)) },
  async createApproval(id, input) {
    const uid = curUid()
    const item: ApprovalItem = {
      id: nid('ap_'),
      session_id: id,
      worktree_id: input.worktree_id ?? null,
      run_id: input.run_id ?? null,
      agent_name: input.agent_name || 'Codex',
      agent_color: '#2f8f6f',
      owner_id: uid,
      owner_name: NAME_OF[uid] ?? '成员',
      node_name: input.node_name || '本机节点',
      kind: input.kind || 'shell_command',
      risk: input.risk || 'high',
      require_reauth: Boolean(input.require_reauth || HIGH_RISK_KINDS.has(input.kind || 'shell_command')),
      title: input.title,
      command: input.command,
      detail: input.detail || '',
      status: 'pending',
      requested_by: uid,
      created_at: nowIso(),
    }
    apsOf(id).unshift(item)
    return delay(item)
  },
  async decideApproval(id, aid, decision, opts) {
    const item = apsOf(id).find((x) => x.id === aid)
    if (!item) throw new ApiError(404, 'approval_not_found', '审批项不存在')
    if (item.status !== 'pending') {
      throw new ApiError(409, 'approval_resolved', `该审批项已由 ${item.decided_by_name || '其他成员'} 在 ${item.decided_device || '其他设备'} 上处理`, {
        decided_by: item.decided_by,
        decided_by_name: item.decided_by_name,
        decided_device: item.decided_device,
        decided_at: item.decided_at,
        status: item.status,
      })
    }
    const o = typeof opts === 'string' ? { note: opts } : (opts ?? {})
    const needsReauth = Boolean(item.require_reauth || HIGH_RISK_KINDS.has(item.kind))
    if (needsReauth && (decision === 'approve' || decision === 'once')) {
      if (!o.confirm_password) throw new ApiError(403, 'reauth_required', '该高风险审批需要当场输入密码确认')
      if (o.confirm_password !== 'DemoPassword1') throw new ApiError(403, 'reauth_failed', '密码验证失败（演示密码：DemoPassword1）')
    }
    const uid = curUid()
    item.status = decision === 'approve' ? 'approved' : decision === 'reject' ? 'rejected' : 'once'
    item.decision = decision
    item.decided_by = uid
    item.decided_by_name = NAME_OF[uid] ?? '林小舟'
    item.decided_device = '当前浏览器'
    item.decision_note = o.note ?? null
    item.decided_at = nowIso()
    emitMockUserEvent({
      type: 'approval_synced',
      session_id: id,
      approval_id: aid,
      status: item.status,
      decision,
      decided_by: uid,
      decided_by_name: item.decided_by_name,
      decided_device: item.decided_device,
      decided_at: item.decided_at,
      message: `已由 ${item.decided_by_name} 在 ${item.decided_device} 上${decision === 'reject' ? '已拒绝' : '已批准'}`,
    })
    return delay(item)
  },

  async memory(id) { return delay(memOf(id)) },
  async memoryHistory(id, mid) {
    memOf(id)
    return delay({ changes: (memoryChanges.get(id) ?? []).filter((c) => mid === undefined || c.memory_id === mid).slice(0, 50) })
  },
  async addMemory(id, input) {
    const m = memOf(id)
    const by = memoryActor()
    const at = nowIso()
    const confirmed = input.confirmed ?? true
    const item: MemoryItem = {
      id: nid('m_'), ...input, expires_at: input.expires_at ?? null, source: { author: by.user_name },
      created_at: at, updated_at: at, superseded_by: null, pinned: false, confirmed,
      confirmed_by: confirmed ? by.user_name : null, version: 1, updated_by: by,
    }
    m.items.unshift(item)
    recordMemoryChange(id, item, 'create', by, at)
    return delay(item)
  },
  async updateMemory(id, mid, patch) {
    const item = memOf(id).items.find((x) => x.id === mid)!
    const revised = patch.content !== undefined && patch.content !== item.content
    const by = memoryActor()
    const at = nowIso()
    const confirmed = patch.confirmed ?? (revised ? false : undefined)
    Object.assign(item, patch, { updated_at: at })
    if (confirmed !== undefined) Object.assign(item, { confirmed, confirmed_by: confirmed ? by.user_name : null })
    if (revised) {
      item.version = (item.version ?? 1) + 1
      item.updated_by = by
      recordMemoryChange(id, item, 'update', by, at)
    }
    return delay(item)
  },
  async confirmMemory(id, mid) { return mockV12.updateMemory(id, mid, { confirmed: true }) },
  async exportMemory(id) {
    const m = memOf(id)
    const md = `# POLYLOGUE\n\n## 已确认共识\n\n${m.items.filter((i) => i.confirmed !== false).map((i) => `- ${i.content}`).join('\n')}\n`
    return delay({ filename: 'POLYLOGUE.md', markdown: md })
  },
  async forgetMemory(id, mid) {
    const m = memOf(id)
    const item = m.items.find((x) => x.id === mid)
    if (!item) return
    m.items = m.items.filter((x) => x.id !== mid)
    recordMemoryChange(id, item, 'delete', memoryActor())
  },

  async agentPool() {
    const mine: PoolAgent[] = mockAgentsForLobby().map((a) => ({
      ...a, owner_name: '林小舟', owner_short: '林', owner_color: '#f4b860', mine: true, monthly_budget_cny: 500, month_cost_cny: 142.5, tags: ['架构规划', '代码审查'],
    }))
    const shared: PoolAgent[] = [
      { id: 'ag_yu_claude', owner_id: 'u_yu', owner_name: '小雨', owner_short: '雨', owner_color: '#7fd1b9', mine: false, name: 'Claude Sonnet', short: 'C', color: '#c9744a', role: '后端架构、Go 服务实现与单测编写', provider_id: 'anthropic', channel: 'official', model: 'claude-sonnet-4-5', capabilities: { input: ['text', 'image'], tools: true, context_tokens: 200000 }, health: 'ok', health_message: null, checked_at: agoIso(5), shared: true, tags: ['后端', 'Go', '测试编写'], monthly_budget_cny: 300, month_cost_cny: 148 },
      { id: 'ag_zhe_codex', owner_id: 'u_zhe', owner_name: '阿哲', owner_short: '哲', owner_color: '#9ab6ff', mine: false, name: 'Codex', short: 'X', color: '#2f8f6f', role: '功能实现、重构与 TS/React 界面开发', provider_id: 'openai', channel: 'official', model: 'gpt-5', capabilities: { input: ['text', 'image'], tools: true, context_tokens: 128000 }, health: 'ok', health_message: null, checked_at: agoIso(8), shared: true, tags: ['实现', '重构', 'TS / React'], monthly_budget_cny: 260, month_cost_cny: 241 },
    ]
    return delay([...mine, ...shared])
  },

  async extensions() { return delay(extensions) },
  async importExtension(input) {
    const name = input.mcp?.name || (input.text?.match(/^name:\s*(.+)$/m)?.[1]?.trim()) || input.url?.split('/').filter(Boolean).pop() || '新技能'
    const desc = input.text?.match(/^description:\s*(.+)$/m)?.[1]?.trim() ?? (input.kind === 'mcp' ? 'MCP 插件' : '导入的技能')
    const ext: Extension = { id: nid('ext_'), kind: input.kind, scope: input.scope ?? 'personal', owner_name: '林小舟', mine: true, name, description: desc, version: null, source: input.url ?? (input.mcp ? 'http' : '粘贴的 SKILL.md'),
      enabled: true, agent_ids: [], tools: input.kind === 'mcp' ? ['tool_a', 'tool_b'] : [], status: 'ok', error: null, permissions: input.kind === 'mcp' ? ['network'] : ['files'], created_at: nowIso() }
    extensions = [...extensions, ext]; return delay(ext, 300)
  },
  async uploadSkill(file, scope = 'personal') { return mockV12.importExtension({ kind: 'skill', scope, text: `---\nname: ${file.name.replace(/\.(zip|md)$/i, '')}\ndescription: 从 ${file.name} 导入\n---\n\n技能说明` }) },
  async updateExtension(id, patch) { extensions = extensions.map((e) => (e.id === id ? { ...e, ...patch } : e)); return delay(extensions.find((e) => e.id === id)!) },
  async removeExtension(id) { extensions = extensions.filter((e) => e.id !== id) },

  async costOverview(range) {
    const days = range === 'week' ? 7 : range === 'month' ? 26 : 60
    const by_day = Array.from({ length: days }, (_, i) => ({ date: new Date(Date.now() - (days - 1 - i) * 86400000).toISOString().slice(0, 10), cost_cny: Math.round((0.8 + Math.abs(Math.sin(i * 1.7)) * 4.2) * 100) / 100 }))
    const sessions = [
      { session_id: 'r_pay', title: '支付网关重构 · 冲刺 23', space: 'team' as const, repo_name: 'acme/pay-gateway', budget_cny: 100, updated_at: agoIso(20), agents: [
        { agent_id: 'ag_reader', name: 'Claude Opus', color: '#c9744a', owner_id: 'u_lin', owner_name: '林小舟', cost_cny: 18.42, requests: 14, priced_requests: 14, tokens: 182000, unpriced_reason: null },
        { agent_id: 'ag_analyst', name: 'Codex', color: '#2f8f6f', owner_id: 'u_zhe', owner_name: '阿哲', cost_cny: 12.61, requests: 11, priced_requests: 11, tokens: 146000, unpriced_reason: null },
        { agent_id: 'ag_vision', name: 'Gemini 2.5 Pro', color: '#4a73d9', owner_id: 'u_yu', owner_name: '小雨', cost_cny: 7.59, requests: 8, priced_requests: 8, tokens: 94000, unpriced_reason: null },
      ] },
    ].map((s) => ({ ...s, total_cny: Math.round(s.agents.reduce((a, x) => a + (x.cost_cny ?? 0), 0) * 100) / 100, requests: s.agents.reduce((a, x) => a + x.requests, 0),
      priced_requests: s.agents.reduce((a, x) => a + x.priced_requests, 0), tokens: s.agents.reduce((a, x) => a + x.tokens, 0) }))
    return delay({
      range,
      total_cny: Math.round(sessions.reduce((a, s) => a + (s.total_cny ?? 0), 0) * 100) / 100,
      unpriced_requests: 0,
      requests: sessions.reduce((a, s) => a + s.requests, 0),
      tokens: sessions.reduce((a, s) => a + s.tokens, 0),
      cache_read_tokens: 248000,
      cache_hit_ratio: 0.61,
      sessions,
      by_member: [
        { user_id: 'u_lin', name: '林小舟', color: '#f4b860', billed_cny: 27.47, triggered_cny: 31.2, requests: 25, tokens: 302000 },
        { user_id: 'u_zhe', name: '阿哲', color: '#9ab6ff', billed_cny: 15.49, triggered_cny: 12.1, requests: 20, tokens: 207000 },
        { user_id: 'u_yu', name: '小雨', color: '#7fd1b9', billed_cny: 7.59, triggered_cny: 7.25, requests: 8, tokens: 94000 },
      ],
      by_provider: [
        { provider_id: 'anthropic', cost_cny: 18.42, requests: 14, tokens: 182000 },
        { provider_id: 'openai', cost_cny: 12.61, requests: 11, tokens: 146000 },
        { provider_id: 'gemini', cost_cny: 16.64, requests: 19, tokens: 214000 },
      ],
      by_day,
    }, 180)
  },
  async allBills(dates) {
    const end = dates?.end_date ?? new Date().toISOString().slice(0, 10)
    const start = dates?.start_date ?? new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10)
    const series = (k: number) => Array.from({ length: 30 }, (_, i) => ({ date: new Date(Date.now() - (29 - i) * 86400000).toISOString().slice(0, 10), cost: Math.round(Math.abs(Math.sin(i * k)) * 80) / 100 }))
    return delay({ start_date: start, end_date: end, usd_cny_rate: 7.2, accounts: [
      { account_id: 'acc_openai', provider_id: 'openai', provider_label: 'OpenAI 官方', key_hint: '••••a91c', agent_names: ['Codex'], status: 'ok', message: null, console_url: 'https://platform.openai.com/usage', currency: 'USD', total_cost: 8.91, balance: null, requests: 188, total_tokens: 1_020_000, daily: series(0.7) },
      { account_id: 'acc_anthropic', provider_id: 'anthropic', provider_label: 'Anthropic 官方', key_hint: '••••42de', agent_names: ['Claude Opus'], status: 'ok', message: null, console_url: 'https://console.anthropic.com/settings/usage', currency: 'USD', total_cost: 14.5, balance: null, requests: 210, total_tokens: 1_450_000, daily: series(1.1) },
    ] }, 220)
  },
}
