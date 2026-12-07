# Runner 基础设施 · 第一阶段实施方案

> 规划：Claude Fable 5.2　实现：GPT Astra 6.2　审查：Fable
> 状态：待实现　日期：2026-12-06

## 0. 交接上下文

| 项 | 内容 |
| --- | --- |
| 仓库 / 目录 | `Polylogue-Hub/Polylogue`，代码在 `polylogue-2.0-github/`（下文路径均相对该目录） |
| 基线提交 | `main` @ `6915ee06a9a5cd084b1b207ee0608a979371b27c`（2.1.0） |
| 工作分支 | `feat/runner-phase1`，从上面的基线切出 |
| 已完成模块 | 账号与 RBAC、房间与文本 Agent 任务、合并验证、意图声明、借出验收、结论过期、本地联通节点（`node/agent.py`） |
| 相关路线图 | `docs/roadmap-v2.2.md` 模块 1（事件补拉）、模块 4（租约与能力卡） |
| 本阶段验收标准 | 第 13 节 |

五个阶段的总顺序：① Runner 基础设施（本文）→ ② Git 权威仓库与分支管理 → ③ 多 Agent 协作机制 → ④ 多节点执行与通信 → ⑤ 集成测试与稳定性验证。

协作规则：

- 只有 Astra 修改代码。Fable 只产出方案和审查意见，不动工作区。
- 每个任务（第 11 节 T1–T10）对应一个提交。提交说明里写清：做了什么、测试命令与结果、与本方案不一致的地方及原因。
- 方案与代码现实冲突时，先在提交说明里标注「偏离」，不要悄悄改接口。第 6 节的协议是双方契约，改动需要先更新本文。
- Fable 按第 13 节逐条审查，不通过的项回到 Astra 修复。

## 1. 目标与非目标

**目标：打通一个完整的执行闭环。** 成员在房间里下发一次 Agent 运行，自己设备上的 Runner 领取它，在隔离的 Git worktree 里驱动真实的编码 Agent（本阶段为 Codex）执行，过程事件实时回到房间，用户可以取消，结束后改动以提交的形式落在一个任务分支上，结果回写到房间。

闭环的六个环节：下发 → 领取（租约）→ 执行（Driver）→ 事件回传 → 取消 / 超时 / 掉线 → 结果落分支并回写。

**非目标（明确留给后续阶段）：**

| 不做 | 归属 |
| --- | --- |
| 把任务分支推到权威远端、登记 `wb_worktrees`、接入合并验证 | 阶段 2 |
| 把运行接入发帖流程（direct / pipe / cross 等协作流）、Agent 间委托、人工审批往返 | 阶段 3 |
| 掉线后改派其他 Runner、多 Runner 调度打分、WebSocket 传输、把别人的 Runner 借给自己用 | 阶段 4 |
| 预算计费（运行消耗的是成员自己的 CLI 订阅，本阶段只记录用量，不扣房间预算） | 阶段 3 |
| 修改 `node/agent.py`、`links.py`、`merge_verify.py` | 不在本阶段 |

## 2. 现状与约束

这些是读代码确认过的事实，实现时必须遵守。

1. **服务端 Agent 只会产出文本。** `Workbench.execute_task()` 调一次模型接口、输出上限 3800 token，不读写仓库（`backend/app/workbench_state.py:792`）。Runner 是全新能力，不是对它的改造。
2. **后端是单进程内存状态。** WebSocket 连接表、调度都在 `Workbench` 实例里；uvicorn 以 `--workers 1` 启动。本阶段不改变这一点。
3. **存储是文档库用法。** 通用表 `records(collection, key, value JSON)` 加少量关系表，单连接加 `RLock`，写入走 `db.transaction()`（`backend/app/db.py`）。
4. **`run_id` 已被占用。** 它指 `test_runs.id`，出现在 `WorktreeAction`、`ApprovalCreate`、审批记录里。`session` 指房间。所以本方案的实体叫 **AgentRun**，字段名一律用 `agent_run_id`，URL 用 `agent-runs`。
5. **Caddy 的限制**（`deploy/Caddyfile`）：`/api/*` 请求体上限 256 KB；转发时删除 `Authorization` 头（设备凭据必须放自定义头）；可选的网关 Basic 认证在 Caddy 层完成。
6. **同源检查**（`backend/app/main.py:71`）：带 `Origin` 头且不同源的非 GET 请求返回 403。Runner 不发 `Origin`，不受影响。
7. **`public()` 约定**：记录里以 `_` 开头的键不会返回给前端（`workbench_state.py:119`）。敏感字段沿用这个约定。
8. **权限必须走 `can()`**（`backend/app/permissions.py`），并为每条规则配测试，参照 `tests/test_rbac_wp2.py`。
9. **前端 reducer 没有 `default` 分支**（`frontend/src/state/workspace.tsx:123`）。收到未知类型的 WebSocket 事件时状态会变成 `undefined` 并崩溃。新增事件类型前必须先补上 `default: return s`。
10. **后端镜像没有 git 和 docker**（`backend/Dockerfile`）。本阶段后端不需要 git（git 操作都在 Runner 侧），所以不受影响；阶段 2 必须处理。
11. **现有联通节点的语义不同。** `links` / `link_jobs` 是按房间、按搭档配对，人在终端三次确认，提示词上限 4000 字。Runner 另起一套实体，不复用也不改动它们。这与 `roadmap-v2.2.md` 4.3 节「扩展 link_jobs」的写法不一致，T10 里更新路线图说明。

## 3. 关键设计决定

