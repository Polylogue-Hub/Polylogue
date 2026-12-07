# Runner · 第三阶段实施方案：双 Agent 协作

> 规划与验收：Fable（审查会话）　实现：GPT Astra 6.2
> 状态：待实现　日期：2026-12-07

## 0. 交接上下文

| 项 | 内容 |
| --- | --- |
| 基线 | `feat/runner-phase2` @ `a35ebed`（验收通过，未推送） |
| 工作分支 | `feat/runner-phase3`，从 `feat/runner-phase2` 切出 |
| 前置阅读 | [handoff-astra-phase3.md](handoff-astra-phase3.md)（环境与规则）、[roadmap.md](roadmap.md)（方向）、[phase2-plan.md](phase2-plan.md)（任务链、交接文档、推送的出处） |
| 验收标准 | 第 9 节 |

## 1. 目标与非目标

**目标**：成员在房间里给自己的 Agent 起名字、写分工说明，在对话框里 `@` 它来发起运行；规划、执行、检测几步由不同的 Agent 依次接手，落在同一条任务分支上。

```text
成员甲：@规划 给登录接口加限流          → Agent A 出方案，写进 handoff/<任务号>/01.md
成员乙：点「接着做」，@执行 按方案实现    → Agent B 实现并自测，02.md
成员甲：点「接着做」，@检测 检查这次改动  → Agent A 审查并验证，03.md
成员  ：在 GitHub 上开 PR 合并；或再点「接着做」让 @执行 返工
```

每一步都由成员手动发起。系统只做三件事：记住每个 Agent 的名称和分工说明；把分工说明带给 Agent；把这些运行按时间显示在对话里。「接着做」用的是第二阶段的 `continue_from`，没有新机制。

**非目标**：

| 不做 | 说明 |
| --- | --- |
| 自动调度：上一步结束后自动触发下一步 | 负责人已定，每一步手动调用 |
| 固定的步骤类型（规划、执行、检测作为系统里的枚举）、流程状态机、检测结论的结构化字段 | 分工只是成员写的一段文字。检测通过与否由成员读回复判断 |
| 调用别的成员的 Agent | Agent、Runner、计算资源都是成员自己的。要别人的 Agent 干活，就在对话里叫那位成员来调用 |
| 改动现有的发帖流程、`wb_agents`（模型配置）、角色预设、圆桌与交叉验证 | 不改也不接。删除和合并在阶段 5 |
| 设备协议的任何变更 | 见 D3 |
| 借用模型、共享记忆 | 阶段 4 |
| 界面分区 | 阶段 5。本阶段只在现有对话流和右侧抽屉里加东西 |

## 2. 现状（路线图第 4 节要查清的两件事）

### 2.1 现有的 @Agent 是怎么触发执行的

- 前端 `WorkComposer.tsx` 里输入 `@` 弹出的列表是 `session.agents`，选中后只做一件事：把这个 Agent 的 id 加进 `targets`。
- 发送时调用 `POST /api/sessions/{rid}/posts`（`workbench_api.py` 的 `post`），请求体带 `agent_ids` 和 `flow`。服务端不解析正文里的 `@`。
- 服务端为每个目标建一条 `wb_tasks`，由 `state.schedule()` 在服务端直接调用模型接口（`llm.py`）。
- 这里的 Agent 是 `wb_agents`：供应商、模型、密钥加一段系统提示词。按路线图的说法，它是「Model」，不是在成员电脑上干活的 Agent。

Runner 的运行走另一条路：`POST /api/sessions/{rid}/agent-runs`（`runner_api.py` 的 `create_run`），只能从右侧抽屉的「运行」面板下发。运行的变化通过 `agent_run` 事件广播给房间，快照里带最近 20 次运行（`main.py` 的 `snapshot_extras`），但对话流不显示它们。

两条路没有交集。**结论**：不把 Runner 接进发帖接口。在对话框里 `@` 到 Runner Agent 时，前端改为调用 Runner 的接口；对话流把运行和帖子按时间排在一起显示。

### 2.2 现有的角色数据

