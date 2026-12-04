#!/usr/bin/env bash
# 用本机 Edge 无头模式把 mockups/*.html 渲染为同名 PNG。手机/平板 2 倍图，电脑 1 倍图。
EDGE="/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
DIR="$(cd "$(dirname "$0")/.." && pwd -W)"
cd "$(dirname "$0")/.."
for f in ${@:-*.html}; do
  n="${f%.html}"; case "$n" in index) continue;; esac
  case "$n" in m*) W=390;H=844;S=2;; t*) W=820;H=1180;S=2;; d*) W=1440;H=900;S=1;; esac
  "$EDGE" --headless=new --disable-gpu --hide-scrollbars --no-first-run --force-device-scale-factor=$S \
    --window-size=$W,$H --user-data-dir="$TEMP/pl-edge-shot" --screenshot="$DIR/$n.png" "file:///$DIR/$f" >/dev/null 2>&1
  echo "$n.png"
done