| # | 决定 | 理由 |
| --- | --- | --- |
| D1 | Runner 跑在成员自己的设备上，后端只做控制面 | 仓库、CLI 登录态、私有文件都在成员机器上；后端容器 `cap_drop: ALL` 且不该执行模型生成的命令。T3 Code 同样坚持「执行留在拥有工作区的环境里」 |
| D2 | Runner 用 Python 3.11+ 且只用标准库，放在顶层 `runner/` | 与 `node/agent.py` 的零依赖约定一致；Codex 与 Claude Code 的接入都是子进程加 JSONL，标准库足够 |
| D3 | Runner ↔ 后端用 HTTPS 长轮询加批量 POST，不用 WebSocket | 标准库没有 WebSocket 客户端；Caddy 与单进程后端都支持长轮询；WebSocket 留到阶段 4 |
| D4 | Driver 适配器边界：上层只读 Driver 声明的能力，不按名字分支 | T3 Code 的核心约束。本阶段两个 Driver：`mock`（确定性，测试用）与 `codex` |
| D5 | Codex 走 `codex app-server`（stdio 上的 JSONL JSON-RPC），不走 `codex exec --json` | app-server 支持中断和审批请求，阶段 3 要用；本机 0.144.5 已实测握手成功（附录 B） |
| D6 | 每次运行一个独立 git worktree，放在仓库目录之外；主检出不动 | 隔离并发运行；worktree 里只有已提交的文件，主检出里未跟踪的 `.env` 之类不会暴露给 Agent |
| D7 | 事件分两类：持久事件带序号入库；流式增量只广播不入库 | 与路线图「不记录流式增量」一致；T3 Code 同样只把增量发给正在看的客户端 |
| D8 | 序号由服务端分配；Runner 用自己的 `client_seq` 做幂等去重 | 服务端自己也要写事件（排队、取消、终态），序号必须单点分配 |
| D9 | 租约加 fencing token 现在就做，但掉线只判失败不改派 | 字段一次到位，阶段 4 不用迁移；本阶段每个运行只指定一个 Runner，无处可改派 |
| D10 | 只允许把运行派给**自己的** Runner | 「谁能在我机器上执行代码」本阶段只有本人，授权模型最简单 |
| D11 | 权限模式只用 Driver 原生支持的：`read_only` 与 `workspace_write`，不提供完全放开 | T3 Code 的原则：不模拟不存在的权限模式。沙箱不可用时运行失败，绝不降级为完全放开 |
| D12 | 运行对房间全体成员可见 | 与公开任务一致；私有运行留到阶段 3 |

## 4. 总体架构

```mermaid
flowchart LR
    subgraph 成员设备
        R[Runner 进程<br/>supervisor]
        D[Driver<br/>mock / codex]
        W[(git worktree<br/>~/.polylogue-runner/worktrees)]
        R --> D --> W
    end
    subgraph 服务端
        A[runner_api.py<br/>设备侧 + 用户侧端点]
        S[runner_service.py<br/>状态机 · 租约 · 回收]
        DB[(SQLite<br/>wb_runners · wb_agent_runs<br/>agent_run_events)]
        WB[Workbench.send<br/>房间 WebSocket]
        A --> S --> DB
        S --> WB
    end
    UI[浏览器 / 桌面端] -->|REST| A
    WB -->|agent_run* 事件| UI
    R -->|hello · claim 长轮询<br/>events · complete| A
```

一次成功运行的时序：

```mermaid
sequenceDiagram
    participant U as 用户
    participant B as 后端
    participant R as Runner
    participant D as Driver
    U->>B: POST /sessions/{rid}/agent-runs
    B-->>U: 201 queued（广播 agent_run）
    R->>B: POST /runner/v1/claim（长轮询）
    B-->>R: agent_run + lease(fencing_token)
    R->>R: git worktree add -b work_branch
    R->>D: start(spec, cwd)
    loop 每 ≤5 秒
        D-->>R: 事件 / 增量
        R->>B: POST events（同时续租）
        B-->>U: agent_run_event / agent_run_delta
        B-->>R: acked_client_seq, cancel_requested
    end
    D-->>R: 结束
    R->>R: git add -A && commit，统计 diff，移除 worktree
    R->>B: POST complete（status, result）
    B-->>U: agent_run（succeeded）
```

## 5. 数据模型

### 5.1 `wb_runners`（records 集合）

```json
{
  "id": "rn_<32hex>",
  "owner_id": "u_…", "owner_name": "林",
  "name": "林的台式机",
  "created_at": "…", "revoked_at": null, "last_seen_at": null,
  "protocol": 1, "runner_version": "0.1.0",
  "device": {"name": "DESKTOP-01", "os": "windows-x86_64"},
  "drivers": [{"name": "codex", "version": "0.144.5", "available": true,
               "capabilities": {"interrupt": true, "approvals": true, "resume": false}}],
  "workspaces": [{"id": "ws_3f9a2c11b0d4", "name": "Polylogue", "default_branch": "main"}],
  "slots": 1,
  "_token_hash": "<sha256>"
}
```

`device`、`drivers`、`workspaces` 是 Runner 自报的，只用于展示和下发前校验，不作为授权依据。每个用户最多 5 个未撤销的 Runner。

### 5.2 `wb_agent_runs`（records 集合，带 `session_id` 以复用 `Store.room_records`）

```json
{
  "id": "arun_<32hex>",
  "session_id": "<房间 id>",
  "created_by": "u_…", "created_by_name": "林",
  "runner_id": "rn_…", "runner_name": "林的台式机", "runner_owner_id": "u_…",
  "workspace_id": "ws_…", "workspace_name": "Polylogue",
  "driver": "codex", "model": null,
  "prompt": "…",
  "base_ref": "main",
  "work_branch": "polylogue/arun/<id 的后 8 位>",
  "policy": {"mode": "workspace_write", "timeout_s": 1800},
  "status": "queued",
  "error": null,
  "cancel_requested_at": null, "cancel_requested_by": null,
  "attempt": 0,
  "last_seq": 0, "events_truncated": false,
  "result": null, "usage": null,
  "client_id": null,
  "created_at": "…", "claimed_at": null, "started_at": null, "finished_at": null,
  "_lease": null,
  "_last_client_seq": 0
}
```

- `status` 取值：`queued`、`claimed`、`running`、`succeeded`、`failed`、`cancelled`。前三个是活跃态。
- `_lease`：`{"fencing_token": 1, "expires_at": "…"}`。
- `error`：`{"code": "…", "message": "…"}`，错误码见 6.5。
- `result`（成功、失败、取消都可能有，只要 worktree 已建立）：

