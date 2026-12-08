# 阶段 5 方案：Work / Chat 分区、旧功能清理、整体集成测试

> 写于：2026-12-08，Opus 5.5（规划与验收）
> 依据：[roadmap.md](roadmap.md) 第 1 节「界面」「删除」两行和第 4 节阶段 5 的问题
> 代码证据取自 `44cec94`（阶段 4B 的最后一个提交）。行号以它为准，4B 合并后不变
> 第 11 节的 8 条，负责人已于 2026-12-08 全部同意（第 3 条即 A、B、C 三项都删）。第 8 条的基线随后按负责人「C10 待修、先继续开发」的决定调整，见第 11 节末尾

## 0. 用词

| 词 | 指什么 |
| --- | --- |
| 房间页 | `/s/<房间 id>`，现在的 `pages/Workbench.tsx` |
| Work 区 | 人和自己的 Runner Agent 打交道：`@` 发起运行、看运行卡片、接着做、共享记忆、借用模型 |
| Chat 区 | 成员之间说话：发消息、传文件、看文件，也可以 `@` 房间里的模型 Agent 让它回一段话 |
| 模型 Agent | 供应商、模型、密钥加一段角色说明，由服务端直接调模型接口回复（`wb_agents`）。路线图里叫 Model |
| Runner Agent | 成员电脑上干活的 Agent（Codex），带名称和分工说明（`wb_runner_agents`） |
| 旧模式 | 发帖时的 `flow`：`round` 圆桌讨论、`pipe` 流水线、`cross` 交叉验证、`debate` 辩论。`direct` 自由协作不算旧模式 |
| 合并验证一族 | Polylogue 自己做的任务分支、工作副本、合并验证、意图冲突、私下验收、审批、审阅结论、Agent 地图。见 2.4 |

## 1. 目标与不做的事

**目标**：成员进房间后看到两个区。Work 区只管 Runner 的事，Chat 区只管人和人的交流。旧功能的入口消失。有一条测试把运行卡片、接手、共享记忆、借用模型、聊天、文件串起来跑通。

**分两批**（「不一次做出完整品」）：

| 批 | 内容 | 后端 `app/` |
| --- | --- | --- |
| 5A | 房间页分成 Work、Chat；按第 11 节的决定移除旧功能在界面上的入口；补 N4；一条后端整体集成测试 | 不改 |
| 5B | 按第 11 节的决定删除旧功能的后端代码、接口、前端死代码和对应测试 | 删改 |

5A 只动界面，出了问题容易退回，也不碰数据。5B 的交接在 5A 验收后再写，本文第 5 节先把边界列清。

**不做的事**（沿用已确认的架构）：

- 不做自动调度、节点 Runner、跨设备远程执行、完整对话注入。
- 不改设备协议、运行状态机、交接文档格式、借用模型的转发契约。
- 不改 Runner（`runner/`）和节点（`node/`）的代码。
- 不做新的通讯功能（已读回执、话题、私聊等）。Chat 区沿用现有的发帖、附件和 WebSocket。
- 不迁移、不删除数据库里的旧记录（见第 6 节）。

## 2. 现状（代码证据）

### 2.1 房间页

`pages/Workbench.tsx` 一个组件包办全部，三栏：

| 位置 | 内容 | 行 |
| --- | --- | --- |
| 状态 | `useBench(id)` 一个 WebSocket，持有 `posts`、`tasks`、`files`、`agentRuns`、`memory`、`branches`、`worktrees`、`approvals`、`events` | 55 |
| 顶栏 | 标题、仓库、成员头像、审批胶囊、邀请、左右栏开关 | 283–325 |
| 状态条 | 审批模式、「计划 → 实现 → 验证 → 合并」进度（取自 `wb_branches` 的状态）、花费与预算、开关「开放调用」「自动委托」「记忆提炼」 | 327–366 |
| 左栏 | Polylogue 内部的「任务分支」（`wb_branches`，不是 Git 分支）、共享文件 | 391–439 |
| 中栏头 | 分支名、旧模式标签、「提交评审」「去审阅」 | 443–456 |
| 时间线 | 帖子（`Thread`，含模型 Agent 的任务）和运行卡片（`RunCard`）按时间混排；审批卡片插在最前；空状态文案宣传合并验证、跨设备审批、审阅结论 | 458–543 |
| 发言框 | `WorkComposer` 同时处理两件事 | 546–566 |
| 右侧抽屉 | 页签：运行、工作副本、验收、审批、记忆、Agent（房间里的模型 Agent）、成员 | 572–703 |

