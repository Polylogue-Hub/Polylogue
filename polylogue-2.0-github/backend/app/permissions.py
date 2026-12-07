"""Centralized RBAC permission matrix (Section 5.7.3.1 of the Polylogue 2.0 plan).

All authorization checks across HTTP and WebSocket endpoints MUST flow through
`can(user, action, **context)` or `require_can(user, action, **context)`.
"""

from __future__ import annotations

from typing import Any


ROLES = ("owner", "admin", "member")

# Explicit matrix mapping action -> rule(user, role, context).
# Every single row of section 5.7.3.1 is represented here.


def user_role(user: dict | None) -> str:
    if not user:
        return ""
    role = user.get("role")
    if role in ROLES:
        return role
    return "owner" if user.get("is_admin") else "member"


def _invite_list(user, role, _ctx):
    return role in ("owner", "admin")


def _invite_create(user, role, ctx):
    if role == "owner":
        return True
    if role != "admin":
        return False
    ttl_days = ctx.get("ttl_days")
    max_uses = ctx.get("max_uses")
    # Authorized admins cannot create permanent (None) or unlimited (None) invites,
    # and are capped at ttl_days <= 30 and max_uses <= 10.
    if ttl_days is None or max_uses is None:
        return False
    return 1 <= ttl_days <= 30 and 1 <= max_uses <= 10


def _invite_create_unlimited(user, role, _ctx):
    return role == "owner"


def _invite_revoke(user, role, ctx):
    if role == "owner":
        return True
    if role == "admin":
        invite = ctx.get("invite") or {}
        return invite.get("created_by") == user["id"]
    return False


def _invite_admin_code(user, role, _ctx):
    return role == "owner"


def _user_list_all(user, role, _ctx):
    return role in ("owner", "admin")


def _user_view(user, role, ctx):
    if role in ("owner", "admin"):
        return True
    target_id = ctx.get("target_id")
    teammates = ctx.get("teammates") or set()
    return target_id == user["id"] or target_id in teammates


def _user_reset_password(user, role, ctx):
    target = ctx.get("target") or {}
    target_role = user_role(target)
    if role == "owner":
        return bool(target_role)
    if role == "admin":
        return target_role == "member"
    return False


def _user_disable(user, role, ctx):
    target = ctx.get("target") or {}
    target_role = user_role(target)
    # Guardrail: owner can NEVER be disabled by anyone (including themselves).
    if target_role == "owner":
        return False
    if role == "owner":
        return target_role in ("admin", "member")
    if role == "admin":
        return target_role == "member"
    return False


def _user_delete(user, role, ctx):
    target = ctx.get("target") or {}
    target_role = user_role(target)
    # Guardrail: owner cannot be deleted; only owner can permanently delete non-owners.
    if target_role == "owner":
        return False
    return role == "owner" and target_role in ("admin", "member")


def _user_set_budget(user, role, ctx):
    if role == "owner":
        return True
    if role != "admin":
        return False
    budget = ctx.get("budget")
    per_user_cap = ctx.get("per_user_cap")
    team_budget = ctx.get("team_budget")
    projected_total = ctx.get("projected_total")
    if per_user_cap is not None:
        if budget is None or budget > per_user_cap:
            return False
    if team_budget is not None:
        if budget is None:
            return False
        if projected_total is not None and projected_total > team_budget:
            return False
    return True


def _budget_view_team_limits(user, role, _ctx):
    return role in ("owner", "admin")


def _budget_set_team_limits(user, role, _ctx):
    return role == "owner"


def _admin_grant_revoke(user, role, ctx):
    if role != "owner":
        return False
    target = ctx.get("target")
    if target is not None and user_role(target) == "owner":
        return False
    return True


def _admin_manage(user, role, ctx):
    target = ctx.get("target") or {}
    return role == "owner" and user_role(target) == "admin"


def _owner_transfer(user, role, ctx):
    if role != "owner":
        return False
    target = ctx.get("target")
    if target is not None:
        return target.get("id") != user["id"] and not target.get("disabled")
    return True


