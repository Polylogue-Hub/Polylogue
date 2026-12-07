from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

from app import runner_service as service
from app.db import now
from test_runner_api import fixture
from test_workbench import ORIGIN, WorkbenchTestCase


class RunnerToolsTests(WorkbenchTestCase):
    def setUp(self):
        super().setUp()
        self.room_path, self.session = self.room([self.agent(self.owner)], guests=(self.alice, self.bob))
        self.ok("POST", self.room_path + "/start", self.owner)
        self.db = self.client.app.state.db
        self.actor = self.alice
        self.run, self.headers, self.token = self.claim_run(self.actor, "规划")

    def claim_run(self, actor, name):
        base = "/api/runner/v1/"
        device = self.ok("POST", "/api/runners", actor, json={"name": "Memory test device"})
        headers = {"X-Polylogue-Runner": device["token"]}
        hello = fixture("hello_request")
        self.client.post(base + "hello", headers=headers, json=hello).raise_for_status()
        agents = self.room_path + "/runner-agents"
        agent = self.ok("POST", agents, actor, json=dict(
            name=name, role="Shared memory", driver="mock", runner_id=device["runner"]["id"],
            workspace_id=hello["workspaces"][0]["id"]))
        run = self.ok("POST", f"{agents}/{agent['id']}/runs", actor, json={"prompt": "Remember the decision"})
        claim = self.client.post(base + "claim", headers=headers, json={"wait_s": 0}).json()
        self.assertEqual(run["id"], claim["agent_run"]["id"])
        return run, headers, claim["lease"]["fencing_token"]

    def route(self, action, *, run=None):
        return "/api/runner/v1/agent-runs/" + (run or self.run["id"]) + "/tools" + action

    def call(self, name, expected=None, **arguments):
        res = self.client.post(self.route("/call"), headers=self.headers,
                               json=dict(fencing_token=self.token, name=name, arguments=arguments))
        self.assertEqual(res.status_code, 200, res.text)
        answer = res.json()
        if expected:
            self.assertFalse(answer["ok"], answer)
            self.assertEqual(answer["error"]["code"], expected, answer)
            return answer["error"]
        self.assertTrue(answer["ok"], answer)
        return answer["result"]

    def add(self, content, *, actor=None, room=None, **changes):
        return self.ok("POST", (room or self.room_path) + "/memory", actor or self.alice,
                       json=dict(scope="session", kind="decision", content=content) | changes)

    def test_search_order_visibility_and_boundaries(self):
        pinned = self.add("cache", actor=self.bob)
        self.ok("PATCH", f"{self.room_path}/memory/{pinned['id']}", self.bob, json={"pinned": True})
        old = self.add("线程 Cache " + "中" * 310)
        recent = self.add("CACHE")
        latest = self.add("marker", kind="fact")
        foreign_room, _ = self.room([], guests=(self.alice,))
        hidden = [self.add("cache private", scope="user"), self.add("cache draft", confirmed=False),
                  self.add("cache expired", expires_at=(now() - timedelta(days=1)).isoformat()),
                  self.add("cache other room", room=foreign_room), self.add("cache superseded")]
        with self.db.transaction():
            replaced = self.db.get("wb_memory", hidden[-1]["id"])
            self.db.put("wb_memory", replaced["id"], dict(replaced, superseded_by=recent["id"]))
        for item in hidden:
            self.call("memory_read", "not_found", id=item["id"])
            self.call("memory_update", "not_found", id=item["id"], version=1, content="hidden")
            self.call("memory_delete", "not_found", id=item["id"], version=1)

        result = self.call("memory_search", query="  ", limit=2)
        self.assertEqual((result["total"], [i["id"] for i in result["items"]]), (4, [pinned["id"], latest["id"]]))
        for query in ("cache 线程", "Cache Cache 线程 线程"):
            result = self.call("memory_search", query=query, kind="decision")
            self.assertEqual([i["id"] for i in result["items"]], [old["id"], recent["id"], pinned["id"]])
            self.assertTrue(result["items"][0]["truncated"])
            self.assertEqual(result["items"][0]["content"], old["content"][:300])
        self.assertEqual(self.call("memory_search", query="线程")["total"], 1)
        self.assertEqual(self.call("memory_search", query="!?")["items"], [])
        self.assertEqual(self.call("memory_search", query="x" * 200)["items"], [])
        self.assertEqual(self.call("memory_search", query=None, kind=None, limit=None)["total"], 4)
        self.assertEqual(self.call("memory_read", id=old["id"])["item"]["content"], old["content"])
        self.assertFalse(self.call("memory_read", id=pinned["id"])["item"]["can_edit"])
        self.call("memory_update", "forbidden", id=pinned["id"], version=9, content="foreign")
        self.call("memory_delete", "forbidden", id=pinned["id"], version=1)

    def test_write_history_broadcast_and_compare_and_set(self):
        path = ORIGIN.replace("https:", "wss:") + self.room_path.replace("/api/sessions", "/ws/sessions")
        headers = {"Cookie": f"rt_session={self.bob[1]}", "Origin": ORIGIN}
        with self.client.websocket_connect(path, headers=headers) as ws:
            ws.receive_json()  # snapshot
            ws.receive_json()  # presence
            item = self.call("memory_write", content="  **Keep**\ncache  ", kind="decision")["item"]
            event = ws.receive_json()
            self.assertEqual(event["type"], "memory")
            (record,) = event["memory"]["items"]
        mid = item["id"]
        self.assertEqual((item["version"], item["author"], item["updated_by"]),
                         (1, "规划（Alice）", {"user_name": "Alice", "agent_name": "规划"}))
        self.assertEqual(item["content"], "**Keep**\ncache")
        self.assertEqual(record["source"], dict(author="规划（Alice）", run_id=self.run["id"]))
        self.assertTrue(record["confirmed"])
        self.assertIsNone(record["confirmed_by"])
        self.assertFalse(record["can_edit"])
        self.ok("PATCH", f"{self.room_path}/memory/{mid}", self.alice, json={"pinned": True})
        before = self.call("memory_read", id=mid)["item"]
        self.assertEqual(before, self.call("memory_update", id=mid, version=1, kind="decision")["item"])

        def edit(content):
            return self.client.post(self.route("/call"), headers=self.headers, json=dict(
                fencing_token=self.token, name="memory_update",
                arguments=dict(id=mid, version=1, content=content))).json()

        with ThreadPoolExecutor(max_workers=2) as pool:
            outcomes = list(pool.map(edit, ("Option 1", "Option 2")))
        (winner,) = [answer["result"]["item"] for answer in outcomes if answer["ok"]]
        (loser,) = [answer["error"] for answer in outcomes if not answer["ok"]]
        self.assertEqual((winner["version"], loser["code"]), (2, "version_conflict"))
        self.assertIn("2", loser["message"])
        self.assertEqual(self.call("memory_update", id=mid, version=2, kind="todo")["item"]["version"], 3)
        self.call("memory_delete", "version_conflict", id=mid, version=2)
        self.assertEqual(self.call("memory_delete", id=mid, version=3), {"deleted": mid})
        changes = self.ok("GET", f"{self.room_path}/memory/history?memory_id={mid}", self.bob)["changes"]
        self.assertEqual([(x["action"], x["version"]) for x in changes],
                         [("delete", 3), ("update", 3), ("update", 2), ("create", 1)])
        self.assertTrue(all(change["by"]["run_id"] == self.run["id"] for change in changes))

    def test_schema_and_write_limit(self):
        for name, args in (
            ("memory_read", {}), ("memory_read", {"id": None}), ("memory_read", {"id": 1}),
            ("memory_read", {"id": "x", "room_id": "r_other"}),
            ("memory_search", {"query": "a" * 201}), ("memory_search", {"query": []}),
            ("memory_search", {"limit": True}), ("memory_search", {"limit": 1.0}),
            ("memory_search", {"limit": 0}), ("memory_search", {"limit": 51}),
            ("memory_search", {"kind": "unknown"}), ("memory_write", {"kind": "fact", "content": "  "}),
            ("memory_write", {"kind": "fact", "content": "x" * 5001}),
            ("memory_update", {"id": "x", "version": 1, "content": None}),
            ("memory_delete", {"id": "x", "version": 0}),
            ("memory_delete", {"id": "x", "version": "1"}),
        ):
            with self.subTest(name=name, args=tuple(args)):
                self.call(name, "invalid_arguments", **args)
        self.call("unknown", "unknown_tool")
        item = self.call("memory_write", kind="fact", content=" " + "x" * 5000 + " ")["item"]
        self.assertEqual(len(item["content"]), 5000)
        for n in range(49):
            self.call("memory_update", id=item["id"], version=1, kind="fact")
            self.call("memory_delete", "version_conflict", id=item["id"], version=9)
            self.call("memory_write", kind="fact", content=str(n))
        self.call("memory_write", "limit", kind="fact", content="one too many")
        self.assertEqual(self.call("memory_search", limit=50)["total"], 50)
        self.assertEqual(len(self.call("memory_search")["items"]), 20)
        self.call("memory_read", id=item["id"])
        self.assertNotIn("_memory_writes", self.ok("GET", f"{self.room_path}/agent-runs/{self.run['id']}", self.alice))

    def test_device_scope_fencing_and_membership(self):
        payload = {"fencing_token": self.token}
        call = dict(payload, name="memory_search", arguments={})
        for action, body in (("", payload), ("/call", call)):
            with self.subTest(action=action):
                route = self.route(action)
                self.assertEqual(400, self.client.post(route, json=dict(body, extra=True)).status_code)
                self.assertEqual(400, self.client.post(route, json={}).status_code)
                self.assertEqual(401, self.client.post(route, json=body).status_code)
                self.assertEqual(409, self.client.post(self.route(action, run="missing"),
                                                       headers=self.headers, json=body).status_code)
                self.assertEqual(409, self.client.post(route, headers=self.headers,
                                                       json=dict(body, fencing_token=self.token + 1)).status_code)
        self.assertEqual(400, self.client.post(self.route("/call"), json=dict(call, arguments=[])).status_code)
        sample = self.client.post(self.route(""), headers=self.headers, json=payload).json()
        self.assertEqual(sample, fixture("tools_response"))

        foreign = self.add("owner editable", actor=self.bob)
        other_run, other_headers, other_token = self.claim_run(self.owner, "主持")
        res = self.client.post(self.route("/call"), headers=other_headers, json=call)
        self.assertEqual((res.status_code, res.json()["error"]["code"]), (409, "lease_lost"))
        res = self.client.post(self.route("/call", run=other_run["id"]), headers=other_headers, json=dict(
            fencing_token=other_token, name="memory_delete", arguments=dict(id=foreign["id"], version=1)))
        self.assertTrue(res.json()["ok"])
        self.ok("DELETE", f"{self.room_path}/members/{self.alice[0]}", self.owner)
        self.call("memory_search", "forbidden")
        self.assertEqual(200, self.client.post(self.route(""), headers=self.headers, json=payload).status_code)

        with self.db.transaction():
            run = self.db.get(service.RUNS, self.run["id"])
            self.assertEqual(run["last_seq"], 2)
            run["_lease"]["expires_at"] = (now() - timedelta(seconds=1)).isoformat()
            self.db.put(service.RUNS, run["id"], run)
        for action, body in (("", payload), ("/call", call)):
            res = self.client.post(self.route(action), headers=self.headers, json=body)
            self.assertEqual((res.status_code, res.json()["error"]["code"]), (409, "lease_lost"))
        self.ok("DELETE", "/api/runners/" + self.run["runner_id"], self.alice)
        self.assertEqual(401, self.client.post(self.route("/call"), headers=self.headers, json=call).status_code)

        complete = fixture("complete_request")
        complete.update(fencing_token=other_token, last_client_seq=0, status="failed", result=None,
                        error=dict(code="driver_failed", message="end of test"))
        other_url = self.route("", run=other_run["id"])
        self.client.post(other_url.removesuffix("/tools") + "/complete", headers=other_headers,
                         json=complete).raise_for_status()
        call["fencing_token"] = other_token
        self.assertEqual(409, self.client.post(other_url + "/call", json=call, headers=other_headers).status_code)
        self.ok("DELETE", self.room_path, self.owner)
        self.assertEqual(409, self.client.post(other_url + "/call", json=call, headers=other_headers).status_code)