`components/WorkComposer.tsx` 的两条路径：

- 选中自己的 Runner Agent（`runMode`，131 行）：发 `runnerApi.runAgent`（221–243 行），附件上传、粘贴、拖放和共享开关被禁用（182、198、309–313、445、471 行）。
- 否则发帖：带 `flow` 和选中的模型 Agent（244–275 行）。旧模式切换在 414–421 行，各模式的最少人数和说明在 14–32 行，选过的模式存在浏览器本地和账号偏好 `session_flows` 里。

`components/AgentRunPanel.tsx` 除了运行记录，还有一个不经 Runner Agent 的「直接下发」表单（设备、工作区、Driver、任务，133–146 行）。面板里的设备读取（86 行）和运行记录上的「接手」按钮、接手提示（128–129、170 行）都只为这个表单服务；运行卡片的「接着做」走的是发言框，与它无关。

其他会受分区影响的细节：

- 时间线按 Polylogue 内部的任务分支过滤帖子（`visiblePosts`，175–177 行）：房间有多个任务分支时，只显示当前分支的帖子。
- 发件箱的待发气泡（514–534 行）是帖子。
- 模型 Agent 的设置弹窗（`AgentForm`，713–716 行）有两个入口：帖子里 Agent 的「设置」（508 行）和抽屉「Agent」页签的「设置」「新建」（656、673 行）。
- 附件选择 `attached` 同时被发言框、左栏文件列表（435–436 行）和文件预览的「附加」（711 行）读写。
- 抽屉默认打开「工作副本」页签（67 行）。
- 房间事件小条（536–542 行）显示的事件全部来自将被移除的功能：建任务分支、意图冲突、组合验证、工作副本验证、合并与驳回、审批的申请与决定（`workbench_api.py` 1084、1216、1302、1431、1551、1572、1656、1746 行）。

**N4**（阶段 3 验收遗留）：`components/RunnerAgents.tsx` 31–37 行只在 `roomId` 变化时取一次设备列表，表单打开期间新登记的设备不会出现。

**数据流的事实**：发帖不会产生运行，运行也不会产生帖子，两者只在时间线上混排（178–181 行）。分区只是展示层的拆分。

### 2.2 旧模式（圆桌讨论、交叉验证、辩论、流水线）

| 位置 | 内容 |
| --- | --- |
| 后端 `workbench_api.py` | `Flow` 类型（57 行）；建房间的 `flow`（126 行，存为 `initial_flow`，829 行）；发帖的 `flow`（330 行）；账号偏好 `session_flows`（372–401 行）；`plan()` 按模式把一条帖子拆成带阶段的任务（2097–2108 行）；各模式最少 Agent 数（2118 行） |
| 后端 `workbench_state.py` | 会话视图里的 `initial_flow`、`flow`（317、336 行）；任务提示词里的「阶段」（722 行） |
| 前端 | `WorkComposer.tsx`（见上）；`pages/Home.tsx` 建房间时的模式卡片（14–20、185、278–284 行，默认 `pipe`）；`components/Timeline.tsx` 的模式名和帖子上的模式标签（9、188–205 行）；`labels.ts` 的 `MODE_NAME`、`MODE_FIT`、各模式的职责（3–42 行）；`api/workspaceMock.ts` 的模拟实现 |
| 测试 | 后端测试只用到 `direct`，没有一项测试旧模式 |
| 死代码 | `schemas.py` 的 `Mode`、`Duty`、`RoomInput` 没有任何地方引用；`context.py` 的 `build_context`、`compression_prompt` 没人调用（只有 `estimate_tokens` 在用）；`llm.py` 测试模式里为圆桌和辩论准备的固定回复（340–370 行） |

### 2.3 自动分工

- 「自动委托」`agent_to_agent`：模型 Agent 的回复里 `@` 了另一个模型 Agent，服务端自动给后者建任务，最多三层、六个（`workbench_state.py` 565–582 行）。**默认开启**（`workbench_state.py` 27 行）。开关在状态条（`Workbench.tsx` 359 行）和大厅的协作规则（`Lobby.tsx` 264 行）。
- 「协调者自动分派」`auto_reply`：发帖没选 Agent 时，服务端用最便宜的模型选一个 Agent 来回（584 行起）。默认关闭，界面上**没有**开关，只在 `WorkComposer.tsx` 468 行按它显示一句提示。

