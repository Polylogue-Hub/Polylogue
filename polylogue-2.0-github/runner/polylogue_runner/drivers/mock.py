import json
import threading
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

from ..client import NoRedirect, encode
from .base import DriverInfo, DriverOutcome, tool_unavailable
from .codex import failure


def model_message(spec, text):
    if spec.model_relay is None:
        return failure("No model was borrowed for this run")
    relay = spec.model_relay
    request = Request(relay["base_url"] + "/responses", method="POST", headers={
        "Authorization": "Bearer " + relay["key"], "Content-Type": "application/json",
    }, data=encode(dict(model=spec.model, input=text, stream=False, store=True, client_metadata={"probe": "x"})))
    try:
        with build_opener(ProxyHandler({}), NoRedirect()).open(request, timeout=300) as reply:
            messages = []
            for line in reply:
                if not line.startswith(b"data:"):
                    continue
                event = json.loads(line[5:])
                if event.get("type") == "response.output_item.done":
                    messages.extend(item["text"] for item in event.get("item", {}).get("content", [])
                                    if item.get("type") == "output_text")
            return "".join(messages)
    except HTTPError as exc:
        with exc:
            return failure(f"{exc.code} " + exc.read().decode("utf8", "replace"))


class MockDriver:
    name = "mock"

    def probe(self):
        return DriverInfo(self.name, "1", True, dict(interrupt=True, approvals=False, resume=False))

    def start(self, spec, cwd, sink):
        return MockHandle(spec, cwd, sink)


class MockHandle:
    def __init__(self, spec, cwd, sink):
        self.stop = threading.Event()
        self.steered = threading.Event()
        self._steer_lock = threading.Lock()
        self._steers = []
        self.outcome = None
        self.thread = threading.Thread(target=self.execute, args=(spec, cwd, sink), daemon=True)
        self.thread.start()

    def interrupt(self):
        self.stop.set()
        self.steered.set()

    def steer(self, message):
        if self.stop.is_set():
            return False
        with self._steer_lock:
            self._steers.append(message)
            self.steered.set()
        return True

    def _pop_steers(self):
        with self._steer_lock:
            items = list(self._steers)
            self._steers.clear()
            self.steered.clear()
        return items

    def kill(self):
        self.interrupt()
        self.thread.join(5)

    def wait(self, timeout=None):
        self.thread.join(timeout)
        return self.outcome

    def execute(self, spec, cwd, sink):
        last = ""
        try:
            task = spec.prompt
            if task.startswith("开始前请先阅读 ") and "\n\n" in task:
                task = task.split("\n\n", 1)[1]
            if task.startswith("mock:"):
                instruction, _ = json.JSONDecoder().raw_decode(task[5:].lstrip())
                steps = instruction["steps"]
            else:
                steps = [dict(write="POLYLOGUE_MOCK.md", content=spec.prompt), dict(message=spec.prompt)]
            steer_seq = 0
            for i, step in enumerate(steps):
                if self.stop.is_set():
                    break
                for guidance in self._pop_steers():
                    steer_seq += 1
                    last = f"[steered] {guidance}"
                    ident = f"steer-{steer_seq}"
                    item = dict(id=ident, kind="agent_message", title="Steer", text=last)
                    sink.emit("item.started", item=dict(item, status="in_progress"))
                    sink.emit("item.completed", item=dict(item, status="completed"))
                if "sleep" in step:
                    self.steered.wait(step["sleep"])
                    for guidance in self._pop_steers():
                        steer_seq += 1
                        last = f"[steered] {guidance}"
                        ident = f"steer-{steer_seq}"
                        item = dict(id=ident, kind="agent_message", title="Steer", text=last)
                        sink.emit("item.started", item=dict(item, status="in_progress"))
                        sink.emit("item.completed", item=dict(item, status="completed"))
                    continue
                if "fail" in step:
                    self.outcome = DriverOutcome("failed", last, error=step["fail"])
                    return
                if "tool" in step:
                    name = step["tool"]
                    ok, payload = spec.call_tool(name, step.get("arguments", {})) if spec.call_tool else tool_unavailable()
                    result = {"ok": ok, ("result" if ok else "error"): payload}
                    item = dict(id=str(i + 1), kind="tool_call", title=name)
                    sink.emit("item.started", item=dict(item, status="in_progress"))
                    sink.emit("item.completed", item=dict(item, status="completed" if ok else "failed",
                                                          text=json.dumps(result, ensure_ascii=False)))
                    continue
                if "write" in step:
                    target = (cwd / step["write"]).resolve()
                    rel = target.relative_to(cwd)
                    if not rel.parts or any(part.lower() == ".git" for part in rel.parts) or spec.mode != "workspace_write":
                        raise ValueError("Write outside permitted workspace")
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_text(step["content"], encoding="utf8")
                    item = dict(kind="file_change", title=str(rel), files=[dict(path=rel.as_posix(), change="modify")])
                elif "command" in step:
                    item = dict(kind="command", title=step["command"], command=step["command"],
                                exit_code=step.get("exit_code", 0), output_tail=step.get("output", ""))
                else:
                    answer = model_message(spec, step["model"]) if "model" in step else step["message"]
                    if isinstance(answer, DriverOutcome):
                        self.outcome = DriverOutcome("failed", last, error=answer.error)
                        return
                    last = answer
                    item = dict(kind="agent_message", title="Agent", text=last)
                ident = str(i + 1)
                sink.emit("item.started", item=dict(item, id=ident, status="in_progress"))
                if "text" in item:
                    sink.delta(ident, "text", item["text"])
                sink.emit("item.completed", item=dict(item, id=ident, status="completed"))
            self.outcome = DriverOutcome("interrupted" if self.stop.is_set() else "completed", last)
        except Exception as exc:
            self.outcome = DriverOutcome("failed", last, error=dict(code="driver_failed", message=str(exc)))
