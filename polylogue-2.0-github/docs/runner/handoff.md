# Runner 开发交接说明

> 写给：接手实现工作的 Fable（替代 GPT Astra 6.2）
> 写于：2026-12-06；第三轮验收后更新；2026-12-07 阶段 2 实现完成后更新（新增第 0 节，改了第 2、6、8 节）

先读 [phase1-plan.md](phase1-plan.md)，它是第一阶段的方案、协议契约和验收标准。本文只补充方案里没有的东西：分工、当前进度、待修问题、这台电脑上实测出来的环境事实。

## 0. 当前状态（2026-12-08，阶段 5B 清理）

分支为 `feat/runner-phase5-cleanup`，从合并了 5A 的 `origin/main` @ `713c735`（PR #8）切出。按 [phase5-plan.md](phase5-plan.md) 第 5 节 B1–B6 实现。负责人在 5A 检测期间要求直接开始 5B，所以没有单独写 5B 的交接文档，以方案第 5 节和第 11 节的决定为准。实现在工作仓库旁边的 git worktree `new-chat-2/Polylogue-5b` 里完成，没有动工作仓库的检出。

### 提交

| 提交 | 内容 |
| --- | --- |
| `a80afda` | B1。只接受自由协作；`plan()` 和最少人数只剩 direct；不再写 `initial_flow`，会话视图去掉 `flow`；偏好里的 `session_flows` 读写都忽略；前端删除模式类型、词条、`ModeGlyph` 和模拟的阶段引擎 |
| `3d2f0bc` | B2。删除自动委托 `agent_to_agent` 和协调者分派 `auto_reply`（连同 `followup`、`route_post`），旧房间存着的开关读时忽略；状态条、大厅、Chat 提示去掉 |
| `ce8c1fd` | B3。删除 `/api/role-presets` 四个接口和 422 特例、`RolePicker.tsx`、`rolePresets.ts` 及其样式 |
| `260abfc` | B4 后端。删除 `merge_verify.py`、`intent_contract.py`、`private_verify.py`、`review_conclusions.py` 及任务分支、工作副本、镜像、测试记录、组合验证、审批、私下验收、审阅接口；`normalize_branch_ref` 移到 `runner_service.py`；MCP 的审阅工具和审批权限一并删除 |
| `dee62eb` | B4 前端。删除审阅页、地图页、`WorktreePanel`、`PrivateVerifyPanel`、`ApprovalPanel`、`LiteCodeEditor`，以及对应的客户端方法、模拟实现、类型、事件和房间状态；通知页只留主管理员转让和推送通知 |
| `7569d41` | B5。删除 `links.py`、`node/`、`RoomLinks.tsx` 和 `api/links.ts`；发布脚本不再带 `node/` |
| `5f6f6cb` | B6。删除 `schemas.py` 的 `Mode`、`Duty`、`RoomInput`，`context.py` 的两个函数，测试模型里为旧模式准备的固定回复，`sandbox.py` 与 `SANDBOX_*` 配置，`CodeRunner.tsx` |
| B7 | README、更新日志、路线图和本节 |

### 测试（本机 Git Bash，后端用 `polylogue-srceviewenv` 的解释器）

| 套件 | 切出分支时（= 5A 收尾） | B6 之后 |
| --- | --- | --- |
| 后端 `pytest -q` | 125 项、56 个子测试 | 101 项、56 个子测试 |
| Runner `unittest` | 87 项，跳过 1 项 | 87 项，跳过 1 项 |
| 节点 `unittest` | 3 项 | 随 `node/` 删除（B5） |
| 前端 | `tsc -b`、构建、6 项 `node:test` | `tsc -b`、构建、6 项 `node:test` |

后端项数：125，加新增 5 项（B1 只收自由协作、B2 不再自动委托、B4 分支名单元测试和接口测试、B5 删房间清理旧记录），减删除 29 项（4 个测试文件共 25 项，`test_workbench.py` 3 项，`test_rbac_wp2.py` 1 项），得 101。

模拟模式加无头 Chrome 走了一遍：首页、房间 Work 区发起运行、Chat 区 @ 模型 Agent 并收到回复、通知页、设置页、团队页、`/reviews` 和 `/agent-map` 回首页、建房间、大厅、开始协作后进入 Work；控制台没有报错，页面上不再出现待审批、分支数、自动委托、角色预设、可审批等字样。

### 删除或改动的已有测试（方案 R6：只删被清理功能的测试）

- 整个删除：`test_merge_verify_wp3.py`、`test_intent_wp4.py`、`test_private_verify_wp5.py`、`test_reviews_wp6.py`、`node/test_agent.py`。
- 删除的用例：`test_workbench.py` 的 `test_room_branch_worktree_authorization`、`test_approval_is_private_to_authorized_viewers_and_single_decision`、`test_revoked_node_stays_revoked_after_member_rejoins`；`test_rbac_wp2.py` 的 `test_account_based_approval_cross_device_sync_concurrency_and_high_risk_reauth`。
- 删掉的断言行：`test_rbac_wp2.py` 权限矩阵里 `approval.decide` 的 5 行；`test_mcp_server.py` 里检查 `polylogue_list_reviews` 的 2 行；`test_workbench.py` 快照键集合里去掉 `branches`、`approvals`、`worktrees`、`events`。

### 偏离与补充

1. 基线：方案说 5B 的交接在 5A 验收后写；负责人要求直接开始，分支从合并了 5A 的 `main` 切出。
2. 接口兼容：`Input` 禁止多余字段，所以建房间的 `flow`（只认 direct）、偏好的 `session_flows`、发帖的 `branch_id` 保留为「接受但忽略」，免得旧客户端和离线发件箱里旧版本留下的请求被拒。
3. B4 额外删除：MCP 的 `polylogue_list_reviews` 工具和房间列表里的 `approval_mode`；`db.py` 的三个测试记录读写方法（`test_runs` 表结构保留，不动已有数据）。修改房间信息现在一律要求房主（原来成员只能切换任务分支，这一项随任务分支删除）。
4. B4 前端额外改了设置页、助手占位文字和演示房间里提到审批、合并验证、审阅的文案。
5. B5：移出成员不再清理联通记录；删房间仍清理 `links`、`link_jobs` 和 B4 那些功能的旧集合，有新测试覆盖。
6. B6：一并删除不再使用的 pytest `docker` 标记和 compose 里的 `SANDBOX_ENABLED`。
7. 模型 Agent 的任务提示词里仍有「阶段：…」一行（旧任务重试时有阶段名，新任务显示「直接处理」），没有改。

