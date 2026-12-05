import asyncio
import csv
from datetime import datetime, timedelta
import io
import os
from typing import Literal

from anyio import CancelScope
from fastapi import APIRouter, Depends, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse

from .auth import (
    COOKIE,
    NEW_INVITE_LENGTH,
    SESSION_SECONDS,
    ApiError,
    active_admin_code,
    complete_migration,
    consume_reset_code,
    create_invite,
    create_reset_code,
    current_user,
    current_user_allow_migration,
    effective_scheme,
    generate_code,
    get_session,
    hash_password,
    invite_expiry,
    invite_status,
    invite_view,
    login_legacy,
    login_password,
    normalize_invite,
    public_user,
    register_user,
    revoke_session_by_id,
    revoke_user_sessions,
    same_origin,
    session_hash,
    user_sessions,
    validate_password,
    verify_password,
    verify_reauth,
)
from .db import now
from .permissions import can, require_can, user_role
from .schemas import (
    ChangePasswordInput,
    DeleteUserInput,
    GlobalSettingsPatch,
    InviteInput,
    InvitePatch,
    Login,
    MigrateAccountInput,
    OwnerTransferInput,
    ProfilePatch,
    ReauthInput,
    RegisterInput,
    ResetPasswordInput,
    RoleChangeInput,
    TeamBudgetPatch,
    UserBudgetPatch,
)


api = APIRouter()

DEFAULT_GLOBAL_SETTINGS = dict(
    default_model="",
    egress_whitelist=["pypi.org", "registry.npmjs.org", "github.com"],
    compliance_strict=False,
    high_cost_modes_enabled=False,
)

DEFAULT_TEAM_BUDGETS = dict(
    team_budget_cny=None,
    per_user_limit_cny=None,
)


def _client_ip(request: Request) -> str:
    return request.client.host if request and request.client else ""


def _device_name(request: Request) -> str:
    sess = getattr(request.state, "session", None)
    return sess["device_name"] if isinstance(sess, dict) and sess.get("device_name") else ""


def _issue_pass_cookies(request: Request, response: Response, token: str | None):
    secure = request.app.state.settings.secure_cookie or request.url.scheme == "https"
    if token:
        response.set_cookie(COOKIE, token, max_age=SESSION_SECONDS, httponly=True,
                            secure=secure, samesite="lax", path="/")
    gw_token = os.environ.get("GATEWAY_TOKEN", "").strip()
    if gw_token:
        response.set_cookie("pgw", gw_token, max_age=SESSION_SECONDS, httponly=True,
                            secure=secure, samesite="lax", path="/")


def required(db, collection, key, message):
    item = db.get(collection, key)
    if not item:
        raise ApiError(404, "not_found", message)
    return item


def _global_settings(db) -> dict:
    stored = db.get("settings", "global_settings") or {}
    return {**DEFAULT_GLOBAL_SETTINGS, **stored}


def _team_budgets(db) -> dict:
    stored = db.get("settings", "team_budgets") or {}
    return {**DEFAULT_TEAM_BUDGETS, **stored}


# ==================== WP1: 认证、注册、登录、迁移、会话、重置 ====================


@api.post("/api/auth/register", status_code=201)
async def register(data: RegisterInput, request: Request, response: Response):
    state = request.app.state
    state.invite_attempts.check(request, "register")
    if data.confirm_password is not None and data.confirm_password != data.password:
        raise ApiError(400, "password_mismatch", "两次输入的密码不一致")
    try:
        user, token, _sess = register_user(
            state.db,
            state.settings,
            data.invite_code,
            data.username,
            data.name,
            data.password,
            user_agent=request.headers.get("user-agent", ""),
            ip=_client_ip(request),
        )
    except ApiError as exc:
        if exc.code in {"invalid_invite", "invite_revoked", "invite_expired", "invite_exhausted", "invite_used"}:
            state.invite_attempts.fail(request, "register")
        raise
    _issue_pass_cookies(request, response, token)
    return public_user(user)


