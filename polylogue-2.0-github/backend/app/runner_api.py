import asyncio
import logging
import secrets

from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.routing import APIRoute

from . import runner_models as m, runner_service as s
from .auth import ApiError, current_user, session_hash
from .db import new_id, now
from .permissions import require_can, user_role
from .workbench_memory import TOOL_CATALOG, call_memory_tool, memory_changed
from .workbench_state import public


logger = logging.getLogger(__name__)


class LimitedRoute(APIRoute):
    def get_route_handler(self):
        dispatch = super().get_route_handler()

        async def handle(request):
            if request.method == "POST":
                chunks = bytearray()
                async for chunk in request.stream():
                    if len(chunks) + len(chunk) > 200000:
                        raise ApiError(413, "body_limit", "Runner request exceeds 200 KB")
                    chunks.extend(chunk)
                request._body = bytes(chunks)
            return await dispatch(request)
        return handle


runner_router = APIRouter(prefix="/api", route_class=LimitedRoute)
DEVICE = "/runner/v1"
LIMITS = dict(claim_wait_s=20, heartbeat_s=5, lease_ttl_s=s.TTL, max_events_per_batch=100, max_body_bytes=200000)
# A Runner sends the optional v1 additions only after it sees the matching feature here.
FEATURES = ["publish", "tools", "model", "steer"]


class RunnerHub:
    def __init__(self):
        self.waiters = {}

    def wake(self, runner_id):
        signal = self.waiters.pop(runner_id, None)
        if signal:
            signal.set()


def publish(request, notices):
    for rid, notice in notices:
        request.app.state.workbench.send(rid, notice)


async def recycle(state):
    while True:
        try:
            notices = s.reap(state.db, now())
        except Exception:
            logger.exception("Runner lease recovery failed; retrying on the next sweep")
        else:
            for rid, notice in notices:
                try:
                    state.workbench.send(rid, notice)
                except Exception:
                    logger.exception("Could not broadcast recovered Runner lease")
        await asyncio.sleep(5)


def authenticate(db, request):
    token = request.headers.get("X-Polylogue-Runner", "")
    ident, _, secret = token.partition(".")
    runner = db.get(s.RUNNERS, ident) if secret else None
    if runner and not runner["revoked_at"] and secrets.compare_digest(runner["_token_hash"], session_hash(token)):
        owner = db.get("users", runner["owner_id"])
        if owner and not owner.get("disabled"):
            return runner
    raise ApiError(401, "runner_token", "Invalid device credentials")


def touch(db, runner, instant):
    runner["last_seen_at"] = instant.isoformat()
    db.put(s.RUNNERS, runner["id"], runner)


@runner_router.post(DEVICE + "/hello")
async def hello(data: m.Hello, request: Request):
    db, instant, notices = request.app.state.db, now(), []
    with db.transaction():
        runner = authenticate(db, request)
        if data.protocol != 1:
            raise ApiError(409, "protocol_unsupported", "Expected protocol 1")
        runner.update(data.model_dump(exclude={"active_agent_run_ids"}))
        touch(db, runner, instant)
        for run in db.list(s.RUNS):
            if (run["runner_id"] == runner["id"] and run["status"] in s.LEASED and
                    run["id"] not in data.active_agent_run_ids):
                s.fail(db, run, "runner_lost", instant, notices)
    publish(request, notices)
    return dict(runner={k: runner[k] for k in ("id", "name", "owner_id")}, protocol=1,
                server_time=instant.isoformat(), limits=LIMITS, features=FEATURES)


@runner_router.post(DEVICE + "/claim")
async def claim(data: m.Claim, request: Request):
    state = request.app.state
    deadline = asyncio.get_running_loop().time() + data.wait_s
    while True:
        notices = []
        with state.db.transaction():
            runner = authenticate(state.db, request)
            instant = now()
            touch(state.db, runner, instant)
            result = s.claim(state.db, runner, instant, notices)
        publish(request, notices)
        remaining = deadline - asyncio.get_running_loop().time()
        if result["agent_run"] or remaining <= 0:
            return result
        signal = state.runner_hub.waiters.setdefault(runner["id"], asyncio.Event())
        try:
            await asyncio.wait_for(signal.wait(), remaining)
        except TimeoutError:
            pass


def device_run(db, runner, ident):
    run = db.get(s.RUNS, ident)
    if not run or run["runner_id"] != runner["id"]:
        raise ApiError(409, "lease_lost", "Run unavailable to this device")
    return run