### 留给负责人决定

- `llm.py` 和 `context.py` 已经没有任何模块使用（旧圆桌引擎留下的，`llm.py` 还依赖 `litellm`）。方案 B6 只列了其中几处，整块删除和去掉 `litellm` 依赖没有做。
- `schemas.py` 里 `Say`、`Steer`、`RunFile`、`RunEvent`、`Action` 等旧房间接口的模型、前端 `api/mock.ts` 与 `types.ts` 里的旧 `Room`/`Mode` 类型也没人用了，同样没有动。
- 被删组件留下的样式类（`styles.css`）没有清理。
- 登录页的宣传卡片、审计页页头、主管理员转让页仍写着审批、合并验证、审阅结论等字样（产品文案，没有改）。

## 阶段 5A 状态归档（2026-12-08，Work / Chat 分区，已合并为 PR #8）

分支为 `feat/runner-phase5-workchat`，从 `feat/runner-phase4-model` @ `3893fe0`（4B 验收文档提交）切出。4B 的 C10 待修、未合并，本分支没有合入 `main`。方案见 [phase5-plan.md](phase5-plan.md)，分工见 [handoff-astra-phase5.md](handoff-astra-phase5.md)。负责人 2026-12-08 指示，实现由另一个会话替 Astra 完成，规划与验收分工不变。

### 提交

| 提交 | 内容 |
| --- | --- |
| `1bb6a5b` | T0。方案、实现交接，路线图阶段 5 一行 |
| `a0392dc` | T1。`/s/<id>` 是 Work、`/s/<id>/chat` 是 Chat，同一个页面组件、一个连接；未读圆点；顶栏与状态条精简；两区拆成 `WorkArea`、`ChatArea` |
| `21840ef` | T2。`RunComposer`（只走原 `runMode` 路径）；运行面板去掉直接下发表单、设备读取和「接手」按钮；N4 |
| `f7c7379` | T3。`ChatComposer`（只发 `direct`、不带 `branch_id`、不读写 `session_flows`） |
| `c94b481` | T4。首页、大厅、侧栏与底栏、路由、助手、通知页、模型表单、团队页的旧入口；删除被拆分的 `WorkComposer.tsx` |
| `a83747d` | T5。`frontend/tests/phase5-areas.test.mjs`；Chat 文件栏按钮换成文件夹图标 |
| `fae64c7` | T6。`backend/tests/test_room_integration.py` |
| T7 | README、更新日志和本节 |

### 测试（本机 Git Bash，后端用 `polylogue-src\review\venv` 的解释器）

| 套件 | 切出分支后、改代码前 | T6 之后 |
| --- | --- | --- |
| 预检 | `make_testbed.py build --force` 成功，`git clone --mirror testbed/origin.git` 成功 | — |
| 后端 `pytest -q` | 124 项、56 个子测试通过（8 分 15 秒） | 125 项、56 个子测试通过（7 分 28 秒），多出的一项是 T6 |
| Runner `unittest` | 87 项，跳过 1 项 | 87 项，跳过 1 项 |
| 节点 `unittest` | 3 项 | 3 项 |
| 前端 | `tsc -b`、构建、`node --test tests/` 2 项 | `npm ci`、`tsc -b`、构建、`node --test tests/` 6 项 |

这台机器上 git 本地传输和 TestClient 都能用，没有遇到交接文档里提到的沙箱限制，也没有出现 `WinError 32`。T5 的四项测试做过变异核对：分别让 Chat 带上 `branch_id`、改用 `pipe`、Runner 不去掉 `@名称`、重试不复用 `client_id`、打开表单不重新取设备、把自己的帖子算作未读，每次都有对应用例失败。

### 方案第 9 节自查

| 标准 | 情况 |
| --- | --- |
| C1 | 四套测试全部通过（见上表）。`git diff --name-status 3893fe0..HEAD` 在测试目录下只有两个新增文件，没有改动已有断言 |
| C2 | `git diff --stat 3893fe0..HEAD -- polylogue-2.0-github/backend/app polylogue-2.0-github/runner polylogue-2.0-github/node` 为空 |
| C3 | 模拟模式加无头 Chrome 核对：两个地址各进对应的区，页签、后退、前进都对，`/s/<id>/xyz` 回到 `/s/<id>`。在 Work 关掉抽屉、切到 Chat 再回来，抽屉仍是关的，说明外壳没有重新挂载，`useBench` 的连接只依赖房间号。真实后端下的 WebSocket 连接数留给审查方 |
| C4 | 模拟模式：中栏只有运行卡片；@ 列表和芯片只有自己的 Runner Agent；@ 发起后卡片上的任务描述去掉了 `@名称`；抽屉只有运行、记忆、模型、成员，默认运行。取消、查看过程、「接着做」的代码原样搬过来，留给审查方按阶段 3 的 C8 清单重测 |
| C5 | 模拟模式：全部帖子都显示，旧帖子带「流水线」标签；没有模式切换；@ 模型 Agent 收到回复；上传、投递目标、文件栏、预览正常。`flow` 为 `direct`、不带 `branch_id` 由 T5 测试核对。私有附件规则的代码原样搬过来，没有在浏览器里单独走 |
| C6 | 模拟模式：侧栏只剩任务、通知、团队、用量、技能、我的；`/reviews`、`/agent-map` 回到首页；建房间没有协作方式和审批档位；大厅没有审批档位和「独立 Worktree」；团队页没有角色预设表；模型表单的角色说明是普通文本框 |
| C7 | T5 测试用替身接口核对：表单开着时登记设备，关掉再点「新建」会重新取到并自动选中第一台；列表没到时显示「加载中…」、不能保存；取失败时报错、不清空已填名称。真实设备登记留给审查方 |
| C8 | 留给审查方。模拟模式下未读圆点已核对：在 Work 时模型回复到达，Chat 亮；切过去清掉；在 Chat 时运行状态变化，Work 亮 |
| C9 | 留给审查方。模拟模式 390×844 截图：页签在标题下一行，Work 能打开抽屉并打开「新建」表单，Chat 能打开文件栏 |
| C10 | 两个测试文件都在，按方案第 7 节六步和 T5 的四项断言 |

