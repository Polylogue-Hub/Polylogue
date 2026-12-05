"""WP5: Delegated one-shot private verification capability (Innovation C).

- Only operation supported is `verify`.
- Private test cases never leave B's device; only `{case_id, passed, sanitized_summary, commit_sha}` returns.
- Reuses `links.py` node pairing & authentication (`X-Polylogue-Node`).
- Handles offline owner (`waiting_for_owner_online`), expiry, revocation, candidate SHA changes,
  and rejects late results from overwriting newer-commit results.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, Request
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from .auth import ApiError, current_user
from .db import new_id, now
from .links import ONLINE, active_link, authenticate_node, expired as link_expired
from .permissions import user_role
from .workbench_state import stamp


private_verify = APIRouter(prefix="/api")

PENDING_STATES = {"pending_approval", "waiting_for_owner_online", "queued", "claimed"}


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PrivateVerifyRequest(_Strict):
    op: Literal["verify"] = "verify"
    owner_id: Annotated[str, StringConstraints(min_length=1, max_length=100)]
    candidate_sha: Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^[0-9a-fA-F]{7,64}$")]
    test_suite_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    budget_limit_cny: Annotated[float, Field(ge=0, le=100_000)] = 10.0
    ttl_minutes: Annotated[int, Field(ge=1, le=1440)] = 60
    worktree_id: Annotated[str, StringConstraints(min_length=1, max_length=100)] | None = None
    link_id: Annotated[str, StringConstraints(min_length=1, max_length=100)] | None = None


class PrivateVerifyDecide(_Strict):
    decision: Literal["approve", "reject"]
    link_id: Annotated[str, StringConstraints(min_length=1, max_length=100)] | None = None
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)] | None = None


class PrivateVerifyResult(_Strict):
    # Strictly limited output fields per WP5 security requirement.
    case_id: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    passed: bool
    sanitized_summary: Annotated[str, StringConstraints(max_length=2000)]
    commit_sha: Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^[0-9a-fA-F]{7,64}$")]


def _is_expired(rec: dict) -> bool:
    exp = rec.get("expires_at")
    return bool(exp and datetime.fromisoformat(exp) <= now())


def expire_private_verifications(db, room_id: str):
    """Transition any overdue pending/queued/waiting/claimed private verifications to expired."""
    for rec in db.room_records("wb_private_verifications", room_id):
        if rec["status"] in PENDING_STATES and _is_expired(rec):
            rec.update(status="expired", updated_at=stamp())
            db.put("wb_private_verifications", rec["id"], rec)


def _find_owner_online_link(db, room_id: str, owner_id: str, preferred_link_id: str | None = None) -> dict | None:
    for link in db.link_records("links", room_id):
        if link["owner_id"] != owner_id:
            continue
        if preferred_link_id and link["id"] != preferred_link_id:
            continue
        if not link.get("private_verify_ready") or not active_link(db, link):
            continue
        if link.get("seen_at") and not link_expired(link, "seen_at", ONLINE):
            return link
    return None


def claim_private_verify_for_node(db, link: dict) -> dict | None:
    """Called by `links.py` `/api/links/poll` to dispatch approved verify jobs to B's node."""
    room_id = link["room_id"]
    expire_private_verifications(db, room_id)
    for rec in db.room_records("wb_private_verifications", room_id):
        if rec["owner_id"] != link["owner_id"]:
            continue
        if rec["status"] not in {"queued", "waiting_for_owner_online"}:
            continue
        if rec.get("link_id") and rec["link_id"] != link["id"]:
            continue
        if _is_expired(rec):
            rec.update(status="expired", updated_at=stamp())
            db.put("wb_private_verifications", rec["id"], rec)
            continue
        rec.update(status="claimed", link_id=link["id"], claimed_at=stamp(), updated_at=stamp())
        db.put("wb_private_verifications", rec["id"], rec)
        return dict(
            id=rec["id"],
            op="verify",
            session_id=rec["session_id"],
            worktree_id=rec.get("worktree_id"),
            requester_id=rec["requester_id"],
            requester_name=rec["requester_name"],
            candidate_sha=rec["candidate_sha"],
            test_suite_name=rec["test_suite_name"],
            budget_limit_cny=rec["budget_limit_cny"],
            expires_at=rec["expires_at"],
        )
    return None


def _has_newer_verification(db, rec: dict) -> bool:
    """Return True if a newer verification exists for the same room/worktree/suite with a different SHA."""
    for other in db.room_records("wb_private_verifications", rec["session_id"]):
        if other["id"] == rec["id"]:
            continue
        if other.get("worktree_id") != rec.get("worktree_id"):
            continue
        if other.get("test_suite_name") != rec.get("test_suite_name"):
            continue
        if other.get("candidate_sha") == rec.get("candidate_sha"):
            continue
        if other["created_at"] > rec["created_at"] and other["status"] not in {"rejected", "revoked", "expired"}:
            return True
    return False


