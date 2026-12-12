"""Runner-side prototype tests for Issue #10:
- Mid-run steering (CodexHandle.steer JSON-RPC turn/steer + MockHandle + Supervisor heartbeat)
- Multi-slot parallel execution (Supervisor slots > 1)
"""
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import threading
import time
import unittest

from polylogue_runner.config import Config
from polylogue_runner.drivers.codex import CodexHandle
from polylogue_runner.drivers.jsonrpc import Writer
from polylogue_runner.drivers.mock import MockDriver
from polylogue_runner.supervisor import Supervisor
from polylogue_runner.workspace import Workspaces, git


def _init_repo(path: Path):
    path.mkdir(parents=True, exist_ok=True)
    git(path, "init", "-b", "main")
    git(path, "config", "user.name", "Test")
    git(path, "config", "user.email", "test@example.com")
    (path / "README.md").write_text("hello\n", encoding="utf8")
    git(path, "add", "README.md")
    git(path, "commit", "-m", "init")


class SteerServer:
    def __init__(self, run_spec):
        self.token = "rn.secret"
        self.run_spec = run_spec
        self.claimed = False
        self.events = []
        self.acked_steers = []
        self.completed = None
        self.sent_steer = False

    def post(self, path, payload):
        if path == "hello":
            return {"features": ["steer"]}
        if path == "claim":
            if self.claimed:
                return {"agent_run": None}
            self.claimed = True
            return {"agent_run": self.run_spec, "lease": {"fencing_token": 1, "ttl_s": 60}}
        if path.endswith("/events"):
            self.events.extend(payload["events"])
            if payload.get("acked_steer_id"):
                self.acked_steers.append(payload["acked_steer_id"])
            steers = []
            if not self.sent_steer:
                self.sent_steer = True
                steers = [{"id": 1, "message": "改写为简洁说明", "by_name": "Host"}]
            elif 1 not in self.acked_steers:
                steers = [{"id": 1, "message": "改写为简洁说明", "by_name": "Host"}]
            acked = max((e["client_seq"] for e in self.events), default=0)
            return {"acked_client_seq": acked, "cancel_requested": False, "lease_ttl_s": 60, "steers": steers}
        if path.endswith("/complete"):
            self.completed = payload
            return {"status": payload["status"]}
        raise AssertionError(f"Unexpected path {path}")


class MultiSlotServer:
    def __init__(self, runs):
        self.token = "rn.secret"
        self.queue = list(runs)
        self.lock = threading.Lock()
        self.hello_slots = []
        self.active_during_run = []
        self.running = set()
        self.completed = []
        self.all_done = threading.Event()
        self.total = len(runs)

    def post(self, path, payload):
        with self.lock:
            if path == "hello":
                self.hello_slots.append(payload["slots"])
                return {"features": []}
            if path == "claim":
                if self.queue:
                    job = self.queue.pop(0)
                    self.running.add(job["id"])
                    self.active_during_run.append(len(self.running))
                    return {"agent_run": job, "lease": {"fencing_token": 1, "ttl_s": 60}}
        if path == "claim":
            self.all_done.wait(0.1)
            return {"agent_run": None}
        if path.endswith("/events"):
            acked = max((e["client_seq"] for e in payload["events"]), default=0)
            return {"acked_client_seq": acked, "cancel_requested": False, "lease_ttl_s": 60}
        if path.endswith("/complete"):
            run_id = path.split("/")[1]
            with self.lock:
                self.running.discard(run_id)
                self.completed.append((run_id, payload["status"]))
                if len(self.completed) >= self.total:
                    self.all_done.set()
            return {"status": payload["status"]}
        raise AssertionError(f"Unexpected path {path}")


class RunnerFourDimensionTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.repo = self.root / "repo"
        _init_repo(self.repo)
        self.config = Config(self.root / "home")
        self.ws_id = self.config.add(self.repo, "demo", "main")

    def test_mid_run_steer_reaches_mock_driver_and_acks(self):
        run_id = "arun_" + "a" * 32
        prompt = "mock:" + json.dumps({"steps": [{"sleep": 1.2}, {"message": "done"}]})
        spec = {
            "id": run_id, "session_id": "r1", "driver": "mock", "model": None,
            "workspace_id": self.ws_id, "base_ref": "main",
            "work_branch": "polylogue/arun/" + run_id[-8:],
            "policy": {"mode": "workspace_write", "timeout_s": 60},
            "attempt": 1, "prompt": prompt,
        }
        server = SteerServer(spec)
        sup = Supervisor(self.config, server, [MockDriver()], Workspaces(self.config), interval=0.05)
        sup.run(once=True)

        self.assertIsNotNone(server.completed)
        self.assertEqual(server.completed["status"], "succeeded")
        self.assertIn(1, server.acked_steers)
        steered_events = [e for e in server.events if e["type"] == "run.steered"]
        self.assertEqual(len(steered_events), 1)
        self.assertEqual(steered_events[0]["message"], "改写为简洁说明")
        messages = [e["item"]["text"] for e in server.events
                    if e["type"] == "item.completed" and e["item"]["kind"] == "agent_message"]
        self.assertTrue(any("[steered] 改写为简洁说明" in m for m in messages))

    def test_codex_handle_steer_emits_turn_steer_jsonrpc(self):
        # Lightweight unit check on CodexHandle.steer without launching an external binary
        buf = io.BytesIO()
        handle = CodexHandle.__new__(CodexHandle)
        handle.lock = threading.RLock()
        handle.done = threading.Event()
        handle.interrupted = False
        handle.pending_steers = []
        handle.thread_id = "thr_1"
        handle.turn_id = "turn_1"
        handle.writer = Writer(buf)

        self.assertTrue(handle.steer("focus on tests"))
        frame = json.loads(buf.getvalue().decode("utf8").strip())
        self.assertEqual(frame["method"], "turn/steer")
        self.assertEqual(frame["params"], {
            "threadId": "thr_1", "expectedTurnId": "turn_1", "input": "focus on tests",
        })

    def test_multi_slot_supervisor_runs_two_tasks_in_parallel(self):
        runs = []
        for ch in ("b", "c"):
            rid = "arun_" + ch * 32
            runs.append({
                "id": rid, "session_id": "r1", "driver": "mock", "model": None,
                "workspace_id": self.ws_id, "base_ref": "main",
                "work_branch": "polylogue/arun/" + rid[-8:],
                "policy": {"mode": "workspace_write", "timeout_s": 60},
                "attempt": 1,
                "prompt": "mock:" + json.dumps({"steps": [{"sleep": 0.4}, {"message": f"ok-{ch}"}]}),
            })
        server = MultiSlotServer(runs)
        sup = Supervisor(self.config, server, [MockDriver()], Workspaces(self.config), interval=0.05, slots=2)
        thread = threading.Thread(target=sup.run, kwargs={"once": False}, daemon=True)
        thread.start()
        try:
            self.assertTrue(server.all_done.wait(15), "Two parallel runs should finish promptly")
        finally:
            sup.stop.set()
            thread.join(5)
        self.assertEqual(server.hello_slots[0], 2)
        self.assertGreaterEqual(max(server.active_during_run), 2, "Both runs should be active concurrently")
        self.assertEqual({status for _, status in server.completed}, {"succeeded"})