| 现有的东西 | 位置 | 本阶段 |
| --- | --- | --- |
| 模型 Agent 的 `role`（系统提示词，最长 5000 字） | `wb_agents`、`AgentForm.tsx` | 不用，不动 |
| 角色预设（名称加提示词，每人最多 50 个）和 11 个内置预设 | `wb_role_presets`、`/api/role-presets`、`rolePresets.ts`、`RolePicker.tsx` | 不用，不动。形状相同，但它挂在账号上、和讨论用的内置预设绑在一起 |
| 流程里的阶段角色：规划、编码、审查、交叉验证、裁判、正方、反方 | `workbench_api.py` 的 `plan()` | 不用，不动。属于要删的「复杂角色设定」 |
| 自动分派的协调者 | `workbench_state.py` 的 `auto_route` | 不用，不动。同上 |

后三项是否删除、角色预设是否并入 Runner Agent，在阶段 5 决定。

### 2.3 约束

1. `agent_run.create` 要求下发人是 Runner 的主人且是房间成员（`permissions.py`）。本阶段不放宽。
2. 接手的规则不变（[phase2-plan.md](phase2-plan.md) 4.3）：上一次运行已成功并已推送；所选工作区与它是同一个仓库的克隆；模式为 `workspace_write`。
3. 只读运行不推送、不写交接文档，所以接不进任务链。经 Agent 发起的运行一律用 `workspace_write`。
4. 交接文档的「任务」一节是 Runner 收到的提示词原文，标题取它的第一行（[phase2-plan.md](phase2-plan.md) 5.2）。
5. 接手的运行开始前，Runner 会在提示词前面加一句「先阅读交接文档」。
6. `mock` Driver 只在提示词以 `mock:` 开头时按步骤执行，否则把整段提示词写进 `POLYLOGUE_MOCK.md` 并原样作为回复。

## 3. 关键设计决定

| # | 决定 | 理由 |
| --- | --- | --- |
| D1 | 新增一种房间内的记录「Runner Agent」：名称、分工说明，加上它在哪里运行（设备、工作区、Driver、模型） | 负责人的流程里 Agent A 既规划又检测，所以「角色」不是系统概念，只是成员给自己的 Agent 写的分工。成员可以建一个 Agent 写两种分工，也可以建两个，系统不管 |
| D2 | 成员只能调用自己的 Runner Agent；房间里所有成员都能看到每个人的 Agent 和分工说明 | 约束 1。看得到别人的，才知道下一步该叫谁 |
| D3 | 设备协议不变。服务端在下发时把分工说明拼在提示词后面，Runner 不知道有「角色」 | 第二阶段的 Runner 不用升级就能用。分工说明随提示词进入交接文档的「任务」一节。代价：文档的表格里没有单独的「角色」行 |
| D4 | 分工说明拼在任务原文**后面** | 约束 4：交接文档的标题仍然是任务的第一行 |
| D5 | 运行记录保存发起时的 Agent 名称和分工说明的副本 | Agent 之后被改名、改分工、删除，都不影响已有的运行和文档 |
| D6 | 运行不写进帖子表。对话流在前端把运行和帖子按创建时间合并显示 | 不碰发帖接口。阶段 5 的 Work 区本来就是以运行为主的一条流 |
| D7 | 经 Agent 发起运行用一个新接口，不给现有的 `agent-runs` 请求体加字段 | 现有接口要求设备、工作区、Driver 必填；新接口只需要提示词，其余取自 Agent |
| D8 | 「不改代码」只写在规划和检测的分工说明里，系统不强制 | 强制需要只读运行也能写交接文档，那要改设备协议。Agent 如果改了代码，改动会出现在交接文档的「改动的文件」和面板的 diff 里，成员看得到。卡片上的提交数和文件数包含交接文档那个提交，单看它分不出有没有改代码 |

## 4. 数据与接口（契约）

### 4.1 Runner Agent

存放在集合 `wb_runner_agents`：

```json
{"id": "ragent_…", "session_id": "…", "owner_id": "…",
 "name": "规划", "role": "你负责规划，不写实现代码。…",
 "runner_id": "rn_…", "workspace_id": "ws_3f9a2c11b0d4", "driver": "codex", "model": "gpt-5.6-luna",
 "created_at": "…", "updated_at": "…"}
```

