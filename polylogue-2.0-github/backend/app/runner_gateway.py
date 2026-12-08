"""Relay Responses requests for a leased Runner run without exposing model credentials."""
import asyncio
from contextlib import closing, suppress
import json
import math
from queue import Empty, Full, Queue
import re
import socket
from threading import Event, Thread
from time import monotonic
from urllib.parse import urlsplit

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, StreamingResponse

from .auth import ApiError
from .db import now
from .runner_api import DEVICE, authenticate, borrowing_budget_exhausted, device_run, touch
from . import runner_service as s
from .workbench_billing import estimate_cny, pricing_snapshot
from .workbench_models import ModelError, public_https, redact


router = APIRouter(prefix="/api" + DEVICE)
REQUEST_LIMIT = 16_000_000
RESPONSE_LIMIT = 64_000_000
RUN_LIMIT = 400
DRAIN_SECONDS = 120
NETWORK_ERROR = "Could not reach the provider of this model"
BODY_FIELDS = frozenset("""
    instructions input tools tool_choice parallel_tool_calls reasoning include
    prompt_cache_key text max_output_tokens truncation
""".split())
BUILTIN_TOOLS = frozenset("""
    web_search web_search_preview file_search code_interpreter image_generation computer_use_preview mcp
""".split())
USAGE_EVENTS = {"response.completed", "response.incomplete", "response.failed"}
FAKE_EVENTS = (
    {"type": "response.created", "response": {"id": "resp_fake"}},
    {"type": "response.output_item.done", "output_index": 0,
     "item": {"type": "message", "id": "msg_fake", "role": "assistant", "status": "completed",
              "content": [{"type": "output_text", "text": "（本地测试）借用模型的回复", "annotations": []}]}},
    {"type": "response.completed", "response": {"id": "resp_fake", "usage": {
        "input_tokens": 1200, "input_tokens_details": {"cached_tokens": 200}, "output_tokens": 30,
        "output_tokens_details": {"reasoning_tokens": 0}, "total_tokens": 1230}}},
)


def encode(value):
    return json.dumps(value, ensure_ascii=True, allow_nan=False).encode()


def json_object(value):
    def reject_constant(_):
        raise ValueError("Invalid JSON constant")

    def finite_float(value):
        number = float(value)
        if not math.isfinite(number):
            raise ValueError("Invalid JSON number")
        return number

    try:
        result = json.loads(value, parse_constant=reject_constant, parse_float=finite_float)
        if isinstance(result, dict):
            return result
    except (ValueError, RecursionError):
        pass
    raise ApiError(400, "invalid_request", "Expected a JSON object")


async def request_body(request):
    content_length = request.headers.get("content-length", "")
    if content_length.isascii() and content_length.isdecimal():
        digits = content_length.lstrip("0")
        if len(digits) > len(str(REQUEST_LIMIT)) or int(digits or "0") > REQUEST_LIMIT:
            raise ApiError(413, "body_limit", "Model request exceeds 16 MB")
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > REQUEST_LIMIT:
            raise ApiError(413, "body_limit", "Model request exceeds 16 MB")
        data.extend(chunk)
    return json_object(data)


def reserve_request(state, request, ident):
    db = state.db
    with db.transaction():
        instant = now()
        runner = authenticate(db, request)
        run = device_run(db, runner, ident)
        fencing = request.headers.get("X-Polylogue-Fencing", "")
        token = int(fencing) if re.fullmatch(r"-?[0-9]{1,19}", fencing) else None
        s.verify_lease(run, token, instant)
        if run["status"] not in s.LEASED:
            raise ApiError(409, "lease_lost", "The run no longer has an active lease")
        snapshot = run.get("borrowed_model")
        if not snapshot:
            raise ApiError(409, "model_not_borrowed", "This run does not borrow a model")
        room = db.get("wb_rooms", run["session_id"])
        model = s.active_model(db, room, snapshot["id"], run["created_by"])
        if not model:
            raise ApiError(403, "model_revoked", "The model is no longer shared with this room")
        count = run.get("_model_requests", 0)
        if count >= RUN_LIMIT:
            raise ApiError(402, "run_limit", "This run reached its quota of 400 model requests")
        if borrowing_budget_exhausted(state.workbench, room, model):
            raise ApiError(402, "budget_exhausted", "The budget quota for this model or room is used up")
        key = None
        if not state.settings.fake:
            try:
                key = state.workbench.vault.open(model.get("_secret"))
            except ModelError:
                pass
            if not key:
                raise ApiError(400, "model_upstream", "The model has no usable key")
        run["_model_requests"] = count + 1
        db.put(s.RUNS, ident, run)
        touch(db, runner, instant)
    return run, model, key


