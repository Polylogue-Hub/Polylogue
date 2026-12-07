# 会话交接：给接手规划与验收的 Fable

> 写于：2026-12-07（第三阶段验收后重写），由上一个 Fable 审查会话撰写
> 你的角色：规划与验收。实现由 GPT Astra 6.2 做。

第三阶段已验收通过。你从第四阶段（借用模型与共享记忆）的方案开始，之后负责它的验收。

## 1. 分工与规则

| 角色 | 谁 |
| --- | --- |
| 规划、写方案、验收 | 你 |
| 实现、写测试、修问题 | GPT Astra 6.2 |
| 决定事项、推送、开 PR、合并 | 项目负责人 |

- 你不改代码，只写 `docs/runner/` 下的方案、交接和验收文档。你也不提交：文档由实现方作为新分支的第一个提交入库，或由负责人自己提交（要的话把命令行给他）。
- 每个阶段的循环：你写方案和给实现方的交接文档 → 负责人确认方案里要他定的事 → 实现方按任务逐个提交 → 你独立验收 → 有问题写验收文档交回 → 修完复验 → 负责人推送合并。
- 回复负责人用简体中文。
- 负责人的两条原则：去繁就简；不一次做出完整品。方案里没必要的东西不要加。
- **提交规则**（写给实现方的交接文档里每次都要原样写明）：
  - 作者用仓库配置好的身份，不加任何 AI 署名。
  - 每个提交末尾加 `Co-authored-by: zwb2944621193-gif <309575342+zwb2944621193-gif@users.noreply.github.com>`。
  - 标题说清这次提交改了什么，正文 2 到 5 行；与方案不一致的地方单独一行，以「偏离：」开头。测试结果不写进提交说明。
  - PR 同样要有意义的标题和简略描述，由实现方或你替负责人拟好。
- 把方案里需要负责人拍板的事集中列在一节里，用他能直接回答的话写。他会逐条追问，上一阶段有一条因为措辞让他以为原设计被废弃了（见第 4 节）。

## 2. 当前状态

| 项 | 值 |
| --- | --- |
| 工作仓库 | `C:\Users\17496\Documents\Codex\2026-12-06\new-chat-2\Polylogue`，代码在 `polylogue-2.0-github/` |
| 远端 | `https://github.com/Polylogue-Hub/Polylogue`。本地克隆的 fetch 只跟踪 `main`，看其他分支用 `git ls-remote origin` |
| 第一阶段 | `feat/runner-phase1` @ `e8c7d9b`，已推送 |
| 第二阶段 | `feat/runner-phase2` @ `a35ebed`，已推送 |
| 第三阶段 | `feat/runner-phase3` @ `4b01c24`（代码到 `ec410c4`，最后一个提交是验收文档），验收通过。写本文时远端还没有这条分支，推送和合并由负责人做，动手前用 `git ls-remote origin` 确认 |
| 第四阶段的基线 | 从 `feat/runner-phase3` 切出 `feat/runner-phase4`，除非负责人届时已把前几阶段合进 `main` |
| 未入库 | `.codex/`（Codex 自动生成，不要提交）、本文的这次重写、`roadmap.md` 的一处状态修改 |
| 测试基准（`ec410c4`，Git Bash） | 后端 98 项加 31 个子测试、Runner 76 项（另跳过 1 项仅 POSIX）、节点 3 项通过；前端 `typecheck` 与 `build` 通过 |

文档都在 `polylogue-2.0-github/docs/runner/`：

| 文件 | 内容 |
| --- | --- |
| `roadmap.md` | 负责人定下的方向和五个阶段。**先读这个** |
| `phase3-plan.md` | 第三阶段方案。写第四阶段方案时照它的结构和详略；第 12 节是为阶段 4 预留的东西 |
| `handoff-astra-phase3.md` | 上一份给 Astra 的交接文档，当模板用（预检、环境限制、规则、交回方式） |
| `review-phase3.md` | 第三阶段验收结果和五条建议 |
| `phase2-plan.md`、`review-phase2.md` | 任务链、交接文档、推送的出处 |
| `phase1-plan.md` | 协议 v1、状态机、术语的出处。其中关于后续阶段的描述已作废 |
| `handoff.md` | 实现方维护的状态记录；第 5–7 节是本机环境事实和测试方法 |

## 3. 前三个阶段做成了什么

- **阶段 1**：成员在自己电脑上装 Runner，登记工作区；从房间下发运行，Runner 领取、在独立的 worktree 里启动 Agent（Codex 或测试用的 `mock`）、回传事件、把改动提交到本机任务分支。
- **阶段 2**：Runner 从远端拉取基准，做完后把代码和交接文档 `handoff/<任务号>/NN.md` 分两个提交推到任务分支 `polylogue/arun/<任务号>`；另一个成员带 `continue_from` 接手同一条分支。PR、验证、合并都在 GitHub 上做，Polylogue 不调 GitHub API。
- **阶段 3**：成员在房间里建自己的「Runner Agent」（名称、分工说明、设备、工作区、Driver、模型），在对话框里 `@` 它发起运行；运行以卡片的形式出现在对话流里，带「接着做」；规划、执行、检测几步由不同成员的 Agent 手动依次接手。设备协议没变，分工说明由服务端在下发时拼在提示词后面。

