# Polylogue Runner

Runner 在成员自己的电脑上领取房间任务，通过本地 Codex CLI 在独立的 Git worktree 中执行。需要 Python 3.11+、Git 和已登录且可使用所选沙箱的 Codex CLI。Runner 自身仅使用 Python 标准库。

## 首次连接

1. 在 Polylogue 的「设置 → 我的 Runner」中创建设备，保存一次性显示的令牌。
2. 打开终端，进入 `polylogue-2.0-github/runner`，执行以下命令。登录提示出现时粘贴令牌。工作区路径指向已有提交的 Git 仓库。

```powershell
python -m polylogue_runner login --server https://polylogue.example.com
python -m polylogue_runner workspace add "D:\projects\demo" --name demo
python -m polylogue_runner doctor
python -m polylogue_runner run
```

3. 在已开始协作的房间打开右侧「运行」。选择在线设备、工作区和 Driver，输入任务。设备需保持运行。工作区有 `origin` 远端时，基准分支取远端的最新提交；没有远端时，基准分支应已存在于本地。
4. 打开运行记录查看状态、实时消息和命令、最终提交及 diff。任务分支名显示在结果卡中。可用 `git show <head_sha>` 或 `git diff <base_sha> <head_sha>` 在注册的仓库中复核。

远程连接使用 HTTPS。本地测试可执行 `login --server http://127.0.0.1:8000 --local-http`。网关启用 Basic 认证时，在启动 Runner 的终端中设置 `POLYLOGUE_GATEWAY_USER` 和 `POLYLOGUE_GATEWAY_PASSWORD`。设备令牌只通过专用请求头发送。

配置保存于 `~/.polylogue-runner/config.json`，包含设备令牌和本机工作区路径。POSIX 使用 0600。Windows 依赖当前用户目录的 ACL，Runner 启动时会修复自己目录中当前用户的可继承权限，使 Codex 沙箱可以进入任务工作区。服务端接收工作区 ID、显示名和默认分支。撤销设备后，令牌立即失效。

## 行为与恢复

- 每个设备一次执行一个任务。房间成员可以查看该房间的提示词、过程和结果。任务创建者和房主可以取消任务。
- Codex 使用 `app-server`。支持只读和工作区可写两种模式。启动时检查返回的沙箱策略，拒绝额外审批。Codex 会读取个人配置，含已配置的 MCP 服务。
- Runner 在 `~/.polylogue-runner/worktrees/` 创建任务检出。成功、取消和 Driver 失败时都会收尾并提交已经产生的改动。任务分支保存在本地；工作区有 `origin` 远端时，成功的运行还会把它推到远端（见「推送与交接」）。取消和失败的运行不推送。
- 心跳中断超过 60 秒后，租约失效，服务端记录 `runner_lost`。重新启动会清理残留检出，已经提交的任务分支仍可查看。排队超过 10 分钟会记录 `not_claimed`。
- `doctor` 检查 Git、Codex 版本、每个工作区的 `origin` 能否连通，以及到服务端的认证连接。模型登录态、额度和沙箱是否可执行，需要真实任务验证。

## 推送与交接

工作区有名为 `origin` 的远端时，Runner 把结果推到这个远端，其他成员可以在自己的电脑上接着做。没有 `origin` 的工作区保持原来的行为，结果只留在本机的任务分支上。

一次成功的运行会依次做这些事：

1. 开始前从 `origin` 拉取基准分支，以远端的最新提交为起点。本地同名分支落后也不影响。
2. Agent 的改动提交到任务分支 `polylogue/arun/<任务号>`。
3. Runner 在 `handoff/<任务号>/` 下写一份交接文档（`01.md`、`02.md` 依次递增），单独提交。文档里有任务原文、Agent 的最终回复、改动的文件和拉取命令。
4. 把任务分支推到 `origin`，并核对远端的提交与本机一致。

之后界面的结果卡片会显示交接文档路径和三行拉取命令（逐行执行，PowerShell 和 Bash 都可以；最后一行只做快进，本机这条分支上有自己的提交时会停下而不是覆盖）；远端在 GitHub 上时还有一个开 PR 的链接。验证与合并都在 GitHub 上做，Runner 不调用 GitHub 接口。

**接手。** 另一位成员在结果卡片上点「接手」，选自己设备上同一个仓库的工作区（远端地址相同才会列出）。Runner 拉取这条任务分支，提示 Agent 先读最新的交接文档，做完后在同一条分支上追加提交和下一份交接文档，再推送。一个任务始终只有一条分支，对应一个 PR。

