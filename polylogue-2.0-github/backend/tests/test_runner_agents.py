from copy import deepcopy
from datetime import timedelta
from unittest.mock import patch

from app import runner_service as service
from app.db import now
from test_runner_api import fixture
from test_workbench import WorkbenchTestCase


class RunnerAgentCase(WorkbenchTestCase):
    def setUp(self):
        super().setUp()
        self.room_path, self.session = self.room([self.agent(self.owner)], guests=(self.alice, self.bob))
        self.url = self.room_path + "/runner-agents"
        self.device, self.hello, self.spec = self.register_runner(self.alice)

    def register_runner(self, user):
        device = self.ok("POST", "/api/runners", user, json={"name": "Laptop"})
        hello = fixture("hello_request_publish")
        self.report(device, hello)
        spec = dict(runner_id=device["runner"]["id"], workspace_id=hello["workspaces"][0]["id"],
                    driver="mock", name="Plan", role="  Plan the change.  ")
        return device, hello, spec

    def report(self, device, hello):
        self.client.post("/api/runner/v1/hello", headers={"X-Polylogue-Runner": device["token"]},
                         json=hello).raise_for_status()

    def error(self, method, path, actor, status, code=None, **kwargs):
        response = self.request(method, path, actor, **kwargs)
        self.assertEqual(response.status_code, status, response.text)
        if code is not None:
            self.assertEqual(response.json()["error"]["code"], code)


class RunnerAgentManagementTests(RunnerAgentCase):
    def test_manage_in_lobby_and_broadcast_snapshot(self):
        state = self.client.app.state.workbench
        with patch.object(state, "send", wraps=state.send) as send:
            response = self.request("POST", self.url, self.alice, json=self.spec)
            self.assertEqual(response.status_code, 201, response.text)
            agent = response.json()
            self.assertEqual(agent["role"], "Plan the change.")
            self.assertEqual(agent["owner_name"], "Alice")
            self.assertEqual(agent["runner_name"], "Laptop")
            self.assertTrue(agent["online"])
            self.assertIsNone(agent["model"])
            self.assertEqual(agent["workspace_name"], self.hello["workspaces"][0]["name"])
            self.assertEqual(agent["remote_id"], self.hello["workspaces"][0]["remote"]["id"])
            self.assertEqual(self.ok("GET", self.url, self.bob), [agent])
            room = state.db.get("wb_rooms", self.session["id"])
            self.assertEqual(state.snapshot(room, self.bob[0])["runner_agents"], [agent])
            send.assert_called_once_with(room["id"], {"type": "runner_agents", "runner_agents": [agent]})
            path = f"{self.url}/{agent['id']}"
            edited = self.ok("PUT", path, self.alice, json=dict(self.spec, model="test", name="Review"))
            self.assertEqual((edited["name"], edited["model"], edited["created_at"]),
                             ("Review", "test", agent["created_at"]))
            send.assert_called_with(room["id"], {"type": "runner_agents", "runner_agents": [edited]})
            self.assertEqual(self.request("DELETE", path, self.alice).status_code, 204)
            send.assert_called_with(room["id"], {"type": "runner_agents", "runner_agents": []})
        self.assertEqual(self.ok("GET", self.url, self.bob), [])

    def test_validation_names_and_limit(self):
        for change in ({"name": ""}, {"name": "a" * 17}, {"name": "two words"}, {"name": "a\nb"},
                       {"name": "@foo"}, {"name": "x\u00a0y"}, {"role": "   "}, {"role": "x" * 2001},
                       {"model": ""}, {"model": 4}, {"owner_id": self.bob[0]}):
            with self.subTest(change=change):
                self.error("POST", self.url, self.alice, 400, json=self.spec | change)
        first = self.ok("POST", self.url, self.alice, json=dict(self.spec, role="x" * 2000))
        self.error("POST", self.url, self.alice, 409, "duplicate", json=self.spec)
        _, _, b = self.register_runner(self.bob)
        other = self.ok("POST", self.url, self.bob, json=b)
        self.assertEqual(self.ok("GET", self.url, self.owner), [first, other])
        for n in range(7):
            self.ok("POST", self.url, self.alice, json=dict(self.spec, name=f"Plan{n}"))
        self.error("POST", self.url, self.alice, 400, "agent_limit", json=dict(self.spec, name="Extra"))
        self.error("PUT", f"{self.url}/{first['id']}", self.alice, 409, "duplicate",
                   json=dict(self.spec, name="Plan0"))

    def test_membership_ownership_and_runner_configuration(self):
        first = self.ok("POST", self.url, self.alice, json=self.spec)
        path = f"{self.url}/{first['id']}"
        for method, target in (("GET", self.url), ("POST", self.url), ("PUT", path), ("DELETE", path)):
            self.error(method, target, self.outside, 403, "forbidden", json=self.spec)
        for method in ("PUT", "DELETE"):
            self.error(method, path, self.bob, 404, "not_found", json=self.spec)
            self.error(method, self.url + "/missing", self.alice, 404, "not_found", json=self.spec)
        other_room, _ = self.room([self.agent(self.owner)], guests=(self.alice,))
        self.error("DELETE", f"{other_room}/runner-agents/{first['id']}", self.alice, 404, "not_found")
        self.error("POST", self.url, self.bob, 403, "forbidden", json=self.spec)
        self.error("POST", self.url, self.alice, 403, "forbidden", json=dict(self.spec, runner_id="missing"))
        _, _, b = self.register_runner(self.bob)
        self.error("PUT", path, self.alice, 403, "forbidden", json=dict(self.spec, runner_id=b["runner_id"]))
        self.error("PUT", path, self.alice, 400, "workspace_unknown", json=dict(self.spec, workspace_id="missing"))
        self.error("PUT", path, self.alice, 400, "driver_unavailable", json=dict(self.spec, driver="missing"))
        self.ok("DELETE", "/api/runners/" + self.spec["runner_id"], self.alice)
        self.error("PUT", path, self.alice, 403, "forbidden", json=self.spec)
        view, = self.ok("GET", self.url, self.alice)
        self.assertEqual([view[k] for k in ("runner_name", "workspace_name", "remote_id", "online")],
                         [None, None, None, False])
        self.assertEqual(self.request("DELETE", path, self.alice).status_code, 204)

    def test_offline_driver_and_missing_workspace_views(self):
        hello = deepcopy(self.hello)
        next(d for d in hello["drivers"] if d["name"] == "mock")["available"] = False
        self.report(self.device, hello)
        db = self.client.app.state.db
        with db.transaction():
            runner = db.get(service.RUNNERS, self.spec["runner_id"])
            db.put(service.RUNNERS, runner["id"], dict(runner, last_seen_at=(now() - timedelta(minutes=2)).isoformat()))
        agent = self.ok("POST", self.url, self.alice, json=self.spec)
        self.assertFalse(agent["online"])
        self.report(self.device, dict(hello, workspaces=[]))
        view, = self.ok("GET", self.url, self.alice)
        self.assertEqual([view[k] for k in ("runner_name", "workspace_name", "remote_id", "online")],
                         ["Laptop", None, None, False])

    def test_removed_members_are_hidden_and_room_deletion_purges_records(self):
        first = self.ok("POST", self.url, self.alice, json=self.spec)
        self.ok("DELETE", f"{self.room_path}/members/{self.alice[0]}", self.owner)
        self.assertEqual(self.ok("GET", self.url, self.bob), [])
        self.error("GET", self.url, self.alice, 403, "forbidden")
        db = self.client.app.state.db
        self.assertIsNotNone(db.get(service.AGENTS, first["id"]))
        self.ok("DELETE", self.room_path, self.owner)
        self.assertIsNone(db.get(service.AGENTS, first["id"]))


