"""Authentication, password hashing, multi-device sessions, invites, and recovery."""

from __future__ import annotations

from collections import OrderedDict
from contextlib import nullcontext
from datetime import datetime, timedelta
from hashlib import sha256
import re
import secrets
from time import monotonic
from urllib.parse import urlsplit

from argon2 import PasswordHasher, Type
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from fastapi import Request

from .db import new_id, now
from .permissions import user_role


COOKIE = "rt_session"
SESSION_IDLE_DAYS = 30
SESSION_SECONDS = SESSION_IDLE_DAYS * 24 * 60 * 60
INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
NEW_INVITE_LENGTH = 10
RESET_CODE_LENGTH = 12
RESET_CODE_HOURS = 24

# OWASP Argon2id baseline: >= 19 MiB memory (19456 KiB), >= 2 iterations, parallelism 1.
PASSWORD_HASHER = PasswordHasher(
    time_cost=2,
    memory_cost=19456,
    parallelism=1,
    hash_len=32,
    salt_len=16,
    type=Type.ID,
)

USERNAME_RE = re.compile(r"^[A-Za-z0-9_]{3,32}$")

WEAK_PASSWORDS = frozenset({
    "abc123",
    "abcd1234",
    "abc12345",
    "abc123456",
    "passw0rd",
    "password1",
    "password12",
    "password123",
    "p@ssw0rd",
    "qwerty1",
    "qwerty12",
    "qwerty123",
    "qwe123",
    "qwe12345",
    "qaz123",
    "zxc123",
    "admin1",
    "admin123",
    "admin1234",
    "root123",
    "user123",
    "test123",
    "test1234",
    "welcome1",
    "welcome123",
    "letmein1",
    "iloveyou1",
    "changeme1",
    "123456a",
    "a123456",
    "aa123456",
    "aaa111",
    "a1b2c3",
    "polylogue1",
    "polylogue123",
    "dragon1",
    "monkey1",
    "sunshine1",
    "football1",
    "master123",
    "shadow123",
})


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, detail: dict | None = None):
        super().__init__(message)
        self.status, self.code, self.message, self.detail = status, code, message, detail


def normalize_invite(code: str) -> str:
    code = (code or "").strip().replace("-", "")
    if not re.fullmatch(f"[{INVITE_ALPHABET}]{{6,12}}", code, re.ASCII | re.IGNORECASE):
        raise ApiError(400, "invalid_invite", "邀请码格式无效（需为 6–12 位有效字符）")
    return code.upper()


def normalize_reset_code(code: str) -> str:
    cleaned = (code or "").strip().replace("-", "")
    if not re.fullmatch(f"[{INVITE_ALPHABET}]{{8,16}}", cleaned, re.ASCII | re.IGNORECASE):
        raise ApiError(400, "invalid_reset_code", "重置码格式无效")
    return cleaned.upper()


def validate_username(username: str) -> str:
    cleaned = (username or "").strip()
    if not USERNAME_RE.fullmatch(cleaned):
        raise ApiError(400, "invalid_username", "用户名必须为 3–32 位字母、数字或下划线")
    return cleaned


def validate_password(password: str) -> str:
    if not isinstance(password, str) or not (6 <= len(password) <= 64):
        raise ApiError(400, "weak_password", "密码长度必须为 6–64 位")
    has_upper = any("A" <= ch <= "Z" for ch in password)
    has_lower = any("a" <= ch <= "z" for ch in password)
    has_digit = any("0" <= ch <= "9" for ch in password)
    if not (has_upper and has_lower and has_digit):
        raise ApiError(400, "weak_password", "密码必须同时包含大写字母、小写字母和数字")
    if password.lower() in WEAK_PASSWORDS:
        raise ApiError(400, "weak_password", "该密码属于常见弱密码，请更换更安全的密码")
    return password


def hash_password(password: str) -> str:
    return PASSWORD_HASHER.hash(password)


def verify_password(password_hash: str | None, password: str) -> bool:
    if not password_hash or not password:
        return False
    try:
        return PASSWORD_HASHER.verify(password_hash, password)
    except (VerifyMismatchError, InvalidHashError):
        return False