| 字段 | 规则 |
| --- | --- |
| `name` | 匹配 `^[^\s@]{1,16}$`。同一个成员在同一个房间里不能重名；不同成员可以重名 |
| `role` | 分工说明。去掉首尾空白后 1 到 2000 字 |
| `runner_id` | 必须是本人的、未吊销的 Runner |
| `workspace_id`、`driver` | 必须出现在这个 Runner 最近一次 `hello` 上报的列表里。不要求 Runner 此刻在线，也不要求 Driver 此刻可用 |
| `model` | 可选。省略或 `null` 表示用 Driver 的默认模型；空字符串不合规则（`400`），前端在输入框为空时发 `null` |
| 数量 | 每个成员在每个房间最多 8 个 |

返回给界面的样子（下称「Agent 视图」）：

```json
{"id": "ragent_…", "session_id": "…", "owner_id": "…", "owner_name": "张三",
 "name": "规划", "role": "…",
 "runner_id": "rn_…", "runner_name": "笔记本", "online": true,
 "workspace_id": "ws_…", "workspace_name": "Polylogue", "remote_id": "github.com/polylogue-hub/polylogue",
 "driver": "codex", "model": "gpt-5.6-luna", "created_at": "…", "updated_at": "…"}
```

- `runner_name`、`workspace_name`、`remote_id`、`online` 在返回时从 Runner 记录现取。Runner 已吊销或工作区已不在列表里时，对应的值为 `null`，`online` 为 `false`。
- `online` 的算法与 `GET /api/runners` 相同。
- 列表只包含**当前房间成员**的 Agent，按创建顺序。成员被移出房间后，他的 Agent 不再出现。

### 4.2 接口

都在 `runner_api.py`，路径前缀 `/api/sessions/{rid}/runner-agents`。

| 方法与路径 | 请求体 | 返回 | 谁可以 |
| --- | --- | --- | --- |
| `GET` | 无 | Agent 视图的列表 | 房间成员 |
| `POST` | `name`、`role`、`runner_id`、`workspace_id`、`driver`、`model`（可选） | `201` 加 Agent 视图 | 房间成员，为自己建 |
| `PUT /{aid}` | 同 `POST`，整体替换 | Agent 视图 | Agent 的主人 |
| `DELETE /{aid}` | 无 | `204` | Agent 的主人 |
| `POST /{aid}/runs` | `prompt`、`continue_from`（可选）、`client_id`（可选） | `201` 加运行对象 | Agent 的主人 |

- 请求体用 `runner_models.py` 里的严格模型（`extra="forbid"`）。
- 增、改、删成功后，向房间广播 `{"type": "runner_agents", "runner_agents": [Agent 视图…]}`（整个列表）。
- 快照增加 `runner_agents`（同一个列表），做法与现有的 `agent_runs` 相同。
- 房间不必已开始协作就能管理 Agent；发起运行仍要求房间已开始。这只是接口的规则：界面的入口在工作台里，房间开始之后才看得到，不用给大厅页加入口。

错误：

| 情况 | 响应 |
| --- | --- |
| 不是房间成员 | `403 forbidden`（与现有运行接口一致） |
| 字段不合规则 | `400`（现有的校验错误格式） |
| 本人在这个房间里已有同名 Agent | `409 duplicate` |
| 超过 8 个 | `400 agent_limit` |
| Runner 不是本人的，或已吊销 | `403 forbidden` |
| 工作区不在 Runner 的列表里 | `400 workspace_unknown` |
| Driver 不在 Runner 的列表里 | `400 driver_unavailable` |
| `PUT`、`DELETE`、发起运行时，Agent 不存在、不在这个房间、不是本人的 | `404 not_found` |

### 4.3 经 Agent 发起运行

`POST /api/sessions/{rid}/runner-agents/{aid}/runs` 等同于用下面这些值调用现有的 `POST /api/sessions/{rid}/agent-runs`，并且经过它的全部检查（设备在线、Driver 可用、工作区存在、接手的三条规则、房间内活动运行不超过 3 个、`client_id` 去重）：

| 值 | 来源 |
| --- | --- |
| `runner_id`、`workspace_id`、`driver`、`model` | Agent 记录 |
| `prompt`、`continue_from`、`client_id` | 请求体 |
| `mode` | 固定 `workspace_write` |
| `base_ref` | 房间的基准分支 |
| `timeout_s` | 固定 1800 |

两个接口共用同一段创建逻辑，不要复制一份。

`client_id` 的去重范围不变：同一个成员在同一个房间里，不分接口。新接口的顺序是：核对房间成员身份和房间已开始 → 按 `client_id` 去重，命中就直接返回那次运行 → 再查找 Agent。所以断网重试时即使 Agent 刚被删掉，拿到的仍是已经建好的那次运行，不是 `404`。