@private_verify.post("/sessions/{rid}/private-verifications", status_code=201)
async def request_private_verification(rid: str, data: PrivateVerifyRequest, request: Request, user=Depends(current_user)):
    wb = request.app.state.workbench
    db = wb.db
    room = wb.room(rid, user["id"])
    if data.owner_id not in room["member_ids"]:
        raise ApiError(400, "invalid_owner", "验收用例主人必须是该房间成员")
    if data.worktree_id:
        wt = db.get("wb_worktrees", data.worktree_id)
        if not wt or wt["session_id"] != rid:
            raise ApiError(404, "worktree_not_found", "Worktree 不存在")
    if data.link_id:
        link = db.get("links", data.link_id)
        if not link or link["room_id"] != rid or link["owner_id"] != data.owner_id:
            raise ApiError(404, "link_not_found", "指定的节点不属于该用例主人")

    owner = db.get("users", data.owner_id)
    instant = now()
    rec = dict(
        id=new_id("pv"),
        op="verify",
        session_id=rid,
        worktree_id=data.worktree_id,
        requester_id=user["id"],
        requester_name=user["name"],
        owner_id=data.owner_id,
        owner_name=owner["name"] if owner else "成员",
        link_id=data.link_id,
        candidate_sha=data.candidate_sha,
        test_suite_name=data.test_suite_name,
        budget_limit_cny=data.budget_limit_cny,
        status="pending_approval",
        result=None,
        stale_ignored=False,
        decision_note=None,
        created_at=instant.isoformat(),
        expires_at=(instant + timedelta(minutes=data.ttl_minutes)).isoformat(),
        approved_at=None,
        claimed_at=None,
        completed_at=None,
        revoked_at=None,
        updated_at=instant.isoformat(),
    )
    with db.transaction():
        db.put("wb_private_verifications", rec["id"], rec)
        db.append_audit(
            actor_id=user["id"],
            actor_name=user["name"],
            actor_role=user_role(user),
            action="private_verify.request",
            target_type="private_verification",
            target_id=rec["id"],
            detail={
                "owner_id": data.owner_id,
                "candidate_sha": data.candidate_sha,
                "test_suite_name": data.test_suite_name,
                "budget_limit_cny": data.budget_limit_cny,
            },
        )
    wb.notify_user(data.owner_id, {"type": "private_verify_requested", "verification": rec})
    wb.send(rid, {"type": "private_verify_updated", "verification": rec})
    return rec


@private_verify.get("/sessions/{rid}/private-verifications")
async def list_private_verifications(rid: str, request: Request, user=Depends(current_user)):
    wb = request.app.state.workbench
    wb.room(rid, user["id"])
    with wb.db.transaction():
        expire_private_verifications(wb.db, rid)
    return list(reversed(wb.db.room_records("wb_private_verifications", rid)))


@private_verify.post("/sessions/{rid}/private-verifications/{vid}/decide")
async def decide_private_verification(rid: str, vid: str, data: PrivateVerifyDecide, request: Request, user=Depends(current_user)):
    wb = request.app.state.workbench
    db = wb.db
    wb.room(rid, user["id"])
    with db.transaction():
        expire_private_verifications(db, rid)
        rec = db.get("wb_private_verifications", vid)
        if not rec or rec["session_id"] != rid:
            raise ApiError(404, "verify_not_found", "验收申请不存在")
        if rec["owner_id"] != user["id"]:
            raise ApiError(403, "forbidden", "只有验收用例主人可以审批该验收申请")
        if rec["status"] == "expired":
            raise ApiError(409, "verify_expired", "验收申请已超过有效期")
        if rec["status"] != "pending_approval":
            raise ApiError(409, "verify_closed", "该验收申请已处理或已撤销")

        instant = stamp()
        if data.decision == "reject":
            rec.update(status="rejected", decision_note=data.note, updated_at=instant)
        else:
            preferred = data.link_id or rec.get("link_id")
            if preferred:
                link = db.get("links", preferred)
                if not link or link["room_id"] != rid or link["owner_id"] != user["id"]:
                    raise ApiError(404, "link_not_found", "指定的节点不属于你")
                rec["link_id"] = preferred
            online_link = _find_owner_online_link(db, rid, user["id"], rec.get("link_id"))
            if online_link:
                rec.update(
                    status="queued",
                    link_id=online_link["id"],
                    approved_at=instant,
                    decision_note=data.note,
                    updated_at=instant,
                )
            else:
                rec.update(
                    status="waiting_for_owner_online",
                    approved_at=instant,
                    decision_note=data.note,
                    updated_at=instant,
                )
        db.put("wb_private_verifications", vid, rec)
        db.append_audit(
            actor_id=user["id"],
            actor_name=user["name"],
            actor_role=user_role(user),
            action=f"private_verify.{data.decision}",
            target_type="private_verification",
            target_id=vid,
            detail={"candidate_sha": rec["candidate_sha"], "status": rec["status"]},
        )
    wb.send(rid, {"type": "private_verify_updated", "verification": rec})
    wb.notify_user(rec["requester_id"], {"type": "private_verify_updated", "verification": rec})
    return rec


