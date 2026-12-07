# 第四阶段第一批交接说明（写给 GPT Astra 6.2）

> 写于：2026-12-08，由审查方（Fable）撰写
> 你的任务：实现 [phase4a-plan.md](phase4a-plan.md)

第四阶段分两批。这一批是「共享记忆」：成员电脑上的 Agent 在运行中能查、读、写、改、删所在房间的共享记忆，每次改动留下版本记录和修改者。第二批（借用模型）不在你这次的任务里。本文说明现在的状态、开工前要做的预检、规则，以及需要负责人手动做的事。

阅读顺序：本文 → [roadmap.md](roadmap.md) → [phase4a-plan.md](phase4a-plan.md) → [phase3-plan.md](phase3-plan.md)（Runner Agent、运行记录字段的出处）→ [handoff.md](handoff.md) 第 5–7 节（本机环境事实与测试方法，仍然有效）。

**开工条件**：方案第 11 节末尾有六条要负责人确认。他确认之前不要开始写代码；他改了哪一条，先等审查方把方案改好。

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
| 基线 | `origin/main` @ `45b31c4`（第三阶段已合并）。本地的 `main` 分支落后很多，不要从它切 |
| 你的分支 | `feat/runner-phase4-memory`，用 `git switch -c feat/runner-phase4-memory origin/main` 切出。工作目录里未提交的文档改动会原样带过来 |
| 测试基准（`ec410c4`，代码与基线相同，Git Bash） | 后端 98 项加 31 个子测试、Runner 76 项（另有 1 项仅 POSIX，本机跳过）、节点 3 项通过；前端 `typecheck` 与 `build` 通过 |
| 未入库的文件 | `docs/runner/phase4a-plan.md`、本文、`docs/runner/session-handoff.md` 的一处修改、`docs/runner/roadmap.md` 的一处状态修改。请把它们作为这一批的第一个提交 |
| 不要提交 | 仓库根目录的 `.codex/`、`testbed/` |

这一批要改的文件里，`workbench_memory.py`、`workbench_api.py` 的记忆接口、`mcp_server.py` 不是前三个阶段写的，是项目原有的代码；`runner_api.py`、`runner_service.py`、`runner_models.py`、`supervisor.py`、`drivers/` 是前三个阶段的。动手前请按当前版本读一遍。