def verify_reauth(user: dict, confirm_password: str | None, passkey_assertion: dict | None = None):
    """On-the-spot identity re-verification for sensitive actions & high-risk approvals.

    WebAuthn/passkey assertion slot is reserved for Phase 2; currently validates password.
    """
    if passkey_assertion is not None:
        raise ApiError(501, "passkey_not_implemented", "通行密钥校验暂未启用，请使用密码确认")
    if not confirm_password:
        raise ApiError(403, "reauth_required", "该敏感操作需要当场输入密码重新确认")
    if not verify_password(user.get("_password_hash"), confirm_password):
        raise ApiError(403, "reauth_failed", "密码验证失败，操作已取消")


def parse_device_name(user_agent: str | None) -> str:
    ua = (user_agent or "").strip()
    if not ua:
        return "未知设备"
    low = ua.lower()
    if "polylogue" in low:
        return "Polylogue 桌面端"
    if "iphone" in low:
        os_name = "iPhone"
    elif "ipad" in low:
        os_name = "iPad"
    elif "android" in low:
        os_name = "Android"
    elif "windows" in low:
        os_name = "Windows"
    elif "mac os x" in low or "macintosh" in low:
        os_name = "macOS"
    elif "linux" in low:
        os_name = "Linux"
    else:
        os_name = "设备"

    if "edg/" in low:
        browser = "Edge"
    elif "chrome/" in low or "crios/" in low:
        browser = "Chrome"
    elif "firefox/" in low or "fxios/" in low:
        browser = "Firefox"
    elif "safari/" in low:
        browser = "Safari"
    else:
        browser = "浏览器"
    return f"{os_name} · {browser}"


def public_user(user: dict | None) -> dict | None:
    if not user:
        return None
    role = user_role(user)
    out = {k: v for k, v in user.items() if not k.startswith("_")}
    out["role"] = role
    out["is_admin"] = role in ("owner", "admin")
    out.setdefault("username", None)
    out.setdefault("disabled", False)
    out.setdefault("needs_migration", False)
    return out


def new_user(
    name: str,
    *,
    role: str | None = None,
    admin: bool = False,
    username: str | None = None,
    password_hash: str | None = None,
    monthly_limit: float | None = None,
    needs_migration: bool = False,
) -> dict:
    colors = ["#FFD8A8", "#B2F2BB", "#BAC8FF", "#FFD6E7", "#99E9F2"]
    resolved_role = role or ("owner" if admin else "member")
    instant = now().isoformat()
    user = dict(
        id=new_id("u"),
        username=username,
        name=name,
        short=name[:2],
        color=secrets.choice(colors),
        role=resolved_role,
        is_admin=resolved_role in ("owner", "admin"),
        disabled=False,
        needs_migration=bool(needs_migration),
        monthly_limit_cny=monthly_limit,
        passkeys=[],
        created_at=instant,
        updated_at=instant,
    )
    if password_hash:
        user["_password_hash"] = password_hash
    return user


def session_hash(token: str) -> str:
    return sha256(token.encode()).hexdigest()


def active_admin_code(db, settings) -> str:
    override = db.get("settings", "admin_invite_code")
    if isinstance(override, dict) and override.get("code"):
        return override["code"]
    if isinstance(override, str) and override:
        return override
    return settings.admin_code


def find_user_by_username(db, username: str) -> dict | None:
    needle = (username or "").strip().lower()
    if not needle:
        return None
    for user in db.list("users"):
        if (user.get("username") or "").lower() == needle:
            return user
    return None


def find_owner(db) -> dict | None:
    for user in db.list("users"):
        if user_role(user) == "owner":
            return user
    return None


def create_session(db, user: dict, *, user_agent: str = "", ip: str = "") -> tuple[str, dict]:
    token = secrets.token_urlsafe(32)
    token_hash = session_hash(token)
    instant = now()
    record = dict(
        id=new_id("sess"),
        token_hash=token_hash,
        user_id=user["id"],
        device_name=parse_device_name(user_agent),
        user_agent=(user_agent or "")[:300],
        ip=ip or "",
        created_at=instant.isoformat(),
        last_active_at=instant.isoformat(),
        expires_at=(instant + timedelta(days=SESSION_IDLE_DAYS)).isoformat(),
    )
    db.put("sessions", token_hash, record)
    return token, record