```json
{"base_sha": "…", "head_sha": "…", "work_branch": "…", "no_changes": false,
 "commits": 1, "files_changed": 3, "additions": 40, "deletions": 2,
 "diff_preview": "≤20000 字符", "final_message": "≤30000 字符"}
```

- `usage`：`{"input_tokens", "output_tokens", "cached_input_tokens"}`，Driver 拿不到时为 `null`。

### 5.3 `agent_run_events`（新关系表，形状与现有 `messages` 表一致）

```sql
CREATE TABLE IF NOT EXISTS agent_run_events (
    run_id TEXT NOT NULL, seq INTEGER NOT NULL, value TEXT NOT NULL,
    PRIMARY KEY (run_id, seq)
);
```

每个运行最多 5000 条持久事件；超出后服务端照常确认但丢弃，并把 `events_truncated` 置真。

## 6. 协议 v1

错误响应沿用现有格式 `{"error": {"code", "message", "detail"?}}`。

### 6.1 设备侧端点（Runner 调用）

认证：请求头 `X-Polylogue-Runner: <runner_id>.<secret>`。令牌在创建 Runner 时生成一次：`f"{runner_id}.{secrets.token_urlsafe(32)}"`，库里只存 `auth.session_hash(token)`，比较用 `secrets.compare_digest`，写法参照 `links.authenticate_node`。

每个设备侧请求都要重新校验：Runner 未撤销、主人未被禁用。不满足返回 `401 runner_token`。

| 端点 | 请求 | 响应 |
| --- | --- | --- |
| `POST /api/runner/v1/hello` | `{protocol, runner_version, device, drivers, workspaces, slots, active_agent_run_ids}` | `{runner: {id, name, owner_id}, protocol: 1, server_time, limits: {claim_wait_s: 20, heartbeat_s: 5, lease_ttl_s: 60, max_events_per_batch: 100, max_body_bytes: 200000}}` |
| `POST /api/runner/v1/claim` | `{wait_s}`（0–20） | `{agent_run: null}` 或 `{agent_run: {id, session_id, driver, model, prompt, workspace_id, base_ref, work_branch, policy, attempt}, lease: {fencing_token, ttl_s}}` |
| `POST /api/runner/v1/agent-runs/{id}/events` | `{fencing_token, events: [...], deltas: [...]}` | `{acked_client_seq, cancel_requested, lease_ttl_s}` |
| `POST /api/runner/v1/agent-runs/{id}/complete` | `{fencing_token, last_client_seq, status, result, error, usage}` | 运行的公开视图 |

规则：

- **hello**：`protocol` 不是 1 返回 `409 protocol_unsupported`。保存自报信息并刷新 `last_seen_at`。该 Runner 名下处于 `claimed` / `running`、但不在 `active_agent_run_ids` 里的运行，立即判为 `failed(runner_lost)`：Runner 重启后进程已经没了，不重放。
- **claim**：刷新 `last_seen_at`。取该 Runner 名下最早的 `queued` 运行，前提是它的活跃运行数小于 `slots`，且运行的创建者仍是房间成员。命中后在一个事务里：`status=claimed`、`attempt += 1`、`fencing_token` 在上一次的基础上加 1、`expires_at = now + 60s`、写入 `run.claimed` 事件。没有可领的就等待，最长 `wait_s` 秒，期间被新运行唤醒。
- **events**：既上报事件也续租，空批次就是纯心跳。
  - `fencing_token` 不匹配，或运行已是终态：`409 lease_lost`。Runner 必须立刻终止 Driver 并放弃该运行。
  - `client_seq` 小于等于 `_last_client_seq` 的事件静默忽略（重放安全）。剩下的必须从 `_last_client_seq + 1` 起连续，否则 `409 seq_gap`，`detail.expected` 给出期望值。
  - 收到第一条 `run.started` 时把 `status` 从 `claimed` 改为 `running` 并记 `started_at`。
  - `deltas` 不入库，直接广播。
- **complete**：`status` 只能是 `succeeded`、`failed`、`cancelled`。`last_client_seq` 必须等于 `_last_client_seq`，否则 `409 seq_gap`（先把事件发完）。成功后写入 `run.terminal` 事件、清空 `_lease`、记 `finished_at`。同一个运行用相同负载重复提交返回 200 和同一份记录；负载不同返回 `409 run_closed`。

### 6.2 用户侧端点

认证沿用 `current_user`（会话 Cookie）。

| 端点 | 说明 |
| --- | --- |
| `POST /api/runners` `{name}` | 201，`{runner, token}`。令牌只在这里出现一次，响应头加 `Cache-Control: no-store` |
| `GET /api/runners` | 我的 Runner 列表，附 `online`（`last_seen_at` 在 45 秒内） |
| `DELETE /api/runners/{id}` | 204。置 `revoked_at`；名下活跃运行判为 `failed(runner_revoked)` |
| `POST /api/sessions/{rid}/agent-runs` `{runner_id, workspace_id, driver, model?, prompt, base_ref?, mode?, timeout_s?, client_id?}` | 201，运行的公开视图 |
| `GET /api/sessions/{rid}/agent-runs?limit=50` | 按创建时间倒序，不含事件 |
| `GET /api/sessions/{rid}/agent-runs/{id}` | 单个运行 |
| `GET /api/sessions/{rid}/agent-runs/{id}/events?after_seq=0&limit=200` | `{events, last_seq, status}`，用于首次加载和断线补拉 |
| `POST /api/sessions/{rid}/agent-runs/{id}/cancel` | `queued` 直接变 `cancelled`；`claimed` / `running` 记 `cancel_requested_at` 并等 Runner 收尾；终态返回 `409 run_closed` |

创建运行时的校验，按顺序：

