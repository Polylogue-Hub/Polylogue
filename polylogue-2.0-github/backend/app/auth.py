import re
import secrets
from datetime import datetime, timedelta
from hashlib import sha256
from collections import OrderedDict
from time import monotonic
from urllib.parse import urlsplit

from fastapi import Depends, Request

from .db import new_id, now


COOKIE = "rt_session"
SESSION_SECONDS = 400 * 24 * 60 * 60
PERMANENT_SESSION_DAYS = 36500
INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


class ApiError(Exception):
    def __init__(self, status, code, message):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def normalize_invite(code):
    code = code.strip()
    if not re.fullmatch(f"[{INVITE_ALPHABET}]{{6}}", code, re.ASCII | re.IGNORECASE):
        raise ApiError(400, "invalid_invite", "邀请码必须是六位有效字符")
    return code.upper()


def new_user(name, *, admin=False, monthly_limit=None):
    colors = ["#FFD8A8", "#B2F2BB", "#BAC8FF", "#FFD6E7", "#99E9F2"]
    return dict(id=new_id("u"), name=name, short=name[:2], color=secrets.choice(colors),
                is_admin=admin, monthly_limit_cny=monthly_limit)


def session_hash(token):
    return sha256(token.encode()).hexdigest()


def get_session(db, token):
    if token:
        session = db.get("sessions", session_hash(token))
        if session and datetime.fromisoformat(session["expires_at"]) > now():
            return db.get("users", session["user_id"])
    return None


def effective_scheme(headers, url_scheme, secure_cookie=False):
    forwarded = (headers.get("x-forwarded-proto") or "").split(",")[0].strip().lower()
    if forwarded in {"https", "wss"}:
        return "https"
    if forwarded in {"http", "ws"}:
        return "http"
    if url_scheme in {"https", "wss"} or secure_cookie:
        return "https"
    return "http"


def same_origin(origin, host, scheme):
    if not origin or not host:
        return False
    try:
        parsed = urlsplit(origin)
        expected = urlsplit(f"{scheme}://{host}")
        default_port = 443 if scheme == "https" else 80
        return (parsed.scheme == scheme and parsed.username is None and parsed.password is None
                and not (parsed.path or parsed.query or parsed.fragment)
                and parsed.hostname == expected.hostname
                and (parsed.port or default_port) == (expected.port or default_port))
    except ValueError:
        return False


class InviteAttempts:
    def __init__(self):
        self.clients = OrderedDict()

    @staticmethod
    def key(request, operation):
        return (request.client.host if request.client else "", operation)

    def check(self, request, operation):
        tick = monotonic()
        while self.clients and next(iter(self.clients.values()))[0] <= tick:
            self.clients.popitem(last=False)
        _, count = self.clients.get(self.key(request, operation), (0, 0))
        if count >= 20:
            raise ApiError(429, "invite_rate_limited", "请求过多，请稍后再试")

    def fail(self, request, operation):
        key = self.key(request, operation)
        if key not in self.clients and len(self.clients) >= 10_000:
            self.clients.popitem(last=False)
        until, count = self.clients.get(key, (monotonic() + 60, 0))
        self.clients[key] = (until, count + 1)


async def current_user(request: Request):
    user = get_session(request.app.state.db, request.cookies.get(COOKIE))
    if not user:
        raise ApiError(401, "unauthorized", "请先登录")
    return user


async def admin_user(user=Depends(current_user)):
    if not user["is_admin"]:
        raise ApiError(403, "forbidden", "需要管理员权限")
    return user


def log_in(db, admin_code, code, name, monthly_limit=None):
    code = normalize_invite(code)
    admin = secrets.compare_digest(code, admin_code)
    with db.transaction():
        if admin:
            binding = db.get("admin_binding", code)
            invite = binding or {"used_by": None}
        else:
            invite = db.get("invites", code)
            if not invite:
                raise ApiError(400, "invalid_invite", "邀请码不存在")
        if invite["used_by"]:
            user = db.get("users", invite["used_by"])
            if user["name"] != name:
                raise ApiError(400, "invite_used", "邀请码已绑定其他名字")
        elif admin:
            seeded = db.get("settings", "seed_admin")
            user = db.get("users", seeded) if seeded else new_user(name, admin=True, monthly_limit=monthly_limit)
            user.update(name=name, short=name[:2], is_admin=True)
            db.delete("settings", "seed_admin")
            db.put("users", user["id"], user)
            db.put("admin_binding", code, {"used_by": user["id"]})
        else:
            if invite_is_expired(invite):
                raise ApiError(400, "invite_expired", "邀请码已过期")
            user = new_user(name, monthly_limit=monthly_limit)
            db.put("users", user["id"], user)
            db.put("invites", code, dict(invite, used_by=user["id"]))
        token = secrets.token_urlsafe(32)
        db.put("sessions", session_hash(token), dict(user_id=user["id"],
               expires_at=(now() + timedelta(days=PERMANENT_SESSION_DAYS)).isoformat()))
    return user, token


def invite_is_expired(invite):
    expires_at = invite.get("expires_at")
    return expires_at is not None and datetime.fromisoformat(expires_at) <= now()


def invite_expiry(ttl_days, instant):
    return None if ttl_days is None else (instant + timedelta(days=ttl_days)).isoformat()


def create_invite(db, admin_code, note, ttl_days=7):
    instant = now()
    while True:
        code = "".join(secrets.choice(INVITE_ALPHABET) for _ in range(6))
        if code != admin_code and db.get("invites", code) is None and db.get("revoked_invites", code) is None:
            break
    invite = dict(code=code, note=note, created_at=instant.isoformat(),
                  expires_at=invite_expiry(ttl_days, instant), used_by=None)
    with db.transaction():
        db.put("invites", code, invite)
    return invite