def _approval_decide(user, role, ctx):
    uid = user["id"]
    room = ctx.get("room") or {}
    approval = ctx.get("approval") or {}
    # Agent owner or room owner can always decide their own requests
    if uid == room.get("owner_id") or uid == approval.get("owner_id"):
        return True
    # Owner can decide in ALL rooms
    if role == "owner":
        return True
    # Authorized admin can decide ONLY in rooms they belong to
    if role == "admin":
        return uid in (room.get("member_ids") or ())
    return False


def _settings_view_global(user, role, _ctx):
    return role in ("owner", "admin")


def _settings_update_global(user, role, _ctx):
    return role == "owner"


def _audit_view_all(user, role, _ctx):
    return role in ("owner", "admin")


def _audit_view_own(user, role, _ctx):
    return role in ROLES


def _audit_export(user, role, _ctx):
    return role == "owner"


def _audit_delete(user, role, _ctx):
    # Nobody can ever delete audit logs.
    return False


def _room_delete(user, role, ctx):
    room = ctx.get("room") or {}
    if room.get("owner_id") == user["id"]:
        return True
    return role == "owner"


def _self_manage(user, role, ctx):
    if role not in ROLES:
        return False
    owner_id = ctx.get("owner_id")
    if owner_id is not None:
        return owner_id == user["id"]
    return True


def _runner_manage(user, role, ctx):
    runner = ctx.get("runner") or {}
    return runner.get("owner_id") == user["id"]


def _run_view(user, role, ctx):
    return user["id"] in (ctx.get("room") or {}).get("member_ids", ())


def _run_create(user, role, ctx):
    return (_run_view(user, role, ctx) and _runner_manage(user, role, ctx)
            and not ctx["runner"].get("revoked_at"))


def _run_cancel(user, role, ctx):
    return _run_view(user, role, ctx) and user["id"] in {
        ctx["room"].get("owner_id"), (ctx.get("agent_run") or {}).get("created_by")}


PERMISSION_TABLE = {
    "runner.manage": _runner_manage,
    "agent_run.create": _run_create,
    "agent_run.view": _run_view,
    "agent_run.cancel": _run_cancel,
    # Invites
    "invite.list": _invite_list,
    "invite.create": _invite_create,
    "invite.create_unlimited": _invite_create_unlimited,
    "invite.revoke": _invite_revoke,
    "invite.admin_code": _invite_admin_code,
    # Members
    "user.list_all": _user_list_all,
    "user.view": _user_view,
    "user.reset_password": _user_reset_password,
    "user.disable": _user_disable,
    "user.delete": _user_delete,
    "user.set_budget": _user_set_budget,
    "budget.view_team_limits": _budget_view_team_limits,
    "budget.set_team_limits": _budget_set_team_limits,
    # Admins
    "admin.grant_revoke": _admin_grant_revoke,
    "admin.manage": _admin_manage,
    "owner.transfer": _owner_transfer,
    # Approvals
    "approval.decide": _approval_decide,
    # System & Audit
    "settings.view_global": _settings_view_global,
    "settings.update_global": _settings_update_global,
    "audit.view_all": _audit_view_all,
    "audit.view_own": _audit_view_own,
    "audit.export": _audit_export,
    "audit.delete": _audit_delete,
    "room.delete": _room_delete,
    "self.manage": _self_manage,
}


def can(user: dict | None, action: str, **context: Any) -> bool:
    """Evaluate permission for `user` performing `action` with optional `context`."""
    if not user or user.get("disabled"):
        return False
    role = user_role(user)
    if role not in ROLES:
        return False
    checker = PERMISSION_TABLE.get(action)
    if checker is None:
        return False
    return bool(checker(user, role, context))


def require_can(user: dict | None, action: str, message: str = "没有执行该操作的权限", **context: Any):
    from .auth import ApiError

    if not can(user, action, **context):
        raise ApiError(403, "forbidden", message)
