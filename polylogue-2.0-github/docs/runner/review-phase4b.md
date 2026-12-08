# 阶段 4B 验收结果

> 验收：Opus 5.5（规划与验收会话）　实现：GPT Astra 6.2
> 对象：`feat/runner-phase4-model` @ `44cec94`（基线 `931781a`，共 8 个提交）　日期：2026-12-08
> 依据：[phase4b-plan.md](phase4b-plan.md) 第 9 节

## 1. 结论

**C10 未通过，其余全部通过。** 负责人实测：Runner、镜像、git 仓库都能正常配置，但借用模型的运行里 Agent 没有 shell 和 git 的权限，原因尚未查明，由负责人随后修复（见建议 N5）。C1–C9、C11、C12 没有需要返工的问题，第 3 节另有不阻断的建议。负责人决定先继续阶段 5 的开发，C10 修好后再合并本批。

## 2. 逐条结果

全部在审查 worktree（`44cec94`，Git Bash，Windows 11）里执行，没有在负责人的工作目录里跑。

| # | 结果 | 依据 |
| --- | --- | --- |
| C1 | 通过 | 后端 124 项加 56 个子测试通过（85 秒）；Runner 87 项通过，跳过 1 项（65 秒）；节点 3 项通过；前端 `tsc -b` 与生产构建通过，`node --test tests/` 2 项通过。交接里的两处异常都没有复现：后端 `test_a_runs_b_continues_a_continues_again` 的 `remote_unavailable` 单独重跑和全量重跑都通过；Runner 6 项 `git clone` 返回 128 在沙箱外不出现，归为沙箱环境问题。既有断言只改了 `test_runner_publish.py` 的一处（`features` 加 `"model"`），`test_codex.py` 只是新增用例 |
| C2 | 通过 | `test_runner_borrowing.py`：保存时依次得到 `runner_outdated`、`borrow_unavailable`、`borrow_protocol`；保存后 `model` 为空、`borrow_model` 形状正确，模型删除后只剩 `id`，改回本机模型后为空。发起时可用性先于房间预算和模型月度额度，两者都是 409 `budget_exhausted`，被拒时不建运行。领取下发不带新键，`model` 是上游模型 ID；查询接口返回快照，错误的租约得到 409；旧设备领取时借用运行以 `runner_outdated` 失败、继续领直接运行 |
| C3 | 通过 | `test_runner_gateway.py` 覆盖 4.6 检查表的 10 行和各行之间的先后：令牌先于大小和解析，大小、解析先于租约，租约（5 种写法、他人设备、未知运行、过期、已结束）先于 `model_not_borrowed`，撤销（未共享、发起人离开、暂停、删除）先于次数，次数先于两种预算，预算先于密钥。每次被拒都断言 `_model_requests` 不变、`wb_usage` 为空 |
| C4 | 通过 | 上游连接只设四个业务头，另有 HTTP 层必需的 `Content-Length`；`Host` 由 `http.client` 生成，交接已标为偏离。收到的 `Authorization` 不传给上游。请求体测试：`client_metadata`、`background`、客户端的 `model`/`store`/`stream` 被替换或丢弃，七种内置工具去掉、`function` 保留。`BODY_FIELDS`、`BUILTIN_TOOLS` 两个常量与方案原文逐项一致 |
| C5 | 通过 | 429、401、403、404、422、302、500 和超时的映射逐一断言，`error.message` 与方案定稿一致；422 的说明里密钥和 `base_url` 都被隐藏；事件流里密钥换成 `[已隐藏]`，`base_url` 保留；上游响应都被关闭。真实链路补充见 2.3 |
| C6 | 通过 | 读上游的单元测试：Runner 断开后继续读完并取最后一个用量事件；超出读取上限和读异常时都关闭连接并只记一次账（异常时记空用量）。用量记录的 `id`、归属人、发起人、运行号、模型名取当前记录、`cost_cny` 和三个 token 字段都有断言。上游不是 200 时不写用量 |
| C7 | 通过 | 从 399 开始，一次上游超时也把次数加到 400，下一次得到 402 `run_limit`，上游只被访问一次。真实链路里不可达上游的 30 次请求全部计数，见 2.3 |
| C8 | 通过 | `test_model_provider_only_changes_borrowing_launch`：不借用时仍是 `launch(["codex", "app-server"], cwd)`，与 `931781a` 的写法相同，不带环境变量；借用时只多五个 `-c` 和中转口令变量。`test_server_without_features_gets_the_phase1_hello_only` 没有改动并通过；第二次 `hello` 只在服务端有 `model` 时带 `features`。旧设备场景见 `test_legacy_runner_cannot_save_or_claim_a_borrowed_model` |
| C9 | 通过 | 真实 Codex 0.144.5 加本地测试模式的后端，见 2.1 |
| C10 | **未通过** | 负责人 2026-12-08 实测：Runner、镜像、git 仓库配置正常；运行中 Agent 没有 shell 和 git 的权限，原因未查明。运行记录不在审查区，审查方没有读到。修复由负责人跟进，见 N5 |
| C11 | 通过 | 两个成员、无头 Chrome、真实后端，见 2.2 |
| C12 | 通过 | `git diff --stat 931781a 44cec94` 不含第 5 节列出的任何文件 |

