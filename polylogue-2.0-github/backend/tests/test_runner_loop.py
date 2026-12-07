"""Room HTTP API -> real supervisor -> mock driver -> Git -> room result."""
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from threading import Thread
from time import monotonic, sleep
from datetime import timedelta

from app.db import now
from app.runner_service import reap
from test_workbench import WorkbenchTestCase
from test_runner_api import fixture

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "runner"))
from polylogue_runner.client import Client, RemoteError
from polylogue_runner.config import Config
from polylogue_runner.drivers.mock import MockDriver
from polylogue_runner.supervisor import Supervisor
from polylogue_runner.workspace import git


class RunnerLoopTests(WorkbenchTestCase):
    def setUp(self):
        super().setUp()
        root = Path(self.enterContext(TemporaryDirectory()))
        self.repo = root / "repo"
        self.repo.mkdir()
        git(self.repo, "init", "-b", "main")
        (self.repo/"README").write_text("base")
        git(self.repo, "add", ".")
        git(self.repo, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-m", "baseline")
        self.base = git(self.repo, "rev-parse", "HEAD").stdout.strip()
        self.room_path, _ = self.room([self.agent(self.owner)])
        self.ok("POST", self.room_path+"/start", self.owner)
        self.url = self.room_path+"/agent-runs"
        device = self.ok("POST", "/api/runners", self.owner, json={"name":"Laptop"})
        cfg = Config(root/"runner")
        cfg.data.update(token=device["token"], server="https://testserver")
        self.spec = dict(workspace_id=cfg.add(self.repo, "repo", "main"), runner_id=device["runner"]["id"], driver="mock")
        (self.repo/".env").write_text("local only")
        self.device = Client(cfg.data, self.transport)
        self.supervisor = Supervisor(cfg, self.device, [MockDriver()], interval=0.05)
        self.supervisor.hello()

    def transport(self, path, payload, headers):
        res = self.client.post(path, json=payload, headers=headers)
        if not res.is_success:
            err = res.json()["error"]
            raise RemoteError(res.status_code, err["code"], err.get("detail"))
        return res.json()

    def create(self, prompt):
        self.run_id = self.ok("POST", self.url, self.owner, json=dict(self.spec, prompt=prompt))["id"]
        return self.url+"/"+self.run_id

    def test_success(self):
        url = self.create("hello")
        self.supervisor.run(once=True)
        run = self.ok("GET", url, self.owner)
        self.assertEqual(run["status"], "succeeded", run)
        events = self.ok("GET", url+"/events", self.owner)["events"]
        self.assertEqual([e["seq"] for e in events], list(range(1,len(events)+1)))
        self.assertEqual([e["type"] for e in events if e["type"].startswith("run.")],
                         ["run.queued","run.claimed","run.started","run.terminal"])
        result = run["result"]
        self.assertEqual(result["base_sha"], self.base)
        self.assertEqual(git(self.repo, "show", result["work_branch"]+":POLYLOGUE_MOCK.md").stdout, "hello")
        git(self.repo, "merge-base", "--is-ancestor", self.base, result["head_sha"])
        self.assertEqual(git(self.repo, "rev-parse", "HEAD").stdout.strip(), self.base)
        self.assertEqual(git(self.repo, "status", "--porcelain").stdout.strip(), "?? .env")
        self.assertFalse(self.supervisor.workspace.location(self.run_id).exists())

    def test_cancel_and_failure(self):
        queued = self.create("hello")
        self.assertEqual(self.ok("POST", queued+"/cancel", self.owner)["status"], "cancelled")
        url = self.create('mock:{"steps":[{"write":"note","content":"partial"},{"sleep":30}]}')
        worker = Thread(target=self.supervisor.run, kwargs={"once": True}, daemon=True)
        worker.start()
        until = monotonic()+15
        while monotonic() < until:
            events = self.ok("GET", url+"/events", self.owner)["events"]
            if any(e["type"] == "item.completed" for e in events):
                break
            sleep(0.03)
        self.ok("POST", url+"/cancel", self.owner)
        worker.join(15)
        self.assertFalse(worker.is_alive())
        run = self.ok("GET", url, self.owner)
        self.assertEqual(run["status"], "cancelled")
        self.assertEqual(git(self.repo, "show", run["work_branch"]+":note").stdout, "partial")
        url = self.create('mock:{"steps":[{"fail":{"code":"driver_failed","message":"boom"}}]}')
        self.supervisor.run(once=True)
        self.assertEqual(self.ok("GET", url, self.owner)["error"]["message"], "boom")

    def test_expiry_rejects_old_events_and_completion(self):
        url = self.create("hello")
        claim = self.device.post("claim", {"wait_s":0})
        self.assertEqual(claim["agent_run"]["id"], self.run_id)
        reap(self.client.app.state.db, now()+timedelta(seconds=61))
        before = self.ok("GET", url, self.owner)
        self.assertEqual(before["error"]["code"], "runner_lost")
        for path, payload in [("events", fixture("events_request")), ("complete", fixture("complete_request"))]:
            with self.assertRaises(RemoteError) as error:
                self.device.post("agent-runs/"+self.run_id+"/"+path, payload)
            self.assertEqual((error.exception.status, error.exception.code), (409, "lease_lost"))
        self.assertEqual(before, self.ok("GET", url, self.owner))


    def test_event_and_completion_replay_over_http(self):
        url = self.create("replay")
        self.device.post("claim", {"wait_s": 0})
        prefix = "agent-runs/"+self.run_id+"/"
        batch = fixture("events_request")
        bad = dict(batch, events=[batch["events"][1]])
        with self.assertRaises(RemoteError) as gap:
            self.device.post(prefix+"events", bad)
        self.assertEqual(gap.exception.detail["expected"], 1)
        self.device.post(prefix+"events", batch)
        before = self.ok("GET", url+"/events", self.owner)
        self.device.post(prefix+"events", batch)
        self.assertEqual(before, self.ok("GET", url+"/events", self.owner))
        complete = fixture("complete_request")
        stored = self.device.post(prefix+"complete", complete)
        self.assertEqual(stored, self.device.post(prefix+"complete", complete))
        with self.assertRaises(RemoteError) as closed:
            self.device.post(prefix+"complete", dict(complete, status="failed"))
        self.assertEqual(closed.exception.code, "run_closed")


    def test_websocket_reconnect_snapshot_and_limits(self):
        from test_workbench import ORIGIN
        path = ORIGIN.replace("https:", "wss:")+self.room_path.replace("/api/sessions", "/ws/sessions")
        headers = {"Cookie": f"rt_session={self.owner[1]}", "Origin": ORIGIN}
        with self.client.websocket_connect(path, headers=headers) as ws:
            self.assertEqual(ws.receive_json()["agent_runs"], [])
            ws.receive_json()  # presence
            url = self.create("queued")
            self.assertEqual(ws.receive_json()["event"]["type"], "run.queued")
            self.assertEqual(ws.receive_json()["agent_run"]["id"], self.run_id)
        with self.client.websocket_connect(path, headers=headers) as ws:
            self.assertEqual(ws.receive_json()["agent_runs"][0]["id"], self.run_id)
        for changes, expected in [({"driver": "missing"}, "driver_unavailable"),
                                  ({"workspace_id": "missing"}, "workspace_unknown"),
                                  ({"base_ref": "../bad"}, "invalid_branch")]:
            reply = self.request("POST", self.url, self.owner, json=dict(self.spec, prompt="test") | changes)
            self.assertEqual(reply.json()["error"]["code"], expected)
        self.create("second")
        self.create("third")
        reply = self.request("POST", self.url, self.owner, json=dict(self.spec, prompt="fourth"))
        self.assertEqual(reply.json()["error"]["code"], "too_many_runs")
        self.ok("DELETE", self.room_path, self.owner)
        self.assertFalse(self.client.app.state.db.run_events(url.rsplit("/", 1)[1]))


    def test_rejected_events_finish_with_protocol_error_and_keep_produced_files(self):
        url = self.create('mock:{"steps":[{"write":"note","content":"partial"},{"command":"x","exit_code":"1"}]}')
        self.supervisor.run(once=True)
        run = self.ok("GET", url, self.owner)
        self.assertEqual(run["status"], "failed")
        self.assertEqual(run["error"]["code"], "protocol_error")
        self.assertIn("invalid_request", run["error"]["message"])
        events = self.ok("GET", url+"/events", self.owner)["events"]
        self.assertEqual(events[-1]["type"], "run.terminal")
        self.assertEqual(git(self.repo, "show", run["work_branch"]+":note").stdout, "partial")

    def test_failed_active_heartbeat_finalizes_at_last_accepted_cursor(self):
        from unittest.mock import patch
        original = self.supervisor.drivers["mock"].start

        def start(spec, cwd, sink):
            handle = original(spec, cwd, sink)
            until = monotonic() + 5
            while monotonic() < until:
                if self.ok("GET", url, self.owner)["status"] == "running":
                    break
                sleep(0.03)
            sink.emit("item.completed", item=dict(id="invalid", kind="command", title="bad command",
                                                  status="completed", exit_code="1"))
            return handle

        url = self.create('mock:{"steps":[{"sleep":30}]}')
        with patch.object(self.supervisor.drivers["mock"], "start", start):
            self.supervisor.run(once=True)
        run = self.ok("GET", url, self.owner)
        self.assertEqual(run["status"], "failed")
        self.assertEqual(run["error"]["code"], "protocol_error")
        history = self.ok("GET", url+"/events", self.owner)["events"]
        self.assertEqual([e["type"] for e in history], ["run.queued", "run.claimed", "run.started", "run.terminal"])