@private_verify.post("/sessions/{rid}/private-verifications/{vid}/revoke")
async def revoke_private_verification(rid: str, vid: str, request: Request, user=Depends(current_user)):
    wb = request.app.state.workbench
    db = wb.db
    wb.room(rid, user["id"])
    with db.transaction():
        rec = db.get("wb_private_verifications", vid)
        if not rec or rec["session_id"] != rid:
            raise ApiError(404, "verify_not_found", "验收申请不存在")
        if rec["owner_id"] != user["id"]:
            raise ApiError(403, "forbidden", "只有验收用例主人可以撤销授权")
        if rec["status"] in {"completed", "rejected", "expired"}:
            raise ApiError(409, "verify_closed", "该验收申请已结束，无法撤销")
        instant = stamp()
        rec.update(status="revoked", revoked_at=instant, updated_at=instant)
        db.put("wb_private_verifications", vid, rec)
        db.append_audit(
            actor_id=user["id"],
            actor_name=user["name"],
            actor_role=user_role(user),
            action="private_verify.revoke",
            target_type="private_verification",
            target_id=vid,
            detail={"candidate_sha": rec["candidate_sha"]},
        )
    wb.send(rid, {"type": "private_verify_updated", "verification": rec})
    return rec


@private_verify.post("/links/verify/{vid}/finish")
async def finish_private_verification(
    vid: str,
    data: PrivateVerifyResult,
    request: Request,
    x_polylogue_node: Annotated[str | None, Header()] = None,
):
    wb = request.app.state.workbench
    db = wb.db
    link = authenticate_node(db, x_polylogue_node)
    with db.transaction():
        rec = db.get("wb_private_verifications", vid)
        if not rec or rec["session_id"] != link["room_id"] or rec["owner_id"] != link["owner_id"]:
            raise ApiError(404, "verify_not_found", "验收任务不存在")
        if rec["status"] == "revoked":
            raise ApiError(409, "verify_revoked", "验收授权已被主人撤销")
        if _is_expired(rec) or rec["status"] == "expired":
            rec.update(status="expired", updated_at=stamp())
            db.put("wb_private_verifications", vid, rec)
            raise ApiError(409, "verify_expired", "验收授权已过期")
        if rec["status"] != "claimed":
            raise ApiError(409, "verify_not_claimed", "验收任务当前不处于执行中")
        if rec["link_id"] != link["id"] or data.case_id != rec["test_suite_name"]:
            raise ApiError(409, "claim_mismatch", "节点或用例与授权不符")
        if data.commit_sha != rec["candidate_sha"]:
            raise ApiError(409, "commit_mismatch", "返回结果的提交编号与授权候选提交不一致，需重新申请")

        # Sanitized result: strictly limited to the 4 allowed fields.
        sanitized = dict(
            case_id=data.case_id,
            passed=bool(data.passed),
            sanitized_summary=data.sanitized_summary,
            commit_sha=data.commit_sha,
        )
        instant = stamp()
        is_stale = _has_newer_verification(db, rec)
        if not is_stale and rec.get("worktree_id"):
            wt = db.get("wb_worktrees", rec["worktree_id"])
            current = (wt.get("tested_sha") or wt.get("last_head_sha")) if wt else None
            if current and current != rec["candidate_sha"]:
                is_stale = True

        if is_stale:
            rec.update(
                status="stale_ignored",
                stale_ignored=True,
                result=sanitized,
                completed_at=instant,
                updated_at=instant,
            )
        else:
            rec.update(
                status="completed",
                stale_ignored=False,
                result=sanitized,
                completed_at=instant,
                updated_at=instant,
            )
            if rec.get("worktree_id"):
                wt = db.get("wb_worktrees", rec["worktree_id"])
                if wt and wt["session_id"] == rec["session_id"]:
                    wt["private_verification"] = dict(
                        verification_id=vid,
                        test_suite_name=rec["test_suite_name"],
                        **sanitized,
                        completed_at=instant,
                    )
                    wt["updated_at"] = instant
                    db.put("wb_worktrees", wt["id"], wt)
        db.put("wb_private_verifications", vid, rec)

    wb.send(rec["session_id"], {"type": "private_verify_completed", "verification": rec})
    return rec