**方案第 10 节的七个问题。** Astra 的回答见 `handoff.md` 第 0 节。审查方独立核对了其中三条：问题 1（事务只包住第二次鉴权到计数加一，读请求体和访问上游都在事务外，见 `reserve_request`）；问题 6（`runner_gateway.py` 和 `model_relay.py` 没有任何日志或打印调用，中转口的 `log_message`、`handle_error` 都被置空）；问题 7（删除和撤销后转发得到 `403 model_revoked`，有测试）。问题 2–5 以测试为准，没有另做故障注入。

**提交规则。** 8 个提交的作者都是仓库配置的身份，没有 AI 署名，末尾都有约定的 `Co-authored-by` 行，标题说明了改动。正文偏短：7 个提交只有一行，T6 没有正文；Host 与 Content-Length 的偏离只写在 `handoff.md`，没有进提交说明。按规则历史保持原样，见建议 N2。

### 2.1 C9：真实 Codex 加本地测试模式

环境：后端 `LLM_MODE=fake`，外面包一层只记录元数据的中间件（请求头名称、请求体顶层键、本机凭据是否出现，只存布尔值）。Host 共享一个 `compatible` 模型，Bob 的 Runner（`44cec94` 的代码，Codex Driver）绑定本地裸仓库的克隆。

| 检查 | 结果 |
| --- | --- |
| 运行状态与最终消息 | `succeeded`，6 秒；最终消息与方案逐字一致：「（本地测试）借用模型的回复」 |
| 服务端收到的请求头 | `accept-encoding`、`connection`、`content-length`、`content-type`、`host`、`user-agent`、`x-polylogue-fencing`、`x-polylogue-runner`。没有 `Authorization`，没有任何 `x-codex-*` |
| 服务端收到的请求体顶层键 | `include`、`input`、`instructions`、`model`、`parallel_tool_calls`、`prompt_cache_key`、`reasoning`、`store`、`stream`、`tool_choice`、`tools`。没有 `client_metadata`（794 KB） |
| 本机凭据 | Codex 登录的 access、id、refresh 令牌、账户 ID 和安装标识，在请求头和**整个**请求体里都没有出现（比方案要求的顶层键更严） |
| 计数与记账 | `_model_requests` 为 1，`wb_usage` 和扣费记录都为空，符合测试模式「不写用量」 |
| 事件 | 两条预期内的警告：「Codex loads the device owner's user-level configuration.」和「Model metadata for `test-model` not found」（方案 2.2 第 1 条） |
| 推送的交接文档 | 检查了令牌、密钥、本机地址等关键词，没有命中 |

### 2.2 C11：浏览器

| 检查 | 结果 |
| --- | --- |
| Bob 新建 Runner Agent：「模型来源」有「本机 Codex 登录」「借用房间里的模型」两项，可选模型列出「HostModel · Host」 | 是 |
| 保存后 Bob 的卡片显示「模型：HostModel（借用 Host）」；Host 在「其他成员的 Runner Agent」里看到同样的标注 | 是 |
| Bob 在发言框 `@借用B` 发送，真实 Codex 运行到「已完成」，最终消息是测试模式的那句；两人的运行卡片都显示「模型：HostModel（借用 Host）」 | 是 |
| 改回「本机 Codex 登录」后卡片显示「默认模型」，接口里借用字段清空；再改回借用，重开编辑表单回填「借用房间里的模型」和原模型 | 是 |
| 页面报错、表单报错 | 无 |