### 4.4 运行记录的新字段

`wb_agent_runs` 增加三个字段，随运行对象返回给界面：

```json
{"agent_id": "ragent_…", "agent_name": "规划", "agent_role": "你负责规划，不写实现代码。…"}
```

从面板直接下发的运行，三个字段都是 `null`。它们是发起那一刻的副本（D5）。运行对象的 `prompt` 仍然是成员输入的原文。

### 4.5 下发给 Runner 的提示词

`claim` 响应里的 `prompt`：

- 运行没有 `agent_name`：就是 `prompt`，与第二阶段逐字节相同。
- 有：按下面的格式拼接，拼接发生在 `claim` 时，不改存下来的 `prompt`。

```text
<prompt 原文>

---
你在这个任务里的角色：<agent_name>
分工说明：
<agent_role>
```

也就是 `f"{prompt}\n\n---\n你在这个任务里的角色：{agent_name}\n分工说明：\n{agent_role}"`。

设备协议的模型（`Hello` 到 `Complete`）、`FEATURES`、`runner/tests/fixtures/protocol/` 都不改。

## 5. 后端改动

| 文件 | 改动 |
| --- | --- |
| `runner_models.py` | `RunnerAgent`（4.1 的六个可写字段）和 `RunnerAgentRun`（`prompt` 的规则同 `Create.prompt`，加 `continue_from`、`client_id`） |
| `runner_service.py` | `AGENTS = "wb_runner_agents"`；`agent_view(db, agent, instant)`；`room_agents(db, room, instant)`；`instructed(run)`（4.5）；`queued()` 增加可选的 `agent` 参数并写入 4.4 的三个字段；`claim()` 的 `prompt` 改用 `instructed(run)`；`purge_room_agent_runs()` 同时删掉这个房间的 Runner Agent |
| `runner_api.py` | 4.2 的五个接口；把 `create_run` 的主体提成一个两处共用的函数 |
| `main.py` | `snapshot_extras` 增加 `runner_agents` |

不改 `workbench_api.py`、`workbench_state.py`、`permissions.py`、`merge_verify.py`、`links.py`、`private_verify.py`、`node/`、各个 Dockerfile。权限用现有的 `agent_run.view`（看列表）和 `agent_run.create`（建、改、发起运行时核对 Runner 归属）。

## 6. Runner 改动：三项加固

第二阶段验收留下的建议里，这三项并进本阶段（[review-phase2.md](review-phase2.md) 第 3 节的 N4、N1、N2）。N3 不做。N5 随 7.3 的卡片改掉。

### 6.1 用环境变量指定配置目录（N4）

- `Config()` 没有显式传入 `home` 时，先看环境变量 `POLYLOGUE_RUNNER_HOME`，没有再用 `~/.polylogue-runner`。显式传入的优先。
- `doctor` 第一行打印正在使用的配置目录。
- 这个变量不会传给 Agent 的子进程：`proc.environment()` 已经去掉所有 `POLYLOGUE_` 开头的变量，补一条测试固定这一点。
- 配置目录可以不在主目录下了，所以清洗规则加一条：配置目录本身的路径（各种写法）替换为 `[runner]`。这条规则排在 worktree 规则和主目录规则之后：worktree 路径仍然先被换成 `.`；配置目录在主目录下时，输出与现在相同（`~/.polylogue-runner`），现有测试的断言不受影响。

### 6.2 清洗补上 Git Bash 写法的路径（N1）

`protocol.py` 的 `path_spellings()`：路径带盘符时，多产生一种写法 `/c/Users/…`（盘符小写、去掉冒号、正斜杠）。主目录、worktree、配置目录三种路径都因此覆盖。

`path_spellings()` 的结果同时用于清洗规则和增量的保留判断，所以流式增量自动覆盖。`test_protocol.py` 里「每一个单切分点、逐字符、随机多切分点」的那组测试要把新写法加进去。

这组测试里有一条现有断言写死了 `path_spellings()` 恰好返回四种写法。它描述的正是本任务要改的清单，允许把期望值改成五种。这是「已有断言不改」的唯一例外，提交说明里写明。

### 6.3 清洗带凭据的地址（N2）

