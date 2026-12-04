"""WP6: Stale review conclusions (Innovation D).

Records reviewer conclusions tied to a `verified_sha`, dependent files (exact or glob),
and dependent OpenAPI refs. When a new verification run or commit arrives, computes
affected conclusions via `git diff --name-only verified_sha..new_head` and OpenAPI intent
matching, marks them `needs_review`, and notifies their responsible reviewers.
"""

from __future__ import annotations

from fnmatch import fnmatch
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from .auth import ApiError, current_user
from .db import new_id
from .intent_contract import normalize_intent_list, refs_conflict
from .merge_verify import changed_files_between, try_revision
from .workbench_state import stamp


reviews_router = APIRouter(prefix="/api")


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ReviewConclusionCreate(_Strict):
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    verified_sha: Annotated[str, StringConstraints(strip_whitespace=True, min_length=4, max_length=64)]
    depends_files: list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]] = Field(
        default_factory=list, max_length=50
    )
    depends_apis: list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]] = Field(
        default_factory=list, max_length=50
    )
    test_case_id: Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)] | None = None
    worktree_id: Annotated[str, StringConstraints(min_length=1, max_length=100)] | None = None
    owner_id: Annotated[str, StringConstraints(min_length=1, max_length=100)] | None = None


class ReviewReconfirm(_Strict):
    verified_sha: Annotated[str, StringConstraints(strip_whitespace=True, min_length=4, max_length=64)]
    test_case_id: Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)] | None = None
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)] | None = None


class CheckStaleInput(_Strict):
    new_sha: Annotated[str, StringConstraints(strip_whitespace=True, min_length=4, max_length=64)]
    changed_files: list[str] = Field(default_factory=list, max_length=500)
    changed_apis: list[str] = Field(default_factory=list, max_length=100)


def _file_matches(pattern: str, filepath: str) -> bool:
    p = pattern.strip().removeprefix("./")
    f = filepath.strip().removeprefix("./")
    if p == f:
        return True
    if p.endswith("/") and f.startswith(p):
        return True
    return fnmatch(f, p)


def evaluate_stale_conclusions(
    wb,
    room: dict,
    *,
    new_sha: str,
    repo: Path | None = None,
    changed_files: list[str] | None = None,
    changed_apis: list[str] | None = None,
) -> list[dict]:
    """Check all `valid` conclusions in `room` against `new_sha` and mark affected ones `needs_review`."""
    rid = room["id"]
    extra_files = [f.strip() for f in (changed_files or []) if f and f.strip()]
    apis = normalize_intent_list(changed_apis) if changed_apis else []
    marked: list[dict] = []
    instant = stamp()

    conclusions = wb.db.room_records("wb_review_conclusions", rid)
    for item in conclusions:
        if item["status"] != "valid":
            continue
        if item["verified_sha"] == new_sha and not extra_files and not apis:
            continue

        git_files: list[str] = []
        if repo is not None and Path(repo).exists():
            if try_revision(repo, item["verified_sha"]) and try_revision(repo, new_sha):
                git_files = changed_files_between(repo, item["verified_sha"], new_sha)
        all_changed_files = list(dict.fromkeys([*git_files, *extra_files]))

        hit_files = [
            f for f in all_changed_files
            if any(_file_matches(dep, f) for dep in (item.get("depends_files") or []))
        ]
        hit_apis = [
            {"change": ch, "depends": dep}
            for ch in apis
            for dep in (item.get("depends_apis") or [])
            if refs_conflict(ch, dep)
        ]

        if not hit_files and not hit_apis:
            continue

        reason = dict(
            from_sha=item["verified_sha"],
            to_sha=new_sha,
            diff_range=f"{item['verified_sha']}..{new_sha}",
            changed_files=hit_files,
            matched_apis=hit_apis,
            detected_at=instant,
        )
        item["status"] = "needs_review"
        item.setdefault("stale_reasons", []).append(reason)
        item["updated_at"] = instant
        with wb.db.transaction():
            wb.db.put("wb_review_conclusions", item["id"], item)
        marked.append(item)
        wb.notify_user(item["owner_id"], {
            "type": "review_stale",
            "session_id": rid,
            "conclusion": item,
            "reason": reason,
        })

    if marked:
        wb.send(rid, {"type": "reviews_updated", "stale_ids": [c["id"] for c in marked], "conclusions": marked})
    return marked


