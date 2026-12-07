# 第二阶段交接说明（写给 GPT Astra 6.2）

> 写于：2026-12-07，由审查方（Fable）撰写
> 你的任务：实现 [phase2-plan.md](phase2-plan.md)

你做完第一阶段的 T1–T10 和第一轮修复（到 `fdace7a`）之后，实现工作交给过另一个 Fable 会话。现在第二阶段的实现交回给你。本文说明你离开期间发生了什么、现在的状态、开工前必须先解决的一个环境问题，以及规则。

阅读顺序：本文 → [roadmap.md](roadmap.md) → [phase2-plan.md](phase2-plan.md) → [handoff.md](handoff.md) 第 5–7 节（本机环境事实与测试方法，仍然有效）。

**方向变了，请先读路线图。** 负责人在 2026-12-07 给了新的大纲：去繁就简，GitHub 已有的功能不重做。阶段 2 不再接入 Polylogue 自己的合并验证，改为「推送任务分支、写交接文档、另一台电脑接手」。`handoff.md` 和 `phase1-plan.md` 里关于后续阶段的描述（多节点、合并队列等）已经作废，以路线图为准。[phase1-plan.md](phase1-plan.md) 是协议与术语的出处，按需查阅。

## 1. 分工

| 角色 | 谁 |
| --- | --- |
| 实现（改代码、写测试、提交） | 你 |
| 规划与验收（不改代码） | Fable 审查会话 |
| 决定事项、推送、开 PR | 项目负责人 |

`handoff.md` 第 1 节的分工表写的是上一棒的安排，以本文为准。

## 2. 你离开后的三个提交

都在 `feat/runner-phase1` 上，已推送，PR 已开。你做过一次交叉验证并通过。

| 提交 | 内容 | 对你写的代码的影响 |
| --- | --- | --- |
| `c3ac6be` | 系统工具改用绝对路径 | `proc.py` 新增 `system_executable()`，从 `GetSystemDirectoryW` 拼出路径。`whoami`、`icacls`、`taskkill` 都改用它。原因：Git Bash 的 `PATH` 里 GNU 版 `whoami` 排在前面，你的 ACL 修复在那个终端下会崩溃 |
| `da922ca` | 真实成功回合的回放 | 新夹具 `runner/tests/fixtures/codex-0.144.5-windows-success.jsonl`（104 帧）和完整回放测试。录制脚本的保存条件放宽为「README 提交存在」，`--require-file-change` 可恢复严格条件 |
| `e8c7d9b` | 流式增量的拆分泄漏 | `protocol.py` 的 `Buffer`：一批文本末尾如果可能是某个密钥的开头，这段尾巴留在缓冲里，与下一批拼接后再清洗；新增 `Buffer.finish()`，由 `Supervisor.execute` 在收尾时调用。顺带修了 PowerShell 路径正则的指数级回溯 |

阶段 2 要在 `workspace.py`、`supervisor.py`、`protocol.py` 上继续改，动手前请先读一遍这三个文件的当前版本，不要按你记忆里的 `fdace7a` 来改。

`handoff.md` 第 4.1 节有 `e8c7d9b` 的详细说明。

## 3. 当前状态

| 项 | 值 |
| --- | --- |
| 工作仓库 | `C:\Users\17496\Documents\Codex\2026-12-06\new-chat-2\Polylogue`，代码在 `polylogue-2.0-github/` |
| 基线 | `feat/runner-phase1` @ `e8c7d9b` |
| 测试基准 | 后端 69 项、Runner 23 项、节点 3 项通过；前端 `typecheck` 与 `build` 通过 |
| 未入库的文件 | `docs/runner/roadmap.md`、`docs/runner/phase2-plan.md` 和本文。请把它们作为阶段 2 的第一个提交 |
| 测试仓库 | 仓库根目录 `testbed/`，不入库（已在 `.git/info/exclude` 里），说明见方案第 8 节 |

第一阶段遗留、不需要你处理的两项：`fileChange` 与命令输出增量没有真实帧（本机 Codex 的补丁工具在沙箱里必然失败）；「成功但无改动」的界面提示，负责人已决定不做。

## 4. 开工前必须先解决：你的沙箱里 git 本地传输不可用

这是阶段 2 最大的风险，请在写任何代码之前处理。

**事实**：第一阶段你的基线测试有 10 项失败，都是 `git clone --mirror <本地路径>` 报 `Could not read from remote repository`。同样的测试在这台电脑的普通终端里全部通过，所以原因在你的执行沙箱：它拦住了 git 为本地传输启动的子进程。

