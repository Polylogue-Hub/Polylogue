from io import BytesIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from app import runner_gateway as gateway, runner_service as service
import test_runner_handoff as handoff
from test_runner_api import fixture
from test_workbench import SECRET, WorkbenchTestCase


class BorrowedModelLoopTests(WorkbenchTestCase):
    fake = False
    transport = handoff.HandoffLoopTests.transport

    def setUp(self):
        super().setUp()
        root = Path(self.enterContext(TemporaryDirectory())).resolve()
        _, repo, _ = handoff.support.testbed(root)
        self.model = self.agent(self.owner, model="borrowed-upstream")
        self.room_path, room = self.room([self.model], guests=(self.alice,))
        self.rid = room["id"]
        self.ok("POST", self.room_path + "/start", self.owner)
        self.db = self.client.app.state.db
        self.member = handoff.Member(self, self.alice, repo, root / "runner")
        self.member.supervisor.client.stream_transport = self.stream_transport
        self.agent_url = self.room_path + "/runner-agents"
        self.spec = self.member.spec | dict(name="Borrower", role="Run the requested model step.",
                                           borrow_model_id=self.model["id"])
        self.forwarded = []

    def stream_transport(self, path, body, headers):
        self.forwarded.append((path, json.loads(body), headers))
        response = self.client.post(path, content=body, headers=headers)
        return response.status_code, response.headers.get("content-type", "application/json"), [response.content]

    def enqueue(self):
        runner_agent = self.ok("POST", self.agent_url, self.alice, json=self.spec)
        return self.ok("POST", f"{self.agent_url}/{runner_agent['id']}/runs", self.alice,
                       json={"prompt": 'mock:{"steps":[{"model":"hello"}]}'})

    def status(self, run_id):
        return self.ok("GET", f"{self.room_path}/agent-runs/{run_id}", self.alice)

    def test_runs_via_borrowed_model_and_bills_owner(self):
        run = self.enqueue()
        stream = BytesIO(b"".join(b"data: " + json.dumps(event).encode() + b"\n\n"
                                  for event in gateway.FAKE_EVENTS))
        with patch.object(gateway, "open_upstream", return_value=(200, stream)) as upstream:
            self.member.supervisor.run(once=True)
        outcome = self.status(run["id"])
        self.assertEqual(outcome["status"], "succeeded", outcome["error"])
        self.assertEqual(outcome["result"]["final_message"], "（本地测试）借用模型的回复")
        _, local_body, headers = self.forwarded[0]
        self.assertEqual(local_body, dict(model="borrowed-upstream", input="hello", store=True, stream=False))
        self.assertEqual(headers["X-Polylogue-Runner"], self.member.token)
        self.assertEqual(headers["X-Polylogue-Fencing"], "1")
        self.assertNotIn("X-Codex-Turn-Metadata", headers)
        model, key, body = upstream.call_args.args
        self.assertEqual((model["id"], key), (self.model["id"], SECRET))
        self.assertEqual(json.loads(body), dict(model="borrowed-upstream", input="hello", store=False, stream=True))
        usage, = self.db.list("wb_usage")
        self.assertEqual((usage["owner_id"], usage["caller_id"], usage["run_id"]),
                         (self.owner[0], self.alice[0], run["id"]))

    def test_unshared_after_enqueue_fails_before_upstream(self):
        run = self.enqueue()
        with self.db.transaction():
            model = self.db.get("wb_agents", self.model["id"])
            self.db.put("wb_agents", model["id"], model | dict(shared=False))
        with patch.object(gateway, "open_upstream") as upstream:
            self.member.supervisor.run(once=True)
        upstream.assert_not_called()
        outcome = self.status(run["id"])
        self.assertEqual(outcome["status"], "failed")
        self.assertIn("model_revoked", outcome["error"]["message"])
        self.assertEqual(self.db.list("wb_usage"), [])

    def test_exhausted_budget_after_enqueue_fails_as_usage_limit(self):
        run = self.enqueue()
        with self.db.transaction():
            room = self.db.get("wb_rooms", self.rid)
            self.db.put("wb_rooms", self.rid, room | dict(budget_cny=0))
        with patch.object(gateway, "open_upstream") as upstream:
            self.member.supervisor.run(once=True)
        upstream.assert_not_called()
        outcome = self.status(run["id"])
        self.assertEqual((outcome["status"], outcome["error"]["code"]), ("failed", "usage_limit"))
        self.assertIn("budget_exhausted", outcome["error"]["message"])
        self.assertEqual(self.db.list("wb_usage"), [])

    def test_legacy_runner_cannot_save_or_claim_a_borrowed_model(self):
        run = self.enqueue()
        device = self.member.supervisor.client
        saved = self.db.get(service.RUNNERS, self.spec["runner_id"])
        # A legacy Runner reports the same workspace and omits the capability field.
        hello = fixture("hello_request_publish")
        hello.update({key: saved[key] for key in ("drivers", "workspaces")})
        device.post("hello", hello)
        other = self.request("POST", self.agent_url, self.alice, json=self.spec | dict(name="Other"))
        self.assertEqual((other.status_code, other.json()["error"]["code"]), (400, "runner_outdated"))
        self.assertEqual(device.post("claim", {"wait_s": 0}), {"agent_run": None})
        outcome = self.status(run["id"])
        self.assertEqual((outcome["status"], outcome["error"]["code"]), ("failed", "runner_outdated"))