### 2.3 补充：真实模式下的不可达上游

为 C10 准备脚本时，用真实模式的后端和一个地址不可达的占位模型空跑了两次。Codex 重连 5 次后失败，运行以 `driver_failed` 结束，说明是「unexpected status 502 Bad Gateway: Could not reach the provider of this model」。30 次转发全部计数，没有写用量，运行卡片带借用标注。这与方案 2.2 第 10 条和 4.6 的映射一致。

## 3. 建议（不阻断合并）

| # | 内容 | 建议 |
| --- | --- | --- |
| N1 | 测试里有四个小缺口：保存和发起时 4.2 第 2 行只测了「未共享」，没测「模型不存在」和「房间里未启用」（转发口测了，两处共用 `active_model`）；白名单里除 `input`、`tools` 外的 9 个键没有断言会透传；用量里非法值被丢弃的分支没有真正走到（非法值那条不是最后一条）；「其他 4xx」说明截到 1000 字没有测试 | 实现与方案一致，风险低。不要求补，阶段 5 碰到这些文件时顺手补 |
| N2 | 提交正文偏短，偏离没有写进提交说明（见第 2 节末） | 历史不改。阶段 5 的交接再强调一次 |
| N3 | 每次借用运行都有两条警告（个人配置、模型元数据），成员可能以为出错 | 接受。可在阶段 5 的运行卡片里把警告折叠 |
| N4 | `roadmap.md` 里 4B 还写着「待实现」 | 本次已改（未提交），随本文一起提交 |
| N5 | C10 的「Agent 没有 shell 和 git 权限」。C9、C11 的运行只回一句话，没有用到工具，所以这条路径此前没被实测覆盖 | 排查时可以先分清是哪一层：①不借用、同一台电脑同一个工作区跑同样的任务，也没有权限的话，是本机 Codex 沙箱的问题，与 4B 无关；②只有借用时出现的话，看上游是否忽略或拒绝了 Codex 的 `namespace`、`custom` 类工具（风险 S1），模型因此以为自己没有 shell；③核对转发口去掉的七种内置工具和白名单有没有误伤 shell 相关的工具定义。修复如果改了 4B 的代码，审查方复验 C3–C8 和 C10 |

## 4. C10：请负责人实测

目的：两个成员、真实 Codex、真实 Responses 上游，乙借用甲的模型完成一次改代码的运行，花费记在甲名下。脚本在 `C:\Users\17496\polylogue-src\review\p4brun\c10\`，已空跑通过。密钥只由你在界面里填，脚本不读密钥。PowerShell 每条命令一行。

**终端 1：后端（真实模式，新库）**

```powershell
Set-Location 'C:\Users\17496\polylogue-src\review\p4b\polylogue-2.0-github\backend'
$env:LLM_MODE='real'
$env:ADMIN_INVITE_CODE='CTENADMN'
$env:DATABASE_PATH='C:\Users\17496\polylogue-src\review\p4brun\c10\c10.db'
& 'C:\Users\17496\polylogue-src\review\venv\Scripts\python.exe' -m uvicorn app.main:app --host 127.0.0.1 --port 8765
```

**终端 2：建两个账号**

```powershell
Set-Location 'C:\Users\17496\polylogue-src\review\p4brun\c10'
& 'C:\Users\17496\polylogue-src\review\venv\Scripts\python.exe' setup.py 'C:\Users\17496\polylogue-src\review\p4b\polylogue-2.0-github\runner' accounts
```

**终端 3：前端**

```powershell
Copy-Item 'C:\Users\17496\polylogue-src\review\p4brun\c10\vite.review.config.mjs' 'C:\Users\17496\polylogue-src\review\p4b\polylogue-2.0-github\frontend\'
Set-Location 'C:\Users\17496\polylogue-src\review\p4b\polylogue-2.0-github\frontend'
$env:NO_PROXY='*'
npx vite --config vite.review.config.mjs
```

**浏览器**：打开 `http://127.0.0.1:5184`，用 `c10_jia` / `C10-Jia-Strong-1` 登录（甲）。在「团队」页新建一个模型：服务商选支持 Responses 协议的（建议 OpenAI 官方或 APIKEY.FAN），填模型 ID 和密钥，保持「共享」打开。甲只建这一个模型。