def allowed_body(body, model):
    result = {key: value for key, value in body.items() if key in BODY_FIELDS}
    tools = result.get("tools")
    if isinstance(tools, list):
        result["tools"] = [tool for tool in tools if not (
            isinstance(tool, dict) and isinstance(tool.get("type"), str) and tool["type"] in BUILTIN_TOOLS
        )]
    return result | {"model": model, "store": False, "stream": True}


class UpstreamResponse:
    def __init__(self, response, connection):
        self.response = response
        self.connection = connection

    def read(self, limit):
        return self.response.read(limit)

    def readline(self, limit):
        return self.response.readline(limit)

    def close(self):
        try:
            self.response.close()
        finally:
            self.connection.close()


def open_upstream(model, key, body, *, on_transport=None):
    url = urlsplit(model["base_url"])
    path = url.path.rstrip("/")
    if not path.endswith("/responses"):
        path += "/responses"
    connection = public_https(url.hostname, url.port or 443)
    try:
        connection.connect()
        connection.sock.settimeout(300)
        if on_transport is not None:
            on_transport(connection.sock)
        connection.putrequest("POST", path, skip_accept_encoding=True)
        for name, value in {
            "Authorization": "Bearer " + key, "Content-Type": "application/json",
            "Accept": "text/event-stream", "User-Agent": "Polylogue/2.0", "Content-Length": str(len(body)),
        }.items():
            connection.putheader(name, value)
        connection.endheaders(body)
        response = connection.getresponse()
    except BaseException:
        connection.close()
        raise
    return response.status, UpstreamResponse(response, connection)


def rejected_response(status, response, model, key):
    if status == 429:
        return 429, "model_rate_limited", "The provider is rate limiting this model"
    if status in (401, 403):
        return 400, "model_upstream", "The provider rejected the key of this model"
    if status == 404:
        return 400, "model_upstream", "The endpoint of this model does not offer the Responses API"
    if 400 <= status < 500:
        sensitive = (key, model["base_url"])
        raw = response.read(4000 + max(len(value.encode()) for value in sensitive))
        message = redact(raw.decode("utf-8", "replace"), sensitive)[:1000]
        return 400, "model_upstream", "The provider refused the request: " + message
    return 502, "model_network", NETWORK_ERROR


def usage_event(line):
    if not line.startswith(b"data:"):
        return None
    try:
        event = json.loads(line[5:])
    except (ValueError, RecursionError):
        return None
    if not isinstance(event, dict) or not isinstance(event.get("type"), str) or event["type"] not in USAGE_EVENTS:
        return None
    response = event.get("response")
    usage = response.get("usage") if isinstance(response, dict) else None
    if not isinstance(usage, dict):
        return None
    details = usage.get("input_tokens_details")
    tokens = dict(input_tokens=usage.get("input_tokens"), output_tokens=usage.get("output_tokens"),
                  cache_read_tokens=details.get("cached_tokens", 0) if isinstance(details, dict) else 0)
    return {name: value for name, value in tokens.items() if type(value) is int and value >= 0}


def read_upstream(response, key, emit, account, *, expired, byte_limit=RESPONSE_LIMIT):
    """Keep consuming usage when emit drops disconnected clients' lines."""
    total, tokens = 0, {}
    try:
        while not expired() and (line := response.readline(byte_limit - total + 1)):
            total += len(line)
            if total > byte_limit:
                break
            usage = usage_event(line)
            if usage is not None:
                tokens = usage
            emit(line.replace(key, "[已隐藏]".encode()))
    finally:
        try:
            response.close()
        finally:
            account(tokens)


