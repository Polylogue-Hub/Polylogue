import os

from fastapi import APIRouter, Depends, Request, Response

from .auth import (COOKIE, SESSION_SECONDS, ApiError, admin_user, create_invite,
                   current_user, invite_expiry, log_in, normalize_invite, session_hash)
from .db import now
from .schemas import InviteInput, InvitePatch, Login


api = APIRouter(prefix="/api")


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


@api.post("/auth/login")
async def login(data: Login, request: Request, response: Response):
    state = request.app.state
    state.invite_attempts.check(request, "login")
    try:
        user, token = log_in(state.db, state.settings.admin_code, data.invite_code, data.name,
                             state.settings.monthly_user_limit)
    except ApiError:
        state.invite_attempts.fail(request, "login")
        raise
    _issue_pass_cookies(request, response, token)
    return user


@api.get("/auth/me")
async def me(request: Request, response: Response, user=Depends(current_user)):
    _issue_pass_cookies(request, response, request.cookies.get(COOKIE))
    return user


@api.post("/auth/logout", status_code=204, dependencies=[Depends(current_user)])
async def logout(request: Request):
    token = request.cookies.get(COOKIE)
    if token:
        db = request.app.state.db
        with db.transaction():
            db.delete("sessions", session_hash(token))
    response = Response(status_code=204)
    response.delete_cookie(COOKIE, httponly=True, secure=request.app.state.settings.secure_cookie)
    return response


@api.get("/invites", dependencies=[Depends(admin_user)])
async def invites(request: Request):
    entries = sorted(request.app.state.db.list("invites"), key=lambda item: item["created_at"], reverse=True)
    return [dict(entry, code="••••••") if entry["used_by"] else entry for entry in entries]


@api.post("/invites", dependencies=[Depends(admin_user)])
async def invite(data: InviteInput, request: Request):
    state = request.app.state
    return create_invite(state.db, state.settings.admin_code, data.note, data.ttl_days)


@api.patch("/invites/{code}", dependencies=[Depends(admin_user)])
async def update_invite(code: str, data: InvitePatch, request: Request):
    db = request.app.state.db
    normalized = normalize_invite(code)
    with db.transaction():
        entry = required(db, "invites", normalized, "邀请码不存在")
        if entry["used_by"]:
            raise ApiError(400, "invite_used", "已使用的邀请码不能修改")
        if "ttl_days" in data.model_fields_set:
            entry["expires_at"] = invite_expiry(data.ttl_days, now())
        if "note" in data.model_fields_set:
            entry["note"] = data.note
        db.put("invites", normalized, entry)
    return entry


@api.delete("/invites/{code}", status_code=204, dependencies=[Depends(admin_user)])
async def delete_invite(code: str, request: Request):
    db = request.app.state.db
    normalized = normalize_invite(code)
    entry = required(db, "invites", normalized, "邀请码不存在")
    if entry["used_by"]:
        raise ApiError(400, "invite_used", "已使用的邀请码不能作废")
    with db.transaction():
        db.delete("invites", normalized)
        db.put("revoked_invites", normalized, {"code": normalized})
    return Response(status_code=204)


@api.get("/users")
async def users(request: Request, user=Depends(current_user)):
    state = request.app.state
    teammates = state.workbench.teammates(user["id"]) | {user["id"]}
    return [{key: item[key] for key in ("id", "name", "short", "color")}
            for item in state.db.list("users") if user["is_admin"] or item["id"] in teammates]