@reviews_router.get("/sessions/{rid}/reviews")
async def list_reviews(rid: str, status: str | None = None, request: Request = None, user=Depends(current_user)):
    wb = request.app.state.workbench
    wb.room(rid, user["id"])
    rows = list(reversed(wb.db.room_records("wb_review_conclusions", rid)))
    if status in {"valid", "needs_review"}:
        rows = [r for r in rows if r["status"] == status]
    return rows


@reviews_router.post("/sessions/{rid}/reviews", status_code=201)
async def create_review_conclusion(rid: str, data: ReviewConclusionCreate, request: Request, user=Depends(current_user)):
    wb = request.app.state.workbench
    room = wb.room(rid, user["id"])
    owner_id = data.owner_id or user["id"]
    if owner_id not in room["member_ids"]:
        raise ApiError(400, "invalid_owner", "审阅结论负责人必须是房间成员")
    owner = wb.db.get("users", owner_id)
    apis = normalize_intent_list(data.depends_apis)
    instant = stamp()
    item = dict(
        id=new_id("rc"),
        session_id=rid,
        worktree_id=data.worktree_id,
        owner_id=owner_id,
        owner_name=owner["name"] if owner else user["name"],
        text=data.text,
        depends_files=list(dict.fromkeys(data.depends_files)),
        depends_apis=apis,
        test_case_id=data.test_case_id,
        verified_sha=data.verified_sha,
        status="valid",
        stale_reasons=[],
        created_by=user["id"],
        created_at=instant,
        updated_at=instant,
        reconfirmed_at=None,
    )
    wb.write("wb_review_conclusions", item)
    wb.send(rid, {"type": "review_conclusion", "conclusion": item})
    return item


@reviews_router.post("/sessions/{rid}/reviews/{cid}/reconfirm")
async def reconfirm_review_conclusion(rid: str, cid: str, data: ReviewReconfirm, request: Request, user=Depends(current_user)):
    wb = request.app.state.workbench
    room = wb.room(rid, user["id"])
    item = wb.db.get("wb_review_conclusions", cid)
    if not item or item["session_id"] != rid:
        raise ApiError(404, "review_not_found", "审阅结论不存在")
    if user["id"] not in {item["owner_id"], room["owner_id"]}:
        raise ApiError(403, "forbidden", "只有该结论负责人或房主可以重新确认")
    instant = stamp()
    item.update(
        status="valid",
        verified_sha=data.verified_sha,
        test_case_id=data.test_case_id if data.test_case_id is not None else item.get("test_case_id"),
        reconfirm_note=data.note,
        reconfirmed_at=instant,
        updated_at=instant,
    )
    wb.write("wb_review_conclusions", item)
    wb.send(rid, {"type": "review_conclusion", "conclusion": item})
    return item


@reviews_router.post("/sessions/{rid}/reviews/check-stale")
async def check_stale_reviews(rid: str, data: CheckStaleInput, request: Request, user=Depends(current_user)):
    wb = request.app.state.workbench
    room = wb.room(rid, user["id"])
    mirror_raw = room.get("mirror_repo_path")
    mirror = Path(mirror_raw) if mirror_raw and Path(mirror_raw).exists() else None
    marked = evaluate_stale_conclusions(
        wb,
        room,
        new_sha=data.new_sha,
        repo=mirror,
        changed_files=data.changed_files,
        changed_apis=data.changed_apis,
    )
    return {"marked_count": len(marked), "marked": marked}