def get_session_with_meta(db, token: str | None, *, touch: bool = True) -> tuple[dict | None, dict | None]:
    if not token:
        return None, None
    key = session_hash(token)
    with db.transaction() if touch else nullcontext():
        session = db.get("sessions", key)
        if not session:
            return None, None
        instant = now()
        if datetime.fromisoformat(session["expires_at"]) <= instant:
            return None, None
        user = db.get("users", session["user_id"])
        if not user or user.get("disabled"):
            return None, None
        if touch:
            session["last_active_at"] = instant.isoformat()
            session["expires_at"] = (instant + timedelta(days=SESSION_IDLE_DAYS)).isoformat()
            db.put("sessions", key, session)
        return user, session


def get_session(db, token: str | None, *, touch: bool = False) -> dict | None:
    user, _ = get_session_with_meta(db, token, touch=touch)
    return user if user and not user.get("needs_migration") else None


def user_sessions(db, user_id: str) -> list[dict]:
    instant = now()
    items = []
    for session in db.list("sessions"):
        if session.get("user_id") != user_id:
            continue
        if datetime.fromisoformat(session["expires_at"]) <= instant:
            continue
        items.append(session)
    return sorted(items, key=lambda s: s.get("last_active_at") or s.get("created_at") or "", reverse=True)


def revoke_session_by_id(db, user_id: str, session_id: str) -> bool:
    for session in db.list("sessions"):
        if session.get("user_id") == user_id and session.get("id") == session_id:
            key = session.get("token_hash")
            if key:
                db.delete("sessions", key)
                return True
    return False


def revoke_user_sessions(db, user_id: str, *, except_token_hash: str | None = None) -> int:
    removed = 0
    for session in db.list("sessions"):
        if session.get("user_id") != user_id:
            continue
        key = session.get("token_hash")
        if key and key != except_token_hash:
            db.delete("sessions", key)
            removed += 1
    return removed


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


class LoginRateLimiter:
    """Per (account, ip) progressive backoff without permanent lockout."""

    BACKOFF_SCHEDULE = (0, 0, 0, 2, 5, 15, 30, 60, 120, 300)
    WINDOW_SECONDS = 900  # 15 minutes

    def __init__(self):
        # key -> (failures, retry_after, expires_at)
        self.entries: OrderedDict[tuple[str, str], tuple[int, float, float]] = OrderedDict()

    @staticmethod
    def _ip(request: Request) -> str:
        return request.client.host if request and request.client else ""

    def _prune(self, tick: float):
        expired = [k for k, v in self.entries.items() if v[2] <= tick]
        for k in expired:
            self.entries.pop(k, None)

    def check(self, request: Request, account: str):
        tick = monotonic()
        self._prune(tick)
        key = ((account or "").strip().lower(), self._ip(request))
        entry = self.entries.get(key)
        if entry and entry[1] > tick:
            wait = max(1, int(entry[1] - tick + 0.999))
            raise ApiError(429, "login_rate_limited", f"尝试次数过多，请 {wait} 秒后再试",
                           detail={"retry_after": wait})

    def fail(self, request: Request, account: str) -> int:
        tick = monotonic()
        self._prune(tick)
        key = ((account or "").strip().lower(), self._ip(request))
        if key not in self.entries and len(self.entries) >= 20_000:
            self.entries.popitem(last=False)
        failures, _, _ = self.entries.get(key, (0, 0.0, tick + self.WINDOW_SECONDS))
        failures += 1
        delay = self.BACKOFF_SCHEDULE[min(failures - 1, len(self.BACKOFF_SCHEDULE) - 1)]
        self.entries[key] = (failures, tick + delay, tick + self.WINDOW_SECONDS)
        return delay

    def reset(self, request: Request, account: str):
        key = ((account or "").strip().lower(), self._ip(request))
        self.entries.pop(key, None)


def _load_current(request: Request, *, allow_migration: bool):
    token = request.cookies.get(COOKIE)
    user, session = get_session_with_meta(request.app.state.db, token, touch=True)
    if not user:
        raise ApiError(401, "unauthorized", "请先登录")
    if not allow_migration and user.get("needs_migration"):
        raise ApiError(403, "migration_required", "老账号请先设置用户名和密码后再继续使用")
    request.state.session = session
    request.state.session_token_hash = session["token_hash"] if session else None
    return user


