# -*- coding: utf-8 -*-
from core import *

G = "管理：邀请码与成员"

STATUS = {"active": ("可用", "b-ok"), "used_up": ("已用完", ""), "expired": ("已过期", "b-warn"), "revoked": ("已作废", "b-bad")}


def invite_card(code, status, note, creator, created, expiry, used, total, regs=None, mine=True, open_=False, can_revoke=True):
    lbl, cls = STATUS[status]
    dim = ' style="opacity:.72"' if status in ("expired", "revoked", "used_up") else ""
    reg = ""
    if regs and open_:
        rows = "".join(f'<div class="row sec">{av(n[0], c, "sm")}<span class="grow">{n} <span class="fg3 mono cap">@{u}</span></span><span class="cap fg3">{t}</span></div>' for n, u, c, t in regs)
        reg = f'<hr class="hr"><div class="col" style="gap:8px"><span class="cap fg3">谁用它注册了</span>{rows}</div>'
    elif regs:
        reg = f'<button class="row cap fg3" style="height:28px">{I("chevd",14)}已有 {len(regs)} 人用它注册 · 展开</button>'
    act = ""
    if status == "active":
        act = (f'<div class="row" style="gap:8px"><button class="btn sm">{I("copy",14)}复制</button><button class="btn sm">{I("share",14)}分享链接</button><span class="sp"></span>'
               + (f'<button class="btn sm btn-danger">作废</button>' if can_revoke else '<span class="cap fg3">他人生成，不能作废</span>') + "</div>")
    tot = "不限" if total is None else total
    return f'''<article class="card tight"{dim}>
 <div class="row"><span class="mono b" style="font-size:1.0625rem;letter-spacing:.08em">{code}</span><span class="badge {cls}">{lbl}</span><span class="sp"></span><span class="cap fg3 num">已用 {used} / {tot}{"" if total is None else " 次"}</span></div>
 <div class="sec">{note}</div>
 <div class="cap fg3">{creator} 创建 · {created} · {expiry}</div>{reg}{act}</article>'''


