# -*- coding: utf-8 -*-
from core import *

G = "账号与登录"


def code_boxes(chars, cur=None, err=False):
    out = []
    for i, c in enumerate(chars):
        if i == 4:
            out.append("<em>–</em>")
        cls = "cur" if i == cur else ("f" if c else "")
        style = ' style="border-color:var(--bad)"' if err else ""
        out.append(f'<span class="{cls}"{style}>{c or ("<i class=caret></i>" if i == cur else "")}</span>')
    return f'<div class="codebox" role="group" aria-label="邀请码，8 位">{"".join(out)}</div>'


def pw_input(dots=10, shown=None, state="", ac="new-password"):
    val = f'<span class="mono">{shown}</span>' if shown else '<span style="letter-spacing:3px">' + "•" * dots + "</span>"
    eye = I("eyeoff" if shown else "eye", 20)
    return (f'<div class="input {state}" data-autocomplete="{ac}">{val}'
            f'<span class="end"><button class="ib" style="width:40px;height:40px" aria-label="{"隐藏" if shown else "显示"}密码">{eye}</button></span></div>')


def rules(states):
    names = ["6–64 位", "含大写字母", "含小写字母", "含数字"]
    out = []
    for n, s in zip(names, states):
        ic = I("check", 14) if s == "ok" else (I("x", 14) if s == "no" else '<span class="dot" style="width:6px;height:6px;margin:0 4px"></span>')
        out.append(f'<span class="{s}">{ic}{n}</span>')
    return f'<div class="rules" style="display:grid;grid-template-columns:1fr 1fr" aria-live="polite">{"".join(out)}</div>'