**需要的权限。** 推送用的是这台电脑上 git 自己的凭据（凭据助手或 SSH 代理）。Runner 不读取、不保存、不上报凭据，也没有相关配置项。账号需要能向远端推送名为 `polylogue/arun/*` 的分支；仓库对这类分支设了保护规则时推送会被拒绝。可以先用 `doctor` 检查远端能否连通：

```powershell
python -m polylogue_runner doctor
```

Runner 关闭了 git 的交互式登录提示：没有可用凭据时命令直接失败，不等待输入，运行以 `remote_unavailable` 或 `push_failed` 结束。

**不会覆盖别人的工作。** 推送从不强制。远端分支比本机新时（比如两个人同时接手），后推的那次以 `push_failed` 结束，提交保留在本机的任务分支上。接手时如果本机的任务分支上有没推上去的提交（上一次接手失败留下的半成品，或你自己的提交），Runner 把它们改名保存到 `polylogue/arun/<任务号>-local-<时间>`，再从远端的最新提交开始，并在运行记录里给出一条提示写明保存到了哪条分支。这些分支只在本机，不会被推送，用不着时自己删除。任务分支正被你自己的检出占用时，运行以 `branch_exists` 结束，分支不会被改动。

**钩子不会执行。** Runner 的所有 git 命令都禁用钩子，包括你自己配置的 `pre-commit` 和 `pre-push`。远端服务器上的钩子和分支保护不受影响。

**交接文档会进仓库。** 提示词和 Agent 的回复会原样写进 `handoff/` 并随分支推到远端，合并 PR 后进入主分支。写入前会抹掉本机路径和设备令牌，其他内容不做过滤，所以不要在提示词里写不该公开的东西。

**公开发布前去掉交接记录。** 交接文档只写在 `handoff/` 下，每份单独一个提交，代码提交不碰这个目录，所以可以干净地分开：

- 只发布当前内容：在仓库的 `.gitattributes` 里加一行 `handoff/ export-ignore`，`git archive` 导出的包就不含它。这一行需要你自己加，Runner 不改 `.gitattributes`。
- 连历史一起去掉：`git filter-repo --path handoff --invert-paths`。过滤后交接提交整个消失，代码提交保留。这会改写历史，请在单独的克隆里做。

失败时的错误码：

| 错误码 | 含义 |
| --- | --- |
| `remote_unavailable` | 开始前拉取失败：网络、凭据，或远端没有要接手的分支 |
| `push_failed` | 推送失败或被远端拒绝。错误信息里带远端返回的原因 |
| `branch_exists` | 新任务：本机已有同名任务分支。接手：任务分支正被工作区自己的检出占用 |
| `workspace_invalid` | 工作树里的 `handoff` 目录不是普通目录（是链接、目录联接或文件），交接文档不写 |

## 选择 Runner 配置目录

默认目录为 ~/.polylogue-runner。需要一套独立配置时，将环境变量 POLYLOGUE_RUNNER_HOME 设为另一个目录，再运行 login、workspace add 和 run。显式传给 Config(home=...) 的目录优先。doctor 第一行显示所用目录。Runner 启动 Agent 子进程前会移除 POLYLOGUE_ 环境变量。

## 在工作台使用 Runner Agent

1. 各成员登录自己的 Runner，登记共享仓库的本地克隆并启动 Runner。
2. 在工作台右侧「运行」中新建 Runner Agent，填写名称、分工说明，选择设备、工作区与 Driver。模型留空时使用 Driver 的默认值。房间成员可以看到彼此的分工，每人只能启动自己的 Runner Agent。
3. 规划方在对话框用 @ 选择自己的规划 Agent 并发送任务。分支推送后，执行方从运行卡片点「接着做」，用绑定同一仓库的执行 Agent 接手。检测方接着做代码检查和验证，返工时可以从检测结果继续。
4. 每一步由成员手动发起。成功推送的运行显示交接文档和拉取命令。GitHub 仓库还显示创建 PR 的入口，由成员在 GitHub 上确认。

通过 Runner Agent 发起的运行拥有工作区写权限。规划和检测的写入约定来自分工说明，可以通过任务分支上的文件改动核对。分工说明会被写进交接文档并随任务分支推送，请填写可以与仓库成员共享的内容。

### 借用房间模型

1. 模型主人把模型加入房间并启用，打开共享。房间允许调用共享模型后，其他成员可以借用。主人也可以为自己的 Runner Agent 选择此模型。
2. 更新并启动 Runner。在工作台「运行」里新建或编辑自己的 Runner Agent，选「借用房间里的模型」，再选模型并保存。服务商须支持 Responses API。选「本机 Codex 登录」可切回本机模型。
3. 用 @ 发起运行。运行卡片会标出借用的模型及主人。用量记在模型主人名下，发起运行的成员记作调用者，可在现有账单中查询。

