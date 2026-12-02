"""Polylogue 2.0 后端入口提示（经典命令行圆桌已移除）。"""

import sys


def main() -> int:
    print("Polylogue 2.0 已升级为多人多 Agent 合作开发工作台，请使用 `uvicorn app.main:app` 启动服务。", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