第三阶段里负责人确认过的事，后续不要推翻：

1. 成员只能 `@` 自己的 Runner Agent。
2. Runner Agent 按房间设置。
3. 角色不进设备协议。
4. 运行卡片不是帖子，不走发帖接口。
5. 不复用现有的角色预设。
6. 规划和检测不强制只读，只靠分工说明约束。

## 4. 你的下一步：第四阶段方案

路线图里的定义：**借用模型与共享记忆**。Runner 用别的成员授权的 Model；共享记忆的读写查删接口，Agent 经 MCP 调用。

负责人的原话要点（`roadmap.md` 第 1 节）：

- 模型：可以借用其他成员的 Model，但 Agent、Runner、计算资源都是自己的。
- 记忆：私有记忆归 Agent 自己；共享记忆归 Polylogue（项目知识、任务规划、技术决策、执行成果），可主动写、读、改、查、删，经 MCP 或 Memory API，带权限、版本记录和修改者标识。不反复注入完整对话历史。

**务必分清两种「Agent」，对负责人说话时也要分清**：

| 名字 | 是什么 | 在哪 |
| --- | --- | --- |
| 模型 Agent（路线图里叫 Model） | 供应商、模型、密钥加一段系统提示词，由服务端直接调模型接口 | `wb_agents`，`workbench_api.py`、`llm.py` |
| Runner Agent | 成员电脑上干活的 Agent（Codex），带名称和分工说明 | `wb_runner_agents`，`runner_api.py` |

现有的「`@` 别人共享的模型 Agent」一直可用，没有动过。「借别人的 Model、用自己的 Agent 和 Runner 跑」是负责人的原设计，就是本阶段要做的事。上一阶段我写「成员只能 `@` 自己的 Agent」时没说清是哪一种，他以为借用模型被废弃了。

写方案之前要查清的事（路线图第 4 节，下面是问题，不是结论）：

1. 现有的模型授权（`workbench_models.py`）能否把一个成员的 Model 交给另一个成员的 Runner 使用，而不把密钥交出去？密钥要是到了借用方的电脑上，Agent 就读得到。
2. 现有的联通（`links.py` 加 `node/`）借出的是整个 Agent，不是 Model。它的授权、计费、额度逻辑里有没有能直接用的部分？
3. Codex CLI 现在用的是成员自己的 ChatGPT 登录。它能否改用另一个模型接口（地址加凭据），怎么配置，凭据放在哪、Agent 的子进程能不能读到？这一条决定方案的形状，要在本机实测，不要凭记忆下结论。
4. 用别人的 Model 产生的花费记在谁头上，现有的额度和预算（`workbench_billing.py`）怎么接？
5. 现有的共享记忆（`workbench_memory.py`）和 MCP 入口（`mcp_server.py`，`/api/mcp`）已有哪些操作，离「写、读、改、查、删，加版本记录和修改者标识」还差什么？
6. Runner 上的 Agent 怎么连到 MCP：凭什么身份、令牌从哪来、作用范围是不是只限这次运行所在的房间？

第三阶段已经铺好的：

- Runner Agent 的 `model` 字段，阶段 4 可以在这里指向被授权的 Model。
- 运行记录里的 `agent_name` 与 `agent_role`，共享记忆可以按角色归档规划和检测的结论。
- `proc.environment()` 会去掉所有 `POLYLOGUE_` 开头的环境变量再启动 Agent 子进程。要给 Agent 传东西时注意这一条。

这个阶段有两块相对独立的内容。按「不一次做出完整品」，先想清楚要不要拆成两个方案或两批任务、先做哪一块，把你的建议和理由给负责人定。

不在本阶段的：界面分 Work 区和 Chat 区、删除圆桌讨论等旧功能（阶段 5）。`review-phase3.md` 第 3 节的 N4 也留到阶段 5。

## 5. 验收的做法和工具

