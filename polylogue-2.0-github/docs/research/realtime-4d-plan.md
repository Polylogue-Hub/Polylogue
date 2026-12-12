# Polylogue 多人多机交互与即时性调研及最小可行方案（Issue #10）

> 对应任务：[Polylogue-Hub/Polylogue#10](https://github.com/Polylogue-Hub/Polylogue/issues/10)
> 原型分支：`feat/realtime-4d-prototype`（不改动 `main`，审核通过后可按下方 4 个独立 PR 分批合入）
> 架构约束：严格遵守 `docs/runner/roadmap.md` 的「去繁就简」与「Git 权威库交给 GitHub、默认保持单机 SQLite 无外部强依赖」原则。

---

## 一、前期技术调研：围绕「连续、高效、主动、持久」四个维度

老师给出的下一代个人/协作 Agent 四维框架（**连续、高效、主动、持久**），恰好对应 Polylogue 当前从“提交级异步接力”迈向“多人多机即时协作”的四个核心断层：

### 1. 连续（Continuity）——跨设备、跨轮次不割裂
- **核心问题**：成员在电脑端、移动端 PWA、Work 区与 Chat 区、以及 A → B「接着做」跨轮次切换时，容易出现上下文断裂，每次发起运行都像新开一个失忆的一次性脚本。
- **主流方案对比**：
  - *重方案（全量对话注入 / 全量代码镜像）*：token 膨胀快、延迟高，且违背 `docs/runner/roadmap.md`“不反复注入完整对话历史”的原则。
  - *轻方案（结构化交接摘要 + 置顶共享记忆 + 标准化入口协议）*：
    1. 每次「接着做」自动附带上一轮的轻量交接摘要（接手自谁、任务分支、交接文档路径、改动规模）；
    2. 仅自动注入房间内**已置顶且已确认（pinned + confirmed）**的少量关键约定（控长度上限），其余长记忆仍由 Agent 按需经 MCP/Memory API 主动查读；
    3. 中期可通过 **ACP（Agent Client Protocol）** 与外部 IDE / 聊天工具打通，让成员在熟悉界面里始终面向同一个 Agent。
- **结论**：先落地轻量“跨轮次延续头 + 置顶共享约定注入”（零依赖、立竿见影），二期再对接 IDE/第三方入口。

### 2. 高效（Efficiency）——多任务并行不阻塞 + 运行中即时纠偏
- **核心问题**：
  1. Polylogue 后端 `runner_service.py` 已经支持 `runner["slots"]` 并发判定，且 `workspace.py` 已为每次运行创建独立 `worktrees/<run_id>`，但本机 Runner 的 `supervisor.py` 写死了 `slots=1` 且同步串行执行，一个长任务会阻塞同一台电脑上的其他任务。
  2. 运行中若 Agent 跑偏，成员目前只能「干等跑完再接着做」或「硬取消重来」，缺少运行中插话纠偏（Mid-run Steering）。
- **技术可行性**：
  - 本机并行：利用已有独立 Git worktree 隔离，将 `Supervisor` 改为可配置多槽位（`--slots N` / `POLYLOGUE_RUNNER_SLOTS`，默认保持 `1` 向后兼容），互不踩文件。
  - 运行中插话：**Codex App Server JSON-RPC 2.0 原生支持 `turn/steer` 与 `turn/interrupt`**，而 `codex.py` 已经接入 `codex app-server` 并实现了 `turn/interrupt`。只需在心跳响应中下发 `steers` 队列并通过 `acked_steer_id` 确认消费，即可在不重构通信底座的前提下实现“运行中插话改方向”。

### 3. 主动（Proactivity）——观察环境事件、该出手时出声、没事保持安静
- **核心问题**：目前协作完全被动（人手动 `@` 才动）。两位成员的本机 Agent 并行改同一个仓库时，互相不知道对方正在动哪些文件，冲突往往拖到 `git push` 或 GitHub PR 才暴露。
- **业界共识（Quiet Notification / 克制主动原则）**：
  - 主动能力的头号大敌是**告警疲劳（刷屏）**；
  - 正确做法是：**监听真实环境事件 → 无异常时保持 100% 安静 → 只有真正命中高价值信号（如跨运行修改同一文件、交接推送完成、离线被 `@`）时才精准提醒**。
- **技术可行性**：
  - `codex.py` 与 `mock.py` 已经在运行过程中实时上报 `item.started` / `item.completed`（`kind="file_change"`，带 `files: [{path, change}]`）。
  - 服务端无需额外依赖，只要在收到 `file_change` 时比对**同一房间内其他活跃运行**的 `active_files`：无重叠则完全静默，出现重叠则仅发一条去重的 `file_overlap` 轻量提醒。

### 4. 持久（Persistence）——常驻在线 + 断线不丢消息 + 异常恢复
- **核心问题**：
  1. `workbench_state.py` 当前用进程内队列发 WebSocket 消息，事件无单调序号 `seq`，断线重连只能推全量 `snapshot`，断网期间事件丢失、界面闪烁；
  2. 服务重启或 Runner 异常断网时缺乏断点补拉和自动守护恢复。
- **技术可行性**：
  - 完全贴合 `docs/roadmap-v2.2.md` 模块 1：在 SQLite 增加 `room_events(room, seq, type, visibility, value, created_at)` 表（过滤掉高频 `*_delta` 与 `presence` 避免日志膨胀），WS 重连携带 `?after_seq=<cursor>` 时仅补发漏掉的可见事件 + `replay_done`，并配 `GET /api/sessions/{rid}/events` HTTP 兜底。
  - 二期可补齐本机 Runner 系统级常驻脚本（Windows 计划任务 / Linux systemd）与可选 `pywebpush` 离线推送。

---

## 二、市面上同类项目与可复用开源代码调研（含 Apache-2.0 协议核查）

Polylogue 采用 **Apache-2.0** 协议，下表核查了主流竞品与可复用开源组件的代码复用价值及许可证兼容性：

| 项目 / 库 | 定位与特点 | 开源协议 | 与 Apache-2.0 兼容性 | 对 Polylogue 的处置结论 |
|---|---|---|---|---|
| **ACP (`agentclientprotocol`)** | Zed 与 JetBrains 共建的 Agent-编辑器 JSON-RPC 2.0 通用协议（含 Python/TS SDK） | **Apache-2.0** | ✅ 完全兼容 | **二期直接复用**：作为通用 Driver 接口，后续低成本接入 Claude Code / OpenCode / 其他 CLI Agent |
| **Codex App Server (`turn/steer`)** | OpenAI Codex 原生 JSON-RPC 双向控制协议（`turn/steer` / `turn/interrupt`） | 已有运行协议 | ✅ 直接调用（不引入代码） | **本期直接落地**：已在 `codex.py` 接入 `turn/steer` 实现运行中插话 |
| **Alook (`alookai/alook`)** | 开源多人多机 Agent 聊天室（TS + Cloudflare DO + 本地 `@alook/cli` 守护进程） | **Apache-2.0** | ✅ 完全兼容 | **借鉴思路**：技术栈不同（TS/CF vs Python/SQLite），重点借鉴其本地隐私清洗与 WS+队列混合推送设计 |
| **Omnigent (`omnigent`)** | Databricks 开源的多 CLI 编排 meta-harness，支持分享实时会话读写链接 | **Apache-2.0** | ✅ 完全兼容 | **借鉴思路**：借鉴其多 Agent 角色路由与读写权限分级设计 |
| **watchdog (Python)** | 跨平台文件系统变更监听库 | **Apache-2.0** | ✅ 完全兼容 | **按需引入**：若未来接入不上报 `file_change` 的 CLI Driver，可用它监听 worktree 实时文件改动 |
| **Yjs** | 成熟的 JS CRDT 实时协同编辑框架 | **MIT** | ✅ 完全兼容（保留版权声明） | **仅用于轻量协同文档**：不用于替代 Git 代码版本，未来若做多人共编共享记忆/会议纪要可直接复用 |
| **pywebpush** | Python Web Push (VAPID) 加密推送库 | **MPL-2.0** | ⚠️ 文件级兼容（可作可选依赖） | **二期作为 optional extra 引入**（`pip install .[push]`），不修改其源码文件即不影响主项目 Apache-2.0 |
| **Zed 编辑器 (`zed-industries/zed`)** | Rust 原生多人协作编辑器 | **GPLv3**（GPUI 为 Apache-2.0） | ❌ GPLv3 不可直接拷贝进 Apache-2.0 | **不可拷贝代码**：仅参考交互范式 |
| **Zed Delta (`delta.dev`)** | 基于 CRDT/DeltaDB 的多机实时代码协同环境 | 闭源商业 SaaS | ❌ 不可复用 | **太重且闭源**：自研版本层违背 Polylogue“不替代 Git”原则 |
| **Kylon (`kylon.io`) / Coshell (`coshell.ai`)** | 商业团队 Agent 聊天室 / 单机共享终端 | 闭源商业 | ❌ 不可复用 | **仅作产品竞品参考** |

---

## 三、Polylogue 现状卡点与本期最小可行代码原型（`feat/realtime-4d-prototype`）

为了直接给老师和团队展示“能跑、可测、低侵入、不破坏默认单机部署”的实际效果，已在独立分支 `feat/realtime-4d-prototype` 完成了四个维度的最小原型实现：

| 维度 | 解决的 Polylogue 现状卡点 | 改动文件 | 核心机制（降级兼容） |
|---|---|---|---|
| **持久** | 房间 WS 无 `seq`，断线只能全量重刷 `snapshot` 且会丢断线期间事件 | [db.py](../../backend/app/db.py)、[workbench_state.py](../../backend/app/workbench_state.py)、[workbench_api.py](../../backend/app/workbench_api.py)、[workspace.ts](../../frontend/src/api/workspace.ts) | 新增 `room_events` 表（单调 `seq`，仅落持久事件、自动裁剪 5000 条）+ `GET /api/sessions/{rid}/events` + WS `?after_seq=` 增量回放与 `replay_done`；旧客户端不带参数自动回退原 `snapshot` |
| **高效** | ① Runner 硬编码 `slots=1` 单任务阻塞；② 运行中不能中途插话改方向 | [runner_models.py](../../backend/app/runner_models.py)、[runner_service.py](../../backend/app/runner_service.py)、[runner_api.py](../../backend/app/runner_api.py)、[supervisor.py](../../runner/polylogue_runner/supervisor.py)、[codex.py](../../runner/polylogue_runner/drivers/codex.py)、[mock.py](../../runner/polylogue_runner/drivers/mock.py)、[RunCard.tsx](../../frontend/src/components/RunCard.tsx) | ① `Supervisor` 支持 `--slots N` / `POLYLOGUE_RUNNER_SLOTS` 多槽位并行（默认 `1`）；② 协议协商 `"steer"` 特性 + `POST .../steer` + `CodexHandle.steer`（JSON-RPC `turn/steer`）+ 心跳下发与 `acked_steer_id` 去重确认 + Work 区卡片「插话改方向」入口 |
| **主动** | 多机并行跑 Runner 时改到同一文件无预警，直到推送/PR 才冲突 | [runner_service.py](../../backend/app/runner_service.py)、[RunCard.tsx](../../frontend/src/components/RunCard.tsx) | 监听 `file_change` 维护每个活跃运行的 `active_files`；**无重叠时 100% 静默**，仅当同一房间两个活跃运行改到同一路径时广播一条去重的 `file_overlap` 提醒并在卡片轻提示 |
| **连续** | 点「接着做」或开新轮次时，未自动衔接上一轮交接摘要与置顶房间约定 | [runner_service.py](../../backend/app/runner_service.py)、[base.py](../../runner/polylogue_runner/drivers/base.py)、[supervisor.py](../../runner/polylogue_runner/supervisor.py)、[codex.py](../../runner/polylogue_runner/drivers/codex.py) | 新增独立 `continuity_hint` 字段（与 `tools_hint` 同范式，不污染原始用户 `prompt` 与交接文档），自动携带「跨轮次延续上下文」与房间内 `pinned + confirmed` 共享约定（最多 5 条 / ≤800 字） |

---

## 三点五、全量回归与原型测试结果（已在 `xx01` Linux 环境验证）

- **后端**（`pytest -q`）：**105 passed, 56 subtests passed**（原 101 项零回归 + 新增 [test_realtime_4d.py](../../backend/tests/test_realtime_4d.py) 4 项全通过）
- **Runner**（`python3 -m unittest discover -s tests -q`）：**90 tests OK (skipped=3)**（原 87 项零回归 + 新增 [test_realtime_4d.py](../../runner/tests/test_realtime_4d.py) 3 项全通过）
- **前端**（`npm run typecheck && npm run build && node --test tests/*.mjs`）：**`tsc -b` 通过 + `vite build` 通过（1.26s）+ 6/6 passed**

---

## 四、建议分批合入顺序（供老师 / 团队审核）

以上原型均可拆分为 **4 个互不耦合的小 PR**，按风险从低到高建议顺序：

1. **PR 1（持久）**：房间事件 `room_events` + `after_seq` 断线增量补拉（直接承接 2.2 路线图模块 1a/1b，零协议风险）
2. **PR 2（连续）**：跨轮次延续上下文 + 置顶共享记忆轻量注入（改动集中、立即可感）
3. **PR 3（主动）**：多机活跃文件冲突预警（默认完全静默，无打扰）
4. **PR 4（高效）**：本机 Runner 多槽位并行 + 运行中 `turn/steer` 插话（需真机 Codex 联合验收，可顺带与 Issue #7 一并测试）

### 二期可选扩展（待审核后再立项）
- **Web Push 离线触达**：按 `docs/roadmap-v2.2.md` §1.5 以可选依赖接入 `pywebpush` + Service Worker 推送；
- **本机 Runner 常驻保活脚本**：提供 Windows / macOS / Linux 一键后台守护安装命令；
- **ACP 多 Driver 适配**：引入 Apache-2.0 的 ACP Python SDK，使 Runner 除 Codex 外可无缝驱动 Claude Code 等本地 Agent。
