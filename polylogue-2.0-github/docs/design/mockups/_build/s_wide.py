# -*- coding: utf-8 -*-
from core import *
from s_innov import steps, vrec_ok
from s_auth import code_boxes, pw_input, rules
from s_work import task_card

GT = "平板（600–1024）"
GD = "电脑（>1024）"


def tab(body, active="任务", review=3):
    return f'<div class="shell" style="grid-template-columns:80px 1fr">{rail(active, review)}<div class="main">{body}</div></div>'


def desk(body, active="任务", role="owner", review=3):
    return f'<div class="shell" style="grid-template-columns:232px 1fr">{side(active, role, review)}<div class="main">{body}</div></div>'


def topbar(title, right=""):
    return f'<header class="topbar"><h1>{title}</h1><span class="sp"></span>{right}</header>'


def inv_rows(owner=True):
    rows = [("K7QM-2XPA", "active", "前端组 · 新同学", "林小舟", "12-02 14:10", "至 12-09", "1 / 3", "王一凡", True),
            ("H2VD-8LQE", "active", "答辩评委（长期）", "林小舟", "12-04 10:20", "长期有效", "0 / 不限", "—", True),
            ("Q8RT-5WZN", "active", "前端组 第二批", "陈默", "12-04 11:05", "至 12-11", "0 / 3", "—", True),
            ("P9XW-4MTR", "used_up", "后端组", "林小舟", "11-20 09:00", "至 12-20", "2 / 2", "赵晴、李四", False),
            ("B3NJ-7KCU", "expired", "试用", "陈默", "11-10 16:42", "11-17 已过期", "0 / 1", "—", False),
            ("M5GH-2RDS", "revoked", "误发到群里", "林小舟", "11-08 20:31", "—", "0 / 5", "—", False)]
    lab = {"active": ("可用", "b-ok"), "used_up": ("已用完", ""), "expired": ("已过期", "b-warn"), "revoked": ("已作废", "b-bad")}
    out = []
    for i, (c, s, note, who, at, exp, use, reg, act) in enumerate(rows):
        l, cls = lab[s]
        can = act and (owner or who == "陈默")
        op = f'<button class="btn sm btn-danger">作废</button>' if can else ('<span class="cap fg3">—</span>' if not act else '<span class="cap fg3">非本人生成</span>')
        out.append(f'<tr class="{"sel" if i == 0 else ""}{" dim" if s in ("expired","revoked","used_up") else ""}"><td class="mono b">{c}</td><td><span class="badge {cls}">{l}</span></td><td>{note}</td><td>{who}</td><td class="num">{at}</td><td>{exp}</td><td class="num">{use}</td><td>{reg}</td><td>{op}</td></tr>')
    return "".join(out)


