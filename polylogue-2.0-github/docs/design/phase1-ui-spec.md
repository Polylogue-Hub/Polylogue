# Polylogue 2.0 第一阶段 UI/UX 设计规范

> 依据：《Polylogue-2.0-AgentOS-完整改进方案》5.7、7.1–7.7、12.3，以及《三个创新点与 T3 Code 工作流对比》。
> 视觉延续现有 `frontend/src/styles.css`（深色、主色 #7c8cff、面板 #131824、模型品牌色），并新增浅色主题。
> 设计稿：`docs/design/mockups/`（`index.html` 是总览，每屏有同名 `.html` 和 `.png`）。
> 文中 **字段名均为设计侧建议，标注「待对齐」的需要和后端确认**。

---

## 0. 怎么用这份文档

| 你要做的事 | 看哪里 |
|---|---|
| 写 CSS 变量和基础组件 | §2 设计 token、§3 组件清单。mockups 里的 CSS 可以直接参考，生成器在 `mockups/_build/core.py` |
| 实现某一页 | §5 逐页说明：布局、数据字段、空状态、错误文案、对应的稿子文件名 |
| 对接后端 | §6 字段对照总表 |
| 验收 | §8 验收清单 |

稿子命名规则：`m` = 手机 390×844，`t` = 平板 820×1180，`d` = 电脑 1440×900。手机和平板的 PNG 是 2 倍图，电脑是 1 倍图。黄色编号标注不会出现在实际界面里。

---

## 1. 设计原则（落到这次改动的具体规定）

1. **每屏一个主按钮。** 主按钮（实心主色）一屏只有一个，次要操作用描边或文字按钮，再次要的收进“⋯”或抽屉。卡片里的行内操作一律用次按钮。
2. **说人话。** 界面默认用下面左列的词，右列的技术词只在高级视图或提示气泡里出现。

   | 界面用词 | 技术词 |
   |---|---|
   | 任务工作副本 | worktree |
   | 真实合并验证 / 测过的提交 | merge candidate / candidate SHA |
   | 测试配方 | test recipe |
   | 接口意图（依赖 / 改变） | API intent declaration |
   | 请人验收 / 借出一次验收 | delegated verify capability |
   | 待复核 | stale claim |
   | 操作记录 | syscall / event log |
   | 权限范围 | capability token |
   | 通行密钥 | passkey / WebAuthn |
3. **状态永远可见。** 小屏也不隐藏审批模式、流程进度、预算（取消 `hide-s` 的做法），改成紧凑的“图标 + 数字”胶囊。
4. **危险操作可撤销或需确认。** 可撤销的（作废前的草稿、改备注、移出列表）用带“撤销”的 Toast；不可撤销或影响权限的（退出设备、作废邀请码、停用、授予/撤销管理员、转让、高风险审批）用确认抽屉，权限相关的还要**当场验证**（§3.12）。
5. **错误给下一步。** 每条错误 = 原因 + 可点的下一步（重试 / 去设置 / 联系管理员）。不展示原始堆栈。
6. **三端一致。** 同一套组件和用词，只改布局：手机单列 + 底部导航；平板左侧导航栏 + 列表/详情双栏；电脑侧边栏 + 三栏。

---

## 2. 设计 token

### 2.1 颜色（深色沿用现值，浅色为新增）

在 `<html data-theme="dark|light">` 上切换；默认“跟随系统”（`prefers-color-scheme`），用户在“我的 → 外观”里可固定。

| Token | 深色 | 浅色 | 用途 |
|---|---|---|---|
| `--bg` | #0d1017 | #f5f6fa | 页面底色、输入框底 |
| `--surface` | #131824 | #ffffff | 卡片、面板、顶栏、底部导航 |
| `--surface-2` | #1a1f2b | #f0f2f7 | 次级块、次按钮、分段控件底 |
| `--surface-3` | #222a3b | #e5e8f0 | 悬停、SHA 标签底 |
| `--border` | #262d3d | #dde1ea | 分隔线、卡片边 |
| `--border-strong` | #363e53 | #c5cbd8 | 悬停边、抽屉把手、复选框边 |
| `--fg` | #e6e9ef | #151924 | 正文 |
| `--fg-2` | #a5adc2 | #454d61 | 次要文字 |
| `--fg-3` | #8b93a7 | #646c80 | 说明、时间、占位 |
| `--pri` | #7c8cff | #4f5fe0 | 主色：主按钮、链接、进行中 |
| `--pri-hover` | #8e9cff | #4454d4 | 主按钮悬停 |
| `--pri-press` | #6a7af0 | #3947c2 | 主按钮按下 |
| `--on-pri` | #0b0d14 | #ffffff | 主按钮上的文字 |
| `--pri-soft` | rgba(124,140,255,.16) | rgba(79,95,224,.11) | 选中底色、焦点光晕 |
| `--ok` | #4cc38a | #1d8655 | 成功 / 通过 / 仍有效 |
| `--warn` | #e8b04a | #9a6200 | 等待 / 需要重新验证 / 待复核 |
| `--bad` | #f26d6d | #cc3d3d | 危险 / 失败 / 冲突 |
| `--info` | #4fb3f0 | #1b73ad | 提示 / 运行中 / 授权管理员 |
| `--scrim` | rgba(4,6,10,.62) | rgba(18,22,32,.38) | 抽屉、弹窗遮罩 |
| `--diff-add` / `--diff-del` / `--diff-hunk` | 绿/红/主色 13%、13%、10% | 10%、9%、8% | diff 行底色 |
| 模型品牌色 `--c-claude` 等 | 沿用现值 | 同深色 | Agent 头像底色（白字） |

- 浅色主题的文字色和状态色都按白底 ≥4.5:1 选定（WCAG AA）。`--fg-3` 在白底约 5.2:1。
- 状态色**不单独表意**：徽章一定有文字，重要状态再加图标（✓ / ✕ / ↻ / ⚠）。
- 状态色固定语义：**绿 = 成功，黄 = 等待或需要处理，红 = 危险或失败，主色 = 进行中**。

### 2.2 间距（4px 网格）

`--s1 4` · `--s2 8` · `--s3 12` · `--s4 16` · `--s5 20` · `--s6 24` · `--s8 32` · `--s10 40`

