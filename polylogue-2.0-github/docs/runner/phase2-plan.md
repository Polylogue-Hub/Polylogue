# Runner · 第二阶段实施方案：Git 权威流程与交接

> 规划与验收：Fable（审查会话）　实现：GPT Astra 6.2
> 状态：待实现　日期：2026-12-07（当天按负责人的新大纲重写，取代同名的旧版）

## 0. 交接上下文

| 项 | 内容 |
| --- | --- |
| 基线 | `feat/runner-phase1` @ `e8c7d9b` |
| 工作分支 | `feat/runner-phase2`，从 `feat/runner-phase1` 切出 |
| 前置阅读 | [roadmap.md](roadmap.md)（方向和范围）、[handoff-astra-phase2.md](handoff-astra-phase2.md)（环境与规则）、[phase1-plan.md](phase1-plan.md)（协议与术语） |
| 测试仓库 | 仓库根目录下的 `testbed/`（未入库，见第 8 节） |
| 验收标准 | 第 10 节 |

## 1. 目标与非目标

**目标**：一个成员的 Agent 做完的工作，另一个成员的 Agent 能在自己的电脑上接着做。

```text
电脑 A：拉取基准 → 执行 → 写交接文档 → 提交 → 推送任务分支 → 界面给出拉取命令
电脑 B：拉取任务分支 → 读交接文档 → 执行 → 写交接文档 → 提交 → 推送到同一条分支
GitHub：成员对这条分支开 PR，验证和合并都在 GitHub 上做
```

第一阶段结束时，结果停在成员本机的分支上，别人拿不到。

**原则**：GitHub 已有的功能不重做。Polylogue 只记录「哪次运行对应哪条分支、哪个提交」，并给出拉取命令和开 PR 的链接。

**非目标**：

| 不做 | 说明 |
| --- | --- |
| 接入 Polylogue 自己的合并验证（`merge_verify.py`、`wb_worktrees`） | 验证和合并交给 GitHub。这些代码本阶段不改、不接 |
| 调用 GitHub API、保存 GitHub 令牌、同步 PR 状态 | 只生成一个开 PR 的网页链接 |
| 角色、@Agent 触发、规划与检测的固定流程 | 阶段 3。本阶段只提供「接着某次运行继续做」这一个机制 |
| 借用别人的 Model、共享记忆 | 阶段 4 |
| 自动把任务派给别的成员的 Runner | 不做。B 接手是 B 自己在界面上点的 |
| 本机和远端任务分支的自动清理 | 不做。PR 合并后由成员在 GitHub 上删分支 |

## 2. 现状与约束

1. **Runner 的 git 调用**统一经 `workspace.git()`：禁用钩子、关闭签名、`GIT_TERMINAL_PROMPT=0`、清掉继承的 `GIT_*` 环境变量、120 秒超时。
2. **基准解析顺序**（第一阶段）：先本地 `refs/heads/<base>`，再 `refs/remotes/origin/<base>`，不联网。
3. **任务分支名**由服务端生成：`polylogue/arun/<运行 id 的后 8 位>`。本机已有同名分支时 Runner 报 `branch_exists`。
4. **线上模型是严格的**（`runner_models.py`，`extra="forbid"`）。新版 Runner 多发一个字段，旧服务端就返回 400。
5. **只读模式的运行**（`mode: read_only`）不产生提交。
6. **事件和结果里的路径与令牌脱敏**在 `protocol.py`。交接文档会被推到远端，它的内容要过同样的清洗。

## 3. 关键设计决定

