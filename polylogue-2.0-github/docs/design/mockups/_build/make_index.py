# -*- coding: utf-8 -*-
import json, pathlib, html
OUT = pathlib.Path(__file__).resolve().parent.parent
pages = json.loads((OUT/"_build"/"pages.json").read_text(encoding="utf-8"))
groups = {}
for f,t,size,theme,g,d in pages: groups.setdefault(g,[]).append((f,t,size,theme,d))
W={"m":195,"t":205,"d":360}
cards=[]
for g,items in groups.items():
    cards.append(f'<h2>{html.escape(g)}</h2><div class="g">')
    for f,t,size,theme,d in items:
        cards.append(f'<a class="c" href="{f}.html"><img src="{f}.png" style="width:{W[size]}px" alt=""><b>{f}</b><span>{html.escape(t)}</span><small>{html.escape(d)}</small></a>')
    cards.append('</div>')
doc=f'''<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>Polylogue 2.0 第一阶段设计稿索引</title><style>
body{{margin:0;padding:32px 40px;background:#0d1017;color:#e6e9ef;font-family:"Microsoft YaHei","PingFang SC",system-ui,sans-serif}}
h1{{font-size:24px}}h2{{font-size:17px;margin:32px 0 12px;color:#a5adc2}}p{{color:#8b93a7}}
.g{{display:flex;flex-wrap:wrap;gap:18px;align-items:flex-start}}
.c{{display:flex;flex-direction:column;gap:4px;color:inherit;text-decoration:none;background:#131824;border:1px solid #262d3d;border-radius:12px;padding:10px;max-width:380px}}
.c:hover{{border-color:#7c8cff}}.c img{{border-radius:6px;border:1px solid #262d3d}}.c b{{font-size:12px;font-family:monospace;color:#7c8cff}}.c span{{font-size:13px}}.c small{{font-size:11px;color:#8b93a7;max-width:360px}}
</style></head><body><h1>Polylogue 2.0 · 第一阶段 UI/UX 设计稿</h1><p>共 {len(pages)} 屏。手机 390×844（PNG 为 2 倍图），平板 820×1180（2 倍），电脑 1440×900（1 倍）。规范见 ../phase1-ui-spec.md。</p>{"".join(cards)}</body></html>'''
(OUT/"index.html").write_text(doc,encoding="utf-8"); print("index ok")
