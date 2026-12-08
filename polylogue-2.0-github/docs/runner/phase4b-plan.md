# 第四阶段第二批方案：借用模型

> 写于：2026-12-08，由审查方（Fable）撰写，实现方为 GPT Astra 6.2
> 状态：待负责人确认第 11 节的八条，确认前不开工
> 前置：第一批（共享记忆）的 PR 已合并进 `main`

## 0. 背景与用词

路线图阶段 4 的另一半：成员乙的 Runner 在乙自己的电脑上跑 Codex，但模型用的是成员甲共享出来的 Model，密钥不离开服务端。

本文里两个容易混的词：

| 词 | 指什么 |
| --- | --- |
| 模型（Model） | `wb_agents` 里的一条记录：服务地址、模型 ID、加密的密钥、主人、是否共享、月度额度 |
| Runner Agent | `wb_runner_agents` 里的一条记录：成员给自己设备上的 Codex 起的名字和分工 |

「借用」指：一个 Runner Agent 的运行，模型请求不走本机 Codex 的登录，而是经服务端转给某个模型。

代码里的两个对象，下文用这两个名字：

| 名字 | 怎么拿到 |
| --- | --- |
| `workbench` | `request.app.state.workbench`。`budget_exhausted`、`agent_budget_exhausted`、`save_usage`、`vault` 都在它上面 |
| `settings` | `request.app.state.settings`。`fake`、`usd_cny_rate` 在它上面 |

分支：`feat/runner-phase4-model`，从第一批合并后的 `origin/main` 切出。

## 1. 目标与不做的事

**做**：

1. Runner Agent 可以选一个模型来借用。选了之后，它的每次运行都用这个模型。
2. 服务端新增一个转发口，把 Codex 的模型请求转给模型的服务商，密钥只在服务端使用。
3. 每次请求记一条用量，记在模型主人名下，受现有的房间预算和模型月度额度限制。
4. 主人取消共享、把模型移出房间、成员被移出房间、额度用完时，正在进行的运行在下一次请求时停下。

**不做**（本批）：

- 不做协议翻译。Codex 只说 Responses 协议，上游不支持的模型借不了。
- 不做按人授权、不做每次运行前由主人审批、不给借用方单独设限额。
- 不签发新的令牌或密钥。
- 直接创建的运行（不经 Runner Agent）不能借用。
- 不处理 Codex 的远程压缩（`responses/compact`）。
- 不保存、不记录请求和响应的正文。

## 2. 现状与实测

### 2.1 代码现状

| 项 | 现状 | 出处 |
| --- | --- | --- |
| 谁能用一个模型 | 两个条件都要满足：`room["agent_states"].get(模型 id) == "active"`（模型已加进这个房间并启用）；`can_call_agent(room, agent, uid)`（主人在房间里，且调用者是主人本人，或模型 `shared` 且房间策略 `agents_open` 为真） | `workbench_api.py` 发帖接口、`workbench_state.py` |
| 密钥 | `agent["_secret"]`，可以为空；`workbench.vault.open()` 对空值返回空字符串，解不开时抛 `ModelError("invalid_key")` | `workbench_models.py` |
| 访问上游 | `public_https(host, port)` 解析并固定到公网地址，返回一个还没连接的 `PinnedHTTPS`，超时写死 45 秒 | `workbench_models.py` |
| 用量 | `wb_usage` 一次调用一条。`workbench.save_usage(call)` 写入并通知房间，它必须在事件循环所在的线程上调用 | `workbench_state.py` |
| 估价 | `estimate_cny(agent, tokens, rate)` 可能联网，现有代码都放在线程里调。很多情况估不出价、返回 `None`：渠道是 `compatible`、服务商是 `zhipu` 或 `moonshot`、单价表里是分段计价的模型、APIKEY.FAN 开了长上下文计价的分组里超过 32000 token 的请求 | `workbench_billing.py` |
| 限额 | `workbench.budget_exhausted(room)`、`workbench.agent_budget_exhausted(agent)`；两者只累加 `cost_cny` 不为空的记录 | `workbench_state.py` |
| 设备接口的请求体上限 | 后端 200 KB（`LimitedRoute`）；线上的 Caddy 对 `/api/*` 是 256 KB | `runner_api.py`、`deploy/Caddyfile` |
| 数据库事务 | `db.transaction()` 是全局锁，持有期间所有请求都被挡住 | `db.py` |
| Runner 版本 | `__version__` 一直是 `0.1.0`，服务端无法据此判断 Runner 新旧 | `runner/polylogue_runner/__init__.py` |
| Runner 与服务端之间 | 可能隔着一层 HTTP Basic 认证的网关（`POLYLOGUE_GATEWAY_USER`），`Authorization` 头被它占用 | `client.py` |
| Runner 的 `Client` | `transport(path, payload, headers)` 只返回解析好的 JSON，拿不到状态码和流式响应 | `client.py` |
| Runner 对 Codex 失败的归类 | 说明里有 `usagelimit`、`usage limit`、`rate limit`、`ratelimit`、`quota`、`429` 之一归为 `usage_limit`；有 `sandbox`、`not logged`、`unauthorized`、`authentication`、`sign in` 之一归为 `driver_unavailable`；其余为 `driver_failed` | `drivers/codex.py` 的 `failure()` |