方案第 2 节是审查方读代码和在本机实测得到的现状。其中 2.3 的实测你在沙箱里重复不了（需要真实 Codex），探针脚本和记录在 `C:\Users\17496\polylogue-src\review\p4probe\`，可以读。

方案交给你之前，已经让一个没有上下文的审读者对照代码提过一轮问题并改过。你读的时候仍然发现含糊或与代码对不上的地方，先问，不要自己选一种解释往下写。

## 3. 开工前的预检：git 本地传输

你的沙箱曾经跑不了 git 的本地传输（`git clone --mirror <本地路径>` 报 `Could not read from remote repository`）。本批的 T6 和第二、三阶段的全部端到端测试都依赖它。

在工作仓库根目录执行：

```powershell
python testbed\make_testbed.py build --force
git clone --mirror testbed\origin.git "$env:TEMP\polylogue-preflight.git"
cd polylogue-2.0-github\backend
C:\Users\17496\polylogue-src\review\venv\Scripts\python.exe -m pytest -q tests\test_runner_handoff.py tests\test_runner_roles.py
```

期望：第一条打印三个仓库且初始提交是 `af36d86`；第二条成功；第三条全部通过。做完删掉 `$env:TEMP\polylogue-preflight.git`。

**预检不过时**：

- 找项目负责人，请他在普通的 PowerShell 里替你跑测试（命令见第 7 节），或让他调整你的沙箱权限。这是他来决定的事，不要自己绕。
- 不要为了让测试变绿而改测试：不要把真实的 git 传输换成模拟，不要跳过用例，不要加条件跳过。
- 问题解决之前，可以先做不依赖传输的 T1、T2、T3、T5、T7。T4 的测试如果沿用 `test_supervisor.py` 里用 `testbed()` 搭的支架，也依赖传输。

**预检通过**：在第一个提交的说明里写一句「本地 git 传输预检通过」。

## 4. 其他环境限制

| 限制 | 对本批的影响 |
| --- | --- |
| 真实 Codex 在你的环境里跑不了 | T5 用审查方录好的真实帧回放，素材的位置和用法见方案 6.2；`tools` 接口响应的原文见方案 4.4。方案的 C7、C10、C11 和 C6 的实测由审查方做 |
| Git Bash 在你的沙箱里启动不了（`0xC0000022`） | 测试在 PowerShell 下跑，报告里写明。Git Bash 下的结果由审查方补 |
| 全局 Python 没有 pytest 和后端依赖 | 后端测试用 `C:\Users\17496\polylogue-src\review\venv\Scripts\python.exe`。这个目录属于审查方，只用它的解释器，不要在里面装包或改文件 |
| 系统代理在 `127.0.0.1:7890` | 访问本机后端时 httpx 要 `trust_env=False`，curl 要 `--noproxy '*'` |
| 测试耗时波动大（后端 35 秒到 218 秒都出现过） | 慢不等于有问题，先看是不是同时在跑别的东西 |
| 后端测试偶尔有 1 项失败，是 `tests/test_workbench.py` 里既有的测试清理临时目录时报 `WinError 32` | 与本批无关，重跑即过。出现时先确认是不是这一类 |
| 沙箱里 `TemporaryDirectory` 相关的测试可能因权限失败 | 属于环境问题。如实写进报告，不要改测试 |

`handoff.md` 第 5 节还有终端差异、换行符等事实，都仍然有效。

## 5. 规则

1. **一个任务一个提交**，按方案第 8 节的 T1–T8 顺序。文档入库是 T1 之前单独的一个提交。
2. **提交的署名**：
   - 作者用仓库已配置好的 `user.name` 和 `user.email`，直接提交，不要改配置。
   - 不加任何 AI 署名：不写 `Co-Authored-By: Claude`、`Co-Authored-By: GPT` 之类，不以任何形式把 AI 列为作者或贡献者。
   - **每个提交的末尾都要有下面这一行**，一字不差：

     ```text
     Co-authored-by: zwb2944621193-gif <309575342+zwb2944621193-gif@users.noreply.github.com>
     ```

     可以用 `git commit --trailer "Co-authored-by: zwb2944621193-gif <309575342+zwb2944621193-gif@users.noreply.github.com>"`。提交后用 `git log -1 --format=%B` 确认这一行在最后、前面有一个空行。
   - 历史上的提交不要改写。
3. **提交说明要短**：
   - 标题一行，说清这次提交让系统多了什么或改了什么，沿用现有历史的写法，例如 `T2: let a leased run read and write the shared memory of its room`。只写任务号的标题不合格。
   - 正文 2 到 5 行：做了什么、为什么。与方案不一致的地方单独一行，以「偏离：」开头。上一阶段有一处偏离没有标出来，这次请逐个任务对照方案检查一遍。
   - 测试命令和结果、没有验证的部分不写进提交说明，写进 `handoff.md` 和第 6 节的报告。
4. **不推送，不开 PR。** 由负责人做。但请在报告里替他拟好 PR 的标题和 3 到 6 行的描述。
5. **方案第 4 节是契约。** 要改字段、路径、错误码、工具的名称与参数、描述文字或提示语，先改方案文档，并在提交说明里标注「偏离」。
6. **不要改的东西**：方案第 5 节末尾列出的文件；设备协议现有的模型和现有的夹具文件；前三个阶段已有测试的断言（唯一的例外写在方案 C1）；`C:\Users\17496\polylogue-src\review\` 里的任何文件（只读，6.2 的帧记录是复制出来用）。
7. **去繁就简。** 方案没写的功能不要顺手加：不要给 `/api/mcp` 加写入工具，不要加新的令牌，不要加恢复或回滚。觉得缺了什么，在报告里提出来，由负责人决定。方案第 11 节的六条在负责人确认后照此实现；你认为不妥也写进报告。
8. **没有实测过的不要写成已验证。** 前端只跑了类型检查和构建、没在浏览器里点过的，就这样写。真实 Codex 没跑过的，就写没跑过。

## 6. 完成后怎么交回

全部任务提交后，把 `handoff.md` 第 0 节更新到当前状态，并给负责人一份简短报告。上一阶段交回的材料缺了提交号和 PR 文字，这次请逐项对照：

- 每个任务的提交号（`git log --reverse --oneline origin/main..HEAD` 的输出）。
- 四套测试在 PowerShell 下的结果，写明项数；哪些因沙箱没能跑。
- 方案第 9 节 C1–C12 里，哪些有自动化测试覆盖（给出测试名），哪些你没能验证及原因。
- 方案第 10 节的十一个问题，你各自的回答。
- 所有标注为「偏离」的地方。
- 拟好的 PR 标题和描述。

审查方会按第 9 节逐条验收，用探针核对范围与权限（C4），在浏览器里实测 C10，用 GitHub 测试仓库、两个 Runner 和真实 Codex 实测 C6、C7、C11。

## 7. 需要负责人手动做的事

下面的命令都在普通的 Windows PowerShell 里执行，一行一条（本机的 PowerShell 5.1 不支持 `&&`）。

### 7.1 开工前：确认方案

读 [phase4a-plan.md](phase4a-plan.md) 第 11 节末尾的六条，逐条回复审查方「同意」或要改的地方。

### 7.2 可选：自己把文档提交成第一个提交

默认由实现方做。想自己做的话：

```powershell
cd "C:\Users\17496\Documents\Codex\2026-12-06\new-chat-2\Polylogue"
git fetch origin main
git switch -c feat/runner-phase4-memory origin/main
git add polylogue-2.0-github/docs/runner/phase4a-plan.md
git add polylogue-2.0-github/docs/runner/handoff-astra-phase4a.md
git add polylogue-2.0-github/docs/runner/session-handoff.md
git add polylogue-2.0-github/docs/runner/roadmap.md
git commit -m "Plan the shared memory batch of Runner phase 4" -m "Add the plan and the implementer handoff for shared memory tools on the Runner. Record what the investigation found about borrowing models for the second batch." --trailer "Co-authored-by: zwb2944621193-gif <309575342+zwb2944621193-gif@users.noreply.github.com>"
git log -1 --format=%B
```

最后一条用来确认 `Co-authored-by` 那一行在末尾。`git status --short` 此时应该只剩 `?? .codex/`。

### 7.3 实现方的预检不过时：替它跑预检和测试

预检：

```powershell
cd "C:\Users\17496\Documents\Codex\2026-12-06\new-chat-2\Polylogue"
python testbed\make_testbed.py build --force
git clone --mirror testbed\origin.git "$env:TEMP\polylogue-preflight.git"
cd polylogue-2.0-github\backend
C:\Users\17496\polylogue-src\review\venv\Scripts\python.exe -m pytest -q tests\test_runner_handoff.py tests\test_runner_roles.py
Remove-Item -Recurse -Force "$env:TEMP\polylogue-preflight.git"
```

四套测试：

```powershell
cd "C:\Users\17496\Documents\Codex\2026-12-06\new-chat-2\Polylogue\polylogue-2.0-github\backend"
C:\Users\17496\polylogue-src\review\venv\Scripts\python.exe -m pytest -q
cd ..\runner
python -m unittest -q
cd ..\node
python -m unittest -q
cd ..\frontend
npm ci
npm run typecheck
npm run build
```

把每条命令最后几行的输出贴给实现方。

### 7.4 验收通过后：推送并开 PR

```powershell
cd "C:\Users\17496\Documents\Codex\2026-12-06\new-chat-2\Polylogue"
git switch feat/runner-phase4-memory
git status --short
git log --oneline origin/main..HEAD
git push -u origin feat/runner-phase4-memory
```

`git status --short` 应该只有 `?? .codex/`；`git log` 列出的应该是文档提交加 T1–T8，以及验收文档的提交。推送后在浏览器里打开下面的地址开 PR，标题和描述用验收文档里拟好的：

```text
https://github.com/Polylogue-Hub/Polylogue/compare/main...feat/runner-phase4-memory?expand=1
```