| 场景 | 手机 | 平板 | 电脑 |
|---|---|---|---|
| 页面左右边距 | 16 | 16–20 | 24–32 |
| 卡片间距 | 12 | 12 | 12–16 |
| 卡片内边距 | 14（紧凑 12） | 14 | 14–16 |
| 相邻可点元素最小间距 | 8 | 8 | 6 |

### 2.3 字号（全部用 rem，根字号 16px，跟随系统字体设置）

| Token | rem | px | 用途 |
|---|---|---|---|
| `--fs-cap` | .75 | 12 | 说明、时间、徽章 |
| `--fs-sec` | .8125 | 13 | 次要信息（方案 7.5.5） |
| `--fs-body` | .9375 | 15 | 手机正文（方案 7.5.5） |
| （电脑正文） | .875 | 14 | 电脑/平板正文，比现在的 13px 大 1px |
| `--fs-title` | 1.0625 | 17 | 卡片标题、顶栏标题 |
| `--fs-h2` | 1.25 | 20 | 区块大标题 |
| `--fs-h1` | 1.5 | 24 | 页面标题（登录页大标题 28–32） |
| `--fs-code` | .8125 | 13 | 等宽：diff、SHA、请求 |
| 输入框文字 | 1 | 16 | **手机输入框至少 16px，防止 iOS 自动放大** |

字体栈沿用 `--sans` 和 `--mono`。数字列用 `font-variant-numeric: tabular-nums`。

### 2.4 圆角

`--r-xs 4`（SHA、行内标签）· `--r-s 6`（小按钮）· `--r-m 8`（输入框、按钮、vrec 块）· `--r-l 12`（卡片、列表、大按钮）· `--r-xl 16`（弹窗、平板登录卡）· 抽屉顶部 20 · `--r-pill 999`（徽章、状态胶囊）

### 2.5 阴影

| Token | 深色 | 浅色 | 用途 |
|---|---|---|---|
| `--sh-1` | 0 1px 2px rgba(0,0,0,.35) | 0 1px 2px rgba(16,24,40,.06) | 分段控件选中块 |
| `--sh-2` | 0 8px 24px rgba(0,0,0,.42) | 0 6px 20px rgba(16,24,40,.10) | 悬浮按钮、Toast、弹窗 |
| `--sh-3` | 0 -12px 40px rgba(0,0,0,.55) | 0 -10px 32px rgba(16,24,40,.16) | 底部抽屉 |

深色主题主要靠边框分层，阴影只用在浮层上。

### 2.6 动效

- 时长 `--dur-1 150ms`（悬停、按下）、`--dur-2 200ms`（Toast、展开）、`--dur-3 250ms`（抽屉进出）。缓动 `cubic-bezier(.2,.8,.2,1)`。
- `@media (prefers-reduced-motion: reduce)` 时关闭所有非必要动画：抽屉直接出现，加载转圈换成静态的“加载中…”文字，骨架屏不闪。

### 2.7 断点（把现有 6 个断点合并成 3 档）

| 档位 | 宽度 | 导航 | 布局 |
|---|---|---|---|
| 手机 | < 600px | 底部导航 4 项，高 56 + 安全区 | 单列；弹层一律用底部抽屉 |
| 平板 | 600–1024px | 左侧 80px 导航栏（图标 + 文字） | 列表 + 详情双栏；接外接键盘时启用电脑快捷键 |
| 电脑 | > 1024px | 232px 侧边栏（沿用 `.sidebar`） | 三栏，栏宽可拖动；弹层用居中弹窗或右侧抽屉 |

### 2.8 触控

- 手机和平板上所有可点区域 ≥ 44×44pt。图标按钮 `.ib` 是 44×44；行内小按钮 `.btn.sm` 高 30，必须**放在至少 44 高的整行可点区域里**，或者在触屏上用 `@media (pointer:coarse)` 把它加高到 44。
- 主按钮放在屏幕下半部的拇指区。危险按钮不放在右下角：确认抽屉里“驳回 / 拒绝”在左，主操作在右且是正向操作。

---

## 3. 组件清单

各状态的写法：默认 / 悬停 `:hover` / 按下 `:active` / 禁用 `:disabled` + `aria-disabled` / 加载 `.is-loading` + `aria-busy` / 错误 `.err` + `aria-invalid`。焦点统一是 `:focus-visible` 2px 主色描边（沿用现有）。

### 3.1 按钮 `.btn`

| 变体 | 用途 | 默认 | 悬停 | 按下 | 禁用 | 加载 |
|---|---|---|---|---|---|---|
| `.btn-pri` 主按钮 | 每屏唯一的主操作 | 主色底、`--on-pri` 字 | `--pri-hover` | `--pri-press`，下移 1px | 透明度 45%，不可点 | 文字隐藏，显示转圈，宽度不变 |
| `.btn` 次按钮 | 次要操作 | `--surface-2` 底、边框 | `--surface-3`、`--border-strong` | 亮度 94% | 同上 | 同上 |
| `.btn-ghost` 文字按钮 | “以后再说”“全部已读” | 透明 | `--surface-3` 底 | 同上 | 同上 | — |
| `.btn-danger` 危险描边 | 作废、退出设备、叫停 | 红字红边 | 红色 10% 底 | 同上 | 同上 | 同上 |
| `.btn-danger-solid` | 确认抽屉里的最终危险操作，如“永久删除” | 红底白字 | — | — | — | — |
| `.btn-ok` | 旧审批面板的“批准”，保留兼容 | 绿字绿边 | | | | |

尺寸：`.sm` 30 高（行内）、默认 36（电脑）、`.md` 44（手机/平板默认）、`.lg` 48（手机页面主按钮）。`.block` 占满整行。

带锁的禁用：权限不足时，在按钮或选项上加 🔒 图标，并且**在旁边写明原因**（例如“长期有效需主管理员生成”），不要只是变灰。

### 3.2 输入框 `.input` / 表单项 `.field`