def build():
    # ===================== 平板 =====================
    body = f'''<div class="col" style="align-items:center;justify-content:center;flex:1;padding:40px">
<div class="card" style="width:520px;padding:32px;gap:18px;border-radius:var(--r-xl)">
 <div class="row"><span class="logo" style="width:44px;height:44px;border-radius:12px;font-size:1.25rem">P</span><div><b style="font-size:1.25rem">加入 Polylogue 团队</b><p class="sec fg3">邀请码只在注册时用一次</p></div></div>
 <div class="field"><label>邀请码</label>{code_boxes(list("K7QM2XPA"))}<span class="oktxt">{I("check",14)}邀请码有效 · 还可使用 2 次</span></div>
 <div class="row" style="gap:14px;align-items:flex-start"><div class="field grow"><label>用户名</label><div class="input okb"><span class="mono">wang_yifan</span><span class="end okc">{I("check",18)}</span></div><span class="hint">登录用，注册后不能改</span></div>
 <div class="field grow"><label>显示名</label><div class="input"><span>王一凡</span></div><span class="hint">可随时改</span></div></div>
 <div class="field"><label>密码</label>{pw_input(9, state="focus")}{rules(["ok","ok","ok","ok"])}</div>
 <div class="field"><label>确认密码</label>{pw_input(9, state="okb")}</div>
 <button class="btn btn-pri lg block">注册并登录</button>
 <p class="sec fg3" style="text-align:center">已有账号？<a class="pric b">去登录</a></p></div></div>'''
    page("t01-register", "平板 · 注册", "t", body, group=GT, desc="平板与电脑的注册/登录为居中卡片（最大宽 520）；用户名与显示名并排。")

    # t02 任务列表 + 房间详情
    lst = f'''<div style="width:320px;border-right:1px solid var(--border);display:flex;flex-direction:column;background:var(--bg)">
<div class="row" style="height:56px;padding:0 16px;border-bottom:1px solid var(--border)"><b style="font-size:1.0625rem" class="grow">任务</b><button class="btn btn-pri sm">{I("plus",14)}新任务</button></div>
<div class="col gap3" style="padding:12px">
 <div class="sect">等你处理 · 2</div>
 <article class="card tight priline"><div class="row"><span class="badge b-bad">高风险</span><b class="sec grow ell">Codex 请求合并</b></div><span class="cap fg2">修登录 Bug · #0412 通过</span></article>
 <div class="sect">进行中</div>
 <div style="outline:2px solid var(--pri);border-radius:var(--r-l)">{task_card("修登录 Bug","X","var(--c-gpt)","Codex · 支付模块",1,"¥3.20")}</div>
 {task_card("默认开启详情模式","C","var(--c-claude)","Claude · 支付模块",2,"¥1.05",warn=True)}
 {task_card("周报自动汇总","G","var(--c-gemini)","Gemini · 运营工具",1,"¥0.40")}</div></div>'''
    room = f'''<div class="main" style="flex:1">
<header class="topbar" style="padding:0 16px"><div class="col" style="gap:0"><b>支付模块</b><span class="cap fg3">3 人在线 · 4 个 Agent</span></div><span class="sp"></span><button class="ib">{I("more",20)}</button></header>
<div class="statusstrip"><span class="chip">{I("shield",14,"warnc")}<b>审批</b>高风险需确认</span><span class="chip"><b>实现</b> 2/4</span><span class="chip">预算 ¥<b>12.4</b> / 30<span class="budget" style="width:60px"><i style="width:41%"></i></span></span></div>
<div class="col gap3" style="padding:16px;flex:1">
 <div class="msg">{av("赵","#c9744a","sm")}<div class="bd"><div class="who"><b>赵晴</b>09:58</div><div class="bubble">@Codex 登录失败后的提示文案也一起改一下</div></div></div>
 <article class="card tight"><div class="row">{ai("X","var(--c-gpt)","sm")}<b class="sec grow">Codex · 修登录 Bug</b><span class="badge b-pri">实现中</span></div>{steps(1)}
  <div class="diff" style="border:1px solid var(--border);border-radius:8px">
   <div class="dl hk"><span class="n"></span><span class="s"></span><span>backend/app/auth.py</span></div>
   <div class="dl del"><span class="n">114</span><span class="s">-</span><span>raise HTTPException(404, "用户不存在")</span></div>
   <div class="dl add"><span class="n">115</span><span class="s">+</span><span>raise HTTPException(401, "用户名或密码错误")</span></div></div>
  <div class="row" style="gap:8px"><button class="btn md grow">{I("play",16)}继续</button><button class="btn md grow">{I("edit",16)}改方向</button><button class="btn md grow btn-danger">{I("stop",16)}叫停</button></div></article>
 <div class="msg" style="justify-content:flex-end"><div class="bd" style="text-align:right"><div class="bubble" style="display:inline-block;background:var(--pri-soft);padding:8px 12px;border-radius:14px 14px 4px 14px">文案用“用户名或密码错误”就行</div><div class="sendst okc" style="display:flex;justify-content:flex-end">{I("check",12)}已发送</div></div></div>
</div>
<div class="composer" style="padding:10px 16px"><button class="ib">{I("at",22)}</button><button class="ib">{I("clip",22)}</button><div class="box2">输入消息…</div><button class="ib">{I("mic",22)}</button><button class="send">{I("send",20)}</button></div></div>'''
    page("t02-tasks-room", "平板 · 任务列表 + 房间", "t", tab(f'<div style="display:flex;flex:1;min-height:0">{lst}{room}</div>'), group=GT,
         desc="平板“列表 + 详情”：左侧 80 宽导航栏（替代底部导航），中栏任务列表 320，右侧房间；状态条显示完整文字。")

    # t03 审阅：并排 diff
    def sx(l, r, lc="", rc=""):
        return f'<div style="display:grid;grid-template-columns:1fr 1fr"><div class="dl {lc}" style="border-right:1px solid var(--border)"><span class="n">{l[0]}</span><span class="s">{l[1]}</span><span>{l[2]}</span></div><div class="dl {rc}"><span class="n">{r[0]}</span><span class="s">{r[1]}</span><span>{r[2]}</span></div></div>'
    diff = "".join([
        sx(("112", " ", "user = find_user(name)"), ("112", " ", "user = find_user(name)")),
        sx(("113", "-", "if not user:"), ("113", "+", "if not user or not ok(pw):"), "del", "add"),
        sx(("114", "-", 'raise 404 "用户不存在"'), ("114", "+", "limiter.hit(name, ip)"), "del", "add"),
        sx(("", "", ""), ("115", "+", 'raise 401 "用户名或密码错误"'), "", "add sel"),
        sx(("", "", ""), ("116", "+", "if user.legacy_token:"), "", "add"),
        sx(("", "", ""), ("117", "+", "  user = migrate(user)"), "", "add"),
        sx(("115", " ", "sess = new_session(user)"), ("118", " ", "sess = new_session(user)")),
    ])
    body = f'''<header class="topbar" style="padding:0 16px"><div class="col" style="gap:0"><b>审阅 · 修登录 Bug</b><span class="cap fg3">Codex · 请求合并到 main · 风险：中</span></div><span class="sp"></span><span class="badge b-ok">#0412 · 18/18</span><span class="badge b-warn">1 条待复核</span></header>
<div class="row" style="gap:6px;padding:10px 16px;border-bottom:1px solid var(--border);background:var(--surface)"><span class="chip" style="border-color:var(--pri);color:var(--fg)">auth.py <span class="okc">+30</span> <span class="badc">−5</span></span><span class="chip">api.py +10 −2</span><span class="chip">test_auth.py +2</span></div>
<div class="diff d-wide" style="border-top:0">{diff}
<div class="cmt" style="margin-left:calc(50% + 52px)"><div class="row cap">{av("林","#e8b04a","sm")}<b>我</b><span class="fg3">第 115 行 · 刚刚</span></div><span>这里的 401 会让旧客户端弹出登录框吗？</span>
<div class="row cap">{ai("X","var(--c-gpt)","sm")}<b>Codex</b><span class="fg2">不会：旧客户端走 refresh，见第 144 行。已补测试 T-login-legacy-03。</span></div></div></div>
<div class="sp"></div>
<div class="row" style="gap:10px;padding:12px 16px;border-top:1px solid var(--border);background:var(--surface)"><button class="btn md">请求修改</button><span class="sp"></span><button class="btn md">{I("comment",18)}评论</button><button class="btn btn-pri md">{I("merge",18)}批准合并 · 绑定 #0412</button></div>'''
    page("t03-review-diff", "平板 · 审阅（并排 diff）", "t", tab(body, "审阅"), group=GT,
         desc="平板与电脑用并排 diff；文件切换为顶部标签；评论线程挂在右侧行下。")

    # t04 邀请码：列表 + 详情
    body = f'''{topbar("邀请码", f'<button class="btn btn-pri md">{I("plus",18)}生成邀请码</button>')}
<div style="display:grid;grid-template-columns:1fr 1fr;gap:0;flex:1;min-height:0">
<div class="col gap3" style="padding:16px;border-right:1px solid var(--border)">
 <div class="seg sm"><button class="on">全部 24</button><button>可用 5</button><button>已用完</button><button>过期/作废</button></div>
 <div class="list">
  <div class="li" style="background:var(--pri-soft)"><div class="grow"><span class="mono b">K7QM-2XPA</span><small>前端组 · 新同学 · 林小舟</small></div><span class="badge b-ok">可用</span></div>
  <div class="li"><div class="grow"><span class="mono b">H2VD-8LQE</span><small>答辩评委（长期）· 林小舟</small></div><span class="badge b-ok">可用</span></div>
  <div class="li"><div class="grow"><span class="mono b">Q8RT-5WZN</span><small>前端组 第二批 · 陈默</small></div><span class="badge b-ok">可用</span></div>
  <div class="li" style="opacity:.7"><div class="grow"><span class="mono b">P9XW-4MTR</span><small>后端组 · 林小舟</small></div><span class="badge">已用完</span></div>
  <div class="li" style="opacity:.7"><div class="grow"><span class="mono b">B3NJ-7KCU</span><small>试用 · 陈默</small></div><span class="badge b-warn">已过期</span></div>
  <div class="li" style="opacity:.7"><div class="grow"><span class="mono b">M5GH-2RDS</span><small>误发到群里 · 林小舟</small></div><span class="badge b-bad">已作废</span></div></div></div>
<div class="col gap4" style="padding:20px">
 <div class="row"><span class="mono b" style="font-size:1.5rem;letter-spacing:.1em">K7QM-2XPA</span><span class="badge b-ok">可用</span></div>
 <dl class="kv" style="font-size:.9375rem;gap:10px 16px"><dt>备注</dt><dd>前端组 · 新同学 <a class="pric cap">编辑</a></dd><dt>创建人</dt><dd>林小舟</dd><dt>创建时间</dt><dd>2026-12-02 14:10</dd><dt>有效期</dt><dd>7 天 · 至 12-09 14:10</dd><dt>次数</dt><dd>已用 1 / 共 3</dd></dl>
 <div class="sect">谁用它注册了</div>
 <div class="list"><div class="li">{av("王","#4cc38a","sm")}<div class="grow"><span class="t">王一凡</span><small class="mono">@wang_yifan</small></div><span class="cap fg3">12-03 21:04</span></div></div>
 <div class="row" style="gap:8px"><button class="btn md">{I("copy",18)}复制</button><button class="btn md">{I("link",18)}注册链接</button><span class="sp"></span><button class="btn md btn-danger">作废</button></div>
 <p class="cap fg3">作废后已注册的账号不受影响。所有操作写入审计记录。</p></div></div>'''
    page("t04-invites", "平板 · 邀请码（列表 + 详情）", "t", tab(body, "我的"), group=GT, desc="平板横竖屏均为列表 + 详情双栏。")

    # ===================== 电脑 =====================
    # d01 登录
    body = f'''<div style="display:grid;grid-template-columns:1.1fr 1fr;height:100%">
<div style="background:radial-gradient(circle at 25% 20%,rgba(124,140,255,.16),transparent 55%),var(--surface);border-right:1px solid var(--border);display:flex;flex-direction:column;justify-content:center;align-items:center;gap:20px;padding:48px">
 <div class="card" style="width:440px;background:var(--bg);gap:12px;box-shadow:var(--sh-2)">
  <div class="row"><span class="badge b-ok"><span class="dot ok"></span>多人多 Agent 协作中</span><span class="sp"></span><span class="badge mono">{I("branch",12)}polylogue/app · main</span></div>
  {task_card("修登录 Bug","X","var(--c-gpt)","Codex · 真实合并验证 #0412 通过",3,"18/18")}
  <div class="conflict-link">{I("alert",16)}<span class="grow">「详情模式」×「清理旧模式」组合后失败</span></div>
  <div class="row cap fg3" style="gap:14px"><span class="row" style="gap:4px">{I("shield",14)}高风险审批当场验证</span><span class="row" style="gap:4px">{I("handshake",14)}借出一次验收</span></div></div>
 <p class="sec fg3" style="max-width:440px;text-align:center">一支混编团队在同一个仓库里开发：每次合并都有真实测试记录，冲突在写代码前就被指出来。</p></div>
<div class="col" style="justify-content:center;padding:0 120px;gap:18px">
 <span class="logo" style="width:48px;height:48px;border-radius:12px;font-size:1.375rem">P</span>
 <div><h1 style="font-size:2rem;font-weight:700">登录 Polylogue</h1><p class="fg3" style="margin-top:4px">用你注册时设置的用户名和密码。</p></div>
 <div class="field" style="max-width:380px"><label>用户名</label><div class="input"><span class="mono">lin_xz</span></div></div>
 <div class="field" style="max-width:380px"><label>密码</label>{pw_input(10, state="focus", ac="current-password")}</div>
 <div class="row" style="gap:10px;max-width:380px"><button class="btn btn-pri lg grow">登录</button><button class="btn lg">{I("finger",20)}通行密钥</button></div>
 <div class="row sec fg3" style="gap:18px"><a class="pric">我有重置码</a><a class="pric">用邀请码注册</a><a>老用户迁移登录</a></div></div></div>'''
    page("d01-login", "电脑 · 登录", "d", body, group=GD, desc="沿用现有左右分栏登录页，左侧展示新卖点；表单最大宽 380。")

    # d02 工作台（A + B）
    left = f'''<div style="width:300px;border-right:1px solid var(--border);display:flex;flex-direction:column">
<div class="row" style="height:48px;padding:0 14px;border-bottom:1px solid var(--border)"><b class="grow">任务 · 支付模块</b><button class="btn btn-ghost sm">{I("plus",14)}</button></div>
<div class="col gap3" style="padding:12px">
 <article class="card tight priline"><div class="row">{ai("X","var(--c-gpt)","sm")}<b class="sec grow">修登录 Bug</b><span class="badge b-pri">待批准</span></div>{steps(3)}</article>
 <article class="card tight warnline"><div class="row">{ai("C","var(--c-claude)","sm")}<b class="sec grow">默认开启详情模式</b></div>{steps(2,True)}
  <div class="decl"><span class="k dep">依赖</span><code>GET /api/report ?mode=detail</code></div><div class="decl"><span class="k chg">改变</span><code>defaultMode basic→detail</code></div>
  <div class="conflict-link">{I("alert",14)}<span class="grow cap">与「清理旧报告模式」冲突</span></div></article>
 <article class="card tight warnline"><div class="row">{ai("X","var(--c-gpt)","sm")}<b class="sec grow">清理旧报告模式</b></div>{steps(2)}
  <div class="decl"><span class="k chg">改变</span><code>GET /api/report 删除 mode=detail</code></div>
  <div class="conflict-link">{I("alert",14)}<span class="grow cap">与「默认开启详情模式」冲突</span></div></article>
 <article class="card tight"><div class="row">{ai("G","var(--c-gemini)","sm")}<b class="sec">统一错误码</b></div>{steps(1)}</article></div></div>'''
    center = f'''<div class="main" style="flex:1;border-right:1px solid var(--border)">
<div class="statusstrip" style="padding:8px 16px"><span class="chip">{I("shield",14,"warnc")}<b>审批</b>高风险需确认</span><span class="chip"><b>验证</b> 3/4</span><span class="chip">预算 ¥<b>12.4</b> / ¥30<span class="budget" style="width:80px"><i style="width:41%"></i></span></span><span class="sp"></span><span class="chip">{av("林","#e8b04a","sm")}{av("赵","#c9744a","sm")}{av("王","#4cc38a","sm")} 3 人在线</span></div>
<div class="col gap4" style="padding:18px 22px;flex:1">
 <div class="msg">{av("王","#4cc38a","sm")}<div class="bd"><div class="who"><b>王一凡</b>10:01</div><div class="bubble">@Claude 把报告页默认改成详情模式</div></div></div>
 <div class="msg">{ai("P","var(--pri)","sm")}<div class="bd"><div class="who"><b>Polylogue</b>系统 · 10:06</div>
  <div class="card tight badline" style="margin-top:6px;max-width:620px"><div class="row"><span class="badge b-bad">{I("alert",12)}已确认冲突</span><b class="sec grow">默认开启详情模式 × 清理旧报告模式</b><span class="cap fg3">组合验证 #0420</span></div>
  <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px">
   <div class="cell ok"><span class="fg3">原版</span><b class="okc">通过</b></div><div class="cell ok"><span class="fg3">仅 A</span><b class="okc">通过</b></div>
   <div class="cell ok"><span class="fg3">仅 B</span><b class="okc">通过</b></div><div class="cell bad"><span class="fg3">A + B</span><b class="badc">失败</b></div></div>
  <div class="req">GET /api/report?mode=detail  →  422  "mode: 'detail' is not a valid ReportMode"</div>
  <div class="row" style="gap:8px"><button class="btn sm">{I("copy",14)}复制 curl</button><button class="btn sm">{I("play",14)}重跑</button><button class="btn sm">看双方改动</button><span class="sp"></span><span class="cap fg3">已通知 王一凡、赵晴</span></div></div></div></div>
 <div class="msg">{av("赵","#c9744a","sm")}<div class="bd"><div class="who"><b>赵晴</b>10:08</div><div class="bubble">那我先保留 detail，标记为弃用，下个版本再删。</div></div></div></div>
<div class="composer" style="padding:10px 16px"><button class="ib">{I("at",20)}</button><button class="ib">{I("clip",20)}</button><div class="box2">输入消息…</div><button class="send">{I("send",18)}</button></div></div>'''
    right = f'''<div style="width:380px;display:flex;flex-direction:column;background:var(--bg)">
<div class="row" style="height:48px;padding:0 14px;border-bottom:1px solid var(--border)"><b class="grow">任务工作副本 · 修登录 Bug</b><span class="badge b-pri">待批准</span></div>
<div class="col gap3" style="padding:14px">
 <div class="row cap fg3 mono">{I("branch",14)}wt/codex-login-fix ← main</div>
 <div class="row sec"><span class="mono okc">+42</span><span class="mono badc">−7</span><span class="fg3">· 3 文件 · 领先 4 个提交</span></div>
 {vrec_ok()}
 <div class="vrec stale"><div class="row"><span class="badge b-warn">{I("refresh",12)}示例：验证过期</span></div><span class="cap fg2">若 main 前进（a81d0e4 → 7b2e915），上方记录变灰，批准按钮变为“重新验证”。</span></div>
 <div class="row cap"><span class="badge b-mute">{I("edit",12)}手工登记</span><span class="fg3">2.0 时期的记录，无测试</span></div>
 <hr class="hr">
 <div class="row" style="gap:8px"><button class="btn md">退回</button><button class="btn btn-pri md grow">{I("merge",18)}批准合并 · 绑定 #0412</button></div>
 <span class="cap fg3">高风险：需当场验证（通行密钥 / 密码）。</span></div></div>'''
    body = f'''<header class="topbar"><h1>支付模块</h1><span class="cap fg3">polylogue/app · 4 个 Agent</span><span class="sp"></span><button class="btn sm">{I("handshake",14)}请人验收</button><button class="ib">{I("more",20)}</button></header>
<div style="display:flex;flex:1;min-height:0">{left}{center}{right}</div>'''
    page("d02-workbench", "电脑 · 工作台（真实合并验证 + 接口冲突）", "d", desk(body), group=GD,
         desc="三栏：任务卡（含接口意图与互相提醒）/ 房间时间线（系统发出的四格冲突卡）/ 工作副本面板（验证记录 + 绑定批准）。")

    # d03 审阅（并排 diff + 结论栏）
    def sx2(l, r, lc="", rc=""):
        return f'<div style="display:grid;grid-template-columns:1fr 1fr"><div class="dl {lc}" style="border-right:1px solid var(--border)"><span class="n">{l[0]}</span><span class="s">{l[1]}</span><span>{l[2]}</span></div><div class="dl {rc}"><span class="n">{r[0]}</span><span class="s">{r[1]}</span><span>{r[2]}</span></div></div>'
    dif = "".join([
        f'<div class="dl hk"><span class="n"></span><span class="s"></span><span>@@ -112,9 +112,12 @@ def login(body):</span></div>',
        sx2(("112", " ", "    user = find_user(body.username)"), ("112", " ", "    user = find_user(body.username)")),
        sx2(("113", "-", "    if not user:"), ("113", "+", "    if not user or not verify(user, body.pw):"), "del", "add"),
        sx2(("114", "-", '        raise HTTPException(404, "用户不存在")'), ("114", "+", "        limiter.hit(body.username, ip)"), "del", "add"),
        sx2(("", "", ""), ("115", "+", '        raise HTTPException(401, "用户名或密码错误")'), "", "add"),
        sx2(("", "", ""), ("116", "+", "    if user.legacy_token:"), "", "add sel"),
        sx2(("", "", ""), ("117", "+", "        user = migrate_legacy(user)"), "", "add"),
        sx2(("115", " ", "    sess = new_session(user, device)"), ("118", " ", "    sess = new_session(user, device)")),
        sx2(("116", " ", "    return sess.public()"), ("119", " ", "    return sess.public()")),
        f'<div class="dl hk"><span class="n"></span><span class="s"></span><span>@@ -140,4 +143,6 @@ def refresh(token):</span></div>',
        sx2(("140", " ", "    t = load_token(token)"), ("143", " ", "    t = load_token(token)")),
        sx2(("", "", ""), ("144", "+", "    if t.expired and t.legacy:"), "", "add"),
        sx2(("", "", ""), ("145", "+", "        return reissue(t)"), "", "add"),
    ])
    files = f'''<div style="width:200px;border-right:1px solid var(--border);padding:12px;display:flex;flex-direction:column;gap:6px">
<div class="sect">文件 · 3</div>
<div class="nav on" style="height:auto;padding:8px 10px"><div class="grow"><span class="mono sec">auth.py</span><small class="cap fg3" style="display:block"><span class="okc">+30</span> <span class="badc">−5</span> · 风险高</small></div></div>
<div class="nav" style="height:auto;padding:8px 10px"><div class="grow"><span class="mono sec">api.py</span><small class="cap fg3" style="display:block">+10 −2</small></div></div>
<div class="nav" style="height:auto;padding:8px 10px"><div class="grow"><span class="mono sec">test_auth.py</span><small class="cap fg3" style="display:block">+2 · 已看 ✓</small></div></div>
<hr class="hr" style="margin:8px 0"><div class="sect">证据</div>
<span class="badge b-ok" style="align-self:flex-start">{I("flask",12)}测试 18/18 · #0412</span>
<span class="badge b-ok" style="align-self:flex-start">{I("check",12)}测过 c0ffee2</span>
<span class="badge b-mute" style="align-self:flex-start">AI 推断 1 条</span></div>'''
    concl = f'''<div style="width:330px;border-left:1px solid var(--border);padding:14px;display:flex;flex-direction:column;gap:12px;background:var(--bg)">
<div class="row"><b class="grow">结论 · 3</b><span class="badge b-warn">1 待复核</span></div>
<article class="card tight warnline"><div class="row"><span class="badge b-warn">{I("refresh",12)}待复核</span><span class="sp"></span><span class="cap fg3">赵晴 负责</span></div>
 <b class="sec">旧客户端仍能登录</b>
 <dl class="kv cap" style="font-size:.75rem"><dt>依赖</dt><dd class="mono">POST /api/auth/login · auth.py</dd><dt>测试</dt><dd class="mono">T-login-legacy-03</dd><dt>验证于</dt><dd><span class="sha old">3f9a2c1</span> → <span class="sha">9d41b7e</span></dd></dl>
 <span class="cap warnc">新提交改了 auth.py 第 113–117 行（左侧已高亮）</span>
 <div class="row" style="gap:6px"><button class="btn sm">{I("flask",12)}打开测试</button><button class="btn sm">跳到 diff</button><span class="sp"></span><button class="btn sm" style="color:var(--pri)">重新确认</button></div></article>
<article class="card tight"><div class="row"><span class="badge b-ok">仍有效</span><span class="sp"></span><span class="cap fg3">王一凡</span></div><b class="sec">登录页文案正确</b><span class="cap fg3 mono">Login.tsx · T-ui-login-copy · 9d41b7e</span></article>
<article class="card tight"><div class="row"><span class="badge b-ok">仍有效</span><span class="sp"></span><span class="cap fg3">陈默</span></div><b class="sec">会话 30 天无活动过期</b><span class="cap fg3 mono">sessions.py · T-session-expiry · 9d41b7e</span></article></div>'''
    body = f'''<header class="topbar"><div class="col" style="gap:0"><h1>审阅 · 修登录 Bug</h1><span class="cap fg3">Codex 请求合并到 main · 风险：中 · 新提交 9d41b7e</span></div><span class="sp"></span>
<button class="btn md">请求修改</button><button class="btn btn-pri md is-disabled">{I("merge",16)}批准合并（先复核 1 条）</button></header>
<div style="display:flex;flex:1;min-height:0">{files}<div class="main" style="flex:1"><div class="diff d-wide" style="border-top:0">{dif}</div></div>{concl}</div>'''
    page("d03-review", "电脑 · 审阅（并排 diff + 待复核结论）", "d", desk(body, "审阅"), group=GD,
         desc="左文件与证据、中并排 diff、右结论栏；有“待复核”时批准按钮禁用并写明原因。")

    # d04 邀请码（主管理员）
    body = f'''{topbar("邀请码", f'<span class="cap fg3">长期保存 · 仅管理员可见</span><button class="btn btn-pri md">{I("plus",18)}生成邀请码</button>')}
<div class="page">
 <div class="row" style="gap:16px"><div class="card tight priline" style="flex:1;flex-direction:row;align-items:center"><span class="warnc">{I("crown",20)}</span><div class="grow"><b class="sec">初始管理员码</b><p class="cap fg3">部署时生成，已用于创建主管理员账号。只有主管理员能看到和更换。</p></div><span class="mono b" style="letter-spacing:.14em">•••• ••••</span><button class="btn sm">{I("eye",14)}显示</button><button class="btn sm">更换</button></div>
 <div class="seg sm" style="width:420px"><button class="on">全部 24</button><button>可用 5</button><button>已用完 9</button><button>过期/作废 10</button></div></div>
 <div class="pane"><table class="tbl"><thead><tr><th>邀请码</th><th>状态</th><th>备注</th><th>创建人</th><th>创建时间</th><th>有效期</th><th>已用 / 可用</th><th>注册的人</th><th></th></tr></thead><tbody>{inv_rows(True)}</tbody></table></div>
 <p class="cap fg3">用过、过期、作废的码都不会消失。作废只影响以后的注册，已注册的账号不受影响。所有操作写入审计记录。</p></div>'''
    page("d04-invites-owner", "电脑 · 邀请码（主管理员）", "d", desk(body, "邀请码"), group=GD, desc="表格视图，可按状态筛选；点行在右侧抽屉展开详情（同平板详情栏）。")

    body = f'''{topbar("邀请码", f'<span class="cap fg3">长期保存 · 仅管理员可见</span><button class="btn btn-pri md">{I("plus",18)}生成邀请码</button>')}
<div class="page" style="position:relative">
 <div class="pane"><table class="tbl"><thead><tr><th>邀请码</th><th>状态</th><th>备注</th><th>创建人</th><th>创建时间</th><th>有效期</th><th>已用 / 可用</th><th>注册的人</th><th></th></tr></thead><tbody>{inv_rows(False)}</tbody></table></div></div>
<div class="scrim"></div>
<div class="dialog"><div class="row"><h2 class="grow">生成邀请码</h2>{I("x",20,"fg3")}</div>
 <div class="field"><span class="lbl">有效期</span><div class="seg sm"><button>1 天</button><button class="on">7 天</button><button>30 天</button><button class="lock">{I("lock",12)} 长期</button></div></div>
 <div class="field"><span class="lbl">可用次数</span><div class="row"><div class="seg sm grow"><button>1 次</button><button class="on">多次</button><button class="lock">{I("lock",12)} 不限</button></div><div class="input" style="width:100px;height:38px"><span>3</span><span class="end cap">/ 最多 10</span></div></div></div>
 <div class="field"><span class="lbl">备注</span><div class="input"><span class="ph">例如：前端组 第二批</span></div></div>
 <div class="banner info">{I("info",18,"pric")}<span class="cap fg2">你是授权管理员：最长 30 天、最多 10 次；只能作废自己生成的码；看不到初始管理员码。</span></div>
 <div class="row" style="justify-content:flex-end;gap:8px"><button class="btn md">取消</button><button class="btn btn-pri md">生成</button></div></div>'''
    page("d04b-invites-admin", "电脑 · 邀请码（授权管理员 + 生成弹窗）", "d", desk(body, "邀请码", role="admin"), group=GD,
         desc="授权管理员：能看到全部邀请码记录，但看不到初始管理员码卡；他人生成的码显示“非本人生成”而无作废按钮；生成弹窗中“长期/不限”上锁。电脑端用居中弹窗。")

    # d05 成员与角色
    def mr(ch, c, name, u, role, budget, used, last, me=False, off=False, sel=False):
        rb = {"owner": f'<span class="badge b-warn">{I("crown",12)}主管理员</span>', "admin": '<span class="badge b-info">授权管理员</span>', "member": '<span class="badge">成员</span>'}[role]
        st = '<span class="badge b-mute">已停用</span>' if off else '<span class="badge b-ok">正常</span>'
        return f'<tr class="{"sel" if sel else ""}{" dim" if off else ""}"><td><div class="row">{av(ch,c,"sm")}<b>{name}</b>{"<span class=cap>（我）</span>" if me else ""}</div></td><td class="mono">@{u}</td><td>{rb}</td><td>{st}</td><td class="num">{used} / {budget}</td><td>{last}</td></tr>'
    body = f'''{topbar("成员与角色", f'<span class="cap fg3">6 人 · 团队本月 ¥182 / ¥600</span>')}
<div style="display:flex;flex:1;min-height:0">
<div class="page"><div class="pane"><table class="tbl"><thead><tr><th>成员</th><th>用户名</th><th>角色</th><th>状态</th><th>本月用量 / 预算</th><th>最近活动</th></tr></thead><tbody>
{mr("林","#e8b04a","林小舟","lin_xz","owner","¥200","¥64","刚刚",me=True)}
{mr("陈","#4fb3f0","陈默","chen_mo","admin","¥120","¥41","12 分钟前",sel=True)}
{mr("王","#4cc38a","王一凡","wang_yifan","member","¥50","¥38","今天")}
{mr("赵","#c9744a","赵晴","zhao_qing","member","¥80","¥27","1 小时前")}
{mr("李","#7a52c7","李四","li_si","member","¥50","¥12","昨天")}
{mr("吴","#8b93a7","吴桐","wu_tong","member","¥0","¥0","11-20",off=True)}
</tbody></table></div>
<div class="banner warn">{I("clock",18,"warnc")}<div class="grow"><b>主管理员转让：等待 陈默 确认</b><span class="fg2">你于 11:02 发起，48 小时内有效。对方确认后你会变成授权管理员。</span></div><button class="btn sm">撤回</button></div></div>
<div style="width:380px;border-left:1px solid var(--border);padding:18px;display:flex;flex-direction:column;gap:14px;background:var(--surface)">
 <div class="row">{av("陈","#4fb3f0","lg")}<div class="grow"><b style="font-size:1.0625rem">陈默</b><span class="cap fg3 mono" style="display:block">@chen_mo · 11 月 2 日加入</span></div><span class="badge b-info">授权管理员</span></div>
 <dl class="kv"><dt>本月用量</dt><dd>¥41 / ¥120</dd><dt>设备</dt><dd>2 台 · 最近 12 分钟前</dd><dt>授予人</dt><dd>林小舟 · 11 月 5 日</dd></dl>
 <div class="sect">角色</div>
 <div class="list"><div class="li"><div class="grow"><span class="t sec">撤销授权管理员</span><small>变回普通成员，所有设备上的管理页面立即关闭</small></div><span class="badge">{I("lock",12)}需验证</span></div>
 <div class="li"><div class="grow"><span class="t sec">转让主管理员</span><small>等待对方确认中</small></div><span class="badge b-warn">进行中</span></div></div>
 <div class="sect">账号</div>
 <div class="list"><div class="li"><div class="grow"><span class="t sec">生成密码重置码</span><small>24 小时有效 · 只有主管理员能给授权管理员生成</small></div>{I("chev",16,"fg3")}</div>
 <div class="li"><div class="grow"><span class="t sec">调整月度预算</span><small>当前 ¥120 · 单人上限 ¥200</small></div>{I("chev",16,"fg3")}</div>
 <div class="li"><div class="grow"><span class="t sec badc">停用账号</span><small>可恢复；设备立即退出</small></div>{I("chev",16,"fg3")}</div></div>
 <div class="sp"></div>
 <details class="cap fg3"><summary>危险区：永久删除账号（需二次确认 + 当场验证）</summary></details></div></div>'''
    page("d05-members", "电脑 · 成员与角色（主管理员）", "d", desk(body, "成员与角色"), group=GD,
         desc="表格 + 右侧详情；转让进行中横幅可撤回；敏感项带“需验证”标识。")