### 2.4 合并验证一族

| 功能 | 后端 | 前端入口 | 测试 |
| --- | --- | --- | --- |
| 任务分支（Polylogue 内部记录） | `workbench_api.py` 1038–1114 | 左栏「任务分支」、状态条进度、「提交评审」 | `test_workbench.py` 的 `test_room_branch_worktree_authorization` |
| 工作副本、合并验证、意图冲突、组合验证、镜像、测试记录、合并、驳回 | `workbench_api.py` 1115–1590；`merge_verify.py`、`intent_contract.py` | 抽屉「工作副本」（`WorktreePanel.tsx`） | `test_merge_verify_wp3.py`（16 项）、`test_intent_wp4.py`（4 项） |
| 私下验收 | `private_verify.py`（另走 `links.py` 的节点领取） | 抽屉「验收」（`PrivateVerifyPanel.tsx`）、通知页 | `test_private_verify_wp5.py`（4 项） |
| 审批 | `workbench_api.py` 1591–1785（合并接口要求审批） | 抽屉「审批」、时间线里的审批卡片、顶栏胶囊、状态条、通知页 | `test_workbench.py` 的 `test_approval_is_private_to_authorized_viewers_and_single_decision`；`test_rbac_wp2.py` 的 `test_account_based_approval_cross_device_sync_concurrency_and_high_risk_reauth` |
| 审阅结论 | `review_conclusions.py` | 全局导航「审阅」、`pages/Reviews.tsx`、「去审阅」 | `test_reviews_wp6.py`（1 项） |
| Agent 地图 | 无独立接口（读工作副本和 Agent 池） | 全局导航「地图」、`pages/AgentMap.tsx`（合并队列、2.2 路线图） | 无 |

两处牵连要注意：

- **Runner 依赖它**：`runner_api.py` 360、394 行用 `merge_verify.normalize_branch_ref` 校验运行的基准分支。删 `merge_verify.py` 之前要先把这个函数挪走。
- **建房间会自动写一条 `wb_branches` 和一条 `wb_worktrees`**（4B 验收时在测试库里看到）。删房间时 `workbench_api.py` 1895 行连同这些集合一起清理。

### 2.5 复杂角色

`frontend/src/api/rolePresets.ts` 有 11 个内置角色预设，加上用户自定义预设（后端 `/api/role-presets`，`workbench_api.py` 462–523 行，集合 `wb_role_presets`；`main.py` 104 行为它单独改了错误码）。界面有两处：`components/RolePicker.tsx` 用在模型 Agent 的表单（`AgentForm.tsx` 157 行）；团队页（`pages/Agents.tsx` 194–211 行）有一张「开发角色预设」表，经 `listCustomRoles`（43 行）读接口或浏览器本地存储。阶段 3 已确认 Runner Agent 不复用角色预设。

### 2.6 联通节点

`links.py` 加 `node/`：把整个模型 Agent 借给别的房间，在出借人的设备上执行。界面在审批面板里（`RoomLinks.tsx`，顶栏胶囊的说明是「查看审批与联通节点」）和 Agent 地图页。私下验收借用了它的领取接口。路线图写明不做节点 Runner 和跨设备远程执行。4B 方案调查时已确认它借出的是整个 Agent，不是 Model。

## 3. 设计决定

| # | 决定 | 理由 |
| --- | --- | --- |
| D1 | 房间页内分两个页签：`/s/<id>` 是 Work，`/s/<id>/chat` 是 Chat。两个地址渲染同一个页面组件，`useBench` 留在外壳里，切换不重连、不重新加载 | 分区只是展示层的拆分（2.1）。保留一个连接最省事，也不丢实时事件 |
| D2 | 进房间默认是 Work | 路线图把 Work 放在前面，Runner 是这个项目的主线 |
| D3 | Work 只放 Runner Agent；模型 Agent 的 `@` 放在 Chat（按确认项 2） | 模型 Agent 的回复本来就是帖子下的任务，放在聊天里像群里的机器人；Runner 的运行有卡片和分支，自成一区 |
| D4 | Chat 的发帖只用 `direct`，界面上不再有模式切换 | 旧模式按路线图删除。5A 只改界面，5B 再让后端拒绝新的旧模式帖子 |
| D5 | 不在 5A 新建组件库或状态管理；拆出的组件复用现有的 `Thread`、`RunCard`、`AgentRunPanel`、`RunnerAgents`、`MemoryPanel`、`FileList`、`FilePreview` | 去繁就简，回归面最小 |
| D6 | 未读提示只用页面内存，切过去就清掉。Chat 页签亮点：收到别人发的帖子（`post` 事件），或任务事件（`task`）的状态变了。Work 页签亮点：收到运行事件（`agent_run`），且是新运行或状态变了，不论是谁的。自己发的帖子不算；重连后的整份快照不算 | 不改后端、不存已读状态。模型 Agent 的回复以任务事件到达，不是帖子，所以要算任务 |
| D7 | 5A 不改后端 `app/` 下的任何文件 | 让 5A 能单独回退，验收时用文件差异核对 |

