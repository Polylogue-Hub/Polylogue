import json
from pathlib import Path

from app.auth import session_hash
from test_workbench import WorkbenchTestCase


FIXTURES = Path(__file__).resolve().parents[2] / "runner/tests/fixtures/protocol"


def fixture(name):
    return json.loads((FIXTURES / (name + ".json")).read_text(encoding="utf8"))


class RunnerDeviceTests(WorkbenchTestCase):
    def test_hello_claim_and_token_checks(self):
        db = self.client.app.state.db
        runner_id = "rn_demo"
        token = runner_id + ".secret"
        with db.transaction():
            db.put("wb_runners", runner_id, dict(id=runner_id, name="Desktop", owner_id=self.owner[0],
                                                 revoked_at=None, _token_hash=session_hash(token)))
        headers = {"X-Polylogue-Runner": token}
        hello = fixture("hello_request")
        url = "/api/runner/v1/"
        self.assertEqual(self.client.post(url+"hello", json=hello).status_code, 401)
        self.assertEqual(self.client.post(url+"hello", headers=headers, json=dict(hello, protocol=2)).status_code, 409)
        reply = self.client.post(url+"hello", headers=headers, json=hello)
        self.assertEqual(reply.json()["limits"], fixture("hello_response")["limits"])
        self.assertEqual(self.client.post(url+"claim", json=fixture("claim_request"), headers=headers).json(),
                         {"agent_run": None})
        with db.transaction():
            user = db.get("users", self.owner[0])
            db.put("users", user["id"], dict(user, disabled=True))
        self.assertEqual(self.client.post(url+"claim", json={"wait_s": 0}, headers=headers).status_code, 401)



class RunnerUserTests(WorkbenchTestCase):
    def test_visibility_ownership_revocation_and_replay(self):
        room, _ = self.room([self.agent(self.owner)], guests=(self.alice, self.bob))
        self.ok("POST", room + "/start", self.owner)
        url = room + "/agent-runs"
        device = self.ok("POST", "/api/runners", self.alice, json={"name": "Device"})
        headers = {"X-Polylogue-Runner": device["token"]}
        hello = fixture("hello_request")
        self.client.post("/api/runner/v1/hello", headers=headers, json=hello).raise_for_status()
        spec = dict(runner_id=device["runner"]["id"], workspace_id=hello["workspaces"][0]["id"],
                    prompt="write notes", driver="mock", client_id="same")
        self.assertEqual(self.request("POST", url, self.owner, json=spec).status_code, 403)
        self.assertEqual(self.request("POST", url, self.outside, json=spec).status_code, 403)
        created = self.ok("POST", url, self.alice, json=spec)
        self.assertEqual(created, self.ok("POST", url, self.alice, json=spec))
        item = url + "/" + created["id"]
        self.assertEqual(self.ok("GET", item, self.bob)["id"], created["id"])
        self.assertEqual(self.request("GET", item, self.outside).status_code, 403)
        self.assertEqual(self.request("POST", item+"/cancel", self.bob).status_code, 403)
        self.assertEqual(self.ok("POST", item+"/cancel", self.owner)["status"], "cancelled")
        self.assertEqual(self.ok("GET", item+"/events?after_seq=1", self.alice)["events"][0]["seq"], 2)
        self.assertEqual(self.request("DELETE", "/api/runners/"+spec["runner_id"], self.owner).status_code, 403)
        self.ok("DELETE", "/api/runners/"+spec["runner_id"], self.alice)
        self.assertEqual(self.client.post("/api/runner/v1/hello", headers=headers, json=hello).status_code, 401)