### 交接文档第 5 节的既有行为

| 行为 | 怎么保证 |
| --- | --- |
| 只能 @ 自己的 Runner Agent、离线不可选、去掉 `@名称`、重试复用 `client_id` | `RunComposer` 逐行搬自原 `runMode` 路径，只删去模型 Agent 与附件分支；T5 测试驱动真实组件核对后三项 |
| 「接着做」提示条、远端一致、唯一候选自动选中 | 原 112–129 行的效果和 `choices` 过滤原样搬入 `RunComposer` |
| 运行卡片 | `RunCard.tsx` 未改 |
| 事件补拉和增量 | `AgentRunPanel.tsx` 的 `Timeline` 未改，只删了表单 |
| Runner Agent 新建、编辑、删除、借用模型、示例分工 | `RunnerAgents.tsx` 只改了取设备的时机与加载、出错状态（N4） |
| 共享记忆 | `MemoryPanel.tsx` 未改 |
| 附件、投递、私有附件、预览 | `ChatComposer` 逐行搬自原发帖路径；`Files.tsx` 未改 |
| 离线发件箱、预算拦截、接力 | `state/outbox.ts` 未改，发件箱由外壳持有，气泡在 Chat；预算拦截和接力原样搬入 `ChatComposer` |
| 大厅 | 只删了审批档位、摘要和「独立 Worktree」 |

### 偏离

1. T1：抽屉和文件栏的开关放在外壳、按区各记一份（方案 4.6 放在各区），因为按钮在顶栏；好处是切区后保留开关。T1 同时去掉了房间页里属于 4.4 的入口（审批、流程进度、任务分支、中栏头、房间事件、工作副本、验收、审批页签）和两区的空状态，没有留到 T4。
2. T2：`RunnerAgents` 不再在挂载时取设备，只在打开表单时取；错误显示在原有的错误位置（表单下方），文字加了「读取设备失败：」前缀。
3. T4：除方案列出的行，还删了助手知识库里讲合并验证、合并队列、意图声明、借出验收、审阅过期、审批、Agent 地图的七条和快捷问题里对应的四条（否则快捷问题会取到空条目），助手图标上的待审批计数，侧栏最近房间上的待审批角标，以及首页、知识库里宣传这些功能的文案。
4. T5：`runnerMock.ts`、`workspaceMock.ts` 不需要改，模拟发帖本来就接受 `direct` 且不要求 `branch_id`。
5. 未读规则里，新出现的任务也算「状态变了」（从无到有），新运行同理。

### 留给 5B 或负责人

- 已没有任何引用、可在 5B 删除的前端文件：`pages/Reviews.tsx`、`pages/AgentMap.tsx`、`components/WorktreePanel.tsx`、`PrivateVerifyPanel.tsx`、`RolePicker.tsx`（连同只被它引用的 `api/rolePresets.ts`）。通知页的审批与私下验收列表按方案保留到 5B，所以 `ApprovalPanel.tsx` 和它引用的 `RoomLinks.tsx` 仍在用。
- 登录页的宣传卡片仍写着「审阅结论追踪」（`Login.tsx` 102 行），没有动。
- 「自动委托」仍默认开启（方案 R7），房主可在状态条关掉。

## 阶段 4B 状态归档（2026-12-08，阶段 4B 借用模型）

分支为 `feat/runner-phase4-model`，基线为合并 4A 的 `931781a`。负责人已确认方案第 11 节的七项实现决定。方案见 [phase4b-plan.md](phase4b-plan.md)，分工见 [handoff-astra-phase4b.md](handoff-astra-phase4b.md)。

### 提交与验证

| 提交 | 内容 |
| --- | --- |
| `0835abb` | 方案、实施交接和路线图 |
| `4c47b58` | T1。协商设备能力，校验借用资格，保存模型快照并提供租约内查询 |
| `47f44fb` | T2。按请求重查授权和额度，转发 Responses 流并记账 |
| `ab4fbf9` | T3。Runner 确认运行模型，启动本机中转口并配置 Codex Driver |
| `dab62c7` | T4。覆盖借用成功、撤销共享、预算用尽及旧设备的端到端测试 |
| `91ef563` | T5。工作台模型选择和运行卡片，各有模拟示例 |
| `c03b482` | 上游等待响应头期间也能在断开后到达清理时限时中断连接 |
| T6 | Runner 用法、更新日志和本交接 |

负责人在普通 PowerShell 完成预检，后端基线用例 6 项通过。T1 定向测试 18 项及 20 个子测试通过。T2 定向测试 9 项及 7 个子测试通过。T3 的定向 Runner 测试和 T4 的四项端到端用例通过。当前沙箱无法运行 Git 本地传输或连接本机中转口，普通终端验证了这两条路径。

沙箱内 Runner 定向执行 36 项，35 项通过、1 项跳过。4 项上游读取与连接测试、3 项节点测试、前端类型检查与生产构建、2 项已有前端回归通过。前端模拟数据核对了借用示例、运行快照、切换本机模型和 Anthropic 选择校验。

第一次后端全量回归 123 项和 56 个子测试通过，1 项失败。既有双 Runner 接手测试的第二次运行在准备工作区时无法从本地裸仓库拉取任务分支，报 `remote_unavailable`。测试、工作区拉取实现和远端解析与基线一致。

| 标准 | 证据 |
| --- | --- |
| C1 | 全量后端和 Runner 测试由普通 PowerShell 执行。节点、前端类型检查和构建已通过。唯一修改的既有断言是设备协商增加 `model` |
| C2 | `test_runner_borrowing.py` 覆盖保存和入队的检查顺序及模型快照 |
| C3–C7 | `test_runner_gateway.py` 覆盖校验拒绝、转发白名单、状态映射、脱敏、断开后用量提取、响应大小上限和第 401 次请求 |
| C8 | Runner 启动参数回归用例、设备协议夹具和旧设备场景 |
| C9–C11 | 留给审查方实测。C10 需要负责人在本机工作台配置真实 Responses 模型 |
| C12 | 对基线执行文件差异核对，方案列出的保留文件均无改动 |

### 方案第 10 节自查