## 4. 5A：界面与数据边界

### 4.1 外壳（两区共用）

- 顶栏：返回、房间标题和仓库、**Work / Chat 页签**、成员头像、邀请（房主）、**侧栏开关**（在 Work 区开关右侧抽屉，在 Chat 区开关左侧文件栏，沿用现在的两个按钮的样式和窄屏时的互斥逻辑）。审批胶囊去掉（按确认项 5）。
- 状态条：花费与预算、「开放调用」（借用模型和 `@` 别人的模型 Agent 都依赖它）、「记忆提炼」、「自动委托」。去掉审批模式、流程进度。「自动委托」默认开启，5A 保留这个开关让房主能关掉，5B 删代码时一并去掉。
- 离线横幅、重连横幅照旧。
- 模型 Agent 的设置弹窗（`AgentForm` 和 `editing` 状态）放在外壳，两区都能打开。
- 大厅阶段（`phase === 'lobby'`）照旧显示 `Lobby`，不分区；但大厅里的审批模式选择和摘要、「独立 Worktree」开关按 4.4 去掉。

### 4.2 Work 区

| 部分 | 内容 |
| --- | --- |
| 中栏 | 只有运行卡片（`b.agentRuns`），按时间排。空状态说明怎样新建 Runner Agent、怎样 `@` 发起 |
| 发言框 | 从 `WorkComposer` 拆出只走 `runMode` 的部分：`@` 列表只列自己的 Runner Agent，「接着做」的提示条、在线判断、幂等的 `client_id`、去掉 `@名称` 的逻辑原样保留。没有附件、没有模式、没有模型 Agent |
| 右侧抽屉 | 页签：运行（`RunnerAgents` 加运行记录，**默认页签**）、记忆、模型（原「Agent」页签：房间里的模型 Agent，加入、暂停、移出、设置，借用模型要先把模型加进房间）、成员 |
| 运行记录 | `AgentRunPanel` 保留运行列表和过程。按确认项 2 去掉「直接下发」表单，连同只为它服务的设备读取、「接手」按钮和接手提示（接口不动）。接手只走运行卡片的「接着做」 |
| N4 | `RunnerAgents` 在每次打开「新建」或「编辑」时重新取一次设备列表。「新建」的默认设备、工作区、Driver 等新列表到了再填（列表到之前下拉框显示「加载中」，保存按钮不可点）。取设备失败时表单里给出错误，不清空已填内容 |

点运行卡片的「查看过程」照旧打开抽屉的运行页签并定位到这条运行。

### 4.3 Chat 区

| 部分 | 内容 |
| --- | --- |
| 中栏 | 只有帖子（`Thread`，含模型 Agent 的任务和接力）和发件箱的待发气泡。**全部帖子都显示**，去掉按任务分支过滤（`visiblePosts`），否则旧分支上的帖子再也看不到。旧模式的帖子照常显示，保留原来的模式标签。房间事件小条去掉（它显示的事件全部来自被移除的功能，见 2.1） |
| 发言框 | 从 `WorkComposer` 拆出发帖的部分：文字、`@` 模型 Agent、目标芯片、附件（上传、拖放、粘贴截图、按 Agent 投递、私有附件）、接力、预算拦截。`flow` 固定为 `direct`，不再读写 `session_flows`；不再传 `branch_id`（后端会退回房间当前的分支，2151 行）。「未指定 Agent 时由协调者分派」那句提示原样保留（只在 `auto_reply` 为真时出现，界面上没有开关） |
| 左栏 | 共享文件列表（原左栏下半部分）；点开预览、附加到发言。附件选择 `attached` 放在 Chat 区这一层，由发言框、文件列表、文件预览共用 |
| 右侧 | 无。Chat 区不显示 Runner 的东西 |

