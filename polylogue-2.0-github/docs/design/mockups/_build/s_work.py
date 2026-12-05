# -*- coding: utf-8 -*-
from core import *
from s_innov import steps

G = "移动工作站主框架"


def task_card(title, ch, color, agent, cur, meta, warn=False, badge=""):
    return f'''<article class="card tight"><div class="row">{ai(ch,color,"sm")}<b class="grow ell">{title}</b>{badge}</div>
{steps(cur, warn)}<div class="cap fg3 row"><span class="grow">{agent}</span><span class="num">{meta}</span></div></article>'''


def build():
    # ---------- m19 任务首页 ----------
    def home():
        return f'''<header class="appbar" style="padding-left:16px"><div class="ttl"><span>任务</span><small>林小舟 · 3 个房间</small></div>
<button class="ib" aria-label="搜索">{I("search",22)}</button></header>
<div class="px col gap3" style="padding-top:12px">
 <div class="sect">等你处理 · 2</div>
 <article class="card tight priline"><div class="row"><span class="badge b-bad">高风险</span><b class="sec grow ell">Codex 请求合并到 main</b><span class="cap fg3">2 分钟</span></div>
  <span class="cap fg2">修登录 Bug · 3 个文件 · 测试 18/18 通过（#0412）</span>
  <div class="row" style="gap:8px"><button class="btn sm">查看</button><span class="sp"></span><button class="btn sm" style="color:var(--pri);border-color:color-mix(in srgb,var(--pri) 45%,var(--border))">去审批</button></div></article>
 <article class="card tight warnline"><div class="row"><span class="badge b-warn">提醒</span><b class="sec grow ell">2 个任务的接口意图冲突</b></div>
  <span class="cap fg2">默认开启详情模式 × 清理旧报告模式</span></article>
 <div class="sect">进行中 · 3</div>
 {task_card("修登录 Bug","X","var(--c-gpt)","Codex · 支付模块",3,"¥3.20 · 14 分")}
 {task_card("默认开启详情模式","C","var(--c-claude)","Claude · 支付模块",2,"¥1.05 · 6 分",warn=True,badge='<span class="badge b-bad">验证失败</span>')}
 {task_card("周报自动汇总","G","var(--c-gemini)","Gemini · 运营工具",1,"¥0.40 · 3 分")}
</div>'''
    fab = f'<button class="btn btn-pri lg" style="position:absolute;right:16px;bottom:106px;box-shadow:var(--sh-2)">{I("plus",20)}新任务</button>'
    page("m19-tasks-home", "任务首页", "m", phone(home(), nav="任务", overlay=fab), group=G,
         desc="“等你处理”置顶；每个任务固定显示 计划→实现→验证→合并；主按钮“新任务”在拇指区。")
    page("m19-tasks-home-light", "任务首页（浅色主题）", "m", phone(home(), nav="任务", overlay=fab), theme="light", group=G, desc="同 m19，浅色 token。")

    # ---------- m20 房间 ----------
    body = f'''{appbar("支付模块", sub="3 人在线 · 4 个 Agent", right=f'<button class="ib" aria-label="更多">{I("more",22)}</button>')}
<div class="statusstrip" aria-label="房间状态">
 <span class="chip">{I("shield",14,"warnc")}<b>审批</b>高风险需确认</span>
 <span class="chip"><b>实现</b> 2/4</span>
 <span class="chip">¥<b class="num">12.4</b><span class="budget" style="width:36px"><i style="width:41%"></i></span></span></div>
<div class="offline">{I("wifioff",16)}离线中，消息会在联网后自动发送</div>
<div class="px col gap3" style="padding-top:12px;flex:1">
 <div class="msg">{av("赵","#c9744a","sm")}<div class="bd"><div class="who"><b>赵晴</b>09:58</div><div class="bubble">@Codex 登录失败后的提示文案也一起改一下</div></div></div>
 <article class="card tight"><div class="row">{ai("X","var(--c-gpt)","sm")}<b class="sec grow">Codex · 修登录 Bug</b><span class="badge b-pri">实现中</span></div>
  {steps(1)}
  <div class="row cap"><span class="mono okc">+42</span><span class="mono badc">−7</span><span class="fg3">· 3 文件 · 阶段测试 12/12</span></div>
  <div class="row" style="gap:8px"><button class="btn md grow">{I("play",16)}继续</button><button class="btn md grow">{I("edit",16)}改方向</button><button class="btn md grow btn-danger">{I("stop",16)}叫停</button></div></article>
 <div class="msg" style="justify-content:flex-end"><div class="bd" style="text-align:right"><div class="who" style="justify-content:flex-end">09:59 <b>我</b></div>
  <div class="bubble" style="display:inline-block;text-align:left;background:var(--pri-soft);padding:8px 12px;border-radius:14px 14px 4px 14px">文案用“用户名或密码错误”就行</div>
  <div class="sendst okc" style="justify-content:flex-end;display:flex">{I("check",12)}已发送</div></div></div>
 <div class="msg" style="justify-content:flex-end"><div class="bd" style="text-align:right">
  <div class="bubble" style="display:inline-block;text-align:left;background:var(--pri-soft);padding:8px 12px;border-radius:14px 14px 4px 14px;opacity:.75">改完先别合并，等我看一眼</div>
  <div class="sendst fg3" style="justify-content:flex-end;display:flex">{I("clock",12)}待发送 · 已存入发件箱</div></div></div>
 <div class="msg" style="justify-content:flex-end"><div class="bd" style="text-align:right">
  <div class="bubble" style="display:inline-block;text-align:left;border:1px solid color-mix(in srgb,var(--bad) 50%,transparent);padding:8px 12px;border-radius:14px 14px 4px 14px">[照片] 报错截图</div>
  <div class="sendst badc" style="justify-content:flex-end;display:flex">{I("alert",12)}发送失败 · <a class="b" style="text-decoration:underline">重试</a></div></div></div>
</div>
<div class="row px" style="gap:6px;padding-top:6px;padding-bottom:2px"><span class="chip">@Codex</span><span class="chip">@Claude</span><span class="chip">@赵晴</span></div>
<div class="composer"><button class="ib" aria-label="附件">{I("clip",22)}</button><div class="box2">输入消息…</div><button class="ib" aria-label="语音">{I("mic",22)}</button><button class="send" aria-label="发送">{I("send",20)}</button></div>'''
    page("m20-room", "房间（状态条 + 任务卡 + 发件箱状态）", "m", phone(body), group=G,
         desc="状态条在小屏不隐藏（审批模式/进度/预算）；离线横幅；消息三态 已发送/待发送/失败重试；任务卡三大按钮。键盘弹出时底部导航隐藏，因此房间内不显示底部导航。")

    # ---------- m21 审阅摘要 ----------
    def f(name, a, d, risk="", done=False):
        r = f'<span class="badge {risk[1]}">{risk[0]}</span>' if risk else ""
        ck = f'<span class="okc">{I("check",16)}</span>' if done else I("chev",16,"fg3")
        return f'<div class="li">{I("file",18,"fg3")}<div class="grow"><span class="t mono sec ell" style="display:block">{name}</span><small><span class="okc">+{a}</span> <span class="badc">−{d}</span></small></div>{r}{ck}</div>'
    body = f'''{appbar("审阅 · 修登录 Bug", sub="Codex · 请求合并到 main")}
<div class="px col gap3" style="padding-top:12px">
 <div class="card tight"><div class="row"><span class="badge b-warn">风险：中</span><span class="sp"></span><span class="cap fg3">你上次在电脑上看到 auth.py 第 120 行</span></div>
  <p class="sec">把登录失败的提示统一为“用户名或密码错误”，并修复旧客户端刷新令牌后被要求重新登录的问题。</p>
  <div class="row wrap" style="gap:6px"><span class="badge b-ok">{I("flask",12)}测试 18/18</span><span class="badge b-ok">{I("check",12)}真实合并验证 #0412</span><span class="badge b-warn">{I("refresh",12)}1 条结论待复核</span><span class="badge b-mute">AI 推断 1</span></div></div>
 <div class="sect">改了哪些文件 · 3</div>
 <div class="list">{f("backend/app/auth.py",30,5,("高","b-bad"))}{f("backend/app/api.py",10,2)}{f("tests/test_auth.py",2,0,done=True)}</div>
 <div class="sect">结论</div>
 <div class="list"><div class="li"><span class="badge b-warn">待复核</span><span class="grow sec">旧客户端仍能登录</span>{I("chev",16,"fg3")}</div>
 <div class="li"><span class="badge b-ok">仍有效</span><span class="grow sec">登录页文案正确</span>{I("chev",16,"fg3")}</div></div>
</div><div class="sp"></div>
<div class="px row" style="gap:8px;padding-top:8px;padding-bottom:8px;border-top:1px solid var(--border);background:var(--surface)">
 <button class="btn md">{I("comment",18)}评论</button><button class="btn md">请求修改</button><button class="btn btn-pri md grow">逐文件看</button></div>'''
    page("m21-review-summary", "审阅 · 摘要", "m", phone(body), group=G,
         desc="先看“改了什么 + 风险 + 证据”，再逐文件；跨设备续读提示；主按钮是“逐文件看”，批准在看完后出现。")

    # ---------- m22 单栏 diff + 行内评论 ----------
    lines = [("hk", "", "", "@@ -112,9 +112,12 @@ def login(body):"),
             ("", "112", " ", "    user = find_user(body.username)"),
             ("del", "113", "-", "    if not user:"),
             ("del", "114", "-", '        raise HTTPException(404, "用户不存在")'),
             ("add", "113", "+", "    if not user or not verify(user, body.pw):"),
             ("add", "114", "+", "        limiter.hit(body.username, ip)"),
             ("add sel", "115", "+", '        raise HTTPException(401, "用户名或密码错误")'),
             ]
    after = [("add", "116", "+", "    if user.legacy_token:"),
             ("add", "117", "+", "        user = migrate_legacy(user)"),
             ("", "118", " ", "    sess = new_session(user, device)"),
             ("", "119", " ", "    return sess.public()"),
             ("hk", "", "", "@@ -140,4 +143,6 @@ def refresh(token):"),
             ("", "143", " ", "    t = load_token(token)"),
             ("add", "144", "+", "    if t.expired and t.legacy:"),
             ("add", "145", "+", "        return reissue(t)"),
             ]
    def dl(c, n, s, t):
        return f'<div class="dl {c}"><span class="n">{n}</span><span class="s">{s}</span><span>{t}</span></div>'
    cmt = f'''<div class="cmt"><div class="row cap">{av("林","#e8b04a","sm")}<b>我</b><span class="fg3">第 115 行</span></div>
 <div class="input focus" style="height:auto;min-height:64px;align-items:flex-start;padding:10px;font-size:var(--fs-sec)">这里的 401 会让旧客户端弹出登录框吗？<i class="caret"></i></div>
 <div class="row" style="gap:8px"><span class="sp"></span><button class="btn sm">取消</button><button class="btn btn-pri sm">发表评论</button></div></div>'''
    body = f'''{appbar("auth.py", sub="1 / 3 · backend/app/auth.py · +30 −5", right=f'<button class="ib" aria-label="文件列表">{I("tasks",22)}</button>')}
<div class="row px cap fg3" style="height:36px;background:var(--surface);border-bottom:1px solid var(--border)">{I("back",14)}<span class="grow" style="text-align:center">左右滑动切换文件 · 点行号评论</span>{I("chev",14)}</div>
<div class="diff">{"".join(dl(*x) for x in lines)}{cmt}{"".join(dl(*x) for x in after)}</div>
<div class="sp"></div>
<div class="px row" style="gap:8px;padding-top:8px;padding-bottom:8px;border-top:1px solid var(--border);background:var(--surface)">
 <button class="btn md">{I("back",18)}上一个</button><span class="cap fg3 grow" style="text-align:center">已看 1/3</span><button class="btn btn-pri md">下一个文件{I("chev",18)}</button></div>'''
    page("m22-review-diff", "审阅 · 单栏 diff 与行内评论", "m", phone(body), group=G,
         desc="单栏 diff（13px 等宽，不横向滚动时可软换行）；点行选中并展开评论框；左右滑动切换文件；阅读位置随账号同步。")

    # ---------- m23 审批抽屉（高风险） ----------
    sh = sheet(f'''<div class="row"><span class="badge b-bad">高风险</span><span class="sp"></span><span class="cap fg3">支付模块 · 2 分钟前</span></div>
<h2 style="font-size:1.1875rem">Codex 请求把「修登录 Bug」合并到 main</h2>
<dl class="kv" style="font-size:var(--fs-body);gap:8px 14px">
 <dt>改动</dt><dd>3 个文件 · <span class="okc">+42</span> <span class="badc">−7</span></dd>
 <dt>证据</dt><dd><span class="badge b-ok">{I("check",12)}#0412 · 18/18</span> <span class="cap fg3">测过 <span class="mono">c0ffee2</span></span></dd>
 <dt>请求人</dt><dd>王一凡（Agent 主人）</dd>
 <dt>你的身份</dt><dd>主管理员 · 可审批所有房间</dd></dl>
<button class="row cap fg3" style="height:32px">{I("chevd",14)}查看详情（文件、diff、测试日志）</button>
<div class="row" style="gap:10px"><button class="btn md" style="width:120px">驳回</button><button class="btn btn-pri md grow">{I("face",20)}面容确认并批准</button></div>
<p class="cap fg3" style="text-align:center">批准后其他设备上的这条审批会自动消失。</p>''')
    body = f'''{appbar("审阅", back=False)}<div class="scroll"></div>'''
    page("m23-approval-sheet", "审批底部抽屉（高风险 + 通行密钥）", "m", phone(body, nav="审阅", overlay=sh), group=G,
         desc="一句话说明谁要做什么；证据绑定测试编号；高风险用面容/指纹；驳回在左（避开右下拇指区的是危险按钮）。")

    # ---------- m23b 已在其他设备处理 ----------
    toast = f'<div class="toast" style="bottom:110px">{I("check",18)}这条审批已由你在 Windows 电脑上批准（09:41）</div>'
    body = f'''{appbar("审阅", back=False)}
<div class="px col gap3" style="padding-top:12px"><div class="sect">待处理 · 2</div>
 <article class="card tight" style="opacity:.5"><div class="row"><span class="badge b-ok">已批准</span><b class="sec grow ell">Codex 请求合并到 main</b></div><span class="cap fg3">正在移出列表…</span></article>
 <article class="card tight"><div class="row"><span class="badge b-warn">中风险</span><b class="sec grow ell">Claude 请求运行 npm install</b></div><span class="cap fg2">运营工具 · 新增 2 个依赖</span></article>
 <article class="card tight"><div class="row"><span class="badge">低风险</span><b class="sec grow ell">Gemini 请求写入共享记忆</b></div><span class="cap fg2">支付模块 · 1 条架构决定</span></article></div>'''
    page("m23b-approval-synced", "审批多端同步提示", "m", phone(body, nav="审阅", review=2, overlay=toast), group=G,
         desc="一处处理，处处同步：其他设备上的卡片淡出并提示是谁在哪台设备上处理的。")

    # ---------- m24 通知 ----------
    def n(ic, cls, t, sub, unread=True):
        dot = '<span class="dot pri"></span>' if unread else '<span style="width:8px"></span>'
        return f'<div class="li">{dot}<span class="ib {cls}" style="background:var(--surface-2);width:40px;height:40px">{I(ic,20)}</span><div class="grow"><span class="t sec">{t}</span><small>{sub}</small></div></div>'
    body = f'''{appbar("通知", back=False, right=f'<button class="btn btn-ghost sm" style="margin-right:8px">全部已读</button>')}
<div class="px col gap3" style="padding-top:12px">
 <div class="seg sm"><button class="on">全部</button><button>待我处理 2</button><button>@我</button></div>
 <div class="list">
  {n("shield","badc","Codex 请求合并到 main，需要你批准","支付模块 · 2 分钟前")}
  {n("handshake","pric","王一凡 请你验收一次","旧客户端兼容用例 · 5 分钟前")}
  {n("alert","warnc","2 个任务的接口意图冲突","默认开启详情模式 × 清理旧报告模式 · 12 分钟前")}
  {n("at","","赵晴 在「支付模块」@了你","“改完先别合并…” · 20 分钟前", False)}
  {n("check","okc","周报自动汇总 已完成","运营工具 · ¥0.40 · 1 小时前", False)}
  {n("tasks","warnc","本月预算已用 80%","团队 ¥480 / ¥600 · 昨天", False)}
 </div>
 <p class="cap fg3" style="text-align:center">每类通知可在 我的 → 通知设置 中单独关闭</p></div>'''
    page("m24-notifications", "通知列表", "m", phone(body, nav="通知", notif=3), group=G,
         desc="类型：待审批、验收申请、冲突提醒、@我、任务完成、预算预警；点击直达对应卡片（≤3 步完成审批）。")

    # ---------- m25 我的 + PWA 引导 ----------
    def li(ic, t, sub="", extra=""):
        return f'<div class="li"><span class="fg2">{I(ic,20)}</span><div class="grow"><span class="t">{t}</span>{f"<small>{sub}</small>" if sub else ""}</div>{extra}{I("chev",16,"fg3")}</div>'
    body = f'''<header class="appbar" style="padding-left:16px"><div class="ttl"><span>我的</span></div></header>
<div class="px col gap3" style="padding-top:12px">
 <div class="banner pri">{I("homeadd",20,"pric")}<div class="grow"><b>把 Polylogue 添加到主屏幕</b><span class="fg2">打开更快；iPhone 只有添加后才能收到审批推送。</span>
  <div class="row" style="gap:8px;margin-top:8px"><button class="btn btn-pri sm">看看怎么做</button><button class="btn btn-ghost sm">以后再说</button></div></div></div>
 <div class="card tight"><div class="row">{av("林","#e8b04a","lg")}<div class="grow"><b>林小舟</b><span class="cap fg3 mono" style="display:block">@lin_xz</span></div><span class="badge b-warn">{I("crown",12)}主管理员</span></div></div>
 <div class="list">{li("phone","我的设备与登录","4 台设备")}{li("finger","通行密钥","已绑定 2 个")}{li("bell","通知设置")}{li("eye","外观","跟随系统 · 深色")}{li("wifioff","省流量模式","移动网络下自动开启")}</div>
 <div class="sect">团队管理</div>
 <div class="list">{li("ticket","邀请码","5 个可用")}{li("team","成员与角色","6 人")}{li("tasks","预算","本月 ¥182 / ¥600")}{li("file","审计记录")}</div>
</div>'''
    page("m25-me", "我的（含添加到主屏幕引导）", "m", phone(body, nav="我的"), group=G,
         desc="PWA 引导只在第二次打开时出现一次，可“以后再说”（7 天后最多再提示 1 次）；团队管理入口按角色显示，普通成员看不到。")

    # ---------- m26 iPhone 添加到主屏幕说明 ----------
    def stp(n_, t, sub):
        return f'<div class="row" style="align-items:flex-start;gap:12px"><span class="av" style="background:var(--pri-soft);color:var(--pri)">{n_}</span><div><b>{t}</b><p class="cap fg3">{sub}</p></div></div>'
    sh = sheet(f'''<div class="row"><h2 class="grow">在 iPhone 上添加到主屏幕</h2><button class="ib" aria-label="关闭">{I("x",20)}</button></div>
{stp(1,"点 Safari 底部的“分享”按钮","图标是一个方框加向上的箭头 " + I("share",14))}
{stp(2,"选择“添加到主屏幕”","找不到就向下滑动菜单")}
{stp(3,"从主屏幕的 Polylogue 图标打开","之后在里面允许通知，才能收到审批推送")}
<div class="banner info">{I("info",18,"pric")}<span class="fg2 cap">需要 iOS / iPadOS 16.4 或更新版本。在 Safari 网页里直接打开时，iPhone 不支持网页推送。</span></div>
<button class="btn btn-pri lg block">知道了</button>''')
    page("m26-pwa-ios-guide", "iPhone 添加到主屏幕说明", "m", phone('<div class="scroll"></div>', nav="我的", overlay=sh), group=G,
         desc="解释推送前提；Android/桌面 Chrome/Edge 直接调用浏览器的安装提示（beforeinstallprompt），不显示此页。")