def build():
    # ---------- m07 邀请码（主管理员） ----------
    body = f'''{appbar("邀请码", right=f'<button class="ib" aria-label="筛选">{I("filter",20)}</button>')}
<div class="px col gap3" style="padding-top:12px">
 <div class="card tight priline"><div class="row">{I("crown",18,"warnc")}<b class="sec grow">初始管理员码</b><span class="badge">仅主管理员可见</span></div>
  <div class="row"><span class="mono b" style="letter-spacing:.14em">•••• ••••</span><button class="btn sm btn-ghost">{I("eye",14)}显示</button><span class="sp"></span><button class="btn sm">更换</button></div>
  <span class="cap fg3">部署时生成。已用于创建你的账号，更换后旧码立即失效。</span></div>
 <div class="seg sm" role="tablist"><button class="on">全部 24</button><button>可用 5</button><button>已用完</button><button>过期/作废</button></div>
 {invite_card("K7QM-2XPA", "active", "前端组 · 新同学", "林小舟", "12 月 2 日", "7 天后到期", 1, 3,
              regs=[("王一凡", "wang_yifan", "#4cc38a", "12 月 3 日 21:04")], open_=True)}
 {invite_card("H2VD-8LQE", "active", "答辩评委（长期）", "林小舟", "今天 10:20", "长期有效", 0, None, can_revoke=True)}
 {invite_card("P9XW-4MTR", "used_up", "后端组", "林小舟", "11 月 20 日", "30 天", 2, 2, regs=[1, 2])}
 {invite_card("B3NJ-7KCU", "expired", "试用", "陈默", "11 月 10 日", "已于 11 月 17 日过期", 0, 1)}
</div>'''
    fab = f'<button class="btn btn-pri lg" style="position:absolute;right:16px;bottom:106px;box-shadow:var(--sh-2);z-index:5">{I("plus",20)}生成邀请码</button>'
    page("m07-invites-owner", "邀请码管理（主管理员）", "m", phone(body, nav="我的", overlay=fab), group=G,
         desc="长期保存：所有码永不消失，仅改状态。主管理员额外看到“初始管理员码”卡片，可作废任何人的码。")

    # ---------- m08 邀请码（授权管理员） + 生成抽屉 ----------
    body = f'''{appbar("邀请码")}
<div class="px col gap3" style="padding-top:12px">
 <div class="seg sm"><button class="on">全部 23</button><button>可用 4</button><button>已用完</button><button>过期/作废</button></div>
 {invite_card("K7QM-2XPA", "active", "前端组 · 新同学", "林小舟", "12 月 2 日", "7 天后到期", 1, 3, can_revoke=False)}
 {invite_card("H2VD-8LQE", "active", "答辩评委临时账号", "陈默（我）", "今天 10:20", "30 天", 0, 10)}
</div>'''
    sh = sheet(f'''<div class="row"><h2 class="grow">生成邀请码</h2><button class="ib" aria-label="关闭">{I("x",20)}</button></div>
<div class="field"><span class="lbl">有效期</span><div class="seg"><button>1 天</button><button class="on">7 天</button><button>30 天</button><button class="lock" aria-disabled="true">{I("lock",12)} 长期</button></div></div>
<div class="field"><span class="lbl">可用次数</span><div class="seg"><button>1 次</button><button class="on">多次</button><button class="lock" aria-disabled="true">{I("lock",12)} 不限</button></div>
 <div class="row"><div class="input" style="width:120px"><span class="num">3</span><span class="end cap">次</span></div><span class="hint">你最多可设 10 次</span></div></div>
<div class="field"><span class="lbl">备注 <span class="fg3" style="font-weight:400">方便以后知道发给了谁</span></span><div class="input"><span>前端组 · 新同学</span></div></div>
<div class="banner info">{I("info",18,"pric")}<span class="fg2">授权管理员可生成最长 30 天、最多 10 次的码。“长期有效”“不限次数”需主管理员生成。注册的人一律是普通成员。</span></div>
<button class="btn btn-pri lg block">生成</button>''')
    page("m08-invites-admin-create", "邀请码（授权管理员视图 + 生成抽屉）", "m", phone(body, nav="我的", overlay=sh), group=G,
         desc="授权管理员：无初始管理员码卡片；他人生成的码不显示“作废”；生成抽屉里“长期/不限”带锁并说明原因，次数上限 10。")

    # ---------- m08b 生成成功 ----------
    sh = sheet(f'''<div class="col" style="align-items:center;gap:10px;padding-top:8px">
 <span class="ib" style="background:color-mix(in srgb,var(--ok) 16%,transparent);color:var(--ok);width:56px;height:56px;border-radius:50%">{I("check",28)}</span>
 <h2>邀请码已生成</h2>
 <div class="mono b" style="font-size:2rem;letter-spacing:.14em">Q8RT–5WZN</div>
 <span class="sec fg3">7 天后到期 · 可用 3 次 · 备注：前端组 · 新同学</span></div>
<div class="row" style="gap:8px"><button class="btn md grow">{I("copy",18)}复制邀请码</button><button class="btn md grow">{I("link",18)}复制注册链接</button></div>
<button class="btn btn-pri lg block">{I("share",18)}分享给同学</button>
<p class="cap fg3" style="text-align:center">它会一直保存在邀请码列表里，可以随时查看谁用它注册了。</p>''')
    page("m08b-invite-created", "邀请码生成成功", "m", phone('<div class="scroll"></div>', nav="我的", overlay=sh), group=G,
         desc="生成后给出复制/分享；注册链接带 ?invite= 参数，打开注册页自动填入。")

    # ---------- m09 成员与角色 ----------
    def mem(ch, color, name, user, role, sub, me=False, off=False):
        rb = {"owner": f'<span class="badge b-warn">{I("crown",12)}主管理员</span>', "admin": '<span class="badge b-info">授权管理员</span>', "member": '<span class="badge">成员</span>'}[role]
        o = ' style="opacity:.55"' if off else ""
        offb = '<span class="badge b-mute">已停用</span>' if off else ""
        return f'<div class="li"{o}>{av(ch,color)}<div class="grow"><div class="row"><span class="t">{name}</span>{"<span class=\"cap fg3\">（我）</span>" if me else ""}</div><small class="mono">@{user} · {sub}</small></div>{offb}{rb}<button class="ib" aria-label="更多操作">{I("more",20)}</button></div>'
    body = f'''{appbar("成员与角色", sub="6 人 · 本月已用 ¥182 / ¥600")}
<div class="px col gap3" style="padding-top:12px">
 <div class="input"><span class="fg3">{I("search",18)}</span><span class="ph">搜索名字或用户名</span></div>
 <div class="list">
  {mem("林","#e8b04a","林小舟","lin_xz","owner","¥64 本月",me=True)}
  {mem("陈","#4fb3f0","陈默","chen_mo","admin","¥41 本月")}
  {mem("王","#4cc38a","王一凡","wang_yifan","member","¥38 本月 · 今天加入")}
  {mem("赵","#c9744a","赵晴","zhao_qing","member","¥27 本月")}
  {mem("李","#7a52c7","李四","li_si","member","¥12 本月")}
  {mem("吴","#8b93a7","吴桐","wu_tong","member","11 月 20 日停用",off=True)}
 </div>
 <p class="cap fg3">授予、撤销授权管理员和转让主管理员时，所有管理员都会收到通知，并写入审计记录。</p>
</div>'''
    page("m09-members", "成员与角色", "m", phone(body, nav="我的"), group=G,
         desc="列表显示角色徽章与本月用量；每行“⋯”打开操作抽屉。普通成员看到的是只读版本（只显示同房间成员，无“⋯”）。")

    # ---------- m10 成员操作抽屉（主管理员对普通成员） ----------
    def act(ic, t, sub, cls="", lock=False):
        lk = f'<span class="badge">{I("lock",12)}需验证</span>' if lock else I("chev", 18, "fg3")
        return f'<div class="li" style="padding:10px 4px;{"" if not cls else ""}"><span class="ib {cls}" style="background:var(--surface-2);width:40px;height:40px">{I(ic,20)}</span><div class="grow"><span class="t {cls}">{t}</span><small>{sub}</small></div>{lk}</div>'
    sh = sheet(f'''<div class="row">{av("王","#4cc38a","lg")}<div class="grow"><h2>王一凡</h2><span class="cap fg3 mono">@wang_yifan · 成员 · 12 月 3 日通过 K7QM-2XPA 加入</span></div></div>
<div style="display:flex;flex-direction:column">
 {act("shield","设为授权管理员","可发邀请码、管理成员、分配预算",lock=True)}
 {act("key","生成密码重置码","24 小时有效，只能用一次")}
 {act("tasks","调整月度预算","当前 ¥50 / 月，单人上限 ¥120")}
 {act("crown","把主管理员转让给他","对方确认后生效，你会变成授权管理员",lock=True)}
 {act("ban","停用账号","可随时恢复；他的设备会立即退出","badc")}
</div>
<p class="cap fg3">永久删除账号在 电脑端 → 成员详情 → 危险区，需二次确认。</p>''')
    page("m10-member-actions", "成员操作抽屉（主管理员）", "m", phone(body, nav="我的", overlay=sh), group=G,
         desc="主管理员视角。授权管理员打开同一抽屉时：无“设为授权管理员/转让”；对授权管理员与主管理员行不显示“重置码/停用”。")

    # ---------- m11 当场验证 ----------
    sh = sheet(f'''<div class="col" style="align-items:center;gap:8px;text-align:center;padding-top:6px">
 <span class="ib" style="background:var(--pri-soft);color:var(--pri);width:56px;height:56px;border-radius:50%">{I("face",30)}</span>
 <h2>确认是你本人</h2>
 <p class="sec fg2">你要把 <b>王一凡</b> 设为<b>授权管理员</b>。这是敏感操作，需要在这台设备上重新验证。</p></div>
<button class="btn btn-pri lg block">{I("face",20)}用面容 / 指纹验证</button>
<div class="row cap fg3" style="gap:10px"><hr class="hr grow"><span>或输入密码</span><hr class="hr grow"></div>
<div class="field">{'<div class="input" data-autocomplete="current-password"><span class="ph">当前密码</span><span class="end">' + I("eye",20) + '</span></div>'}</div>
<button class="btn md block">取消</button>
<p class="cap fg3" style="text-align:center">验证通过后 5 分钟内的其他敏感操作不再重复询问。所有管理员会收到通知。</p>''')
    page("m11-step-up", "敏感操作当场验证", "m", phone('<div class="scroll"></div>', nav="我的", overlay=sh), group=G,
         desc="适用：授予/撤销授权管理员、转让、永久删除、修改全局设置、高风险审批。首选通行密钥，备选密码。")

    # ---------- m12 转让主管理员（对方确认） ----------
    body = f'''{appbar("通知", back=False)}<div class="scroll"></div>'''
    sh = sheet(f'''<div class="row">{I("crown",24,"warnc")}<h2 class="grow">林小舟 想把主管理员转让给你</h2></div>
<div class="kv"><dt>发起时间</dt><dd>今天 11:02（48 小时内有效）</dd><dt>发起设备</dt><dd>Windows 电脑 · Edge</dd></div>
<div class="banner warn">{I("alert",18,"warnc")}<div><b>接受后你将负责</b><span class="fg2">团队规则、团队总预算与单人上限、授予或撤销授权管理员、全局设置。林小舟会变成授权管理员。</span></div></div>
<button class="btn btn-pri lg block">{I("face",20)}验证身份并接受</button>
<button class="btn md block">婉拒</button>''')
    page("m12-transfer-accept", "转让主管理员 · 对方确认", "m", phone(body, nav="通知", notif=1, overlay=sh), group=G,
         desc="转让分两步：发起方当场验证 → 接收方在自己设备上验证并接受。发起方的成员页显示“等待陈默确认 · 撤回”。")
