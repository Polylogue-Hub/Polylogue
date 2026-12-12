import logging
from dataclasses import asdict
from datetime import datetime, timezone
import platform
import threading
import time

from . import __version__
from .client import RemoteError, encode
from .drivers.base import RunSpec, DriverOutcome, tool_unavailable
from .model_relay import ModelRelay
from .protocol import Buffer
from .workspace import WorkspaceError


logger = logging.getLogger(__name__)


def lease_unavailable(error):
    return error.code in {"runner_token", "lease_lost", "run_closed"}


class ModelUnavailable(RuntimeError):
    code = "driver_unavailable"


class Heartbeat:
    def __init__(self, client, ident, lease, buffer, interval, steer_enabled=False):
        self.client, self.prefix = client, f"agent-runs/{ident}/"
        self.token, self.ttl = lease["fencing_token"], lease["ttl_s"]
        self.buffer, self.interval = buffer, interval
        self.steer_enabled = steer_enabled
        self.acked = 0
        self.acked_steer_id = 0
        self._steer_lock = threading.Lock()
        self._seen_steers = set()
        self._pending_steers = []
        self.rejection = None
        self.cancel = threading.Event()
        self.lost = threading.Event()
        self.stop = threading.Event()
        self.deadline = time.monotonic() + self.ttl
        self.thread = threading.Thread(target=self.loop, daemon=True)

    def pop_steers(self):
        with self._steer_lock:
            items = list(self._pending_steers)
            self._pending_steers.clear()
            return items

    def ack_steer(self, steer_id):
        with self._steer_lock:
            if steer_id > self.acked_steer_id:
                self.acked_steer_id = steer_id

    def post(self, path, payload):
        while time.monotonic() < self.deadline:
            try:
                return self.client.post(self.prefix + path, payload)
            except RemoteError as exc:
                if exc.status and exc.status < 500 and exc.status != 429:
                    raise
                time.sleep(min(1, self.interval))
        raise RemoteError(409, "lease_lost")

    def flush(self):
        sent = time.monotonic()
        empty = dict(fencing_token=self.token, events=[], deltas=[])
        if self.steer_enabled and self.acked_steer_id:
            empty["acked_steer_id"] = self.acked_steer_id
        if self.rejection is None:
            batch = self.buffer.batch(self.token)
            if self.steer_enabled and self.acked_steer_id:
                batch["acked_steer_id"] = self.acked_steer_id
            try:
                reply = self.post("events", batch)
            except RemoteError as exc:
                if lease_unavailable(exc) or not 400 <= exc.status < 500:
                    raise
                self.rejection = exc
                # Ask the service for the accepted sequence, including any batch
                # committed before its response was lost. Never replay rejected data.
                reply = self.post("events", empty)
        else:
            reply = self.post("events", empty)
        self.deadline = sent + reply["lease_ttl_s"]
        self.acked = reply["acked_client_seq"]
        self.buffer.ack(self.acked)
        if reply["cancel_requested"]:
            self.cancel.set()
        if self.steer_enabled and reply.get("steers"):
            with self._steer_lock:
                for entry in reply["steers"]:
                    sid = entry.get("id")
                    if sid and sid not in self._seen_steers:
                        self._seen_steers.add(sid)
                        self._pending_steers.append(entry)

    def loop(self):
        try:
            last = time.monotonic()
            while not self.stop.wait(min(self.interval, 0.2)):
                elapsed = time.monotonic() - last
                pending = self.rejection is None and (
                    self.buffer.deltas_due() or self.buffer.pending() and elapsed >= self.interval)
                if pending or elapsed >= min(5, self.interval * 5):
                    self.flush()
                    last = time.monotonic()
        except RemoteError as exc:
            if not lease_unavailable(exc):
                logger.error("Runner heartbeat failed for %s: %s", self.prefix, exc)
            self.lost.set()
        except Exception as exc:
            logger.error("Runner heartbeat failed for %s: %s", self.prefix, self.buffer.clean(str(exc)))
            self.lost.set()

    def close(self):
        self.stop.set()
        self.thread.join()