async def current_user(request: Request):
    return _load_current(request, allow_migration=False)


async def current_user_allow_migration(request: Request):
    return _load_current(request, allow_migration=True)


def invite_is_expired(invite: dict) -> bool:
    expires_at = invite.get("expires_at")
    return expires_at is not None and datetime.fromisoformat(expires_at) <= now()


def invite_uses(invite: dict) -> list[dict]:
    uses = invite.get("uses")
    if isinstance(uses, list):
        return uses
    if invite.get("used_by"):
        return [dict(user_id=invite["used_by"], username=None, name="", used_at=invite.get("created_at"))]
    return []


def invite_status(invite: dict) -> str:
    if invite.get("revoked_at"):
        return "revoked"
    uses = invite_uses(invite)
    max_uses = invite.get("max_uses")
    if max_uses is not None and len(uses) >= max_uses:
        return "exhausted"
    if invite_is_expired(invite):
        return "expired"
    return "active"


def invite_view(invite: dict) -> dict:
    uses = invite_uses(invite)
    max_uses = invite.get("max_uses")
    remaining = None if max_uses is None else max(0, max_uses - len(uses))
    return dict(
        code=invite["code"],
        note=invite.get("note", ""),
        created_by=invite.get("created_by"),
        created_by_name=invite.get("created_by_name", "管理员"),
        created_at=invite["created_at"],
        expires_at=invite.get("expires_at"),
        max_uses=max_uses,
        used_count=len(uses),
        remaining_uses=remaining,
        uses=uses,
        status=invite_status(invite),
        revoked_at=invite.get("revoked_at"),
        revoked_by=invite.get("revoked_by"),
        revoked_by_name=invite.get("revoked_by_name"),
        used_by=invite.get("used_by"),
    )


def invite_expiry(ttl_days: int | None, instant: datetime) -> str | None:
    return None if ttl_days is None else (instant + timedelta(days=ttl_days)).isoformat()


def generate_code(db, admin_code: str, length: int = NEW_INVITE_LENGTH) -> str:
    while True:
        code = "".join(secrets.choice(INVITE_ALPHABET) for _ in range(length))
        if code != admin_code and db.get("invites", code) is None and db.get("revoked_invites", code) is None:
            return code


def create_invite(
    db,
    admin_code: str,
    note: str,
    ttl_days: int | None = 7,
    max_uses: int | None = 1,
    *,
    creator: dict | None = None,
) -> dict:
    instant = now()
    code = generate_code(db, admin_code, NEW_INVITE_LENGTH)
    invite = dict(
        code=code,
        note=note,
        created_by=creator["id"] if creator else None,
        created_by_name=creator["name"] if creator else "系统",
        created_at=instant.isoformat(),
        expires_at=invite_expiry(ttl_days, instant),
        max_uses=max_uses,
        uses=[],
        used_by=None,
        revoked_at=None,
        revoked_by=None,
        revoked_by_name=None,
    )
    with db.transaction():
        db.put("invites", code, invite)
        if creator:
            db.append_audit(
                actor_id=creator["id"],
                actor_name=creator["name"],
                actor_role=user_role(creator),
                action="invite.create",
                target_type="invite",
                target_id=code,
                detail={"ttl_days": ttl_days, "max_uses": max_uses, "note": note},
            )
    return invite_view(invite)


