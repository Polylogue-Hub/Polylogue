"""Protocol v1 additions for phase 2: feature negotiation and the optional publish fields."""
from pydantic import ValidationError

from app import runner_models as m
from test_runner_api import fixture
from test_workbench import WorkbenchTestCase


class PublishProtocolTests(WorkbenchTestCase):
    def device(self, user, name="Laptop"):
        made = self.ok("POST", "/api/runners", user, json={"name": name})
        return made["runner"]["id"], {"X-Polylogue-Runner": made["token"]}

    def hello(self, headers, payload):
        return self.client.post("/api/runner/v1/hello", headers=headers, json=payload)

    def test_phase1_hello_is_accepted_and_the_feature_is_offered(self):
        ident, headers = self.device(self.owner)
        reply = self.hello(headers, fixture("hello_request"))
        self.assertEqual(reply.status_code, 200, reply.text)
        self.assertEqual(reply.json()["features"], ["publish"])
        self.assertEqual(set(reply.json()), set(fixture("hello_response_publish")))
        self.assertEqual(reply.json()["limits"], fixture("hello_response")["limits"])
        stored = self.ok("GET", "/api/runners", self.owner)[0]
        self.assertEqual(stored["id"], ident)
        self.assertIsNone(stored["workspaces"][0]["remote"])

    def test_workspace_remote_is_stored_for_the_owner(self):
        _, headers = self.device(self.owner)
        payload = fixture("hello_request_publish")
        self.assertEqual(self.hello(headers, payload).status_code, 200)
        spaces = self.ok("GET", "/api/runners", self.owner)[0]["workspaces"]
        self.assertEqual(spaces, payload["workspaces"])
        self.assertEqual(spaces[0]["remote"], {"name": "origin", "id": "github.com/polylogue-hub/polylogue"})
        self.assertIsNone(spaces[1]["remote"])

    def test_unknown_fields_are_still_rejected(self):
        _, headers = self.device(self.owner)
        payload = fixture("hello_request_publish")
        payload["workspaces"][0]["remote"]["url"] = "https://example.invalid/secret.git"
        self.assertEqual(self.hello(headers, payload).status_code, 400)
        payload = fixture("hello_request")
        payload["workspaces"][0]["path"] = "/home/someone/project"
        self.assertEqual(self.hello(headers, payload).status_code, 400)

    def test_result_and_error_models(self):
        old = m.Complete.model_validate(fixture("complete_request")).model_dump()
        self.assertEqual((old["result"]["pushed"], old["result"]["remote"], old["result"]["handoff_path"]),
                         (False, None, None))
        new = m.Complete.model_validate(fixture("complete_request_publish")).model_dump()
        self.assertEqual(new["result"], fixture("complete_request_publish")["result"])
        failed = m.Complete.model_validate(fixture("complete_request_push_failed"))
        self.assertEqual((failed.error.code, failed.result.pushed), ("push_failed", False))
        m.Failure.model_validate({"code": "remote_unavailable", "message": "no route"})
        for broken in ({"pushed": "yes"}, {"handoff_path": ""}, {"force": True}):
            with self.subTest(broken=broken), self.assertRaises(ValidationError):
                m.Result.model_validate(fixture("complete_request_publish")["result"] | broken)
        with self.assertRaises(ValidationError):
            m.Failure.model_validate({"code": "pushed_anyway", "message": ""})
