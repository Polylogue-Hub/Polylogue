import json
from pathlib import Path
import subprocess
import threading
import time

from .. import __version__
from ..proc import environment, executable, kill_tree, launch
from .base import DriverInfo, DriverOutcome, tool_unavailable
from .jsonrpc import frames, Writer


def error_message(detail, fallback):
    if isinstance(detail, dict):
        detail = detail.get("message")
    return str(detail or fallback)


def failure(detail, default="driver_failed"):
    text = error_message(detail, "Codex failed")
    lower = text.lower()
    if any(k in lower for k in ("usagelimit", "usage limit", "rate limit", "ratelimit", "quota", "429")):
        code = "usage_limit"
    elif any(k in lower for k in ("sandbox", "not logged", "unauthorized", "authentication", "sign in")):
        code = "driver_unavailable"
    else:
        code = default
    return DriverOutcome("failed", error=dict(code=code, message=text[-8000:]))


def launch_codex(cwd, relay):
    if relay is None:
        return launch(["codex", "app-server"], cwd)

    config = {
        "model_provider": "polylogue",
        "model_providers.polylogue.name": "Polylogue",
        "model_providers.polylogue.base_url": relay["base_url"],
        "model_providers.polylogue.env_key": "PLG_MODEL_RELAY_KEY",
        "model_providers.polylogue.wire_api": "responses",
    }
    args = ["codex"]
    for name, value in config.items():
        args.extend(("-c", f"{name}={json.dumps(value)}"))
    args.append("app-server")
    env = environment()
    env["PLG_MODEL_RELAY_KEY"] = relay["key"]
    # Preserve both spellings on systems where the environment is case-sensitive.
    for name in ("NO_PROXY", "no_proxy"):
        env[name] = ",".join(filter(None, (env.get(name), "127.0.0.1,localhost")))
    return launch(args, cwd, env=env)


def item_view(raw, starting, cwd):
    kind = raw["type"]
    if kind in {"userMessage", "hookPrompt"}:
        return None
    mapping = dict(agentMessage="agent_message", reasoning="reasoning", commandExecution="command",
                   fileChange="file_change", mcpToolCall="tool_call", dynamicToolCall="tool_call",
                   collabAgentToolCall="tool_call", webSearch="web_search")
    status = "in_progress" if starting else {"failed":"failed", "declined":"declined"}.get(raw.get("status"), "completed")
    item = dict(id=raw["id"], kind=mapping.get(kind, "other"), title=raw.get("command") or raw.get("tool") or kind,
                status=status)
    if kind == "commandExecution":
        item.update(command=raw.get("command"), exit_code=raw.get("exitCode"), output_tail=raw.get("aggregatedOutput"))
    if kind == "agentMessage":
        item["text"] = raw.get("text", "")
    if kind == "reasoning":
        item["text"] = "\n".join(raw.get("summary") or [])
        if not item["text"].strip():
            return None
    if kind == "fileChange":
        changes = []
        for entry in raw.get("changes", []):
            path = Path(entry["path"])
            if path.is_absolute():
                path = path.relative_to(cwd) if path.is_relative_to(cwd) else Path(path.name)
            change = entry["kind"]["type"]
            changes.append(dict(path=path.as_posix(), change="modify" if change == "update" else change))
        item["files"] = changes
    return item


class CodexDriver:
    name = "codex"

    def probe(self):
        caps = dict(interrupt=True, approvals=True, resume=False)
        try:
            res = subprocess.run([executable("codex"), "--version"], env=environment(), capture_output=True,
                                 text=True, timeout=10, check=True)
            return DriverInfo(self.name, res.stdout.strip().split()[-1], True, caps)
        except (OSError, IndexError, subprocess.SubprocessError) as exc:
            return DriverInfo(self.name, None, False, caps, str(exc))

    def start(self, spec, cwd, sink):
        return CodexHandle(spec, cwd, sink)