### 2.2 本机实测（Codex 0.144.5，Windows）

探针脚本和记录在 `C:\Users\17496\polylogue-src\review\p4probe\p4b\`。

| # | 实测 | 结果 |
| --- | --- | --- |
| 1 | `codex app-server` 前加五个 `-c` 参数（见 6.3）并给一个环境变量 | 一次完整运行成功。Codex 请求 `GET <base_url>/models?client_version=…` 两次（返回 404 也照常继续，只多一条「Model metadata not found」提示）和 `POST <base_url>/responses` |
| 2 | 不给 `env_key` | **Codex 把本机登录的令牌（一个 1868 字符的 JWT）放进 `Authorization` 发给自定义接口** |
| 3 | 请求头 | 带 `x-codex-turn-metadata`，里面有安装标识和本机工作目录的绝对路径 |
| 4 | 请求体 | 一句「说声你好」有 666 KB。顶层键是 `model`、`instructions`、`input`、`tools`、`tool_choice`、`parallel_tool_calls`、`reasoning`、`store`（`false`）、`stream`（`true`）、`include`、`prompt_cache_key`、`client_metadata`。`client_metadata` 里重复了安装标识和工作目录。`tools` 有 27 项，类型有 `function`、`namespace`、`web_search`，体积最大的是本机 Codex 登录带来的应用连接器 |
| 5 | 上游返回分块传输（`Transfer-Encoding: chunked`）的事件流 | Codex 正常读完 |
| 6 | 上游返回 400 | Codex **只请求 1 次**就失败，失败说明是响应体原文 |
| 7 | 上游返回 402、403、404、409、413 | Codex 在约 7 秒内共请求 6 次后失败，说明里带响应体的 `error.message` |
| 8 | 上游返回 401 | Codex 在约 13 秒内请求 18 次后失败 |
| 9 | 上游返回 429 | Codex 只请求 1 次就失败，说明是「exceeded retry limit, last status: 429」，响应体里的说明丢失 |
| 10 | 上游返回 502 | Codex 在约 26 秒内请求 30 次后失败 |
| 11 | 用无效密钥请求各预设服务商的 `/responses` | 都先返回 401，看不出是否支持这个接口。**哪些服务商支持 Responses 协议，没能事先查清** |

### 2.3 由此得到的约束

1. 中转口回给 Codex 的拒绝一律用 400：只请求一次，说明完整（实测 6）。
2. Codex 的请求头不能转给上游；请求体里的 `client_metadata` 要去掉。
3. 必须始终给 Codex 指定 `env_key`，否则本机登录令牌会外发。
4. 转发口的请求体上限要远大于 200 KB，线上的 Caddy 也要放宽。
5. 估不出价的请求不计入任何额度。估不出价的情况很多（2.1「估价」一行），**对这些模型，现有的两层额度管不住借用**。
6. 借用方完全控制自己的 Runner，可以向转发口发任意内容。转发口不能把请求原样交给上游（见 D3）。

## 3. 设计决定

| # | 决定 | 理由 |
| --- | --- | --- |
| D1 | Codex 连本机的一个中转口（Runner 进程内，只听 `127.0.0.1`），由 Runner 用设备令牌加运行租约把请求转给服务端 | 不发新令牌，与第一批一致；`Authorization` 头留给可能存在的 Basic 网关；Codex 的请求头和登录令牌在本机就被丢掉 |
| D2 | 中转口用一次运行专用的随机口令，经 `env_key` 交给 Codex | 实测 2：不指定就会外发登录令牌。口令只在本机有效，运行结束即失效 |
| D3 | 服务端只放行白名单里的顶层参数，强制 `model`、`store`、`stream` 的值，并去掉服务商内置的收费工具（4.5） | 否则借用方能把内容存进主人的账号、引用主人账号里已存的对象、用后台模式或内置工具产生记不到账上的花费 |
| D4 | 服务商为 `anthropic` 的模型不能选；其余的允许选，上游不支持时运行失败并说明原因 | 实测 11：无法事先判断 |
| D5 | 授权沿用现有的两个条件（2.1 第一行），每次请求都重新检查 | 主人取消共享或把模型移出房间后，下一次请求就停 |
| D6 | 一次请求一条 `wb_usage`，主人是模型的主人，调用者是运行的发起人 | 沿用现有账单与额度逻辑，不新增表 |
| D7 | Runner 断开后，服务端继续把上游的响应读完再记账 | 否则借用方在最后一个事件前断开，服务商照扣钱而账上记 0 |
| D8 | 每次运行最多向上游发 400 次请求，成功失败都算；被转发口自己拒绝的不算 | 约束 5：估不出价时这是唯一的上限 |
| D9 | Runner 在 `hello` 里报告自己支持的功能；不支持 `model` 的 Runner 不能被选来借用，领取时再查一次 | 旧 Runner 会不声不响地改用本机登录，花费记错地方 |
| D10 | 运行借用了模型而 Runner 没能确认到，运行失败，不退回本机登录 | 同上 |
| D11 | 本地测试模式（`settings.fake`）下转发口返回固定的事件流，不访问上游 | 不用真实密钥也能用真实 Codex 走通全链路 |

「Agent 读得到吗」：中转口的地址和口令在 Codex 进程的启动参数和环境变量里，Agent 的 shell 读得到，所以 Agent 可以在运行期间自己多发模型请求。它拿不到模型的密钥。它能造成的花费受 D8、现有额度和运行时限约束。设备令牌 Agent 读得到是第一阶段的现状，本批不改变。

## 4. 契约

### 4.1 `hello` 增加 `features`

`runner_models.Hello` 增加：

```python
features: list[Short] = Field(default_factory=list, max_length=16)
```

服务端的 `FEATURES` 变为 `["publish", "tools", "model"]`。

Runner 的第一次 `hello` 不带这个字段。服务端返回的 `features` 里有 `model` 时，Runner 在第二次 `hello`（现在只在有 `publish` 时发，改为有 `publish` 或 `model` 时发）里带上 `"features": ["model"]`。服务端照现有写法把它存进设备记录的 `features`。没有这个键的旧记录按空列表处理。

已知并接受：Runner 每次启动时，第一次 `hello` 会把 `features` 写成空，第二次才恢复，中间有几毫秒的空档，此时保存或发起借用会得到 `runner_outdated`，重试即可。

### 4.2 能否借用

下面叫 `borrowable(db, room, model, uid, runner)` 的检查在三个地方用到，按顺序：

| 顺序 | 条件 | 响应 |
| --- | --- | --- |
| 1 | 设备记录的 `features` 里没有 `model` | 400 `runner_outdated` |
| 2 | 模型不存在；`room["agent_states"].get(模型 id) != "active"`；`can_call_agent(room, model, uid)` 为假 | 400 `borrow_unavailable` |
| 3 | 模型的 `provider_id` 是 `anthropic` | 400 `borrow_protocol` |

不限制 `driver`（mock Driver 也可以借用，测试靠它）。

### 4.3 Runner Agent 增加 `borrow_model_id`

`runner_models.RunnerAgent` 增加 `borrow_model_id: Short | None = None`。

保存时（新建和修改），在 `save_agent` 现有的全部检查之后，`borrow_model_id` 不为空则做 4.2 的检查，`uid` 是当前用户。通过后 `model` 字段存为 `null`（借用时不用它）。

`agent_view` 增加一个键 `borrow_model`：没借用时为 `null`，借用时为

```json
{"id": "ag_…", "name": "模型的名称", "model": "上游的模型 ID", "owner_id": "u_…", "owner_name": "主人的名字"}
```

取模型的当前记录；模型已被删除时除 `id` 外都是 `null`。不提供「当前是否可用」的标志，不可用在发起运行时报出来。

### 4.4 运行

经 Runner Agent 发起运行（`enqueue_run` 的 `aid` 不为空）且该 Runner Agent 的 `borrow_model_id` 不为空时，在现有检查之后追加：

| 顺序 | 条件 | 响应 |
| --- | --- | --- |
| 1 | 4.2 的检查不通过 | 同 4.2 |
| 2 | `workbench.budget_exhausted(room)` 或 `workbench.agent_budget_exhausted(model)` | 409 `budget_exhausted` |

通过后，运行记录：

- `model` 为模型记录的 `model`（上游的模型 ID）。
- 新增 `borrowed_model`：`{"id", "name", "model", "owner_id", "owner_name"}`，创建时的快照，形状与 4.3 相同。
- 新增 `_model_requests: 0`。

没有借用的运行不带 `borrowed_model` 键；`view(run)` 对所有运行都输出 `borrowed_model`（没有时为 `null`）。

`claim` 下发的任务**不增加任何键**，`model` 就是上面那个上游模型 ID。领取时（`runner_service.claim`），排队中的运行有 `borrowed_model` 而设备记录的 `features` 里没有 `model`，这次运行以 `runner_outdated` 失败（用现有的 `fail`），继续看下一条。

直接创建运行的接口不变。

### 4.5 设备接口：查询本次运行借用的模型

`POST /api/runner/v1/agent-runs/{ident}/model`

请求 `{"fencing_token": 1}`，鉴权和错误与第一批的 `…/tools` 完全相同（`leased_tool_run`）。

响应取运行记录里的快照：没借用时 `{"model": null}`；借用时

```json
{"model": {"model": "上游的模型 ID", "name": "模型的名称", "owner_name": "主人的名字"}}
```

### 4.6 设备接口：转发模型请求

`POST /api/runner/v1/agent-runs/{ident}/model/responses`

请求头：`X-Polylogue-Runner`（设备令牌）、`X-Polylogue-Fencing`（十进制整数）、`Content-Type: application/json`。请求体是一个 JSON 对象。

这个接口**不走** `LimitedRoute`，自己的请求体上限是 16 000 000 字节。

**检查顺序**。第 1 到 3 项在读请求体之前或之中做，不开事务；JSON 解析也在事务之外。第 4 到 10 项在一个事务里做，提交后再访问上游：

| 顺序 | 条件 | 状态码 | `error.code` | `error.message` |
| --- | --- | --- | --- | --- |
| 1 | 设备令牌无效（读请求体之前检查） | 401 | `runner_token` | 沿用现有 |
| 2 | `Content-Length` 超过上限，或边读边数超过上限 | 413 | `body_limit` | `Model request exceeds 16 MB` |
| 3 | 请求体不是 JSON 对象 | 400 | `invalid_request` | `Expected a JSON object` |
| 4 | 设备令牌无效（事务内再查一次） | 401 | `runner_token` | 沿用现有 |
| 5 | 运行不属于这台设备；`X-Polylogue-Fencing` 缺失或不是整数；租约不对或已过期；运行状态不在租约中 | 409 | `lease_lost` | 沿用现有 |
| 6 | 运行没有 `borrowed_model` | 409 | `model_not_borrowed` | `This run does not borrow a model` |
| 7 | 发起人已不是成员；模型不存在；`agent_states` 里不是 `active`；`can_call_agent(room, model, run["created_by"])` 为假 | 403 | `model_revoked` | `The model is no longer shared with this room` |
| 8 | `_model_requests` 已达 400 | 402 | `run_limit` | `This run reached its quota of 400 model requests` |
| 9 | 房间预算或模型月度额度已用完 | 402 | `budget_exhausted` | `The budget quota for this model or room is used up` |
| 10 | 模型没有密钥，或密钥解不开（`ModelError`） | 400 | `model_upstream` | `The model has no usable key` |

响应体沿用现有形状 `{"error": {"code": "…", "message": "…"}}`。上表和下面「上游响应」表里的 `error.message` 是定稿的文字，照抄：它们决定了 Runner 把失败归成哪一类（2.1 最后一行）。

第 10 项通过后：`_model_requests` 加一、刷新设备的 `last_seen_at`、提交，然后访问上游。

**发往上游的请求**：

- 地址：按 `model_request` 现有的写法，端口取 `url.port or 443`，路径是 `base_url` 的路径去掉末尾斜杠后加 `/responses`（已经以 `/responses` 结尾时不再加）。用 `public_https` 取连接，先 `connect()`，再把套接字的超时设为 300 秒。
- 请求头只有四个：`Authorization: Bearer <密钥>`、`Content-Type: application/json`、`Accept: text/event-stream`、`User-Agent: Polylogue/2.0`。**收到的请求头一个都不转发。**
- 请求体由收到的对象生成：
  - 只保留这些顶层键：`instructions`、`input`、`tools`、`tool_choice`、`parallel_tool_calls`、`reasoning`、`include`、`prompt_cache_key`、`text`、`max_output_tokens`、`truncation`。其他键全部丢弃。
  - 加上 `model`（模型记录当前的 `model`）、`store: false`、`stream: true`。
  - `tools` 是列表时，去掉其中 `type` 为 `web_search`、`web_search_preview`、`file_search`、`code_interpreter`、`image_generation`、`computer_use_preview`、`mcp` 的项。
  - `input` 不检查、不改动。

**上游响应的处理**：

| 上游 | 返回给 Runner |
| --- | --- |
| 200 | 状态码 200，`Content-Type: text/event-stream`，响应体按行边读边转，不等上游结束 |
| 429 | 429 `model_rate_limited`，`The provider is rate limiting this model` |
| 401、403 | 400 `model_upstream`，`The provider rejected the key of this model` |
| 404 | 400 `model_upstream`，`The endpoint of this model does not offer the Responses API` |
| 其他 4xx | 400 `model_upstream`，`The provider refused the request: ` 加上游响应体的前 1000 个字符 |
| 其他状态码、连接失败、超时 | 502 `model_network`，`Could not reach the provider of this model` |

- 状态码和响应头在读到上游的状态之后才发出。
- 事件流的每一行，把其中出现的密钥（按字节比较）换成 `[已隐藏]` 后转出；不替换 `base_url`（模型的输出里可能正常出现这个地址）。
- 「其他 4xx」的说明里，密钥和 `base_url` 都用 `redact` 隐藏。这一句带了上游的原文，Runner 把它归成哪一类不作保证。
- 单行不限长（`response.completed` 一个事件就带着完整输出）；一次响应总共最多读 64 000 000 字节，超过就关掉上游连接。

**读上游与记账**（D7）：

- 读上游放在一个独立的线程里，它把读到的行交给响应。**Runner 断开后这个线程继续读**，直到上游结束、总量超限，或断开后又过了 120 秒，然后关掉上游连接。
- 用量取事件流里 `type` 为 `response.completed`、`response.incomplete`、`response.failed` 的事件的 `response.usage`，取最后出现的一个。
- 换算：`input_tokens` ← `usage.input_tokens`；`output_tokens` ← `usage.output_tokens`；`cache_read_tokens` ← `usage.input_tokens_details.cached_tokens`，没有则为 0。值不是非负整数的键丢弃。
- 上游返回 200 的每次请求，线程结束时写一条（上游不是 200 时不写）。`estimate_cny` 在这个线程里调；`workbench.save_usage` 用 `loop.call_soon_threadsafe` 交回事件循环去调：

```python
dict(id=f"arun:{run_id}:{n}", at=…, user_id=created_by, caller_id=created_by, owner_id=model["owner_id"],
     agent_id=model["id"], agent_name=model["name"], session_id=run["session_id"], run_id=run_id,
     tokens=tokens, cost_cny=…, pricing=pricing_snapshot(model))