| # | 决定 | 理由 |
| --- | --- | --- |
| D1 | 一个任务一条分支。接手的运行不新建分支，在同一条分支上继续提交 | 一个任务对应一个 PR；每次接手都换分支的话，PR 要重开 |
| D2 | 推送永远不强制。远端分支比本机新时推送失败，运行判为失败，本机分支保留 | 不覆盖别人的工作 |
| D3 | 推送只用成员机器上已有的 git 凭据；Runner 不读取、不保存、不上报凭据 | 负责人已定 |
| D4 | 交接文档由 Runner 按固定模板写入 `handoff/<任务号>/NN.md` | 负责人要求放在显眼的专用文件夹。由 Runner 写而不是让 Agent 写：格式稳定，不依赖模型是否照做 |
| D9 | 交接文档与代码隔离：只写在 `handoff/` 下；单独一个提交，不和代码改动混在一起；代码不引用它 | 负责人要求：开发完成后能把日志和代码分开，便于公开发布 |
| D5 | 基准和接手的起点都以远端为准，准备阶段先拉取 | 权威仓库是远端 |
| D6 | 新能力通过 `hello` 响应里的 `features` 协商，协议版本号仍为 1 | 见约束 4 |
| D7 | 接手时核对工作区的远端与上一次运行的远端是同一个仓库 | 防止在错误的仓库里接手 |
| D8 | 开 PR 的链接由服务端从远端标识拼出，只对 `github.com` 生成 | 不调 API，不存令牌 |

「任务号」是任务链上第一次运行的 id 后 8 位，也就是分支名 `polylogue/arun/<任务号>` 的最后一段。

## 4. 协议变更（v1 增量）

所有新增字段都是可选的。

### 4.1 能力协商

`hello` 响应增加 `features: ["publish"]`。Runner 只有看到 `publish` 才发送本节的新字段、才执行拉取、写交接文档和推送；否则按第一阶段的行为运行。

### 4.2 工作区自报远端

`hello` 请求里每个工作区增加 `remote`：

```json
{"id": "ws_3f9a2c11b0d4", "name": "Polylogue", "default_branch": "main",
 "remote": {"name": "origin", "id": "github.com/polylogue-hub/polylogue"}}
```

- 没有名为 `origin` 的远端时 `remote` 为 `null`。
- `name` 必须匹配 `^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$`（验收后补充）。它会出现在给成员复制的命令里，不能是任意文本。
- `id` 的算法只在 Runner 里实现：
  - 网络地址：取主机和路径，去掉协议、用户信息、端口、末尾的 `.git` 和 `/`，全部小写。`https://github.com/Polylogue-Hub/Polylogue.git` 和 `git@github.com:Polylogue-Hub/Polylogue.git` 都得到 `github.com/polylogue-hub/polylogue`。
  - 本地路径或 `file://`：`"local:" + sha256(规范化后的绝对路径)[:12]`。路径本身不上报。Windows 上先转小写、统一成正斜杠再哈希。

### 4.3 下发：接着某次运行继续做

`POST /api/sessions/{rid}/agent-runs` 的请求体增加 `continue_from`（上一次运行的 id）。带它时：

- 上一次运行必须在同一个房间，状态为 `succeeded`，且 `result.pushed` 为真。否则 `400 continue_unavailable`。
- 所选工作区的 `remote.id` 必须等于上一次运行记录的 `remote_id`。否则 `400 workspace_remote_mismatch`。
- 新运行的 `work_branch` 沿用上一次的；`base_ref` 被忽略；`mode` 必须是 `workspace_write`。
- 新运行记录 `continue_from` 和 `task_id`（任务链第一次运行的 id；第一次运行的 `task_id` 是它自己）。

### 4.4 claim 下发的指令

```json
{"agent_run": {"…": "…",
  "publish": {"remote": "origin", "continue": false},
  "handoff": {"dir": "handoff/3f9a2c11", "author": "张三"}}}
```

- 工作区有 `remote` 且 `mode` 为 `workspace_write` 时才带这两项。否则不带，运行按第一阶段的方式结束。
- `publish.continue`：是否为接手的运行。
- `handoff.author`：发起人在该房间里显示的名称，写进交接文档。

### 4.5 结果字段

`result` 增加：

```json
{"pushed": true, "remote": "origin", "handoff_path": "handoff/3f9a2c11/02.md"}
```

`remote` 的格式同 4.2 的 `name`；`handoff_path` 必须匹配 `^handoff/[0-9a-f]{8}/[0-9]{2,}\.md$`（验收后补充）。

`pushed`：任务分支已在远端，且远端的值等于 `head_sha`。

### 4.6 新错误码