def register_user(
    db,
    settings,
    invite_code: str,
    username: str,
    name: str,
    password: str,
    *,
    user_agent: str = "",
    ip: str = "",
) -> tuple[dict, str, dict]:
    code = normalize_invite(invite_code)
    username = validate_username(username)
    validate_password(password)
    admin_code = active_admin_code(db, settings)
    is_admin_code = secrets.compare_digest(code, admin_code)
    pwd_hash = hash_password(password)
    instant = now()

    with db.transaction():
        if find_user_by_username(db, username) is not None:
            raise ApiError(409, "username_taken", "该用户名已被占用")

        if is_admin_code:
            existing_owner = find_owner(db)
            seeded_id = db.get("settings", "seed_admin")
            if seeded_id:
                user = db.get("users", seeded_id)
                if user is None:
                    user = new_user(name, role="owner", username=username, password_hash=pwd_hash,
                                    monthly_limit=settings.monthly_user_limit)
                else:
                    user.update(
                        username=username,
                        name=name,
                        short=name[:2],
                        role="owner",
                        is_admin=True,
                        needs_migration=False,
                        _password_hash=pwd_hash,
                        updated_at=instant.isoformat(),
                    )
                db.delete("settings", "seed_admin")
            elif existing_owner is None:
                user = new_user(name, role="owner", username=username, password_hash=pwd_hash,
                                monthly_limit=settings.monthly_user_limit)
            else:
                raise ApiError(400, "invite_used", "初始管理员码已被使用，主管理员已存在")
            db.put("users", user["id"], user)
            db.put("admin_binding", code, {"used_by": user["id"], "used_at": instant.isoformat()})
        else:
            invite = db.get("invites", code)
            if not invite:
                raise ApiError(400, "invalid_invite", "邀请码不存在")
            status = invite_status(invite)
            if status == "revoked":
                raise ApiError(400, "invite_revoked", "邀请码已作废")
            if status == "expired":
                raise ApiError(400, "invite_expired", "邀请码已过期")
            if status == "exhausted":
                raise ApiError(400, "invite_exhausted", "邀请码使用次数已用完")

            # New invite registration ALWAYS creates a regular member.
            user = new_user(name, role="member", username=username, password_hash=pwd_hash,
                            monthly_limit=settings.monthly_user_limit)
            db.put("users", user["id"], user)
            uses = list(invite_uses(invite))
            uses.append(dict(user_id=user["id"], username=username, name=name, used_at=instant.isoformat()))
            updated_invite = dict(invite, uses=uses, used_by=invite.get("used_by") or user["id"])
            db.put("invites", code, updated_invite)

        token, sess = create_session(db, user, user_agent=user_agent, ip=ip)
        db.append_audit(
            actor_id=user["id"],
            actor_name=user["name"],
            actor_role=user["role"],
            action="auth.register",
            target_type="user",
            target_id=user["id"],
            detail={"username": username, "via_admin_code": is_admin_code},
            ip=ip,
            device_name=sess["device_name"],
        )
    return user, token, sess


def login_password(
    db,
    username: str,
    password: str,
    *,
    user_agent: str = "",
    ip: str = "",
) -> tuple[dict, str, dict]:
    user = find_user_by_username(db, username)
    # Uniform error to prevent user enumeration.
    if not user or not verify_password(user.get("_password_hash"), password):
        raise ApiError(401, "invalid_credentials", "用户名或密码错误")
    if user.get("disabled"):
        raise ApiError(403, "account_disabled", "该账号已被停用，请联系管理员")
    with db.transaction():
        token, sess = create_session(db, user, user_agent=user_agent, ip=ip)
    return user, token, sess


def legacy_login_is_open(db, settings) -> bool:
    if settings.legacy_login_days <= 0:
        return False
    started = db.get("settings", "legacy_login_started_at")
    if not started:
        return True
    try:
        start_dt = datetime.fromisoformat(started)
    except ValueError:
        return True
    return now() <= start_dt + timedelta(days=settings.legacy_login_days)