### 4.4 移除的界面入口（按确认项 3、4、5）

确认项都按建议通过时，5A 从界面上去掉下面这些。对应的后端接口在 5A 里仍然存在，5B 删除。

| 去掉 | 位置 |
| --- | --- |
| 发言框的模式切换、目标顺序编号、各模式说明 | `WorkComposer.tsx` |
| 建房间时的模式卡片（请求里不再传 `flow`，后端默认 `direct`）、「命令审批档位」选择；房间列表上的「待审批」标记 | `Home.tsx`（264–272、95 行） |
| 大厅的审批模式选择和摘要、「独立 Worktree」开关（「自动委托」保留，见 4.1） | `Lobby.tsx`（266、286–287、326 行） |
| 状态条的审批模式、流程进度；顶栏的审批胶囊 | `Workbench.tsx` |
| 左栏的任务分支；中栏头的分支名、模式标签、「提交评审」「去审阅」 | `Workbench.tsx` |
| 抽屉的工作副本、验收、审批页签；时间线里的审批卡片；房间事件小条；空状态里的旧文案 | `Workbench.tsx` |
| 全局导航（侧栏和手机底栏）的「审阅」「地图」；对应路由去掉，落到已有的「其他地址回首页」 | `Layout.tsx`、`main.tsx` |
| 助手里跳到审阅、地图的链接和知识条目；通知页里跳到审阅的链接 | `PollyAssistant.tsx`（249–250、281 行）、`pollyKnowledge.ts`（47、55、147 行）、`Notifications.tsx`（171 行） |
| 模型 Agent 表单里的角色预设选择器，换成普通的多行文本框（字段不变）；团队页的「开发角色预设」表 | `AgentForm.tsx`、`Agents.tsx`（194–211 行） |

通知页（`Notifications.tsx`）里审批和私下验收两部分的列表在 5A 不动，5B 随后端一起删。删掉入口后没人再引用的前端文件（如 `WorktreePanel.tsx`、`PrivateVerifyPanel.tsx`、`RolePicker.tsx`）在 5A 可以先留着，5B 统一删除；构建不报未使用文件，类型检查照常通过即可。

### 4.5 移动端

- 宽度 ≤1024px：页签放在顶栏标题下面一行，始终可见。Work 区的右侧抽屉、Chat 区的文件栏沿用现在的覆盖式抽屉和遮罩。
- 验收用 390×844（手机）和 1500×950（桌面）两种尺寸。

### 4.6 状态归属

| 状态 | 放在哪 |
| --- | --- |
| `useBench` 的全部数据、WebSocket | 外壳，两区共享 |
| 当前是哪个区 | 地址（`/chat` 结尾与否） |
| 未读圆点 | 外壳的内存状态（规则见 D6） |
| 模型 Agent 设置弹窗（`editing`） | 外壳 |
| 发件箱（`useOutbox`） | 外壳持有，待发气泡只在 Chat 区显示；离线横幅两区都显示 |
| 附件选择 `attached`、接力 `relay` | Chat 区这一层 |
| 发言框里没发出的文字 | 各自的发言框。切区后丢失可以接受，验收不要求保留 |
| 抽屉开关、页签（默认「运行」）、`focusRun`、「接着做」的 `continuedRun` | Work 区 |
| 文件栏开关、预览中的文件 | Chat 区 |

## 5. 5B：清理边界（交接在 5A 验收后写）

按第 11 节确认项 3–6 的决定执行。每一项都是「后端接口和代码 + 前端死代码 + 模拟数据 + 测试」一起删，一项一个提交。

