"""Polylogue 2.0 后端命令行工具（含主管理员恢复命令）。"""

from __future__ import annotations

import argparse
import os
import sys

from .auth import create_reset_code, find_owner, migrate_auth_data
from .config import Settings
from .db import Store


def cmd_reset_owner(db_path: str | None = None) -> int:
    path = db_path or os.getenv("DATABASE_PATH", "roundtable.db")
    db = Store(path)
    try:
        try:
            settings = Settings.load()
        except ValueError:
            settings = Settings(database=path, admin_code="TABLE2", fake=True)
        migrate_auth_data(db, settings)
        owner = find_owner(db)
        if not owner:
            print("错误：数据库中未找到主管理员账号。", file=sys.stderr)
            return 1
        result = create_reset_code(
            db,
            owner,
            actor_id="cli",
            actor_name="服务器 CLI",
            actor_role="system",
            action="owner.cli_reset_code",
        )
        print(f"主管理员恢复重置码已生成（24 小时内有效，使用一次后作废）：")
        print(f"  用户 ID:   {result['user_id']}")
        print(f"  用户名:    {result['username'] or '（尚未设置用户名）'}")
        print(f"  重置码:    {result['code']}")
        print(f"  过期时间:  {result['expires_at']}")
        return 0
    finally:
        db.close()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.cli", description="Polylogue 2.0 后端命令行工具")
    sub = parser.add_subparsers(dest="command")
    reset_p = sub.add_parser("reset-owner", help="为主管理员生成一次性 24 小时密码重置码并记录审计")
    reset_p.add_argument("--db", dest="db_path", default=None, help="SQLite 数据库路径（默认读取 DATABASE_PATH）")
    args = parser.parse_args(argv)
    if args.command == "reset-owner":
        return cmd_reset_owner(args.db_path)
    print(
        "Polylogue 2.0 已升级为多人多 Agent 合作开发工作台，请使用 `uvicorn app.main:app` 启动服务。\n"
        "主管理员找回密码请运行：`python -m app.cli reset-owner [--db PATH]`",
        file=sys.stderr,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
