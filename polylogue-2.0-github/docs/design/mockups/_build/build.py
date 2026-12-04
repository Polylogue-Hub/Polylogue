# -*- coding: utf-8 -*-
import sys, json
sys.path.insert(0, __import__("os").path.dirname(__file__))
import core
mods = [m for m in sys.argv[1:]] or ["s_auth", "s_admin", "s_innov", "s_work", "s_wide"]
for m in mods:
    __import__(m).build()
(core.OUT / "_build" / "pages.json").write_text(json.dumps(core.PAGES, ensure_ascii=False, indent=1), encoding="utf-8")
print(len(core.PAGES), "pages")