- 状态：默认、聚焦 `.focus`（主色边 + 3px 光晕）、成功 `.okb`（绿边 + 右侧 ✓）、错误 `.err`（红边 + 下方 `.errtxt`）、禁用 `.dis`。
- 标签在上；标签右侧可以放一行灰色补充说明（例如“登录用，注册后不能改”）。
- 提示 `.hint` 和错误 `.errtxt` 在输入框下方，错误用 `role="alert"`，或者通过 `aria-describedby` 关联到输入框。
- 密码框：右侧放“显示/隐藏”按钮（44×44，`aria-label="显示密码"`，`aria-pressed` 表示当前状态）。

### 3.3 分格码输入 `.codebox`（邀请码 / 重置码）

- **8 位，4-4 分组**，中间用“–”隔开（方案建议升级到 8–10 位）。字符集：大写字母和数字，去掉容易混淆的 0/O/1/I/L。
- 实现上是**一个**隐藏的 `<input autocomplete="one-time-code" inputmode="text" autocapitalize="characters">`，上面叠 8 个展示格，这样系统粘贴和密码管理器都能正常用。
- 粘贴时去掉空格、横杠，转成大写，截到 8 位后自动分格，光标停在第一个空格。退格时回到上一格。
- 状态：空格、已填 `.f`、当前格 `.cur`、整体错误（每格红边 + 下方说明）。
- 输满 8 位立即调校验接口，结果显示在下方：“✓ 邀请码有效 · 林小舟创建 · 还可使用 2 次”或具体错误（§5.1）。

### 3.4 密码规则提示 `.rules`

- 4 条规则两列排列：6–64 位、含大写字母、含小写字母、含数字。
- 每条三种状态：未输入（灰点）、满足（绿 ✓）、不满足（红 ✕）。整组 `aria-live="polite"`。
- 黑名单在本地先查一份常见弱密码表（例如 1 万条），提交时后端再查一次。命中时在规则下方显示红色横幅，**说明原因**：“这个密码太常见了：虽然满足规则，但出现在常见弱密码名单里，很容易被猜中。”
- 规则没全满足、黑名单命中、两次密码不一致时，主按钮禁用。

### 3.5 徽章 `.badge` / 状态点 `.dot`

`b-ok` / `b-warn` / `b-bad` / `b-info` / `b-pri` / 默认灰 / `b-mute`（虚线边，用于“手工登记”“AI 推断”“已超时”这类低置信或已失效的状态）。

### 3.6 卡片 `.card`、列表 `.list .li`、键值 `.kv`

- 卡片边色表达状态：`priline` 等你处理，`warnline` 需注意，`badline` 失败或冲突，`okline` 通过。
- 列表行最小高 56（手机），左边图标或头像，中间标题 + 说明，右边徽章或箭头。

### 3.7 进度条 `.steps`（计划 → 实现 → 验证 → 合并）

4 段：已完成绿、当前主色、当前段出问题时黄、未开始灰；下面一行文字，当前阶段加粗并用主色。每张任务卡都固定显示，不能隐藏。

### 3.8 房间状态条 `.statusstrip`

三个胶囊：审批模式（🛡 + 文字）、流程进度（阶段 + n/4）、预算（¥ + 迷你进度条）。手机上空间不够时折行，**不隐藏**。点任一胶囊打开对应的说明抽屉。

### 3.9 底部导航 `.bnav`（手机）/ 导航栏 `.rail`（平板）/ 侧边栏 `.side`（电脑）

- 4 项：任务、审阅（红色待办数）、通知（未读数）、我的。图标 24 + 文字 11。
- 当前项用主色并加 `aria-current="page"`；带数字的项 `aria-label` 写成“审阅，3 项待办”。
- 输入框获得焦点（键盘弹出）时隐藏底部导航；房间页本身不显示底部导航（输入框占底部）。
- 电脑侧边栏：任务 / 审阅 / 团队 / 设置；管理员额外有“管理”分组：邀请码、成员与角色、审计记录；主管理员再多一个“全局设置”。

### 3.10 底部抽屉 `.sheet`（手机/平板）与弹窗 `.dialog`（电脑）

- 抽屉顶部圆角 20，有把手，最高 90% 屏高，可下拉关闭，底部留出安全区。焦点锁在抽屉里，Esc 或下拉关闭，关闭后焦点回到触发它的元素。
- 结构：标题行（+ 关闭按钮）→ 关键信息 → 说明横幅 → 操作行（次操作在左，主操作在右）。

### 3.11 Toast `.toast`

位于底部导航上方，停留 5 秒；可撤销的操作带“撤销”；用 `role="status"`。多设备同步时的提示也用 Toast：“已由你在 Windows 电脑上批准”。

### 3.12 当场验证 `StepUpSheet`

- 用于：授予/撤销授权管理员、转让主管理员（双方都要）、永久删除、修改全局设置、高风险审批（合并到主分支、推送、删除、超预算追加）、批准别人的验收申请。
- 首选通行密钥（面容/指纹），备选当前密码。验证通过后 **5 分钟内**同一设备上的其他敏感操作不再重复询问（待对齐：`step_up_ttl`）。
- 文案要写清楚“你要做什么”：“你要把 王一凡 设为授权管理员”。

### 3.13 验证记录块 `.vrec`（创新点 A）

| 状态 | 外观 | 内容 | 主操作 |
|---|---|---|---|
| 通过 `passed` | 绿边 | 测过的提交 = main 的 SHA + 本分支的 SHA；测试配方；n/n；时间 | 批准按钮写明“绑定 #编号” |
| 需要重新验证 `stale` | 黄边黄底 | 哪个分支前进了，旧 SHA 加删除线 → 新 SHA | “重新验证（约 n 分钟）” |
| 失败 `failed` | 红边 | 失败数、第一个失败用例 | 看失败原因 / 交给 Agent 修 |
| 冲突 `conflict` | 红边 | 冲突的文件和行号 | 让 Agent 变基并解决 |
| 运行中 `running` | 主色边 + 转圈 | 进度 n/m，可取消 | — |
| 手工登记 `manual` | 灰色虚线徽章 | “某人某日登记为已合并 · 无测试记录” | 无 |

### 3.14 接口意图 `.decl` 与冲突提示（创新点 B）

- 每条声明 = 类型标签（**依赖**灰 / **改变**黄）+ 等宽的 `METHOD /path` 或 `Schema.field` + 补充说明（`?mode=detail`、`basic → detail`、`删除枚举值 detail`）。
- 冲突提示条：计划阶段的“可能冲突”用黄色，组合测试确认后的“已确认冲突”用红色，整条可点。
- 四格 `.grid4`：原版 / 仅 A / 仅 B / A+B。失败格红底；手机 2×2，电脑 1×4。