**为什么现在是阻断性的**：阶段 2 的全部内容就是对本地裸仓库做 `clone`、`fetch`、`push`。方案第 9 节的 T3、T5、T7 和第 10 节的 B2–B7 都依赖它。如果这类命令在你的环境里跑不通，你写的测试自己一项都验证不了。

**先做这个预检**（在工作仓库根目录）：

```powershell
python testbed\make_testbed.py build --force
git clone --mirror testbed\origin.git "$env:TEMP\polylogue-preflight.git"
cd polylogue-2.0-github\backend
C:\Users\17496\polylogue-src\review\venv\Scripts\python.exe -m pytest -q tests\test_merge_verify_wp3.py
```

期望：第一条打印三个仓库且初始提交是 `af36d86`；第二条成功；第三条全部通过（上次失败的 10 项里有 5 项在这个文件）。做完删掉 `$env:TEMP\polylogue-preflight.git`。

**预检不过时**：

- 向项目负责人申请在沙箱之外运行测试命令，或让他调整你的沙箱权限。这是需要他决定的事，不要自己绕。
- 不要为了让测试在沙箱里变绿而改测试：不要把真实的 git 传输换成模拟，不要跳过用例，不要给失败的用例加条件跳过。阶段 2 要验证的正是真实的 git 传输。
- 在问题解决之前，可以先做不依赖传输的 T1（远端标识规范化）、T2（协议增量）和 T6（服务端）。

**预检通过**：在第一个提交的说明里写一句「本地 git 传输预检通过」及你运行的环境，然后正常开工。

## 5. 其他你上次遇到过的环境限制

| 限制 | 对阶段 2 的影响 |
| --- | --- |
| 真实 Codex 运行在你的环境里跑不了（状态目录不可写、模型端点不可达） | 不影响。方案的 B11（真实 Codex 走完整链路）由审查方实测，你不用做 |
| 全局 Python 没有 pytest 和后端依赖 | 后端测试用 `C:\Users\17496\polylogue-src\review\venv\Scripts\python.exe`。这个目录属于审查方，只用它的解释器，不要在里面装包或改文件 |
| 你上次为异步测试用过一个隔离的 Windows 事件循环 | 如果仍然需要，只能留在你自己的运行方式里，不要提交进仓库 |

`handoff.md` 第 5 节还有代理、终端差异、换行符等事实，都仍然有效。两种终端（Git Bash 与 PowerShell）的差异在阶段 2 更要紧，因为要调用更多 git 命令：涉及系统自带程序时用 `system_executable()`，git 本身继续经 `workspace.git()`。

## 6. 规则

1. **一个任务一个提交**，按方案第 9 节的 T1–T9 顺序。
2. **提交只署项目负责人的身份。** 不加任何 `Co-Authored-By`，不以任何形式把 AI 列为作者或贡献者。仓库已配置好他的 `user.name` 和 `user.email`，直接用。历史上有两个提交带着 AI 署名，负责人决定保留，不要去改写。
3. **提交说明要写**：做了什么；跑了哪些测试命令、在什么终端、结果如何；与方案不一致的地方及原因（标注「偏离」）；没有验证的部分。你第一阶段如实写「A8 未通过」的做法请保持。
4. **不推送。** 推送和开 PR 由负责人做。
5. **方案第 4 节的协议变更是契约。** 要改字段或语义，先改方案文档，并在提交说明里标注。
6. **不要改的东西**：`merge_verify.py`、`workbench_api.py`、`workbench_state.py`、`links.py`、`private_verify.py`、`node/`、各个 Dockerfile；第一阶段已有测试的断言；`testbed/` 不入库；`C:\Users\17496\polylogue-src\review\` 里的任何文件。
7. **方案第 11 节的三点负责人已确认**，照方案实现。

8. **去繁就简。** 方案没写的功能不要顺手加。觉得缺了什么，在报告里提出来，由负责人决定。

## 7. 完成后怎么交回

全部任务提交后，给负责人一份简短报告：

- 每个任务的提交号。
- 四套测试在两种终端下的结果。
- 方案第 10 节 B1–B12 里，哪些有自动化测试覆盖（给出测试名），哪些你没能验证及原因。
- 所有标注为「偏离」的地方。

审查方会按第 10 节逐条验收，并用 `testbed/`、两个 Runner 和真实 Codex 实测 B11。