| # | 删除 | 注意 |
| --- | --- | --- |
| B1 | 旧模式：`Flow` 只留 `direct`，发帖接口对其他值返回 400；`plan()` 和最少人数只剩 `direct`；偏好里的 `session_flows` 读时丢弃、不再写；`initial_flow` 不再写；前端的模式类型、`labels.ts` 的模式词条、模拟实现 | 旧帖子的 `flow` 照常读出和显示，不做数据迁移。补一条测试：非 `direct` 的新帖被拒 |
| B2 | 自动分工（若确认项 3 包括 B）：`agent_to_agent`、`auto_reply` 两个策略和对应代码；状态条和大厅里的「自动委托」开关；`WorkComposer` 里协调者那句提示 | 策略字段读时忽略，旧房间的设置不迁移 |
| B3 | 角色预设：`/api/role-presets` 四个接口、`main.py` 的特殊错误码、`RolePicker.tsx`、`rolePresets.ts` | 模型 Agent 的 `role` 字段保留。`wb_role_presets` 的数据留在库里 |
| B4 | 合并验证一族（2.4 全部）：先把 `normalize_branch_ref` 挪进 Runner 自己的模块并保留它的测试，再删 `merge_verify.py`、`intent_contract.py`、`private_verify.py`、`review_conclusions.py` 和相关接口、前端面板、页面、客户端方法、模拟数据、通知页的两部分；删除 4 个测试文件，删除 `test_workbench.py`、`test_rbac_wp2.py` 里依赖它们的 3 项。建房间不再写 `wb_branches`、`wb_worktrees` | 删房间时继续清理这些旧集合，免得留下孤儿记录。这一项最大，可以再拆成后端、前端两个提交 |
| B5 | 联通节点（若确认项 3 包括）：`links.py`、`node/`、`RoomLinks.tsx` | 要在 B4 之后做（私下验收引用它） |
| B6 | 死代码：`schemas.py` 的 `Mode`、`Duty`、`RoomInput`，`context.py` 的两个函数，`llm.py` 为圆桌、辩论准备的固定回复；`sandbox.py`（没有任何模块导入它，只有 `merge_verify.py` 的注释提到）及其 `SANDBOX_*` 配置；前端 `components/CodeRunner.tsx`（没有任何组件引用） | 只删没人引用的部分，删前用搜索再确认一次 |

5B 完成后，第 7 节的集成测试和四套测试再跑一遍，审查方重做一次浏览器验收。

## 6. 历史数据

| 数据 | 处理 |
| --- | --- |
| 旧模式的帖子和任务 | 不迁移。Chat 区照常显示，保留模式标签，可以接力，不能再用旧模式发新帖 |
| 已有的运行和交接 | 不受影响，Work 区照常显示，能「接着做」 |
| 任务分支、工作副本、审批、私下验收、审阅结论、角色预设、联通记录 | 不迁移、不删除。界面不再显示。删房间时照常清理 |
| 账号偏好里的 `session_flows`、浏览器本地的 `polylogue.sessionFlow.v1`、`polylogue.rolePresets.v1` | 5A 不再读写；5B 读时丢弃。不主动清理浏览器存储 |

不做破坏性迁移，所以退回 5A、5B 的代码后，旧数据仍然完整。

## 7. 整体集成测试

后端新增一个测试文件（建议 `tests/test_room_integration.py`），沿用 `test_runner_handoff.py`、`test_runner_memory.py`、`test_runner_model_loop.py` 的支架：真实后端应用、真实 `Supervisor`、mock Driver、真实的本地裸仓库。

**测试模式的取舍**：`fake = True` 时聊天里的模型会给出固定回复，但借用模型的转发口直接返回固定事件流、不写用量，第 4 步的记账没法断言。所以整条用例用 `fake = False`（同 `test_runner_model_loop.py`）：聊天的模型调用替换 `app.workbench_state.model_request`，转发口的上游替换 `runner_gateway.open_upstream`。两边都会写用量，第 4 步按 `run_id` 挑出运行的那几条再断言。

一条用例按顺序做：

1. 两个成员 Host、Alice 进一个已开始的房间，Host 的模型 Agent 已共享。
2. **Chat**：Alice 上传一个共享文本文件，发帖 `@` Host 的模型 Agent 并把文件投给它（模型调用用替换函数返回固定文字）。断言任务完成、Host 能看到帖子和文件、运行列表仍为空。
3. **Work**：Host 的「规划」Runner Agent 运行，Agent 写一条共享记忆，推送 `01.md`。断言帖子数没变。
4. Alice 的「执行」Runner Agent 借用 Host 的模型，接着 Host 的任务：读到那条记忆，经中转口调一次模型，推送 `02.md`。断言运行带借用快照、同一条任务分支；按 `run_id` 取出的用量记在 Host 名下，发起人是 Alice。
5. Host 的「检测」接着做：改那条记忆，推送 `03.md`。断言记忆升到第 2 版，修改者（`updated_by`）是 Host 和「检测」这个 Agent。
6. 收尾断言：帖子只有第 2 步那一条，运行三条且同一个任务号，交接文档三份。