1. 设备先鉴权，再读取并解析请求体。事务只包住第二次鉴权至请求计数与设备刷新。发往上游前已退出事务。
2. Runner 断开后，读取线程继续读取。上游结束、累计超出 64 MB、断开后到达 120 秒，三者任一发生即可结束。上游已返回 200 时，三种路径各按已收到的用量写一条。没有用量时写空用量，费用为未知。
3. 同一次运行的计数校验和递增在同一个 Store 写事务。并发请求会领取不同序号。已预留的请求即使遇到上游错误也计数。
4. 读取异常同样经过 `finally` 关闭响应与连接。已读到的用量仍会提交给事件循环。已经开始的 SSE 会结束，等待状态时的上游连接错误返回固定说明。
5. Driver 失败或取消时，Supervisor 清理 Driver 后在 `finally` 关闭监听和已接受的本机连接。Runner 进程被终止时，由操作系统释放端口。
6. 转发日志不记录请求、SSE 正文或凭据。上游其他 4xx 的错误说明按方案截取脱敏文本。Runner 把本机中转口令加入事件与结果清洗。
7. 排队期间删除模型只影响授权，设备仍可领取运行并查询快照。下一次转发会发现模型已删除或移出房间，返回 `403 model_revoked`，本机中转以 400 返回给 Codex。

偏离：增加一次针对断开时仍在等待上游响应头的自查修复提交。上游请求设置四个业务头，HTTP 层另带必需的 `Host` 和 `Content-Length`。

## 阶段 4A 状态归档（2026-12-08，阶段 4A 共享记忆）

方案见 [phase4a-plan.md](phase4a-plan.md)，实现交接见 [handoff-astra-phase4a.md](handoff-astra-phase4a.md)。负责人已确认第 11 节的六项决定。当前分支为 `feat/runner-phase4-memory`，基线 `origin/main` @ `45b31c4`，方案提交为 `f6aeb18`，T1 提交为 `5191233`。任务提交按顺序执行，可用 `git log --reverse --oneline 45b31c4..HEAD` 查看。

### 0.1 实施与验证

| 任务 | 交付与验收 |
| --- | --- |
| T1 | 两类写入沿用同一事务边界，记录共享条目的版本、修改者和变更历史。测试覆盖旧数据、私有条目、置顶、确认、删除及房间清理（C2） |
| T2 | 设备在运行租约内调用五个记忆工具，按成员身份和版本校验改删。接口测试覆盖搜索、跳过无效条目、参数校验、并发更新、配额和 WebSocket 广播（C2、C3、C4） |
| T3 | MCP 原有的只读房间工具使用 `member_ids`，通过现有访客测试和新增房间记忆测试检查 |
| T4 | Runner 协商工具、转发一次并清洗参数，mock Driver 回传工具结果。单元测试覆盖缺功能、清单失败、工具失败和脱敏（C6、C7、C8） |
| T5 | Codex Driver 声明动态工具，拒绝时重试一次。用真实工具帧和拒绝帧回放，验证工具调用结果和旧路径帧格式（C7、C8） |
| T6 | 双 Runner、两个仓库克隆和一个真实裸远端，依次验证规划写入、执行查询、检测更新及删除（C5） |
| T7 | 工作台显示来源、版本、修改者和变更记录。模拟数据包含一条有两次变更的决策，支持新增和删除时刷新（C10） |
| T8 | 更新 Runner 用法、更新日志和本交接 |

- 普通 PowerShell 的本地 Git 传输预检通过。Codex 沙箱中的 Git 本地传输因 `sh.exe` 报 `0xC0000022` 而中止，后端 TestClient 也卡在 Windows asyncio 的本地套接字初始化。全量回归由负责人在普通 PowerShell 运行。
- 负责人在普通 PowerShell 运行后端全量测试，106 项及 49 个子测试通过（474.59 秒），包含 T6 的双 Runner 真实 Git 端到端测试。
- T1 聚焦测试 4 项通过。T2 聚焦测试 18 项及 38 个子测试通过。沙箱内 Runner 的 Codex 回放与工具转发 13 项通过，节点 3 项通过，前端类型检查与构建通过。模拟前端接口核对了第 2 版条目、修改者、按条目筛选历史及新增和删除后的历史。
- C7 的真实新旧版本互连、C9 的真实进程环境核对、C10 的浏览器操作和 C11 的真实双 Codex 运行由验收方补验。动态工具回放来自审查方既有录制。C12 可用分支 diff 核对。

偏离：将 `tools_response.json` 随 T2 提交，供该提交的工具清单契约测试引用，其余三份协议夹具随 T4 提交。
偏离：工具调用额外清洗工具名和字典键，参数校验仍由服务端承担，已有事件及交接文档的默认清洗行为沿用原设置。

### 0.2 验收问题

1. 设备令牌只可操作本设备的运行。清单接口和调用接口都检查当前租约，工具调用再查发起人是否仍为房间成员。
2. 撤销设备后下次调用是 `401 runner_token`，删除房间后是 `409 lease_lost`，移除成员后工具返回 `forbidden`。设备校验和工具写入在同一事务内，先提交的操作决定随后请求看到的状态。
3. 同一版本的两次不同修改只有第一笔成功，第二笔返回 `version_conflict`。界面先删除时 Agent 收到 `not_found`；Agent 先修改时，两次操作均有自己的历史。
4. 去掉首尾空白后 5000 字可写，5001 字或纯空白会拒绝。内部换行和 Markdown 保留，工具转发先清洗设备令牌、已知本机路径和地址凭据。工具内容里的 `mock:` 只是文本。
5. 空查询按置顶和更新时间排序。纯标点无命中。最多 200 字，201 字拒绝。连续字母数字按词匹配，汉字逐字匹配，重复词只计一次。
6. 第 50 笔成功写入后仍能查和读。失败、无变化的更新、读取都不计入配额。
7. 置顶和确认只更新条目状态，Agent 读到的版本仍有效。确认被撤回时该条退出工具的可见范围。
8. 获取工具清单失败只产生提示，运行继续。转发工具请求单次超时 30 秒，心跳使用独立线程，仍可接收取消。
9. Codex 拒绝带工具的建线程请求时，Driver 发一条提示并重试一次。回退后发原提示词，运行结果照常记录。
10. 旧条目按第 1 版读取。第一次改内容后升为第 2 版并记录一条 `update`。
11. 写入、历史和配额计数都在调用方事务内。共享的写入函数不自行开启事务，提交后发记忆广播。

## 阶段 3 状态归档（2026-12-07）

