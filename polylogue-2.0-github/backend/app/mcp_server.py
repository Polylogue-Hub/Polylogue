"""
Polylogue 2.1 服务端 MCP（Model Context Protocol）端点。
将 Polylogue 自身能力按登录用户权限暴露为标准 JSON-RPC 2.0 Streamable HTTP MCP Server（POST /api/mcp），
与 workbench_tools.py（消费外部 MCP 工具）共同构成双向 MCP 能力。
"""
from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse

from .auth import current_user, public_user
from .permissions import user_role

mcp_router = APIRouter()

PROTOCOL_VERSION = "2024-11-05"

TOOLS = [
    {
        "name": "polylogue_whoami",
        "description": "返回当前登录成员的身份、角色（owner/admin/member）与账户状态。",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "polylogue_list_rooms",
        "description": "列出当前成员参与的所有协作房间（id、标题、仓库、基线分支、预算、状态）。",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "polylogue_list_agents",
        "description": "列出当前成员可见的个人及同房间共享 Agent 列表（不含任何密钥）。",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "polylogue_room_memories",
        "description": "读取指定房间中已确认的团队共享记忆（严格过滤私有记忆与未确认草稿）。",
        "inputSchema": {
            "type": "object",
            "properties": {"room_id": {"type": "string", "description": "协作房间 ID"}},
            "required": ["room_id"],
        },
    },
    {
        "name": "polylogue_list_reviews",
        "description": "列出指定房间的审阅结论及是否需要复核（stale）状态。",
        "inputSchema": {
            "type": "object",
            "properties": {"room_id": {"type": "string", "description": "协作房间 ID"}},
            "required": ["room_id"],
        },
    },
]


def _is_room_member(room: dict, uid: str) -> bool:
    if room.get("owner_id") == uid:
        return True
    members = room.get("members") or []
    return any((m.get("id") if isinstance(m, dict) else m) == uid for m in members)


def _visible_rooms(db, uid: str) -> list[dict]:
    return [r for r in db.list("wb_rooms") if _is_room_member(r, uid)]


def _call_tool(state, user: dict, name: str, args: dict[str, Any]) -> Any:
    db = state.db
    uid = user["id"]

    if name == "polylogue_whoami":
        info = public_user(user)
        info["role"] = user_role(user)
        return info

    if name == "polylogue_list_rooms":
        return [
            {
                "id": r["id"],
                "title": r.get("title") or "",
                "repo_name": r.get("repo_name") or "",
                "repo_url": r.get("repo_url") or "",
                "base_branch": r.get("base_branch") or "main",
                "budget_cny": r.get("budget_cny"),
                "approval_mode": r.get("approval_mode"),
                "updated_at": r.get("updated_at"),
            }
            for r in _visible_rooms(db, uid)
        ]

    if name == "polylogue_list_agents":
        rooms = _visible_rooms(db, uid)
        co_members = {uid}
        for r in rooms:
            if r.get("owner_id"):
                co_members.add(r["owner_id"])
            for m in r.get("members") or []:
                mid = m.get("id") if isinstance(m, dict) else m
                if mid:
                    co_members.add(mid)
        out = []
        for a in db.list("wb_agents"):
            if a.get("owner_id") == uid or (a.get("shared") and a.get("owner_id") in co_members):
                out.append({
                    "id": a["id"],
                    "name": a.get("name"),
                    "provider_id": a.get("provider_id"),
                    "model": a.get("model"),
                    "role": a.get("role"),
                    "shared": bool(a.get("shared")),
                    "health": a.get("health") or "unknown",
                })
        return out

    if name == "polylogue_room_memories":
        room_id = str(args.get("room_id") or "").strip()
        room = db.get("wb_rooms", room_id)
        if not room or not _is_room_member(room, uid):
            raise ValueError("房间不存在或无权访问")
        return [
            {
                "id": m["id"],
                "content": m.get("content") or m.get("text") or "",
                "category": m.get("category") or "decision",
                "created_at": m.get("created_at"),
            }
            for m in db.list("wb_memories")
            if m.get("room_id") == room_id and m.get("status") == "confirmed" and not m.get("private")
        ]

    if name == "polylogue_list_reviews":
        room_id = str(args.get("room_id") or "").strip()
        room = db.get("wb_rooms", room_id)
        if not room or not _is_room_member(room, uid):
            raise ValueError("房间不存在或无权访问")
        return [
            {
                "id": c["id"],
                "text": c.get("text") or "",
                "owner_id": c.get("owner_id"),
                "status": c.get("status"),
                "verified_sha": c.get("verified_sha"),
                "stale_reason": c.get("stale_reason"),
                "updated_at": c.get("updated_at"),
            }
            for c in db.list("review_conclusions")
            if c.get("room_id") == room_id
        ]

    raise ValueError(f"未知 MCP 工具: {name}")


@mcp_router.post("/api/mcp")
async def mcp_endpoint(request: Request, user=Depends(current_user)):
    try:
        payload = await request.json()
    except Exception:
        return JSONResponse(
            {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}},
            status_code=400,
        )
    if not isinstance(payload, dict) or payload.get("jsonrpc") != "2.0":
        return JSONResponse(
            {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid Request"}},
            status_code=400,
        )

    req_id = payload.get("id")
    method = payload.get("method")
    params = payload.get("params") or {}

    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "polylogue-mcp", "version": "2.1.0"},
            },
        }
    if method == "notifications/initialized":
        return JSONResponse(status_code=204, content=None)
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": TOOLS}}
    if method == "tools/call":
        tool_name = params.get("name")
        args = params.get("arguments") or {}
        try:
            result = _call_tool(request.app.state, user, str(tool_name), args if isinstance(args, dict) else {})
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(result, ensure_ascii=False, indent=2)}],
                },
            }
        except ValueError as exc:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {"isError": True, "content": [{"type": "text", "text": str(exc)}]},
            }

    return {
        "jsonrpc": "2.0",
        "id": req_id,
        "error": {"code": -32601, "message": f"Method not found: {method}"},
    }
