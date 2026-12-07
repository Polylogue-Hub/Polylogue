# Runner · 第四阶段第一批实施方案：共享记忆

> 规划与验收：Fable（审查会话）　实现：GPT Astra 6.2
> 状态：待负责人确认第 11 节后实现　日期：2026-12-08

第四阶段分两批：本文是第一批（共享记忆）。第二批（借用模型）等本批验收后再写方案，已查清的事实记在第 12 节。

## 0. 交接上下文

| 项 | 内容 |
| --- | --- |
| 基线 | `origin/main` @ `45b31c4`（第三阶段已由 PR #4 合并） |
| 工作分支 | `feat/runner-phase4-memory`，从 `origin/main` 切出 |
| 前置阅读 | [handoff-astra-phase4a.md](handoff-astra-phase4a.md)（环境与规则）、[roadmap.md](roadmap.md)（方向）、[phase3-plan.md](phase3-plan.md)（Runner Agent、运行记录字段的出处） |
| 验收标准 | 第 9 节 |

## 1. 目标与非目标

**目标**：成员电脑上的 Agent 在运行过程中能主动查、读、写、改、删所在房间的共享记忆；每一次改动都留下版本记录和修改者。规划、执行、检测三步因此可以靠共享记忆传递项目知识、任务规划、技术决策和执行成果，而不是靠重复塞入对话历史。

```text
成员甲：@规划 给登录接口加限流
        Agent A 先查共享记忆，得知「金额一律用 int64 分」；把「限流用令牌桶，按用户维度」记成一条技术决策
成员乙：点「接着做」，@执行 按方案实现
        Agent B 查到这条决策并照做；做完把「限流已实现，压测结果 …」记成一条执行成果
成员  ：在记忆面板里看到这两条，各自标着是谁的哪个 Agent 写的；改动过的条目能看到每一版
```

**非目标**：

| 不做 | 说明 |
| --- | --- |
| 把共享记忆自动塞进 Runner 的提示词 | Agent 按需查询。提示词里只多一句「有这些工具」 |
| 运行结束后自动把结果写进记忆 | 写不写、写什么由 Agent 决定 |
| Agent 读写成员的「个人跨房间」记忆 | 私有记忆不归 Polylogue 共享，见 D5 |
| Agent 置顶、确认、设置过期时间 | 这三项仍然只有成员在界面上做 |
| 给 `/api/mcp` 加写入工具、加令牌登录 | 本批只修它现有的两个缺陷，见 2.2、4.6 和 D1 |
| 语义检索、向量索引 | 沿用现有的按词匹配 |
| 恢复已删除的条目、回滚到旧版本 | 变更记录里有旧内容，需要时由成员或 Agent 重新写入 |
| 借用模型 | 第二批 |
| 界面分区、删除旧功能 | 阶段 5 |

## 2. 现状与实测（路线图第 4 节的问题 5、6）

### 2.1 现有的共享记忆

记录在集合 `wb_memory`，逻辑在 `workbench_memory.py`（读取、导出、拼进模型 Agent 的提示词）和 `workbench_api.py`（接口）。

| 方面 | 现状 |
| --- | --- |
| 字段 | `id`、`room_id`、`owner_id`、`scope`（`session` 房间共享 / `user` 个人跨房间）、`kind`（`fact`、`preference`、`decision`、`todo`、`summary`）、`content`（1 到 5000 字）、`source`（`author` 加可选的帖子与任务号）、`created_at`、`updated_at`、`expires_at`、`superseded_by`、`pinned`、`confirmed`、`confirmed_by` |
| 接口 | `GET /api/sessions/{rid}/memory`（列表）、`POST`（新增）、`PATCH /{mid}`（改内容、置顶、确认）、`POST /{mid}/confirm`、`DELETE /{mid}`、`GET /memory/export`。都只认浏览器的登录 cookie |
| 权限 | 房间成员都能看、能新增。改和删只有条目的创建者和房主可以（`editable_memory`） |
| 自动提炼 | 成员发帖后，服务端用该成员自己的模型提炼最多三条，存为「待确认」（`confirmed=False`），成员点确认后才生效（`workbench_state.py` 的 `remember_post`） |
| 使用 | 已确认、未过期、未被取代的条目按词匹配后拼进模型 Agent 的提示词（`memory_context`）。Runner 的运行不带任何记忆 |
| 查找 | 服务端没有查找接口，面板里的搜索框是前端过滤 |

离「写、读、改、查、删，带版本记录和修改者标识」的差距：

1. **没有版本记录。** 改内容是原地覆盖，删除是物理删除，都不留痕。`superseded_by` 只用于自动提炼时「新条目取代旧条目」。
2. **没有修改者。** 只有创建时的 `source.author`（一个名字）和 `confirmed_by`，不知道后来谁改过。
3. **没有给 Agent 用的入口。** 见 2.2。

### 2.2 现有的 MCP 入口

`mcp_server.py` 的 `POST /api/mcp` 是一个 JSON-RPC 入口，有五个只读工具，其中 `polylogue_room_memories` 负责读房间记忆。

- **这个工具一直返回空列表。** 它读的集合是 `wb_memories`，实际的集合叫 `wb_memory`；过滤用的 `status`、`private` 和返回的 `category` 也都不是记忆记录的字段。实测：房间里有一条已确认的记忆，经 Codex 调用它得到 `[]`。
- **房间类的三个工具只有房主能用。** `_is_room_member` 查的是房间记录的 `members` 字段，而房间记录里成员存在 `member_ids` 里，所以房主以外的成员一律得到「房间不存在或无权访问」，`polylogue_list_rooms` 也只列出自己当房主的房间。
- 身份只认浏览器的登录 cookie（`current_user`），没有令牌。
- 没有任何写入工具。

### 2.3 Runner 上的 Agent 怎么连（实测，Codex CLI 0.144.5，本机）