阶段 3 实施见 [phase3-plan.md](phase3-plan.md) 和 [handoff-astra-phase3.md](handoff-astra-phase3.md)。基线为 feat/runner-phase2 的 a35ebed。阶段 3 采用 feat/runner-phase3，提交由项目负责人在本机完成。

| 任务 | 提交内容 |
| --- | --- |
| 文档 | 归档方案、交接说明、会话交接和路线图更新 |
| T1 | 配置目录环境变量、doctor 回显、目录清洗 |
| T2 | Git Bash 路径及流式 URL 凭据清洗 |
| T3 | Runner Agent 管理、成员视图及房间清理 |
| T4 | Runner Agent 发起运行、分工快照和下发 |
| T5 | 真实 Git 和 mock Driver 的四次交接测试 |
| T6 | Runner Agent HTTP、模拟接口和快照数据 |
| T7 | 工作台 Runner Agent 管理 |
| T8 | 对话运行卡片、@ 发起及接手 |
| T9 | Runner 用法、更新日志及本交接记录 |

可在安装后一并用 git log --reverse --oneline a35ebed..feat/runner-phase3 查看各任务的提交号。

### 0.1 阶段 3 的验证

- 本地 Git 预检在负责人普通 PowerShell 中通过，镜像 main 为 af36d86。基线 tests/test_runner_handoff.py 共 5 项通过。
- 普通 PowerShell 对阶段 3 副本运行完整回归，后端 98 项与 31 个子测试通过，Runner 执行 76 项并跳过 1 项。节点 3 项、前端 typecheck 和 build 在 PowerShell 下通过。
- 在副本另运行 Runner 定向测试 tests.test_config、tests.test_protocol 和 tests.test_mock 共 18 项，以及后端 tests/test_runner_service.py 共 5 项。模拟 API 的增改删、重复请求、快照、运行更新和接手已用 Node 验证。
- Git Bash 在沙箱内启动时报 0xC0000022，仍需常规终端结果。Mock 浏览器已验证新建、编辑、用 @ 发起规划、同任务接手并显示 01.md 与 02.md。删除的模拟 API 已验证，浏览器确认框后的结果未能读取。两名真实成员及真实 Codex 验收仍待进行。

| 标准 | 覆盖 |
| --- | --- |
| C1 | 普通 PowerShell 的完整后端与 Runner 回归、节点测试及前端构建 |
| C2、C3 | test_runner_agents.py 中的管理、成员权限、Runner 归属与续跑用例 |
| C4 | test_plan_implement_review_and_rework_on_one_task_branch |
| C5、C7 | test_dispatch_keeps_exact_prompt_and_original_role_after_edit_and_delete、test_direct_prompt_and_cross_interface_idempotency |
| C6 | 对比 a35ebed 的设备协议模型、FEATURES 与协议夹具；旧 Runner 的联机实测由验收方执行 |
| C8 | 由验收方用两个成员的浏览器会话完成 |
| C9 | test_external_home_is_cleaned_after_worktree_and_user_home、test_secret_cut_at_every_position_never_reaches_a_delta、test_streaming_url_redaction_is_bounded |
| C10 | 由验收方使用 GitHub 测试仓库和两个真实 Runner 完成 |
| C11 | 对比 a35ebed 检查保留文件 |

### 0.2 方案第 10 节自查

1. 房间成员只能在有权使用的本人 Runner 上新建、编辑或发起。接手只复用任务分支，下一次执行的设备仍从当前成员的 Runner Agent 读取。
2. 运行排队时固定 Agent 名称、说明及设备、工作区标识。后续编辑或删除 Agent 不改历史运行。吊销设备会使其活动运行失败。移出房间后成员从 Agent 列表消失，既有运行仍可见，Runner 不会领取移出成员仍在排队的运行。
3. 名称支持最多 16 个非空白且不含 @ 的字符。交接提示词允许 Markdown 和多行分工，按原文保存并对路径、令牌和 URL 凭据清洗。名称和分工文字不写进交接表格。对话卡片按文本显示，不把它们当 HTML。
4. 前端提交期间锁住重入，按住 Enter 的重复事件被拦截。相同请求失败重试复用 client_id。成功时清空本次输入并退出 Runner 模式。
5. 房间快照带最近 20 次运行，在线收到的后续运行继续出现在对话中。重新连接后仍可从运行面板的记录接手较早的运行。
6. 流式清洗暂留末尾的冒号、冒号加斜杠，或带至多 1024 字符的 URL 候选。@ 到达时再决定清洗，越限候选正常发出。清洗和缓存使用同一上限。
7. 配置目录位于主目录外时，清洗规则覆盖其路径，工作树和主目录的既有替换优先。事件、结果与交接文档共用清洗。
8. 去重按房间、成员与 client_id 生效。面板先发起、对话用相同 client_id 重试时返回同一次运行。Agent 后来被删除也可以重试取得旧运行。

已按方案 6.2 将路径拼写集合断言从四种更新为五种，并增加切分回归覆盖。

### 0.3 阶段 2 实施记录

第一阶段已结束：`feat/runner-phase1` @ `e8c7d9b` 已推送并开 PR（见 [handoff-astra-phase2.md](handoff-astra-phase2.md) 第 2、3 节）。下面第 3、4 节是第一阶段的记录，保留备查。

阶段 2（[phase2-plan.md](phase2-plan.md)）在 `feat/runner-phase2` 上实现完毕，未推送。负责人把原定交给 GPT Astra 6.2 的实现工作改交给了一个 Fable 会话，规则仍按 `handoff-astra-phase2.md` 第 6 节。

| 任务 | 提交 |
| --- | --- |
| 方案、路线图、交接文档入库 | `0e5cade` |
| T1 远端标识规范化 | `99a4617` |
| T2 协议增量与 `features` 协商 | `1f4e7fe` |
| T3 准备阶段拉取基准与接手 | `1c8059c` |
| T4 交接文档 | `757d21b` |
| T5 推送、重试、核对、`doctor` | `cb1a127` |
| T6 服务端 `continue_from` 与交接信息 | `4855ead` |
| T7 端到端测试 | `a5dcfb7` |
| T8 前端 | `b4b9d36` |
| T9 文档 | 引入本节的提交 |

测试基准（T9 提交时，Git Bash 与 PowerShell 两种环境一致）：后端 85 项、Runner 65 项（另有 1 项仅在 POSIX 上运行，本机跳过）、节点 3 项通过；前端 `typecheck` 与 `build` 通过。