def update(request, ident, payload, transition):
    db, notices, instant = request.app.state.db, [], now()
    with db.transaction():
        runner = authenticate(db, request)
        run = device_run(db, runner, ident)
        answer = transition(db, run, payload.model_dump(), instant, notices)
        touch(db, runner, instant)
    publish(request, notices)
    return answer


def leased_tool_run(db, request, ident, token, instant):
    runner = authenticate(db, request)
    run = device_run(db, runner, ident)
    s.verify_lease(run, token, instant)
    if run["status"] not in s.LEASED:
        raise ApiError(409, "lease_lost", "The run no longer has an active lease")
    touch(db, runner, instant)
    return run


@runner_router.post(DEVICE + "/agent-runs/{ident}/tools")
async def tools(ident: str, data: m.Tools, request: Request):
    db = request.app.state.db
    with db.transaction():
        leased_tool_run(db, request, ident, data.fencing_token, now())
    return TOOL_CATALOG


@runner_router.post(DEVICE + "/agent-runs/{ident}/model")
async def borrowed_model(ident: str, data: m.Tools, request: Request):
    db = request.app.state.db
    with db.transaction():
        run = leased_tool_run(db, request, ident, data.fencing_token, now())
    snapshot = run.get("borrowed_model")
    return {"model": {key: snapshot[key] for key in ("model", "name", "owner_name")} if snapshot else None}


@runner_router.post(DEVICE + "/agent-runs/{ident}/tools/call")
async def call_tool(ident: str, data: m.ToolCall, request: Request):
    state = request.app.state
    with state.db.transaction():
        instant = now()
        run = leased_tool_run(state.db, request, ident, data.fencing_token, instant)
        room = state.db.get("wb_rooms", run["session_id"])
        answer, changed = call_memory_tool(state.db, room, run, data.name, data.arguments, instant)
        if changed is not None:
            s.count_memory_write(state.db, run)
    if changed is not None:
        memory_changed(state.workbench, room, changed)
    return answer


@runner_router.post(DEVICE + "/agent-runs/{ident}/events")
async def events(ident: str, data: m.Batch, request: Request):
    return update(request, ident, data, s.events)


@runner_router.post(DEVICE + "/agent-runs/{ident}/complete")
async def complete(ident: str, data: m.Complete, request: Request):
    answer = update(request, ident, data, s.complete)
    request.app.state.runner_hub.wake(answer["runner_id"])
    return answer



def audit(db, user, action, target, ident):
    db.append_audit(actor_id=user["id"], actor_name=user["name"], actor_role=user_role(user),
                    action=action, target_type=target, target_id=ident)