### 3.15 多段状态时间线 `.tl`

用于迁移步骤、验收申请进度。节点：已完成（绿 ✓）、当前（主色数字）、未开始（灰）、需注意（黄）。

### 3.16 消息发送状态（离线发件箱）

| 状态 | 外观 | 说明 |
|---|---|---|
| `sending` 发送中 | 灰色时钟 + “发送中” | 已发出、还没收到服务器确认 |
| `queued` 待发送 | 气泡 75% 透明 + “待发送 · 已存入发件箱” | 离线时存在 IndexedDB |
| `sent` 已发送 | 绿 ✓ | 服务器已确认，按 `client_msg_id` 去重 |
| `failed` 失败 | 红边气泡 + “发送失败 · 重试” | 超过重试次数或被拒；长按可以删除 |

离线横幅 `.offline`（黄）固定在状态条下方：“离线中，消息会在联网后自动发送”。恢复网络后横幅变绿显示 2 秒：“已恢复连接，已补发 2 条”。

### 3.17 Diff 查看器

- 手机：单栏；行号（新）+ 符号 + 代码；长行软换行；点一行选中（2px 主色描边）并在下方展开评论框；左右滑动切换文件；顶部显示“1 / 3”。
- 平板/电脑：并排两栏，行内不换行，可以横向滚动；评论线程挂在新代码那一侧。
- 阅读位置（文件 + 行）随账号同步，换设备打开时提示“你上次在电脑上看到 auth.py 第 120 行”。

---

## 4. 信息架构

```
手机底部导航              电脑侧边栏
├─ 任务  首页 / 房间 / 任务工作副本 / 冲突详情 / 验收记录   ← 任务
├─ 审阅  审阅收件箱 / 摘要 / 逐文件 diff / 待复核结论      ← 审阅
├─ 通知  通知列表 → 审批抽屉 / 验收申请抽屉 / 转让确认     （电脑：顶栏铃铛）
└─ 我的  设备与登录 · 通行密钥 · 通知设置 · 外观 · 省流量   ← 设置
         团队管理（按角色显示）：邀请码 · 成员与角色 · 预算 · 审计  ← 管理分组
```

各角色能看到什么（对应方案 5.7.3.1）：

| 入口 | 主管理员 | 授权管理员 | 普通成员 |
|---|---|---|---|
| 邀请码 | ✓ 含初始管理员码卡片 | ✓ 没有初始管理员码卡片 | 不显示入口；直接访问显示“无权限” |
| 成员与角色 | ✓ 全部操作 | ✓ 不能授予/撤销/转让；只能对普通成员生成重置码、停用 | 只读，只列同房间的成员 |
| 全局设置 | ✓ | 只读 | ✗ |
| 审计记录 | ✓ 可导出 | ✓ 只读不可导出 | 只看和自己有关的 |

权限被撤销时，管理页立刻关闭，弹出 Toast：“你的授权管理员权限已被撤销”，并回到“我的”。

---

## 5. 逐页说明

格式：**稿子** · 布局 · 数据字段 · 空状态 · 错误状态 / 文案 · 交互细节。

### 5.1 注册 `m01-register` `m02-register-errors` `t01-register`

- **布局**：标题“用邀请码加入团队” → 邀请码 → 用户名 → 显示名 → 密码（带规则） → 确认密码 → 主按钮“注册并登录” → “已有账号？去登录”。
- **字段**：

  | 界面 | 字段（待对齐） | 校验 |
  |---|---|---|
  | 邀请码 | `invite_code` | 8 位；输满立即调 `GET /api/auth/invites/{code}/check`，返回 `{valid, reason, created_by_name, remaining_uses, expires_at}` |
  | 用户名 | `username` | 3–20 位，`^[a-z0-9_]+$`，唯一，注册后不能改；停止输入 400ms 后查重：`GET /api/auth/username-available?u=` |
  | 显示名 | `display_name` | 1–20 字，可随时改 |
  | 密码 | `password` | 6–64 位，同时含大写、小写、数字；查黑名单 |
  | 确认密码 | 只在前端用 | 和密码一致 |

- `autocomplete`：用户名 `username`，密码和确认密码 `new-password`，邀请码 `one-time-code`。
- 带 `?invite=K7QM2XPA` 打开时自动填入邀请码并立即校验。
- **错误文案**：

  | 情况 | `reason`（待对齐） | 文案 |
  |---|---|---|
  | 码不存在 | `not_found` | 没找到这个邀请码，检查一下有没有输错。 |
  | 已过期 | `expired` | 这个邀请码已过期（{date} 到期）。请向管理员要一个新的。 |
  | 已用完 | `used_up` | 这个邀请码的次数已经用完了。请向管理员要一个新的。 |
  | 已作废 | `revoked` | 这个邀请码已被管理员作废。请向管理员要一个新的。 |
  | 用户名已占用 | `username_taken` | 这个用户名已被占用，换一个试试：{建议1}、{建议2} |
  | 用户名格式不对 | `username_invalid` | 用户名只能用小写字母、数字和下划线，3–20 位。 |
  | 弱密码 | `password_blacklisted` | 这个密码太常见了。“{pw}”虽然满足规则，但出现在常见弱密码名单里，很容易被猜中。换一个只有你知道的组合。 |
  | 不一致 | — | 两次输入的密码不一致 |
  | 尝试太频繁 | `rate_limited` | 尝试太频繁了，请 {n} 秒后再试。 |
  | 网络错误 | — | 网络连接失败。[重试] |

- 成功后自动登录，跳到“绑定通行密钥”引导（可跳过），然后进任务首页。**不要在第一屏就请求通知权限。**

### 5.2 登录 `m03-login` `m03-login-light` `m03b-login-error` `d01-login`

