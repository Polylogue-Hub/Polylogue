# 第三阶段验收结果

> 验收：Fable（审查会话）　实现：GPT Astra 6.2
> 对象：`feat/runner-phase3` @ `ec410c4`（基线 `a35ebed`，共 10 个提交）　日期：2026-12-07
> 依据：[phase3-plan.md](phase3-plan.md) 第 9 节

## 1. 结论

**通过，可以推送并开 PR。** C1–C11 全部成立，没有需要返工的问题。第 3 节有五条不阻断合并的建议。

## 2. 逐条结果

| # | 结果 | 依据 |
| --- | --- | --- |
| C1 | 通过 | 审查方在 Git Bash 下重跑：后端 98 项加 31 个子测试、Runner 76 项（另跳过 1 项仅 POSIX）、节点 3 项通过；前端 `typecheck` 与 `build` 通过。已有测试没有删减，改动的断言只有方案 6.2 允许的那一条（四种写法改五种） |
| C2 | 通过 | `test_runner_agents.py`；另用探针核对了名称（全角空格、制表符、换行、`@`、17 字被拒；`|`、反引号、表情可用）、分工说明 2000 与 2001 字、空模型、多余字段、同名与跨成员同名、8 个上限 |
| C3 | 通过 | 探针：把 Agent 建在或改到别人的 Runner 上、改删调用别人的 Agent、经另一个房间的路径访问，全部被拒。代码里 Agent 的查找同时核对房间和主人，运行的设备只取自发起人自己的 Agent |
| C4 | 通过 | `test_plan_implement_review_and_rework_on_one_task_branch` |
| C5 | 通过 | `test_dispatch_keeps_exact_prompt_and_original_role_after_edit_and_delete` |
| C6 | 通过 | 设备协议的模型、`FEATURES`、协议夹具相对 `a35ebed` 没有改动。实测：`a35ebed` 的 Runner 连新服务端，完成了真实链路里的规划和检测两步 |
| C7 | 通过 | `test_direct_prompt_and_cross_interface_idempotency` |
| C8 | 通过 | 两个成员各一个浏览器（无头 Chrome）连真实后端，逐项见 2.1 |
| C9 | 通过 | Runner 单元测试；另用 14 种文本在每个切分点和 200 组随机切分下比较「整块清洗」与「分批到达」，结果全部一致，见 2.2 |
| C10 | 通过 | GitHub 测试仓库、两个成员、两个 Runner、真实 Codex，见 2.3 |
| C11 | 通过 | `git diff --stat a35ebed..ec410c4` 不含所列文件 |

提交规则：10 个提交都没有 AI 署名，末尾都有约定的 `Co-authored-by` 行，标题有内容，正文两行。

### 2.1 浏览器实测（C8）

| 检查 | 结果 |
| --- | --- |
| 甲、乙各建一个 Runner Agent，对方的「其他成员的 Agent」里出现它和分工说明 | 是 |
| 甲输入 `@`，列表里先是自己的 Runner Agent（带设备名），再是模型 Agent | 是 |
| 甲选中后发送，两边的对话流都出现卡片，状态从「已领取」变到「已完成」 | 是 |
| 卡片上的任务文字不含 `@名称` | 是 |
| 发送后输入框清空、退出运行状态；再发一条普通消息，是帖子，不产生运行 | 是 |
| 乙的 `@` 列表里没有甲的 Agent | 是 |
| 乙点「接着做」：出现「接着任务 … （上一步：规划L · Host）」；只列出仓库一致的那个 Agent 并自动选中，绑定另一个仓库的不出现，模型 Agent 不可点 | 是 |
| 乙发送后，甲这边出现第二张卡片，同一个任务号，交接文档是 `02.md` | 是 |
| 「查看过程」打开抽屉的「运行」页 | 是 |

没有在浏览器里测的：删除 Agent 的确认框、离线 Agent 的显示、超过 20 次运行。

### 2.2 清洗探针（C9）

- Git Bash 写法（含大小写不同）、配置目录在主目录之外、带令牌的地址，都被清洗；超过 1024 字符的不清洗，两种到达方式结果相同。
- `://` 后面跟 3000 个字符而没有 `@`：增量全部发出，没有被压住。
- 以冒号结尾的一批文字（如「结论:」）会留到下一批或条目结束时发出，不丢。
- 4 MB 的对抗文本清洗用时 0.22 秒。