**终端 2：建房间、登记乙的 Runner**

```powershell
& 'C:\Users\17496\polylogue-src\review\venv\Scripts\python.exe' setup.py 'C:\Users\17496\polylogue-src\review\p4b\polylogue-2.0-github\runner' room
```

**终端 4：乙的 Runner（真实 Codex）**

```powershell
Set-Location 'C:\Users\17496\polylogue-src\review\p4brun'
$env:NO_PROXY='*'
python runner.py 'C:\Users\17496\polylogue-src\review\p4b\polylogue-2.0-github\runner' 'C:\Users\17496\polylogue-src\review\p4brun\c10\runner-b'
```

**终端 2：发起运行并汇总**（运行一般 2–6 分钟）

```powershell
& 'C:\Users\17496\polylogue-src\review\venv\Scripts\python.exe' go.py
& 'C:\Users\17496\polylogue-src\review\venv\Scripts\python.exe' report.py 'C:\Users\17496\polylogue-src\review\p4brun\c10\c10.db'
```

**通过的标准**

1. `go.py`：状态 `succeeded`，借用标注是甲的模型，改动包含 `calc.py` 和 `test_calc.py`（交接文档另算一次提交）。
2. `report.py`：归属人是「甲」，发起人是「乙」，用量记录至少一条，tokens 大于 0。花费估不出价时显示「未估价」，按方案 S2 属于预期。
3. 浏览器里甲打开「用量」页，这个模型那一行写着「甲 扣费」；房间里乙的运行卡片写着「模型：…（借用 甲）」。

**要告诉我的**：服务商和模型 ID、`go.py` 与 `report.py` 的输出。`c10-run.json` 留在原地，我直接读。运行失败时同样告诉我，特别留意上游是否拒绝 `namespace` 类工具（风险 S1）或请求远程压缩接口得到 404（风险 S5）。

**收尾**：在终端 1、3、4 按 Ctrl+C，删除 `frontend\vite.review.config.mjs`。`c10.db` 和旁边的 `workbench` 目录里有加密的密钥和解密用的材料，我读完结果后请删除。测试会在本地裸仓库 `p4brun\tb\origin.git` 里留下一条任务分支，不涉及 GitHub。

## 5. 给负责人的 PR 文字

标题：`Runner phase 4B: borrow a room member's model through your own Runner`

描述：

```text
Members can point their Runner Agent at a model another member shared in the room.
Codex still runs on the borrower's machine; the server keeps the key and relays Responses requests.

- Runner: a per-run relay on 127.0.0.1, so Codex never sees the device token or the model key
- Server: leased relay endpoint with a request whitelist, no paid built-in tools, 400 requests per run
- Usage is billed to the model owner with the borrower as caller; room budget and monthly quota apply
- Workbench: model source selector and borrowed-model labels on Runner Agents and run cards

Verified with real Codex against a local test upstream, in the browser, and with a real provider.
```

**提交验收文档**：现在就可以把本文和路线图提交到 `feat/runner-phase4-model`，阶段 5 从这个提交切出（见 `handoff-astra-phase5.md` 第 2 节）。在工作仓库根目录执行，只加这两个文件，阶段 5 的两份文档不要带上：

```powershell
git add polylogue-2.0-github/docs/runner/review-phase4b.md polylogue-2.0-github/docs/runner/roadmap.md
git commit -m "Record the phase 4B acceptance review" -m "C1-C9, C11 and C12 pass; C10 failed in the owner's run (the agent had no shell or git access) and is tracked separately." -m "Co-authored-by: zwb2944621193-gif <309575342+zwb2944621193-gif@users.noreply.github.com>"
```

C10 修好后，修复提交追加在同一分支上，审查方复验，再推送、开 PR、合并。

## 6. 验收用的东西

都在 `C:\Users\17496\polylogue-src\review\`：`p4b`（`44cec94` 的 worktree，`frontend\node_modules` 是指向 `p3` 的目录联接）、`p4brun`（`server.py` 捕获中间件、`setup.py`、`go.py`、`runner.py`、C9 记录 `c9-1.json` 和 `capture.jsonl`、`web\c11*.mjs` 与截图、`c10\` 实测脚本、本地测试仓库 `tb\`）。带令牌的 `state.json`、`runner-b\` 不要外传。