- **字段**：`username`（`autocomplete=username`）、`password`（`current-password`）、“在这台设备上保持登录”（默认勾选；不勾时会话在关闭浏览器后失效，待对齐：`remember`）。
- 主按钮“登录”；次按钮“用通行密钥登录”（浏览器不支持 WebAuthn 时不显示）。
- 链接：我有重置码 / 用邀请码注册 / 老用户迁移登录。
- **错误**：一律是“用户名或密码错误”，不透露账号是否存在。被限速时按钮显示倒计时“28 秒后可重试”，横幅说明“等待时间会随失败次数增加，但不会永久锁定”。后端返回 `retry_after` 秒数（待对齐）。
- 账号被停用：“你的账号已被停用，请联系管理员。”（只在密码正确时才这样提示）

### 5.3 老用户迁移 `m04-migrate`

- 入口：登录页底部“老用户迁移登录” → 旧表单（名字 + 6 位邀请码，就是现在的 `LoginPage`）→ 成功后后端返回 `must_migrate: true`（待对齐）→ 强制进入本页。
- 本页**没有返回按钮**，完成前其他路由都重定向回来。
- 三步时间线：已用旧方式验证身份 ✓ → 设置用户名和密码 → 绑定通行密钥（可跳过）。
- 横幅写明旧方式的关闭日期（`legacy_login_until`，待对齐）。显示名预填旧名字。
- 提交 `POST /api/auth/migrate {username, display_name, password}`；校验规则同注册。
- 过渡期结束后，登录页的“老用户迁移登录”换成文案：“旧登录方式已关闭，请联系管理员生成重置码。”

### 5.4 重置码设新密码 `m05-reset`

- 字段：`username`、`reset_code`（8 位分格）、新密码、确认新密码。
- 重置码输满后校验，成功显示“有效 · 陈默 于 今天 10:12 生成 · 剩余 21 小时”。
- 错误：无效 / 已用过 / 已过期（“这个重置码已过期（24 小时有效），请让管理员重新生成。”）/ 不属于这个用户名（统一说“重置码无效”）。
- 成功后自动登录，Toast：“密码已更新，你其他设备上的登录已全部退出。”

### 5.5 我的设备与会话 `m06-devices`

- **字段**（`GET /api/me/sessions`，待对齐）：`id`、`device_label`（如“iPhone 15 · Safari”，根据 UA 生成，用户可以改名）、`device_kind`（phone/tablet/desktop）、`is_current`、`is_pwa`、`location_hint`（粗略到城市，可为空）、`last_active_at`、`expires_at`、`can_approve`（为 true 时显示“可审批”）。
- 最近活动（`GET /api/me/activity?limit=20`）：`kind`、`summary`、`device_label`、`at`。
- 操作：单台“退出”立即生效（安全原因不提供撤销）；“退出其他所有设备（n 台）”先弹确认抽屉。退出后该设备立刻失去审批能力。
- 30 天无活动的设备显示“n 天后过期”。
- 空状态：只有本机时，显示“只有这一台设备登录了你的账号”。

### 5.6 邀请码管理 `m07-invites-owner` `m08-invites-admin-create` `m08b-invite-created` `t04-invites` `d04-invites-owner` `d04b-invites-admin`

- **列表字段**（`GET /api/admin/invites`）：

  | 界面 | 字段（待对齐） |
  |---|---|
  | 码 | `code`（显示成 4-4 分组） |
  | 状态 | `status`: `active` 可用 / `used_up` 已用完 / `expired` 已过期 / `revoked` 已作废 |
  | 备注 | `note` |
  | 创建人 | `created_by_id`、`created_by_name` |
  | 创建时间 | `created_at` |
  | 有效期 | `expires_at`（null = 长期有效）；`ttl_preset`: `1d`/`7d`/`30d`/`forever` |
  | 次数 | `max_uses`（null = 不限）、`used_count` |
  | 谁注册了 | `redemptions[]: {user_id, display_name, username, at}` |
  | 能否作废 | `can_revoke`（后端按角色计算，前端不要自己判断） |
  | 作废信息 | `revoked_by_name`、`revoked_at` |

- 筛选：全部 / 可用 / 已用完 / 过期与作废，显示数量。按创建时间倒序。**记录永远不删除。**
- 初始管理员码卡片：只有主管理员能看到（`GET /api/admin/bootstrap-code`，授权管理员调用返回 403）。码默认遮住，点“显示”后才显示；“更换”需要当场验证，确认抽屉写明“旧码立即失效”。
- **生成表单**：有效期分段（1 天 / 7 天 / 30 天 / 长期）、次数（1 次 / 多次 + 数字输入 / 不限）、备注（选填，最多 40 字）。授权管理员：“长期”和“不限”带锁，次数最多 10，横幅说明限制。请求 `POST /api/admin/invites {ttl_preset, max_uses, note}`，后端再校验一次上限，违规返回 `403 limit_exceeded`。
- 生成成功：大字显示码 + 复制码 / 复制注册链接 / 系统分享（`navigator.share`）。
- 作废：确认抽屉“作废 K7QM-2XPA？已经用它注册的 1 人不受影响。”→ 作废后状态变为“已作废”，显示 Toast。
- 空状态：“还没有邀请码。生成一个，发给要加入的同学。”+ 主按钮。
- 普通成员直接访问时显示整页“你没有权限查看邀请码。需要邀请同学加入时，请联系管理员。”
- 手机用卡片列表；平板用列表 + 详情；电脑用表格，点行在右侧展开详情抽屉。

### 5.7 成员与角色 `m09-members` `m10-member-actions` `m11-step-up` `m12-transfer-accept` `d05-members`

- **字段**（`GET /api/admin/members`）：`id`、`display_name`、`username`、`role`（`owner`/`admin`/`member`）、`status`（`active`/`disabled`）、`month_cost`、`month_budget`、`last_active_at`、`joined_at`、`joined_via_invite`、`granted_by_name`、`device_count`、`allowed_actions[]`（后端按 `can(用户, 操作)` 算好后返回，前端只负责显示）。
- 角色徽章：主管理员（黄 + 皇冠）、授权管理员（蓝）、成员（灰）。
- **操作抽屉**按 `allowed_actions` 显示：

  | 操作 | action key（待对齐） | 是否需要当场验证 | 结果 |
  |---|---|---|---|
  | 设为授权管理员 | `grant_admin` | 是 | 通知全部管理员；写审计 |
  | 撤销授权管理员 | `revoke_admin` | 是 | 对方所有设备上的管理页立即关闭 |
  | 生成重置码 | `issue_reset_code` | 否 | 抽屉里大字显示码，24 小时有效 |
  | 调整月度预算 | `set_budget` | 否 | 不能超过单人上限和团队剩余额度；超出时输入框报错并说明上限 |
  | 转让主管理员 | `transfer_owner` | 是（双方） | 发起方看到“等待对方确认 · 撤回”横幅 |
  | 停用 / 恢复 | `disable` / `enable` | 停用前确认 | 设备立即退出；可恢复 |
  | 永久删除 | `delete` | 是 + 输入用户名二次确认 | 只在电脑端的危险区提供 |