`https://user:token@host/…` 这种地址里 `@` 之前的部分，在 `Buffer.clean()` 里抹掉：`(?<=://)[^/\s@]{1,1024}@` 替换为空。它比 `workspace.remote_error()` 现有的规则多一个长度上限，原因见下一段。事件、结果、交接文档都经过 `clean()`，一处改动全部覆盖。

流式增量要另外处理。一批文本的末尾如果可能是这种地址的前半截，这段尾巴和现有的密钥尾巴一样留在缓冲里，等下一批拼上再判断。两种情况都算：以 `:` 或 `:/` 结尾；或者是 `://` 加上一段不含 `/`、空白、`@` 的文字（最长 1024 字符，超过就照常发出）。保留的上限和 `clean()` 的上限必须是同一个数：同一段文字整块到达和被切开到达，清洗结果要相同。测试方式同 6.2：把一条带凭据的地址放进同一组切分测试，另加一条超过上限的，确认两种到达方式的结果一致、增量不会一直压着不发。

## 7. 前端改动

### 7.1 数据层

| 位置 | 改动 |
| --- | --- |
| `api/types.ts` | `RunnerAgent`（4.1 的视图）、`RunnerAgentInput`；`AgentRun` 增加 `created_by_name`、`agent_id`、`agent_name`、`agent_role`、`policy`（服务端一直在返回，类型里缺；7.3 要用其中的 `mode`）；`SessionEvent` 增加 `runner_agents` 事件，快照增加 `runner_agents` |
| `api/runner.ts` | `agents`、`createAgent`、`updateAgent`、`removeAgent`、`runAgent` |
| `api/runnerMock.ts` | 同样五个，`VITE_MOCK=1` 下可用 |
| `state/workspace.tsx` | `Bench` 增加 `runnerAgents`，处理快照和 `runner_agents` 事件 |

### 7.2 管理自己的 Runner Agent

新组件 `RunnerAgents.tsx`，放在右侧抽屉「运行」页的最上面，现有的 `AgentRunPanel` 在它下面，保持可用。

- 「我的 Agent」：每行显示 `@名称`、设备、工作区、Driver 和模型、在线状态，可编辑和删除。
- 「其他成员的 Agent」：显示成员名、`@名称`、分工说明，只读。
- 只显示主人仍在 `session.members` 里的 Agent。成员被移出房间时服务端不会专门广播 Agent 列表，靠这一条让界面立刻对上。
- 表单：名称、分工说明、设备、工作区、Driver、模型。设备、工作区、Driver 的选项来自 `runnerApi.devices()`。
- 分工说明下面有三个按钮，点一下把示例文字填进输入框，名称为空时一并填上。示例文字固定如下：

| 名称 | 分工说明 |
| --- | --- |
| 规划 | 你负责规划，不写实现代码。分析需求，给出技术方案（要改哪些文件、怎么改）和可以逐条核对的验收标准。不要修改仓库里的文件，把完整方案写在最终回复里，它会被保存为交接文档交给执行方。 |
| 执行 | 你负责执行并自测。先读交接文档里的方案和验收标准，按方案实现，补上必要的测试并运行。最终回复里写明：改了什么、跑了哪些测试及结果、与方案不一致的地方、没有完成或没有验证的部分。 |
| 检测 | 你负责检测，不修改代码。先读交接文档里的方案和执行方的报告，然后做三件事：审查代码改动；按验收标准逐条验证功能，能运行的测试都运行；检查安全问题。最终回复的第一行写「结论：通过」或「结论：需要返工」，后面逐条列出问题和依据。 |

界面上现有的「Agent」（模型配置）和这里的 Runner Agent 暂时并存。新的这种在标题和 `@` 列表里都标「Runner」。

### 7.3 对话流里的运行卡片

新组件 `RunCard.tsx`。`Workbench.tsx` 把 `b.agentRuns` 和帖子按 `created_at` 合并成一条流（用 `Date.parse` 比较，不比较字符串）。运行不属于房间里旧的「任务分支」，切换分支视图时照常显示。没有帖子但有运行时，不显示空状态。

卡片内容：