def login_legacy(
    db,
    settings,
    invite_code: str,
    name: str,
    *,
    user_agent: str = "",
    ip: str = "",
) -> tuple[dict, str, dict]:
    if not legacy_login_is_open(db, settings):
        raise ApiError(410, "legacy_login_closed", "老账号迁移过渡期已结束，请使用用户名和密码登录")
    code = normalize_invite(invite_code)
    admin_code = active_admin_code(db, settings)
    is_admin = secrets.compare_digest(code, admin_code)
    with db.transaction():
        if is_admin:
            binding = db.get("admin_binding", code)
            invite = binding or {"used_by": None}
        else:
            invite = db.get("invites", code)
            if not invite:
                raise ApiError(401, "invalid_credentials", "用户名或密码错误")
        if invite.get("used_by"):
            user = db.get("users", invite["used_by"])
            if not user or user["name"] != name:
                raise ApiError(401, "invalid_credentials", "用户名或密码错误")
            if user.get("_password_hash") and user.get("username") and not user.get("needs_migration"):
                raise ApiError(400, "already_migrated", "该账号已完成升级，请使用用户名和密码登录")
            if user.get("disabled"):
                raise ApiError(403, "account_disabled", "该账号已被停用，请联系管理员")
            user["needs_migration"] = True
            db.put("users", user["id"], user)
        elif is_admin:
            seeded = db.get("settings", "seed_admin")
            if not seeded:
                raise ApiError(400, "use_register", "新账号请使用注册接口设置用户名和密码")
            user = db.get("users", seeded)
            if not user:
                raise ApiError(400, "use_register", "新账号请使用注册接口设置用户名和密码")
            user.update(name=name, short=name[:2], role="owner", is_admin=True, needs_migration=True)
            db.delete("settings", "seed_admin")
            db.put("users", user["id"], user)
            db.put("admin_binding", code, {"used_by": user["id"]})
        else:
            raise ApiError(400, "use_register", "新账号请使用注册接口设置用户名和密码")
        token, sess = create_session(db, user, user_agent=user_agent, ip=ip)
    return user, token, sess


def complete_migration(
    db,
    user: dict,
    username: str,
    password: str,
    *,
    name: str | None = None,
    current_token_hash: str | None = None,
    ip: str = "",
    device_name: str = "",
) -> dict:
    if not user.get("needs_migration"):
        raise ApiError(400, "already_migrated", "该账号已完成迁移")
    username = validate_username(username)
    validate_password(password)
    pwd_hash = hash_password(password)
    with db.transaction():
        existing = find_user_by_username(db, username)
        if existing and existing["id"] != user["id"]:
            raise ApiError(409, "username_taken", "该用户名已被占用")
        fresh = db.get("users", user["id"])
        if not fresh:
            raise ApiError(404, "not_found", "用户不存在")
        display = (name or fresh["name"]).strip()
        fresh.update(
            username=username,
            name=display,
            short=display[:2],
            _password_hash=pwd_hash,
            needs_migration=False,
            updated_at=now().isoformat(),
        )
        db.put("users", fresh["id"], fresh)
        revoke_user_sessions(db, fresh["id"], except_token_hash=current_token_hash)
        db.append_audit(
            actor_id=fresh["id"],
            actor_name=fresh["name"],
            actor_role=user_role(fresh),
            action="auth.migrate",
            target_type="user",
            target_id=fresh["id"],
            detail={"username": username},
            ip=ip,
            device_name=device_name,
        )
    return fresh


def create_reset_code(
    db,
    target_user: dict,
    *,
    actor_id: str,
    actor_name: str,
    actor_role: str,
    action: str = "user.reset_code",
    ip: str = "",
    device_name: str = "",
) -> dict:
    code = "".join(secrets.choice(INVITE_ALPHABET) for _ in range(RESET_CODE_LENGTH))
    code_hash = session_hash(code)
    instant = now()
    expires_at = (instant + timedelta(hours=RESET_CODE_HOURS)).isoformat()
    record = dict(
        id=new_id("rst"),
        code_hash=code_hash,
        user_id=target_user["id"],
        created_by=actor_id,
        created_at=instant.isoformat(),
        expires_at=expires_at,
        used_at=None,
    )
    with db.transaction():
        db.put("password_resets", code_hash, record)
        db.append_audit(
            actor_id=actor_id,
            actor_name=actor_name,
            actor_role=actor_role,
            action=action,
            target_type="user",
            target_id=target_user["id"],
            detail={"target_username": target_user.get("username"), "expires_at": expires_at},
            ip=ip,
            device_name=device_name,
        )
    return dict(code=code, user_id=target_user["id"], username=target_user.get("username"), expires_at=expires_at)