| code | 含义 | 判定方 |
| --- | --- | --- |
| `remote_unavailable` | 拉取失败：网络、凭据、远端没有这条分支 | Runner |
| `push_failed` | 推送失败，包括远端分支比本机新 | Runner |
| `continue_unavailable` | 上一次运行不能被接手（下发时的 400） | 服务端 |
| `workspace_remote_mismatch` | 工作区的远端与上一次运行不是同一个仓库（下发时的 400） | 服务端 |

### 4.7 运行记录与返回给界面的字段

`wb_agent_runs` 增加：`remote_id`（下发时从工作区抄入）、`task_id`、`continue_from`。

运行对象返回给界面时，在 `result.pushed` 为真的情况下附带：

```json
{"handoff": {
  "path": "handoff/3f9a2c11/02.md",
  "pull_command": "git fetch origin polylogue/arun/3f9a2c11\ngit switch polylogue/arun/3f9a2c11\ngit merge --ff-only FETCH_HEAD",
  "compare_url": "https://github.com/polylogue-hub/polylogue/compare/main...polylogue/arun/3f9a2c11?expand=1"}}
```

`pull_command` 是三行，每行一条命令（验收后修改）：Windows 自带的 PowerShell 5.1 不支持 `&&`。最后一行只做快进：本机没有这条分支、或有一份旧的，都能到达远端最新提交；本机分支上有自己的提交时它会停下，不改动任何东西。命令里的远端名用服务端下发时记录的值，不用 Runner 回报的 `result.remote`。

`compare_url` 只在 `remote_id` 以 `github.com/` 开头时给出，其中的基准分支是任务链第一次运行的 `base_ref`。其余情况为 `null`。

## 5. Runner 改动

### 5.1 准备阶段（`workspace.prepare`）

带 `publish` 时，按 `publish.continue` 分两种：

**新任务**（`continue` 为假）：

1. `git fetch --no-tags <remote> +refs/heads/<base>:refs/remotes/<remote>/<base>`。失败：`remote_unavailable`。
2. 基准取 `refs/remotes/<remote>/<base>`，不看本地分支。
3. 本机已有同名任务分支：`branch_exists`（与第一阶段相同）。

**接手**（`continue` 为真）：

1. 用同样的方式拉取 `<work_branch>`。失败：`remote_unavailable`。
2. 起点是 `refs/remotes/<remote>/<work_branch>`。`run.started` 里的 `base_sha` 就是它。
3. 本机没有这条分支：从起点创建。
4. 本机已有这条分支：它是起点的祖先（或与之相同）时，把它移到起点。否则说明本机有没推上去的提交（上一次接手失败留下的半成品，或成员自己的提交）：把它改名为 `polylogue/arun/<任务号>-local-<时间戳>` 保留，再从起点创建任务分支，并发一条 `warning` 事件写明旧提交保存在哪条分支。分支正被成员自己的检出占用时报 `branch_exists`。（2026-12-07 验收后修订，见 [review-phase2.md](review-phase2.md) 的 R2。）

不带 `publish` 时保持第一阶段的行为。

### 5.2 交接文档

条件：带 `handoff`，且 Driver 结果为成功。

顺序（D9）：先按第一阶段的方式把 Agent 的改动提交（没有改动就没有这个提交）；再写交接文档，单独提交，提交说明为 `polylogue: handoff <任务号>/NN`。这个提交只包含 `handoff/` 下的那一个文件。如果 Agent 自己改了 `handoff/` 下的文件，这些改动归入交接提交，不进代码提交。`result` 的统计覆盖两个提交。

- 路径：`<handoff.dir>/NN.md`。`NN` 是该目录下已有的最大编号加一，两位数，从 `01` 开始。
- 接手的运行开始前，Runner 在提示词前面加一句：先阅读 `<handoff.dir>/` 下的交接文档，最新的是哪一份。目录不存在或为空时不加。
- 模板：

  ````markdown
  # 交接 02 · <提示词首行，最多 60 字>

  | 项 | 值 |
  | --- | --- |
  | 任务分支 | `polylogue/arun/3f9a2c11` |
  | 运行 | `arun_…` |
  | 发起人 | 张三 |
  | Agent | codex · gpt-5.6-luna |
  | 起点提交 | `<base_sha 前 12 位>` |
  | 时间 | 2026-12-07T10:00:00+00:00 |

  ## 任务

  <提示词原文>

  ## 结果

  <Agent 的最终回复>

  ## 改动的文件

  - `README.md`（修改）

  ## 接手

  ```bash
  git fetch origin polylogue/arun/3f9a2c11
  git switch polylogue/arun/3f9a2c11
  git merge --ff-only FETCH_HEAD
  ```
  ````