1. 用户是房间成员，房间不在大厅阶段（复用 `require_active`）。
2. `can(user, "agent_run.create", room=room, runner=runner)`：Runner 存在、未撤销、主人就是本人。
3. Runner 在线，否则 `409 runner_offline`。
4. `driver` 在 Runner 自报的列表里且 `available`，否则 `400 driver_unavailable`。`workspace_id` 在自报列表里，否则 `400 workspace_unknown`。
5. `prompt` 去空白后 1–15000 字符。`base_ref` 缺省取房间的 `base_branch` 或 `main`，必须匹配 `merge_verify.VALID_BRANCH_RE`。`mode` 缺省 `workspace_write`。`timeout_s` 缺省 1800，范围 60–7200。
6. 房间内活跃运行不超过 3 个，否则 `409 too_many_runs`。
7. 带 `client_id` 时，同一用户同一房间重复提交返回已存在的记录（参照发帖的去重写法）。

新增权限项（`permissions.py`）：

| 动作 | 规则 |
| --- | --- |
| `runner.manage` | `runner.owner_id == user.id` |
| `agent_run.create` | 用户是房间成员，且 `runner.owner_id == user.id` |
| `agent_run.view` | 用户是房间成员 |
| `agent_run.cancel` | 用户是运行的创建者或房主 |

审计（`db.append_audit`）：`runner.create`、`runner.revoke`、`agent_run.create`、`agent_run.cancel`。

### 6.3 房间 WebSocket 事件

经 `Workbench.send(rid, …)` 广播给房间全体成员：

| type | 负载 | 时机 |
| --- | --- | --- |
| `agent_run` | `{agent_run}` | 运行创建，以及任何状态或结果变化 |
| `agent_run_event` | `{agent_run_id, event}` | 每条持久事件入库后 |
| `agent_run_delta` | `{agent_run_id, item_id, channel, text}` | 流式增量，不入库 |

`snapshot` 里增加 `agent_runs`：最近 20 条，不含事件。

### 6.4 事件模型

持久事件的公共字段：`{seq, at, type, …}`。Runner 上报时带 `client_seq`，服务端入库时换成 `seq`。

| type | 产生方 | 负载 |
| --- | --- | --- |
| `run.queued` | 服务端 | — |
| `run.claimed` | 服务端 | `runner_name, attempt` |
| `run.started` | Runner | `driver, driver_version, model, base_sha, work_branch` |
| `item.started` | Runner | `item` |
| `item.completed` | Runner | `item`（完整终值） |
| `request.resolved` | Runner | `request: {id, kind, summary, decision: "declined", reason: "policy"}` |
| `usage` | Runner | `usage` |
| `warning` | Runner | `message` |
| `run.cancel_requested` | 服务端 | `by` |
| `run.terminal` | 服务端 | `status, error` |

`item` 的形状：

```json
{"id": "…", "kind": "command", "status": "completed",
 "title": "pytest -q", "text": null,
 "command": "pytest -q", "exit_code": 0, "output_tail": "≤4000 字符",
 "files": null}
```

- `kind`：`agent_message`、`reasoning`、`command`、`file_change`、`tool_call`、`web_search`、`other`。
- `status`：`in_progress`、`completed`、`failed`、`declined`。
- `files`（仅 `file_change`）：`[{"path": "相对路径", "change": "add|modify|delete"}]`。
- `text` 上限 8000 字符，`output_tail` 上限 4000 字符，超出由 Runner 截断并保留尾部。

增量：`{"item_id", "channel": "text" | "output", "text"}`。Runner 按 200 毫秒合并后再发。

限额：单批最多 100 条事件、64 条增量，请求体不超过 200 KB（Caddy 上限是 256 KB）。

Runner 发出的任何文本在出站前做两件事：把 worktree 的绝对路径前缀替换成 `.`；抹掉 Runner 令牌本身。

### 6.5 运行错误码

| code | 含义 | 判定方 |
| --- | --- | --- |
| `not_claimed` | 排队 10 分钟没被领取 | 服务端回收 |
| `runner_lost` | 租约过期，或 Runner 重启后不再持有该运行 | 服务端 |
| `runner_revoked` | Runner 被撤销 | 服务端 |
| `workspace_invalid` | 工作区不是 git 仓库，或已不存在 | Runner |
| `base_ref_not_found` | 基准分支解析不到 | Runner |
| `branch_exists` | 任务分支已存在 | Runner |
| `driver_unavailable` | CLI 没装、没登录或沙箱不可用 | Runner |
| `driver_failed` | Agent 自身报错结束 | Runner |
| `usage_limit` | 额度或限流 | Runner |
| `timeout` | 超过 `policy.timeout_s` | Runner |
| `protocol_error` | Driver 输出无法解析 | Runner |
| `internal` | 其他 | Runner |

## 7. 状态机与租约

```text
queued ──claim──▶ claimed ──run.started──▶ running ──complete──▶ succeeded | failed | cancelled
  │                  │                        │
  │ 用户取消          └── 租约过期 ────────────┴──▶ failed(runner_lost)
  ▼
cancelled            claimed / running 时用户取消：只置 cancel_requested_at，
                     由 Runner 中断 Driver 后 complete(status=cancelled)
queued 超过 10 分钟 ──▶ failed(not_claimed)
```

- 所有状态变更都在 `db.transaction()` 里先重读再写。
- 租约 60 秒；Runner 持有租约期间至少每 5 秒发一次 events（有内容就 1 秒一发）。因此取消的传达延迟不超过 5 秒。
- 回收：后端启动一个后台循环，每 5 秒调用一次 `reap(db, instant)`，处理租约过期和排队超时。`reap` 接收时间参数，测试时注入时间，不要真的睡眠。
- 终态不可再变。任何对终态运行的 events / complete 都返回 `409`（complete 的幂等重放除外）。
- 取消已请求、但 Runner 在 60 秒内既没心跳也没 complete：按租约过期处理，状态是 `failed(runner_lost)`，不是 `cancelled`。

## 8. Runner 进程设计

### 8.1 目录

