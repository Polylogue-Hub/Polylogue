# 第三阶段交接说明（写给 GPT Astra 6.2）

> 写于：2026-12-07，由审查方（Fable）撰写
> 你的任务：实现 [phase3-plan.md](phase3-plan.md)

第三阶段是「双 Agent 协作」：成员给自己的 Agent 起名字、写分工说明，在对话框里 `@` 它发起运行，规划、执行、检测几步落在同一条任务分支上。本文说明现在的状态、开工前要做的预检，以及规则。**提交规则有变化，见第 5 节。**

阅读顺序：本文 → [roadmap.md](roadmap.md) → [phase3-plan.md](phase3-plan.md) → [phase2-plan.md](phase2-plan.md)（任务链、交接文档、推送的出处）→ [handoff.md](handoff.md) 第 5–7 节（本机环境事实与测试方法，仍然有效）。

## 1. 分工

| 角色 | 谁 |
| --- | --- |
| 实现（改代码、写测试、提交） | 你 |
| 规划与验收（不改代码） | Fable 审查会话 |
| 决定事项、推送、开 PR、合并 | 项目负责人 |

## 2. 当前状态

| 项 | 值 |
| --- | --- |
| 工作仓库 | `C:\Users\17496\Documents\Codex\2026-12-06\new-chat-2\Polylogue`，代码在 `polylogue-2.0-github/` |
| 基线 | `feat/runner-phase2` @ `a35ebed`，验收通过，未推送 |
| 你的分支 | 从基线切出 `feat/runner-phase3` |
| 测试基准（`a35ebed`，Git Bash，取自第二阶段的验收记录） | 后端 88 项、Runner 69 项（另有 1 项仅 POSIX，本机跳过）、节点 3 项通过；前端 `typecheck` 与 `build` 通过 |
| 未入库的文件 | `docs/runner/phase3-plan.md`、本文、`docs/runner/session-handoff.md`，以及 `docs/runner/roadmap.md` 的一处状态修改。请把它们作为第三阶段的第一个提交 |
| 不要提交 | 仓库根目录的 `.codex/`、`testbed/` |

第二阶段的代码不是你写的：它由一个 Fable 会话实现，`a35ebed` 是验收后的修复。第三阶段要在 `runner_api.py`、`runner_service.py`、`runner_models.py`、`protocol.py`、`config.py`、`AgentRunPanel.tsx`、`WorkComposer.tsx`、`Workbench.tsx` 上改，动手前请按当前版本读一遍，不要按记忆里的版本来改。

第二阶段的验收结果在 [review-phase2.md](review-phase2.md)。其中第 3 节的建议 N1、N2、N4 并进了本阶段的 T1、T2，N5 并进 T8，N3 不做。

## 3. 开工前的预检：git 本地传输

第一阶段你的沙箱跑不了 git 的本地传输（`git clone --mirror <本地路径>` 报 `Could not read from remote repository`），造成 10 项误报。本阶段的 T5 和第二阶段的全部端到端测试都依赖它。

在工作仓库根目录执行：

```powershell
python testbed\make_testbed.py build --force
git clone --mirror testbed\origin.git "$env:TEMP\polylogue-preflight.git"
cd polylogue-2.0-github\backend
C:\Users\17496\polylogue-src\review\venv\Scripts\python.exe -m pytest -q tests\test_runner_handoff.py
```

期望：第一条打印三个仓库且初始提交是 `af36d86`；第二条成功；第三条全部通过。做完删掉 `$env:TEMP\polylogue-preflight.git`。

**预检不过时**：

- 找项目负责人，申请在沙箱之外运行测试命令，或让他调整你的沙箱权限。这是他来决定的事，不要自己绕。
- 不要为了让测试变绿而改测试：不要把真实的 git 传输换成模拟，不要跳过用例，不要加条件跳过。
- 问题解决之前，可以先做不依赖传输的 T1、T2、T3、T4、T6。

**预检通过**：在第一个提交的说明里写一句「本地 git 传输预检通过」。

## 4. 其他环境限制

