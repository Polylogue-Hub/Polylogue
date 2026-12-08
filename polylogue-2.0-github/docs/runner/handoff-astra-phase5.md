# 阶段 5 第一批（5A）交接说明（写给 GPT Astra 6.2）

> 写于：2026-12-08，Opus 5.5（规划与验收）
> 先读 [phase5-plan.md](phase5-plan.md)。它是这一批的方案、界面边界和验收标准。本文只补充分工、预检、规则和交回方式。
> 负责人已于 2026-12-08 同意方案第 11 节全部 8 条。4B 的 C10 还没修好、没有合并，所以基线是 4B 分支，见第 2 节。

## 1. 分工

| 角色 | 谁 |
| --- | --- |
| 实现（改代码、写测试、提交） | 你 |
| 规划与验收（不改代码） | Opus 5.5 审查会话 |
| 决定事项、推送、开 PR、合并 | 项目负责人 |

## 2. 当前状态

| 项 | 值 |
| --- | --- |
| 工作仓库 | `C:\Users\17496\Documents\Codex\2026-12-06\new-chat-2\Polylogue`，代码在 `polylogue-2.0-github/` |
| 基线 | `feat/runner-phase4-model` 上负责人提交了 `review-phase4b.md` 的那个提交（`44cec94` 之后的一个）。用 `git log -1 --oneline feat/runner-phase4-model` 记下提交号，写进第一个提交的说明。4B 合并进 `main` 之前不要把 `main` 合进来 |
| 你的分支 | `feat/runner-phase5-workchat`，用 `git switch -c feat/runner-phase5-workchat feat/runner-phase4-model` 切出。工作目录里未提交的文档会原样带过来 |
| 测试基准 | 4B 验收时审查方在 Git Bash 下的结果（`44cec94`）：后端 124 项加 56 个子测试，Runner 87 项（跳过 1 项），节点 3 项，前端 `tsc -b`、构建与 `node --test tests/`（2 项）通过。切出分支后、动代码前请自己再跑一遍并记下 |
| 未入库的文件 | `docs/runner/phase5-plan.md`、本文。请把它们和 `docs/runner/roadmap.md` 阶段 5 那一行的修改（改成「分两批：5A 分区与集成测试，5B 清理；方案见 phase5-plan.md」）作为这一批的第一个提交（T0） |
| 不要提交 | 仓库根目录的 `.codex/`、`testbed/` |

方案交给你之前，审查方已经对照 `44cec94` 的代码核对过行号和引用关系。你读的时候仍然发现含糊或与代码对不上的地方，先问，不要自己选一种解释往下写。

## 3. 开工前的预检

T6 的整体集成测试依赖 git 的本地传输，你的沙箱以前跑不了它。在工作仓库根目录执行：

```powershell
python testbed\make_testbed.py build --force
git clone --mirror testbed\origin.git "$env:TEMP\polylogue-preflight.git"
cd polylogue-2.0-github\backend
C:\Users\17496\polylogue-src\review\venv\Scripts\python.exe -m pytest -q tests\test_runner_handoff.py tests\test_runner_roles.py tests\test_runner_model_loop.py
```

做完删掉 `$env:TEMP\polylogue-preflight.git`。前端再确认一次：

```powershell
cd ..\frontend
npm ci
npm run typecheck
npm run build
node --test tests/
```

预检不过时，找负责人在普通 PowerShell 里替你跑（命令见第 8.3 节）。不要为了让测试变绿而改测试，不要把真实的 git 传输换成模拟，不要跳过用例。问题解决之前可以先做 T1–T5。

## 4. 环境限制