```text
runner/
├── README.md
├── polylogue_runner/
│   ├── __main__.py      # CLI：login / workspace / doctor / run
│   ├── config.py        # ~/.polylogue-runner/config.json
│   ├── client.py        # HTTP 客户端，可注入 transport
│   ├── protocol.py      # 事件构造、截断、脱敏、限额
│   ├── supervisor.py    # hello → claim → 执行 → complete 主循环
│   ├── workspace.py     # git worktree 准备与收尾
│   ├── proc.py          # 子进程启动、进程树终止、stderr 尾部
│   └── drivers/
│       ├── base.py      # Driver 接口与注册表
│       ├── mock.py
│       ├── jsonrpc.py   # stdio 上的 JSONL JSON-RPC 客户端
│       └── codex.py
└── tests/
    └── fixtures/protocol/   # 协议夹具，后端测试也读它
```

### 8.2 命令行

```bash
python -m polylogue_runner login --server https://polylogue.example.com   # 交互输入令牌
python -m polylogue_runner workspace add <仓库路径> [--name 名称]
python -m polylogue_runner doctor      # 检查 git、各 Driver、服务器连通
python -m polylogue_runner run [--once] [--enable-mock]
```

- 服务器地址必须是 HTTPS。只有 `--local-http` 且主机是 `127.0.0.1` 或 `localhost` 时允许 HTTP（写法参照 `node/agent.py`）。
- HTTP 客户端禁止跟随重定向。
- 可选网关认证：环境变量 `POLYLOGUE_GATEWAY_USER` / `POLYLOGUE_GATEWAY_PASSWORD`，有值时附带 Basic 头。
- 配置文件创建时用 `0o600`。Windows 上该权限位无效，依赖用户目录自身的 ACL，在 README 里说明。
- 工作区 id：`"ws_" + sha256(真实路径)[:12]`。服务端只拿到 id 和名称，拿不到本机路径。
- `mock` Driver 只有带 `--enable-mock` 时才上报。

### 8.3 Driver 接口

```python
@dataclass(frozen=True)
class DriverInfo:
    name: str
    version: str | None
    available: bool
    capabilities: dict        # {"interrupt": bool, "approvals": bool, "resume": bool}
    detail: str = ""          # 不可用时的原因，给 doctor 用

@dataclass(frozen=True)
class RunSpec:
    agent_run_id: str
    prompt: str
    model: str | None
    mode: str                 # "read_only" | "workspace_write"
    timeout_s: int

@dataclass(frozen=True)
class DriverOutcome:
    status: str               # "completed" | "failed" | "interrupted"
    final_message: str
    usage: dict | None
    error: dict | None        # {"code", "message"}

class EventSink(Protocol):    # 线程安全
    def emit(self, type: str, **payload) -> None: ...
    def delta(self, item_id: str, channel: str, text: str) -> None: ...

class RunHandle(Protocol):
    def wait(self, timeout: float | None = None) -> DriverOutcome | None: ...
    def interrupt(self) -> None: ...   # 优雅中断，可重复调用
    def kill(self) -> None: ...        # 终止整个进程树

class Driver(Protocol):
    name: str
    def probe(self) -> DriverInfo: ...
    def start(self, spec: RunSpec, cwd: Path, sink: EventSink) -> RunHandle: ...
```

约束（多数来自 T3 Code 踩过的坑，见附录 A）：

- `probe` 必须是被动的：只查可执行文件和版本，不开会话、不触发登录、不启动 MCP。
- 每条终止路径（正常结束、中断、Agent 报错、进程退出）都要把仍处于 `in_progress` 的 item 收尾成 `completed` 或 `failed`。
- 过早的中断会被 Agent 忽略：`interrupt()` 在 Driver 确认回合已开始之前被调用时，先记下，等回合开始信号到达后再发；5 秒内没等到就直接 `kill()`。
- 额度和限流类错误归为 `usage_limit`，不要混进 `driver_failed`。
- 子进程环境里去掉所有 `POLYLOGUE_` 开头的变量。
- 启动子进程用 `shutil.which` 解析出的绝对路径，不用 `shell=True`。POSIX 上 `start_new_session=True` 并用 `os.killpg`；Windows 上 `CREATE_NEW_PROCESS_GROUP` 并用 `taskkill /PID <pid> /T /F`。
- 保留 stderr 最后 8 KB，进程异常退出时把其中的错误行放进 `error.message`。

### 8.4 一次运行的执行流程（`supervisor.py`）

1. `claim` 拿到运行与租约，启动后台线程：每秒把缓冲的事件和增量发出去，至少每 5 秒发一次；响应里 `cancel_requested` 为真就触发中断；遇到 `409 lease_lost` 就 `kill()` 并放弃。
2. `workspace.prepare`：
   - 按 `workspace_id` 找到本机仓库。找不到或不是 git 仓库：`workspace_invalid`。
   - 解析 `base_ref`：先 `refs/heads/<base_ref>`，再 `refs/remotes/origin/<base_ref>`。本阶段不联网 fetch。解析不到：`base_ref_not_found`。
   - `work_branch` 已存在：`branch_exists`。
   - `git worktree add -b <work_branch> <runner_home>/worktrees/<agent_run_id> <base_sha>`。
3. 发出 `run.started`，调用 `driver.start`，以 `timeout_s` 为上限等待结果。超时：`interrupt()` → 等 10 秒 → `kill()` → `timeout`。
4. `workspace.finalize`（只要 worktree 建立过就执行，不论成功、失败还是取消）：
   - `git add -A`；有暂存改动就提交，提交说明 `polylogue: agent run <id>`。
   - 记录 `head_sha`；用 `git diff --numstat <base_sha> HEAD` 统计；生成截断到 20000 字符的 `diff_preview`。
   - `git worktree remove --force`。任务分支保留。
5. 把剩余事件发完，再 `complete`。状态映射：Driver `completed` → `succeeded`；`interrupted` 且服务端请求过取消 → `cancelled`；其余 → `failed`。

所有 git 调用统一带上：`-c core.hooksPath=<os.devnull> -c commit.gpgsign=false`，环境变量 `GIT_TERMINAL_PROMPT=0`，每条命令设超时。提交身份用仓库已有的 git 配置；没有配置时用 `Polylogue Runner <runner@polylogue.invalid>`。