@api.post("/api/auth/login")
async def login(data: Login, request: Request, response: Response):
    state = request.app.state
    ua = request.headers.get("user-agent", "")
    ip = _client_ip(request)

    # New username + password login
    if data.username is not None or data.password is not None:
        if not data.username or not data.password:
            raise ApiError(400, "invalid_request", "请输入用户名和密码")
        account_key = data.username.strip().lower()
        state.login_limiter.check(request, account_key)
        try:
            user, token, _sess = login_password(state.db, data.username, data.password, user_agent=ua, ip=ip)
        except ApiError:
            state.login_limiter.fail(request, account_key)
            raise
        state.login_limiter.reset(request, account_key)
        _issue_pass_cookies(request, response, token)
        return public_user(user)

    # Legacy invite_code + name login (transition period only)
    if data.invite_code is not None and data.name is not None:
        account_key = f"legacy:{data.name.strip().lower()}"
        state.login_limiter.check(request, account_key)
        state.invite_attempts.check(request, "login")
        try:
            user, token, _sess = login_legacy(
                state.db, state.settings, data.invite_code, data.name, user_agent=ua, ip=ip
            )
        except ApiError:
            state.login_limiter.fail(request, account_key)
            state.invite_attempts.fail(request, "login")
            raise
        state.login_limiter.reset(request, account_key)
        _issue_pass_cookies(request, response, token)
        return public_user(user)

    raise ApiError(400, "invalid_request", "请输入用户名和密码")


@api.post("/api/auth/migrate")
async def migrate_account(
    data: MigrateAccountInput,
    request: Request,
    user=Depends(current_user_allow_migration),
):
    if data.confirm_password is not None and data.confirm_password != data.password:
        raise ApiError(400, "password_mismatch", "两次输入的密码不一致")
    updated = complete_migration(
        request.app.state.db,
        user,
        data.username,
        data.password,
        name=data.name,
        current_token_hash=getattr(request.state, "session_token_hash", None),
        ip=_client_ip(request),
        device_name=_device_name(request),
    )
    return public_user(updated)


@api.get("/api/auth/me")
async def me(request: Request, response: Response, user=Depends(current_user_allow_migration)):
    _issue_pass_cookies(request, response, request.cookies.get(COOKIE))
    return public_user(user)