class Supervisor:
    def __init__(self, config, client, drivers, workspace=None, interval=1, slots=1):
        from .workspace import Workspaces
        self.config, self.client = config, client
        self.drivers = {d.name: d for d in drivers}
        self.workspace = workspace or Workspaces(config)
        self.interval = interval
        self.slots = max(1, min(8, int(slots)))
        self.features = frozenset()
        self._active_lock = threading.Lock()
        self._active = {}
        self.stop = threading.Event()

    def hello(self):
        cards = []
        for driver in self.drivers.values():
            info = asdict(driver.probe())
            info.pop("detail")
            cards.append(info)
        spaces = [{k: w[k] for k in ("id", "name", "default_branch")} for w in self.config.data["workspaces"].values()]
        with self._active_lock:
            active_ids = list(self._active)
        payload = dict(protocol=1, runner_version=__version__,
                       device=dict(name=platform.node() or "Runner", os=platform.system()+"-"+platform.machine()),
                       drivers=cards, workspaces=spaces, slots=self.slots, active_agent_run_ids=active_ids)
        reply = self.client.post("hello", payload)
        self.features = frozenset(reply.get("features") or ())
        if "publish" in self.features:
            # The wire models are strict: an older server rejects fields it does not know,
            # so the remotes go out in a second hello, once the server has offered the feature.
            from .workspace import origin
            for space, saved in zip(spaces, self.config.data["workspaces"].values()):
                space["remote"] = origin(saved["path"])
        echoed = [f for f in ("model", "steer") if f in self.features]
        if echoed:
            payload["features"] = echoed
        if self.features.intersection(("publish", "model", "steer")):
            reply = self.client.post("hello", payload)
        return reply

    def _run_slot(self, run, lease):
        ident = run["id"]
        try:
            self.execute(run, lease)
        except Exception as exc:
            logger.error("Run %s could not finish: %s", ident, type(exc).__name__)
        finally:
            with self._active_lock:
                self._active.pop(ident, None)

    def run(self, once=False):
        with self.workspace.lock():
            self.workspace.cleanup()
            self.hello()
            while not self.stop.is_set():
                if not once and self.slots > 1:
                    with self._active_lock:
                        busy = len(self._active)
                    if busy >= self.slots:
                        self.stop.wait(min(0.2, self.interval))
                        continue
                try:
                    claim = self.client.post("claim", {"wait_s": 0 if once else 20})
                except RemoteError as exc:
                    if once or (exc.status and exc.status < 500 and exc.status != 429):
                        raise
                    self.stop.wait(2)
                    continue
                if claim["agent_run"]:
                    if once or self.slots == 1:
                        try:
                            self.execute(claim["agent_run"], claim["lease"])
                        except Exception as exc:
                            if once:
                                raise
                            logger.error("Run %s could not finish: %s", claim["agent_run"]["id"], type(exc).__name__)
                    else:
                        ident = claim["agent_run"]["id"]
                        worker = threading.Thread(
                            target=self._run_slot, args=(claim["agent_run"], claim["lease"]), daemon=True,
                        )
                        with self._active_lock:
                            self._active[ident] = worker
                        worker.start()
                if once:
                    return
            with self._active_lock:
                workers = list(self._active.values())
            for worker in workers:
                worker.join(10)

    def tool_options(self, beat, sink):
        if "tools" not in self.features:
            return {}
        try:
            catalog = self.client.post(beat.prefix + "tools", {"fencing_token": beat.token})
        except RemoteError as exc:
            sink.emit("warning", message=f"Shared memory tools are unavailable: {exc.code}")
            return {}

        def call_tool(name, arguments):
            try:
                reply = self.client.post(beat.prefix + "tools/call", dict(
                    fencing_token=beat.token, name=sink.clean(name), arguments=sink.clean(arguments, keys=True)))
            except RemoteError:
                return tool_unavailable()
            return (True, reply["result"]) if reply["ok"] else (False, reply["error"])

        return dict(tools=catalog["tools"], tools_hint=catalog["hint"], call_tool=call_tool)

    def confirm_model(self, beat):
        if "model" not in self.features:
            return None
        for attempt in range(3):
            try:
                answer = self.client.post(beat.prefix + "model", {"fencing_token": beat.token})
                if isinstance(answer, dict) and "model" in answer:
                    return answer["model"]
                break
            except RemoteError as exc:
                if 0 < exc.status < 500 or attempt == 2:
                    break
                time.sleep(1)
        raise ModelUnavailable("Could not confirm the model for this run")

    def execute(self, run, lease):
        ident = run["id"]
        if "publish" not in self.features or not run.get("publish"):
            # Publishing is all or nothing: without the negotiated feature the run ends as in phase 1.
            run = {key: value for key, value in run.items() if key not in ("publish", "handoff")}
        handoff = run.get("handoff")
        # Construct the sink before validating the checkout so a local setup
        # error can still be reported with the current lease.
        sink = Buffer(self.client.token, self.config.home / "worktrees" / ident, self.config.home)
        beat = Heartbeat(self.client, ident, lease, sink, self.interval, steer_enabled="steer" in self.features)
        tree = handle = result = relay = None
        outcome = DriverOutcome("failed", error=dict(code="internal", message="Run did not finish"))
        status = "failed"
        beat.thread.start()
        try:
            location = self.workspace.location(ident)
            tree = self.workspace.prepare(run)
            driver = self.drivers.get(run["driver"])
            info = driver.probe() if driver else None
            if not info or not info.available:
                outcome = DriverOutcome("failed", error=dict(code="driver_unavailable", message="Driver unavailable"))
            elif not beat.lost.is_set():
                prompt = run["prompt"]
                if handoff and run["publish"].get("continue"):
                    prompt = self.workspace.handoff_hint(tree, handoff) + prompt
                sink.emit("run.started", driver=info.name, driver_version=info.version, model=run["model"],
                          base_sha=tree.base_sha, work_branch=run["work_branch"])
                options = self.tool_options(beat, sink)
                model = self.confirm_model(beat)
                if tree.kept:
                    sink.emit("warning", message="The local task branch had commits that are not on the remote. "
                              f"They are kept on branch {tree.kept}; this run starts from the remote.")
                if beat.lost.is_set() or beat.cancel.is_set() or beat.rejection is not None:
                    outcome = DriverOutcome("interrupted")
                else:
                    if model is not None:
                        try:
                            relay = ModelRelay(self.client, beat.prefix + "model/responses", beat.token)
                        except OSError:
                            raise ModelUnavailable("Could not start the local model relay") from None
                        sink.add_credential(relay.options["key"])
                    spec = RunSpec(ident, prompt, run["model"], run["policy"]["mode"], run["policy"]["timeout_s"],
                                   continuity_hint=run.get("continuity_hint", ""),
                                   model_relay=relay.options if relay else None, **options)
                    handle = driver.start(spec, location, sink)
                    outcome = self.wait_for_driver(handle, spec, beat, sink)
            if outcome.status == "completed":
                status = "succeeded"
            elif outcome.status == "interrupted" and beat.cancel.is_set():
                status = "cancelled"
            elif not outcome.error:
                outcome = DriverOutcome("failed", outcome.final_message, outcome.usage,
                                        dict(code="driver_failed", message="Driver stopped"))
        except Exception as exc:
            outcome = DriverOutcome("failed", error=dict(code=getattr(exc, "code", "internal"), message=str(exc)))
        finally:
            try:
                try:
                    if handle and handle.wait(0) is None:
                        handle.kill()
                finally:
                    if relay:
                        relay.close()
                if tree:
                    if beat.lost.is_set():
                        self.workspace.discard(tree)
                    else:
                        note = None
                        if handoff and status == "succeeded" and beat.rejection is None:
                            note = dict(handoff, run_id=ident, prompt=run["prompt"], driver=run["driver"],
                                        model=run["model"], clean=sink.clean,
                                        at=datetime.now(timezone.utc).isoformat(timespec="seconds"))
                        result = self.workspace.finalize(tree, outcome.final_message, note)
                        if tree.remote:
                            result.update(pushed=False, remote=tree.remote)
                            if note:
                                # The heartbeat thread is still running, so the lease holds during the push.
                                try:
                                    self.workspace.publish(tree, result["head_sha"])
                                    result["pushed"] = True
                                except WorkspaceError as exc:
                                    status = "failed"
                                    outcome = DriverOutcome("failed", outcome.final_message, outcome.usage,
                                                            dict(code=exc.code, message=str(exc)))
            except Exception as exc:
                status = "failed"
                code = exc.code if isinstance(exc, WorkspaceError) else "internal"
                outcome = DriverOutcome("failed", error=dict(code=code, message=str(exc)))
            finally:
                beat.close()
        if beat.lost.is_set():
            return
        try:
            sink.finish()
            while beat.rejection is None and sink.pending():
                beat.flush()
            if beat.rejection is not None:
                status = "failed"
                outcome = DriverOutcome("failed", error=dict(
                    code="protocol_error", message=f"Runner events rejected: {beat.rejection}"))
            answer = sink.clean(dict(fencing_token=beat.token, last_client_seq=beat.acked, status=status,
                                     error=outcome.error, usage=outcome.usage, result=result))
            if answer["error"]:
                answer["error"]["message"] = answer["error"]["message"][-8000:]
            while len(encode(answer)) > 200000 and answer["result"]:
                result = answer["result"]
                key = max(("diff_preview", "final_message"), key=lambda k: len(result[k]))
                result[key] = result[key][:len(result[key]) // 2]
            try:
                return beat.post("complete", answer)
            except RemoteError as exc:
                if lease_unavailable(exc) or not 400 <= exc.status < 500:
                    raise
                beat.flush()
                return beat.post("complete", dict(
                    fencing_token=beat.token, last_client_seq=beat.acked, status="failed",
                    error=dict(code="protocol_error", message=f"Runner result rejected: {exc}"),
                    usage=None, result=None))
        except RemoteError as exc:
            if not lease_unavailable(exc):
                raise

    @staticmethod
    def wait_for_driver(handle, spec, beat, sink=None):
        deadline = time.monotonic() + spec.timeout_s
        while True:
            if beat.lost.is_set() or time.monotonic() >= beat.deadline:
                beat.lost.set()
                handle.kill()
                return DriverOutcome("interrupted")
            for entry in beat.pop_steers():
                sid, msg = entry["id"], entry["message"]
                steer_fn = getattr(handle, "steer", None)
                if callable(steer_fn) and steer_fn(msg):
                    beat.ack_steer(sid)
                    if sink is not None:
                        sink.emit("run.steered", steer_id=sid, message=msg)
                else:
                    beat.ack_steer(sid)
                    if sink is not None:
                        sink.emit("warning", message="This driver does not support mid-run steering.")
            protocol_failed = beat.rejection is not None
            timed_out = time.monotonic() >= deadline
            if protocol_failed or timed_out or beat.cancel.is_set():
                handle.interrupt()
                grace = time.monotonic() + 10
                while not beat.lost.is_set() and time.monotonic() < grace:
                    result = handle.wait(0.1)
                    if result:
                        break
                else:
                    handle.kill()
                    result = DriverOutcome("interrupted")
                if timed_out:
                    return DriverOutcome("failed", result.final_message, result.usage,
                                         dict(code="timeout", message="Run exceeded its time limit"))
                return result
            outcome = handle.wait(0.1)
            if outcome:
                return outcome