Runner 启动时：执行 `git worktree prune`，清掉 `worktrees/` 下不属于活跃运行的残留目录，然后 `hello`（`active_agent_run_ids` 为空）。

### 8.5 `mock` Driver

用于自动化测试。提示词以 `mock:` 开头时，后面是 JSON 脚本，逐步执行：

```json
{"steps": [
  {"message": "开始"},
  {"command": "echo hi", "output": "hi\n", "exit_code": 0},
  {"write": "notes/a.txt", "content": "hello\n"},
  {"sleep": 30},
  {"fail": {"code": "driver_failed", "message": "boom"}}
]}
```

`sleep` 必须能被 `interrupt()` 立即打断。提示词不以 `mock:` 开头时，写入 `POLYLOGUE_MOCK.md` 并回显提示词。

### 8.6 `codex` Driver

启动 `codex app-server`（stdio），每行一个 JSON 对象，不带 `Content-Length` 头。步骤 1–3 已在本机 0.144.5 实测，4–7 只核对过 schema，实现时以本机生成的 schema 为准：`codex app-server generate-json-schema --out <目录>`。

1. 发 `{"id":1,"method":"initialize","params":{"clientInfo":{"name":"polylogue-runner","title":"Polylogue Runner","version":"<版本>"}}}`，收到结果后发通知 `{"method":"initialized"}`。
2. 发 `thread/start`：`{"cwd": <worktree>, "sandbox": "workspace-write" 或 "read-only", "approvalPolicy": "never", "ephemeral": true, "model": <可选>}`，取结果里的 `thread.id`。
3. 发 `turn/start`：`{"threadId", "input": [{"type": "text", "text": <prompt>}]}`，取回合 id。
4. 处理通知：

   | Codex 通知 | 映射 |
   | --- | --- |
   | `turn/started` | 标记回合已开始（中断的前提） |
   | `item/started`、`item/completed` | `item.started`、`item.completed`，类型映射见下表 |
   | `item/agentMessage/delta` | 增量，`channel: "text"` |
   | `item/commandExecution/outputDelta` | 增量，`channel: "output"` |
   | `thread/tokenUsage/updated` | `usage`（节流，最多每 5 秒一条） |
   | `error`、`warning` | `warning` |
   | `turn/completed` | 结束。`turn.status` 为 `completed` / `interrupted` / `failed` |
   | 其余 | 忽略 |

   | Codex item 类型 | `kind` |
   | --- | --- |
   | `agentMessage` | `agent_message`（`text`） |
   | `reasoning` | `reasoning`（只取 summary） |
   | `commandExecution` | `command`（`command`、`exitCode`、`aggregatedOutput` 的尾部） |
   | `fileChange` | `file_change`（`changes` → `files`） |
   | `mcpToolCall`、`dynamicToolCall`、`collabAgentToolCall` | `tool_call` |
   | `webSearch` | `web_search` |
   | `userMessage`、`hookPrompt` | 丢弃 |
   | 其余 | `other` |

5. 处理服务端发来的请求（带 `id` 和 `method`）：`item/commandExecution/requestApproval`、`item/fileChange/requestApproval` 等审批类一律回复拒绝；不认识的方法回复 JSON-RPC 错误 `-32601`。每次都发一条 `request.resolved`。`approvalPolicy: "never"` 下正常不会收到审批请求，这是兜底。
6. 中断：回合开始后发 `turn/interrupt`：`{"threadId", "turnId"}`。
7. 回合结束后关闭 stdin，等 5 秒，仍未退出就终止进程树。最后一条 `agentMessage` 的文本作为 `final_message`。

`probe`：只执行 `codex --version`。

## 9. 后端改动清单

| 文件 | 改动 |
| --- | --- |
| `backend/app/db.py` | 新增 `agent_run_events` 表与方法：`append_run_event`、`run_events(run_id, after_seq, limit)`、`delete_run_events(run_id)` |
| `backend/app/runner_service.py`（新） | 状态机纯函数、租约、`reap(db, instant)`、公开视图、`purge_room_agent_runs` |
| `backend/app/runner_api.py`（新） | `runner_router`：6.1 与 6.2 的全部端点；`RunnerHub`（按 Runner 的 `asyncio.Event`，用于唤醒长轮询） |
| `backend/app/permissions.py` | 新增 6.2 的 4 个权限项 |
| `backend/app/main.py` | 挂载路由；lifespan 里创建 `RunnerHub`、启动回收循环（用 `workbench.spawn`） |
| `backend/app/workbench_state.py` | `Workbench` 增加 `snapshot_extras` 钩子列表，`snapshot()` 合并各钩子的返回值。不要从这里导入 `runner_service` |
| `backend/app/workbench_api.py` | 只改 `delete_session`：调用 `purge_room_agent_runs`。改动控制在 10 行以内 |

不改：`links.py`、`private_verify.py`、`merge_verify.py`、`node/`。

## 10. 前端改动清单

| 文件 | 改动 |
| --- | --- |
| `src/state/workspace.tsx` | reducer 补 `default: return s`；状态里增加 `agentRuns`，处理 `agent_run`；`snapshot` 读取 `agent_runs` |
| `src/api/types.ts` | `Runner`、`AgentRun`、`AgentRunEvent`、`AgentRunItem`；扩展 `SessionEvent` |
| `src/api/runner.ts`（新）与 `runnerMock.ts`（新） | 6.2 的接口，以及 `VITE_MOCK=1` 下的最小模拟实现；在 `api/index.ts` 里按现有方式切换 |
| `src/pages/Settings.tsx` | 「我的 Runner」区块：新建（令牌只显示一次，附启动命令）、列表（在线状态、Driver、工作区）、撤销 |
| `src/components/AgentRunPanel.tsx`（新） | 工作台右侧新标签「运行」：新建表单、运行列表、实时事件流、取消按钮、结果卡片 |
| `src/pages/Workbench.tsx` | 挂载新标签 |

