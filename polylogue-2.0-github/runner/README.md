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

3. 在已开始协作的房间打开右侧「运行」。选择在线设备、工作区和 Driver，输入任务。设备需保持运行，基准分支应已存在于本地或本地的 `origin` 跟踪引用中。
4. 打开运行记录查看状态、实时消息和命令、最终提交及 diff。任务分支名显示在结果卡中。可用 `git show <head_sha>` 或 `git diff <base_sha> <head_sha>` 在注册的仓库中复核。

远程连接使用 HTTPS。本地测试可执行 `login --server http://127.0.0.1:8000 --local-http`。网关启用 Basic 认证时，在启动 Runner 的终端中设置 `POLYLOGUE_GATEWAY_USER` 和 `POLYLOGUE_GATEWAY_PASSWORD`。设备令牌只通过专用请求头发送。

配置保存于 `~/.polylogue-runner/config.json`，包含设备令牌和本机工作区路径。POSIX 使用 0600。Windows 依赖当前用户目录的 ACL，Runner 启动时会修复自己目录中当前用户的可继承权限，使 Codex 沙箱可以进入任务工作区。服务端接收工作区 ID、显示名和默认分支。撤销设备后，令牌立即失效。

## 行为与恢复

- 每个设备一次执行一个任务。房间成员可以查看该房间的提示词、过程和结果。任务创建者和房主可以取消任务。
- Codex 使用 `app-server`。支持只读和工作区可写两种模式。启动时检查返回的沙箱策略，拒绝额外审批。Codex 会读取个人配置，含已配置的 MCP 服务。
- Runner 在 `~/.polylogue-runner/worktrees/` 创建任务检出。成功、取消和 Driver 失败时都会收尾并提交已经产生的改动。任务分支保存在本地，后续由阶段二负责推送与登记。
- 心跳中断超过 60 秒后，租约失效，服务端记录 `runner_lost`。重新启动会清理残留检出，已经提交的任务分支仍可查看。排队超过 10 分钟会记录 `not_claimed`。
- `doctor` 检查 Git、Codex 版本和到服务端的认证连接。模型登录态、额度和沙箱是否可执行，需要真实任务验证。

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

`tests/fixtures/` 下有两份样本，都来自 Windows 上的 Codex 0.144.5，已移除本机路径、账号、机器名和会话标识。

| 文件 | 内容 |
| --- | --- |
| `codex-0.144.5-windows-success.jsonl` | 成功回合，由录制工具从真实运行中得到。任务是在 README 末尾追加一行，任务分支上的提交已核对。回放测试用它驱动整个 Driver：握手、建线程、发起回合、事件映射和收尾。 |
| `codex-0.144.5-windows.jsonl` | 失败回合（上游连接中断）。握手和建线程两帧是手写的，其余来自真实运行。 |

以下两种帧至今没有真实样本，对应的映射只有按 schema 写的单元测试：

- `fileChange` 条目（映射为 `file_change`）。Codex 的补丁工具在 Windows 沙箱里无法执行，Codex 改用 shell 命令写文件，整个回合不发 `fileChange`。
- `item/commandExecution/outputDelta`（命令输出增量）。成功样本的三条命令都没有产生这种帧。

在补丁工具可用的设备（macOS 或 Linux）上补录时加 `--require-file-change`，没有观测到 README 的 `fileChange` 就不保存。

录制需要已登录的 Codex 和可用的工作区写入沙箱，每次消耗一个真实回合的额度。从 `runner/` 执行：

```powershell
python -m tests.record_codex_fixture --model <可用模型> --output tests/fixtures/codex-<版本>-<系统>-success.jsonl
```

录制工具在临时 Git 仓库里跑一次真实回合。回合正常结束，且任务分支上的 README 提交包含指定的那一行，才写出文件。保存前会检查本机路径、用户名、机器名和凭据特征，命中任何一项就放弃保存。`--model` 可省略，省略时使用 Codex 的默认模型。