def consume_reset_code(
    db,
    reset_code: str,
    new_password: str,
    *,
    username: str | None = None,
    ip: str = "",
) -> dict:
    normalized = normalize_reset_code(reset_code)
    validate_password(new_password)
    code_hash = session_hash(normalized)
    instant = now()
    pwd_hash = hash_password(new_password)
    with db.transaction():
        record = db.get("password_resets", code_hash)
        if not record or record.get("used_at") is not None:
            raise ApiError(400, "invalid_reset_code", "重置码无效或已被使用")
        if datetime.fromisoformat(record["expires_at"]) <= instant:
            raise ApiError(400, "reset_code_expired", "重置码已过期")
        user = db.get("users", record["user_id"])
        if not user or user.get("disabled"):
            raise ApiError(400, "invalid_reset_code", "重置码对应的账号不可用")
        if user.get("username"):
            if username and username.strip().lower() != user["username"].lower():
                raise ApiError(400, "invalid_reset_code", "重置码与用户名不匹配")
        elif username:
            validated = validate_username(username)
            existing = find_user_by_username(db, validated)
            if existing and existing["id"] != user["id"]:
                raise ApiError(409, "username_taken", "该用户名已被占用")
            user["username"] = validated
        user.update(
            _password_hash=pwd_hash,
            needs_migration=False if user.get("username") else user.get("needs_migration", False),
            updated_at=instant.isoformat(),
        )
        record["used_at"] = instant.isoformat()
        db.put("users", user["id"], user)
        db.put("password_resets", code_hash, record)
        revoke_user_sessions(db, user["id"])
        db.append_audit(
            actor_id=user["id"],
            actor_name=user["name"],
            actor_role=user_role(user),
            action="auth.reset_password",
            target_type="user",
            target_id=user["id"],
            detail={"reset_id": record["id"]},
            ip=ip,
        )
    return user


def migrate_auth_data(db, settings):
    """Idempotent startup migration for existing users & invites to WP1/WP2 schema."""
    instant = now().isoformat()
    with db.transaction():
        if not db.get("settings", "legacy_login_started_at"):
            db.put("settings", "legacy_login_started_at", instant)

        users = db.list("users")
        # Identify preferred owner: existing owner > admin_binding > seed_admin > first is_admin
        owner_id = next((u["id"] for u in users if u.get("role") == "owner"), None)
        if owner_id is None:
            binding = db.get("admin_binding", active_admin_code(db, settings))
            if binding and binding.get("used_by"):
                owner_id = binding["used_by"]
        if owner_id is None:
            seeded = db.get("settings", "seed_admin")
            if isinstance(seeded, str) and seeded:
                owner_id = seeded
        if owner_id is None:
            owner_id = next((u["id"] for u in users if u.get("is_admin")), None)

        for user in users:
            changed = False
            if "role" not in user or user["role"] not in ("owner", "admin", "member"):
                if user["id"] == owner_id:
                    user["role"] = "owner"
                elif user.get("is_admin"):
                    user["role"] = "admin"
                else:
                    user["role"] = "member"
                changed = True
            expected_admin = user["role"] in ("owner", "admin")
            if user.get("is_admin") != expected_admin:
                user["is_admin"] = expected_admin
                changed = True
            if "disabled" not in user:
                user["disabled"] = False
                changed = True
            if "username" not in user:
                user["username"] = None
                changed = True
            if "needs_migration" not in user:
                user["needs_migration"] = not bool(user.get("_password_hash") and user.get("username"))
                changed = True
            if "passkeys" not in user:
                user["passkeys"] = []
                changed = True
            if "created_at" not in user:
                user["created_at"] = instant
                changed = True
            if changed:
                db.put("users", user["id"], user)

        for invite in db.list("invites"):
            changed = False
            if "uses" not in invite:
                uses = []
                if invite.get("used_by"):
                    bound = db.get("users", invite["used_by"])
                    uses.append(dict(
                        user_id=invite["used_by"],
                        username=bound.get("username") if bound else None,
                        name=bound.get("name", "") if bound else "",
                        used_at=invite.get("created_at", instant),
                    ))
                invite["uses"] = uses
                changed = True
            if "max_uses" not in invite:
                invite["max_uses"] = 1
                changed = True
            if "created_by" not in invite:
                invite["created_by"] = owner_id
                invite["created_by_name"] = "管理员"
                changed = True
            if "revoked_at" not in invite:
                invite["revoked_at"] = None
                invite["revoked_by"] = None
                invite["revoked_by_name"] = None
                changed = True
            if changed:
                db.put("invites", invite["code"], invite)
