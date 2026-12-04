import secrets
from datetime import datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, Request, Response
from pydantic import BaseModel, StringConstraints

from .auth import ApiError, current_user, session_hash
from .db import new_id, now


links = APIRouter(prefix="/api")
ACTIVE = {"queued", "claimed"}
ONLINE = timedelta(seconds=20)
LINK_TTL = timedelta(hours=24)
JOB_TTL = timedelta(minutes=10)


class Pair(BaseModel):
    peer_id: Annotated[str, StringConstraints(min_length=1, max_length=80)]
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]


class Task(BaseModel):
    agent_id: Annotated[str, StringConstraints(min_length=1, max_length=80)]
    prompt: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]


class Finish(BaseModel):
    status: Literal["completed", "rejected", "failed"]
    result: Annotated[str, StringConstraints(max_length=30000)]


def room_users(db, room_id):
    room = db.get("wb_rooms", room_id)
    if not room:
        return {}
    return {uid: user["name"] for uid in room["member_ids"] if (user := db.get("users", uid))
            and not user.get("disabled") and not user.get("needs_migration")}


def require_seat(db, room_id, user):
    users = room_users(db, room_id)
    if user["id"] not in users:
        raise ApiError(403, "forbidden", "只有房间里的人类成员可以使用联通")
    return users


def expired(record, field, age):
    return datetime.fromisoformat(record[field]) + age <= now()


def active_link(db, link):
    if link is None or expired(link, "created_at", LINK_TTL):
        return False
    users = room_users(db, link["room_id"])
    return link["owner_id"] in users and link["peer_id"] in users


def authenticate_node(db, token):
    if not token or len(token) > 160:
        raise ApiError(401, "node_token", "节点凭据无效或已过期")
    agent_id, sep, _ = token.partition(".")
    link = db.get("links", agent_id)
    if not sep or not active_link(db, link) or not secrets.compare_digest(
        link["token_hash"], session_hash(token)
    ):
        raise ApiError(401, "node_token", "节点凭据无效或已过期")
    return link


def set_status(db, job, status, result=""):
    job.update(status=status, result=result, updated_at=now().isoformat())
    db.put("link_jobs", job["id"], job)


def tasks(db, room_id):
    return db.link_records("link_jobs", room_id)


def expire_tasks(db, room_id):
    for job in tasks(db, room_id):
        if job["status"] in ACTIVE and (
            expired(job, "created_at", JOB_TTL)
            or not active_link(db, db.get("links", job["agent_id"]))
        ):
            set_status(db, job, "cancelled", "节点配对或任务已过期")


def revoke(db, room_id, owner_id, agent_id=None):
    for link in db.link_records("links", room_id):
        if (link["owner_id"] == owner_id
                and (agent_id is None or link["id"] == agent_id)):
            db.delete("links", link["id"])
    for job in tasks(db, room_id):
        if (job["owner_id"] == owner_id and job["status"] in ACTIVE
                and (agent_id is None or job["agent_id"] == agent_id)):
            set_status(db, job, "cancelled", "节点主人已断开")


def purge_room_links(db, room_id, *, member=None):
    revoked = set()
    for link in db.link_records("links", room_id):
        if member is None or member in (link["owner_id"], link["peer_id"]):
            db.delete("links", link["id"])
            revoked.add(link["id"])
    for job in tasks(db, room_id):
        if member is None:
            db.delete("link_jobs", job["id"])
        elif job["agent_id"] in revoked and job["status"] in ACTIVE:
            set_status(db, job, "cancelled", "节点成员已移出")