class CodexHandle:
    def __init__(self, spec, cwd, sink):
        self.spec, self.cwd, self.sink = spec, cwd, sink
        self.sandbox = {"workspace_write":"workspace-write", "read_only":"read-only"}[spec.mode]
        self.process = launch_codex(cwd, spec.model_relay)
        self.writer = Writer(self.process.stdin)
        self.lock = threading.RLock()
        self.done = threading.Event()
        self.interrupted = self.sent_interrupt = False
        self.pending_steers = []
        self.thread_id = self.turn_id = self.timer = None
        self.usage = self.outcome = None
        self.last_usage = 0
        self.last_message = ""
        self.active = {}
        self.stderr = bytearray()
        self.err_thread = threading.Thread(target=self.read_errors, daemon=True)
        self.err_thread.start()
        self.worker = threading.Thread(target=self.execute, daemon=True)
        self.worker.start()

    def read_errors(self):
        while chunk := self.process.stderr.read1(4096):
            self.stderr.extend(chunk)
            del self.stderr[:-8192]

    def wait(self, timeout=None):
        return self.outcome if self.done.wait(timeout) else None

    def interrupt(self):
        with self.lock:
            if self.done.is_set():
                return
            self.interrupted = True
            if self.turn_id and not self.sent_interrupt:
                self.sent_interrupt = True
                if self.timer:
                    self.timer.cancel()
                try:
                    self.writer.request("turn/interrupt", dict(threadId=self.thread_id, turnId=self.turn_id))
                except (OSError, ValueError):
                    pass
            elif not self.turn_id and self.timer is None:
                self.timer = threading.Timer(5, self.kill)
                self.timer.daemon = True
                self.timer.start()

    def steer(self, message):
        with self.lock:
            if self.done.is_set() or self.interrupted:
                return False
            if self.turn_id and self.thread_id:
                try:
                    self.writer.request("turn/steer", dict(
                        threadId=self.thread_id, expectedTurnId=self.turn_id, input=message,
                    ))
                    return True
                except (OSError, ValueError):
                    return False
            self.pending_steers.append(message)
            return True

    def kill(self):
        if not self.done.is_set():
            kill_tree(self.process)

    def answer(self, frame):
        method, ident = frame["method"], frame["id"]
        if method in ("item/commandExecution/requestApproval", "item/fileChange/requestApproval"):
            reply = dict(result=dict(decision="decline"))
        elif method == "item/permissions/requestApproval":
            reply = dict(result=dict(permissions={}, scope="turn"))
        elif method in ("execCommandApproval", "applyPatchApproval"):
            reply = dict(result=dict(decision="denied"))
        else:
            reply = dict(error=dict(code=-32601, message="Method not supported"))
        self.writer.send(dict(reply, id=ident))
        self.sink.emit("request.resolved", request=dict(id=str(ident), kind=method, summary=method,
                                                       decision="declined", reason="policy"))

    def answer_tool(self, frame):
        params = frame.get("params", {})
        name, arguments = params.get("tool"), params.get("arguments")
        if self.spec.call_tool is None:
            ok, payload = tool_unavailable()
        elif not isinstance(name, str) or not isinstance(arguments, dict):
            ok, payload = False, dict(code="invalid_arguments", message="Invalid shared memory tool arguments")
        else:
            ok, payload = self.spec.call_tool(name, arguments)
        item = dict(type="inputText", text=json.dumps(payload, ensure_ascii=False))
        self.writer.send(dict(id=frame["id"], result=dict(contentItems=[item], success=ok)))

    def notification(self, method, params):
        if method == "turn/started":
            with self.lock:
                self.turn_id = params["turn"]["id"]
                if self.interrupted:
                    self.interrupt()
                elif getattr(self, "pending_steers", None) and self.thread_id:
                    queued = list(self.pending_steers)
                    self.pending_steers.clear()
                    for message in queued:
                        try:
                            self.writer.request("turn/steer", dict(
                                threadId=self.thread_id, expectedTurnId=self.turn_id, input=message,
                            ))
                        except (OSError, ValueError):
                            break
        elif method in ("item/started", "item/completed"):
            starting = method == "item/started"
            item = item_view(params["item"], starting, self.cwd)
            if not starting:
                previous = self.active.pop(params["item"]["id"], None)
                if not item and previous and previous["kind"] == "reasoning":
                    item = dict(previous, status="completed")
            if item:
                if starting:
                    self.active[item["id"]] = item
                else:
                    if item["kind"] == "agent_message":
                        self.last_message = item["text"]
                self.sink.emit("item.started" if starting else "item.completed", item=item)
        elif method in ("item/agentMessage/delta", "item/commandExecution/outputDelta"):
            self.sink.delta(params["itemId"], "text" if method.endswith("/delta") else "output", params["delta"])
        elif method == "thread/tokenUsage/updated":
            total = params["tokenUsage"]["total"]
            self.usage = dict(input_tokens=total["inputTokens"], output_tokens=total["outputTokens"],
                              cached_input_tokens=total["cachedInputTokens"])
            if time.monotonic()-self.last_usage >= 5:
                self.sink.emit("usage", usage=self.usage)
                self.last_usage = time.monotonic()
        elif method in ("error", "warning"):
            self.sink.emit("warning", message=error_message(params.get("message") or params.get("error"), method))
        elif method == "turn/completed":
            turn = params["turn"]
            if turn["status"] == "failed":
                return failure(turn.get("error"))
            if turn["status"] in ("completed", "interrupted"):
                return DriverOutcome(turn["status"], self.last_message, self.usage)
            raise ValueError("Unexpected terminal status")
        return None

    def execute(self):
        outcome = None
        try:
            self.sink.emit("warning", message="Codex loads the device owner's user-level configuration.")
            tools_enabled = bool(self.spec.tools)
            initialize = dict(clientInfo=dict(name="polylogue-runner", title="Polylogue Runner", version=__version__))
            if tools_enabled:
                initialize["capabilities"] = {"experimentalApi": True}
            init = self.writer.request("initialize", initialize)
            thread_options = dict(cwd=str(self.cwd), sandbox=self.sandbox, approvalPolicy="never", ephemeral=True)
            if self.spec.model:
                thread_options["model"] = self.spec.model
            thread = turn = None
            for frame in frames(self.process.stdout):
                method, ident = frame.get("method"), frame.get("id")
                if method == "item/tool/call" and ident is not None and tools_enabled:
                    self.answer_tool(frame)
                elif method and ident is not None:
                    self.answer(frame)
                elif method:
                    outcome = self.notification(method, frame.get("params", {}))
                    if outcome:
                        break
                elif "error" in frame:
                    if thread is not None and ident == thread and tools_enabled:
                        detail = error_message(frame["error"], "Codex rejected dynamic tools")
                        self.sink.emit("warning", message=f"Shared memory tools are unavailable with this Codex: {detail}")
                        tools_enabled = False
                        thread = self.writer.request("thread/start", thread_options)
                        continue
                    outcome = failure(frame["error"])
                    break
                elif ident == init:
                    self.writer.send(dict(method="initialized"))
                    options = dict(thread_options)
                    if tools_enabled:
                        options["dynamicTools"] = [
                            dict(type="function", name=tool["name"], description=tool["description"],
                                 inputSchema=tool["input_schema"]) for tool in self.spec.tools
                        ]
                    thread = self.writer.request("thread/start", options)
                elif ident == thread:
                    response = frame["result"]
                    policy = response.get("sandbox", {}).get("type")
                    expected = "workspaceWrite" if self.sandbox == "workspace-write" else "readOnly"
                    if policy != expected or response.get("approvalPolicy") != "never":
                        outcome = failure("Codex sandbox did not match requested policy")
                        break
                    self.thread_id = response["thread"]["id"]
                    prompt = self.spec.prompt
                    if tools_enabled and self.spec.tools_hint:
                        prompt += "\n\n---\n" + self.spec.tools_hint
                    if self.spec.continuity_hint:
                        prompt += "\n\n---\n" + self.spec.continuity_hint
                    turn = self.writer.request("turn/start", dict(threadId=self.thread_id,
                                               input=[dict(type="text", text=prompt, text_elements=[])]))
                elif ident == turn:
                    # Interrupts are released only by turn/started.
                    continue
        except (ValueError, KeyError, TypeError, OSError) as exc:
            outcome = failure(exc, "protocol_error")
        finally:
            if self.timer:
                self.timer.cancel()
            try:
                self.process.stdin.close()
            except OSError:
                pass
            try:
                self.process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.kill()
            self.err_thread.join(1)
            if not outcome:
                detail = self.stderr.decode("utf8", "replace").strip() or f"Codex exited {self.process.returncode}"
                outcome = DriverOutcome("interrupted") if self.interrupted else failure(detail)
            try:
                for item in self.active.values():
                    self.sink.emit("item.completed", item=dict(item, status="completed" if outcome.status == "completed" else "failed"))
            finally:
                self.process.stdout.close()
                self.process.stderr.close()
                self.outcome = DriverOutcome(outcome.status, outcome.final_message or self.last_message,
                                             self.usage, outcome.error)
                self.done.set()