| 限制 | 对本阶段的影响 |
| --- | --- |
| 真实 Codex 在你的环境里跑不了 | 不影响。方案的 C10（真实链路）和 C6 的实测由审查方做 |
| 全局 Python 没有 pytest 和后端依赖 | 后端测试用 `C:\Users\17496\polylogue-src\review\venv\Scripts\python.exe`。这个目录属于审查方，只用它的解释器，不要在里面装包或改文件 |
| 系统代理在 `127.0.0.1:7890` | 访问本机后端时 httpx 要 `trust_env=False`，curl 要 `--noproxy '*'` |
| 测试耗时波动大（后端 35 秒到 218 秒都出现过） | 慢不等于有问题，先看是不是同时在跑别的东西 |
| 后端测试偶尔有 1 项失败，是 `tests/test_workbench.py` 里既有的测试清理临时目录时报 `WinError 32` | 与 Runner 无关，重跑即过。出现时先确认是不是这一类 |

`handoff.md` 第 5 节还有终端差异、换行符等事实，都仍然有效。

## 5. 规则

1. **一个任务一个提交**，按方案第 8 节的 T1–T9 顺序。文档入库是 T1 之前单独的一个提交。
2. **提交的署名（有变化）**：
   - 作者用仓库已配置好的 `user.name` 和 `user.email`，直接提交，不要改配置。
   - 不加任何 AI 署名：不写 `Co-Authored-By: Claude`、`Co-Authored-By: GPT` 之类，不以任何形式把 AI 列为作者或贡献者。
   - **每个提交的末尾都要有下面这一行**，一字不差：

     ```text
     Co-authored-by: zwb2944621193-gif <309575342+zwb2944621193-gif@users.noreply.github.com>
     ```

     可以用 `git commit --trailer "Co-authored-by: zwb2944621193-gif <309575342+zwb2944621193-gif@users.noreply.github.com>"`。提交后用 `git log -1 --format=%B` 确认这一行在最后、前面有一个空行。
   - 历史上的提交不要改写。
3. **提交说明要短（有变化）**：
   - 标题一行，说清这次提交让系统多了什么或改了什么，沿用现有历史的写法，例如 `T4: start a run through a Runner Agent and send its role with the task`。只写任务号的标题不合格。
   - 正文 2 到 5 行：做了什么、为什么。与方案不一致的地方单独一行，以「偏离：」开头。
   - 测试命令和结果、没有验证的部分不写进提交说明，写进 `handoff.md` 和第 6 节的报告。
4. **不推送，不开 PR。** 由负责人做。但请在报告里替他拟好 PR 的标题和 3 到 6 行的描述。
5. **方案第 4 节是契约。** 要改字段、路径、错误码或提示词的拼接格式，先改方案文档，并在提交说明里标注「偏离」。
6. **不要改的东西**：方案第 9 节 C11 列出的文件；设备协议的模型和夹具（C6）；第一、二阶段已有测试的断言（唯一的例外写在方案 6.2）；`C:\Users\17496\polylogue-src\review\` 里的任何文件。
7. **去繁就简。** 方案没写的功能不要顺手加。觉得缺了什么，在报告里提出来，由负责人决定。方案第 11 节末尾的六条负责人已确认，照此实现；你认为不妥也写进报告。
8. **没有实测过的不要写成已验证。** 前端只跑了类型检查和构建、没在浏览器里点过的，就这样写。

## 6. 完成后怎么交回

全部任务提交后，把 `handoff.md` 第 0 节更新到当前状态，并给负责人一份简短报告：

- 每个任务的提交号。
- 四套测试在 Git Bash 和 PowerShell 下的结果。
- 方案第 9 节 C1–C11 里，哪些有自动化测试覆盖（给出测试名），哪些你没能验证及原因。
- 方案第 10 节的八个问题，你各自的回答。
- 所有标注为「偏离」的地方。
- 拟好的 PR 标题和描述。

审查方会按第 9 节逐条验收，在浏览器里实测 C8，用 GitHub 测试仓库、两个 Runner 和真实 Codex 实测 C6 与 C10。
