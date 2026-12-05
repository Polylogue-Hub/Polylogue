# -*- coding: utf-8 -*-
from core import *

G = "创新点 A–D"


def steps(cur=2, warn=False):
    names = ["计划", "实现", "验证", "合并"]
    bars = "".join(f'<i class="{"d" if i < cur else ("w" if (i == cur and warn) else ("c" if i == cur else ""))}"></i>' for i in range(4))
    lbl = "".join(f'<span class="{"c" if i == cur else ""}">{n}</span>' for i, n in enumerate(names))
    return f'<div class="col" style="gap:4px"><div class="steps">{bars}</div><div class="steplbl">{lbl}</div></div>'


def vrec_ok(run="0412"):
    return f'''<div class="vrec ok">
 <div class="row"><span class="badge b-ok">{I("check",12)}通过</span><b class="sec grow">真实合并验证 #{run}</b><span class="cap fg3">09:32</span></div>
 <dl class="kv"><dt>测过的提交</dt><dd><span class="sha">c0ffee2</span> <span class="cap fg3">= main <span class="mono">a81d0e4</span> + 本分支 <span class="mono">3f9a2c1</span></span></dd>
 <dt>测试配方</dt><dd>后端单测 + 登录冒烟 <span class="cap fg3">（recipe: backend-auth）</span></dd>
 <dt>结果</dt><dd>18 / 18 通过 · 用时 2 分 41 秒</dd></dl>
 <div class="row" style="gap:8px"><button class="btn sm">{I("file",14)}测试日志</button><button class="btn sm">{I("commit",14)}看合并结果</button></div></div>'''