| 部分 | 内容 |
| --- | --- |
| 抬头 | 发起人；`@agent_name`（没有就写「直接下发」）；状态；`任务 <任务号>`（`work_branch` 的最后一段） |
| 任务 | `prompt` 原文 |
| 结束后 | Agent 的最终回复（长了就折叠）；提交数、文件数、增删行数；失败时的错误码和信息 |
| 已推送 | 交接文档路径；拉取命令和复制按钮；「在 GitHub 上开 PR」（有 `compare_url` 时）；「接着做」 |
| 未推送 | 原因，按下面的顺序判断，命中第一条就用它。现有面板里的同一句话一并改对（N5） |
| 操作 | 「取消」（进行中，发起人或房主）；「查看过程」（打开抽屉的「运行」页并选中这次运行） |

未推送的原因：

| 顺序 | 条件 | 文字的意思 |
| --- | --- | --- |
| 1 | `policy.mode` 是 `read_only` | 只读运行，不产生提交 |
| 2 | `error.code` 是 `push_failed` | 推送失败，提交留在发起人电脑的任务分支上 |
| 3 | 状态不是 `succeeded` | 运行没有完成，所以不推送；已有的改动留在发起人电脑的任务分支上 |
| 4 | 其余 | 工作区没有远端，或 Runner 版本较旧 |

不能用 `result.remote` 有没有值来判断推送失败：只要工作区有远端，失败和取消的运行也会带着它。

卡片不显示事件流，过程仍在抽屉的面板里看。状态靠现有的 `agent_run` 事件更新。快照只带最近 20 次运行，更早的在面板里。

### 7.4 在对话框里 @ 发起运行

`WorkComposer.tsx`：

- `@` 列表和下方的目标按钮里，先列出**我自己的** Runner Agent（带「Runner」标记和设备名），再列现有的模型 Agent。离线的 Runner Agent 显示「离线」且不可选。
- Agent 列表是缓存，在线状态、Runner 是否被吊销都不会主动推送。重新取列表的时机：对话框获得焦点时、打开 `@` 列表时、点「接着做」时。界面上的在线状态只是提示，以发起运行时服务端的检查为准。
- 选中一个 Runner Agent 后进入「运行」状态：同一时间只能选一个。模型 Agent 的选择保持原样、不写回偏好，只是在这个状态下不生效，它们的按钮、协作模式按钮和附件都不可点。再点一次已选中的 Runner Agent 退出这个状态。提示行写明将在哪台设备、哪个工作区上运行。
- 发送时调用 `runAgent`，不走发帖和离线发件箱。`prompt` 不能为空，取法是：在输入框的文字里找第一处「`@名称` 后面紧跟空白或文末」，去掉它和紧跟的一个空白；找不到就原样发送（从下方按钮选中时正文里本来就没有）。其余的 `@` 一律保留。`client_id` 按「所选 Agent、`continue_from`、`prompt`」三者生成：发送失败后三者都没变的重试沿用同一个，任何一个变了就换新的；发送成功后作废，之后即使内容相同也是新的一次运行（现有面板就是这样做的）。
- 发送成功后清空输入框，**并退出「运行」状态**。下一条消息默认是普通发言。
- 失败时提示服务端返回的信息，输入框的内容保留。
- 点卡片上的「接着做」：对话框上方出现一条「接着任务 `<任务号>`（上一步：`<agent_name>` · `<发起人>`）」，可取消。此时只有 `remote_id` 与那次运行相同的自己的 Agent 可选；正好只有一个时自动选中。没选 Agent 时发送按钮不可用，并提示选择一个 Agent。发送时带上 `continue_from`。

## 8. 任务清单

每个任务一个提交。开始前确认基线全绿（命令见 [handoff.md](handoff.md) 第 6 节）。

