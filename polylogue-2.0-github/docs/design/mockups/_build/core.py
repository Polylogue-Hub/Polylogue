# -*- coding: utf-8 -*-
"""Polylogue 2.0 第一阶段设计稿生成器 —— 共享 token、组件样式与外框。
只生成 docs/design/mockups/*.html（自包含，无外部资源）。"""
import pathlib

OUT = pathlib.Path(__file__).resolve().parent.parent
SIZES = {"m": (390, 844), "t": (820, 1180), "d": (1440, 900)}
PAGES = []  # (file, title, size, theme, group, desc)

TOKENS = r"""
html[data-theme=dark]{color-scheme:dark;
 --bg:#0d1017;--surface:#131824;--surface-2:#1a1f2b;--surface-3:#222a3b;
 --border:#262d3d;--border-strong:#363e53;
 --fg:#e6e9ef;--fg-2:#a5adc2;--fg-3:#8b93a7;
 --pri:#7c8cff;--pri-hover:#8e9cff;--pri-press:#6a7af0;--on-pri:#0b0d14;--pri-soft:rgba(124,140,255,.16);
 --ok:#4cc38a;--warn:#e8b04a;--bad:#f26d6d;--info:#4fb3f0;--on-status:#0b0d14;
 --scrim:rgba(4,6,10,.62);
 --sh-1:0 1px 2px rgba(0,0,0,.35);--sh-2:0 8px 24px rgba(0,0,0,.42);--sh-3:0 -12px 40px rgba(0,0,0,.55);
 --diff-add:rgba(76,195,138,.13);--diff-del:rgba(242,109,109,.13);--diff-hunk:rgba(124,140,255,.10);
}
html[data-theme=light]{color-scheme:light;
 --bg:#f5f6fa;--surface:#ffffff;--surface-2:#f0f2f7;--surface-3:#e5e8f0;
 --border:#dde1ea;--border-strong:#c5cbd8;
 --fg:#151924;--fg-2:#454d61;--fg-3:#646c80;
 --pri:#4f5fe0;--pri-hover:#4454d4;--pri-press:#3947c2;--on-pri:#ffffff;--pri-soft:rgba(79,95,224,.11);
 --ok:#1d8655;--warn:#9a6200;--bad:#cc3d3d;--info:#1b73ad;--on-status:#ffffff;
 --scrim:rgba(18,22,32,.38);
 --sh-1:0 1px 2px rgba(16,24,40,.06);--sh-2:0 6px 20px rgba(16,24,40,.10);--sh-3:0 -10px 32px rgba(16,24,40,.16);
 --diff-add:rgba(29,134,85,.10);--diff-del:rgba(204,61,61,.09);--diff-hunk:rgba(79,95,224,.08);
}
:root{
 --c-claude:#c9744a;--c-gpt:#2f8f6f;--c-gemini:#4a73d9;--c-deepseek:#5b5ee0;--c-qwen:#7a52c7;--c-glm:#3d6fe0;--c-kimi:#5d6b82;
 --s1:4px;--s2:8px;--s3:12px;--s4:16px;--s5:20px;--s6:24px;--s8:32px;--s10:40px;
 --r-xs:4px;--r-s:6px;--r-m:8px;--r-l:12px;--r-xl:16px;--r-pill:999px;
 --fs-cap:.75rem;--fs-sec:.8125rem;--fs-body:.9375rem;--fs-title:1.0625rem;--fs-h2:1.25rem;--fs-h1:1.5rem;--fs-code:.8125rem;
 --sans:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif;
 --mono:ui-monospace,"JetBrains Mono","SFMono-Regular",Menlo,Consolas,monospace;
 --ease:cubic-bezier(.2,.8,.2,1);--dur-1:150ms;--dur-2:200ms;--dur-3:250ms;
 --touch:44px;
}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
"""