| 限制 | 对本批的影响 |
| --- | --- |
| 真实 Codex、真实浏览器加真实后端的两人流程在你的环境里跑不了 | 方案 C8、C9 由审查方实测。你用模拟模式核对界面 |
| 模拟模式 | `frontend` 下设环境变量 `VITE_MOCK=1` 后 `npm run dev`。能开浏览器就在模拟模式里把两区走一遍；开不了就用 Node 调模拟接口核对，报告里写清楚用的是哪种 |
| 你的沙箱里后端 TestClient 曾卡在本地套接字初始化 | T6 可能要请负责人在普通 PowerShell 里跑，如实写进报告 |
| 全局 Python 没有 pytest 和后端依赖 | 后端测试用 `C:\Users\17496\polylogue-src\review\venv\Scripts\python.exe`。这个目录属于审查方，只用解释器，不要装包或改文件 |
| 系统代理在 `127.0.0.1:7890` | 访问本机后端时 httpx 要 `trust_env=False`，curl 要 `--noproxy '*'` |
| 测试耗时波动大，后端偶尔有 1 项因清理临时目录报 `WinError 32` | 慢不等于有问题；`WinError 32` 重跑即过 |

## 5. 既有行为保护

5A 只是把房间页拆开，下面这些已经验收过的行为必须原样保留。拆组件时**搬代码，不改逻辑**。要改的话先在报告里提出来。

| 行为 | 出处 |
| --- | --- |
| 只能 `@` 自己的 Runner Agent；离线的不可选；发送时去掉 `@名称`；同一内容重试复用同一个 `client_id` | `WorkComposer.tsx` 的 `runMode` 路径（阶段 3 验收 C8） |
| 「接着做」：提示条、只列远端一致的自己的 Agent、唯一候选自动选中 | `WorkComposer.tsx` 112–129 行 |
| 运行卡片的拉取命令、开 PR 链接、取消、未推送原因、借用标注 | `RunCard.tsx` |
| 运行过程的事件补拉和增量 | `AgentRunPanel.tsx` 的 `Timeline` |
| Runner Agent 的新建、编辑、删除、借用模型选择、示例分工说明 | `RunnerAgents.tsx`（N4 之外不改） |
| 共享记忆的版本、修改者、历史 | `MemoryPanel.tsx` |
| 附件上传、拖放、粘贴截图、按 Agent 投递、私有附件只能交给自己的 Agent、文件预览 | `WorkComposer.tsx` 发帖路径、`Files.tsx` |
| 离线发件箱、预算拦截、接力 | `WorkComposer.tsx`、`state/outbox` |
| 大厅阶段 | `Lobby.tsx` |