```

`n` 是这次请求加一之后的 `_model_requests`。`cost_cny` 在 `tokens` 同时有 `input_tokens` 和 `output_tokens` 时用 `estimate_cny(model, tokens, settings.usd_cny_rate)` 算，否则为 `None`。没读到用量时 `tokens` 为空字典。

**本地测试模式**（`settings.fake` 为真）：第 1 到 9 项照常检查（第 10 项跳过），次数照常加一，然后不访问上游，返回下面这个事件流，不写用量：

```text
event: response.created
data: {"type": "response.created", "response": {"id": "resp_fake"}}

event: response.output_item.done
data: {"type": "response.output_item.done", "output_index": 0, "item": {"type": "message", "id": "msg_fake", "role": "assistant", "status": "completed", "content": [{"type": "output_text", "text": "（本地测试）借用模型的回复", "annotations": []}]}}

event: response.completed
data: {"type": "response.completed", "response": {"id": "resp_fake", "usage": {"input_tokens": 1200, "input_tokens_details": {"cached_tokens": 200}, "output_tokens": 30, "output_tokens_details": {"reasoning_tokens": 0}, "total_tokens": 1230}}}

```

这个事件流的结构是实测过的：真实 Codex 读完同样结构的流后，运行以 `completed` 结束，最终消息是其中的文字，用量是 1200、30、200。

### 4.7 部署配置

`deploy/Caddyfile` 现在把 `/api/*` 的请求体限制在 256 KB。照它给上传接口单独放宽的写法，为路径 `/api/runner/v1/agent-runs/*/model/responses` 加一段，上限 16MB，其余与 `@backend` 那一段相同，并排在它前面。

## 5. 后端改动

- 新文件 `backend/app/runner_gateway.py`：4.6 的接口（自己的路由，不用 `LimitedRoute`）、请求体的白名单处理、访问上游、读上游的线程、用量提取。
  - 访问上游单独写成一个函数：入参是模型记录、密钥、请求体字节；返回状态码和一个可逐行读、可关闭的响应。**测试靠替换这个函数来模拟上游。**
  - 读上游并记账的部分写成一个不依赖 HTTP 框架的函数，能在单元测试里直接调（见 T2）。
- `runner_models.py`：4.1、4.3 的两个字段。
- `runner_api.py`：`FEATURES`、4.2 的检查、4.3 的保存、4.4 的入队、4.5 的接口。
- `runner_service.py`：`agent_view`、`queued`、`view`、`claim`。
- `main.py`：挂上新路由。
- `deploy/Caddyfile`：4.7。

边界：

- 访问上游、解析请求体时不能持有数据库事务。
- 不要记录请求体、响应体和密钥，包括在异常日志里。
- 从 `workbench_models.py` 引用 `public_https`、`redact`、`ModelError`，从 `workbench_billing.py` 引用 `estimate_cny`、`pricing_snapshot`，从 `workbench_state.py` 引用 `can_call_agent`，都不改这三个文件。

**不要改的文件**：`workbench_models.py`、`workbench_billing.py`、`workbench_state.py`、`workbench_api.py`、`workbench_memory.py`、`mcp_server.py`、`permissions.py`、`links.py`、`node/`、`merge_verify.py`、`private_verify.py`、`llm.py`、各 Dockerfile。

## 6. Runner 改动

### 6.1 `hello` 与查询

- 按 4.1 发第二次 `hello`。
- `Supervisor.execute` 里，`model` 在 `self.features` 中时，在取工具清单之后用 `self.client.post(beat.prefix + "model", {"fencing_token": beat.token})` 查询。遇到连接错误或 5xx 时隔 1 秒重试，最多共 3 次。
- 3 次都失败，或得到其他错误：运行以 `driver_unavailable` 失败，说明为「Could not confirm the model for this run」，不启动 Driver。
- 返回 `{"model": null}` 时一切照旧。

### 6.2 `Client` 增加流式请求

`Client` 增加 `stream(path, body, headers)`：`body` 是字节，`headers` 是额外的请求头；它加上设备令牌和（有环境变量时）Basic 网关的头，向 `/api/runner/v1/` 加 `path` 发 POST，读超时 300 秒，不跟随重定向。返回 `(状态码, Content-Type, 可迭代的字节块)`；服务端返回 4xx、5xx 时不抛异常，同样返回这三样；连不上时抛 `RemoteError(0, "connection_error")`。

它和 `post` 一样可以注入：构造 `Client` 时多接受一个 `stream_transport`，测试用它把请求交给后端的测试客户端。

### 6.3 本机中转口

新文件 `runner/polylogue_runner/model_relay.py`，只用标准库。

- 每次借用模型的运行启动一个，听 `127.0.0.1` 的随机端口；运行结束（无论怎样结束）时关掉。
- 口令：`secrets.token_urlsafe(32)`，每次运行新生成。请求的 `Authorization` 不是 `Bearer <口令>` 时返回 401。
- 只处理 `POST /v1/responses`。其他路径和方法返回 404。
- 处理方式：把请求体解析成 JSON 对象，删掉 `client_metadata`，重新编码，用 `Client.stream` 发给 `agent-runs/<运行 id>/model/responses`，额外的请求头只有 `X-Polylogue-Fencing` 和 `Content-Type`。**Codex 的请求头一个都不转发。**请求体不过 `sink.clean`。
- 回给 Codex：

| 服务端 | 回给 Codex |
| --- | --- |
| 200 | 200，`Content-Type` 照抄，响应体边读边转，用分块传输（实测 5） |
| 429 | 429，响应体照抄 |
| 其他 4xx | **400**，响应体照抄（实测 6：400 只请求一次） |
| 5xx | 502，响应体照抄 |
| 连不上 | 502，`{"error": {"code": "model_network", "message": "Could not reach the Polylogue server"}}` |
| 请求体不是 JSON 对象 | 400，`{"error": {"code": "invalid_request", "message": "Expected a JSON object"}}` |

### 6.4 Codex Driver

`RunSpec` 增加 `model_relay: dict | None = None`，内容为 `{"base_url": "http://127.0.0.1:<端口>/v1", "key": "<口令>"}`。不为空时：

- 启动命令在 `app-server` 之前加五组参数。下面每个 `-c` 后面的整段是参数列表里的一个元素，双引号是元素内容的一部分（探针就是这样传给 `Popen` 的，见 `drive_provider.py`）：

```text
codex -c model_provider="polylogue"
      -c model_providers.polylogue.name="Polylogue"
      -c model_providers.polylogue.base_url="http://127.0.0.1:<端口>/v1"
      -c model_providers.polylogue.env_key="PLG_MODEL_RELAY_KEY"
      -c model_providers.polylogue.wire_api="responses"
      app-server