BASE = r"""
*{box-sizing:border-box;margin:0;padding:0}
html,body{background:#05070b}
body{font-family:var(--sans);color:var(--fg);-webkit-font-smoothing:antialiased;line-height:1.5}
button,input,select,textarea{font:inherit;color:inherit}
button{border:0;background:none;cursor:pointer}
.frame{position:relative;overflow:hidden;background:var(--bg);display:flex;flex-direction:column;font-size:.875rem}
.f-m{font-size:var(--fs-body)}
.mono{font-family:var(--mono)}.num{font-variant-numeric:tabular-nums}
.fg2{color:var(--fg-2)}.fg3{color:var(--fg-3)}.okc{color:var(--ok)}.warnc{color:var(--warn)}.badc{color:var(--bad)}.pric{color:var(--pri)}
.cap{font-size:var(--fs-cap)}.sec{font-size:var(--fs-sec)}.b{font-weight:600}
.row{display:flex;align-items:center;gap:var(--s2)}.col{display:flex;flex-direction:column;gap:var(--s2)}
.sp{flex:1}.grow{flex:1;min-width:0}.wrap{flex-wrap:wrap}
.ell{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
svg.i{flex:none;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.scroll{flex:1;min-height:0;overflow:hidden;display:flex;flex-direction:column}
.pad{padding:var(--s4)}.px{padding-left:var(--s4);padding-right:var(--s4)}
.gap3{gap:var(--s3)}.gap4{gap:var(--s4)}.gap1{gap:var(--s1)}
hr.hr{border:0;border-top:1px solid var(--border)}

/* 手机系统栏 */
.sbar{height:44px;flex:none;display:flex;align-items:center;justify-content:space-between;padding:0 26px 0 32px;font-size:.9375rem;font-weight:600}
.sbar-r{display:flex;gap:6px;align-items:center;font-size:.75rem}
.sbar-r i{display:inline-block;width:24px;height:11px;border:1.5px solid var(--fg);border-radius:3px;position:relative}
.sbar-r i::after{content:"";position:absolute;inset:1.5px 6px 1.5px 1.5px;background:var(--fg);border-radius:1px}
.home-ind{height:34px;flex:none;display:grid;place-items:center}
.home-ind::after{content:"";width:134px;height:5px;border-radius:3px;background:var(--fg);opacity:.85}

/* 顶栏 */
.appbar{height:52px;flex:none;display:flex;align-items:center;gap:var(--s1);padding:0 var(--s1);border-bottom:1px solid var(--border);background:var(--surface)}
.appbar .ttl{flex:1;min-width:0;font-size:var(--fs-title);font-weight:600;display:flex;flex-direction:column;line-height:1.25}
.appbar .ttl small{font-size:var(--fs-cap);color:var(--fg-3);font-weight:400}
.appbar.plain{background:transparent;border-bottom:0}
.ib{width:var(--touch);height:var(--touch);display:inline-grid;place-items:center;border-radius:var(--r-l);color:var(--fg-2);position:relative;flex:none}
.ib:hover{background:var(--surface-3);color:var(--fg)}
.ib .cnt{position:absolute;top:6px;right:5px;min-width:18px;height:18px;border-radius:9px;background:var(--bad);color:#fff;font-size:.6875rem;font-weight:700;display:grid;place-items:center;padding:0 4px}

/* 状态条（房间） */
.statusstrip{flex:none;display:flex;gap:var(--s2);align-items:center;padding:var(--s2) var(--s4);background:var(--surface);border-bottom:1px solid var(--border);font-size:var(--fs-sec);overflow:hidden;flex-wrap:wrap}
.chip{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border-radius:var(--r-pill);background:var(--surface-2);border:1px solid var(--border);color:var(--fg-2);white-space:nowrap;font-size:var(--fs-sec)}
.chip b{color:var(--fg);font-weight:600}

/* 底部导航 */
.bnav{flex:none;background:var(--surface);border-top:1px solid var(--border);padding-bottom:34px;display:grid;grid-template-columns:repeat(4,1fr)}
.bnav a{height:56px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;font-size:.6875rem;color:var(--fg-3);position:relative;text-decoration:none}
.bnav a.on{color:var(--pri);font-weight:600}
.bnav a .cnt{position:absolute;top:5px;left:calc(50% + 6px);min-width:18px;height:18px;border-radius:9px;background:var(--bad);color:#fff;font-size:.6875rem;font-weight:700;display:grid;place-items:center;padding:0 5px}
.bnav::after{content:"";position:absolute;bottom:8px;left:50%;transform:translateX(-50%);width:134px;height:5px;border-radius:3px;background:var(--fg);opacity:.85}

/* 按钮：默认/悬停/按下/禁用/加载 */
.btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:36px;padding:0 14px;border-radius:var(--r-m);border:1px solid var(--border);background:var(--surface-2);color:var(--fg);font-size:.875rem;font-weight:500;white-space:nowrap;transition:background var(--dur-1),border-color var(--dur-1),filter var(--dur-1)}
.btn:hover,.btn.is-hover{background:var(--surface-3);border-color:var(--border-strong)}
.btn:active,.btn.is-press{transform:translateY(1px);filter:brightness(.94)}
.btn:disabled,.btn.is-disabled{opacity:.45;cursor:not-allowed;transform:none}
.btn.is-loading{color:transparent!important;position:relative;pointer-events:none}
.btn.is-loading::after{content:"";position:absolute;width:16px;height:16px;border-radius:50%;border:2px solid currentColor;border-color:var(--on-pri) var(--on-pri) var(--on-pri) transparent;animation:rot .8s linear infinite}
@keyframes rot{to{transform:rotate(360deg)}}
.btn-pri{background:var(--pri);border-color:var(--pri);color:var(--on-pri);font-weight:600}
.btn-pri:hover,.btn-pri.is-hover{background:var(--pri-hover);border-color:var(--pri-hover)}
.btn-pri:active,.btn-pri.is-press{background:var(--pri-press)}
.btn-ghost{background:transparent;border-color:transparent;color:var(--fg-2)}
.btn-danger{background:transparent;color:var(--bad);border-color:color-mix(in srgb,var(--bad) 45%,var(--border))}
.btn-danger-solid{background:var(--bad);border-color:var(--bad);color:#fff;font-weight:600}
.btn-ok{background:color-mix(in srgb,var(--ok) 14%,var(--surface-2));color:var(--ok);border-color:color-mix(in srgb,var(--ok) 45%,var(--border))}
.btn.lg{height:48px;font-size:var(--fs-body);border-radius:var(--r-l);padding:0 18px}
.btn.md{height:44px;font-size:var(--fs-body);border-radius:var(--r-l)}
.btn.sm{height:30px;font-size:var(--fs-cap);padding:0 10px;border-radius:var(--r-s)}
.btn.block{width:100%}
.f-m .btn:not(.sm){min-height:44px}

/* 徽章 */
.badge{display:inline-flex;align-items:center;gap:4px;height:22px;padding:0 8px;border-radius:var(--r-pill);font-size:.75rem;font-weight:500;border:1px solid var(--border);background:var(--surface-2);color:var(--fg-2);white-space:nowrap}
.b-ok{color:var(--ok);border-color:color-mix(in srgb,var(--ok) 38%,transparent);background:color-mix(in srgb,var(--ok) 12%,transparent)}
.b-warn{color:var(--warn);border-color:color-mix(in srgb,var(--warn) 38%,transparent);background:color-mix(in srgb,var(--warn) 12%,transparent)}
.b-bad{color:var(--bad);border-color:color-mix(in srgb,var(--bad) 38%,transparent);background:color-mix(in srgb,var(--bad) 12%,transparent)}
.b-info{color:var(--info);border-color:color-mix(in srgb,var(--info) 38%,transparent);background:color-mix(in srgb,var(--info) 12%,transparent)}
.b-pri{color:var(--pri);border-color:color-mix(in srgb,var(--pri) 40%,transparent);background:var(--pri-soft)}
.b-mute{color:var(--fg-3);background:transparent;border-style:dashed}
.dot{width:8px;height:8px;border-radius:50%;display:inline-block;flex:none;background:var(--fg-3)}
.dot.ok{background:var(--ok)}.dot.warn{background:var(--warn)}.dot.bad{background:var(--bad)}.dot.pri{background:var(--pri)}

/* 卡片 */
.card{background:var(--surface);border:1px solid var(--border);border-radius:var(--r-l);padding:14px;display:flex;flex-direction:column;gap:10px}
.card.tight{padding:12px;gap:8px}
.card.warnline{border-color:color-mix(in srgb,var(--warn) 55%,var(--border))}
.card.badline{border-color:color-mix(in srgb,var(--bad) 55%,var(--border))}
.card.okline{border-color:color-mix(in srgb,var(--ok) 45%,var(--border))}
.card.priline{border-color:color-mix(in srgb,var(--pri) 55%,var(--border))}
.card h3{font-size:var(--fs-title);font-weight:600;line-height:1.35}
.sect{font-size:.75rem;font-weight:600;color:var(--fg-3);letter-spacing:.04em;margin:4px 0 -2px}
.kv{display:grid;grid-template-columns:auto 1fr;gap:6px 12px;font-size:var(--fs-sec)}
.kv dt{color:var(--fg-3)}.kv dd{color:var(--fg);min-width:0}
.list{background:var(--surface);border:1px solid var(--border);border-radius:var(--r-l);overflow:hidden}
.li{display:flex;align-items:center;gap:12px;padding:12px 14px;min-height:56px;border-bottom:1px solid var(--border)}
.li:last-child{border-bottom:0}
.li .t{font-weight:500}.li small{display:block;color:var(--fg-3);font-size:var(--fs-cap)}

/* 表单 */
.field{display:flex;flex-direction:column;gap:6px}
.field>label,.lbl{font-size:var(--fs-sec);color:var(--fg-2);font-weight:500;display:flex;justify-content:space-between}
.input{height:44px;width:100%;background:var(--bg);border:1px solid var(--border);border-radius:var(--r-m);padding:0 12px;font-size:1rem;outline:none;display:flex;align-items:center;gap:8px;color:var(--fg)}
.input.focus{border-color:var(--pri);box-shadow:0 0 0 3px var(--pri-soft)}
.input.err{border-color:var(--bad);box-shadow:0 0 0 3px color-mix(in srgb,var(--bad) 16%,transparent)}
.input.okb{border-color:color-mix(in srgb,var(--ok) 60%,var(--border))}
.input.dis{opacity:.55}
.input .ph{color:var(--fg-3)}
.input .end{margin-left:auto;display:flex;align-items:center;gap:4px;color:var(--fg-3)}
.caret{display:inline-block;width:1.5px;height:18px;background:var(--pri);margin-left:1px;vertical-align:middle}
.hint{font-size:var(--fs-cap);color:var(--fg-3)}
.errtxt{font-size:var(--fs-cap);color:var(--bad);display:flex;gap:6px;align-items:flex-start}
.oktxt{font-size:var(--fs-cap);color:var(--ok);display:flex;gap:6px;align-items:center}
.codebox{display:flex;gap:6px;align-items:center}
.codebox span{width:36px;height:48px;border:1px solid var(--border);border-radius:var(--r-m);background:var(--bg);display:grid;place-items:center;font-family:var(--mono);font-size:1.25rem;font-weight:700}
.codebox span.f{border-color:color-mix(in srgb,var(--pri) 50%,var(--border))}
.codebox span.cur{border-color:var(--pri);box-shadow:0 0 0 3px var(--pri-soft)}
.codebox em{color:var(--fg-3);font-style:normal;width:10px;text-align:center}
.rules{display:flex;flex-direction:column;gap:4px;font-size:var(--fs-cap)}
.rules span{display:flex;align-items:center;gap:6px;color:var(--fg-3)}
.rules span.ok{color:var(--ok)}.rules span.no{color:var(--bad)}
.meter4{display:grid;grid-template-columns:repeat(4,1fr);gap:4px}
.meter4 i{height:4px;border-radius:2px;background:var(--border)}
.meter4 i.on{background:var(--warn)}.meter4.good i.on{background:var(--ok)}
.seg{display:flex;background:var(--surface-2);border:1px solid var(--border);border-radius:var(--r-m);padding:3px;gap:3px}
.seg button{flex:1;height:38px;border-radius:6px;font-size:var(--fs-sec);color:var(--fg-2)}
.seg button.on{background:var(--surface);color:var(--fg);font-weight:600;box-shadow:var(--sh-1);outline:1px solid var(--border)}
.seg button.lock{opacity:.4}
.seg.sm button{height:30px}
.check{display:flex;gap:10px;align-items:flex-start;font-size:var(--fs-sec)}
.box{width:20px;height:20px;border-radius:5px;border:1.5px solid var(--border-strong);flex:none;display:grid;place-items:center;margin-top:1px}
.box.on{background:var(--pri);border-color:var(--pri);color:var(--on-pri)}

/* 横幅 / 提示 */
.banner{display:flex;gap:10px;align-items:flex-start;padding:10px 12px;border-radius:var(--r-m);font-size:var(--fs-sec);border:1px solid var(--border);background:var(--surface-2)}
.banner.warn{border-color:color-mix(in srgb,var(--warn) 40%,transparent);background:color-mix(in srgb,var(--warn) 10%,var(--surface))}
.banner.bad{border-color:color-mix(in srgb,var(--bad) 40%,transparent);background:color-mix(in srgb,var(--bad) 9%,var(--surface))}
.banner.info{border-color:color-mix(in srgb,var(--info) 40%,transparent);background:color-mix(in srgb,var(--info) 9%,var(--surface))}
.banner.pri{border-color:color-mix(in srgb,var(--pri) 45%,transparent);background:color-mix(in srgb,var(--pri) 9%,var(--surface))}
.banner.ok{border-color:color-mix(in srgb,var(--ok) 40%,transparent);background:color-mix(in srgb,var(--ok) 9%,var(--surface))}
.banner b{display:block}
.toast{position:absolute;left:16px;right:16px;display:flex;align-items:center;gap:10px;padding:12px 14px;border-radius:var(--r-l);background:var(--fg);color:var(--bg);font-size:var(--fs-sec);box-shadow:var(--sh-2);z-index:30}
.toast .act{margin-left:auto;font-weight:700;color:var(--pri);filter:brightness(.8)}
html[data-theme=dark] .toast .act{filter:none;color:#4652d6}
.offline{flex:none;display:flex;gap:8px;align-items:center;padding:8px 16px;background:color-mix(in srgb,var(--warn) 16%,var(--surface));color:var(--warn);font-size:var(--fs-sec);border-bottom:1px solid color-mix(in srgb,var(--warn) 35%,transparent)}

/* 底部抽屉 */
.scrim{position:absolute;inset:0;background:var(--scrim);z-index:20}
.sheet{position:absolute;left:0;right:0;bottom:0;z-index:21;background:var(--surface);border-radius:20px 20px 0 0;box-shadow:var(--sh-3);border-top:1px solid var(--border);padding:8px 16px 34px;display:flex;flex-direction:column;gap:14px;max-height:90%}
.sheet .grab{width:40px;height:5px;border-radius:3px;background:var(--border-strong);margin:0 auto 2px}
.sheet h2{font-size:var(--fs-title);font-weight:700}
.dialog{position:absolute;z-index:21;left:50%;top:50%;transform:translate(-50%,-50%);width:440px;background:var(--surface);border:1px solid var(--border);border-radius:var(--r-xl);box-shadow:var(--sh-2);padding:20px;display:flex;flex-direction:column;gap:14px}
.dialog h2{font-size:var(--fs-title)}

/* 头像 */
.av{width:32px;height:32px;border-radius:50%;display:grid;place-items:center;font-weight:700;font-size:.8125rem;color:#0b0d14;flex:none}
.av.ai{border-radius:8px;color:#fff}
.av.sm{width:24px;height:24px;font-size:.6875rem}
.av.lg{width:44px;height:44px;font-size:1rem}

/* 进度（计划→实现→验证→合并） */
.steps{display:flex;gap:3px;align-items:center}
.steps i{height:5px;flex:1;border-radius:3px;background:var(--border)}
.steps i.d{background:var(--ok)}.steps i.c{background:var(--pri)}.steps i.w{background:var(--warn)}
.steplbl{display:flex;justify-content:space-between;font-size:.6875rem;color:var(--fg-3)}
.steplbl .c{color:var(--pri);font-weight:600}
.budget{height:6px;border-radius:3px;background:var(--border);overflow:hidden;flex:1}
.budget i{display:block;height:100%;background:var(--ok)}

/* diff */
.diff{font-family:var(--mono);font-size:var(--fs-code);line-height:1.6;border-top:1px solid var(--border)}
.dl{display:grid;grid-template-columns:38px 14px 1fr;min-height:22px;padding-right:12px;white-space:pre-wrap;word-break:break-all;overflow:hidden}
.d-wide .dl{white-space:pre}
.dl .n{color:var(--fg-3);text-align:right;padding-right:8px;opacity:.7}
.dl .s{color:var(--fg-3)}
.dl.add{background:var(--diff-add)}.dl.add .s{color:var(--ok)}
.dl.del{background:var(--diff-del)}.dl.del .s{color:var(--bad)}
.dl.hk{background:var(--diff-hunk);color:var(--fg-3)}
.dl.sel{outline:2px solid var(--pri);outline-offset:-2px}
.cmt{margin:6px 12px 8px 52px;border:1px solid var(--border);border-radius:var(--r-m);background:var(--surface);padding:10px;font-family:var(--sans);font-size:var(--fs-sec);display:flex;flex-direction:column;gap:8px;white-space:normal}

/* 验证记录（创新点 A） */
.vrec{border:1px solid var(--border);border-radius:var(--r-m);background:var(--surface-2);padding:10px 12px;display:flex;flex-direction:column;gap:6px;font-size:var(--fs-sec)}
.vrec.ok{border-color:color-mix(in srgb,var(--ok) 40%,var(--border))}
.vrec.stale{border-color:color-mix(in srgb,var(--warn) 50%,var(--border));background:color-mix(in srgb,var(--warn) 7%,var(--surface-2))}
.vrec.fail{border-color:color-mix(in srgb,var(--bad) 45%,var(--border))}
.sha{font-family:var(--mono);font-size:.75rem;padding:1px 6px;border-radius:4px;background:var(--surface-3);color:var(--fg)}
.sha.old{text-decoration:line-through;color:var(--fg-3)}

/* 四格组合（创新点 B） */
.grid4{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.cell{border:1px solid var(--border);border-radius:var(--r-m);padding:8px 10px;font-size:var(--fs-cap);display:flex;flex-direction:column;gap:2px;background:var(--surface-2)}
.cell b{font-size:var(--fs-sec)}
.cell.ok{border-color:color-mix(in srgb,var(--ok) 45%,var(--border))}
.cell.bad{border-color:var(--bad);background:color-mix(in srgb,var(--bad) 10%,var(--surface-2))}
.req{font-family:var(--mono);font-size:.75rem;background:var(--bg);border:1px solid var(--border);border-radius:var(--r-m);padding:8px 10px;line-height:1.55;white-space:pre-wrap;word-break:break-all}
.decl{display:flex;gap:6px;align-items:flex-start;font-size:var(--fs-cap)}
.decl .k{flex:none;padding:1px 6px;border-radius:4px;font-weight:600}
.decl .k.dep{background:var(--surface-3);color:var(--fg-2)}
.decl .k.chg{background:color-mix(in srgb,var(--warn) 18%,transparent);color:var(--warn)}
.decl code{font-family:var(--mono);color:var(--fg)}
.conflict-link{display:flex;gap:8px;align-items:center;padding:8px 10px;border-radius:var(--r-m);background:color-mix(in srgb,var(--bad) 10%,var(--surface));border:1px solid color-mix(in srgb,var(--bad) 40%,transparent);color:var(--bad);font-size:var(--fs-sec)}

/* 时间线状态 */
.tl{display:flex;flex-direction:column;gap:0;font-size:var(--fs-sec)}
.tl>div{display:grid;grid-template-columns:22px 1fr;gap:8px;position:relative;padding-bottom:12px}
.tl>div::before{content:"";position:absolute;left:10px;top:20px;bottom:0;width:2px;background:var(--border)}
.tl>div:last-child::before{display:none}
.tl .m{width:22px;height:22px;border-radius:50%;display:grid;place-items:center;background:var(--surface-3);color:var(--fg-3)}
.tl .m.ok{background:var(--ok);color:var(--on-status)}.tl .m.cur{background:var(--pri);color:var(--on-pri)}.tl .m.warn{background:var(--warn);color:var(--on-status)}
.tl small{display:block;color:var(--fg-3);font-size:var(--fs-cap)}

/* 消息 */
.msg{display:flex;gap:10px;font-size:var(--fs-sec)}
.msg .bd{flex:1;min-width:0}
.msg .who{font-size:var(--fs-cap);color:var(--fg-3);display:flex;gap:6px;align-items:center}
.msg .who b{color:var(--fg);font-size:var(--fs-sec)}
.bubble{margin-top:3px;line-height:1.55}
.sendst{font-size:.6875rem;display:inline-flex;gap:4px;align-items:center}
.composer{flex:none;display:flex;gap:6px;align-items:center;padding:8px 8px 8px 8px;border-top:1px solid var(--border);background:var(--surface)}
.composer .box2{white-space:nowrap;overflow:hidden;flex:1;height:44px;border-radius:22px;background:var(--bg);border:1px solid var(--border);display:flex;align-items:center;padding:0 14px;color:var(--fg-3)}
.send{width:44px;height:44px;border-radius:50%;background:var(--pri);color:var(--on-pri);display:grid;place-items:center;flex:none}

/* 宽屏外框 */
.shell{display:grid;height:100%}
.side{background:var(--surface);border-right:1px solid var(--border);display:flex;flex-direction:column;padding:14px 10px;gap:2px}
.brand{display:flex;gap:10px;align-items:center;padding:4px 8px 14px;border-bottom:1px solid var(--border);margin-bottom:8px}
.brand b{display:block;font-size:.9375rem;line-height:1.2}.brand small{font-size:.6875rem;color:var(--fg-3)}
.logo{width:30px;height:30px;border-radius:8px;background:linear-gradient(135deg,var(--pri),#4fb3f0);display:grid;place-items:center;color:#0b0d14;font-weight:800}
.nav{display:flex;align-items:center;gap:10px;height:36px;padding:0 10px;border-radius:var(--r-m);color:var(--fg-2);font-size:.875rem}
.nav.on{background:var(--pri-soft);color:var(--fg);font-weight:600}.nav.on svg{color:var(--pri)}
.nav .n{margin-left:auto;min-width:20px;height:18px;border-radius:9px;background:var(--bad);color:#fff;font-size:.6875rem;font-weight:700;display:grid;place-items:center;padding:0 5px}
.navgrp{font-size:.6875rem;color:var(--fg-3);font-weight:600;padding:14px 10px 4px;letter-spacing:.05em}
.rail{background:var(--surface);border-right:1px solid var(--border);display:flex;flex-direction:column;align-items:center;padding:12px 0;gap:4px}
.rail a{width:64px;height:56px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;font-size:.6875rem;color:var(--fg-3);border-radius:var(--r-l);position:relative}
.rail a.on{color:var(--pri);background:var(--pri-soft);font-weight:600}
.rail a .cnt{position:absolute;top:4px;right:10px;min-width:18px;height:18px;border-radius:9px;background:var(--bad);color:#fff;font-size:.6875rem;font-weight:700;display:grid;place-items:center;padding:0 4px}
.main{display:flex;flex-direction:column;min-width:0;min-height:0;overflow:hidden}
.topbar{height:56px;flex:none;display:flex;align-items:center;gap:12px;padding:0 24px;border-bottom:1px solid var(--border);background:var(--surface)}
.topbar h1{font-size:1.0625rem;font-weight:700}
.page{padding:24px 32px;display:flex;flex-direction:column;gap:16px;overflow:hidden;flex:1}
.ph h1{font-size:var(--fs-h1);font-weight:700;letter-spacing:-.01em}.ph p{color:var(--fg-3);font-size:var(--fs-sec);margin-top:2px}
.tbl{width:100%;border-collapse:collapse;font-size:.8125rem}
.tbl th{text-align:left;font-weight:600;color:var(--fg-3);font-size:.75rem;padding:10px 12px;border-bottom:1px solid var(--border);background:var(--surface-2)}
.tbl td{padding:12px;border-bottom:1px solid var(--border);vertical-align:middle}
.tbl tr.sel td{background:var(--pri-soft)}
.tbl tr.dim td{color:var(--fg-3)}
.pane{background:var(--surface);border:1px solid var(--border);border-radius:var(--r-l);display:flex;flex-direction:column;min-height:0;overflow:hidden}
.pane-h{height:48px;flex:none;display:flex;align-items:center;gap:8px;padding:0 14px;border-bottom:1px solid var(--border);font-weight:600}
.pane-b{padding:14px;display:flex;flex-direction:column;gap:12px;overflow:hidden;flex:1}
.annot{position:absolute;z-index:40;font-size:11px;font-family:var(--sans);background:#ffd84d;color:#1a1300;padding:3px 7px;border-radius:4px;font-weight:600;box-shadow:0 2px 6px rgba(0,0,0,.3);max-width:200px;line-height:1.35}
.annot::before{content:attr(data-n);display:inline-grid;place-items:center;width:15px;height:15px;border-radius:50%;background:#1a1300;color:#ffd84d;font-size:10px;margin-right:5px}
"""