探针脚本和记录在 `C:\Users\17496\polylogue-src\review\p4probe\`。

| # | 测了什么 | 结果 |
| --- | --- | --- |
| 1 | 只用启动参数让 Codex 连上 `/api/mcp`（`-c mcp_servers.<名>.url=…`，cookie 放在 `http_headers` 里） | 握手和列工具成功。Codex 发的协议版本是 `2025-06-18`，接受服务端回的 `2024-11-05`；不要求 SSE |
| 2 | 在 Runner 的审批策略（`never`）下调用 MCP 工具 | **被 Codex 自己取消**（`user cancelled MCP tool call`），请求到不了服务端。加上 `-c mcp_servers.<名>.default_tools_approval_mode="approve"` 后成功 |
| 3 | 经 `codex app-server`（Runner 的真实路径）用一个 stdio 中继进程连 MCP | 成功，Runner 收到 `tool_call` 条目 |
| 4 | 传给 Codex 的环境变量，Agent 的 shell 能否读到 | **读得到**（`workspace_write` 沙箱） |
| 5 | Agent 能否读到 Runner 配置目录里的 `config.json`（含设备令牌） | **读得到**。这是现状，不是本批引入的 |
| 6 | Agent 的 shell 能否访问后端 | **能**（对后端的请求拿到了 401） |
| 7 | app-server 协议里的「动态工具」：Runner 在 `thread/start` 里声明工具，Codex 要调用时把请求发回给 Runner 进程 | 成功。需要在 `initialize` 里声明 `capabilities.experimentalApi = true`，否则 `thread/start` 报错 `thread/start.dynamicTools requires experimentalApi capability`。在 `never` 审批策略下不需要任何审批配置 |
| 8 | 用 4.4 的五个工具定义和提示语原文跑一次 | `thread/start` 接受全部五个定义；`memory_update`、`memory_delete` 的参数类型正确。任务里只要求改和删，Agent 自己先调用了 `memory_search`，说明提示语起作用 |

第 4、5、6 条合起来的意思是：**交到 Codex 手里的任何令牌，Agent 都读得到；而它本来就读得到设备令牌、也连得上服务端。** 所以「发一个只给 MCP 用的令牌、并指望 Agent 拿不到它」做不到。方案因此改成不发新令牌，见 D1、D2。

### 2.4 约束

1. `Store.transaction()` 不能嵌套：进入时如果连接已在事务里，会先回滚（`db.py`）。
2. 设备接口的请求体上限是 200 KB（`LimitedRoute`）。
3. 现有测试对设备协议有三处按字段集合的断言：领取到的任务的键集合必须与夹具 `claim_response.json`、`claim_response_publish.json` 完全相同（`test_runner_publish.py`），`hello` 响应的 `features` 等于 `["publish"]`。
4. `proc.environment()` 启动 Agent 子进程前会去掉所有 `POLYLOGUE_` 和 `GIT_` 开头的环境变量。
5. Runner 的清洗（`Buffer.clean`）覆盖事件、结果和交接文档：本机路径、设备令牌、地址里的凭据。
6. 自动提炼的草稿由 `workbench_state.py` 的 `remember_post` 直接写库，不经过 `workbench_api.py` 里那几个记忆函数。
7. `workbench_state.py` 在顶层导入 `workbench_memory.py`。`stamp()` 和 `missing()` 定义在 `workbench_state.py` 里，`workbench_memory.py` 在顶层反过来导入它们会成环。`stamp()` 就是 `db.now().isoformat()`。
8. 设备接口的约定是「调用方开事务，提交之后再广播」（`runner_service.py` 开头的说明、`runner_api.py` 的 `update()`）。现有的 `save_memory` 则是自己开事务，并在事务提交后广播。
9. Runner 上报的第一个事件必须是 `run.started`（`test_supervisor.py` 里有断言）。事件里条目的 `text` 只保留末尾 8000 个字符（`Buffer.emit`）。

## 3. 关键设计决定

| # | 决定 | 理由 |
| --- | --- | --- |
| D1 | Agent 的记忆工具由 **Runner 转发**：Runner 向服务端取工具清单，作为动态工具交给 Codex；Codex 调用时把请求发回 Runner，Runner 用设备身份转给服务端。Agent 不直接连 `/api/mcp` | 2.3 的第 4–6 条。这样不产生新的凭据，Agent 子进程拿不到任何它原来拿不到的东西；也不用多起进程、不用处理网关口令。代价：依赖 app-server 的一个实验性接口，见 S1 |
| D2 | 身份是「这次运行」：设备令牌加运行的租约。运行不在这台设备上、租约已失效或运行已结束，调用一律被拒 | 不需要新的令牌和过期机制。范围天然只限这次运行所在的房间 |
| D3 | 工具清单和提示语由服务端下发，Runner 不认识具体工具 | 以后增减工具、改措辞不用升级 Runner |
| D4 | Agent 的写入**直接生效**，不进「待确认」。条目上标明是哪位成员的哪个 Agent 在哪次运行里写的 | 待确认的条目别的 Agent 查不到，规划写下的决策就传不到执行那一步。每一步都是成员手动发起的，写了什么在面板里看得到，也能删 |
| D5 | Agent 只接触运行所在房间的「房间共享」记忆，而且只看得到已生效的（已确认、未过期、未被取代） | 路线图：私有记忆不归共享。待确认的草稿还没被人认可 |
| D6 | 改和删的权限沿用现有规则，Agent 等同于发起这次运行的成员：只能改、删该成员（及其 Agent）创建的条目；房主的 Agent 可以改、删全部 | 不引入新的权限概念。别人的条目只读，要补充就另写一条 |
| D7 | 版本号只在内容或类别变化时加一。创建、改内容、删除各记一条变更记录；置顶和确认不算版本 | 版本号同时用来防止互相覆盖（D8），置顶不该让别人的修改失败 |
| D8 | Agent 改和删时必须带上它读到的版本号，对不上就失败。界面上的操作不带版本号 | 两个 Agent 先后改同一条时，后改的不会悄悄盖掉先改的。界面没有改内容的入口，成员的删除总是成功，被删的内容留在变更记录里 |
| D9 | 界面上的新增、修改、删除同样记版本和修改者，两个入口共用一套写入逻辑 | 否则成员在界面上删掉 Agent 写的条目就不留痕 |
| D10 | 记忆不可用时运行照常进行：取不到工具清单、Codex 不接受动态工具，都只发一条 `warning` | 新功能不能让已有的运行失败 |
| D11 | 沿用现有的五种类别，不新增 | 负责人说的四类内容对应到：项目知识 `fact`、任务规划 `todo`、技术决策 `decision`、执行成果 `summary`。面板和导出都按这五种分组 |

## 4. 数据与接口（契约）

### 4.1 记忆条目的新字段

`wb_memory` 的记录增加两个字段：

```json
{"version": 2,
 "updated_by": {"user_id": "u_…", "user_name": "Host", "agent_name": "规划", "run_id": "arun_…"}}
