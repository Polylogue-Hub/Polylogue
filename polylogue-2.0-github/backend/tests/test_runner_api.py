import json
from pathlib import Path

from app.auth import session_hash
from tests.test_workbench import WorkbenchTestCase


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