CSS = TOKENS + BASE

_IC = {
 "back": '<path d="M15 5l-7 7 7 7"/>',
 "more": '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
 "bell": '<path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
 "user": '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
 "tasks": '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 9h8M8 13h8M8 17h5"/>',
 "review": '<path d="M4 5h16v11H9l-5 4z"/><path d="M9 10.5l2 2 4-4"/>',
 "plus": '<path d="M12 5v14M5 12h14"/>',
 "search": '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>',
 "eye": '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
 "eyeoff": '<path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3 3.8M6.5 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7c1.6 0 3-.4 4.2-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
 "check": '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
 "x": '<path d="M6 6l12 12M18 6L6 18"/>',
 "alert": '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.01"/>',
 "info": '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.01"/>',
 "clock": '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
 "lock": '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
 "finger": '<path d="M7 11a5 5 0 0 1 10 0v2"/><path d="M12 11v5a6 6 0 0 1-2 4.5"/><path d="M4.5 9a8 8 0 0 1 15 0M7 15c0 2-.5 3.5-1.5 5M17 14c0 3-1 5.5-2.5 7"/>',
 "face": '<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><path d="M9 9.5v1M15 9.5v1M12 9.5V13h-1M9.5 16c1.5 1 3.5 1 5 0"/>',
 "shield": '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
 "copy": '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a1 1 0 0 1 1-1h9"/>',
 "branch": '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="8" r="2"/><path d="M6 7v10M18 10c0 4-6 3-12 7"/>',
 "commit": '<circle cx="12" cy="12" r="3.5"/><path d="M3 12h5.5M15.5 12H21"/>',
 "flask": '<path d="M9 3h6M10 3v6L4.5 19a1.5 1.5 0 0 0 1.3 2h12.4a1.5 1.5 0 0 0 1.3-2L14 9V3"/><path d="M7 15h10"/>',
 "merge": '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="15" r="2"/><path d="M6 7v10M6 9c0 4 4 6 10 6"/>',
 "refresh": '<path d="M20 11a8 8 0 0 0-14.5-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.5 4.5L20 16M20 20v-4h-4"/>',
 "send": '<path d="M4 12l16-8-6 16-2.5-6.5z"/><path d="M11.5 13.5L20 4"/>',
 "mic": '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
 "clip": '<path d="M20 11.5l-8 8a5 5 0 0 1-7-7l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4L15 7"/>',
 "at": '<circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8"/>',
 "phone": '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
 "laptop": '<rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19h20"/>',
 "tablet": '<rect x="4.5" y="2.5" width="15" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
 "logout": '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 16l-4-4 4-4M6 12h10"/>',
 "chev": '<path d="M9 5l7 7-7 7"/>',
 "chevd": '<path d="M5 9l7 7 7-7"/>',
 "link": '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
 "file": '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
 "comment": '<path d="M4 5h16v11H9l-5 4z"/>',
 "undo": '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
 "crown": '<path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 10H5z"/>',
 "key": '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M14 9l2 2"/>',
 "ban": '<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>',
 "share": '<path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>',
 "homeadd": '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8v8M8 12h8"/>',
 "wifioff": '<path d="M3 3l18 18"/><path d="M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5-2.8M19 13a10 10 0 0 0-2.3-1.6M2 9.5a15 15 0 0 1 4.4-2.8M22 9.5A15 15 0 0 0 11 5.3"/><path d="M12 20h.01"/>',
 "stop": '<rect x="6" y="6" width="12" height="12" rx="2"/>',
 "play": '<path d="M7 5l12 7-12 7z"/>',
 "edit": '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
 "team": '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c1-3.5 3.5-5.5 6.5-5.5s5.5 2 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5c2 .7 3.2 2.6 3.7 5.5"/>',
 "gear": '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
 "ticket": '<path d="M3 8a2 2 0 0 0 0 4v0a2 2 0 0 1 0 4v2h18v-2a2 2 0 0 1 0-4 2 2 0 0 0 0-4V6H3z"/><path d="M14 6v12" stroke-dasharray="2 2"/>',
 "api": '<path d="M8 6l-6 6 6 6M16 6l6 6-6 6"/>',
 "handshake": '<path d="M3 11l4-4 5 3 5-3 4 4-9 8z"/><path d="M9 13l3 2 3-2"/>',
 "filter": '<path d="M4 5h16l-6 8v6l-4-2v-4z"/>',
 "pin": '<path d="M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
}


