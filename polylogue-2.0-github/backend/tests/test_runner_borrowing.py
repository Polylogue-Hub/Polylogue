from app import runner_service as service
from test_runner_agents import RunnerAgentCase


class BorrowingCase(RunnerAgentCase):
    def setUp(self):
        super().setUp()
        self.db = self.client.app.state.db
        self.room_id = self.session["id"]
        self.model_id = self.db.list("wb_agents")[0]["id"]
        self.borrow = dict(self.spec, borrow_model_id=self.model_id)
        self.ok("POST", self.room_path + "/start", self.owner)

    def update_record(self, collection, ident, **changes):
        with self.db.transaction():
            self.db.put(collection, ident, self.db.get(collection, ident) | changes)

    def negotiate(self, enabled=True):
        self.report(self.device, dict(self.hello, features=["model"] if enabled else []))

    def save_borrower(self):
        self.negotiate()
        return self.ok("POST", self.url, self.alice, json=self.borrow)

    def enqueue(self, agent, **fields):
        return self.ok("POST", f"{self.url}/{agent['id']}/runs", self.alice,
                       json=dict(prompt="Review the task", **fields))

    def device_post(self, path, body):
        return self.client.post("/api/runner/v1/" + path, json=body,
                                headers={"X-Polylogue-Runner": self.device["token"]})

    def claim(self):
        response = self.device_post("claim", {"wait_s": 0})
        response.raise_for_status()
        return response.json()


class RunnerBorrowingTests(BorrowingCase):
    def test_save_checks_runner_availability_and_protocol_in_order(self):
        self.update_record("wb_agents", self.model_id, shared=False, provider_id="anthropic")
        self.error("POST", self.url, self.alice, 400, "runner_outdated", json=self.borrow)
        self.negotiate()
        self.error("POST", self.url, self.alice, 400, "borrow_unavailable", json=self.borrow)
        self.update_record("wb_agents", self.model_id, shared=True)
        self.error("POST", self.url, self.alice, 400, "borrow_protocol", json=self.borrow)
        self.update_record("wb_agents", self.model_id, provider_id="compatible")
        agent = self.ok("POST", self.url, self.alice, json=dict(self.borrow, model="local"))
        self.assertIsNone(agent["model"])
        self.assertEqual(agent["borrow_model"], dict(id=self.model_id, name="Agent", model="test-model",
                                                    owner_id=self.owner[0], owner_name="Host"))
        with self.db.transaction():
            self.db.delete("wb_agents", self.model_id)
        current, = self.ok("GET", self.url, self.alice)
        self.assertEqual(current["borrow_model"], dict(id=self.model_id, name=None, model=None,
                                                      owner_id=None, owner_name=None))
        local = self.ok("PUT", f"{self.url}/{agent['id']}", self.alice, json=dict(self.spec, model="local"))
        self.assertIsNone(local["borrow_model"])
        self.assertEqual(local["model"], "local")

    def test_enqueue_checks_availability_before_both_budget_limits(self):
        agent = self.save_borrower()
        path = f"{self.url}/{agent['id']}/runs"
        body = {"prompt": "Review"}
        self.update_record("wb_rooms", self.room_id, budget_cny=0)
        self.update_record("wb_agents", self.model_id, shared=False)
        self.error("POST", path, self.alice, 400, "borrow_unavailable", json=body)
        self.update_record("wb_agents", self.model_id, shared=True)
        self.error("POST", path, self.alice, 409, "budget_exhausted", json=body)
        self.update_record("wb_rooms", self.room_id, budget_cny=None)
        self.update_record("wb_agents", self.model_id, monthly_budget_cny=0)
        self.error("POST", path, self.alice, 409, "budget_exhausted", json=body)
        self.assertEqual(self.db.list(service.RUNS), [])

    def test_claim_preserves_wire_shape_and_model_query_uses_snapshot(self):
        agent = self.save_borrower()
        run = self.enqueue(agent)
        self.assertEqual(run["borrowed_model"], agent["borrow_model"])
        self.assertNotIn("_model_requests", run)
        self.update_record("wb_agents", self.model_id, name="Renamed", model="new-model")
        claim = self.claim()
        self.assertEqual(claim["agent_run"]["model"], "test-model")
        self.assertNotIn("borrowed_model", claim["agent_run"])
        path = f"agent-runs/{run['id']}/model"
        token = claim["lease"]["fencing_token"]
        self.assertEqual(self.device_post(path, {"fencing_token": token + 1}).status_code, 409)
        self.assertEqual(self.device_post(path, {"fencing_token": token}).json(), {
            "model": dict(model="test-model", name="Agent", owner_name="Host")})

    def test_old_runner_skips_queued_borrowing_and_can_claim_direct_run(self):
        run = self.enqueue(self.save_borrower())
        self.report(self.device, self.hello)
        direct = self.ok("POST", self.room_path + "/agent-runs", self.alice, json={
            key: self.spec[key] for key in ("runner_id", "workspace_id", "driver")} | {"prompt": "Local"})
        self.assertIsNone(direct["borrowed_model"])
        claim = self.claim()
        self.assertEqual(claim["agent_run"]["id"], direct["id"])
        self.assertEqual(self.db.get(service.RUNS, run["id"])["error"]["code"], "runner_outdated")
        self.assertEqual(self.device_post(f"agent-runs/{direct['id']}/model",
                                        {"fencing_token": claim["lease"]["fencing_token"]}).json(), {"model": None})