@runner_router.post("/runners", status_code=201)
async def register(data: m.Register, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    with db.transaction():
        if sum(r["owner_id"] == user["id"] and not r["revoked_at"] for r in db.list(s.RUNNERS)) >= 5:
            raise ApiError(409, "too_many_runners", "Five active devices allowed")
        ident = new_id("rn")
        token = ident + "." + secrets.token_urlsafe(32)
        runner = dict(id=ident, name=data.name, owner_id=user["id"], owner_name=user["name"],
                      created_at=now().isoformat(), revoked_at=None, last_seen_at=None, protocol=1,
                      runner_version=None, device=None, drivers=[], workspaces=[], slots=1,
                      _token_hash=session_hash(token))
        require_can(user, "runner.manage", runner=runner)
        db.put(s.RUNNERS, ident, runner)
        audit(db, user, "runner.create", "runner", ident)
    return dict(runner=dict(public(runner), online=False), token=token)


@runner_router.get("/runners")
async def mine(request: Request, user=Depends(current_user)):
    from .permissions import can
    return [dict(public(r), online=s.online(r, now())) for r in request.app.state.db.list(s.RUNNERS)
            if can(user, "runner.manage", runner=r)]


@runner_router.delete("/runners/{ident}", status_code=204)
async def revoke(ident: str, request: Request, user=Depends(current_user)):
    db, notices, instant = request.app.state.db, [], now()
    with db.transaction():
        runner = db.get(s.RUNNERS, ident)
        require_can(user, "runner.manage", runner=runner)
        if not runner["revoked_at"]:
            db.put(s.RUNNERS, ident, dict(runner, revoked_at=instant.isoformat()))
            for run in db.list(s.RUNS):
                if run["runner_id"] == ident and run["status"] in s.ACTIVE:
                    s.fail(db, run, "runner_revoked", instant, notices)
            audit(db, user, "runner.revoke", "runner", ident)
    publish(request, notices)
    request.app.state.runner_hub.wake(ident)
    return Response(status_code=204)


ROOM = "/sessions/{rid}/agent-runs"
ROOM_AGENTS = "/sessions/{rid}/runner-agents"


def room_access(db, rid, user):
    room = db.get("wb_rooms", rid)
    require_can(user, "agent_run.view", room=room)
    return room


def owned_agent(db, rid, aid, user):
    agent = db.get(s.AGENTS, aid)
    if not agent or agent["session_id"] != rid or agent["owner_id"] != user["id"]:
        raise ApiError(404, "not_found", "Unknown Runner Agent in room")
    return agent


def agents_notice(db, room, instant):
    return [(room["id"], dict(type="runner_agents", runner_agents=s.room_agents(db, room, instant)))]


def borrowable(db, room, model_id, uid, runner):
    if "model" not in runner.get("features", ()):
        raise ApiError(400, "runner_outdated", "This Runner does not support borrowing models")
    model = s.active_model(db, room, model_id, uid)
    if model is None:
        raise ApiError(400, "borrow_unavailable", "This model is not available to you in this room")
    if model.get("provider_id") == "anthropic":
        raise ApiError(400, "borrow_protocol", "This model does not offer the Responses API")
    return model


def borrowing_budget_exhausted(workbench, room, model):
    return workbench.budget_exhausted(room) or workbench.agent_budget_exhausted(model)


@runner_router.get(ROOM_AGENTS)
async def list_agents(rid: str, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    with db.transaction():
        return s.room_agents(db, room_access(db, rid, user), now())


def save_agent(request, rid, data, user, aid=None):
    db, instant = request.app.state.db, now()
    with db.transaction():
        room = room_access(db, rid, user)
        agent = (owned_agent(db, rid, aid, user) if aid is not None else
                 dict(id=new_id("ragent"), session_id=rid, owner_id=user["id"], created_at=instant.isoformat()))
        runner = db.get(s.RUNNERS, data.runner_id)
        require_can(user, "agent_run.create", room=room, runner=runner)
        if not any(w["id"] == data.workspace_id for w in runner["workspaces"]):
            raise ApiError(400, "workspace_unknown", "Unknown workspace")
        if not any(d["name"] == data.driver for d in runner["drivers"]):
            raise ApiError(400, "driver_unavailable", "Driver unavailable")
        siblings = [a for a in db.room_records(s.AGENTS, rid) if a["owner_id"] == user["id"]]
        if any(a["name"] == data.name and a["id"] != aid for a in siblings):
            raise ApiError(409, "duplicate", "A Runner Agent already has this name")
        if aid is None and len(siblings) >= 8:
            raise ApiError(400, "agent_limit", "Eight Runner Agents per member in a room")
        agent.update(data.model_dump(), updated_at=instant.isoformat())
        if data.borrow_model_id is not None:
            borrowable(db, room, data.borrow_model_id, user["id"], runner)
            agent["model"] = None
        db.put(s.AGENTS, agent["id"], agent)
        answer = s.agent_view(db, agent, instant)
        notices = agents_notice(db, room, instant)
    publish(request, notices)
    return answer


@runner_router.post(ROOM_AGENTS, status_code=201)
async def create_agent(rid: str, data: m.RunnerAgent, request: Request, user=Depends(current_user)):
    return save_agent(request, rid, data, user)


@runner_router.put(ROOM_AGENTS + "/{aid}")
async def update_agent(rid: str, aid: str, data: m.RunnerAgent, request: Request, user=Depends(current_user)):
    return save_agent(request, rid, data, user, aid)


@runner_router.delete(ROOM_AGENTS + "/{aid}", status_code=204)
async def delete_agent(rid: str, aid: str, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    with db.transaction():
        room = room_access(db, rid, user)
        owned_agent(db, rid, aid, user)
        db.delete(s.AGENTS, aid)
        notices = agents_notice(db, room, now())
    publish(request, notices)
    return Response(status_code=204)


def room_run(db, rid, ident):
    run = db.get(s.RUNS, ident)
    if not run or run["session_id"] != rid:
        raise ApiError(404, "not_found", "Unknown run in room")
    return run


@runner_router.post(ROOM, status_code=201)
async def create_run(rid: str, data: m.Create, request: Request, user=Depends(current_user)):
    return enqueue_run(rid, data, request, user)


@runner_router.post(ROOM_AGENTS + "/{aid}/runs", status_code=201)
async def create_agent_run(rid: str, aid: str, data: m.RunnerAgentRun, request: Request,
                           user=Depends(current_user)):
    return enqueue_run(rid, data, request, user, aid)


def enqueue_run(rid, data, request, user, aid=None):
    from .workbench_api import require_active
    db, notices, instant = request.app.state.db, [], now()
    with db.transaction():
        room = require_active(room_access(db, rid, user))
        runs = db.room_records(s.RUNS, rid)
        if data.client_id:
            for run in runs:
                if run["created_by"] == user["id"] and run["client_id"] == data.client_id:
                    return s.view(run)
        agent = owned_agent(db, rid, aid, user) if aid is not None else None
        if agent is not None:
            data = m.Create(
                **data.model_dump(),
                **{key: agent[key] for key in ("runner_id", "workspace_id", "driver", "model")},
            )
        runner = db.get(s.RUNNERS, data.runner_id)
        require_can(user, "agent_run.create", room=room, runner=runner)
        if not s.online(runner, instant):
            raise ApiError(409, "runner_offline", "Device is offline")
        if not any(d["name"] == data.driver and d["available"] for d in runner["drivers"]):
            raise ApiError(400, "driver_unavailable", "Driver unavailable")
        workspace = next((w for w in runner["workspaces"] if w["id"] == data.workspace_id), None)
        if not workspace:
            raise ApiError(400, "workspace_unknown", "Unknown workspace")
        previous = None
        if data.continue_from:
            previous = s.continuation(db, rid, data.continue_from, workspace)
            if data.mode != "workspace_write":
                raise ApiError(400, "continue_unavailable", "A continuing run must be able to write")
            # The task keeps the base of its first run; base_ref in this request is ignored.
            branch = previous["base_ref"]
        else:
            try:
                branch = s.normalize_branch_ref(data.base_ref or room.get("base_branch") or "main").removeprefix("refs/heads/")
            except ValueError as exc:
                raise ApiError(400, "invalid_branch", "Invalid Git branch") from exc
        if sum(r["status"] in s.ACTIVE for r in runs) >= 3:
            raise ApiError(409, "too_many_runs", "Room already has three active runs")
        borrowed = None
        if agent is not None and (model_id := agent.get("borrow_model_id")) is not None:
            model = borrowable(db, room, model_id, user["id"], runner)
            if borrowing_budget_exhausted(request.app.state.workbench, room, model):
                raise ApiError(409, "budget_exhausted", "The budget quota for this model or room is used up")
            borrowed = s.model_view(db, model_id, model)
        spec = dict(driver=data.driver, model=data.model, prompt=data.prompt, base_ref=branch,
                    policy=dict(mode=data.mode, timeout_s=data.timeout_s), client_id=data.client_id)
        run = s.queued(db, room, user, runner, workspace, spec, instant, notices, previous, agent=agent,
                       borrowed_model=borrowed)
        audit(db, user, "agent_run.create", "agent_run", run["id"])
    publish(request, notices)
    request.app.state.runner_hub.wake(data.runner_id)
    return s.view(run)


@runner_router.get(ROOM)
async def list_runs(rid: str, request: Request, limit: int = Query(50, ge=1, le=200), user=Depends(current_user)):
    db = request.app.state.db
    room_access(db, rid, user)
    return s.room_runs(db, rid, limit)


@runner_router.get(ROOM + "/{ident}")
async def detail(rid: str, ident: str, request: Request, user=Depends(current_user)):
    db = request.app.state.db
    room_access(db, rid, user)
    return s.view(room_run(db, rid, ident))


@runner_router.get(ROOM + "/{ident}/events")
async def history(rid: str, ident: str, request: Request, after_seq: int = Query(0, ge=0),
                  limit: int = Query(200, ge=1, le=500), user=Depends(current_user)):
    db = request.app.state.db
    room_access(db, rid, user)
    run = room_run(db, rid, ident)
    return dict(events=db.run_events(ident, after_seq, limit), status=run["status"], last_seq=run["last_seq"])


@runner_router.post(ROOM + "/{ident}/cancel")
async def cancel_run(rid: str, ident: str, request: Request, user=Depends(current_user)):
    db, notices = request.app.state.db, []
    with db.transaction():
        room = room_access(db, rid, user)
        run = room_run(db, rid, ident)
        require_can(user, "agent_run.cancel", room=room, agent_run=run)
        answer = s.cancel(db, run, user, now(), notices)
        if notices:
            audit(db, user, "agent_run.cancel", "agent_run", ident)
    publish(request, notices)
    return answer


@runner_router.post(ROOM + "/{ident}/steer")
async def steer_run(rid: str, ident: str, data: m.Steer, request: Request, user=Depends(current_user)):
    db, notices = request.app.state.db, []
    with db.transaction():
        room = room_access(db, rid, user)
        run = room_run(db, rid, ident)
        require_can(user, "agent_run.cancel", room=room, agent_run=run)
        answer = s.steer(db, run, user, data.message, now(), notices)
        audit(db, user, "agent_run.steer", "agent_run", ident)
    publish(request, notices)
    return answer
