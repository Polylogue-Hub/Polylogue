import asyncio
import secrets

from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.routing import APIRoute

from . import runner_models as m, runner_service as s
from .auth import ApiError, current_user, session_hash
from .db import new_id, now
from .permissions import require_can, user_role
from .workbench_state import public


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
        for rid, notice in s.reap(state.db, now()):
            state.workbench.send(rid, notice)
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
                server_time=instant.isoformat(), limits=LIMITS)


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


def update(request, ident, payload, transition):
    db, notices, instant = request.app.state.db, [], now()
    with db.transaction():
        runner = authenticate(db, request)
        run = db.get(s.RUNS, ident)
        if not run or run["runner_id"] != runner["id"]:
            raise ApiError(409, "lease_lost", "Run unavailable to this device")
        answer = transition(db, run, payload.model_dump(), instant, notices)
        touch(db, runner, instant)
    publish(request, notices)
    return answer


@runner_router.post(DEVICE + "/agent-runs/{ident}/events")
async def events(ident: str, data: m.Batch, request: Request):
    return update(request, ident, data, s.events)


@runner_router.post(DEVICE + "/agent-runs/{ident}/complete")
async def complete(ident: str, data: m.Complete, request: Request):
    answer = update(request, ident, data, s.complete)
    request.app.state.runner_hub.wake(answer["runner_id"])
    return answer