- 「改动的文件」取自代码提交相对起点的差异，不含 `handoff/`。没有代码改动时写「无」。
- 提示词和最终回复写入前要过 `protocol.py` 现有的路径与令牌清洗。文档里不出现本机路径、Runner 名、设备名。
- 统一用 LF 换行、UTF-8 编码。
- 写入前确认 `handoff` 和 `handoff/<任务号>` 是工作树内的真实目录，不是符号链接、目录联接或文件；否则报 `workspace_invalid`，不写（验收后补充）。Runner 在 Agent 的沙箱之外写这份文档，不能让工作树里的链接把它引到别处。

写了交接文档就一定有改动，所以带 `handoff` 的成功运行不会出现 `no_changes`。纯规划类的任务（Agent 只给方案、不改代码）也因此能把方案交给下一个人。

### 5.3 推送（`finalize` 之后、`complete` 之前）

条件：带 `publish`，Driver 结果为成功。

1. `git push <remote> refs/heads/<work_branch>:refs/heads/<work_branch>`。只推这一条引用，不加 `--force`，不加 `--tags`。
2. 网络类失败最多重试 2 次，间隔 2 秒和 5 秒。远端明确拒绝（非快进、钩子拒绝、无权限）不重试。
3. 仍失败：运行状态 `failed`，错误码 `push_failed`，`result` 照常上报且 `pushed: false`。本机分支和提交保留。
4. 成功后 `git ls-remote <remote> refs/heads/<work_branch>` 核对远端的值等于 `head_sha`，一致才把 `pushed` 置真。

取消和 Driver 失败的运行不写交接文档、不推送。

推送期间心跳线程保持运行，租约不能在推送中过期。

### 5.4 凭据与交互

- 不新增任何凭据配置项。推送走成员机器上 git 自己的凭据助手或 SSH 代理。
- 所有联网的 git 命令额外设置 `GCM_INTERACTIVE=Never`，并保持 `GIT_TERMINAL_PROMPT=0`：没有可用凭据时立即失败，不弹窗、不挂起。
- 钩子保持禁用，包括成员自己配置的 `pre-push`。在 `runner/README.md` 里写明。
- git 的错误输出进入事件或 `error.message` 之前，除了现有的清洗，还要抹掉地址里的用户信息部分（`https://user:token@host/…` 里 `@` 之前的内容）。
- `doctor` 增加一项：对每个有远端的工作区跑 `git ls-remote --heads <remote>`，报告能否连通。

## 6. 后端改动

| 文件 | 改动 |
| --- | --- |
| `runner_models.py` | 第 4 节的可选字段和错误码 |
| `runner_api.py` | `hello` 返回 `features`，保存工作区的 `remote`；`create_run` 处理 `continue_from`，生成 `publish` 和 `handoff`；运行对象附带 4.7 的 `handoff` 块 |
| `runner_service.py` | 新运行记录的 `remote_id`、`task_id`、`continue_from`；拼 `pull_command` 和 `compare_url` 的函数 |

不改 `workbench_api.py`、`workbench_state.py`、`merge_verify.py`、各个 Dockerfile。

`compare_url` 里的分支名按 URL 路径规则转义（`/` 保留）。

## 7. 前端改动

| 位置 | 改动 |
| --- | --- |
| `api/types.ts` | `AgentRun` 的 `task_id`、`continue_from`、`handoff`，`result` 的三个新字段；`Runner.workspaces[].remote` |
| `AgentRunPanel.tsx` | 结果卡片：已推送时显示交接文档路径、拉取命令（带复制按钮）、「在 GitHub 上开 PR」链接（有 `compare_url` 时）、「接手」按钮；未推送时显示原因。「接手」打开下发表单并带上 `continue_from`，工作区下拉只列出远端一致的。同一任务的多次运行按 `task_id` 归在一起显示 |
| `runnerMock.ts` | 补上新字段，保持 `VITE_MOCK=1` 下可用 |