def I(name, s=20, cls=""):
    return f'<svg class="i {cls}" width="{s}" height="{s}" viewBox="0 0 24 24" aria-hidden="true">{_IC[name]}</svg>'


def av(ch, color="#7c8cff", cls=""):
    return f'<span class="av {cls}" style="background:{color}">{ch}</span>'


def ai(ch, color, cls=""):
    return f'<span class="av ai {cls}" style="background:{color}">{ch}</span>'


def sbar():
    return '<div class="sbar"><span>9:41</span><span class="sbar-r">5G <i></i></span></div>'


def appbar(title, back=True, right="", sub="", plain=False):
    b = f'<button class="ib" aria-label="返回">{I("back", 22)}</button>' if back else '<span style="width:12px"></span>'
    s = f"<small>{sub}</small>" if sub else ""
    return f'<header class="appbar{" plain" if plain else ""}">{b}<div class="ttl"><span class="ell">{title}</span>{s}</div>{right}</header>'


def bnav(active="任务", review=3, notif=0):
    items = [("任务", "tasks", 0), ("审阅", "review", review), ("通知", "bell", notif), ("我的", "user", 0)]
    out = []
    for lbl, ic, n in items:
        c = f'<span class="cnt">{n}</span>' if n else ""
        out.append(f'<a class="{"on" if lbl == active else ""}" aria-label="{lbl}{f"，{n} 项待办" if n else ""}">{I(ic, 24)}{lbl}{c}</a>')
    return f'<nav class="bnav" style="position:relative">{"".join(out)}</nav>'


