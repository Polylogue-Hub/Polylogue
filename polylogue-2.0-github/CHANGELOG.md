# 更新日志

本项目的所有重要变更都记录在此文件中。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

> English summary: see [Changelog (English)](#english-summary) at the end of this file.

---

## 未发布

- 新增个人 Runner、设备凭据和房间 AgentRun API，支持租约领取、续租、取消、回收、事件补拉及审计。
- 本机 Runner 支持 Codex 与测试用 mock Driver，在独立 Git worktree 中保存结果分支。
- 设置页新增「我的 Runner」，工作台新增「运行」面板，展示实时事件、最终提交和差异。
- Runner 把成功运行的任务分支推送到工作区的 `origin` 远端：开始前以远端的基准为起点，推送从不强制，使用成员机器上已有的 git 凭据。
- Runner 在任务分支的 `handoff/<任务号>/` 下写交接文档，单独提交，便于公开发布前与代码分开。
- 成员可以「接手」一次已推送的运行：在自己设备上同一仓库的工作区里，沿同一条分支继续。结果卡片给出拉取命令和在 GitHub 上开 PR 的链接。
- Runner 协议 v1 增加可选字段，通过 `hello` 响应的 `features` 协商；旧版 Runner 与旧版服务端照常工作。

- 房间成员可给自己的 Runner Agent 设置名称和分工说明，从对话框用 @ 发起运行。
- 对话展示运行进度、结果和接手入口，规划、执行与检测可沿同一条任务分支继续。
- Runner 支持独立配置目录，清洗 Git Bash 路径和 URL 中的凭据。
- Runner Agent 可在有效租约内查找、读取、写入、修改和删除本房间的共享记忆。工具请求沿用设备身份并清洗本机路径与凭据。
- 共享记忆面板显示来源、版本、修改者和变更记录，包括已删除的条目。
- 修复 MCP 的房间成员识别和共享记忆读取。
- Runner Agent 可借用房间中已共享的 Responses 模型。运行卡片显示模型及主人，账单记录模型主人和调用者，并沿用房间预算和模型月度额度。

- 房间页分为 Work 和 Chat 两个页签（`/s/<房间>` 与 `/s/<房间>/chat`），共用一个连接，页签上有未读圆点。Work 只有运行卡片和只能 @ 自己 Runner Agent 的发言框，右侧抽屉是运行、记忆、模型和成员；Chat 显示全部帖子和共享文件，发帖只用自由协作。
- 运行面板去掉不经 Runner Agent 的「直接下发」表单，接手统一走运行卡片上的「接着做」。新建或编辑 Runner Agent 时重新读取设备列表。
- 界面不再提供协作模式、命令审批档位、任务分支、工作副本、验收、审批、审阅、Agent 地图和角色预设，`/reviews`、`/agent-map` 回到首页。后端接口暂时保留，在阶段 5B 删除。
- 新增把聊天、文件、运行、接手、共享记忆和借用模型串起来的房间集成测试，以及 Work、Chat 两区的前端测试。

- 删除旧协作模式：发帖和建房间只接受自由协作，其他值返回 400；旧帖子照常显示原来的模式标签。
- 删除 Agent 间自动委托和协调者自动分派；旧房间里存着的这两个开关读时忽略。
- 删除角色预设库及其接口，模型 Agent 的角色说明保留为普通文本。所有字段校验错误统一返回 400。
- 删除任务分支、工作副本、合并验证、意图声明、私下验收、审批、审阅结论、Agent 地图及其接口、页面和测试，代码验证与合并交给 GitHub。Runner 的基准分支校验移到 Runner 自己的模块。
- 删除联通节点（`links.py`、`node/`）。删除房间时继续清理以上功能留下的旧记录；其余旧数据保留在库里，不再显示。
- 删除没人引用的代码：旧房间模型、旧上下文拼接、测试模型里为圆桌和辩论准备的固定回复、`sandbox.py` 与 `SANDBOX_*` 配置、`CodeRunner.tsx`。

## [2.1.0] - 2026-12-04

**主题：从「多人协作工作台」升级为「可验证的多人 Agent 协作平台」**

这一版把重心放在三件事上：**每个人有自己的账号**、**审阅的是真正测过的那个提交**、**手机也能完整参与团队工作**。同时把上一版中"合并只是改状态"的占位实现换成了真实的 Git 合并验证。

### 新增

#### 账号体系

- **自建账号**：成员用邀请码注册时自定用户名与密码，此后在任意设备用同一账号登录，不再依赖"昵称 + 邀请码"。
- **Argon2id 密码哈希**（19 MiB / t=2 / p=1），替代原有弱哈希方案。
- **密码规则**：6–64 位，必须同时包含大写字母、小写字母和数字；命中常见弱密码黑名单时拒绝并说明原因。
- **多设备会话**：30 天滑动续期，支持查看与逐个下线已登录设备，退出登录立即生效。
- **一次性重置码**：管理员为成员生成 24 小时有效、用后作废的密码重置码，替代不存在的邮件通道。
- **登录限速**：按账号与来源 IP 两个维度退避，防在线撞库。
- **老账号过渡**：原有"名字 + 邀请码"登录保留 30 天（`LEGACY_LOGIN_DAYS` 可调），登录后引导设置用户名和密码。

#### 权限体系

- **三种角色**：主管理员（owner）、授权管理员（admin）、普通成员（member）。
- **统一权限检查**：所有接口经由同一个 `can(user, action, **context)` 判定，权限矩阵逐行配测试，避免各接口各写一套判断。
- **两级管理员**：授权管理员可管理邀请码、成员与预算分配，但不能改变权力结构、不能突破上限、不能删除不可恢复的数据；主管理员额外拥有全局设置、团队总预算、授权管理员管理与转让。
- **邀请码长期保存**：管理页保留全部历史记录，仅管理员可见，不再是"用完即焚"。
- **初始管理员码可更换**：部署时写入的 `ADMIN_INVITE_CODE` 仍作为默认值，主管理员可在页面一键更换。
- **主管理员自救**：`python -m app.cli reset-owner` 生成一次性重置码，是唯一不经过网页的恢复通道，执行写入审计。
- **审计日志**：登录、权限变更、邀请码、合并、密码重置等敏感操作全量记录。

#### 合并验证（创新点 A：测过的提交 = 合入的提交）

- **真实 Git 合并**：在临时工作副本中把任务分支合并到最新主分支，运行房间配置的测试命令，记录测试结果与 base / head / 候选提交三个提交号。
- **审批绑定测试记录**：页面展示实际测过的候选提交，人批准的是"这一次测试"，而不是"这个分支"。
- **原子发布**：用 `git update-ref` 事务推进主分支；远端使用 `--force-with-lease`，主分支或任务分支任一变化即返回"需要重新验证"。
- **幂等**：每次发布留下回执引用，同一测试记录重复提交返回"已合并"，不会重复合入。
- **未配置仓库的房间**保留原"手工登记"方式，并在界面明确标注。

#### 意图声明与冲突对验证（创新点 B）

- **接口级声明**：任务可声明依赖（uses）与将要改变（changes）的 OpenAPI 路径、字段和枚举值，也可由前后两版 `openapi.json` 自动算出 changes。
- **提前提醒**：某项任务的 changes 命中另一项任务的 uses 时，两张任务卡在写代码之前就互相提醒。
- **只验冲突对**：对声明冲突的两项任务跑"原版 / 仅 A / 仅 B / A+B"四组同一用户操作，给出可重跑的失败请求；不对全部任务做 2^N 组合。
- **声明只是提示**：能否合并最终以合并后的真实测试为准。

#### 借出一次验收能力（创新点 C）

- 成员可把**不能公开的兼容性用例**留在自己设备上，只把"针对指定提交执行一次验收"的能力借给他人。
- 只开放 `verify` 一个操作；私有用例不离开设备，返回房间的字段仅限用例编号、通过/失败、脱敏摘要、提交编号。
- 候选代码在该成员设备的隔离容器中执行（断网、只读根、去特权、非 root、资源限制）。
- 支持等待上线、过期失效、撤销授权、提交变化需重新申请；迟到的旧结果不会覆盖新提交的结果。

#### 结论过期提醒（创新点 D）

- 每条审阅结论记录负责人、依赖的文件或接口、测试编号和验证过的提交。
- 新提交到来时，按改动范围把受影响的结论标为"待复核"并提醒负责人，审阅页可直接打开对应测试与 diff。

#### 移动端轻量工作站

- **PWA**：`manifest.webmanifest` + Service Worker，只缓存应用外壳，绝不缓存 `/api/*` 与 `/ws/*`。
- **三档断点**：<600px、600–1024px、>1024px，底部导航为任务 / 审阅 / 通知 / 我的。
- **触控**：44px 触控目标、安全区适配、抽屉式侧栏。
- **离线草稿箱**：断网时暂存写入并带 `client_id` 幂等键，恢复后按顺序补发。

#### 前端

- 新增注册、老账号迁移、重置密码、邀请码管理、成员管理、管理员设置、审计日志、主管理员转让、审阅收件箱、通知中心等页面。
- 新增 **Polylogue 小助手「小波 Polly」**（`PollyAssistant.tsx` + `pollyKnowledge.ts`）：全局右下角悬浮形象（四态表情），内置 2.1 完整知识库、账号模型选择器、受控快捷导航/主题切换、个人笔记与团队会议记录（「小波正在记录」提示及 Markdown 导出）。
- 新增 **Agent 地图与演进视图**（`/agent-map`，`AgentMap.tsx`）：可视化呈现设备节点、Agent 能力卡、任务租约/心跳状态、合并队列（批量/二分预览）、Web Push/同步状态与 2.2 架构路线图（`docs/roadmap-v2.2.md`）。
- 新增 **服务端 MCP 接口**（`POST /api/mcp`，`backend/app/mcp_server.py`），与外部 MCP 消费端（`workbench_tools.py`）共同构成双向 MCP 能力。
- 敏感操作二次验证面板（`StepUpSheet`），密码输入组件统一校验与可见性切换。
- 主题切换、移动端布局重构，以及断线后的状态补偿拉取。

#### 桌面端与部署

- **网关门禁改为可选**：`GATEWAY_USER` / `GATEWAY_HASH` 留空即直接进入登录页，需要额外一层访问控制时再填。
- 新增 `deploy/caddy-entrypoint.sh`，按环境变量动态生成门禁配置，启动日志明确打印 `gateway: disabled` 或 `gateway: basic auth enabled`。
- 上线脚本补齐备份、校验、预构建、健康等待与回滚路径，并覆盖 SQLite、密钥与 Caddy 卷。

### 修复

- 处于迁移中的老账号可通过旧 WebSocket 入口继续调用业务接口，绕过新权限检查。
- 合并接口可免密调用，且允许提交与当前工作副本不匹配的"通过"记录。
- 主管理员仅凭确认标记即可删除他人房间，未校验密码。
- 数据库连接被多线程共用，可能读到未提交数据或回滚正在执行的写操作；改为可重入锁串行访问。
- 同一次合并被并发提交两次时可能重复合入。
- 节点验收挂载的是当前工作目录，未提交的脏文件会混进验收结果；改为从目标提交创建临时工作树，容器只读挂载。
- 前端切换账号后，旧账号排队中的请求会被新账号发出。
- 审计与通知在部分路径上缺失写入。

### 变更

- 版本号统一为 2.1.0（后端、前端、桌面端、PWA 清单）。
- README 改为中英双语，补充架构图、功能说明与快速开始。
- 数据库启动时自动建新表并迁移角色，幂等，可重复启动。

### 已知限制

- 通行密钥（WebAuthn）、Web Push、房间事件断线补拉尚未实现，界面标注"即将支持"。
- 在线状态与登录限速目前存于单进程内存，多实例部署需要共享通道与存储。
- 远端推送成功与本地回执写入之间若发生崩溃，需要人工核对，尚不支持自动判定。

### 贡献者

本版本由以下两位共同完成：

- **曾文彬**（[@zwb2944621193-gif](https://github.com/zwb2944621193-gif)）
- **Eutopia-Nan**（shaonan910@gmail.com）

commit 中通过 `Co-authored-by` 共同作者机制体现共同开发。

---

## [2.0.0] - 2026-11-28

首个公开版本：多人多 Agent 实时协作、任务分支与 Worktree 隔离、云端账号与模型同步、全端适配、本地联通节点、成本与额度治理。

---

## English summary

### 2.1.0 — 2026-12-04

**Theme: from a multi-user workbench to a verifiable multi-agent collaboration platform.**

- **Accounts**: self-chosen username + password, Argon2id hashing, 6–64 chars with upper/lower/digit rules, 30-day sliding multi-device sessions, one-time reset codes, login rate limiting, 30-day legacy login window for existing accounts.
- **Permissions**: owner / admin / member roles behind a single `can()` checker, tiered admin capabilities, long-lived invite codes visible only to admins, audited operations, `reset-owner` CLI recovery.
- **Verified merges**: real Git merge in a temporary worktree, tests recorded against base/head/candidate SHAs, approvals bound to the test run, atomic `update-ref` / `--force-with-lease` publish, idempotent receipts.
- **Intent declarations**: OpenAPI-level `uses` / `changes` with 4-cell conflict-pair verification instead of 2^N combinations.
- **Lent verification**: share a one-time `verify` capability without exposing private test cases; candidate code runs in the lender's isolated container.
- **Stale conclusions**: review conclusions are flagged for re-check when their dependencies change.
- **Mobile**: PWA shell, three breakpoints, bottom navigation, 44px targets, offline outbox with idempotency keys.
- **Deployment**: gateway basic-auth is now optional; backup/rollback release script.
- **Fixes**: legacy session bypass, password-less merges, owner room deletion, SQLite concurrency, duplicate merges, dirty-worktree verification, cross-account outbox replay.

Contributors: **Zeng Wenbin** ([@zwb2944621193-gif](https://github.com/zwb2944621193-gif)) and **Eutopia-Nan** (shaonan910@gmail.com).