- 转让确认（接收方，`m12`）：推送 + 通知 → 抽屉写明接受后要负责的事 → “验证身份并接受” / “婉拒”。48 小时有效（`expires_at`）。
- 普通成员视角：只读列表，只显示同房间成员，没有“⋯”。
- 空状态（只有自己）：“团队里还只有你。去 邀请码 生成一个，发给同学。”

### 5.8 真实合并验证（创新点 A）`m13-merge-verified` `m13b-merge-states` `d02-workbench`（右栏）

- **工作副本字段**（在现有 `WorktreeItem` 上增加，待对齐）：
  - `verification`: `{run_id, status: passed|failed|conflict|running|stale, candidate_sha, base_sha, head_sha, recipe_id, recipe_label, passed, total, failed_cases[], duration_s, tested_at, log_url}`
  - `stale_reason`: `{kind: base_moved|head_moved, from_sha, to_sha, at}`
  - `history[]`: 以前的验证记录
  - `merge_source`: `verified` | `manual`（2.0 留下来的记录都是 `manual`）
- “测过的提交”要写成“= main `a81d0e4` + 本分支 `3f9a2c1`”，让人看懂测的是**合并后的结果**。
- **批准按钮**文字固定为“批准合并 · 绑定 #{run_id}”，请求体带上 `run_id`，后端核对 `base_sha`/`head_sha` 没变才执行；如果变了，返回 `409 verification_stale`，前端把记录切到“需要重新验证”，并 Toast：“刚才主分支有新提交，需要重新验证后再批准。”
- 状态为 `stale` / `failed` / `conflict` / `running` 时，批准按钮不可用，主按钮换成对应的下一步。
- 高风险（合并到主分支）批准时走当场验证（§3.12）。
- 现在的“登记已合并”按钮去掉；旧记录显示“手工登记”徽章 + “无测试记录”。

### 5.9 接口意图与冲突（创新点 B）`m14-intent-warning` `m14b-intent-conflict` `d02-workbench`（左栏 + 时间线）

- **任务字段**（待对齐）：`intents[]: {kind: depends|changes, target: "GET /api/report" 或 "ReportMode", detail: "?mode=detail" | "删除枚举值 detail", source: agent_draft|confirmed}`
- 声明由 Agent 起草，负责人确认后生效；任务卡上可以编辑（“编辑接口意图”放在卡片“⋯”里）。
- **冲突对字段**：`conflicts[]: {id, task_a_id, task_b_id, stage: planned|confirmed|resolved, reason, combo_run: {run_id, at, cells: {base, a_only, b_only, both}: {status, note}}, repro: {method, path, status_code, body_excerpt, curl}}`
- 计划阶段（还没有代码）：两张卡都显示黄色“可能与「X」冲突”；任务首页“等你处理”里出现一条提醒；双方各收到一条通知。
- 确认阶段：四格结果 + 可复现请求（等宽，“复制 curl”/“在 A+B 上重跑”/“看双方改动”）。主按钮：“@ 双方一起决定”，会在房间里发一条带冲突卡的消息。
- 已解决：卡片变灰，显示“已解决 · 赵晴 保留 detail 并标记弃用”。
- 第一版只识别 OpenAPI 路径、字段和枚举值；不认识的声明显示灰色“未检查”。

### 5.10 借出一次验收能力（创新点 C）`m15-borrow-request` `m16-borrow-approve` `m17-borrow-result`

- **验收能力**（B 公开的）：`verify_capabilities[]: {id, owner_id, label, case_count, runs_on_device_id, visibility}`
- **申请**：`verify_requests: {id, requester_id, verifier_id, capability_id, candidate_sha, task_id, cost_cap, expires_at, status, result}`
  - `status`: `waiting_online` 等待上线 / `pending` 等待批准 / `running` 运行中 / `done` 已完成 / `rejected` 已拒绝 / `expired` 已超时 / `cancelled` 已撤销 / `superseded` 提交已变
  - `result`: `{passed, failed, cases: [{case_id, status, summary_redacted}], sha, cost}`，**只有这些字段**会回到房间
- A 侧：任务详情或电脑顶栏的“请人验收” → 抽屉：验收人（显示在线状态）、测试项目（勾选）、候选提交（锁定不能改）、费用上限、有效期（1 小时 / 24 小时 / 3 天）→“发送验收申请”。抽屉底部写清楚“你只会拿到：用例编号、通过/失败、脱敏摘要、提交编号。费用记在你的预算上。”
- B 侧：推送 → 抽屉列出申请人、候选提交（可以看改动）、测试项目、运行位置（在线状态）、费用上限、有效期，以及隐私说明 → “拒绝”（可以附一句话）/“批准并运行”（当场验证）。
- 状态文案见 `m17`。候选提交变化时自动变成 `superseded`，A 侧主按钮“重新申请”。
- 空状态（团队里没人公开验收能力）：“还没有人公开验收能力。在 我的 → 验收能力 里可以登记你自己的私有测试。”

### 5.11 待复核结论（创新点 D）`m18-review-recheck` `m21-review-summary` `d03-review`