@links.get("/rooms/{room_id}/links")
async def room_links(room_id: str, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    require_seat(db, room_id, user)
    user_id = user["id"]
    with db.transaction():
        expire_tasks(db, room_id)
    agents = []
    for link in db.link_records("links", room_id):
        if user_id not in (link["owner_id"], link["peer_id"]):
            continue
        if active_link(db, link):
            agent = {key: link[key] for key in ("id", "owner_id", "owner_name", "peer_id", "name")}
            agent["online"] = bool(link["seen_at"] and not expired(link, "seen_at", ONLINE))
            agents.append(agent)
    visible = [job for job in tasks(db, room_id) if user_id in (job["sender_id"], job["owner_id"])]
    return dict(agents=agents, jobs=list(reversed(visible[-30:])))


@links.post("/rooms/{room_id}/links")
async def pair(room_id: str, data: Pair, request: Request, response: Response, user=Depends(current_user)):
    db = request.app.state.db
    users = require_seat(db, room_id, user)
    if data.peer_id not in users:
        raise ApiError(400, "invalid_peer", "请选择房间成员")
    agent_id = new_id("link")
    token = f"{agent_id}.{secrets.token_urlsafe(32)}"
    with db.transaction():
        db.put("links", agent_id, dict(id=agent_id, room_id=room_id, owner_id=user["id"],
               owner_name=user["name"], peer_id=data.peer_id, name=data.name,
               token_hash=session_hash(token), created_at=now().isoformat(), seen_at=None))
    response.headers["Cache-Control"] = "no-store"
    return dict(token=token)


@links.delete("/rooms/{room_id}/links", status_code=204)
async def disconnect(room_id: str, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    require_seat(db, room_id, user)
    with db.transaction():
        revoke(db, room_id, user["id"])
    return Response(status_code=204)


@links.delete("/rooms/{room_id}/links/{agent_id}", status_code=204)
async def disconnect_agent(room_id: str, agent_id: str, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    require_seat(db, room_id, user)
    link = db.get("links", agent_id)
    if link is None or link["room_id"] != room_id or link["owner_id"] != user["id"]:
        raise ApiError(404, "link_not_found", "该节点不存在")
    with db.transaction():
        revoke(db, room_id, user["id"], agent_id)
    return Response(status_code=204)


@links.post("/rooms/{room_id}/links/jobs", status_code=201)
async def queue_task(room_id: str, data: Task, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    require_seat(db, room_id, user)
    room = db.get("wb_rooms", room_id)
    if room and room.get("phase") == "lobby":
        raise ApiError(409, "lobby", "请等待房主开始协作")
    link = db.get("links", data.agent_id)
    if (not active_link(db, link) or user["id"] not in (link["peer_id"], link["owner_id"])
            or link["room_id"] != room_id):
        raise ApiError(404, "link_not_found", "节点未与你配对")
    if not link["seen_at"] or expired(link, "seen_at", ONLINE):
        raise ApiError(409, "link_offline", "节点离线")
    with db.transaction():
        expire_tasks(db, room_id)
        if any(job["agent_id"] == link["id"] and job["status"] in ACTIVE for job in tasks(db, room_id)):
            raise ApiError(409, "link_busy", "节点已有未完成任务")
        instant = now().isoformat()
        job = dict(id=new_id("jt"), room_id=room_id, agent_id=link["id"], agent_name=link["name"],
                   sender_id=user["id"], sender_name=user["name"], owner_id=link["owner_id"],
                   prompt=data.prompt, status="queued", result="", created_at=instant, updated_at=instant)
        db.put("link_jobs", job["id"], job)
    return job


@links.post("/links/poll")
async def poll(request: Request, private_verify_ready: bool = False, x_polylogue_node: Annotated[str | None, Header()] = None):
    from .private_verify import claim_private_verify_for_node

    db = request.app.state.db
    link = authenticate_node(db, x_polylogue_node)
    with db.transaction():
        expire_tasks(db, link["room_id"])
        link["seen_at"] = now().isoformat()
        link["private_verify_ready"] = private_verify_ready
        db.put("links", link["id"], link)
        for job in tasks(db, link["room_id"]):
            if job["agent_id"] == link["id"] and job["status"] == "queued":
                set_status(db, job, "claimed")
                return dict(job=job, verify_job=None)
        verify_job = claim_private_verify_for_node(db, link) if private_verify_ready else None
        if verify_job is not None:
            return dict(job=None, verify_job=verify_job)
    return dict(job=None, verify_job=None)


@links.post("/links/jobs/{job_id}/finish")
async def finish(job_id: str, data: Finish, request: Request,
                 x_polylogue_node: Annotated[str | None, Header()] = None):
    db = request.app.state.db
    link = authenticate_node(db, x_polylogue_node)
    with db.transaction():
        job = db.get("link_jobs", job_id)
        if job is None or job["agent_id"] != link["id"]:
            raise ApiError(404, "job_not_found", "任务不存在")
        if job["status"] == data.status and job["result"] == data.result:
            return job
        if job["status"] != "claimed" or expired(job, "created_at", JOB_TTL):
            raise ApiError(409, "job_closed", "任务已经结束或超时")
        set_status(db, job, data.status, data.result)
    return job


@links.post("/links/jobs/{job_id}/check", status_code=204)
async def check(job_id: str, request: Request,
                x_polylogue_node: Annotated[str | None, Header()] = None):
    db = request.app.state.db
    link = authenticate_node(db, x_polylogue_node)
    job = db.get("link_jobs", job_id)
    if job is None or job["agent_id"] != link["id"]:
        raise ApiError(404, "job_not_found", "任务不存在")
    if job["status"] != "claimed" or expired(job, "created_at", JOB_TTL):
        raise ApiError(409, "job_closed", "任务已经结束或超时")
    return Response(status_code=204)