```

- 子进程的环境变量在 `environment()` 的结果上加 `PLG_MODEL_RELAY_KEY=<口令>`，并在 `NO_PROXY` 和 `no_proxy` 后面追加 `127.0.0.1,localhost`（本机有系统代理时 Codex 否则会把本机请求发给代理）。`launch` 增加一个可选的环境变量参数来做这件事。
- `thread/start` 的 `model` 用任务里的 `model`（现在的写法不变）。

`model_relay` 为空时，传给 `launch` 的命令和环境变量与现在完全相同。

### 6.5 mock Driver

增加一种步骤 `{"model": "要发的文字"}`：

- `spec.model_relay` 不为空时，向中转口 `POST /v1/responses`（带口令），请求体为 `{"model": spec.model, "input": "<文字>", "stream": false, "store": true, "client_metadata": {"probe": "x"}}`。
- 状态码 200：读完响应，把 `response.output_item.done` 事件里 `output_text` 的文字作为一条 `agent_message` 发出。
- 状态码不是 200：运行失败，说明是「状态码加响应体原文」，错误码用 `drivers/codex.py` 的 `failure()` 来定（这样预算用尽会归成 `usage_limit`）。
- `spec.model_relay` 为空时这一步以 `driver_failed` 失败。

请求体里故意带 `stream: false`、`store: true`、`client_metadata`，测试用它们确认中转口和转发口各自做了该做的清理。

### 6.6 协议夹具

新增 `hello_request_model.json`、`hello_response_model.json`、`model_request.json`、`model_response.json`。现有夹具不改。

## 7. 前端改动

- `types.ts`：`RunnerAgentInput` 加 `borrow_model_id?: string | null`；`RunnerAgent` 加 `borrow_model`；`AgentRun` 加 `borrowed_model`。
- `RunnerAgents.tsx`：表单里「模型」一栏分两种来源。「本机 Codex 登录」是现在的输入框；「借用房间里的模型」是一个下拉，选项来自房间快照里的模型列表（`Workbench.tsx` 里的 `s.agents`，它只含已加进房间的模型，标识在 `agent_id` 上），去掉 `provider_id` 为 `anthropic` 的，要由 `Workbench.tsx` 传进来。每一项显示「模型名称 · 主人」。保存失败时显示服务端的错误。
- Runner Agent 的列表行和运行卡片：借用时显示「模型：<名称>（借用 <主人>）」。
- `runnerMock.ts`：模拟数据里加一个借用了模型的 Runner Agent 和一条对应的运行。

用量和花费不新增界面，现有的账单页会按模型主人和触发者显示。

## 8. 任务

一个任务一个提交。

| 任务 | 内容 |
| --- | --- |
| T1 | 后端：`hello` 的 `features`、4.2 的检查、Runner Agent 的 `borrow_model_id`、运行的快照与入队检查、领取时的复查、4.5 的接口、视图 |
| T2 | 后端：4.6 的转发口，含本地测试模式和记账；`deploy/Caddyfile` |
| T3 | Runner：第二次 `hello`、查询、`Client.stream`、本机中转口、Codex Driver 的启动参数与环境变量、mock 的新步骤、协议夹具 |
| T4 | 端到端测试（见下） |
| T5 | 前端 |
| T6 | 文档：Runner 用法（含「借用时你的提示词和代码会发给模型主人的服务商」）、更新日志、`handoff.md` 第 0 节 |

**T2 的测试**：

- 支架用 `fake = False` 的子类（先例在 `test_workbench.py` 里），上游用替换访问函数的办法模拟，模型用支架里能估价的写法或直接断言 `cost_cny` 为 `None`。
- 4.6 检查表的每一行直接调设备接口来测：注册设备、建借用的 Runner Agent、发起运行、`claim`，然后带着租约请求转发口。
- 「Runner 断开后继续读完并记账」「总量超限」直接调 5 里说的那个不依赖框架的函数来测，不经测试客户端（它等响应结束才返回，测不出断开）。

**T3 的测试**：`model_relay` 为空和不为空两种情况下传给 `launch` 的命令和环境变量，放在 `runner/tests/test_codex.py`，替换 `launch` 来断言。

**T4**：沿用 `test_runner_handoff.py` 的支架（真实的后端应用、真实的 `Supervisor`、mock Driver；`transport` 用那个文件里会抛 `RemoteError` 的写法，`stream_transport` 照样接到测试客户端），后端用 `fake = False`，上游用替换访问函数模拟。每一项是独立的运行：

| # | 场景 | 断言 |
| --- | --- | --- |
| 1 | 乙借用甲共享的模型，mock 步骤发一次模型请求 | 运行成功；上游收到的请求头只有四个；请求体的 `model` 是甲的模型 ID，`store` 为 `false`，`stream` 为 `true`，没有 `client_metadata`；`wb_usage` 多一条，主人是甲、调用者是乙、`run_id` 对得上 |
| 2 | 运行入队后、Runner 领取前，甲取消共享 | 运行失败，说明里有 `model_revoked`；上游没有收到请求；没有新的用量记录 |
| 3 | 运行入队后、Runner 领取前，把房间预算改成已用完 | 运行以 `usage_limit` 失败，说明里有 `budget_exhausted` |
| 4 | 设备的 `features` 里没有 `model` | 保存借用的 Runner Agent 得到 400 `runner_outdated`；已排队的借用运行被这样的设备领取时以 `runner_outdated` 失败 |

## 9. 验收标准

| # | 标准 |
| --- | --- |
| C1 | 现有四套测试全部通过。已有测试的断言只允许改一处：`features` 的期望值加上 `"model"` |
| C2 | 4.2 的三行、4.4 的两行都有测试，顺序与表一致 |
| C3 | 4.6 检查表的每一行都有测试；被这些检查拒绝的请求不加次数、不写用量 |
| C4 | 上游只收到四个请求头；请求体只有白名单里的键加 `model`、`store`、`stream`；七种内置工具被去掉，其他工具保留 |
| C5 | 上游各类响应按 4.6 的表映射；事件流里出现的密钥被隐藏，`base_url` 不被改动 |
| C6 | 用量按 4.6 提取和记录；Runner 断开后仍读完并写一条；上游不是 200 时不写 |
| C7 | 第 401 次请求得到 402 `run_limit`；上游失败的请求也计入次数 |
| C8 | 不借用时，Runner 传给 `launch` 的命令、环境变量和设备协议与第一批合并后相同；旧 Runner（不发 `features`）连新服务端照常工作 |
| C9 | 真实 Codex 加本地测试模式的后端：借用模型的运行成功，最终消息是「（本地测试）借用模型的回复」。本机登录令牌、安装标识没有出现在服务端收到的请求头和请求体的顶层键里（审查方实测） |
| C10 | 真实 Codex 加真实上游：两个成员，乙借用甲的模型完成一次改代码的运行，账单页显示这笔花费记在甲名下（审查方实测，需要负责人配合，见第 11 节） |
| C11 | 浏览器里能给 Runner Agent 选借用的模型、看到运行卡片上的借用标注（审查方实测） |
| C12 | 第 5 节列出的文件没有被改动 |

## 10. 请实现方在报告里回答的问题

1. 转发口在访问上游和解析请求体期间是否持有数据库事务？怎么保证的？
2. Runner 中途断开后，读上游的线程在哪三种情况下结束？各自写不写用量？
3. 同一运行两个请求同时到达时，`_model_requests` 会不会少算？
4. 读上游的线程抛出意外异常时，上游连接会不会泄漏？响应怎么结束？
5. 中转口在运行失败、被取消、Runner 被杀掉三种情况下各自怎么关？端口会不会残留？
6. 日志里有没有任何地方会写出请求体、响应体、密钥或口令？
7. 借用的模型在运行排队期间被删除，领取和运行时各发生什么？

## 11. 风险与需要负责人确认的事

### 风险

| # | 风险 | 处理 |
| --- | --- | --- |
| S1 | 上游不接受 Codex 的请求。请求里有 `namespace` 类型的工具和本机 Codex 登录带来的应用连接器，非 OpenAI 的服务商可能拒绝 | 本批不改写工具（除去掉内置收费工具）。失败时把上游的说明带给成员。C10 用真实上游验证；不通的话另议 |
| S2 | 估不出价的模型，两层额度管不住。范围不小：自定义兼容地址、智谱、Kimi、分段计价的官方模型、APIKEY.FAN 开了长上下文计价的分组 | 每次运行 400 次请求的上限（见确认事项 5） |
| S3 | 额度是请求前检查、请求后记账，一次大请求或几个同时进行的请求可以超出额度 | 与现有的模型调用同类，不处理 |
| S4 | 乙的提示词、代码和本机路径会经服务端发给甲的服务商 | 这是借用的本意。服务端不保存正文。写进用法文档 |
| S5 | Codex 在长对话里可能请求远程压缩接口，中转口会回 404 | 没能实测。C10 时留意，出现再处理 |
| S6 | Agent 可以直接调用本机中转口多发请求 | D8 加现有额度加运行时限 |
| S7 | `input` 里可以引用主人在服务商账号里存的文件（需要知道文件 ID） | 文件 ID 猜不出来，本批不过滤 `input` |
| S8 | 去掉内置工具后，借用的模型不能用服务商的联网搜索 | 接受。Codex 本机的 shell 和文件工具不受影响 |
| S9 | 只测过 Codex 0.144.5。它对各状态码的重试次数是实测值，换版本可能变 | 契约不依赖重试次数，只依赖「400 会失败并带上说明」 |

### 需要负责人确认

每条的建议都是「同意」。

1. **路线**：Codex 连 Runner 在本机开的中转口，Runner 用设备令牌加运行租约转给服务端，服务端用模型主人的密钥转给服务商。不签发新令牌。
2. **只支持说 Responses 协议的上游**，不做协议翻译。Anthropic 的模型选不了；其他的选得了，不通时运行失败并说明。
3. **授权沿用现有规则**：模型已加进这个房间并启用、设为共享、房间允许调用共享模型，就能被房间里的人借用；主人自己也可以这样用自己的模型。不做按人授权，不做每次运行前审批。
4. **花费记在模型主人名下**，借用方记为触发者；限额沿用房间预算和模型月度额度，借用方个人没有限额。
5. **估不出价的模型也允许借用**，只靠「每次运行 400 次请求」兜底。另一个选择是禁止借用估不出价的模型，但那样自定义兼容地址、智谱、Kimi 和不少 APIKEY.FAN 分组都借不了。
6. **每次运行 400 次模型请求的上限**。一次普通的改代码运行大约几十次。
7. **借用时不带服务商内置的收费工具**（联网搜索、代码解释器、图像生成等），请求只放行白名单里的参数。
8. **验收 C10 需要你配合**：在本机后端里加一个上游支持 Responses 协议的模型（建议 OpenAI 官方或 APIKEY.FAN），密钥由你自己在界面里填，我不接触密钥。没有这样的模型时，C10 记为未验证。