- **字段**（待对齐）：`claims[]: {id, text, owner_id, owner_name, depends_on: [{kind: file|api, ref, lines?}], test_ids[], verified_sha, status: valid|needs_recheck|ai_inferred, invalidated_by: {sha, files[], lines}}`
- 新提交到来时，后端比较 `depends_on` 和新提交改动的文件/接口，命中的结论标为 `needs_recheck`。
- 卡片：状态徽章、负责人、结论文字、依赖、测试编号、验证于（旧 SHA 删除线 → 新 SHA），以及黄色说明“auth.py 第 114–146 行在新提交中被修改”。
- 操作：“打开测试”（跳到测试详情）、“看变化的 diff”（只显示命中的行段）、“重新确认”（只有负责人或审批人能点）。
- 有 `needs_recheck` 的结论时，批准按钮禁用并写明原因：“批准合并（先复核 1 条）”。所有必跑检查仍然在当前候选版本上执行，和复核无关。
- 没有结论时：“这次改动还没有人记录结论。看完 diff 后，可以把你确认过的事记成一条结论，下次有改动时会提醒你复核。”

### 5.12 任务首页 `m19-tasks-home` `m19-tasks-home-light`

- 分组：**等你处理**（审批、冲突提醒、验收申请，按风险排序）→ **进行中** → 最近完成（折叠）。
- 任务卡：Agent 头像、标题、状态徽章（只在异常时显示，例如“验证失败”）、4 段进度、Agent · 房间、花费 · 耗时。
- 主按钮“新任务”悬浮在右下（拇指区）→ 模板抽屉：修 Bug / 做新功能 / 代码审查 / 方案讨论，“自定义”放在高级里。
- 空状态：“还没有任务。试试让 Agent 修一个 Bug。”+ 示例任务卡 + “一键试用”。
- 加载用骨架屏（3 张灰卡）。

### 5.13 房间 `m20-room` `t02-tasks-room` `d02-workbench`

- 顶栏：返回、房间名、在线人数与 Agent 数、“⋯”（成员、记忆、日志、设置）。
- 状态条（§3.8）始终显示。
- 时间线：消息、任务卡（继续 / 改方向 / 叫停，三个都是 44 高）、系统卡（冲突、验证结果、验收结果）。
- 输入区：@ 快捷选择（输入框上方一排）、附件（拍照 / 相册 / 文件）、语音（系统听写）、发送。
- 离线发件箱：§3.16。每条消息带 `client_msg_id`（UUID），断线重连时按房间事件序号 `since_seq` 补拉（依赖 12.3 的事件日志，待对齐：`GET /api/rooms/{id}/events?since_seq=`）。
- 叫停：点一下弹出确认抽屉“叫停 Codex？已经做的改动会保留在工作副本里。”→ 确认，共 2 步。

### 5.14 审阅 `m21-review-summary` `m22-review-diff` `t03-review-diff` `d03-review`

- 摘要页：风险等级、一句话说明、证据徽章（测试、真实合并验证、待复核数、AI 推断数）、文件列表（+/−、风险标记、已看 ✓）、结论列表；主按钮是“逐文件看”。全部文件看完后，主按钮变为“批准合并 · 绑定 #编号”。
- 逐文件页：§3.17。底部“上一个 / 已看 n/m / 下一个文件”。
- 行内评论：`POST /api/reviews/{id}/comments {file, line, side, body}`；Agent 的回复显示在同一线程里。
- 跨设备续读：`review_cursor: {file, line}` 随账号保存（待对齐）。

### 5.15 审批抽屉 `m23-approval-sheet` `m23b-approval-synced`

- 内容：风险徽章、房间、时间、一句话标题（“Codex 请求把「修登录 Bug」合并到 main”）、改动、证据（绑定的测试编号 + 测过的 SHA）、请求人、**你的审批身份**（例如“主管理员 · 可审批所有房间”，对应方案 5.7.4）。
- 按钮：驳回（左）/ 批准（右）；高风险时批准按钮带面容图标，点了先走当场验证。
- “查看详情”展开文件、diff 和测试日志的入口。
- 多端同步：其他设备收到 `approval.decided` 事件后，卡片淡出并 Toast“这条审批已由你在 Windows 电脑上批准（09:41）”。两台设备同时操作时，以先到服务器的为准；后到的一方显示“已由 X 在 Y 上处理”，不报错。
- 审批记录字段（待对齐）：`decided_by_id`、`decided_device_id`、`decided_at`、`basis`（例如 `run_id`）、`step_up_method`（`passkey`/`password`）。

### 5.16 通知 `m24-notifications`

- 类型（`kind`，待对齐）：`approval_needed`、`verify_request`、`intent_conflict`、`mention`、`task_done`、`budget_alert`、`owner_transfer`、`admin_role_changed`、`recheck_needed`。
- 未读显示主色点；筛选：全部 / 待我处理 / @我；“全部已读”。
- 点击直达对应抽屉或页面（从通知到批准 ≤ 3 步）。
- 通知设置里每类都能单独关闭，但 `approval_needed` 关闭前会提示“关掉后需要你自己打开 Polylogue 才能看到审批”。
- 空状态：“没有新通知。有人需要你审批或 @ 你时，会出现在这里。”

### 5.17 我的 + PWA 引导 `m25-me` `m26-pwa-ios-guide`

- 个人卡（显示名、@用户名、角色徽章）；个人设置：设备与登录、通行密钥、通知设置、外观（跟随系统 / 深色 / 浅色）、省流量模式；“团队管理”分组只对管理员显示。
- **通知权限**：第一次出现“等你审批”时才请求，不在首屏请求。
- **添加到主屏幕**：第二次打开（`localStorage` 记录打开次数）且没有以 standalone 模式运行时，在“我的”顶部显示一次引导横幅；点“以后再说”后，7 天后最多再提示 1 次。
  - Android / 桌面 Chrome、Edge：直接调用 `beforeinstallprompt` 的安装提示。
  - iPhone / iPad Safari：显示 `m26` 三步说明，并写明“需要 iOS 16.4 或更新；只有从主屏幕打开才能收到网页推送”。

---

## 6. 后端字段对照总表（全部待对齐）