class RunnerAgentLaunchTests(RunnerAgentCase):
    def setUp(self):
        super().setUp()
        self.agent_record = self.ok("POST", self.url, self.alice, json=dict(self.spec, model="test-model"))
        self.path = f"{self.url}/{self.agent_record['id']}"
        self.run_url = self.path + "/runs"
        self.direct = self.room_path + "/agent-runs"

    def claim(self):
        response = self.client.post("/api/runner/v1/claim", json={"wait_s": 0},
                                    headers={"X-Polylogue-Runner": self.device["token"]})
        response.raise_for_status()
        return response.json()["agent_run"]

    def start_room(self):
        self.ok("POST", self.room_path + "/start", self.owner)

    def direct_spec(self, **fields):
        return {key: self.spec[key] for key in ("runner_id", "workspace_id", "driver")} | fields

    def test_dispatch_keeps_exact_prompt_and_original_role_after_edit_and_delete(self):
        prompt = "Write the plan.\nKeep the second line."
        self.error("POST", self.run_url, self.alice, 409, "lobby", json={"prompt": prompt})
        self.start_room()
        response = self.request("POST", self.run_url, self.alice, json={"prompt": prompt, "client_id": "once"})
        self.assertEqual(response.status_code, 201, response.text)
        run = response.json()
        self.assertEqual(run["prompt"], prompt)
        for key in ("runner_id", "workspace_id", "driver", "model"):
            self.assertEqual(run[key], self.agent_record[key])
        self.assertEqual(run["base_ref"], self.session.get("base_branch") or "main")
        self.assertEqual(run["policy"], {"mode": "workspace_write", "timeout_s": 1800})
        self.ok("PUT", self.path, self.alice, json=dict(self.spec, name="Changed", role="New"))
        self.ok("DELETE", self.path, self.alice)
        self.assertEqual(self.ok("POST", self.run_url, self.alice, json={"prompt": prompt, "client_id": "once"}), run)
        self.assertEqual(self.ok("POST", self.direct, self.alice, json=self.direct_spec(prompt="retry", client_id="once")), run)
        received = self.claim()
        self.assertEqual(received["prompt"], prompt + "\n\n---\n你在这个任务里的角色：Plan\n分工说明：\nPlan the change.")
        self.assertNotIn("agent_role", received)
        stored = self.ok("GET", f"{self.direct}/{run['id']}", self.bob)
        self.assertEqual([stored[k] for k in ("agent_id", "agent_name", "agent_role", "prompt")],
                         [self.agent_record["id"], "Plan", "Plan the change.", prompt])
        self.error("POST", self.run_url, self.alice, 404, "not_found", json={"prompt": prompt})

    def test_direct_prompt_and_cross_interface_idempotency(self):
        self.start_room()
        prompt = "Original task\nLine 2"
        run = self.ok("POST", self.direct, self.alice, json=self.direct_spec(prompt=prompt, client_id="once"))
        self.assertEqual(self.ok("POST", self.run_url, self.alice, json={"prompt": "different", "client_id": "once"}), run)
        self.assertEqual([run[k] for k in ("agent_id", "agent_name", "agent_role")], [None] * 3)
        self.assertEqual(self.claim()["prompt"], prompt)
        self.error("POST", self.run_url, self.bob, 404, "not_found", json={"prompt": prompt, "client_id": "once"})
        self.error("POST", self.run_url, self.outside, 403, "forbidden", json={"prompt": prompt, "client_id": "once"})
        with self.client.app.state.db.transaction():
            db = self.client.app.state.db
            legacy = db.get(service.RUNS, run["id"])
            for key in ("agent_id", "agent_name", "agent_role"):
                legacy.pop(key)
            db.put(service.RUNS, legacy["id"], legacy)
        self.assertEqual([self.ok("GET", f"{self.direct}/{run['id']}", self.alice)[key]
                          for key in ("agent_id", "agent_name", "agent_role")], [None] * 3)

    def test_launch_enforces_device_checks_and_room_limit(self):
        self.start_room()
        for fields in ({"prompt": " "}, {"prompt": "x" * 15001}, {"prompt": "ok", "driver": "other"},
                       {"prompt": "ok", "mode": "read_only"}):
            self.error("POST", self.run_url, self.alice, 400, json=fields)
        db = self.client.app.state.db
        with db.transaction():
            runner = db.get(service.RUNNERS, self.spec["runner_id"])
            db.put(service.RUNNERS, runner["id"], dict(runner, last_seen_at=None))
        self.error("POST", self.run_url, self.alice, 409, "runner_offline", json={"prompt": "ok"})
        hello = deepcopy(self.hello)
        next(d for d in hello["drivers"] if d["name"] == "mock")["available"] = False
        self.report(self.device, hello)
        self.error("POST", self.run_url, self.alice, 400, "driver_unavailable", json={"prompt": "ok"})
        self.report(self.device, dict(self.hello, workspaces=[]))
        self.error("POST", self.run_url, self.alice, 400, "workspace_unknown", json={"prompt": "ok"})
        self.report(self.device, self.hello)
        for n in range(3):
            self.ok("POST", self.run_url, self.alice, json={"prompt": str(n)})
        self.error("POST", self.run_url, self.alice, 409, "too_many_runs", json={"prompt": "extra"})
        self.ok("DELETE", "/api/runners/" + self.spec["runner_id"], self.alice)
        self.error("POST", self.run_url, self.alice, 403, "forbidden", json={"prompt": "revoked"})

    def test_continue_requires_pushed_success_in_room_and_compatible_remote(self):
        self.start_room()
        first = self.ok("POST", self.run_url, self.alice, json={"prompt": "first"})
        data = dict(prompt="next", continue_from=first["id"])
        self.error("POST", self.run_url, self.alice, 400, "continue_unavailable", json=data)
        db = self.client.app.state.db
        with db.transaction():
            run = db.get(service.RUNS, first["id"])
            run.update(status="succeeded", result=dict(pushed=False))
            db.put(service.RUNS, run["id"], run)
        self.error("POST", self.run_url, self.alice, 400, "continue_unavailable", json=data)
        with db.transaction():
            run["result"]["pushed"] = True
            db.put(service.RUNS, run["id"], run)
        _, hello, spec = self.register_runner(self.bob)
        other = self.ok("POST", self.url, self.bob, json=spec)
        next_url = f"{self.url}/{other['id']}/runs"
        compatible = self.ok("POST", next_url, self.bob, json=data)
        self.assertEqual([compatible[k] for k in ("task_id", "work_branch", "base_ref")],
                         [first["id"], first["work_branch"], first["base_ref"]])
        self.assertEqual(compatible["policy"]["mode"], "workspace_write")
        self.error("POST", self.direct, self.alice, 400, "continue_unavailable",
                   json=self.direct_spec(prompt="read", continue_from=first["id"], mode="read_only"))
        hello = deepcopy(self.hello)
        hello["workspaces"][0]["remote"]["id"] = "github.com/example/unrelated"
        self.report(self.device, hello)
        self.error("POST", self.run_url, self.alice, 400, "workspace_remote_mismatch", json=data)
        other_room, _ = self.room([self.agent(self.owner)], guests=(self.alice,))
        self.ok("POST", other_room + "/start", self.owner)
        outsider_agent = self.ok("POST", other_room + "/runner-agents", self.alice, json=self.spec)
        self.error("POST", f"{other_room}/runner-agents/{outsider_agent['id']}/runs", self.alice,
                   400, "continue_unavailable", json=data)