事件流的行为要求：打开面板或 WebSocket 重连后，用 `GET …/events?after_seq=<已有最大 seq>` 补齐，按 `seq` 去重；增量只追加到对应 item 的显示文本上，收到 `item.completed` 后以终值为准。

## 11. 任务清单

按顺序实现，每个任务一个提交。开始前先确认基线是绿的：`cd backend && python -m pytest -q`、`cd node && python -m unittest -q`、`cd frontend && npm run typecheck`。

| # | 任务 | 交付 | 完成标准 |
| --- | --- | --- | --- |
| T1 | 协议夹具 | `runner/tests/fixtures/protocol/` 下的 JSON：hello、claim 响应、events 批次、complete 的请求与响应样例，覆盖第 6 节全部字段 | 夹具字段与本文一致 |
| T2 | 存储与状态机 | `db.py` 新表；`runner_service.py`；单元测试 | 第 7 节的每条转移和每条拒绝路径都有测试，时间靠注入 |
| T3 | 设备侧 API | hello / claim / events / complete、令牌认证、`RunnerHub`、回收循环 | 用夹具驱动的接口测试通过；`wait_s=0` 时不阻塞 |
| T4 | 用户侧 API | Runner 增删查、运行的创建 / 查询 / 补拉 / 取消、权限、审计、WebSocket 广播、`snapshot_extras`、房间删除清理 | 权限矩阵逐条有测试；现有后端测试全部保持通过 |
| T5 | Runner 骨架 | `config`、`client`（可注入 transport）、`protocol`、`proc`、`supervisor`、`mock` Driver、CLI | `cd runner && python -m unittest -q` 通过 |
| T6 | 工作区 | `workspace.py` 的 prepare / finalize / 启动清理 | 用临时仓库测试：主检出的 HEAD、暂存区、工作树状态全程不变 |
| T7 | 端到端闭环 | `backend/tests/test_runner_loop.py`：`TestClient` 加真实 `Supervisor`（transport 注入）加 `mock` Driver 加临时 git 仓库 | 第 13 节 A2–A5 全部自动化 |
| T8 | Codex Driver | `jsonrpc.py`、`codex.py`；用录制的真实协议帧做回放测试；`doctor` 检查 | 回放测试通过；按第 13 节 A8 手工验收一次并记录结果 |
| T9 | 前端 | 第 10 节 | `npm run typecheck && npm run build` 通过；`VITE_MOCK=1` 下面板可用 |
| T10 | 文档 | `runner/README.md`、根 `README.md` 项目结构、`CHANGELOG.md`、`docs/roadmap-v2.2.md` 4.3 节加一段说明（Runner 用独立实体实现租约） | — |

关于 T8 的回放夹具：对真实 Codex 跑一次最小任务，把 stdout 的 JSONL 原样存成夹具（先检查并去掉其中的本机路径和账号信息），测试里把夹具喂给 `jsonrpc.py` 的读取端。手写的协议帧是在猜线上行为，不要以它为主。

## 12. 测试计划

| 层 | 位置 | 覆盖 |
| --- | --- | --- |
| 状态机单元测试 | `backend/tests/test_runner_service.py` | 转移、租约、fencing、回收、幂等 |
| 接口测试 | `backend/tests/test_runner_api.py` | 认证、权限矩阵、校验、限额、补拉、WebSocket 广播 |
| Runner 单元测试 | `runner/tests/` | 协议截断与脱敏、`mock` Driver、进程树终止、工作区、JSON-RPC 读写、Codex 回放 |
| 端到端 | `backend/tests/test_runner_loop.py` | 成功、取消、失败、租约丢失、重放 |
| 回归 | 现有全部 | 后端与节点的现有测试（README 记为 51 项与 3 项，以基线实跑为准）、前端类型检查与构建 |

测试约定：沿用 `WorkbenchTestCase` 的建号方式（`tests/test_workbench.py`）；需要 git 的测试参照 `tests/test_merge_verify_wp3.py`；不依赖网络，不依赖本机装有 Codex。

## 13. 阶段验收标准

Fable 审查时逐条核对。

| # | 标准 | 验证方式 |
| --- | --- | --- |
| A1 | 全部自动化测试通过，现有测试数量不减少 | 后端 `pytest`、节点与 Runner 的 `unittest`、前端 `typecheck` 与 `build` |
| A2 | 成功闭环：创建运行后状态依次经过 `queued → claimed → running → succeeded`；持久事件的 `seq` 从 1 连续递增；第一条 Runner 事件是 `run.started`，最后一条是 `run.terminal` | 端到端测试 |
| A3 | 结果落在 Git 上：任务分支存在，其提交以 `base_sha` 为祖先，包含 `mock` 写入的文件；worktree 目录已移除；主检出的 HEAD、暂存区、工作树状态与运行前一致 | 端到端测试 |
| A4 | 取消：运行中取消后状态变为 `cancelled`，Driver 进程树已退出，已产生的改动仍提交在任务分支上；排队中取消直接变 `cancelled` | 端到端测试 |
| A5 | 租约：领取后不再心跳，时间推进超过 60 秒，回收后状态为 `failed(runner_lost)`；此后用旧令牌发 events 或 complete 都得到 `409 lease_lost`，记录不变 | 端到端测试 |
| A6 | 幂等：同一批事件重发不产生重复记录；complete 以相同负载重发返回 200；序号不连续得到 `409 seq_gap` | 接口测试 |
| A7 | 授权：非成员不能创建或查看；不能把运行派给别人的 Runner；撤销后的令牌得到 401；同房间其他成员能看不能取消（房主除外） | 接口测试 |
| A8 | 真实 Codex：在一个示例仓库里下发「在 README 末尾追加一行说明」，界面上能看到流式消息和命令事件，结束后任务分支上有对应提交 | 手工，结果写进 T8 的提交说明 |
| A9 | 安全：事件里没有 Runner 令牌和 worktree 绝对路径；Runner 的 git 调用全部禁用钩子；子进程环境里没有 `POLYLOGUE_` 变量；服务端拿不到本机仓库路径 | 单元测试加代码审查 |
| A10 | 兼容：`links.py`、`private_verify.py`、`merge_verify.py`、`node/` 无改动；`workbench_api.py` 改动不超过 10 行；前端在收到未知 WebSocket 事件类型时不崩溃 | `git diff --stat` 加代码审查 |