```

- `version`：从 1 开始。没有这个字段的旧记录按 1 处理，不做数据迁移。
- `updated_by`：最近一次创建或修改内容的人。成员在界面上操作时 `agent_name` 和 `run_id` 为 `null`，`user_name` 是成员当时的名字。Agent 操作时 `user_id`、`user_name` 取运行记录上的 `created_by`、`created_by_name`，`agent_name` 取运行记录上的 `agent_name`（从面板直接下发的运行没有 Runner Agent，为 `null`），`run_id` 是这次运行。旧记录没有这个字段，返回 `null`。
- Agent 创建的条目，`source` 是 `{"author": "<agent_name>（<created_by_name>）", "run_id": "arun_…"}`；运行没有 Runner Agent 时 `author` 是 `"Runner（<created_by_name>）"`。括号是全角。`owner_id` 是发起运行的成员，`scope` 是 `session`，`confirmed` 是 `true`，`confirmed_by`、`expires_at`、`superseded_by` 是 `null`，`pinned` 是 `false`。
- 两个字段随现有的记忆视图返回给界面（`memory_item`）：`version` 缺失时返回 1，`updated_by` 按存下来的四个字段原样返回。
- Agent 修改条目后，条目仍然是已确认的（D4）。界面上改内容会回到待确认，这是现有行为，不变。

写入规则，界面和 Agent 两个入口相同：

| 动作 | `version` | `updated_by` | 变更记录（4.2） |
| --- | --- | --- | --- |
| 新增 | 1 | 写入 | `create` |
| 内容或类别变了 | 加 1 | 写入 | `update` |
| 只改置顶或确认 | 不变 | 不变 | 不记 |
| 提交的内容和类别与现有的完全相同 | 不变 | 不变 | 不记 |
| 删除 | — | — | `delete` |

界面的修改接口没有类别这个字段，所以「类别变了」只会从 Agent 这边发生。`scope` 是 `user` 的条目照样维护 `version` 和 `updated_by`，但不记变更记录。自动提炼产生的草稿不经过这套逻辑（约束 6；草稿在被确认之前还不算共享记忆，`workbench_state.py` 本批不改）：它没有 `version` 字段，按 1 处理，也没有 `create` 记录。

### 4.2 变更记录

集合 `wb_memory_history`，每条：

```json
{"id": "mh_…", "session_id": "r_…", "memory_id": "m_…", "version": 2, "action": "update",
 "kind": "decision", "content": "限流用令牌桶，按用户维度", "at": "2026-12-08T10:00:00+08:00",
 "by": {"user_id": "u_…", "user_name": "Host", "agent_name": "规划", "run_id": "arun_…"}}
```

- `kind` 和 `content` 是这次动作之后的值；`delete` 记的是删除前的值，`version` 是删除时的版本。
- 条目被删除后，它的变更记录保留。房间被删除时，这个房间的变更记录一并删除。

查看接口：

| 方法与路径 | 参数 | 返回 | 谁可以 |
| --- | --- | --- | --- |
| `GET /api/sessions/{rid}/memory/history` | `memory_id`（可选，只看一条）、`limit`（1 到 200，默认 50） | `{"changes": [变更记录…]}`，新的在前 | 房间成员。非成员的响应与现有的 `GET …/memory` 相同 |

### 4.3 现有界面接口的变化

路径、请求体、返回的结构都不变，只多出 4.1 的两个字段和 4.2 的记录：

| 接口 | 变化 |
| --- | --- |
| `POST /api/sessions/{rid}/memory` | 按「新增」写 `version`、`updated_by`、变更记录 |
| `PATCH …/memory/{mid}` | 内容变了按「内容变了」处理。现有的「改了内容就回到待确认」保持不变 |
| `POST …/memory/{mid}/confirm` | 不变 |
| `DELETE …/memory/{mid}` | 记 `delete` |
| `DELETE /api/sessions/{rid}` | 同时删掉这个房间的变更记录 |

### 4.4 Agent 的五个工具

工具清单（4.5 的 `tools` 接口原样返回）。`KIND` 指 `"fact" | "preference" | "decision" | "todo" | "summary"`。

| 名称 | 参数 | 成功时的 `result` |
| --- | --- | --- |
| `memory_search` | `query`（可选，字符串，最长 200）、`kind`（可选，`KIND`）、`limit`（可选，整数 1 到 50，不给时按 20） | `{"total": 3, "items": [摘要…]}` |
| `memory_read` | `id`（必填） | `{"item": 条目}` |
| `memory_write` | `kind`（必填，`KIND`）、`content`（必填，去掉首尾空白后 1 到 5000 字） | `{"item": 条目}` |
| `memory_update` | `id`、`version`（都必填，`version` 是不小于 1 的整数）、`content`、`kind`（至少给一个，规则同上） | `{"item": 条目}` |
| `memory_delete` | `id`、`version`（都必填） | `{"deleted": "m_…"}` |

五个 `input_schema` 的原文（已在本机用 Codex 0.144.5 验证可被接受，见 2.3 第 8 条；整份 `tools` 响应的原文在 `C:\Users\17496\polylogue-src\review\p4probe\tools_response.json`，可以直接当 6.4 的夹具）：

```json
{"memory_search": {"type": "object", "additionalProperties": false, "properties": {
   "query": {"type": "string", "maxLength": 200},
   "kind": {"type": "string", "enum": ["fact", "preference", "decision", "todo", "summary"]},
   "limit": {"type": "integer", "minimum": 1, "maximum": 50}}},
 "memory_read": {"type": "object", "additionalProperties": false, "required": ["id"], "properties": {
   "id": {"type": "string"}}},
 "memory_write": {"type": "object", "additionalProperties": false, "required": ["kind", "content"], "properties": {
   "kind": {"type": "string", "enum": ["fact", "preference", "decision", "todo", "summary"]},
   "content": {"type": "string", "minLength": 1, "maxLength": 5000}}},
 "memory_update": {"type": "object", "additionalProperties": false, "required": ["id", "version"], "properties": {
   "id": {"type": "string"},
   "version": {"type": "integer", "minimum": 1},
   "content": {"type": "string", "minLength": 1, "maxLength": 5000},
   "kind": {"type": "string", "enum": ["fact", "preference", "decision", "todo", "summary"]}}},
 "memory_delete": {"type": "object", "additionalProperties": false, "required": ["id", "version"], "properties": {
   "id": {"type": "string"},
   "version": {"type": "integer", "minimum": 1}}}}