借用时，你的提示词、代码和 Codex 放进请求正文的本机路径会经 Polylogue 服务端发给模型主人的服务商。模型密钥由服务端用于访问上游，本机 Runner 和 Codex 使用各自的设备凭据和本机中转口令。

服务端在每次转发前检查租约、房间成员资格、模型共享状态及房间与模型的额度。取消共享或停止运行后，下一次请求会被拒绝。每次运行最多发起 400 次模型请求。当前无法估价的模型仍受次数限制。服务商的内置联网搜索、文件搜索、代码解释器和图像生成等工具会从转发请求中移除。

## 在运行中使用房间共享记忆

新版服务端和 Runner 会自动为支持动态工具的 Codex 提供共享记忆工具。成员可在分工说明里要求 Agent 先查项目约定，结束时记下技术决策、任务规划或执行结论。在工作台打开「共享记忆」，可查看条目的来源、版本、最后修改者和「变更记录」。

- Agent 可以主动查找、读取、写入、修改和删除本房间已确认且有效的共享条目。新写入的条目立即生效。个人跨房间记忆和待确认草稿仅按工作台原有规则显示。
- Agent 以发起运行的成员身份操作。条目创建者可改删自己的条目，房主可改删房间共享的全部条目。修改或删除前先读取版本，遇到版本冲突要重新读取。
- 每次运行最多 50 次成功写入。新增、内容或类别变化、删除会记录修改者；仅置顶或确认时版本保持原样。请勿在共享记忆里写入密钥、令牌和本机路径。
- 老服务端照常执行任务。若新版服务端的工具清单暂不可用，或 Codex 拒绝动态工具，Runner 会在运行记录中给出提示并继续执行。单次工具请求失败时会把错误返回给 Agent。

## 本机验证

```powershell
python -m unittest -q
python -m polylogue_runner run --enable-mock
```

在「运行」中选择 `mock`，输入任意短句。默认行为是写入 `POLYLOGUE_MOCK.md` 并回显短句。测试取消时可使用以下提示词。等待文件事件后点击取消，再检查结果分支中的文件。

```text
mock:{"steps":[{"write":"notes.txt","content":"partial result"},{"sleep":30}]}
```

`run --once` 检查队列一次，处理已排队任务后退出。`mock` 的 command 步骤只生成模拟事件。真实 Codex 验收见 [第一阶段方案第 13 节](../docs/runner/phase1-plan.md)。

## Codex 回放样本

`tests/fixtures/` 下的样本来自 Windows 上的 Codex 0.144.5，已移除本机路径、账号、机器名和会话标识。

| 文件 | 内容 |
| --- | --- |
| `codex-0.144.5-windows-success.jsonl` | 成功回合，由录制工具从真实运行中得到。任务是在 README 末尾追加一行，任务分支上的提交已核对。回放测试用它驱动整个 Driver：握手、建线程、发起回合、事件映射和收尾。 |
| `codex-0.144.5-windows.jsonl` | 失败回合（上游连接中断）。握手和建线程两帧是手写的，其余来自真实运行。 |
| `codex-0.144.5-windows-tools.jsonl` | 查找和写入共享记忆的真实回合，用于回放两次工具请求。 |
| `codex-0.144.5-windows-tools-rejected.jsonl` | Codex 拒绝动态工具的握手和建线程响应。测试用成功样本补上重试后的帧。 |

以下两种帧至今没有真实样本，对应的映射只有按 schema 写的单元测试：

- `fileChange` 条目（映射为 `file_change`）。Codex 的补丁工具在 Windows 沙箱里无法执行，Codex 改用 shell 命令写文件，整个回合不发 `fileChange`。
- `item/commandExecution/outputDelta`（命令输出增量）。成功样本的三条命令都没有产生这种帧。

在补丁工具可用的设备（macOS 或 Linux）上补录时加 `--require-file-change`，没有观测到 README 的 `fileChange` 就不保存。

录制需要已登录的 Codex 和可用的工作区写入沙箱，每次消耗一个真实回合的额度。从 `runner/` 执行：

```powershell
python -m tests.record_codex_fixture --model <可用模型> --output tests/fixtures/codex-<版本>-<系统>-success.jsonl
```

录制工具在临时 Git 仓库里跑一次真实回合。回合正常结束，且任务分支上的 README 提交包含指定的那一行，才写出文件。保存前会检查本机路径、用户名、机器名和凭据特征，命中任何一项就放弃保存。`--model` 可省略，省略时使用 Codex 的默认模型。