## 14. 风险与待确认

| # | 风险 | 对策 |
| --- | --- | --- |
| R1 | `codex app-server` 标注为 experimental，协议可能随版本变化 | `doctor` 输出版本；实现以本机生成的 schema 为准；回放夹具注明录制版本；必要时退回 `codex exec --json` 作为备选 Driver |
| R2 | Windows 上 Codex 的 `workspace-write` 沙箱可能需要先做系统级设置（schema 里有 `windowsSandbox/setupStart` 与 `windowsSandbox/readiness`），本机尚未验证 | T8 首先验证。不可用时运行以 `driver_unavailable` 失败并给出提示，绝不改用完全放开 |
| R3 | Codex 会加载成员的个人配置：实测 `thread/start` 读入了 `~/.codex/AGENTS.md` 并启动了 6 个 MCP 服务 | 本阶段接受，并在 `run.started` 之后发一条 `warning` 说明加载了用户级配置。隔离方案留到阶段 3 |
| R4 | 事件量大的运行挤占单连接 SQLite | 增量不入库；单运行 5000 条上限；批量写在一个事务里 |
| R5 | 已打开的旧页面在升级后收到新事件类型而崩溃 | T9 补 `default` 分支；旧页面刷新即恢复 |
| R6 | Runner 运行期间用户在主检出里切分支或改基准分支 | worktree 基于领取时解析出的 `base_sha`，不受影响；`result.base_sha` 如实记录 |

需要项目负责人确认的三点（未确认前按下面的默认值实现）：

1. 运行内容对房间全体成员可见（D12）。
2. 本阶段只能派给自己的 Runner（D10）。
3. 本阶段不推送、不登记 `wb_worktrees`，结果停在 Runner 本机的任务分支上，由阶段 2 接续。

## 15. 为后续阶段预留

| 预留 | 用途 |
| --- | --- |
| `attempt`、`_lease.fencing_token` | 阶段 4 的掉线改派与防双写 |
| `request.resolved` 事件与 Driver 的 `approvals` 能力位 | 阶段 3 把审批请求转成 `wb_approvals` 往返 |
| `result.head_sha`、`work_branch` | 阶段 2 推送到权威仓库并登记 worktree |
| 端点路径里的 `v1` 与 `hello` 的 `protocol` | Runner 与服务端独立升级 |
| `GET …/events?after_seq=` | 与路线图模块 1 的房间事件补拉对齐 |
| `client.py` 的可注入 transport | 阶段 4 换成 WebSocket 传输 |

## 附录 A：T3 Code 参考索引

只借鉴设计，不复制代码。来源：`pingdotgg/t3code` 的 `main` 分支，2026-12-06 读取。

| 借鉴点 | 出处 |
| --- | --- |
| 执行留在拥有工作区的环境里，客户端只经认证 RPC 控制 | `docs/internals/01_architecture.md` |
| 命令被确认只代表意图已提交；外部 I/O 不进数据库事务；进程丢失后的副作用作废而不重放 | 同上 |
| 回合结束与后续收尾（检查点、diff）是两个里程碑 | 同上 |
| 适配器边界：上层读能力不读名字；只声明真实支持的能力；不模拟权限模式；每个请求都能被拒绝 | `docs/internals/03_providers.md` |
| 健康探测必须被动；过早的 Stop 会被忽略；每条终止路径都要收尾；额度错误单独分类 | 同上 |
| 用真实录制的协议帧做回放测试 | 同上 |
| 归一化事件的切分：item 更新、命令输出增量（不持久化）、运行时请求、回合终态 | `packages/provider-core/src/server/ProviderAdapter.ts` 的 `ProviderAdapterV2Event` |
| stderr 尾部保留与错误行摘录 | `packages/effect-codex-app-server/src/_internal/stdio.ts` |
| 按进程组发信号 | `packages/provider-core/src/server/processGroup.ts` |
| Codex 以 `app-server` 子命令启动 | `apps/server/src/provider/codexLaunchArgs.ts` |
| 权限模式的用户语义 | `docs/user/permission-modes.md` |

## 附录 B：Codex app-server 实测记录

环境：Windows 11，`codex-cli 0.144.5`。只做了握手和建线程，没有发起回合，不消耗模型额度。

```text
→ {"id":1,"method":"initialize","params":{"clientInfo":{"name":"…","title":"…","version":"0.0.1"}}}
← {"id":1,"result":{"userAgent":"…","codexHome":"…","platformFamily":"windows","platformOs":"windows"}}
→ {"method":"initialized"}
→ {"id":2,"method":"thread/start","params":{"cwd":"…","sandbox":"read-only","approvalPolicy":"never","ephemeral":true}}
← {"id":2,"result":{"thread":{"id":"01a24ac6-…","status":{"type":"idle"},…},"model":"gpt-6.2-sol","approvalPolicy":"never",…}}
← {"method":"thread/started","params":{…}}
← {"method":"mcpServer/startupStatus/updated","params":{…}}   （共 6 个 MCP 服务）
```

从 `codex app-server generate-json-schema` 核对到的要点：

- 客户端请求里与本阶段相关的：`initialize`、`thread/start`、`turn/start`、`turn/interrupt`。
- `turn/start` 必填 `threadId` 与 `input`；`turn/interrupt` 必填 `threadId` 与 `turnId`。
- `sandbox` 取值：`read-only`、`workspace-write`、`danger-full-access`。`approvalPolicy` 取值：`untrusted`、`on-request`、`never`。
- `turn/completed` 里 `turn.status` 取值：`completed`、`interrupted`、`failed`、`inProgress`。
- 服务端会主动发来的请求共 10 种，审批类包括 `item/commandExecution/requestApproval`、`item/fileChange/requestApproval`、`item/permissions/requestApproval`。