方案第 10 节的验收项与对应的自动化测试：

| 项 | 覆盖 |
| --- | --- |
| B1 | 上面的四套测试。第一阶段的测试没有删减，断言没有改动 |
| B2–B6 | `backend/tests/test_runner_handoff.py::test_a_runs_b_continues_a_continues_again` |
| B7 | 同文件的 `test_push_does_not_overwrite_a_remote_branch_that_moved_on` 和 `test_continuing_refuses_to_discard_unpushed_local_commits` |
| B8 | `backend/tests/test_runner_publish.py` 的 `test_runs_that_cannot_be_continued`、`test_run_from_another_room_cannot_be_continued`、`test_workspace_must_be_a_clone_of_the_same_repository` |
| B9 | 服务端：`test_runner_publish.py` 的 `test_phase1_hello_is_accepted_and_the_feature_is_offered`、`test_phase1_runner_and_read_only_runs_get_no_publish_instructions`。Runner：`runner/tests/test_supervisor.py` 的 `test_server_without_features_gets_the_phase1_hello_only`、`test_without_the_negotiated_feature_the_run_ends_as_in_phase_one` |
| B10 | `runner/tests/test_publish.py`（推送参数、联网命令的环境变量、错误信息清洗）、`runner/tests/test_handoff.py::test_document_is_cleaned_and_keeps_the_table_intact`。其中「不会等待交互输入」只核对了环境变量，没有对着真实的凭据助手验证 |
| B11 | 未做，按方案由审查方用 `testbed/`、两个 Runner 和真实 Codex 实测 |
| B12 | `git diff --stat e8c7d9b..HEAD` 里没有 `merge_verify.py`、`workbench_api.py`、`workbench_state.py`、`links.py`、`private_verify.py`、`node/` 和各个 Dockerfile |

没有验证的部分：

- 向网络远端（GitHub、SSH、HTTPS 凭据助手）拉取和推送。全部测试用的是本地路径的远端。
- 网络故障时的重试判定。只复现了「本地远端不存在」这一种失败。
- `compare_url` 在 GitHub 上能否打开。没有向 GitHub 发过请求。
- 前端只在 `VITE_MOCK=1` 下用无头 Chrome 操作过，没有连真实后端；复制按钮和「未推送」的提示没有在浏览器里点过。
- `doctor` 的新输出只测了背后的函数，没有经命令行入口跑过。

与方案不一致或方案没写明、由实现方定下的地方（各提交说明里有原文）：

| 位置 | 内容 |
| --- | --- |
| T4（偏离第一阶段行为） | 第一阶段的 `prepare` 要求任务分支名等于本次运行 id 的后 8 位。接手的运行 id 是新的、分支是旧的，所以改为：新任务仍须一致，接手只要求是 `polylogue/arun/<8 位十六进制>` |
| T6（偏离 4.7） | 运行对象的 `handoff` 字段始终存在，未推送时为 `null`，而不是只在已推送时附带 |
| T6 | 4.3 要求接手的运行 `mode` 为 `workspace_write` 但没给错误码，实现为 `400 continue_unavailable` |
| T6 | 可以接手任务链上任意一次已推送的运行，不限于最新一次。Runner 总是从远端分支的最新提交开始 |
| T3 | 远端名不是普通标识符时报 `workspace_invalid`；接手时任务分支正被成员自己的检出占用，报 `branch_exists` |
| T4 | 服务端下发的交接目录必须正好是 `handoff/<任务分支最后一段>`，否则报 `workspace_invalid` |
| T5 | 「网络类失败」按 git 的英文错误信息匹配一组模式判定，不在列表里的一律视为不可重试。联网命令因此设置了 `LC_ALL=C` |
| T2 | 旧版 Runner 上报的结果入库后也带 `pushed: false`、`remote: null`、`handoff_path: null` |

测试时遇到的环境问题：后端测试偶尔有 1 项失败，都是 `tests/test_workbench.py` 里的既有测试在清理临时目录时报 `PermissionError: [WinError 32]`（文件被另一个进程占用），与 Runner 无关，重跑即过。出现时先看失败的是不是这一类。

#### 阶段 2 验收后的修复（2026-12-07）

审查方的验收结果在 `review-phase2.md`：B1–B12 通过（B10 部分通过），8 条偏离可以接受，四个问题需要修。四个问题在同一个提交里修完（T9 之后的那个提交），修完后测试基准是后端 88 项、Runner 69 项（另有 1 项仅 POSIX）、节点 3 项。

| 问题 | 修法 | 测试 |
| --- | --- | --- |
| R1 交接目录可被换成指向工作树之外的链接 | 写入前确认 `handoff` 与 `handoff/<任务号>` 是工作树内的真实目录，否则 `workspace_invalid`；文件用独占方式创建 | `test_handoff.py::test_handoff_folder_that_leads_out_of_the_checkout_is_refused`、`test_supervisor.py::test_agent_cannot_redirect_the_handoff_document_out_of_the_checkout` |
| R2 接手失败后这台电脑再也接不了 | 接手时本机分支上未推送的提交改名保存到 `<任务分支>-local-<时间>`，从远端开始，并发一条 `warning`。`branch_exists` 只留给分支被检出占用的情况（方案 5.1 第 4 条已由审查方修改） | `test_workspace_publish.py::test_continue_sets_unpushed_local_commits_aside_and_starts_from_the_remote`、`test_supervisor.py::test_failed_continuation_does_not_block_the_next_one`、`test_runner_handoff.py` 的 `test_continuing_keeps_unpushed_local_commits_on_another_branch` 与 `test_failed_continuation_can_be_retried_on_the_same_machine` |
| R3 拉取命令里混入 Runner 上报的原文 | `remote.name`、`result.remote` 限制为标识符，`handoff_path` 限制为 `handoff/<8 位十六进制>/NN.md`；命令里的远端名用服务端下发时记录的值 | `test_runner_publish.py::test_text_from_a_runner_never_reaches_the_command_members_copy` |
| R4 拉取命令在 PowerShell 5.1 里不能执行 | 改成三行：`git fetch`、`git switch`、`git merge --ff-only FETCH_HEAD`；界面用 `<pre>` 显示；交接文档同步 | `test_runner_handoff.py::test_pull_commands_work_as_shown_and_never_discard_local_commits`；另在本机 PowerShell 5.1 里实际执行过 |