不要改的文件：`backend/app/`、`runner/`、`node/` 下的全部文件（方案 C2）；已有测试的断言；`C:\Users\17496\polylogue-src\review\` 里的任何文件（只读）。

## 6. 规则

1. **一个任务一个提交**，按方案第 8 节的 T0–T7。T6 可以提前。
2. **提交的署名**：
   - 作者用仓库已配置好的 `user.name` 和 `user.email`，直接提交，不要改配置。
   - 不加任何 AI 署名：不写 `Co-Authored-By: Claude`、`Co-Authored-By: GPT` 之类，不以任何形式把 AI 列为作者或贡献者。
   - **每个提交的末尾都要有下面这一行**，一字不差，前面留一个空行：

     ```text
     Co-authored-by: zwb2944621193-gif <309575342+zwb2944621193-gif@users.noreply.github.com>
     ```

     可以用 `git commit --trailer "Co-authored-by: zwb2944621193-gif <309575342+zwb2944621193-gif@users.noreply.github.com>"`。提交后用 `git log -1 --format=%B` 确认。
   - 历史上的提交不要改写。
3. **提交说明**：标题一行，说清这次提交让系统多了什么，例如 `T2: Give Runner Agents their own Work area in the room`。**正文 2 到 5 行**（4B 有 7 个提交只写了一行，T6 没写正文，这次请补足）。与方案不一致的地方单独一行，以「偏离：」开头，写进那个提交的说明里，不只写在交接文档里。测试结果不写进提交说明。
4. **不推送，不开 PR。** 由负责人做。请在报告里替他拟好 PR 的标题和 3 到 6 行的描述。
5. **方案第 4 节是界面边界。** 要加页签、改地址、改两区的分工，先问。
6. **去繁就简。** 方案没写的不要顺手加：不要做已读回执、通知推送、新的状态管理库、新的样式体系；不要删 5B 的后端代码。觉得缺了什么，在报告里提出来。
7. **没有实测过的不要写成已验证。**

## 7. 完成后怎么交回

全部任务提交后，把 `handoff.md` 第 0 节更新到当前状态（把 4B 那一节归档到下面），并给负责人一份简短报告：

- 每个任务的提交号（`git log --reverse --oneline feat/runner-phase4-model..HEAD` 的输出）。
- 四套测试的结果，写明项数、在哪个终端跑的、哪些因沙箱没能跑。
- `git diff --stat feat/runner-phase4-model..HEAD -- polylogue-2.0-github/backend/app polylogue-2.0-github/runner polylogue-2.0-github/node` 的输出（应为空）。
- 方案第 9 节 C1–C10 里，哪些你核对过（怎么核对的），哪些留给审查方。
- 模拟模式下两区各走了哪些操作，是浏览器还是 Node。
- 第 5 节的每一行，你怎么保证它没变。
- 所有标注为「偏离」的地方。
- 拟好的 PR 标题和描述。

## 8. 需要负责人手动做的事

下面的命令都在普通的 Windows PowerShell 里执行，一行一条（本机的 PowerShell 5.1 不支持 `&&`）。

### 8.1 开工前

1. 按 [review-phase4b.md](review-phase4b.md) 第 5 节，把验收文档和路线图提交到 `feat/runner-phase4-model`。4B 的 PR 等 C10 修好后再开。
2. 方案第 11 节的八条已全部同意（2026-12-08），不用再回复。

### 8.2 可选：自己把文档提交成第一个提交

默认由实现方做。想自己做的话（要在上面第 1 步之后，并先改好 `roadmap.md` 阶段 5 那一行）：

```powershell
cd "C:\Users\17496\Documents\Codex\2026-12-06\new-chat-2\Polylogue"
git switch -c feat/runner-phase5-workchat feat/runner-phase4-model
git add polylogue-2.0-github/docs/runner/phase5-plan.md
git add polylogue-2.0-github/docs/runner/handoff-astra-phase5.md
git add polylogue-2.0-github/docs/runner/roadmap.md
git commit -m "Plan the Work and Chat areas of Runner phase 5" -m "Add the plan and the implementer handoff for splitting the room into Work and Chat and removing legacy entries." --trailer "Co-authored-by: zwb2944621193-gif <309575342+zwb2944621193-gif@users.noreply.github.com>"
git log -1 --format=%B
```

`git status --short` 此时应该只剩 `?? .codex/`。

### 8.3 实现方的沙箱跑不了时：替它跑预检和测试

预检：

```powershell
cd "C:\Users\17496\Documents\Codex\2026-12-06\new-chat-2\Polylogue"
python testbed\make_testbed.py build --force
git clone --mirror testbed\origin.git "$env:TEMP\polylogue-preflight.git"
cd polylogue-2.0-github\backend
C:\Users\17496\polylogue-src\review\venv\Scripts\python.exe -m pytest -q tests\test_runner_handoff.py tests\test_runner_roles.py tests\test_runner_model_loop.py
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
node --test tests/
```

把每条命令最后几行的输出贴给实现方。

### 8.4 验收通过后：推送并开 PR

```powershell
cd "C:\Users\17496\Documents\Codex\2026-12-06\new-chat-2\Polylogue"
git switch feat/runner-phase5-workchat
git status --short
git log --oneline feat/runner-phase4-model..HEAD
git push -u origin feat/runner-phase5-workchat
```

4B 合并进 `main` 之后再开 5A 的 PR，这样差异里只有 5A 的提交。推送后在浏览器里打开下面的地址：

```text
https://github.com/Polylogue-Hub/Polylogue/compare/main...feat/runner-phase5-workchat?expand=1
```