这条测试不新增生产代码。mock Driver 在一次运行里调记忆工具和借用模型的写法，以 `test_runner_memory.py`、`test_runner_model_loop.py` 现有的提示词格式为准；一次运行里两样都要用而 mock 不支持时，先问，不要改 Driver。

**回归矩阵**（5A、5B 交回时都要给出）：

| 能力 | 自动化测试 | 浏览器 |
| --- | --- | --- |
| 运行卡片、取消、查看过程 | `test_runner_api.py`、`test_runner_loop.py` | Work 区 |
| 手动接手 | `test_runner_handoff.py`、`test_runner_roles.py` | Work 区「接着做」 |
| 共享记忆 | `test_runner_memory.py`、`test_memory_history.py` | Work 区「记忆」 |
| 借用模型 | `test_runner_borrowing.py`、`test_runner_gateway.py`、`test_runner_model_loop.py` | Work 区新建、运行卡片标注 |
| 聊天与模型 Agent | `test_workbench.py`、`test_assistant_chat.py` | Chat 区 |
| 文件 | `test_workbench.py` | Chat 区上传、预览、私有附件 |
| 串起来 | 新增的整体集成测试 | 第 9 节 C8 |

## 8. 5A 的任务

| # | 内容 |
| --- | --- |
| T0 | 文档入库：本文、`handoff-astra-phase5.md`、`roadmap.md` 阶段 5 一行改成「分两批：5A 分区与集成测试，5B 清理；方案见 phase5-plan.md」 |
| T1 | 外壳：两个地址、页签、`useBench` 上移、未读圆点、状态条与顶栏的精简、侧栏开关（4.1、4.5、4.6） |
| T2 | Work 区：运行卡片时间线、只走 Runner 的发言框、右侧四个页签、去掉直接下发表单、N4（4.2） |
| T3 | Chat 区：帖子时间线（去掉分支过滤）、只发 `direct` 的发言框、左侧文件栏（4.3） |
| T4 | 移除 4.4 表里其余的入口：首页、大厅、全局导航和路由、助手和通知页的链接、角色预设 |
| T5 | 模拟数据与模拟接口跟上（`runnerMock.ts`、`workspaceMock.ts`）。新增一个前端测试 `frontend/tests/phase5-areas.test.mjs`，写法照 `frontend/tests/phase1-review.test.mjs`（`node:test` 加 TS 转译），至少覆盖：发帖请求的 `flow` 是 `direct` 且不带 `branch_id`；Runner 发起时去掉 `@名称`；D6 的未读规则（建议把规则写成一个纯函数再测）；N4 打开表单时重新取设备 |
| T6 | 第 7 节的整体集成测试 |
| T7 | `README`、`CHANGELOG`、`handoff.md` 第 0 节 |

T1–T5 都是前端，可以按顺序一个任务一个提交；T6 与前端无关，可以在 T1 之前或之后做。

## 9. 5A 的验收标准

| # | 标准 |
| --- | --- |
| C1 | 四套测试全部通过（前端含 `frontend/tests/` 下的 `node:test` 测试），已有测试的断言没有改动 |
| C2 | `git diff --stat <基线>..HEAD -- polylogue-2.0-github/backend/app polylogue-2.0-github/runner polylogue-2.0-github/node` 为空 |
| C3 | `/s/<id>` 进入 Work，`/s/<id>/chat` 进入 Chat；页签切换、浏览器前进后退都正确；切换时不重新连接（WebSocket 连接数不变） |
| C4 | Work 区：时间线只有运行卡片；`@` 列表只有自己的 Runner Agent；发起、取消、查看过程、「接着做」与阶段 3、4 的已验收行为一致；右侧只有运行、记忆、模型、成员，默认是运行 |
| C5 | Chat 区：时间线显示全部帖子（含旧任务分支上的），旧模式的帖子带原标签；能 `@` 模型 Agent 并收到回复；附件上传、投递、预览、私有附件规则与原来一致；发帖请求的 `flow` 是 `direct`，不带 `branch_id` |
| C6 | 4.4 表里的入口都不再出现；直接打开 `/reviews`、`/agent-map` 回到首页 |
| C7 | N4：表单开着时登记一台新设备，关掉再点「新建」，新设备出现在列表里，不用切页签；第一台设备也会被自动选中 |
| C8 | 两个成员、两个浏览器、真实后端：Chat 里聊天传文件、`@` 模型 Agent；Work 里甲规划、乙借用甲的模型接着执行、甲检测，记忆在三步之间可见；未读圆点按 D6 亮起和清除（审查方实测） |
| C9 | 390×844 下两区都能完成 C4、C5 的主要操作：页签始终可见，Work 区能打开抽屉新建 Runner Agent，Chat 区能打开文件栏（审查方实测） |
| C10 | 第 7 节的集成测试存在，并按步骤断言；T5 的前端测试存在并覆盖所列四项 |