修复时另外发现并处理的一处：工作树里有目录联接时，`git worktree remove --force` 返回成功却把目录留在磁盘上。`discard` 现在会清掉残留目录。实测两种删除方式都不会顺着联接删除外面的文件。

没有处理的：`review-phase2.md` 第 3 节的建议 N1–N5（不阻断合并），留待负责人决定。

## 1. 分工

| 角色 | 谁 | 做什么 |
| --- | --- | --- |
| 实现 | 你 | 改代码、写测试、修问题、提交 |
| 规划与审查 | 另一个 Fable 会话 | 写方案、独立验收，不改代码 |
| 交叉验证 | GPT Astra 6.2 | 只在关键节点由项目负责人安排，补同模型审查的盲区 |

规则沿用方案第 0 节：

- 一个任务或一轮修复对应一个提交。提交说明写清做了什么、测试命令和结果、与方案不一致的地方及原因。
- 方案第 6 节的协议是双方契约。要改接口，先改方案文档并在提交说明里标注「偏离」。
- 没实测过的不要写成已验证。上一任在提交说明里如实写了「A8 未通过」，这个习惯请保持。
- 实现和审查现在是同一个模型，容易有相同的盲区。审查方会更依赖实测，你这边也请多跑真实路径，少靠读代码下结论。

## 2. 仓库与现场