## 8. 测试仓库

仓库根目录下的 `testbed/`，由 `testbed/make_testbed.py` 生成，已加进本机的 `.git/info/exclude`，不入库。

| 目录 | 作用 |
| --- | --- |
| `origin.git/` | 裸仓库，充当权威远端 |
| `member-a/` | `origin` 的克隆，电脑 A 的工作区 |
| `member-b/` | 第二个克隆，电脑 B 的工作区；也用来在 A 不知情的情况下推进 `main` |

| 命令 | 作用 |
| --- | --- |
| `python make_testbed.py build --force` | 从头重建。初始提交恒为 `af36d86` |
| `python make_testbed.py advance` | member-b 向 `main` 推一个不冲突的提交 |
| `python make_testbed.py conflict` | member-b 向 `main` 推一个改写 `README.md` 末行的提交 |
| `python make_testbed.py status` | 打印三个仓库的分支与提交 |

自动化测试不要依赖这个目录。测试里用临时目录按同样的结构现建，可以把 `make_testbed.py` 的构建逻辑搬进 `runner/tests/` 复用。

在一台电脑上模拟两台：两个 Runner 各用一个配置目录（`Config(home=…)`），分别注册到两个账号，工作区分别是 `member-a` 和 `member-b`。

## 9. 任务清单

每个任务一个提交。开始前确认基线全绿（命令见 `handoff.md` 第 6 节）。

| # | 任务 | 完成标准 |
| --- | --- | --- |
| T1 | 远端标识规范化（Runner），带一组夹具：HTTPS、SSH 简写、`ssh://`、带端口、带用户信息、带 `.git`、大小写、本地路径、`file://` | 夹具全部通过；本地路径不出现在结果里 |
| T2 | 协议增量：两边的模型、`features` 协商、`runner/tests/fixtures/protocol/` | 旧夹具仍被接受；新夹具两边通过 |
| T3 | Runner 准备阶段：新任务拉取基准；接手拉取任务分支并处理本机已有分支的两种情况 | 5.1 的每个分支各有测试，用临时目录里的真实远端 |
| T4 | Runner 写交接文档并单独提交，接手时在提示词前加阅读提示 | 模板各字段、编号递增、清洗、LF 换行各有测试；交接提交只含 `handoff/` 下的文件，代码提交不含 |
| T5 | Runner 推送、重试、核对、错误输出清洗、`doctor` 检查 | 远端出现且只出现该分支；`pre-receive` 钩子拒绝时得到 `push_failed` 且不重试，本机分支保留 |
| T6 | 服务端：`continue_from` 的检查、`publish` 和 `handoff` 指令、运行记录的新字段、`pull_command` 与 `compare_url` | 4.3 的每条规则各有接口测试 |
| T7 | 端到端测试 `backend/tests/test_runner_handoff.py`：临时目录里一个裸远端加两个克隆，两个真实 `Supervisor` 加 `mock` Driver，走完 A 运行、B 接手、A 再接手 | 第 10 节 B2–B7 自动化 |
| T8 | 前端（第 7 节） | `typecheck` 与 `build` 通过；`VITE_MOCK=1` 下可用 |
| T9 | 文档：`runner/README.md`（推送需要的权限、钩子被跳过、交接文件夹、公开发布前怎样去掉 `handoff/`）、`CHANGELOG.md`、`handoff.md` 更新到当前状态 | 文档与实现一致 |

## 10. 阶段验收标准