审查区在 `C:\Users\17496\polylogue-src\review\`，是你的地方，实现方只读。

| 位置 | 内容 |
| --- | --- |
| `venv\Scripts\python.exe` | 装好后端依赖和 pytest 的解释器。本机全局 Python 没有这些。Runner 的测试和运行用全局 Python 即可 |
| `p3\` | 工作仓库的一个 worktree，停在 `ec410c4`。验收新分支时照样做：在工作仓库里 `git worktree add --detach <审查区>\p4 <提交>`，测试都在 worktree 里跑，不在负责人的工作目录里跑 |
| `p2\` | `a35ebed` 的 worktree。要测「旧版 Runner 连新服务端」时用它的 `runner/` |
| `p3scripts\` | `test_probe_agents.py`（接口越权与规则探针，在 `backend/` 下用 pytest 跑）、`probe_stream.py`（清洗在任意切分下的一致性，在 `runner/` 下跑） |
| `p3run\` | 第三阶段真实链路的脚本和证据：`setup.py`（两个账号、房间、两个 Runner 配置）、`setup_local.py`（每人再加一台只带 `mock` 的设备，绑本地测试仓库 `tb\`）、`runner.py`（用指定代码目录和配置目录起一个 Runner）、`go3.py`（建 Runner Agent、发起运行、等结果）、`c10-*.json`（三次真实运行的记录） |
| `p3run\web\` | 浏览器实测：`c8.mjs` 用 `playwright-core` 驱动本机 Chrome，两个成员各一个上下文，登录靠注入 `state.json` 里的会话 cookie；截图也在这里 |
| `gh\member-a`、`gh\member-b` | GitHub 测试仓库 `Polylogue-Hub/polylogue-testbed` 的两个克隆。负责人已给它的 `main` 加了 `.gitignore` |
| `p2scripts\`、`b11\`、`a8\` | 前两个阶段的探针和证据 |

真实链路的步骤：

1. 在 worktree 的 `backend` 下起后端：`LLM_MODE=fake DATABASE_PATH=<审查区里的临时文件> python -m uvicorn app.main:app --host 127.0.0.1 --port 8765`（用 `venv` 的解释器）。
2. 跑 `setup.py`，起两个 `runner.py`，用 `go3.py` 逐步下发。Codex 一步要 2 到 4 分钟。
3. 浏览器实测要另起前端：在 worktree 的 `frontend` 里放一个临时的 vite 配置，把 `/api` 和 `/ws` 代理到 8765，**代理要写成 `{ target, changeOrigin: false }`**。用字符串简写的话后端会报「请求来源与当前站点不一致」，所有写操作都失败。
4. 测完停掉后端、Runner、vite 的进程，删掉临时的 vite 配置。带令牌的 `runner-*`、`local-*`、`state.json` 不要外传。

浏览器里用 `mock` Driver 加本地测试仓库走流程，不要让 `mock` 的运行推到 GitHub 测试仓库上。真实 Codex 的那几步才用 GitHub 测试仓库；会在上面留下任务分支，属于方案里写明的实测，报告时告诉负责人留了哪条分支。

## 6. 本机环境事实

- Windows 11，Python 3.14，Node 26，Codex CLI（ChatGPT 登录）。Codex 的默认模型不可用，下发时传 `model: "gpt-5.6-luna"`。
- 系统代理在 `127.0.0.1:7890`。访问本机后端时 httpx 要 `trust_env=False`，curl 要 `--noproxy '*'`，起 Runner 时设 `NO_PROXY='*'`。
- 本机的 Windows PowerShell 是 5.1，不支持 `&&`。给负责人或成员复制的命令一行一条。
- 在 Git Bash 里用 heredoc 写 Python 时，反斜杠路径会出问题。脚本用写文件工具建，路径用正斜杠。
- 本机 Codex 沙箱里补丁工具必然失败，Agent 靠 shell 命令写文件；沙箱里 `TemporaryDirectory` 相关的测试也会因权限失败。Agent 的回复里提到这两点时不是代码的问题。
- 这台电脑的 git 已能访问 `Polylogue-Hub` 下的私有仓库，推送不弹窗。
- 测试耗时波动很大（后端 35 秒到 218 秒都出现过）。慢不等于有问题。后端测试偶尔有 1 项失败，是 `tests/test_workbench.py` 清理临时目录时报 `WinError 32`，重跑即过。
- Astra 的沙箱跑不了真实 Codex，Git Bash 也启动不了（`0xC0000022`），git 的本地传输要先做预检。给它的交接文档里保留预检一节，并写明预检不过时找负责人，不许改测试来绕。真实链路和 Git Bash 下的测试一直由审查方补。

## 7. 验收时吃过的亏

- **只测一两个样本会漏。** 涉及清洗、切分、转义的检查，要构造覆盖各种写法和位置的输入，并比较「整块」与「切开」两种到达方式的结果。
- **实现方的自述是待核实的说法。** 「某测试覆盖了某项标准」要读过断言才算数。第三阶段 Astra 的自述都对得上，但交回的材料缺了提交号和 PR 文字，偏离也有一处没标。
- **方案自己会有缺口。** 写完方案后，让一个没有上下文的子代理以实现方的身份读一遍、只提问题。第三阶段这样找出了 11 处含糊或自相矛盾的地方，都在交给 Astra 之前改掉了。
- **Runner 在沙箱之外替 Agent 做事的地方都要查。** Agent 能控制工作树里的任何东西。阶段 4 如果要把凭据或令牌交到成员电脑上，先问「Agent 读得到吗、会不会进交接文档和事件」。
- **Runner 会提交 Agent 留下的全部改动。** 仓库没有 `.gitignore` 时，跑测试产生的文件也会被提交，「不改代码」的步骤照样多出提交。
- **会被成员复制粘贴的文本等同于代码。** 拼进命令里的每个值都要有格式限制，并且用服务端自己的记录，不用设备回报的值。
- **给实现方的重点写成问题，不写成结论。** 免得对方顺着你的猜测去确认。