def phone(body, nav=None, review=3, notif=0, overlay=""):
    tail = bnav(nav, review, notif) if nav else '<div class="home-ind"></div>'
    return f'{sbar()}<div class="scroll">{body}</div>{tail}{overlay}'


def sheet(inner, scrim=True):
    s = '<div class="scrim"></div>' if scrim else ""
    return f'{s}<section class="sheet" role="dialog" aria-modal="true"><div class="grab"></div>{inner}</section>'


def annot(n, text, top, left=None, right=None):
    pos = f"top:{top}px;" + (f"left:{left}px;" if left is not None else f"right:{right}px;")
    return f'<span class="annot" data-n="{n}" style="{pos}">{text}</span>'


def side(active="任务", role="owner", review=3):
    def nav(lbl, ic, n=0):
        nn = f'<span class="n">{n}</span>' if n else ""
        return f'<a class="nav{" on" if lbl == active else ""}">{I(ic, 18)}{lbl}{nn}</a>'
    admin = ""
    if role in ("owner", "admin"):
        admin = '<div class="navgrp">管理</div>' + nav("邀请码", "ticket") + nav("成员与角色", "team") + nav("审计记录", "file")
        if role == "owner":
            admin += nav("全局设置", "gear")
    who = {"owner": ("林", "林小舟", "主管理员", "#e8b04a"), "admin": ("陈", "陈默", "授权管理员", "#4fb3f0"), "member": ("王", "王一凡", "成员", "#4cc38a")}[role]
    return f'''<aside class="side"><div class="brand"><span class="logo">P</span><div><b>Polylogue</b><small>团队 AgentOS</small></div></div>
{nav("任务", "tasks")}{nav("审阅", "review", review)}{nav("团队", "team")}{nav("设置", "gear")}{admin}
<div class="sp"></div><div class="row" style="padding:10px 6px 0;border-top:1px solid var(--border)">{av(who[0], who[3])}<div class="grow"><b class="sec" style="display:block">{who[1]}</b><span class="cap fg3">{who[2]}</span></div></div></aside>'''


def rail(active="任务", review=3):
    items = [("任务", "tasks", 0), ("审阅", "review", review), ("通知", "bell", 0), ("我的", "user", 0)]
    out = ['<span class="logo" style="margin-bottom:10px">P</span>']
    for lbl, ic, n in items:
        c = f'<span class="cnt">{n}</span>' if n else ""
        out.append(f'<a class="{"on" if lbl == active else ""}">{I(ic, 22)}{lbl}{c}</a>')
    return f'<aside class="rail">{"".join(out)}</aside>'


def page(fname, title, size, body, theme="dark", group="", desc=""):
    w, h = SIZES[size]
    html = (f'<!doctype html>\n<html lang="zh-CN" data-theme="{theme}"><head><meta charset="utf-8">'
            f'<meta name="viewport" content="width={w}"><title>{title} · Polylogue 2.0 第一阶段设计稿</title>'
            f'<style>{CSS}</style></head><body>'
            f'<main class="frame f-{size}" style="width:{w}px;height:{h}px" data-screen="{fname}">{body}</main></body></html>\n')
    (OUT / f"{fname}.html").write_text(html, encoding="utf-8")
    PAGES.append((fname, title, size, theme, group, desc))