| 模块 | 接口（建议） | 关键字段 |
|---|---|---|
| 注册 | `POST /api/auth/register` | `invite_code, username, display_name, password` → `user, session` |
| 邀请码校验 | `GET /api/auth/invites/{code}/check` | `valid, reason, created_by_name, remaining_uses, expires_at` |
| 用户名查重 | `GET /api/auth/username-available?u=` | `available, suggestions[]` |
| 登录 | `POST /api/auth/login` | `username, password, remember` → `user, must_migrate` / `401` / `429 retry_after` |
| 通行密钥 | `POST /api/auth/passkey/options`、`/verify` | WebAuthn 标准字段 |
| 迁移 | `POST /api/auth/legacy-login`、`POST /api/auth/migrate` | `name, invite_code` → `must_migrate`；`username, display_name, password` |
| 重置 | `POST /api/auth/reset` | `username, reset_code, password` |
| 当场验证 | `POST /api/auth/step-up` | `method, password? / assertion?` → `step_up_until` |
| 会话 | `GET /api/me/sessions`、`DELETE /api/me/sessions/{id}`、`DELETE /api/me/sessions?others=1` | `id, device_label, device_kind, is_current, is_pwa, location_hint, last_active_at, expires_at, can_approve` |
| 用户 | `GET /api/me` | `id, username, display_name, role, permissions[]` |
| 邀请码 | `GET/POST /api/admin/invites`、`POST /api/admin/invites/{code}/revoke` | §5.6 |
| 初始管理员码 | `GET /api/admin/bootstrap-code`、`POST …/rotate` | 只有 `owner` 能调用 |
| 成员 | `GET /api/admin/members`、`POST /api/admin/members/{id}/{action}` | §5.7；`allowed_actions[]` |
| 转让 | `POST /api/admin/owner-transfer`、`POST …/{id}/accept`、`…/decline`、`…/cancel` | `to_user_id, expires_at, status` |
| 合并验证 | `POST /api/worktrees/{id}/verify`、`POST /api/worktrees/{id}/merge {run_id}` | §5.8；`409 verification_stale` |
| 接口意图 | `PUT /api/tasks/{id}/intents`、`GET /api/rooms/{id}/conflicts`、`POST /api/conflicts/{id}/rerun` | §5.9 |
| 借出验收 | `GET /api/verify-capabilities`、`POST /api/verify-requests`、`POST …/{id}/approve|reject|cancel` | §5.10 |
| 结论 | `GET /api/reviews/{id}/claims`、`POST /api/claims/{id}/reconfirm` | §5.11 |
| 审批 | `POST /api/approvals/{id}/decide` | `decision, run_id?, step_up_token?` → 广播 `approval.decided` |
| 事件补拉 | `GET /api/rooms/{id}/events?since_seq=` | `seq, kind, payload` |
| 消息 | `POST /api/rooms/{id}/messages` | `client_msg_id`（幂等去重） |
| 通知 | `GET /api/notifications`、`POST /api/push/subscribe` | `kind, ref, read_at` |

角色字段统一为 `role: owner | admin | member`（替代 `is_admin`）。前端用 `GET /api/me` 返回的 `permissions[]` 决定显示哪些入口，**但所有判断以后端 `can()` 为准**。

---

## 7. 可访问性

- 所有图标按钮都有 `aria-label`；带数字的导航项把数字写进 label。
- 抽屉和弹窗用 `role="dialog" aria-modal="true"`，并且锁焦点、Esc 可关闭、关闭后焦点回到触发元素。
- 表单错误用 `aria-invalid` + `aria-describedby`；密码规则 `aria-live="polite"`；Toast 用 `role="status"`；登录失败用 `role="alert"`。
- 对比度：深浅两套主题的正文、次要文字、状态色在各自背景上都 ≥ 4.5:1；不只靠颜色区分状态。
- 尊重 `prefers-reduced-motion` 和 `prefers-color-scheme`；字号用 rem，在系统字体 200% 时布局不重叠（长文案换行，不截断按钮文字）。
- 分格码输入是单个真实 `<input>`，读屏器读到的是“邀请码，8 位”。

---

## 8. 验收清单（设计侧）

1. 手机上每屏只有一个实心主按钮；所有可点区域 ≥ 44×44。
2. 房间页在 390 宽时能看到审批模式、流程进度和预算。
3. 注册：整段粘贴 `k7qm-2xpa`、`K7QM 2XPA` 都能正确分格；四条密码规则实时变化；黑名单命中时说明原因。
4. 登录：iOS / Android 的系统密码管理器能自动填充用户名和密码；10 秒内完成登录。
5. 授权管理员看不到初始管理员码；生成邀请码时选不了“长期”“不限”且能看到原因；他人生成的码没有“作废”。
6. 授予管理员、转让、高风险审批都会弹出当场验证。
7. 工作副本批准按钮显示绑定的测试编号；主分支变化后显示“需要重新验证”，且不能批准。
8. 两张冲突任务卡互相提醒；冲突详情有四格和可复制的复现请求。
9. 验收申请的 7 种状态（等待上线、等待批准、运行中、已完成、超时、撤销、提交已变）都有对应文案和下一步。
10. 有待复核结论时，批准按钮禁用并写明原因；可以一键打开测试和 diff。
11. 断网发出的消息显示“待发送”，联网后变成“已发送”且只发一次；失败可重试。
12. 第二次打开时才出现“添加到主屏幕”引导；iPhone 上说明推送前提。
13. 切换浅色主题后所有页面可读；开启“减少动态效果”后没有滑动和转圈动画。

---

## 9. 稿子清单

| 分组 | 文件 |
|---|---|
| 账号与登录 | m01-register · m02-register-errors · m03-login · m03-login-light · m03b-login-error · m04-migrate · m05-reset · m06-devices · t01-register · d01-login |
| 管理 | m07-invites-owner · m08-invites-admin-create · m08b-invite-created · m09-members · m10-member-actions · m11-step-up · m12-transfer-accept · t04-invites · d04-invites-owner · d04b-invites-admin · d05-members |
| 创新点 A–D | m13-merge-verified · m13b-merge-states · m14-intent-warning · m14b-intent-conflict · m15-borrow-request · m16-borrow-approve · m17-borrow-result · m18-review-recheck · d02-workbench · d03-review |
| 移动工作站 | m19-tasks-home · m19-tasks-home-light · m20-room · m21-review-summary · m22-review-diff · m23-approval-sheet · m23b-approval-synced · m24-notifications · m25-me · m26-pwa-ios-guide · t02-tasks-room · t03-review-diff |

重新生成：`python mockups/_build/build.py && python mockups/_build/make_index.py && bash mockups/_build/render.sh`（渲染需要本机的 Edge；脚本里写的是 Windows 默认安装路径）。