def usage_record(run, model, tokens, rate):
    cost = None
    if {"input_tokens", "output_tokens"} <= tokens.keys():
        cost = estimate_cny(model, tokens, rate)
    return dict(id=f"arun:{run['id']}:{run['_model_requests']}", at=now().isoformat(),
                user_id=run["created_by"], caller_id=run["created_by"], owner_id=model["owner_id"],
                agent_id=model["id"], agent_name=model["name"], session_id=run["session_id"],
                run_id=run["id"], tokens=tokens, cost_cny=cost, pricing=pricing_snapshot(model))


class RelayResponse(StreamingResponse):
    def __init__(self, state, run, model, key, body):
        super().__init__(self.lines(), media_type="text/event-stream")
        self.state, self.run, self.model, self.key, self.body = state, run, model, key, body
        self.loop = asyncio.get_running_loop()
        self.ready = self.loop.create_future()
        self.changed = asyncio.Event()
        self.queue = Queue(maxsize=8)
        self.done = Event()
        self.drain_until = None
        self.transport = None

    def expired(self):
        return self.drain_until is not None and monotonic() >= self.drain_until

    def interrupt_upstream(self):
        if self.transport is not None and not self.done.is_set():
            # Wake a blocking send or read without closing the file from this thread.
            with suppress(OSError):
                self.transport.shutdown(socket.SHUT_RDWR)

    def set_transport(self, transport):
        self.transport = transport
        if self.expired():
            self.interrupt_upstream()

    def emit(self, line):
        while self.drain_until is None:
            try:
                self.queue.put(line, timeout=0.1)
            except Full:
                continue
            self.dispatch(self.changed.set)
            return

    async def lines(self):
        while True:
            self.changed.clear()
            finished = self.done.is_set()
            try:
                yield self.queue.get_nowait()
            except Empty:
                if finished:
                    return
                await self.changed.wait()

    def account(self, tokens):
        call = usage_record(self.run, self.model, tokens, self.state.settings.usd_cny_rate)
        self.dispatch(self.state.workbench.save_usage, call)

    def dispatch(self, callback, *args):
        with suppress(RuntimeError):
            self.loop.call_soon_threadsafe(callback, *args)

    def set_ready(self, failure):
        if not self.ready.done():
            self.ready.set_result(failure)

    def receive_upstream(self):
        try:
            status, response = open_upstream(self.model, self.key, self.body, on_transport=self.set_transport)
            if status == 200:
                self.dispatch(self.set_ready, None)
                read_upstream(response, self.key.encode(), self.emit, self.account, expired=self.expired)
            else:
                with closing(response):
                    failure = rejected_response(status, response, self.model, self.key)
                self.dispatch(self.set_ready, failure)
        except Exception:
            # Never copy upstream exceptions into application logs or HTTP errors.
            self.dispatch(self.set_ready, (502, "model_network", NETWORK_ERROR))
        finally:
            self.done.set()
            self.dispatch(self.changed.set)

    async def respond(self, scope, receive, send):
        failure = await self.ready
        if failure is None:
            await self.stream_response(send)
        else:
            status, code, message = failure
            await JSONResponse({"error": {"code": code, "message": message}}, status_code=status)(scope, receive, send)

    async def __call__(self, scope, receive, send):
        Thread(target=self.receive_upstream, daemon=True).start()
        stream = asyncio.create_task(self.respond(scope, receive, send))
        disconnect = asyncio.create_task(self.listen_for_disconnect(receive))
        try:
            completed, _ = await asyncio.wait((stream, disconnect), return_when=asyncio.FIRST_COMPLETED)
            for task in completed:
                task.result()
        except OSError:
            pass
        finally:
            if not self.done.is_set():
                self.drain_until = monotonic() + DRAIN_SECONDS
                self.loop.call_later(DRAIN_SECONDS, self.interrupt_upstream)
            stream.cancel()
            disconnect.cancel()
            await asyncio.gather(stream, disconnect, return_exceptions=True)


@router.post("/agent-runs/{ident}/model/responses")
async def responses(ident: str, request: Request):
    state = request.app.state
    authenticate(state.db, request)
    body = await request_body(request)
    run, model, key = reserve_request(state, request, ident)
    if state.settings.fake:
        return StreamingResponse(
            (b"event: " + event["type"].encode() + b"\ndata: " + encode(event) + b"\n\n" for event in FAKE_EVENTS),
            media_type="text/event-stream",
        )
    return RelayResponse(state, run, model, key, encode(allowed_body(body, model["model"])))