## 10. 风险

| # | 风险 | 处理 |
| --- | --- | --- |
| R1 | 拆 `WorkComposer` 时破坏阶段 3 验收过的 `@` 发起、接手、幂等 | 拆分只搬代码不改逻辑；审查方按阶段 3 的 C8 清单重测 |
| R2 | 5A 与 5B 之间，旧功能的接口仍可被直接调用 | 接受。界面不再提供入口 |
| R3 | 旧模式的帖子保留标签，成员可能以为功能还在 | 接受。发言框里已经没有入口 |
| R4 | 前端只有少量 `node:test` 测试，没有组件级测试 | 类型检查、构建、T5 的前端测试，加审查方的浏览器实测 |
| R7 | 「自动委托」默认开启，5A 到 5B 之间仍会生效 | 5A 保留开关，房主可关；5B 删除 |
| R5 | B4 删 `merge_verify.py` 会断掉 Runner 的分支名校验 | B4 第一步先挪函数，测试一起挪 |
| R6 | 删审批会改掉 `test_rbac_wp2.py` 里的一项 | B4 里写明删的是哪一项、为什么，C1 的「不改既有断言」对 5B 改为「只删被清理功能的测试」 |

## 11. 需要负责人确认

**2026-12-08 负责人回复：8 条全部同意。**

1. **分区形式**：房间里做 Work、Chat 两个页签，地址分别是 `/s/<房间>` 和 `/s/<房间>/chat`，进房间默认 Work，不在左侧主导航加新项。**建议：同意。**
2. **两区放什么**：Work 只放 Runner Agent（`@` 发起、运行卡片、接着做、记忆、借用模型）；`@` 模型 Agent 让它回话，放在 Chat，只保留「自由协作」。运行面板里不经 Runner Agent 的「直接下发」表单去掉，接口保留。**建议：同意。**
3. **「分布任务执行」指哪个**（可多选）：A. 流水线模式（规划 → 编码 → 审查，多个模型 Agent 分工接力）；B. 自动委托和协调者自动分派（服务端替你选 Agent、Agent 之间自动 `@`）；C. 联通节点（把整个模型 Agent 借给别的房间，在出借人的设备上执行）。**建议：A、B、C 都删。** C 留下的话，它的入口要从审批面板挪到 Work 区的「模型」页签。
4. **复杂角色**：指模型 Agent 的角色预设库（11 个内置预设加自定义预设）。删掉预设库，模型 Agent 的角色说明保留为一个普通文本框。Runner Agent 的分工说明不受影响。**建议：同意。**
5. **现有合并验证的去留**：任务分支、工作副本、合并验证、意图冲突、私下验收、审批、审阅结论、Agent 地图整体删除，代码验证和合并交给 GitHub。**建议：删除。**
6. **旧数据**：不迁移、不删除。旧模式的帖子在 Chat 里照常显示；删掉的功能不再显示它们的数据；以后新帖只能用「自由协作」。**建议：同意。**
7. **顺序**：先做 5A（分区、移除旧入口、集成测试，后端代码不动），验收合并后再做 5B（删后端代码和测试）。5B 的交接在 5A 验收后写。**建议：同意。**
8. **基线和分支**：4B 合并后的 `origin/main`，5A 的分支叫 `feat/runner-phase5-workchat`。**建议：同意。**

**基线调整（2026-12-08）**：C10 未通过，4B 暂不合并，负责人决定先继续开发。5A 改为从 `feat/runner-phase4-model` 上提交了验收文档的那个提交切出，分支名不变。4B 修好合并后，5A 的 PR 以 `main` 为目标，差异里只剩 5A 自己的提交（前几批都用合并提交，4B 的提交会原样进入 `main`）。4B 的修复如果改到了 5A 也改的文件，由实现方把 5A 分支在 `main` 上重新整理，再交审查方复验 C1。