| # | 任务 | 完成标准 |
| --- | --- | --- |
| T1 | 用环境变量指定配置目录（6.1） | 设了变量、没设、显式传入三种情况各有测试；变量不进入子进程环境；配置目录在主目录之外时，它的路径不出现在清洗后的文本里 |
| T2 | 清洗补缺（6.2、6.3） | 新的路径写法和带凭据的地址都进了 `test_protocol.py` 现有的切分测试组并通过；这些测试在改动前的代码上失败 |
| T3 | 后端：Runner Agent 的增删改查、视图、快照、广播、随房间删除 | 4.1 的每条规则、4.2 错误表的每一行各有接口测试，放在 `backend/tests/test_runner_agents.py` |
| T4 | 后端：经 Agent 发起运行、运行记录的新字段、下发时拼接分工说明 | 4.3 到 4.5 各有接口测试：字段取自 Agent；`claim` 拿到的提示词与 4.5 的格式逐字相同；不经 Agent 的运行提示词不变；Agent 事后被修改或删除不影响已排队的运行；接手的三条规则经新接口同样生效 |
| T5 | 端到端测试 `backend/tests/test_runner_roles.py`：一个裸远端加两个克隆，两个真实 `Supervisor` 加 `mock` Driver，走完「甲规划、乙执行、甲检测、乙返工」。`mock` Driver 改为在提示词里找到 `mock:` 后解析紧跟的那一段 JSON，忽略其后的文字（约束 6） | 第 9 节 C4 自动化；第二阶段的端到端测试不改、仍通过 |
| T6 | 前端数据层（7.1） | `typecheck` 与 `build` 通过 |
| T7 | 前端：管理 Runner Agent（7.2） | `typecheck` 与 `build` 通过；`VITE_MOCK=1` 下能建、改、删 |
| T8 | 前端：运行卡片、在对话框里 @ 发起、接着做（7.3、7.4） | `typecheck` 与 `build` 通过；`VITE_MOCK=1` 下走通「@规划 发起、卡片出现、接着做、@执行」 |
| T9 | 文档：`runner/README.md`（环境变量、Runner Agent 的用法、三步协作怎么走）、`CHANGELOG.md`、`handoff.md` 更新到当前状态 | 文档与实现一致 |

T5 的测试流程（四次运行都经 4.3 的接口发起）：

| 步 | 谁 | Agent | 提示词 | 期望 |
| --- | --- | --- | --- | --- |
| 1 | 甲 | 规划 | `mock:` 只含一条 `message` | 新任务。分支上只多一个提交，只含 `01.md`；文档的「改动的文件」写「无」 |
| 2 | 乙 | 执行 | `mock:` 写一个文件再回一条消息，`continue_from` 第 1 步 | 多两个提交：一个代码提交、一个只含 `02.md` |
| 3 | 甲 | 检测 | `mock:` 只含一条 `message`，`continue_from` 第 2 步 | 只多一个提交，只含 `03.md` |
| 4 | 乙 | 执行 | 普通文字，`continue_from` 第 3 步 | Agent 收到的全文依次是：阅读 `03.md` 的提示、任务原文、4.5 的角色段落。多出 `04.md` |

四次运行的 `work_branch` 和 `task_id` 相同，`agent_name` 依次是规划、执行、检测、执行；每份文档的「任务」一节里有当次的角色名和分工说明全文；文档标题里是任务原文的第一行（Runner 只取前 60 个字，断言按此写），不是角色段落。

## 9. 阶段验收标准

| # | 标准 | 验证方式 |
| --- | --- | --- |
| C1 | 全部自动化测试通过；第一、二阶段的测试数量不减少、断言不改（唯一例外见 6.2） | 后端 `pytest`、Runner 与节点的 `unittest`、前端 `typecheck` 与 `build` |
| C2 | 自设角色：成员能建、改、删自己的 Runner Agent；4.1 的规则和 4.2 的错误表逐条成立；房间成员看得到所有人的 Agent，非成员看不到 | 接口测试 |
| C3 | 归属：成员不能修改、删除、调用别人的 Runner Agent；没有任何接口能让一个成员写的分工说明或提示词在另一个成员的 Runner 上执行 | 接口测试加代码审查 |
| C4 | 三步串在一条分支上：见第 8 节 T5 的表 | 端到端测试 |
| C5 | 副本：运行排队后，Agent 被改名、改分工、换设备或删除，这次运行的字段、Runner 收到的提示词、之后的交接文档都不变 | 接口测试 |
| C6 | 设备协议不变：`runner_models.py` 里设备协议的模型、`FEATURES`、协议夹具没有改动；用 `a35ebed` 的 Runner 连新的服务端，三步链路照常 | `git diff` 加审查方实测 |
| C7 | 不经 Agent 的路径不变：从面板下发的运行，Runner 收到的提示词与第二阶段逐字节相同，三个新字段为 `null` | 接口测试 |
| C8 | 对话：两个成员各开一个浏览器连真实后端。甲 `@` 自己的 Agent 发起运行，两边的对话流里都出现卡片并随状态更新；乙点「接着做」后只能选仓库一致的自己的 Agent；发完一次运行后再发普通消息不会又触发运行；乙的 `@` 列表里没有甲的 Agent | 审查方在浏览器里实测 |
| C9 | 加固：配置目录可由环境变量指定；Git Bash 写法的路径、带凭据的地址在事件、增量、结果、交接文档里都被清洗，切在任意位置都不漏 | Runner 单元测试 |
| C10 | 真实链路：GitHub 测试仓库、两个成员、两个 Runner、真实 Codex，走完规划、执行、检测。远端分支上有三份交接文档；检测的回复引用了方案里的验收标准。规划和检测两步有没有改代码，如实记录 | 审查方实测 |
| C11 | 没有改动 `workbench_api.py`、`workbench_state.py`、`permissions.py`、`merge_verify.py`、`links.py`、`private_verify.py`、`node/`、各个 Dockerfile | `git diff --stat` |

