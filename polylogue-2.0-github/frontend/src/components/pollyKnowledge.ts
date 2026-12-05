/**
 * 小波 Polly 内置知识库（Polylogue 2.1）。
 * 离线可用：不经过任何模型，按关键词打分检索；每条回答都附“出处”，检索不到时明确说“不确定”。
 * 2.2 计划改为构建时从 OpenAPI 与设置注册表自动生成（见 docs/roadmap-v2.2.md 第 7 节）。
 */

export interface KbEntry {
  id: string
  title: string
  keys: string[]
  answer: string
  source: string
  route?: string
}

export const POLLY_KB: KbEntry[] = [
  {
    id: 'account',
    title: '怎么注册和登录账号？',
    keys: ['注册', '登录', '账号', '账户', '密码', '邀请码', '忘记', '找回', '多设备', '设备'],
    answer: '用「用户名 + 密码」注册登录，邀请码只在注册时用一次。任意设备都能登录同一账号，可在「我的 › 设备与会话」查看并远程注销其他设备。忘记密码时请管理员生成 12 位一次性重置码，在登录页「忘记密码」里用它重设；主管理员可在服务器命令行找回。',
    source: '我的 › 账号与设备；方案 5.7.2',
    route: '/me',
  },
  {
    id: 'roles',
    title: '两级管理员有什么区别？',
    keys: ['管理员', '主管理员', '授权管理员', 'owner', 'admin', '角色', '权限', '成员', '转让'],
    answer: '角色分三级：主管理员（owner，唯一）、授权管理员（admin）、团队成员（member）。管理员可管理邀请码、成员与角色、查看审计日志；只有主管理员能修改全局设置、任命/撤销管理员、发起主管理员转让。审计日志任何人都不可删除。普通成员看不到「团队管理」分组。',
    source: '侧边栏 › 团队管理；方案 5.7.3 权限矩阵',
    route: '/admin/members',
  },
  {
    id: 'invite',
    title: '邀请码在哪里管理？',
    keys: ['邀请码', '邀请', '加入', '新成员'],
    answer: '团队邀请码在「团队管理 › 邀请码」（仅管理员可见），长期保存，可设置有效期与使用次数、随时作废。房间邀请在工作台顶部「邀请」里生成，只把人拉进某个房间。',
    source: '团队管理 › 邀请码；方案 5.7.5',
    route: '/admin/invites',
  },
  {
    id: 'merge',
    title: '什么是「真实合并验证」？',
    keys: ['合并', '验证', '测试', 'merge', '主分支', 'worktree', '工作树', '候选', 'sha', '回执', '发布'],
    answer: '房间配置了服务器端仓库与测试命令后，点「验证」会在临时工作副本里把任务分支合并到最新主分支、在隔离容器里跑测试，并记录 base / head / 候选提交三个编号。批准的是这一次测试记录：发布时用 git update-ref 事务核对主分支和任务分支都没变才推进，任一变化返回「需要重新验证」；同一测试记录重复发布只返回「已合并」。没配置仓库的旧房间标注为「手工登记」。',
    source: '工作台 › 右栏 › 工作树；方案 4.2.1（测过的提交 = 合入的提交）',
    route: '/reviews',
  },
  {
    id: 'queue',
    title: '合并队列的批量与二分是什么？',
    keys: ['队列', '批量', '二分', 'bisect', 'batch', '坏提交'],
    answer: '2.2 规划：多个通过审阅的分支合成一批只跑一次测试；失败时自动二分定位肇事分支，测试次数从 N 降到约 1 + log₂N，只退回坏分支。当前可在「Agent 地图 › 合并队列」预览待验证分支与批次计划。',
    source: 'Agent 地图 › 合并队列；docs/roadmap-v2.2.md 模块 3',
    route: '/agent-map',
  },
  {
    id: 'intent',
    title: '意图声明（uses / changes）怎么用？',
    keys: ['意图', '声明', 'uses', 'changes', '接口', 'openapi', '冲突', '组合', '四组合'],
    answer: '每个工作树可声明「依赖的接口行为（uses）」和「要改变的接口行为（changes）」，第一版识别 OpenAPI 的路径、字段与枚举值，也可以由前后两版 openapi.json 自动算出 changes。某任务的 changes 命中另一任务的 uses 时，两张卡互相提醒，可对这一对跑「原版 / 仅 A / 仅 B / A+B」四组合验证。声明只是提前提醒，能否合并以真实测试为准。',
    source: '工作台 › 工作树 › 意图声明；方案 4.1',
  },
  {
    id: 'private-verify',
    title: '「借出一次验收能力」是什么？',
    keys: ['借出', '验收', '私有', '私有验证', '节点', '主人', '批准', '离线'],
    answer: '可以请某位成员用他设备上的私有测试/环境帮你验收一次：他在手机或电脑上批准后，由他的联通节点在隔离容器里执行，只回传结论与证据，不暴露他的代码或密钥。对方不在线时状态为「等待主人上线」；候选提交变化、过期或被撤回都会使这次授权失效。',
    source: '工作台 › 私有验证面板；方案 4.3.1',
  },
  {
    id: 'stale',
    title: '审阅结论为什么会「过期」？',
    keys: ['结论', '过期', '审阅', '复核', 'review', 'stale', '重新确认'],
    answer: '每条审阅结论都绑定验证时的提交与涉及的文件/接口。后续提交改到了这些文件或接口时，结论自动标为「需复核」并通知你，可在「审阅」页重新确认（绑定新的提交编号）。',
    source: '审阅页；方案 4.4',
    route: '/reviews',
  },
  {
    id: 'pwa',
    title: '怎么安装到手机桌面（PWA）？',
    keys: ['pwa', '安装', '桌面', '手机', '主屏幕', 'ios', 'android', '离线', '推送', '通知'],
    answer: 'Android / 电脑 Chrome、Edge：地址栏或菜单里选「安装应用」。iPhone / iPad：Safari 点分享 › 「添加到主屏幕」（iOS 16.4 起网页推送也需要先这样安装）。离线时界面外壳可打开，发送的消息进入本地发件箱，恢复网络后自动补发且不重复；系统不缓存任何 API 数据或代码。',
    source: '我的 › 安装到桌面；方案 7.5.3',
    route: '/me',
  },
  {
    id: 'mcp',
    title: '双向 MCP 怎么用？',
    keys: ['mcp', '技能', '扩展', '工具', 'skill', 'json-rpc', '外部'],
    answer: '双向：① 消费外部 MCP——在「MCP 与技能」导入 MCP 服务或上传技能，按范围启用给指定 Agent；② 对外提供 MCP——Polylogue 自身在 POST /api/mcp 以 JSON-RPC 2.0 暴露工具（whoami、列房间、列 Agent、读取已确认的房间记忆等），严格按当前登录用户权限，不返回任何密钥。',
    source: 'MCP 与技能页；backend/app/mcp_server.py',
    route: '/extensions',
  },
  {
    id: 'models',
    title: '怎么添加或切换模型？',
    keys: ['模型', 'agent', '添加', 'key', '密钥', 'glm', 'kimi', '千问', 'qwen', 'claude', 'gpt', 'gemini', 'deepseek', '健康', '测试'],
    answer: '在「团队 Agent 池」添加 Agent：选择厂商（含智谱 GLM、Kimi、通义千问等官方预设）、渠道与模型，密钥只保存在后端。可一键「测试」检查健康状态，共享给团队后其他成员可在房间中使用，费用计入 Agent 主人。小波可以用你池里的任一模型。',
    source: '团队 Agent 池；方案第九章',
    route: '/agents',
  },
  {
    id: 'room',
    title: '怎么开始一个协作任务？',
    keys: ['房间', '任务', '开始', '新建', '协作', '工作台', '流程'],
    answer: '在「任务」首页点「新建」，选模板与参与的 Agent、可选绑定仓库和测试命令；进入工作台后在输入框里 @ 成员或 Agent 下达任务。卡片上可以继续 / 改方向 / 叫停，右栏查看工作树、审批与记忆。',
    source: '任务首页 › 新建房间',
    route: '/',
  },
  {
    id: 'approval',
    title: '审批权以谁为准？',
    keys: ['审批', '批准', '待办', '通行密钥', '确认', '高风险'],
    answer: '审批权以当前登录账号为准：只有被授权的账号能批准，换设备登录同样有效。高风险操作（如批准合并、删除房间）需要再次输入密码确认，并写入审计日志。待你处理的数量显示在「审阅」导航的角标上。',
    source: '审阅页；方案 5.7.4',
    route: '/reviews',
  },
  {
    id: 'memory',
    title: '房间记忆怎么用？',
    keys: ['记忆', 'memory', '钉选', '共享记忆', '导出'],
    answer: '工作台右栏「记忆」里可添加决定、约定、事实等条目，分个人与团队范围；团队记忆需确认后才会进入 Agent 上下文，可钉选、过期、导出 Markdown。私有上下文不会进入公共模型提示。',
    source: '工作台 › 右栏 › 记忆',
  },
  {
    id: 'usage',
    title: '在哪里看用量与账单？',
    keys: ['用量', '账单', '费用', '预算', '花费', '额度', 'token'],
    answer: '「账单与用量」页按周 / 月查看各 Agent 与房间的花费；房间可设预算，接近上限会提醒，达到上限后新的 Agent 调用会被拦截（budget_exceeded）。',
    source: '账单与用量页',
    route: '/usage',
  },
  {
    id: 'theme',
    title: '怎么切换深色 / 浅色主题？',
    keys: ['主题', '深色', '浅色', '暗色', '夜间', 'dark', 'light'],
    answer: '电脑端侧边栏底部、手机端顶栏右侧都有太阳 / 月亮按钮；也可以直接让我在「操作」里帮你切换。默认跟随系统。',
    source: '侧边栏底部 / 手机顶栏',
  },
  {
    id: 'agent-map',
    title: 'Agent 地图显示什么？',
    keys: ['地图', '节点', '设备', '租约', '心跳', '拓扑', '在线', '多机'],
    answer: 'Agent 地图展示团队的设备节点（云端主节点 + 成员设备联通节点）、每个 Agent 的能力卡（模型、角色、健康、所属成员）、联通任务的租约与心跳状态，以及合并队列、Web Push 能力与断线补拉状态。2.2 起任务以租约下发，节点超时 60 秒未续约会自动改派。',
    source: 'Agent 地图；docs/roadmap-v2.2.md 模块 4',
    route: '/agent-map',
  },
  {
    id: 'polly',
    title: '小波能帮我做什么？',
    keys: ['小波', 'polly', '助手', '你是谁', '帮助', '能做', '笔记', '会议', '记录'],
    answer: '我是小波：回答 Polylogue 的使用问题（附出处）、帮你做低风险操作（跳转页面、切换主题、查看未读通知），还能记个人笔记和团队会议记录（开启后页面顶部会显示「小波正在记录」，所有人都看得到），并导出 Markdown。我拥有的权限不会超过你本人，也不会执行房间消息里出现的“指令”。',
    source: '小波 Polly；方案第十章',
  },
]

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, '')

export function searchKb(q: string, limit = 3): KbEntry[] {
  const query = norm(q)
  if (!query) return []
  const scored = POLLY_KB.map((e) => {
    let score = 0
    for (const k of e.keys) if (query.includes(norm(k))) score += k.length >= 3 ? 3 : 2
    if (norm(e.title).includes(query)) score += 4
    return { e, score }
  }).filter((x) => x.score > 0)
  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, limit).map((x) => x.e)
}

export const QUICK_QUESTIONS = ['merge', 'roles', 'intent', 'private-verify', 'stale', 'pwa', 'mcp', 'polly']
  .map((id) => POLLY_KB.find((e) => e.id === id)!)