@api.patch("/api/auth/me")
async def update_me(data: ProfilePatch, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    with db.transaction():
        fresh = required(db, "users", user["id"], "用户不存在")
        fresh.update(name=data.name, short=data.name[:2], updated_at=now().isoformat())
        db.put("users", fresh["id"], fresh)
    return public_user(fresh)


@api.post("/api/auth/logout", status_code=204, dependencies=[Depends(current_user_allow_migration)])
async def logout(request: Request):
    token = request.cookies.get(COOKIE)
    if token:
        db = request.app.state.db
        with db.transaction():
            db.delete("sessions", session_hash(token))
    response = Response(status_code=204)
    response.delete_cookie(COOKIE, httponly=True, secure=request.app.state.settings.secure_cookie)
    return response


@api.get("/api/auth/sessions")
async def list_my_sessions(request: Request, user=Depends(current_user_allow_migration)):
    cur_hash = getattr(request.state, "session_token_hash", None)
    items = user_sessions(request.app.state.db, user["id"])
    return [
        dict(
            id=s["id"],
            device_name=s.get("device_name", "未知设备"),
            ip=s.get("ip", ""),
            created_at=s["created_at"],
            last_active_at=s.get("last_active_at", s["created_at"]),
            expires_at=s["expires_at"],
            current=(s.get("token_hash") == cur_hash),
        )
        for s in items
    ]


@api.delete("/api/auth/sessions/{session_id}", status_code=204)
async def revoke_my_session(session_id: str, request: Request, user=Depends(current_user_allow_migration)):
    db = request.app.state.db
    with db.transaction():
        found = revoke_session_by_id(db, user["id"], session_id)
    if not found:
        raise ApiError(404, "session_not_found", "会话不存在")
    return Response(status_code=204)


@api.delete("/api/auth/sessions")
async def revoke_other_sessions(request: Request, user=Depends(current_user_allow_migration)):
    db = request.app.state.db
    cur_hash = getattr(request.state, "session_token_hash", None)
    with db.transaction():
        removed = revoke_user_sessions(db, user["id"], except_token_hash=cur_hash)
    return {"revoked": removed}


@api.post("/api/auth/password")
async def change_password(data: ChangePasswordInput, request: Request, user=Depends(current_user)):
    if data.confirm_password is not None and data.confirm_password != data.new_password:
        raise ApiError(400, "password_mismatch", "两次输入的新密码不一致")
    if not verify_password(user.get("_password_hash"), data.current_password):
        raise ApiError(400, "invalid_password", "当前密码错误")
    validate_password(data.new_password)
    pwd_hash = hash_password(data.new_password)
    db = request.app.state.db
    cur_hash = getattr(request.state, "session_token_hash", None)
    with db.transaction():
        fresh = required(db, "users", user["id"], "用户不存在")
        fresh.update(_password_hash=pwd_hash, updated_at=now().isoformat())
        db.put("users", fresh["id"], fresh)
        revoked = revoke_user_sessions(db, fresh["id"], except_token_hash=cur_hash)
        db.append_audit(
            actor_id=fresh["id"],
            actor_name=fresh["name"],
            actor_role=user_role(fresh),
            action="auth.change_password",
            target_type="user",
            target_id=fresh["id"],
            detail={"other_sessions_revoked": revoked},
            ip=_client_ip(request),
            device_name=_device_name(request),
        )
    return {"ok": True, "revoked_other_sessions": revoked}


@api.post("/api/auth/reset-password")
async def reset_password(data: ResetPasswordInput, request: Request):
    state = request.app.state
    if data.confirm_password is not None and data.confirm_password != data.new_password:
        raise ApiError(400, "password_mismatch", "两次输入的新密码不一致")
    key = f"reset:{(data.username or 'code').strip().lower()}"
    state.login_limiter.check(request, key)
    try:
        user = consume_reset_code(
            state.db, data.reset_code, data.new_password, username=data.username, ip=_client_ip(request)
        )
    except ApiError:
        state.login_limiter.fail(request, key)
        raise
    state.login_limiter.reset(request, key)
    return {"ok": True, "user_id": user["id"], "username": user.get("username")}


@api.get("/api/auth/passkeys")
async def list_passkeys(user=Depends(current_user)):
    # Reserved interface slot for WebAuthn passkeys (Phase 2).
    return {"passkeys": user.get("passkeys") or [], "webauthn_enabled": False}


# ==================== WP2: 邀请码管理（5.7.5，长期保存不删除） ====================


@api.get("/api/invites")
async def invites(request: Request, user=Depends(current_user)):
    require_can(user, "invite.list", "只有管理员可以查看邀请码管理页")
    entries = sorted(request.app.state.db.list("invites"), key=lambda item: item["created_at"], reverse=True)
    return [invite_view(entry) for entry in entries]


@api.post("/api/invites")
async def create_invite_api(data: InviteInput, request: Request, user=Depends(current_user)):
    if data.ttl_days is None or data.max_uses is None:
        require_can(user, "invite.create_unlimited", "只有主管理员可以生成长期有效或不限次数的邀请码")
    require_can(
        user,
        "invite.create",
        "授权管理员只能生成有效期不超过 30 天、可用次数不超过 10 次的邀请码",
        ttl_days=data.ttl_days,
        max_uses=data.max_uses,
    )
    state = request.app.state
    return create_invite(
        state.db,
        active_admin_code(state.db, state.settings),
        data.note,
        data.ttl_days,
        data.max_uses,
        creator=user,
    )


@api.get("/api/invites/admin-code")
async def get_admin_invite_code(request: Request, user=Depends(current_user)):
    require_can(user, "invite.admin_code", "只有主管理员可以查看初始管理员码")
    state = request.app.state
    code = active_admin_code(state.db, state.settings)
    binding = state.db.get("admin_binding", code)
    return {"code": code, "used": bool(binding and binding.get("used_by"))}


@api.post("/api/invites/admin-code/rotate")
async def rotate_admin_invite_code(data: ReauthInput, request: Request, user=Depends(current_user)):
    require_can(user, "invite.admin_code", "只有主管理员可以更换初始管理员码")
    verify_reauth(user, data.confirm_password, data.passkey_assertion)
    state = request.app.state
    db = state.db
    old_code = active_admin_code(db, state.settings)
    new_code = generate_code(db, old_code, NEW_INVITE_LENGTH)
    instant = now().isoformat()
    with db.transaction():
        db.put("settings", "admin_invite_code", dict(code=new_code, rotated_at=instant, rotated_by=user["id"]))
        db.append_audit(
            actor_id=user["id"],
            actor_name=user["name"],
            actor_role=user_role(user),
            action="invite.rotate_admin_code",
            target_type="setting",
            target_id="admin_invite_code",
            detail={"rotated_at": instant},
            ip=_client_ip(request),
            device_name=_device_name(request),
        )
    return {"code": new_code, "rotated_at": instant}


@api.patch("/api/invites/{code}")
async def update_invite(code: str, data: InvitePatch, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    normalized = normalize_invite(code)
    entry = required(db, "invites", normalized, "邀请码不存在")
    require_can(user, "invite.revoke", "没有修改该邀请码的权限", invite=entry)
    if entry.get("revoked_at"):
        raise ApiError(400, "invite_revoked", "已作废的邀请码不能修改")
    next_ttl = data.ttl_days if "ttl_days" in data.model_fields_set else 7
    next_uses = data.max_uses if "max_uses" in data.model_fields_set else entry.get("max_uses")
    if ("ttl_days" in data.model_fields_set and data.ttl_days is None) or (
        "max_uses" in data.model_fields_set and data.max_uses is None
    ):
        require_can(user, "invite.create_unlimited", "只有主管理员可以设置为长期有效或不限次数")
    if "ttl_days" in data.model_fields_set or "max_uses" in data.model_fields_set:
        require_can(
            user,
            "invite.create",
            "授权管理员只能设置有效期 ≤ 30 天、可用次数 ≤ 10 次",
            ttl_days=next_ttl,
            max_uses=next_uses,
        )
    with db.transaction():
        entry = required(db, "invites", normalized, "邀请码不存在")
        if "ttl_days" in data.model_fields_set:
            entry["expires_at"] = invite_expiry(data.ttl_days, now())
        if "max_uses" in data.model_fields_set:
            entry["max_uses"] = data.max_uses
        if "note" in data.model_fields_set:
            entry["note"] = data.note
        db.put("invites", normalized, entry)
        db.append_audit(actor_id=user["id"], actor_name=user["name"], actor_role=user_role(user),
                        action="invite.update", target_type="invite", target_id=normalized,
                        detail=data.model_dump(exclude_unset=True), ip=_client_ip(request),
                        device_name=_device_name(request))
    return invite_view(entry)


@api.delete("/api/invites/{code}")
async def revoke_invite(code: str, request: Request, user=Depends(current_user)):
    """Revoke an invite code without deleting it (preserved permanently for audit/history)."""
    db = request.app.state.db
    normalized = normalize_invite(code)
    entry = required(db, "invites", normalized, "邀请码不存在")
    require_can(user, "invite.revoke", "授权管理员只能作废自己生成的邀请码", invite=entry)
    if invite_status(entry) == "revoked":
        return invite_view(entry)
    instant = now().isoformat()
    with db.transaction():
        entry.update(revoked_at=instant, revoked_by=user["id"], revoked_by_name=user["name"])
        db.put("invites", normalized, entry)
        db.append_audit(
            actor_id=user["id"],
            actor_name=user["name"],
            actor_role=user_role(user),
            action="invite.revoke",
            target_type="invite",
            target_id=normalized,
            detail={"note": entry.get("note", "")},
            ip=_client_ip(request),
            device_name=_device_name(request),
        )
    return invite_view(entry)


# ==================== WP2: 成员目录、两级管理员、预算、全局设置、审计 ====================


@api.get("/api/users")
async def users(request: Request, user=Depends(current_user)):
    state = request.app.state
    teammates = state.workbench.teammates(user["id"]) | {user["id"]}
    all_visible = can(user, "user.list_all")
    rows = []
    for item in state.db.list("users"):
        if all_visible or can(user, "user.view", target_id=item["id"], teammates=teammates):
            row = {key: item[key] for key in ("id", "name", "short", "color")}
            row["username"] = item.get("username")
            row["role"] = user_role(item)
            row["disabled"] = bool(item.get("disabled"))
            if all_visible:
                row["monthly_limit_cny"] = item.get("monthly_limit_cny")
            rows.append(row)
    return rows


@api.get("/api/admin/users")
async def admin_users(request: Request, user=Depends(current_user)):
    require_can(user, "user.list_all", "需要管理员权限查看全部成员列表")
    db = request.app.state.db
    out = []
    for item in db.list("users"):
        pub = public_user(item)
        pub["month_cost_cny"] = float(db.monthly_cost(user=item["id"]))
        out.append(pub)
    return out


@api.post("/api/admin/users/{target_id}/reset-code")
async def admin_create_reset_code(target_id: str, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    target = required(db, "users", target_id, "用户不存在")
    require_can(user, "user.reset_password", "没有为该用户生成密码重置码的权限", target=target)
    return create_reset_code(
        db,
        target,
        actor_id=user["id"],
        actor_name=user["name"],
        actor_role=user_role(user),
        action="admin.reset_code",
        ip=_client_ip(request),
        device_name=_device_name(request),
    )


@api.post("/api/admin/users/{target_id}/disable")
async def disable_user(target_id: str, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    target = required(db, "users", target_id, "用户不存在")
    if user_role(target) == "owner":
        raise ApiError(403, "owner_protected", "主管理员不可被停用")
    require_can(user, "user.disable", "没有停用该用户的权限", target=target)
    with db.transaction():
        target["disabled"] = True
        target["updated_at"] = now().isoformat()
        db.put("users", target_id, target)
        revoke_user_sessions(db, target_id)
        db.append_audit(
            actor_id=user["id"],
            actor_name=user["name"],
            actor_role=user_role(user),
            action="user.disable",
            target_type="user",
            target_id=target_id,
            detail={"target_username": target.get("username"), "target_role": user_role(target)},
            ip=_client_ip(request),
            device_name=_device_name(request),
        )
    request.app.state.workbench.disconnect_user(target_id)
    return public_user(target)


@api.post("/api/admin/users/{target_id}/enable")
async def enable_user(target_id: str, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    target = required(db, "users", target_id, "用户不存在")
    require_can(user, "user.disable", "没有恢复该用户的权限", target=target)
    with db.transaction():
        target["disabled"] = False
        target["updated_at"] = now().isoformat()
        db.put("users", target_id, target)
        db.append_audit(
            actor_id=user["id"],
            actor_name=user["name"],
            actor_role=user_role(user),
            action="user.enable",
            target_type="user",
            target_id=target_id,
            detail={"target_username": target.get("username"), "target_role": user_role(target)},
            ip=_client_ip(request),
            device_name=_device_name(request),
        )
    return public_user(target)


@api.delete("/api/admin/users/{target_id}", status_code=204)
async def delete_user(target_id: str, data: DeleteUserInput, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    target = required(db, "users", target_id, "用户不存在")
    if user_role(target) == "owner":
        raise ApiError(403, "owner_protected", "主管理员不可被删除，请先转让主管理员身份")
    require_can(user, "user.delete", "只有主管理员可以永久删除账号", target=target)
    verify_reauth(user, data.confirm_password, data.passkey_assertion)
    with db.transaction():
        revoke_user_sessions(db, target_id)
        db.delete("users", target_id)
        db.append_audit(
            actor_id=user["id"],
            actor_name=user["name"],
            actor_role=user_role(user),
            action="user.delete",
            target_type="user",
            target_id=target_id,
            detail={"target_username": target.get("username"), "target_name": target.get("name")},
            ip=_client_ip(request),
            device_name=_device_name(request),
        )
    request.app.state.workbench.disconnect_user(target_id)
    return Response(status_code=204)


@api.put("/api/admin/users/{target_id}/budget")
async def set_user_budget(target_id: str, data: UserBudgetPatch, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    target = required(db, "users", target_id, "用户不存在")
    limits = _team_budgets(db)
    other_sum = sum(
        float(u.get("monthly_limit_cny") or 0.0)
        for u in db.list("users")
        if u["id"] != target_id and not u.get("disabled")
    )
    projected_total = None if data.monthly_limit_cny is None else round(other_sum + float(data.monthly_limit_cny), 4)
    require_can(
        user,
        "user.set_budget",
        "预算调整超出允许范围（不得超过团队总预算或单人上限）",
        budget=data.monthly_limit_cny,
        per_user_cap=limits["per_user_limit_cny"],
        team_budget=limits["team_budget_cny"],
        projected_total=projected_total,
    )
    with db.transaction():
        old_budget = target.get("monthly_limit_cny")
        target["monthly_limit_cny"] = data.monthly_limit_cny
        target["updated_at"] = now().isoformat()
        db.put("users", target_id, target)
        db.append_audit(
            actor_id=user["id"],
            actor_name=user["name"],
            actor_role=user_role(user),
            action="user.set_budget",
            target_type="user",
            target_id=target_id,
            detail={"old": old_budget, "new": data.monthly_limit_cny},
            ip=_client_ip(request),
            device_name=_device_name(request),
        )
    return public_user(target)


@api.put("/api/admin/users/{target_id}/role")
async def set_user_role(target_id: str, data: RoleChangeInput, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    target = required(db, "users", target_id, "用户不存在")
    if user_role(target) == "owner":
        raise ApiError(403, "owner_protected", "主管理员不可被降级，请通过转让流程更换主管理员")
    require_can(user, "admin.grant_revoke", "只有主管理员可以授予或撤销授权管理员", target=target)
    verify_reauth(user, data.confirm_password, data.passkey_assertion)
    old_role = user_role(target)
    new_role = data.role
    with db.transaction():
        target["role"] = new_role
        target["is_admin"] = new_role in ("owner", "admin")
        target["updated_at"] = now().isoformat()
        db.put("users", target_id, target)
        db.append_audit(
            actor_id=user["id"],
            actor_name=user["name"],
            actor_role=user_role(user),
            action="admin.grant" if new_role == "admin" else "admin.revoke",
            target_type="user",
            target_id=target_id,
            detail={"old_role": old_role, "new_role": new_role, "target_name": target["name"]},
            ip=_client_ip(request),
            device_name=_device_name(request),
        )
    wb = request.app.state.workbench
    wb.notify_user(target_id, {
        "type": "role_changed",
        "user_id": target_id,
        "old_role": old_role,
        "new_role": new_role,
        "close_admin_ui": new_role == "member",
    })
    wb.notify_admins({
        "type": "admin_notice",
        "action": "admin.grant" if new_role == "admin" else "admin.revoke",
        "actor_id": user["id"],
        "actor_name": user["name"],
        "target_id": target_id,
        "target_name": target["name"],
        "old_role": old_role,
        "new_role": new_role,
    })
    return public_user(target)


@api.post("/api/admin/owner/transfer")
async def initiate_owner_transfer(data: OwnerTransferInput, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    target = required(db, "users", data.target_user_id, "目标用户不存在")
    require_can(user, "owner.transfer", "只有主管理员可以发起转让，且目标需为其他活跃成员", target=target)
    verify_reauth(user, data.confirm_password, data.passkey_assertion)
    instant = now()
    pending = dict(
        from_user_id=user["id"],
        from_user_name=user["name"],
        to_user_id=target["id"],
        to_user_name=target["name"],
        created_at=instant.isoformat(),
        expires_at=(instant + timedelta(hours=24)).isoformat(),
    )
    with db.transaction():
        db.put("settings", "pending_owner_transfer", pending)
        db.append_audit(
            actor_id=user["id"],
            actor_name=user["name"],
            actor_role=user_role(user),
            action="owner.transfer_initiated",
            target_type="user",
            target_id=target["id"],
            detail={"to_user_name": target["name"], "expires_at": pending["expires_at"]},
            ip=_client_ip(request),
            device_name=_device_name(request),
        )
    request.app.state.workbench.notify_user(target["id"], {
        "type": "owner_transfer_pending",
        "transfer": pending,
    })
    return pending


@api.get("/api/admin/owner/transfer")
async def get_owner_transfer(request: Request, user=Depends(current_user)):
    pending = request.app.state.db.get("settings", "pending_owner_transfer")
    if not pending:
        return {"pending": None}
    if datetime.fromisoformat(pending["expires_at"]) <= now():
        return {"pending": None}
    if user["id"] not in (pending["from_user_id"], pending["to_user_id"]) and user_role(user) != "owner":
        raise ApiError(403, "forbidden", "无权查看主管理员转让状态")
    return {"pending": pending}


@api.post("/api/admin/owner/transfer/accept")
async def accept_owner_transfer(request: Request, user=Depends(current_user)):
    db = request.app.state.db
    with db.transaction():
        pending = db.get("settings", "pending_owner_transfer")
        if not pending or datetime.fromisoformat(pending["expires_at"]) <= now():
            raise ApiError(404, "transfer_not_found", "没有有效的主管理员转让请求")
        if pending["to_user_id"] != user["id"]:
            raise ApiError(403, "forbidden", "只有被转让的接收方可以确认接收")
        old_owner = db.get("users", pending["from_user_id"])
        new_owner = db.get("users", pending["to_user_id"])
        if not old_owner or not new_owner or new_owner.get("disabled"):
            raise ApiError(409, "transfer_invalid", "转让双方状态无效")
        instant = now().isoformat()
        old_owner.update(role="admin", is_admin=True, updated_at=instant)
        new_owner.update(role="owner", is_admin=True, updated_at=instant)
        db.put("users", old_owner["id"], old_owner)
        db.put("users", new_owner["id"], new_owner)
        db.delete("settings", "pending_owner_transfer")
        db.append_audit(
            actor_id=new_owner["id"],
            actor_name=new_owner["name"],
            actor_role="owner",
            action="owner.transfer_accepted",
            target_type="user",
            target_id=old_owner["id"],
            detail={"new_owner_id": new_owner["id"], "old_owner_id": old_owner["id"]},
            ip=_client_ip(request),
            device_name=_device_name(request),
        )
    wb = request.app.state.workbench
    wb.notify_user(old_owner["id"], {
        "type": "role_changed",
        "user_id": old_owner["id"],
        "old_role": "owner",
        "new_role": "admin",
        "close_admin_ui": False,
    })
    wb.notify_user(new_owner["id"], {
        "type": "role_changed",
        "user_id": new_owner["id"],
        "old_role": pending.get("to_old_role", "member"),
        "new_role": "owner",
        "close_admin_ui": False,
    })
    return {"new_owner": public_user(new_owner), "former_owner": public_user(old_owner)}


@api.post("/api/admin/owner/transfer/cancel", status_code=204)
async def cancel_owner_transfer(request: Request, user=Depends(current_user)):
    db = request.app.state.db
    pending = db.get("settings", "pending_owner_transfer")
    if not pending:
        return Response(status_code=204)
    if user["id"] not in (pending["from_user_id"], pending["to_user_id"]):
        raise ApiError(403, "forbidden", "只有转让发起方或接收方可以取消")
    with db.transaction():
        db.delete("settings", "pending_owner_transfer")
        db.append_audit(
            actor_id=user["id"],
            actor_name=user["name"],
            actor_role=user_role(user),
            action="owner.transfer_cancelled",
            target_type="user",
            target_id=pending["to_user_id"],
            detail={},
            ip=_client_ip(request),
            device_name=_device_name(request),
        )
    return Response(status_code=204)


@api.get("/api/admin/budgets")
async def get_team_budgets(request: Request, user=Depends(current_user)):
    require_can(user, "budget.view_team_limits", "只有管理员可以查看团队预算上限")
    return _team_budgets(request.app.state.db)


@api.patch("/api/admin/budgets")
async def update_team_budgets(data: TeamBudgetPatch, request: Request, user=Depends(current_user)):
    require_can(user, "budget.set_team_limits", "只有主管理员可以设置团队总预算与单人上限")
    db = request.app.state.db
    current = _team_budgets(db)
    changes = data.model_dump(exclude_unset=True)
    updated = {**current, **changes}
    with db.transaction():
        db.put("settings", "team_budgets", updated)
        db.append_audit(
            actor_id=user["id"],
            actor_name=user["name"],
            actor_role=user_role(user),
            action="budget.update_team_limits",
            target_type="setting",
            target_id="team_budgets",
            detail={"old": current, "new": updated},
            ip=_client_ip(request),
            device_name=_device_name(request),
        )
    return updated


@api.get("/api/admin/settings")
async def get_global_settings(request: Request, user=Depends(current_user)):
    require_can(user, "settings.view_global", "只有管理员可以查看全局设置")
    return _global_settings(request.app.state.db)


@api.patch("/api/admin/settings")
async def update_global_settings(data: GlobalSettingsPatch, request: Request, user=Depends(current_user)):
    require_can(user, "settings.update_global", "只有主管理员可以修改全局设置")
    verify_reauth(user, data.confirm_password, data.passkey_assertion)
    db = request.app.state.db
    current = _global_settings(db)
    changes = data.model_dump(exclude_unset=True, exclude={"confirm_password", "passkey_assertion"})
    updated = {**current, **{k: v for k, v in changes.items() if v is not None}}
    with db.transaction():
        db.put("settings", "global_settings", updated)
        db.append_audit(
            actor_id=user["id"],
            actor_name=user["name"],
            actor_role=user_role(user),
            action="settings.update_global",
            target_type="setting",
            target_id="global_settings",
            detail={"changes": changes},
            ip=_client_ip(request),
            device_name=_device_name(request),
        )
    return updated


@api.get("/api/audit-logs")
async def list_audit_logs(request: Request, limit: int = 200, user=Depends(current_user)):
    limit = max(1, min(limit, 1000))
    db = request.app.state.db
    if can(user, "audit.view_all"):
        return db.list_audit_logs(user_id=None, limit=limit)
    require_can(user, "audit.view_own", "无权查看审计日志")
    return db.list_audit_logs(user_id=user["id"], limit=limit)


@api.get("/api/audit-logs/export")
async def export_audit_logs(
    request: Request,
    format: Literal["json", "csv"] = "json",
    user=Depends(current_user),
):
    require_can(user, "audit.export", "只有主管理员可以导出审计日志")
    logs = request.app.state.db.list_audit_logs(user_id=None, limit=5000)
    if format == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(["id", "at", "actor_id", "actor_name", "actor_role", "action",
                         "target_type", "target_id", "ip", "device_name", "detail"])
        for row in logs:
            writer.writerow([
                row["id"], row["at"], row["actor_id"], row["actor_name"], row["actor_role"],
                row["action"], row["target_type"], row["target_id"], row["ip"], row["device_name"],
                row["detail"],
            ])
        return Response(
            content=buf.getvalue(),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": 'attachment; filename="audit-logs.csv"'},
        )
    return JSONResponse({"logs": logs})


@api.delete("/api/audit-logs")
async def delete_audit_logs(user=Depends(current_user)):
    # Explicit guardrail: nobody (not even owner) can delete audit logs.
    require_can(user, "audit.delete", "审计日志不可删除")
    raise ApiError(403, "audit_immutable", "审计日志不可删除")


# ==================== 用户级 WebSocket（跨设备同步与即时撤权） ====================


@api.websocket("/ws/user")
async def user_socket(socket: WebSocket):
    state = socket.app.state.workbench
    origin = socket.headers.get("origin")
    token = socket.cookies.get(COOKIE)
    await socket.accept()
    user = get_session(state.db, token, touch=False)
    scheme = effective_scheme(socket.headers, socket.url.scheme, state.settings.secure_cookie)
    if not user or (origin is not None and not same_origin(origin, socket.headers.get("host"), scheme)):
        await socket.close(code=4401)
        return
    uid = user["id"]
    queue = asyncio.Queue(maxsize=128)
    state.user_sockets.setdefault(uid, set()).add(queue)
    queue.put_nowait({"type": "hello", "user": public_user(user)})

    async def outgoing():
        while True:
            try:
                message = await asyncio.wait_for(queue.get(), timeout=30)
            except TimeoutError:
                if get_session(state.db, token, touch=False):
                    continue
                await socket.close(code=4401)
                return
            if message is None:
                await socket.close(code=4401)
                return
            if not get_session(state.db, token, touch=False):
                await socket.close(code=4401)
                return
            await socket.send_json(message)

    incoming = asyncio.create_task(socket.receive_text())
    outgoing_task = asyncio.create_task(outgoing())
    try:
        while not outgoing_task.done():
            done, _ = await asyncio.wait((incoming, outgoing_task), return_when=asyncio.FIRST_COMPLETED)
            if incoming in done:
                incoming.result()
                incoming = asyncio.create_task(socket.receive_text())
    except (WebSocketDisconnect, asyncio.CancelledError, OSError, RuntimeError):
        pass
    finally:
        incoming.cancel()
        outgoing_task.cancel()
        queues = state.user_sockets.get(uid)
        if queues is not None:
            queues.discard(queue)
            if not queues:
                state.user_sockets.pop(uid, None)
        with CancelScope(shield=True):
            await asyncio.gather(incoming, outgoing_task, return_exceptions=True)
