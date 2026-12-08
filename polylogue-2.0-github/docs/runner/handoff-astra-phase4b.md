# 第四阶段第二批交接说明（写给 GPT Astra 6.2）

> 写于：2026-12-08，由审查方（Fable）撰写
> 你的任务：实现 [phase4b-plan.md](phase4b-plan.md)

这一批是「借用模型」：成员乙的 Runner Agent 在乙自己的电脑上跑 Codex，模型请求经 Runner 和服务端转给成员甲共享的模型，密钥不离开服务端。本文说明现在的状态、规则，以及需要负责人手动做的事。

阅读顺序：本文 → [phase4b-plan.md](phase4b-plan.md) → [phase4a-plan.md](phase4a-plan.md) 第 4.5、6 节（设备接口和 Runner 转发的写法，这一批照着它的样子做）→ [handoff.md](handoff.md) 第 5–7 节（本机环境事实与测试方法，仍然有效）。

**开工条件**有两个，缺一个都不要开始写代码：

1. 第一批的 PR 已经合并进 `main`。
2. 负责人已确认方案第 11 节的七条。他改了哪一条，先等审查方把方案改好。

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
| 基线 | 第一批合并后的 `origin/main`。开工时执行 `git fetch origin main`，用 `git log -1 --oneline origin/main` 记下提交号，写进第一个提交的说明 |
| 你的分支 | `feat/runner-phase4-model`，用 `git switch -c feat/runner-phase4-model origin/main` 切出。工作目录里未提交的文档会原样带过来 |
| 测试基准 | 第一批交回时负责人在普通 PowerShell 跑的结果：后端 106 项加 49 个子测试通过。Runner、节点、前端的基准请在切出分支后、动代码前先跑一遍并记下 |
| 未入库的文件 | `docs/runner/phase4b-plan.md`、本文、`docs/runner/roadmap.md` 的一处状态修改。请把它们作为这一批的第一个提交 |
| 不要提交 | 仓库根目录的 `.codex/`、`testbed/` |