## 10. 验收时会查的问题

这些是审查方会拿来实测的问题，不是提示答案。请在实现和自测时自己回答一遍。

1. 成员甲有没有办法让成员乙的 Runner 执行甲写的文字？逐个接口想一遍，包括 `PUT` 时换 `runner_id`、`continue_from` 指向别人的运行。
2. Agent 被编辑、被删除、它的 Runner 被吊销、它的主人被移出房间，这四件事分别发生在运行排队前、排队中、结束后，各是什么表现？
3. 名称和分工说明里出现 Markdown 语法、换行、`|`、反引号、`mock:`、本机路径、设备令牌、2000 字的长文本时，交接文档、卡片、`@` 的匹配各是什么结果？
4. 发完一次运行之后立刻再按一次回车，或者断网后重试，会不会产生两次运行？接着发一条普通消息呢？
5. 房间里的运行超过 20 次以后，对话流和「接着做」是什么表现？
6. 带凭据的地址被切在 `://` 之前、之后、`@` 之前、之后，各会发出什么？一段很长的、不含 `/` 和 `@` 的文字跟在 `://` 后面，会不会让增量一直发不出去？
7. 配置目录设到主目录之外之后，事件和交接文档里有没有可能出现它的路径？
8. 两个接口共用 `client_id` 的去重：同一个 `client_id` 先从面板发、再从对话框发，返回的是什么？

## 11. 风险与已确认事项

| # | 风险 | 对策 |
| --- | --- | --- |
| S1 | 规划或检测的 Agent 不按分工说明来，改了代码 | 不强制（D8）。改动会进代码提交，出现在交接文档的「改动的文件」和面板的 diff 里；成员可以让执行方返工时撤掉 |
| S2 | 界面上同时有两种「Agent」，成员分不清 | 新的这种处处标「Runner」。阶段 5 分区时统一 |
| S3 | 对话里的运行不是帖子：不进自动记忆，不更新房间列表里的最近预览，离线时不能排队 | 接受。Runner 离线时本来也发不了运行 |
| S4 | 两个成员同时接着同一步做 | 同第二阶段：先推的成功，后推的得到 `push_failed`，本机提交保留 |
| S5 | 分工说明会进交接文档并被推到远端 | `README` 写明；过现有清洗 |

下面六条负责人已确认（2026-12-07）：

1. **成员只能 `@` 自己的 Runner Agent**（D2）。现有的「`@` 他人共享的模型 Agent」不受影响，原样保留；「借别人的 Model、用自己的 Agent 和 Runner 跑」在阶段 4 做。
2. **Runner Agent 按房间设置**，不跟着账号走。换个房间要重新建。
3. **角色不进设备协议**（D3）：交接文档里分工说明出现在「任务」一节的末尾，表格里没有「角色」行。
4. **运行卡片不是帖子**（D6）。
5. **不复用现有的角色预设**（2.2）。
6. **规划和检测不强制只读**（D8）。

## 12. 为后续阶段预留

| 预留 | 用途 |
| --- | --- |
| Runner Agent 的 `model` 字段 | 阶段 4 借用别人的 Model 时，在这里指向被授权的模型 |
| 运行记录里的 `agent_name` 与 `agent_role` | 阶段 4 的共享记忆可以按角色归档规划和检测的结论 |
| 对话流里的运行卡片 | 阶段 5 的 Work 区直接用这条流；届时再决定旧的发帖流程和模型 Agent 的去留 |