### 2.3 真实链路（C6、C10）

仓库 `Polylogue-Hub/polylogue-testbed`，任务分支 `polylogue/arun/9f197e18`，模型 `gpt-5.6-luna`。

| 步 | 谁 | Runner | 结果 |
| --- | --- | --- | --- |
| 规划 | 甲 | `a35ebed`（旧版） | 成功。只有一个提交，只含 `01.md`，没有改代码。方案里有 12 条验收标准 |
| 执行 | 乙 | `ec410c4` | 成功，190 秒。一个代码提交加 `02.md`。回复按分工说明写了测试结果、不一致处和未验证的部分 |
| 检测 | 甲 | `a35ebed`（旧版） | 成功，108 秒。第一行是「结论：需要返工」，指出执行方提交了 `__pycache__`、完整测试没跑通。`03.md` 的「任务」一节末尾有角色名和分工说明全文 |

**规划和检测有没有改代码**：规划没有。检测没有改源码，但它运行测试时重新生成了两个 `.pyc` 文件，而这两个文件已被执行方提交进仓库，所以检测这一步多了一个代码提交。原因是测试仓库没有 `.gitignore`，Runner 会提交 Agent 留下的全部改动。见建议 N1。

远端的这条任务分支我留着作为证据，没有开 PR。

## 3. 建议（不阻断合并）

| # | 内容 | 建议 |
| --- | --- | --- |
| N1 | 仓库没有 `.gitignore` 时，Agent 运行测试产生的文件会被提交，「不改代码」的检测步骤因此也会产生代码提交 | `runner/README.md` 里加一句：共享仓库要有 `.gitignore`。不建议现在让 Runner 自己过滤 |
| N2 | `mock` Driver 的做法与方案 T5 的字面不同：方案写「在提示词里找到 `mock:`」，实现是「去掉接手提示后，提示词以 `mock:` 开头」。实现更稳（分工说明里出现 `mock:` 不会被当成指令，有测试），但提交说明里没有标「偏离」 | 接受，不用改代码 |
| N3 | `ssh://git@github.com/…` 这类地址里的 `git@` 也会被清洗掉，显示成 `ssh://github.com/…` | 只影响显示，接受 |
| N4 | 「运行」页里建 Agent 的表单，设备列表只在打开时取一次。期间新登记的设备要切换一次页签才出现 | 阶段 5 改界面时一并处理 |
| N5 | 交回的材料里缺两样：各任务的提交号（`handoff.md` 第 0 节只写了内容）、拟好的 PR 标题和描述；Git Bash 下的测试结果因沙箱没跑成 | 提交号见下表，PR 文字见第 4 节，Git Bash 的结果由本次验收补上 |

提交号：文档 `d82e861`、T1 `9789922`、T2 `036a6a6`、T3 `023465e`、T4 `9bbfa43`、T5 `3167202`、T6 `9cfbd0c`、T7 `60ef61f`、T8 `21b6d58`、T9 `ec410c4`。

## 4. 给负责人的 PR 文字

标题：`Runner phase 3: member-defined Runner Agents and plan → implement → review on one task branch`

描述：

```text
Members give their own Runner Agents a name and a role, start them with @ in the
conversation, and continue each other's work on the same task branch.

- Runner Agents per room (name, role, device, workspace, driver, model); members run only their own
- Runs appear as cards in the conversation with the handoff document, pull commands and "continue"
- The role text is appended to the task by the server; the device protocol is unchanged
- Runner: POLYLOGUE_RUNNER_HOME, redaction of Git Bash paths and credentials in URLs

Verified with two members, two Runners and real Codex on a GitHub test repository.
```

## 5. 验收用的东西

都在 `C:\Users\17496\polylogue-src\review\`：`p3`（`ec410c4` 的 worktree）、`p3scripts`（接口探针和清洗探针）、`p3run`（真实链路的脚本与三次运行的记录 `c10-*.json`、浏览器脚本和截图在 `web/`）。