def build():
    # ---------- m13 A：工作副本详情（通过，可批准） ----------
    body = f'''{appbar("修登录 Bug", sub="任务工作副本 · wt/codex-login-fix")}
<div class="px col gap3" style="padding-top:12px">
 <div class="row">{ai("X","var(--c-gpt)","sm")}<span class="sec"><b>Codex</b> · 王一凡的 Agent</span><span class="sp"></span><span class="badge b-pri">待批准合并</span></div>
 {steps(3)}
 <div class="card tight"><div class="row sec"><b class="grow">改动</b><span class="mono okc">+42</span><span class="mono badc">−7</span><span class="fg3">· 3 个文件</span></div>
 <div class="cap fg3 mono">backend/app/auth.py · backend/app/api.py · tests/test_auth.py</div></div>
 <div class="sect">合并前验证（真实执行，不是登记）</div>
 {vrec_ok()}
 <div class="banner">{I("info",18,"fg3")}<span class="fg2 cap">批准会绑定测试 #0412。如果合并前主分支或本分支再变化，这次批准会自动失效，需要重新验证。</span></div>
 <div class="sect">历史</div>
 <div class="list"><div class="li" style="min-height:48px"><span class="badge b-bad">{I("x",12)}失败</span><div class="grow sec">#0409 · <span class="mono">b71c0d3</span><small>17/18 · test_legacy_token 失败 · 08:50</small></div>{I("chev",16,"fg3")}</div></div>
</div><div class="sp"></div>
<div class="px row" style="gap:8px;padding-bottom:8px;padding-top:8px;border-top:1px solid var(--border);background:var(--surface)">
 <button class="btn md" style="width:96px">退回</button>
 <button class="btn btn-pri md grow">{I("merge",18)}批准合并 · 绑定 #0412</button></div>'''
    page("m13-merge-verified", "A 真实合并验证 · 通过可批准", "m", phone(body), group=G,
         desc="工作副本详情：显示实际测过的候选提交（= main + 分支的合并结果）、测试配方、结论与时间；批准按钮写明绑定的测试编号。")

    # ---------- m13b A：列表中的四种状态 ----------
    def wt(title, agent, ch, color, inner, badge):
        return f'<article class="card tight"><div class="row">{ai(ch,color,"sm")}<b class="sec grow ell">{title}</b>{badge}</div><div class="cap fg3">{agent}</div>{inner}</article>'
    stale = f'''<div class="vrec stale"><div class="row"><span class="badge b-warn">{I("refresh",12)}需要重新验证</span><span class="sp"></span><span class="cap fg3">上次通过 #0412</span></div>
 <span class="cap fg2">主分支在 09:40 前进了 2 个提交（<span class="sha old">a81d0e4</span> → <span class="sha">7b2e915</span>），上次的测试结果不再代表现在要合并的代码。</span>
 <button class="btn btn-pri sm" style="align-self:flex-start">{I("play",12)}重新验证（约 3 分钟）</button></div>'''
    fail = f'''<div class="vrec fail"><div class="row"><span class="badge b-bad">{I("x",12)}失败</span><span class="cap fg3 grow">#0415 · <span class="mono">e21a9f0</span> · 09:51</span></div>
 <span class="cap fg2">20 项中 1 项失败：<span class="mono">test_report_mode_default</span></span>
 <div class="row" style="gap:8px"><button class="btn sm">看失败原因</button><button class="btn sm">交给 Agent 修</button></div></div>'''
    conflict = f'''<div class="vrec fail"><div class="row"><span class="badge b-bad">{I("alert",12)}冲突</span><span class="cap fg3 grow">#0416 · 09:55</span></div>
 <span class="cap fg2">与主分支在 <span class="mono">frontend/src/api.ts</span> 第 40–52 行有文本冲突，无法生成候选提交。</span>
 <button class="btn sm" style="align-self:flex-start">让 Agent 变基并解决</button></div>'''
    manual = f'''<div class="row cap"><span class="badge b-mute">{I("edit",12)}手工登记</span><span class="fg3">陈默 11 月 28 日登记为已合并 · 无测试记录</span></div>'''
    body = f'''{appbar("工作副本", sub="支付模块 · 4 个")}
<div class="px col gap3" style="padding-top:12px">
 {wt("修登录 Bug", "Codex · 王一凡", "X", "var(--c-gpt)", stale, '<span class="badge b-warn">验证过期</span>')}
 {wt("默认开启详情模式", "Claude · 王一凡", "C", "var(--c-claude)", fail, '<span class="badge b-bad">验证失败</span>')}
 {wt("统一错误码", "Gemini · 赵晴", "G", "var(--c-gemini)", conflict, '<span class="badge b-bad">有冲突</span>')}
 {wt("旧版首页改版", "DeepSeek · 陈默", "D", "var(--c-deepseek)", manual, '<span class="badge b-ok">已合并</span>')}
</div>'''
    page("m13b-merge-states", "A 验证状态：过期 / 失败 / 冲突 / 手工登记", "m", phone(body, nav="任务"), group=G,
         desc="分支或主分支变化 → “需要重新验证”，批准不可用；失败/冲突给下一步；2.0 时期的旧记录标“手工登记”。")

    # ---------- m14 B：任务卡的接口意图声明与互相提醒 ----------
    def task(title, who, ch, color, decls, warn_to):
        d = "".join(f'<div class="decl"><span class="k {k}">{"依赖" if k=="dep" else "改变"}</span><span><code>{a}</code> <span class="fg3">{b}</span></span></div>' for k, a, b in decls)
        return f'''<article class="card tight warnline"><div class="row">{ai(ch,color,"sm")}<b class="grow">{title}</b><span class="badge">计划中</span></div>
 <div class="cap fg3">{who}</div><div class="sect" style="margin:2px 0 0">接口意图</div>{d}
 <div class="conflict-link" style="color:var(--warn);background:color-mix(in srgb,var(--warn) 10%,var(--surface));border-color:color-mix(in srgb,var(--warn) 40%,transparent)">{I("alert",16)}<span class="grow">可能与「{warn_to}」冲突</span>{I("chev",16)}</div></article>'''
    body = f'''{appbar("支付模块", sub="任务 · 3 进行中")}
<div class="px col gap3" style="padding-top:12px">
 <div class="banner warn">{I("alert",18,"warnc")}<div><b>发现 1 对任务的接口意图互相矛盾</b><span class="fg2">还没写代码，现在协调成本最低。</span></div></div>
 {task("默认开启详情模式", "王一凡 · Claude", "C", "var(--c-claude)",
       [("dep","GET /api/report","?mode=detail"),("chg","ReportView.defaultMode","basic → detail")], "清理旧报告模式")}
 {task("清理旧报告模式", "赵晴 · Codex", "X", "var(--c-gpt)",
       [("chg","GET /api/report","删除枚举值 mode=detail"),("dep","GET /api/report","?mode=basic")], "默认开启详情模式")}
 <p class="cap fg3">第一版只识别 OpenAPI 里的路径、字段和枚举值。声明由 Agent 起草、负责人确认，可在任务卡上修改。</p>
</div>'''
    page("m14-intent-warning", "B 接口意图声明与计划阶段提醒", "m", phone(body, nav="任务"), group=G,
         desc="两张任务卡互相提醒（黄色 = 计划阶段的可能冲突）；点提醒进入冲突详情。")

    # ---------- m14b B：冲突对详情（四格 + 复现请求） ----------
    body = f'''{appbar("冲突详情", sub="默认开启详情模式 × 清理旧报告模式")}
<div class="px col gap3" style="padding-top:12px">
 <div class="row"><span class="badge b-bad">{I("alert",12)}已确认冲突</span><span class="cap fg3">组合验证 #0420 · 10:06</span></div>
 <p class="sec">两项改动<b>单独都能通过</b>，合在一起时，打开报告页会失败。</p>
 <div class="grid4">
  <div class="cell ok"><span class="fg3">原版</span><b class="okc">{I("check",14)} 通过</b><span class="fg3">默认 basic</span></div>
  <div class="cell ok"><span class="fg3">仅 A（王一凡）</span><b class="okc">{I("check",14)} 通过</b><span class="fg3">默认 detail，后端支持</span></div>
  <div class="cell ok"><span class="fg3">仅 B（赵晴）</span><b class="okc">{I("check",14)} 通过</b><span class="fg3">默认 basic，仍受支持</span></div>
  <div class="cell bad"><span class="fg3">A + B</span><b class="badc">{I("x",14)} 失败</b><span class="fg3">默认 detail，后端已删除</span></div>
 </div>
 <div class="sect">可复现的失败请求</div>
 <div class="req">GET /api/report?mode=detail
→ 422 Unprocessable Entity
{{"detail":"mode: 'detail' is not a valid ReportMode"}}</div>
 <div class="row" style="gap:8px"><button class="btn sm">{I("copy",14)}复制 curl</button><button class="btn sm">{I("play",14)}在 A+B 上重跑</button><button class="btn sm">看双方改动</button></div>
 <div class="sect">涉及的改动</div>
 <div class="cap fg2 col gap1"><span><b>A</b> <span class="mono">frontend/src/pages/Report.tsx</span> 第 12 行 · <span class="sha">3f9a2c1</span></span>
 <span><b>B</b> <span class="mono">backend/app/report.py</span> 第 40 行 · <span class="sha">9d41b7e</span></span></div>
</div><div class="sp"></div>
<div class="px" style="padding:8px 16px;border-top:1px solid var(--border);background:var(--surface)"><button class="btn btn-pri md block">{I("at",18)}@ 王一凡 和 赵晴 一起决定</button></div>'''
    page("m14b-intent-conflict", "B 冲突对组合验证（四格）", "m", phone(body), group=G,
         desc="原版/仅A/仅B/A+B 四格；失败格给出可重跑的请求与返回；主按钮把双方拉进同一讨论。")

    # ---------- m15 C：A 发起验收申请 ----------
    sh = sheet(f'''<div class="row"><h2 class="grow">请人验收这一版</h2><button class="ib" aria-label="关闭">{I("x",20)}</button></div>
<div class="field"><span class="lbl">验收人</span><div class="input">{av("赵","#c9744a","sm")}<span>赵晴</span><span class="cap fg3">· 设备离线（2 小时前在线）</span><span class="end">{I("chevd",18)}</span></div></div>
<div class="field"><span class="lbl">测试项目 <span class="fg3" style="font-weight:400">赵晴公开的验收能力</span></span>
 <div class="list"><div class="li" style="min-height:52px"><span class="box on">{I("check",14)}</span><div class="grow"><span class="t sec">旧客户端兼容用例</span><small>私有 · 42 条 · 在赵晴的设备上运行，内容不会发给你</small></div></div></div></div>
<div class="field"><span class="lbl">候选提交（固定，不能改）</span><div class="input dis"><span class="sha">c0ffee2</span><span class="cap fg3">修登录 Bug · 合并候选</span></div></div>
<div class="row" style="gap:12px"><div class="field grow"><span class="lbl">费用上限</span><div class="input"><span class="num">¥ 2.00</span></div></div>
 <div class="field grow"><span class="lbl">有效期</span><div class="input"><span>24 小时</span><span class="end">{I("chevd",18)}</span></div></div></div>
<p class="cap fg3">你只会拿到：用例编号、通过/失败、脱敏摘要、提交编号。费用记在你的预算上。</p>
<button class="btn btn-pri lg block">{I("send",18)}发送验收申请</button>''')
    page("m15-borrow-request", "C 发起一次性验收申请（A 侧）", "m", phone('<div class="scroll"></div>', overlay=sh), group=G,
         desc="A 选择验收人和对方公开的测试项目；候选提交锁定；明确告知能拿到哪些字段、费用归属。")

    # ---------- m16 C：B 手机上的审批抽屉 ----------
    sh = sheet(f'''<div class="row">{av("王","#4cc38a")}<div class="grow"><h2>王一凡 请你验收一次</h2><span class="cap fg3">支付模块 · 修登录 Bug · 2 分钟前</span></div></div>
<dl class="kv" style="font-size:var(--fs-body);gap:10px 14px">
 <dt>候选提交</dt><dd><span class="sha">c0ffee2</span> <a class="pric cap">看改动 +42 −7</a></dd>
 <dt>测试项目</dt><dd>旧客户端兼容用例（42 条）</dd>
 <dt>运行位置</dt><dd>你的 Windows 电脑 <span class="badge b-ok">在线</span></dd>
 <dt>费用上限</dt><dd>¥2.00 · 记在王一凡名下</dd>
 <dt>有效期</dt><dd>至明天 10:20，只能用一次</dd></dl>
<div class="banner">{I("shield",18,"okc")}<span class="fg2 cap">只回传：用例编号、通过/失败、脱敏摘要、提交编号。用例内容和日志留在你的设备上。开发 Agent 不能修改这套用例。</span></div>
<div class="row" style="gap:10px"><button class="btn md" style="width:110px">拒绝</button><button class="btn btn-pri md grow">{I("face",18)}批准并运行</button></div>
<button class="btn btn-ghost sm" style="align-self:center">只看用例清单（不批准）</button>''')
    body = f'''{appbar("通知", back=False)}<div class="scroll"></div>'''
    page("m16-borrow-approve", "C 验收申请审批抽屉（B 侧）", "m", phone(body, nav="通知", notif=2, overlay=sh), group=G,
         desc="推送直达；五项关键信息一屏看完；批准即当场验证并在 B 的设备上运行。")

    # ---------- m17 C：结果卡与各状态 ----------
    res = f'''<article class="card tight badline"><div class="row">{I("handshake",18,"badc")}<b class="grow">赵晴的验收 · 未通过（1 项）</b><span class="cap fg3">10:31</span></div>
 <dl class="kv"><dt>提交</dt><dd><span class="sha">c0ffee2</span></dd><dt>结果</dt><dd><b class="okc">41 通过</b> · <b class="badc">1 失败</b></dd></dl>
 <div class="list"><div class="li" style="min-height:44px;padding:8px 10px"><span class="badge b-bad">失败</span><div class="grow cap"><span class="mono">LC-017</span> · 2.3 版客户端刷新令牌后被要求重新登录<small>脱敏摘要 · 原始日志留在赵晴设备</small></div></div></div>
 <span class="cap fg3">费用 ¥0.42 / 上限 ¥2.00 · 授权已用完</span></article>'''
    def st(badge, text, act=""):
        return f'<div class="li" style="min-height:52px">{badge}<div class="grow cap fg2">{text}</div>{act}</div>'
    body = f'''{appbar("修登录 Bug", sub="验收记录")}
<div class="px col gap3" style="padding-top:12px">
 {res}
 <div class="sect">其他状态示例</div>
 <div class="list">
  {st('<span class="badge b-warn">'+I("clock",12)+'等待上线</span>', "赵晴的设备离线。申请已保留，她上线后会收到推送。", '<button class="btn sm">撤销</button>')}
  {st('<span class="badge b-pri">等待批准</span>', "已送达赵晴的 2 台设备 · 剩 23 小时")}
  {st('<span class="badge b-info">运行中</span>', "在赵晴的电脑上运行 · 已完成 18/42")}
  {st('<span class="badge b-mute">已超时</span>', "24 小时内未批准，申请已失效。", '<button class="btn sm">再次申请</button>')}
  {st('<span class="badge b-mute">已撤销</span>', "你在 10:02 撤销了申请。")}
  {st('<span class="badge b-warn">'+I("refresh",12)+'提交已变</span>', "候选提交从 c0ffee2 变成 5ab3e70，旧授权作废，需要重新申请。", '<button class="btn btn-pri sm">重新申请</button>')}
  {st('<span class="badge b-bad">已拒绝</span>', "赵晴：先修完 LC-017 再找我。")}
 </div></div>'''
    page("m17-borrow-result", "C 验收结果卡与状态全集", "m", phone(body), group=G,
         desc="结果只含用例编号/通过失败/脱敏摘要/提交编号；列出等待上线、等待批准、运行中、超时、撤销、提交变化、拒绝。")

    # ---------- m18 D：待复核结论 ----------
    def concl(state, text, owner, deps, test, sha, note=""):
        b = {"recheck": f'<span class="badge b-warn">{I("refresh",12)}待复核</span>', "ok": f'<span class="badge b-ok">{I("check",12)}仍有效</span>', "ai": '<span class="badge b-mute">AI 推断</span>'}[state]
        cls = "warnline" if state == "recheck" else ""
        acts = (f'<div class="row" style="gap:8px"><button class="btn sm">{I("flask",14)}打开测试</button><button class="btn sm">{I("file",14)}看变化的 diff</button><span class="sp"></span><button class="btn btn-pri sm">重新确认</button></div>' if state == "recheck" else "")
        return f'''<article class="card tight {cls}"><div class="row">{b}<span class="sp"></span><span class="cap fg3">{owner}</span></div>
 <b class="sec">{text}</b>
 <dl class="kv cap" style="font-size:var(--fs-cap)"><dt>依赖</dt><dd class="mono">{deps}</dd><dt>测试</dt><dd class="mono">{test}</dd><dt>验证于</dt><dd>{sha}</dd></dl>{note}{acts}</article>'''
    body = f'''{appbar("审阅 · 修登录 Bug", sub="风险：中 · 新提交 9d41b7e")}
<div class="px col gap3" style="padding-top:12px">
 <div class="banner warn">{I("refresh",18,"warnc")}<div><b>新提交改动了 1 条结论依赖的代码</b><span class="fg2">只需复核下面标黄的 1 条，其他 2 条仍有效。所有必跑检查仍会在新版本上重新执行。</span></div></div>
 {concl("recheck","旧客户端仍能登录","赵晴 确认","POST /api/auth/login<br>backend/app/auth.py","T-login-legacy-03",'<span class="sha old">3f9a2c1</span> → 现在 <span class="sha">9d41b7e</span>',
        '<span class="cap warnc">auth.py 第 114–146 行在新提交中被修改</span>')}
 {concl("ok","登录页文案正确","王一凡 确认","frontend/src/pages/Login.tsx","T-ui-login-copy",'<span class="sha">9d41b7e</span>')}
 {concl("ok","会话 30 天无活动过期","陈默 确认","backend/app/sessions.py","T-session-expiry",'<span class="sha">9d41b7e</span>')}
</div>'''
    page("m18-review-recheck", "D 待复核结论", "m", phone(body, nav="审阅"), group=G,
         desc="每条结论：负责人、依赖的接口/文件、测试编号、验证过的提交；依赖变化 → 待复核，一键打开测试和 diff。")