| # | 标准 | 验证方式 |
| --- | --- | --- |
| B1 | 全部自动化测试通过，第一阶段的测试数量不减少且不改断言 | 后端 `pytest`、Runner 与节点的 `unittest`、前端 `typecheck` 与 `build` |
| B2 | 基准以远端为准：远端 `main` 推进后，A 本地的 `main` 落后，新运行的 `base_sha` 仍等于远端最新值 | 端到端测试 |
| B3 | 推送：运行成功后，远端 `refs/heads/polylogue/arun/<任务号>` 等于 `head_sha`；远端其他引用不变；A 的主检出不变 | 端到端测试 |
| B4 | 交接文档：分支上有 `handoff/<任务号>/01.md`，内容符合模板，不含本机路径和令牌；它在单独的提交里，代码提交不碰 `handoff/`；运行对象带 `pull_command` | 端到端测试 |
| B5 | 接手：B 的工作区此前没有这条分支，接手后 `base_sha` 等于 A 的 `head_sha`，提示词里有阅读提示，B 推送后远端分支等于 B 的 `head_sha` 且包含 A 的提交，目录里多出 `02.md` | 端到端测试 |
| B6 | 来回：A 再接手 B 的结果，本机旧分支被移到远端最新值，产生 `03.md` | 端到端测试 |
| B7 | 不覆盖：远端分支比本机新时推送得到 `failed(push_failed)`，远端不变，本机提交保留；本机有未推送提交时接手，这些提交被改名保留，运行从远端最新值开始（验收后修改，见 5.1） | 端到端测试 |
| B8 | 接手的限制：上一次运行未推送、不在同一房间、工作区远端不一致，分别得到对应的 400 | 接口测试 |
| B9 | 兼容：不带新字段的旧 Runner 请求照常工作，运行按第一阶段的方式结束；新 Runner 面对没有 `features` 的服务端时不发新字段、不拉取、不推送 | 接口测试加 Runner 单元测试 |
| B10 | 安全：推送命令只含一条引用、不带强制；联网命令不会等待交互输入；事件、错误信息、交接文档里没有令牌、凭据、本机路径 | 单元测试加代码审查 |
| B11 | 真实链路：用 `testbed/`、两个 Runner 和真实 Codex，A 改一处、B 接着改一处，远端分支上有两次提交和两份交接文档 | 审查方实测 |
| B12 | 没有改动 `merge_verify.py`、`workbench_api.py`、`links.py`、`private_verify.py`、`node/` | `git diff --stat` |

向真实 GitHub 仓库推送并开一次 PR 不列入必过项：它依赖外部账号和网络。负责人愿意时拿一个临时仓库做一次，同时确认 `compare_url` 能打开，结果记进 `handoff.md`。

## 11. 风险与已确认事项

| # | 风险 | 对策 |
| --- | --- | --- |
| S1 | 成员机器上没有可用的推送凭据，或凭据助手要弹窗 | 5.4 的环境变量让命令立即失败并报 `push_failed`；`doctor` 提前发现 |
| S2 | 两个人同时接手同一次运行 | 先推的成功，后推的因非快进得到 `push_failed`，本机提交保留。不做加锁 |
| S3 | 远端有分支保护，拒绝 `polylogue/arun/*` 的推送 | 报 `push_failed` 并带上远端返回的原因；`README` 写明需要的权限 |
| S4 | 提示词或 Agent 回复里有不该公开的内容，被写进交接文档推到远端 | 过现有清洗；`README` 写明交接文档会进仓库 |

负责人已确认的三点（2026-12-07）：

1. **交接文档随 PR 合进 `main`**，作为任务记录保留。附带要求：开发完成后要能把这些日志和代码分开，便于公开发布。做法见 D9 和下面的「公开发布」。
2. **文档里的发起人写房间里显示的名称。**
3. **跳过成员的 `pre-push` 钩子。**

**公开发布时去掉日志**（写进 `runner/README.md`，本阶段不做成命令）：

- 只发布当前内容：在仓库的 `.gitattributes` 里加一行 `handoff/ export-ignore`，用 `git archive` 导出的包就不含它。这一行由成员自己加，Runner 不改 `.gitattributes`。
- 连历史一起去掉：`git filter-repo --path handoff --invert-paths`。因为交接提交只含 `handoff/` 下的文件，过滤后这些提交整个消失，代码提交原样保留。

## 12. 为后续阶段预留

| 预留 | 用途 |
| --- | --- |
| `continue_from` 与 `task_id` | 阶段 3 的「规划 → 执行 → 检测 → 返工」就是在同一条任务链上接手，只是每一步多一个角色说明 |
| `handoff/<任务号>/` | 阶段 4 的共享记忆可以把交接文档的摘要收进去，或直接引用路径 |
| `features` 协商 | 之后每加一项 Runner 能力都走这里 |