```

服务端按下面的规则自己校验参数，不依赖 Codex 是否遵守 schema。不合规则的一律是 `invalid_arguments`：

- 出现清单以外的键；必填的键缺失或为 `null`；类型不对（`version`、`limit` 必须是整数，布尔值和小数不算；其余是字符串）。
- 可选的键给了 `null`，按没给处理。
- `content` 去掉首尾空白后再量长度，空的和超过 5000 字的都不合规则；存下来的是去掉首尾空白后的文字。
- `query` 超过 200 个字符不合规则；去掉首尾空白后为空，按没给处理。
- `memory_update` 的 `content` 和 `kind` 都没给。

摘要：

```json
{"id": "m_…", "kind": "decision", "content": "前 300 个字符", "truncated": false,
 "version": 2, "pinned": false, "author": "规划（Host）", "updated_at": "…"}
```

条目：

```json
{"id": "m_…", "kind": "decision", "content": "完整内容", "version": 2, "pinned": false,
 "author": "规划（Host）", "updated_by": {"user_name": "Host", "agent_name": "规划"},
 "created_at": "…", "updated_at": "…", "can_edit": true}
```

`author` 取自 `source.author`，没有时为 `"团队"`。`updated_by` 没有时为 `null`。`can_edit` 表示这次运行能不能改、删这一条（D6）。

`memory_search` 的规则：

1. 候选是本房间 `scope` 为 `session`、已确认、未过期、未被取代的条目（判断与 `workbench_memory.py` 现有的 `current()`、`is_confirmed()` 相同）。
2. 给了 `kind` 就只留这一类。
3. `query` 去掉首尾空白后不为空时：按 `memory_context()` 现有的方式切词（转小写后取连续的字母数字串和单个汉字），一条的得分是「出现在它内容里的不同词的个数」，得分为 0 的去掉；按得分从高到低、再按 `updated_at` 从新到旧排。
4. 没有 `query` 时：置顶的在前，再按 `updated_at` 从新到旧。
5. `total` 是筛完之后的总数，`items` 取前 `limit` 条。

`memory_read`、`memory_update`、`memory_delete` 只认得出现在第 1 步候选里的条目，其余一律 `not_found`（别的房间的、个人的、待确认的、过期的、被取代的，表现相同）。

工具的描述文字和提示语（原样使用）：

| 名称 | `description` |
| --- | --- |
| `memory_search` | 在本房间的共享记忆里查找条目。共享记忆由房间成员和各自的 Agent 共同维护，内容是项目知识、任务规划、技术决策和执行成果。不给 query 时列出最近的条目。content 超过 300 个字符会截断，完整内容用 memory_read 读取。 |
| `memory_read` | 按 id 读取一条共享记忆的完整内容、当前版本号和最后修改者。 |
| `memory_write` | 向本房间的共享记忆新增一条。一条只写一件事，写成不看上下文也能读懂的完整句子。kind：fact 是项目知识与事实，decision 是技术决策与约定，todo 是任务规划与待办，summary 是执行成果与结论，preference 是偏好。不要写入密钥、令牌或本机路径。 |
| `memory_update` | 修改一条共享记忆的内容或类别，content 和 kind 至少给一个。version 填你读到的版本号；这一条在此期间被改过时会失败，重新读取后再改。只能修改发起这次运行的成员（及其 Agent）创建的条目，房主可以修改全部；can_edit 为 false 的条目请另写一条。 |
| `memory_delete` | 删除一条共享记忆，规则同 memory_update。删除会留下变更记录。 |

提示语 `hint`：

```text
这个房间有共享记忆，可以用 memory_search、memory_read、memory_write、memory_update、memory_delete 读写。开始前先用 memory_search 查与任务有关的条目；任务中形成的技术决策、任务规划和执行结果，用 memory_write 记下来。
```

### 4.5 设备协议的新增

协议版本仍是 1。`runner_api.py` 的 `FEATURES` 由 `["publish"]` 变为 `["publish", "tools"]`。只有看到 `tools` 的 Runner 才调用下面两个接口。`Hello`、`Claim`、`Batch`、`Complete` 这些模型和领取到的任务的字段都不变。

两个接口都用设备令牌（请求头 `X-Polylogue-Runner`），请求体用 `runner_models.py` 里的严格模型：

| 方法与路径 | 请求体 | 返回 |
| --- | --- | --- |
| `POST /api/runner/v1/agent-runs/{ident}/tools` | `{"fencing_token": 1}` | `{"tools": [{"name": "…", "description": "…", "input_schema": {…}}, …], "hint": "…"}` |
| `POST /api/runner/v1/agent-runs/{ident}/tools/call` | `{"fencing_token": 1, "name": "memory_write", "arguments": {…}}`，`arguments` 必须是对象 | `{"ok": true, "result": {…}}` 或 `{"ok": false, "error": {"code": "…", "message": "…"}}`，都是 `200` |

检查的顺序和失败时的响应：

| 顺序 | 情况 | 响应 |
| --- | --- | --- |
| 1 | 请求体不合模型（缺 `fencing_token`、`arguments` 不是对象、有多余字段等） | `400`（现有的校验错误格式；与现有设备接口一样，它先于令牌检查） |
| 2 | 设备令牌无效、已吊销、主人被停用 | `401 runner_token`（现有） |
| 3 | 运行不存在，或不属于这台设备 | `409 lease_lost`（与 `events` 接口相同） |
| 4 | 租约不是当前的、已过期，或运行已结束 | `409 lease_lost`（`verify_lease`） |
| 5 | 发起运行的成员已不是房间成员 | `200`，`ok` 为 `false`，`forbidden` |
| 6 | 没有这个工具 | `unknown_tool` |
| 7 | 参数不合 4.4 的规则 | `invalid_arguments` |
| 8 | 是写入类工具（`memory_write`、`memory_update`、`memory_delete`），而这次运行成功的写入已满 50 次 | `limit` |
| 9 | 条目不在候选里 | `not_found` |
| 10 | 改、删别人的条目而发起人不是房主 | `forbidden` |
| 11 | `version` 与条目当前的版本不同 | `version_conflict`，`message` 里写明当前版本号 |

第 5 到 11 行都是 `200` 加 `ok: false`，这样 Agent 能读到原因并自己改正。`tools` 接口只做第 1 到 4 行的检查。房间被删除时它的运行记录一并被删，所以那种情况落在第 3 行。

一次工具调用里，第 2 到 11 行的检查、对记忆的改动、变更记录和写入计数在**同一个事务**里完成（约束 1、8）。检查与改动之间不能让别的请求插进来，否则两次带着同一个 `version` 的修改会都成功。

「成功的写入」指返回 `ok: true` 的 `memory_write`、`memory_delete`，以及真正改动了条目的 `memory_update`（提交的内容和类别与现有的完全相同时不算）。失败的调用和两个读取工具不计数、也不受这个上限影响。

工具调用成功改动了记忆时，在事务提交之后向房间广播现有的 `memory` 事件（内容与界面上改动时的广播相同）。这两个接口像其他设备接口一样刷新设备的 `last_seen_at`，但不延长运行的租约，也不产生运行事件。

### 4.6 `/api/mcp` 的读取工具

- `_is_room_member` 改为按房间记录的 `member_ids` 判断（房主也在其中）。`polylogue_list_rooms`、`polylogue_room_memories`、`polylogue_list_reviews` 因此对房间的所有成员可用。
- `polylogue_room_memories` 改为返回 4.4 第 1 步的候选，按 `updated_at` 从新到旧，最多 50 条，每条是 `{"id", "kind", "content", "version", "author", "updated_at"}`，`content` 是完整内容。房间不存在或不是成员时仍然返回现有的那句错误。

入口的其余部分不动。

## 5. 后端改动

| 文件 | 改动 |
| --- | --- |
| `workbench_memory.py` | 新增、改内容或类别、删除三个动作的写入函数，按 4.1 的表维护 `version`、`updated_by`、变更记录，并包含现有 `save_memory` 里「取代旧条目」和 `restore_memory_predecessor` 的处理；「谁能改、删这一条」的判断；广播 `memory` 事件的函数；五个工具的实现和清单（4.4）。`MEMORY_FIELDS` 增加 `version`、`updated_by` |
| `workbench_api.py` | 记忆的几个接口改为调用上面的函数；新增 `GET …/memory/history`；删除房间时清变更记录。这个文件里记忆以外的部分不动 |
| `runner_models.py` | 4.5 两个请求体的模型 |
| `runner_api.py` | 4.5 的两个接口；`FEATURES` |
| `runner_service.py` | 运行记录上的写入计数（以 `_` 开头，不返回给界面） |
| `mcp_server.py` | 4.6 |

两个入口共用的边界：

- 4.1 那张表的规则只实现一次。界面接口和 Agent 工具都调用 `workbench_memory.py` 里的同一组写入函数，不要各写一份。
- 写入函数**不自己开事务、不广播**，由调用方负责（约束 1、8）：界面接口照旧在自己的事务里调用、提交后广播；设备接口按 4.5 把检查、改动和计数放进一个事务，提交后广播。
- 「找不到」与「无权」怎么报，各入口自己决定：界面接口保持现在的做法（都是 404），工具按 4.5 的第 9、10 行分开报。「谁能改、删」的判断本身（条目的创建者或房主）只写一次。
- `workbench_memory.py` 不在顶层导入 `workbench_state.py`（约束 7）。

哪些现有函数搬过去、怎么拆，由你决定；`workbench_api.py` 里记忆接口对外的行为除 4.3 列出的变化外不变。

不改：`workbench_state.py`、`permissions.py`、`links.py`、`node/`、`merge_verify.py`、`private_verify.py`、`llm.py`、`workbench_models.py`、`workbench_billing.py`、各个 Dockerfile。

## 6. Runner 改动

### 6.1 取工具清单并转发调用（`supervisor.py`、`drivers/base.py`）

- `RunSpec` 增加三个有默认值的字段：`tools`（工具清单，默认空）、`tools_hint`（默认空字符串）、`call_tool`（默认 `None`）。现有的构造方式不用改。
- `Supervisor.execute()` 在准备好工作区、确认 Driver 可用之后、构造 `RunSpec` 之前：如果 `hello` 时看到了 `tools`，就调用 `agent-runs/<id>/tools`。成功则把清单和提示语放进 `RunSpec`。失败（任何 `RemoteError`）则按没有工具继续（D10），并发一条 `warning`（`Shared memory tools are unavailable: <错误码>`）。这条 `warning` 排在 `run.started` 之后（约束 9）。
- 取清单和转发调用都用 `self.client.post`：只发一次，不重试，超时是它现有的 30 秒。
- `call_tool(name, arguments)` 调用 `agent-runs/<id>/tools/call`，返回 `(ok, payload)`：`payload` 是响应里的 `result` 或 `error`。请求失败时返回 `(False, {"code": "unavailable", "message": "Shared memory is unavailable"})`，不抛异常。
- **`arguments` 发出前先过 `sink.clean()`**（约束 5）。Agent 写进记忆的本机路径、设备令牌、带凭据的地址，要和事件里的一样被清洗掉。
- 服务端没有 `tools` 功能时（旧服务端），Runner 不发这两个请求，行为与现在完全相同。

### 6.2 Codex Driver（`drivers/codex.py`）

`spec.tools` 为空时，发给 Codex 的每一帧都与现在逐字节相同。不为空时：

| 步骤 | 做法 |
| --- | --- |
| `initialize` | 参数里加 `"capabilities": {"experimentalApi": true}` |
| `thread/start` | 参数里加 `"dynamicTools"`：每个工具是 `{"type": "function", "name": …, "description": …, "inputSchema": <input_schema>}` |
| 提示词 | `spec.prompt + "\n\n---\n" + spec.tools_hint`（提示语为空时不加） |
| 收到请求 `item/tool/call` | 用 `params.tool` 和 `params.arguments` 调 `spec.call_tool`，回复 `{"id": <请求的 id>, "result": {"contentItems": [{"type": "inputText", "text": <payload 的 JSON 文本>}], "success": <ok>}}`。JSON 文本用 `ensure_ascii=False`。**不要**为它发 `request.resolved` 事件 |
| `thread/start` 的响应是错误 | 发一条 `warning`（`Shared memory tools are unavailable with this Codex: <错误信息>`），随即不带 `dynamicTools` 重发一次 `thread/start`，这次运行不加提示语、也不再有工具。只重试一次；不带工具的那次再失败，按现有方式失败 |

本机实测到的两种帧（Codex 0.144.5）。工具调用的请求：

```json
{"method": "item/tool/call", "id": 0, "params": {"threadId": "…", "turnId": "…", "callId": "exec-…", "namespace": null, "tool": "memory_search", "arguments": {"query": "base branch", "limit": 10}}}
```

没有声明 `experimentalApi` 时 `thread/start` 被拒绝的响应：

```json
{"error": {"code": -32600, "message": "thread/start.dynamicTools requires experimentalApi capability"}, "id": 2}
```

工具调用在事件里是现有的 `dynamicToolCall` 条目，已经映射成 `tool_call`，标题是工具名，不用改。条目里不带参数和结果。

测试素材在 `C:\Users\17496\polylogue-src\review\p4probe\`，复制到 `runner/tests/fixtures/` 使用：

| 文件 | 内容 |
| --- | --- |
| `codex-0.144.5-windows-tools.jsonl` | 一次带两次工具调用（`memory_search`、`memory_write`）的真实运行，已按 `tests/record_codex_fixture.py` 的方式脱敏，格式与现有夹具相同，可以用 `test_codex.py` 的 `ReplayProcess` 回放。Codex 发来的两个请求的 `id` 是 0 和 1 |
| `codex-0.144.5-windows-tools-rejected.jsonl` | 两帧：`initialize` 的响应和上面那帧真实的拒绝响应。实现里会声明 `experimentalApi`，所以正常情况下不会遇到这一句；它在测试里代表「Codex 拒绝带工具的 `thread/start`」这一类情况。回退之后的帧没有录：重发的 `thread/start` 的 `id` 是 3、`turn/start` 是 4，请在这两帧后面接上现有成功夹具里对应的帧并改好 `id`，在测试里注明哪些是手写的 |
| `codex-0.144.5-windows-tools-sent.json`、`…-raw-tool-frames.json` | 录制时客户端发出的帧、工具相关的原始帧，只供对照，不用入库 |

### 6.3 `mock` Driver（`drivers/mock.py`）

增加一种步骤：`{"tool": "memory_write", "arguments": {…}}`。它调用 `spec.call_tool`（为 `None` 时结果是 `(False, {"code": "unavailable", "message": "Shared memory is unavailable"})`），发出一个 `tool_call` 条目，标题是工具名，`text` 是 `{"ok": true, "result": …}` 或 `{"ok": false, "error": …}` 的 JSON 文本。这种条目不发增量。工具失败不让运行失败。`mock` 不使用 `tools_hint`，其余行为不变。

`text` 超过 8000 个字符会被截掉开头（约束 9），所以要从事件里读结果的测试，结果要小于这个长度。

### 6.4 协议夹具

在 `runner/tests/fixtures/protocol/` 下新增 `tools_request.json`、`tools_response.json`、`tool_call_request.json`、`tool_call_response.json`。`tools_response.json` 用 4.4 提到的那份原文。现有的夹具文件不改。

## 7. 前端改动

| 位置 | 改动 |
| --- | --- |
| `api/v12.ts` | `MemoryItem` 增加 `version?: number`、`updated_by?: { user_id: string; user_name: string; agent_name: string \| null; run_id: string \| null } \| null`；`source` 增加可选的 `run_id`；新类型 `MemoryChange`（4.2） |
| `api/v12client.ts`、`api/v12Mock.ts` | `memoryHistory(sessionId, memoryId?)`。模拟数据里放一条第 2 版、`updated_by` 带 `agent_name` 的条目和它的两条变更记录；模拟接口的新增和删除同样记一条 |
| `components/MemoryPanel.tsx` | 见下 |

`MemoryPanel.tsx` 的三处：

1. **已确认的卡片**（「长期架构约定与共识」那一组）下面现有的来源那行：`version` 大于 1 时在末尾追加「 · 第 N 版 · <修改者> 修改」。
2. **待办**那一组现在不显示来源。在每行内容后面加一段同样样式的小字：来源（`source.author`，没有时不显示），`version` 大于 1 时再加上面那段。Agent 写的任务规划是这一类，不加就看不出是谁写的。
3. 面板底部加一个「变更记录」开关。打开时取最近 50 条，每条显示时间、修改者、动作（新增、修改、删除）、类别和内容的前 80 个字。打开期间，面板的条目列表每变化一次（收到 `memory` 推送，或自己新增、删除之后）就重新取一次。

「待确认」那一组不改。

修改者的写法，卡片和变更记录相同：有 `agent_name` 时是「规划（Host）」；没有 `agent_name` 但有 `run_id` 时是「Runner（Host）」；两者都没有时只写成员名。

Agent 写的条目的来源不用另外处理：它的 `source.author` 已经是「规划（Host）」。

## 8. 任务清单

每个任务一个提交。开始前确认基线全绿（命令见 [handoff.md](handoff.md) 第 6 节）。

| # | 任务 | 完成标准 |
| --- | --- | --- |
| T1 | 后端：写入逻辑集中、版本与修改者、变更记录、查看接口、随房间删除（4.1–4.3） | 4.1 的表每一行、4.2、4.3 各有接口测试，放在 `backend/tests/test_memory_history.py`；现有的记忆测试不改、仍通过 |
| T2 | 后端：五个工具和两个设备接口（4.4、4.5） | 4.4 的每条规则（含参数校验的每一项）、4.5 检查表的每一行各有测试，放在 `backend/tests/test_runner_tools.py`；工具改动记忆后房间收到 `memory` 广播（观察方式同 `test_runner_loop.py` 里对 WebSocket 的用法）；`FEATURES` 的那条断言按第 9 节 C1 的例外修改 |
| T3 | 后端：修好 `/api/mcp` 的读取工具和成员判断（4.6） | `test_mcp_server.py` 里新增测试：房间里有已确认、待确认、个人、过期的条目各一条时，房主以外的成员调用 `polylogue_room_memories` 只得到已确认的那条；非成员仍然得到错误 |
| T4 | Runner：取清单、转发、清洗、`mock` 的工具步骤、协议夹具（6.1、6.3、6.4） | 单元测试：有 `tools` 功能时取清单并能转发；没有时不发请求；取清单失败时发 `warning` 并照常运行；参数里的本机路径和设备令牌在发出前被清洗 |
| T5 | Runner：Codex Driver 的动态工具和回退（6.2） | 用 6.2 的真实帧记录回放：发出的 `initialize`、`thread/start` 带上了约定的字段，提示词末尾有提示语，两次工具调用各回复一帧且格式正确，没有 `request.resolved` 事件；`spec.tools` 为空时现有的回放测试不改、仍通过，并新增断言：发出的 `initialize` 没有 `capabilities`、`thread/start` 没有 `dynamicTools`、`turn/start` 的文字就是 `spec.prompt`；回退用 6.2 的拒绝帧测试 |
| T6 | 端到端测试 `backend/tests/test_runner_memory.py`：一个裸远端加两个克隆，两个真实 `Supervisor` 加 `mock` Driver | 第 9 节 C5 自动化；第二、三阶段的端到端测试不改、仍通过 |
| T7 | 前端（第 7 节） | `typecheck` 与 `build` 通过；`VITE_MOCK=1` 下能看到模拟数据里那条第 2 版条目的版本和修改者，打开变更记录能看到它的两条记录，新增或删除一条后记录跟着变 |
| T8 | 文档：`runner/README.md`（共享记忆怎么用、Agent 能做什么不能做什么、记忆不可用时的表现）、`CHANGELOG.md`、`handoff.md` 更新到当前状态 | 文档与实现一致 |

T6 的测试流程。四次运行都经第三阶段的 Runner Agent 接口发起，彼此独立，不带 `continue_from`（记忆不依赖任务链）。甲和乙都不是房主：

| 步 | 谁 | Agent | `mock` 步骤 | 期望 |
| --- | --- | --- | --- | --- |
| 1 | 甲 | 规划 | `memory_write` 一条 `decision` | 条目第 1 版，`source.author` 是「规划（甲的名字）」，`updated_by` 里有 `agent_name` 和这次运行的 id；乙经 `GET …/memory` 看得到它 |
| 2 | 乙 | 执行 | `memory_search` 带一个能命中的词；`memory_read` 第 1 步的条目；`memory_update` 它；`memory_write` 一条 `summary` | 查到并读到，`can_edit` 为 `false`；修改得到 `forbidden`，条目没变；乙自己的那条写入成功 |
| 3 | 甲 | 检测 | `memory_update` 第 1 步的条目，`version` 填 1；再用 `version` 1 改一次 | 第一次成功，变成第 2 版；第二次 `version_conflict` |
| 4 | 甲 | 检测 | `memory_delete` 第 1 步的条目，`version` 填 2 | 条目消失；`GET …/memory/history?memory_id=…` 返回 `delete`、`update`、`create` 三条（新的在前），版本依次是 2、2、1，每条的 `by.run_id` 是做这个动作的那次运行，`by.agent_name` 依次是检测、检测、规划 |

条目的 id 在两次运行之间由测试经 `GET …/memory` 取得，再写进下一步的提示词。工具的结果从运行事件里 `tool_call` 条目的 `text` 读取。

## 9. 阶段验收标准

| # | 标准 | 验证方式 |
| --- | --- | --- |
| C1 | 全部自动化测试通过；前三个阶段的测试数量不减少、断言不改。唯一的例外：`test_runner_publish.py` 里 `features` 等于 `["publish"]` 的那条断言，它描述的正是本批要改的清单，允许改成 `["publish", "tools"]`，提交说明里写明 | 后端 `pytest`、Runner 与节点的 `unittest`、前端 `typecheck` 与 `build` |
| C2 | 版本与修改者：4.1 的表逐行成立，界面和 Agent 两个入口结果一致；旧记录（没有新字段）能照常读、改、删 | 接口测试 |
| C3 | 五个工具：4.4 的规则逐条成立；查找的排序和截断与方案一致；`tools` 接口返回的清单与 4.4 的原文逐字相同 | 接口测试 |
| C4 | 范围与权限：一次运行读不到、也改不了别的房间的条目、个人条目、待确认的条目；改、删别人的条目被拒，房主除外；运行结束、租约失效、设备被吊销、发起人被移出房间之后，调用被拒 | 接口测试加审查方探针 |
| C5 | 三步之间能用上：见第 8 节 T6 的表 | 端到端测试 |
| C6 | 清洗：Agent 传给工具的参数里出现本机路径（各种写法）、设备令牌、带凭据的地址时，存进记忆的是清洗后的文字 | Runner 单元测试加审查方实测 |
| C7 | 兼容：`ec410c4` 的 Runner 连新服务端，运行照常，领取到的任务的键集合不变；新 Runner 连 `45b31c4` 的服务端，运行照常，不发新请求 | 现有断言加审查方实测 |
| C8 | 没有工具时不变：服务端不提供 `tools`，或取清单失败时，Runner 不发新请求（前一种情况），发给 Codex 的 `initialize`、`thread/start` 不含新增的字段，提示词不变 | Runner 单元测试（T4、T5） |
| C9 | 不产生新凭据：Agent 子进程的环境变量、启动参数、工作区里没有新增任何令牌；服务端没有新增签发令牌的接口 | 代码审查加审查方实测 |
| C10 | 界面：成员在面板里能看到 Agent 写的条目及其来源、改过的条目的版本和修改者、变更记录（含已删除的） | 审查方在浏览器里实测 |
| C11 | 真实链路：GitHub 测试仓库、两个成员、两个 Runner、真实 Codex。规划的 Agent 写下的决策，执行的 Agent 查到并在回复里引用；面板里两条记忆的来源正确。Agent 在没被特别要求时用不用记忆工具，如实记录 | 审查方实测 |
| C12 | 没有改动第 5 节末尾列出的文件；`workbench_api.py` 的改动只在记忆接口和删除房间两处 | `git diff --stat` 加审查 |

## 10. 验收时会查的问题

这些是审查方会拿来实测的问题，不是提示答案。请在实现和自测时自己回答一遍。

1. 一台设备的令牌，能不能用来读写不属于它的运行所在房间的记忆？能不能在运行结束之后继续读写？逐个接口想一遍。
2. 成员甲发起运行后被移出房间、房间被删除、甲的设备被吊销，这三件事分别发生在一次工具调用之前和之中，各是什么表现？
3. 两个 Agent 几乎同时用同一个 `version` 改同一条，结果是什么？一个 Agent 改、同时成员在界面上删呢？
4. `content` 是 5000 字、5001 字、全是空白、带 Markdown 和换行、带 `mock:`、带本机路径的各种写法、带设备令牌时，存下来的和返回的各是什么？
5. `query` 是空字符串、只有标点、200 字、201 字、全是汉字、中英混合时，查找的结果和排序是什么？
6. 一次运行写满 50 次之后，读还能不能用？失败的写入算不算次数？
7. 条目在被 Agent 读到之后、修改之前，被成员置顶或确认了，Agent 的修改会不会因为版本对不上而失败？
8. 取工具清单的请求超时或返回 500 时，运行多久之后开始？`call_tool` 卡住 30 秒期间，取消运行会怎样？
9. Codex 对 `thread/start` 报错时，回退之后的这次运行里，提示词、事件、最终结果与没有工具的运行有什么不同？
10. 旧记录没有 `version`：第一次被修改后是第几版？变更记录里有几条？
11. 两个入口共用写入逻辑之后，`Store.transaction()` 有没有被嵌套调用的地方？

## 11. 风险与需要负责人确定的事

| # | 风险 | 对策 |
| --- | --- | --- |
| S1 | 动态工具是 Codex app-server 的实验性接口，Codex 升级后可能改动或取消 | 回退（6.2）：Codex 不接受时运行照常，只是没有记忆工具，并在运行记录里给出一条提示。服务端的工具实现与传输方式无关，届时换一种接法不用动服务端 |
| S2 | Agent 不按提示用记忆，或者写了没用的东西 | 提示语和工具描述由服务端下发，可以不升级 Runner 就调整。成员可以在分工说明里写明要求；写得不好的条目成员能删，删除有记录 |
| S3 | Agent 把不该共享的内容写进记忆 | 参数过 Runner 的清洗（路径、设备令牌、地址里的凭据）；工具描述里写明不要写密钥。其余内容不过滤，与交接文档的做法相同 |
| S4 | 一个失控的 Agent 往记忆里灌大量条目 | 每次运行最多 50 次写入 |
| S5 | Agent 读得到 Runner 配置目录里的设备令牌（2.3 第 5 条）。这是第一阶段就有的现状，本批没有让它变糟，也没有修 | 见下面第 6 条 |
| S6 | 自动提炼的草稿没有创建记录（约束 6），所以这类条目的变更记录可能从 `update` 或 `delete` 开始 | 接受。它被确认之后的修改和删除照常记录；谁确认的已经记在条目的 `confirmed_by` 上 |

请负责人确认下面六条。每条前面是我的建议，回答「同意」或写出要改的地方即可：

1. **Agent 的记忆工具由 Runner 转发，不让 Agent 直接连 MCP 入口**（D1、D2）。原因是实测发现交给 Codex 的令牌 Agent 都读得到。路线图里写的是「经 MCP 或 Memory API」，这个做法属于后者：Agent 用到的工具（名称、参数、返回）与 MCP 无关，以后要让别的 MCP 客户端也能用，把同一组工具挂到 `/api/mcp` 上即可，那时再设计它的令牌。本批对 `/api/mcp` 只修它现有的两个缺陷（读记忆的工具一直返回空、房主以外的成员用不了房间类工具，见 2.2），不加写入。
2. **Agent 写的记忆直接生效**，不需要成员点确认（D4）。面板上会标明是谁的哪个 Agent 写的。
3. **改和删的权限沿用现有规则**（D6）：成员的 Agent 只能改、删这位成员自己（及其 Agent）创建的条目，房主的 Agent 可以改、删全部；别人的条目只读。也就是说，执行的 Agent 不能修改规划的 Agent 写的条目，只能另写一条。
4. **Agent 只接触运行所在房间的「房间共享」记忆**（D5），读不到成员的「个人跨房间」记忆，也读不到还没确认的自动提炼草稿。
5. **版本记录的范围**（D7）：新增、改内容、删除各记一条，置顶和确认不记。条目删除后记录保留，房间删除时一并清掉。不做「恢复」和「回滚」按钮。
6. **设备令牌 Agent 读得到这件事（S5）本批不处理。** 它需要把令牌挪到 Agent 读不到的地方（比如系统的凭据管理器），是独立的一项加固。要不要另立一项、排在什么时候，请定。

## 12. 第二批（借用模型）已查清的事实

这些是路线图第 4 节问题 1 到 4 的调查结果，供写第二批方案时用，不是方案。

| 问题 | 事实 |
| --- | --- |
| 1 模型授权 | 没有单独的授权表。模型就是 `wb_agents` 的一条记录，密钥用 Fernet 加密存在 `_secret` 里，明文只在服务端进程内出现，没有接口返回它。别人能不能用，由 `can_call_agent`（`workbench_state.py`）决定：模型的主人在房间里，并且调用者是主人本人，或模型设了 `shared` 且房间开着 `agents_open`。粒度是「模型共享与否」加「放没放进这个房间」，没有按人授权 |
| 1 续：转发口 | 服务端没有替客户端转发模型请求的接口，也没有任何 SSE 输出。现有的 `model_request`（`workbench_models.py`）只接受一段提示词，只会说 Chat Completions 和 Anthropic Messages 两种协议，带工具时不流式、工具循环在服务端内部跑完 |
| 2 联通 | `links.py` 加 `node/` 借出的是「主人电脑上的一次模型调用」：密钥只在主人本机，服务端不接触，每次调用要主人在终端里确认。它没有任何计费和额度逻辑。能借鉴的只有节点令牌的签发与校验、24 小时有效期和成员资格判断 |
| 3 Codex 换模型接口（本机实测，0.144.5） | 只用启动参数就能换：`-c model_provider="x" -c model_providers.x.base_url="…" -c model_providers.x.env_key="环境变量名"`。Codex 会请求 `GET <base_url>/models` 和 `POST <base_url>/responses`（SSE），凭据以 `Authorization: Bearer` 发出。**只支持 Responses 协议**，`wire_api="chat"` 被拒绝。凭据放在环境变量里，而环境变量 Agent 读得到（2.3 第 4 条） |
| 4 计费 | 每次调用写一条 `wb_usage`，记下调用者和模型的主人；金额按 litellm 的单价表估算，估不出来时为空。实际生效的限额只有两层：房间预算和模型的月度额度，都是调用前检查、调用后记账。成员乙用成员甲共享的模型时，花费记在甲名下，受房间预算和甲给这个模型设的月度额度限制，乙个人没有限额 |

由此可见的两点（供第二批参考，届时再验证）：

- 密钥不能交给借用方，所以只能由服务端转发；而 Codex 只说 Responses 协议，服务端现在没有这样的转发口，要新做。
- 转发口的凭据会到借用方的电脑上并被 Agent 读到，所以它只能是一次运行专用、随运行结束失效的令牌，不能是模型的密钥。