def build():
    # ---------- m01 注册（填写中） ----------
    body = f'''{appbar("注册 Polylogue", back=True, plain=True)}
<div class="px col gap4" style="padding-top:4px">
 <div><h1 style="font-size:var(--fs-h1);font-weight:700">用邀请码加入团队</h1>
 <p class="sec fg3" style="margin-top:4px">邀请码只在注册时用一次。以后在任何设备上都用你自己的用户名和密码登录。</p></div>
 <div class="field"><label>邀请码 <span class="fg3" style="font-weight:400">可整段粘贴</span></label>
  {code_boxes(list("K7QM2XPA"))}
  <span class="oktxt">{I("check",14)}邀请码有效 · 林小舟创建 · 还可使用 2 次</span></div>
 <div class="field"><label>用户名 <span class="fg3" style="font-weight:400">登录用，注册后不能改</span></label>
  <div class="input okb" data-autocomplete="username"><span class="mono">wang_yifan</span><span class="end okc">{I("check",18)}</span></div>
  <span class="hint">3–20 位，小写字母、数字、下划线。可以用</span></div>
 <div class="field"><label>显示名 <span class="fg3" style="font-weight:400">队友看到的名字，可随时改</span></label>
  <div class="input"><span>王一凡</span></div></div>
 <div class="field"><label>密码</label>{pw_input(7, state="focus")}
  {rules(["ok","ok","ok","no"])}</div>
 <div class="field"><label>确认密码</label><div class="input dis"><span class="ph">再输入一次</span></div></div>
</div>
<div class="sp"></div>
<div class="px" style="padding-bottom:8px"><button class="btn btn-pri lg block is-disabled" aria-disabled="true">注册并登录</button>
<p class="cap fg3" style="text-align:center;margin-top:10px">已有账号？<a class="pric b">去登录</a></p></div>'''
    page("m01-register", "注册（填写中）", "m", phone(body), group=G,
         desc="邀请码 8 位、4-4 分组，整段粘贴自动分格；用户名实时查重；密码规则逐条实时打勾；未满足前主按钮禁用。")

    # ---------- m02 注册（错误态） ----------
    body = f'''{appbar("注册 Polylogue", back=True, plain=True)}
<div class="px col gap4" style="padding-top:4px">
 <div class="field"><label>邀请码</label>
  {code_boxes(list("K7QM2XPB"), err=True)}
  <span class="errtxt">{I("alert",14)}<span>这个邀请码已过期（12 月 1 日到期）。请向管理员要一个新的。</span></span></div>
 <div class="field"><label>用户名</label>
  <div class="input err"><span class="mono">linxiaozhou</span><span class="end badc">{I("x",18)}</span></div>
  <span class="errtxt">{I("alert",14)}<span>这个用户名已被占用，换一个试试：linxiaozhou2、lin_xz</span></span></div>
 <div class="field"><label>显示名</label><div class="input"><span>小周</span></div></div>
 <div class="field"><label>密码</label>{pw_input(shown="Passw0rd", state="err")}
  {rules(["ok","ok","ok","ok"])}
  <div class="banner bad" role="alert">{I("alert",18,"badc")}<div><b>这个密码太常见了</b><span class="fg2">“Passw0rd” 虽然满足规则，但出现在常见弱密码名单里，很容易被猜中。换一个只有你知道的组合。</span></div></div></div>
 <div class="field"><label>确认密码</label><div class="input err"><span style="letter-spacing:3px">••••••••</span></div>
  <span class="errtxt">{I("alert",14)}两次输入的密码不一致</span></div>
</div>
<div class="sp"></div>
<div class="px" style="padding-bottom:8px"><button class="btn btn-pri lg block is-disabled">注册并登录</button></div>'''
    page("m02-register-errors", "注册（错误态汇总）", "m", phone(body), group=G,
         desc="错误态：邀请码过期 / 用户名占用（给出可用建议）/ 黑名单命中说明原因 / 确认密码不一致。密码已切换为明文显示。")

    # ---------- m03 登录 ----------
    def login_body():
        return f'''<div class="px col gap4" style="padding-top:56px">
 <span class="logo" style="width:52px;height:52px;border-radius:14px;font-size:1.5rem">P</span>
 <div><h1 style="font-size:1.75rem;font-weight:700">登录</h1><p class="sec fg3" style="margin-top:4px">用你注册时设置的用户名和密码。</p></div>
 <div class="field"><label>用户名</label><div class="input" data-autocomplete="username"><span class="mono">wang_yifan</span></div></div>
 <div class="field"><label>密码</label>{pw_input(9, state="focus", ac="current-password")}</div>
 <div class="row" style="justify-content:space-between"><span class="check"><span class="box on">{I("check",14)}</span>在这台设备上保持登录</span></div>
 <button class="btn btn-pri lg block">登录</button>
 <button class="btn lg block">{I("finger",20)}用通行密钥登录</button>
 <div class="col gap1" style="align-items:center;margin-top:4px">
  <span class="sec fg3">忘记密码？<a class="pric b">我有重置码</a></span>
  <span class="sec fg3">还没有账号？<a class="pric b">用邀请码注册</a></span>
  <span class="cap fg3" style="margin-top:6px">老用户（以前用“名字 + 邀请码”登录）：<a class="pric">从这里登录一次</a></span></div>
</div>'''
    page("m03-login", "登录", "m", phone(login_body()), group=G,
         desc="用户名 autocomplete=username，密码 autocomplete=current-password；显示密码按钮；通行密钥为次按钮；忘记密码走重置码。")
    page("m03-login-light", "登录（浅色主题）", "m", phone(login_body()), theme="light", group=G, desc="同 m03，浅色 token。")

    # ---------- m03b 登录失败 + 限速 ----------
    body = f'''<div class="px col gap4" style="padding-top:56px">
 <span class="logo" style="width:52px;height:52px;border-radius:14px;font-size:1.5rem">P</span>
 <div><h1 style="font-size:1.75rem;font-weight:700">登录</h1></div>
 <div class="banner bad" role="alert">{I("alert",18,"badc")}<div><b>用户名或密码错误</b><span class="fg2">连续失败 5 次，请 <b class="num" style="display:inline">00:28</b> 后再试。等待时间会随失败次数增加，但不会永久锁定。</span></div></div>
 <div class="field"><label>用户名</label><div class="input"><span class="mono">wang_yifan</span></div></div>
 <div class="field"><label>密码</label>{pw_input(9, state="err", ac="current-password")}</div>
 <button class="btn btn-pri lg block is-disabled">28 秒后可重试</button>
 <button class="btn lg block">{I("finger",20)}用通行密钥登录</button>
 <p class="sec fg3" style="text-align:center">想不起密码？请管理员给你生成一个<b>重置码</b>，然后 <a class="pric b">输入重置码</a></p>
</div>'''
    page("m03b-login-error", "登录（失败与限速）", "m", phone(body), group=G,
         desc="统一文案“用户名或密码错误”，不泄露账号是否存在；按账号+IP 逐步加长等待，按钮显示倒计时。")

    # ---------- m04 老用户迁移 ----------
    body = f'''{appbar("完成账号升级", back=False, plain=True, right=f'<span class="badge b-warn" style="margin-right:12px">必填</span>')}
<div class="px col gap3">
 <div class="banner pri">{I("info",18,"pric")}<div><b>欢迎回来，赵晴</b><span class="fg2">Polylogue 不再用邀请码登录。设置好用户名和密码后，以后在任何设备上都用它们登录。旧方式将在 <b style="display:inline">2027 年 1 月 3 日</b>关闭。</span></div></div>
 <div class="tl" style="margin-top:4px"><div><span class="m ok">{I("check",14)}</span><div>已用旧方式验证身份<small>名字 + 邀请码 · 刚刚</small></div></div>
 <div><span class="m cur">2</span><div><b>设置用户名和密码</b> <span class="cap fg3">房间、Agent、预算都会保留</span></div></div>
 <div><span class="m">3</span><div class="fg3">绑定通行密钥（可跳过）</div></div></div>
 <div class="field"><label>用户名 <span class="fg3" style="font-weight:400">设置后不能改</span></label><div class="input okb"><span class="mono">zhao_qing</span><span class="end okc">{I("check",18)}</span></div></div>
 <div class="field"><label>显示名</label><div class="input"><span>赵晴</span><span class="end cap">已沿用原名字</span></div></div>
 <div class="field"><label>新密码</label>{pw_input(10)}{rules(["ok","ok","ok","ok"])}</div>
 <div class="field"><label>确认新密码</label>{pw_input(10, state="okb")}</div>
</div><div class="sp"></div>
<div class="px" style="padding-bottom:8px"><button class="btn btn-pri lg block">保存并继续</button>
<p class="cap fg3" style="text-align:center;margin-top:8px">完成前无法进入其他页面</p></div>'''
    page("m04-migrate", "老用户迁移（强制设置）", "m", phone(body), group=G,
         desc="旧“名字+邀请码”登录成功后直接进入本页，无返回按钮；显示过渡期截止日；显示名预填。")

    # ---------- m05 重置码设新密码 ----------
    body = f'''{appbar("用重置码设新密码", plain=True)}
<div class="px col gap4">
 <p class="sec fg2">重置码由管理员生成，24 小时内有效，只能用一次。设好新密码后，你其他设备上的登录会全部退出。</p>
 <div class="field"><label>用户名</label><div class="input"><span class="mono">wang_yifan</span></div></div>
 <div class="field"><label>重置码</label>{code_boxes(list("R4TN9WEK"))}
  <span class="oktxt">{I("check",14)}有效 · 陈默 于 今天 10:12 生成 · 剩余 21 小时</span></div>
 <div class="field"><label>新密码</label>{pw_input(shown="Lemon7tree", ac="new-password")}{rules(["ok","ok","ok","ok"])}</div>
 <div class="field"><label>确认新密码</label>{pw_input(10, state="okb")}</div>
</div><div class="sp"></div>
<div class="px" style="padding-bottom:8px"><button class="btn btn-pri lg block">设置新密码并登录</button></div>'''
    page("m05-reset", "重置码设新密码", "m", phone(body), group=G,
         desc="重置码与邀请码同样的 4-4 分格；校验后显示生成人和剩余时间；成功后其他设备全部下线。")

    # ---------- m06 我的设备与会话 ----------
    def dev(ic, name, sub, cur=False, act=True):
        tag = '<span class="badge b-ok">这台设备</span>' if cur else ""
        btn = "" if cur else f'<button class="btn sm btn-danger">退出</button>'
        return f'<div class="li"><span class="ib" style="background:var(--surface-2);width:40px;height:40px">{I(ic,20)}</span><div class="grow"><div class="row"><span class="t ell">{name}</span>{tag}</div><small>{sub}</small></div>{btn}</div>'
    body = f'''{appbar("我的设备与登录")}
<div class="px col gap3" style="padding-top:14px">
 <p class="sec fg3">每台设备一条登录。30 天不用会自动退出，使用中自动续期。改密码后其他设备会全部退出。</p>
 <div class="list">
  {dev("phone","iPhone 15 · Safari（已添加到主屏幕）","上海 · 正在使用 · 可审批",cur=True)}
  {dev("laptop","Windows 电脑 · Edge","上海 · 12 分钟前 · 可审批")}
  {dev("tablet","iPad · Safari","杭州 · 3 天前")}
  {dev("phone","Android 手机 · Chrome","未知位置 · 26 天前 · 4 天后过期")}
 </div>
 <button class="btn md block btn-danger">{I("logout",18)}退出其他所有设备（3 台）</button>
 <div class="sect">最近活动</div>
 <div class="list">
  <div class="li"><div class="grow"><span class="t sec">在 Windows 电脑 上批准了合并</span><small>“修登录 Bug” · 今天 09:41</small></div></div>
  <div class="li"><div class="grow"><span class="t sec">新设备登录：iPad · Safari</span><small>杭州 · 12 月 1 日 20:15</small></div></div>
  <div class="li"><div class="grow"><span class="t sec">修改了密码</span><small>其他 2 台设备已退出 · 11 月 28 日</small></div></div>
 </div>
</div>'''
    toast = f'<div class="toast" style="bottom:110px">{I("check",18)}已退出“旧 MacBook · Chrome”，它需要重新登录</div>'
    page("m06-devices", "我的设备与会话", "m", phone(body, nav="我的", overlay=toast), group=G,
         desc="设备列表 + 最近活动；单台退出立即生效（安全原因不提供撤销），Toast 告知结果；“退出其他所有设备”需确认抽屉；退出后该设备立即失去审批能力。")