方案第 2.2 节是审查方用真实 Codex 实测的结果，你在沙箱里重复不了。探针脚本和记录在 `C:\Users\17496\polylogue-src\review\p4probe\p4b\`，可以读：

| 文件 | 用途 |
| --- | --- |
| `fake_responses.py` | 一个最小的假上游。它返回的事件流就是方案 4.5「本地测试模式」那一段，真实 Codex 读得懂 |
| `fake_responses_chunked.py` | 同上，但用分块传输。中转口怎么往回写可以参考它 |
| `fake_status.py` | 固定返回某个状态码的假上游，方案 2.2 第 6 到 8 条用它测的 |
| `drive_provider.py` | 给 `codex app-server` 加启动参数和环境变量的写法，方案 6.3 的出处 |
| `responses-request-shape.json` | 真实 Codex 一次请求的顶层键（值已去掉） |

方案交给你之前，已经让一个没有上下文的审读者对照代码提过一轮问题并改过。你读的时候仍然发现含糊或与代码对不上的地方，先问，不要自己选一种解释往下写。

## 3. 开工前的预检

与第一批相同：你的沙箱可能跑不了 git 的本地传输，T4 依赖它。在工作仓库根目录执行：

```powershell
python testbed\make_testbed.py build --force
git clone --mirror testbed\origin.git "$env:TEMP\polylogue-preflight.git"
cd polylogue-2.0-github\backend
C:\Users\17496\polylogue-src\review\venv\Scripts\python.exe -m pytest -q tests\test_runner_handoff.py tests\test_runner_roles.py
```

做完删掉 `$env:TEMP\polylogue-preflight.git`。

预检不过时：找负责人在普通 PowerShell 里替你跑（命令见第 7 节）。不要为了让测试变绿而改测试，不要把真实的 git 传输换成模拟，不要跳过用例。问题解决之前可以先做 T1、T2、T5。

## 4. 其他环境限制

| 限制 | 对本批的影响 |
| --- | --- |
| 真实 Codex 在你的环境里跑不了 | Codex Driver 的启动参数和环境变量只能用单元测试核对拼出来的命令。方案的 C9、C10、C11 由审查方实测 |
| 你的沙箱里后端 TestClient 曾卡在本地套接字初始化 | T2、T4 的测试可能要请负责人在普通 PowerShell 里跑。如实写进报告 |
| 本机中转口要监听 `127.0.0.1` 的端口 | 沙箱不允许时，中转口的测试同样请负责人跑，不要改成不开端口的假实现 |
| 全局 Python 没有 pytest 和后端依赖 | 后端测试用 `C:\Users\17496\polylogue-src\review\venv\Scripts\python.exe`。这个目录属于审查方，只用它的解释器，不要在里面装包或改文件 |
| 系统代理在 `127.0.0.1:7890` | 访问本机后端时 httpx 要 `trust_env=False`，curl 要 `--noproxy '*'`。方案 6.3 给 Codex 追加 `NO_PROXY` 也是因为它 |
| 测试耗时波动大 | 第一批的后端全量跑了 474 秒。慢不等于有问题 |
| 后端测试偶尔有 1 项因清理临时目录报 `WinError 32` | 与本批无关，重跑即过 |

## 5. 规则

1. **一个任务一个提交**，按方案第 8 节的 T1–T6 顺序。文档入库是 T1 之前单独的一个提交。
2. **提交的署名**：
   - 作者用仓库已配置好的 `user.name` 和 `user.email`，直接提交，不要改配置。
   - 不加任何 AI 署名：不写 `Co-Authored-By: Claude`、`Co-Authored-By: GPT` 之类，不以任何形式把 AI 列为作者或贡献者。
   - **每个提交的末尾都要有下面这一行**，一字不差：

     ```text
     Co-authored-by: zwb2944621193-gif <309575342+zwb2944621193-gif@users.noreply.github.com>
     ```

     可以用 `git commit --trailer "Co-authored-by: zwb2944621193-gif <309575342+zwb2944621193-gif@users.noreply.github.com>"`。提交后用 `git log -1 --format=%B` 确认这一行在最后、前面有一个空行。
   - 历史上的提交不要改写。
3. **提交说明要短**：标题一行，说清这次提交让系统多了什么，例如 `T2: relay model requests of a leased run to the borrowed model`。正文 2 到 5 行。与方案不一致的地方单独一行，以「偏离：」开头。
4. **不推送，不开 PR。** 由负责人做。请在报告里替他拟好 PR 的标题和 3 到 6 行的描述。
5. **方案第 4 节是契约。** 要改字段、路径、状态码、错误码、检查顺序，先改方案文档，并在提交说明里标注「偏离」。
6. **不要改的东西**：方案第 5 节末尾列出的文件；设备协议现有的夹具文件；已有测试的断言（唯一的例外写在方案 C1）；`C:\Users\17496\polylogue-src\review\` 里的任何文件（只读）。
7. **去繁就简。** 方案没写的不要顺手加：不要做协议翻译，不要加新的令牌，不要给借用方加限额，不要改写 Codex 的请求（除了方案写明的两处）。觉得缺了什么，在报告里提出来。
8. **密钥和正文不落地**：不要把请求体、响应体、模型密钥、中转口的口令写进日志、事件、异常信息或测试夹具。测试里用的密钥用一眼能认出的假值。
9. **没有实测过的不要写成已验证。**

## 6. 完成后怎么交回

全部任务提交后，把 `handoff.md` 第 0 节更新到当前状态，并给负责人一份简短报告：

- 每个任务的提交号（`git log --reverse --oneline origin/main..HEAD` 的输出）。
- 四套测试的结果，写明项数、在哪个终端跑的、哪些因沙箱没能跑。
- 方案第 9 节 C1–C12 里，哪些有自动化测试覆盖（给出测试名），哪些你没能验证及原因。
- 方案第 10 节的七个问题，你各自的回答。
- 所有标注为「偏离」的地方。
- 拟好的 PR 标题和描述。

## 7. 需要负责人手动做的事

下面的命令都在普通的 Windows PowerShell 里执行，一行一条（本机的 PowerShell 5.1 不支持 `&&`）。

### 7.1 开工前

1. 在 GitHub 上合并第一批的 PR。
2. 读 [phase4b-plan.md](phase4b-plan.md) 第 11 节末尾的七条，逐条回复审查方「同意」或要改的地方。

### 7.2 可选：自己把文档提交成第一个提交

默认由实现方做。想自己做的话（要在第一批的 PR 合并之后）：

```powershell
cd "C:\Users\17496\Documents\Codex\2026-12-06\new-chat-2\Polylogue"
git fetch origin main
git switch -c feat/runner-phase4-model origin/main
git add polylogue-2.0-github/docs/runner/phase4b-plan.md
git add polylogue-2.0-github/docs/runner/handoff-astra-phase4b.md
git add polylogue-2.0-github/docs/runner/roadmap.md
git commit -m "Plan the borrowed model batch of Runner phase 4" -m "Add the plan and the implementer handoff for relaying Codex model requests to a model another member shares." --trailer "Co-authored-by: zwb2944621193-gif <309575342+zwb2944621193-gif@users.noreply.github.com>"
git log -1 --format=%B
```

最后一条用来确认 `Co-authored-by` 那一行在末尾。`git status --short` 此时应该只剩 `?? .codex/`。

### 7.3 实现方的沙箱跑不了时：替它跑预检和测试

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

### 7.4 验收时：准备一个真实的模型（方案 C10）

在本机后端的界面里添加一个上游支持 Responses 协议的模型（建议 OpenAI 官方或 APIKEY.FAN），密钥由你自己填，并把它设为共享。审查方不接触密钥。具体步骤审查方在验收开始时给出。

### 7.5 验收通过后：推送并开 PR

```powershell
cd "C:\Users\17496\Documents\Codex\2026-12-06\new-chat-2\Polylogue"
git switch feat/runner-phase4-model
git status --short
git log --oneline origin/main..HEAD
git push -u origin feat/runner-phase4-model
```

推送后在浏览器里打开下面的地址开 PR：

```text
https://github.com/Polylogue-Hub/Polylogue/compare/main...feat/runner-phase4-model?expand=1
```