| 项 | 位置 |
| --- | --- |
| 工作仓库（你接手的） | `C:\Users\17496\Documents\Codex\2026-12-06\new-chat-2\Polylogue`，代码在 `polylogue-2.0-github/` |
| 分支 | `feat/runner-phase2`，从 `feat/runner-phase1` @ `e8c7d9b` 切出，未推送。各提交见第 0 节 |
| 远端 | `origin` = `Polylogue-Hub/Polylogue`。`feat/runner-phase1` 已推送；`feat/runner-phase2` 尚未推送，推送和开 PR 由项目负责人做 |
| 上一任的临时文件 | 同级的 `..\work\`，含它的测试日志，可以不管 |
| 审查方的目录 | `C:\Users\17496\polylogue-src\review\`，只读参考，不要在里面改东西 |
| 审查证据 | `review\a8\data\`：`run1`–`run4.json`（第一轮）、`fix1.json`、`fix2.json`、`patch-plain.jsonl`（第二轮）、`r3.json`（第三轮） |
| 审查用的脚本 | `review\a8\scripts\`：`setup.py`、`run.py`、`turn.py`、`test_repro.py` 等，可以照着搭真实验收环境 |

提交历史：`4301b3d` 是方案；`8cb0ef1`…`25c7a6c` 是 T1–T10；`fdace7a` 是第一轮验收后的修复；`c3ac6be`、`da922ca` 是第二轮验收后的修复。

## 3. 验收进度

第一阶段的 10 项标准（方案第 13 节）。第三轮验收针对 `da922ca`，其后的修复尚未复验：

| 项 | 状态 |
| --- | --- |
| A1–A7、A10 | 通过 |
| A8 真实 Codex | README 提交已验证通过；真实 `fileChange` 事件在本机无法取得（见 5.3），待换设备补录 |
| A9 路径与令牌脱敏 | 持久事件通过；流式增量的泄漏已在 `e8c7d9b` 修复（见 4.1），其后交叉验证通过（见 `handoff-astra-phase2.md` 第 2 节） |

已确认修好的问题：

| 问题 | 提交 |
| --- | --- |
| 事件被拒后以 `protocol_error` 收尾、Codex 错误信息规整、空 reasoning 不再上报、守护进程与租约回收循环的异常保护、持久事件的路径脱敏、旧 Windows ACL 修复 | `fdace7a` |
| ACL 修复在 Git Bash 下崩溃（系统工具改用绝对路径） | `c3ac6be` |
| 成功回合的真实回放夹具与回放测试 | `da922ca` |

已修复、待复验的问题（都在引入本文件的那个提交里，即 `da922ca` 的下一个提交）：

| 问题 | 说明 |
| --- | --- |
| 流式增量里泄漏 worktree 路径和令牌 | 见 4.1 |
| 超过 8000 字符的增量先截断后清洗，截断点落在路径中间时同样泄漏 | 实现方自查发现，同一提交修复 |
| 清理 PowerShell 路径的正则指数级回溯 | 实现方自查发现。四反斜杠写法、比 worktree 再深三层的路径清洗一次要 12.7 秒，每深一层慢 8 倍，足以拖过 60 秒租约。同一提交修复 |

## 4. 待你处理

### 4.1 流式增量里泄漏 worktree 路径（已修复，待复验）

- 现象：第三轮真实运行中，房间 WebSocket 收到一帧 `agent_run_delta`，文本是 `:/Users/<用户名>/.polylogue-runner/worktrees/a[redacted]`，下一帧是 `un_<运行 id>/README.md)，`。入库的持久事件是干净的，只有实时增量泄漏，但增量会广播给房间全员。证据在 `review\a8\data\r3.json` 的第 23、24 帧。
- 位置：`runner/polylogue_runner/protocol.py` 的 `Buffer.batch()`。
- 原因：路径被拆在多次发送之间时，旧代码把本批末尾可能是路径开头的片段替换成 `[redacted]` 并丢弃；剩余部分在下一批到达时已经没有开头，任何规则都匹配不上，就原样发出。令牌走同一段逻辑，同样受影响。
- 修复后的行为：
  - 一批文本末尾如果可能是某个密钥（令牌或任一种路径写法）的开头，这段尾巴不发出也不丢弃，原样留在缓冲里，和下一批拼接后再判断。
  - 尾巴保持未清洗状态。主目录路径是 worktree 路径的开头，提前把主目录换成 `~` 会让 worktree 规则再也匹配不上。
  - 完整的密钥如果跨在切分点上，整个留到下一批。
  - item 结束（`item.completed`）或运行收尾（`Buffer.finish()`，由 `Supervisor.execute` 调用）时，剩余尾巴清洗后发出。
  - 只剩保留的尾巴时 `pending()` 和 `deltas_due()` 为假，心跳不会空发，收尾的排空循环也不会卡住。
- 测试（`runner/tests/test_protocol.py`）：
  - worktree 路径和主目录路径各四种写法（原生、双反斜杠、四反斜杠、正斜杠）加令牌，共 9 种密钥。每种都测文本内每一个单切分点、逐字符发送、100 组随机多切分点。
  - 交接文档原来给的三段切分单独有一项测试。
  - 这些测试在修复前的代码上全部失败。
- 没有做的验证：没有用真实 Codex 重跑。真实运行的切分点不可控，上一轮两次真实运行都没切在路径中间。
- 已知的遗留：PowerShell 可执行文件路径（如 `C:\Program Files\PowerShell\7\pwsh.exe`）如果被拆在两批之间，目录部分会原样出现在增量里。这个目录不含用户名（主目录下的安装位置会被主目录规则覆盖），没有处理。

### 4.2 `fileChange` 与命令输出增量的真实帧

本机取不到（见 5.3）。`da922ca` 的提交说明和 `runner/README.md` 已如实写明。等有补丁工具可用的设备（macOS 或 Linux）时，用 `python -m tests.record_codex_fixture --require-file-change` 补录。现在不用处理。

### 4.3 已决定本阶段不做

运行状态为 `succeeded` 但 `no_changes: true` 的情况（Agent 说自己没做成，回合却正常结束）在界面上和真正成功没有区别。项目负责人已决定第一阶段不修，不要动。

### 4.4 本文档入库

已随 4.1 的修复一并提交。

## 5. 这台电脑上的环境事实

这些都是实测得到的，重新踩一遍要花不少时间和 Codex 额度。

### 5.1 工具版本

Windows 11；Python 3.14.6；Git 2.55；Codex CLI 0.144.5（ChatGPT 账号登录）；Claude Code 2.1.334；Node 与 Docker 均已安装。

### 5.2 Codex 模型

`~/.codex/config.toml` 里的默认模型是 `gpt-6.2-sol`，但这个账号用不了，回合会以 `model_not_found` 失败。下发运行时要显式传 `model: "gpt-5.6-luna"`（`model/list` 返回的唯一可用模型）。

### 5.3 Codex 的 Windows 沙箱

- `workspace-write` 可用：`windowsSandbox/readiness` 返回 `ready`，`thread/start` 返回 `workspaceWrite`。
- 沙箱要求目标目录的 ACL 里有当前用户的显式授权。Python 3.13+ 的 `mkdir(mode=0o700)` 在 Windows 上会生成只含 SYSTEM、Administrators、OWNER RIGHTS 的受保护 ACL，沙箱进不去，命令会落到 PowerShell 安装目录。这是第一轮 A8 失败的根因。
- `apply_patch` 在本机沙箱里必然失败，并且 Codex 全程不发出 `fileChange` 帧。绕开 Runner、直接在普通仓库里跑 Codex 也是如此，所以这是 Codex 侧的限制。Codex 会自己改用 shell 命令写文件，事件里只有 `agent_message` 和 `command` 两种。
- Codex 会加载用户级配置：`~/.codex/AGENTS.md` 和若干 MCP 服务。

### 5.4 网络与代理

系统代理是 `127.0.0.1:7890`。`urllib` 会自动绕过本机地址，所以 Runner 连本地后端没有问题；`httpx` 默认走代理，测本地服务要加 `trust_env=False`，`curl` 要加 `--noproxy '*'`。访问 GitHub 时断时续，克隆大仓库可能失败。

### 5.5 终端差异

Git Bash 的 `PATH` 把 Git 自带的 Unix 工具放在 System32 之前（`c3ac6be` 修的崩溃就是这么来的）。系统自身的 `PATH` 里 System32 排第一，普通 PowerShell 不受影响。两种终端都有人用，涉及系统命令时两边都要测。

Git Bash 里中文输出到控制台会乱码，这只是显示问题，数据本身是对的；需要看中文时设 `PYTHONIOENCODING=utf-8`。

### 5.6 仓库设置

本机 `core.autocrlf` 为 true，检出的文本文件是 CRLF。Codex 写出的文件是 LF。

## 6. 怎么跑测试

在 `polylogue-2.0-github/` 下：

```powershell
cd backend;  python -m pytest -q        # 需要后端依赖，见下
cd runner;   python -m unittest -q
cd node;     python -m unittest -q
cd frontend; npm ci; npm run typecheck; npm run build
```

本机全局 Python 没有装 pytest 和后端依赖。后端测试用审查方已装好依赖的解释器：`C:\Users\17496\polylogue-src\review\venv\Scripts\python.exe -m pytest -q`。

`da922ca` 的基准（Git Bash 与 PowerShell 两种环境一致）：后端 69 项、Runner 17 项、节点 3 项通过，前端类型检查与构建通过。流式增量修复之后 Runner 是 23 项，其余不变。阶段 2 完成后的基准见第 0 节。

上一任在自己的沙箱里有 10 项后端测试失败（`test_merge_verify_wp3`、`test_intent_wp4`、`test_reviews_wp6`，都是 `git clone --mirror` 本地路径失败）。那是它的沙箱环境问题，在这台电脑的正常终端里全部通过，不是代码缺陷。

## 7. 真实验收（A8）的做法

审查方用的流程，脚本都在 `review\a8\scripts\`：

1. 本地起后端：`LLM_MODE=fake`，指定临时的 `DATABASE_PATH` 和 `WORKBENCH_DATA`，`uvicorn app.main:app --host 127.0.0.1 --port 8765`。
2. `setup.py` 注册用户（邀请码 `TABLE2`）、建房间并开始、创建 Runner 拿到令牌。
3. 写入 Runner 配置。`login` 用 `getpass` 读令牌，无法用管道喂入，脚本里直接调 `Config().save()` 等效替代。
4. `workspace add` 一个临时 Git 仓库，`doctor`，然后 `run`。
5. `run.py` 连房间 WebSocket、下发运行、记录全部帧，最后核对任务分支上的提交和 diff。

每次真实运行消耗 Codex 额度，一次简单任务大约 6–10 万输入 token（大部分命中缓存）。测完删除 `~/.polylogue-runner`，里面有测试令牌。

## 8. 之后的阶段

以 [roadmap.md](roadmap.md) 为准，它取代了原先「五阶段」里阶段 2–5 的范围。本文和 `phase1-plan.md` 里关于多节点、合并队列等后续阶段的描述已经作废。

阶段 2 的测试仓库在仓库根目录的 `testbed/`（不入库），用法见 `phase2-plan.md` 第 8 节。
