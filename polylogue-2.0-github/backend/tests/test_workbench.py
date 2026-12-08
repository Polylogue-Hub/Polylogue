from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from io import BytesIO
import json
from threading import Event
from time import monotonic, sleep
from unittest import TestCase
from unittest.mock import patch

from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

from app.config import Settings
from app.main import create_app
from app.workbench_models import read_stream


ORIGIN = "https://polylogue.test"
SECRET = "test-key-unique-to-fixture"
BASE_URL = "https://models.example.test/v1"


class WorkbenchTestCase(TestCase):
    fake = True

    def setUp(self):
        stack = self.enterContext(ExitStack())
        settings = Settings(database=":memory:", admin_code="TABLE2", fake=self.fake)
        self.client = stack.enter_context(TestClient(
            create_app(settings), base_url=ORIGIN
        ))
        self.owner, self.alice, self.bob, self.outside = [
            self.account(name, admin=index == 0)
            for index, name in enumerate(("Host", "Alice", "Bob", "Outside"))
        ]

    def account(self, name, admin=False):
        code = "TABLE2" if admin else self.ok("POST", "/api/invites", self.owner, json={"note": name})["code"]
        response = self.client.post("/api/auth/register", json={
            "invite_code": code,
            "username": f"user_{name.lower()}",
            "name": name,
            "password": f"Strong{name}99",
        })
        self.assertEqual(response.status_code, 201)
        self.assertIn("Secure", response.headers["set-cookie"])
        result = (response.json()["id"], response.cookies.get("rt_session"))
        self.client.cookies.clear()
        if admin:
            self.owner = result
        return result

    def request(self, method, path, actor, **kwargs):
        headers = {"Cookie": f"rt_session={actor[1]}", **kwargs.pop("headers", {})}
        return self.client.request(method, path, headers=headers, **kwargs)

    def ok(self, method, path, actor, **kwargs):
        response = self.request(method, path, actor, **kwargs)
        self.assertTrue(response.is_success, (method, path, response.status_code, response.text))
        return response.json() if response.content else None

    def agent(self, actor, **changes):
        return self.ok("POST", "/api/agents", actor, json={
            "name": "Agent", "role": "", "provider_id": "compatible", "channel": "compatible",
            "model": "test-model", "base_url": BASE_URL, "api_key": SECRET, **changes,
        })

    def invite(self, room, actor):
        code = self.ok("POST", room + "/invites", self.owner)["code"]
        self.ok("POST", "/api/sessions/join", actor, json={"code": code})

    def room(self, agents, *, guests=(), **changes):
        room = self.ok("POST", "/api/sessions", self.owner, json={
            "title": "Collaboration", "agent_ids": [agent["id"] for agent in agents], **changes,
        })
        path = "/api/sessions/" + room["id"]
        for actor in guests:
            self.invite(path, actor)
        return path, room

class WorkbenchBoundaryTests(WorkbenchTestCase):
    def test_offline_retry_after_account_switch(self):
        room, _ = self.room([self.agent(self.owner)], guests=(self.alice,))
        self.ok("POST", room + "/start", self.owner)
        post = {"expected_author_id": self.owner[0], "client_id": "queued-1", "flow": "direct",
                "agent_ids": [], "attachments": [], "content": "offline message"}
        self.assertEqual(self.request("POST", room + "/posts", self.alice, json=post).status_code, 409)
        first = self.ok("POST", room + "/posts", self.owner, json=post)
        self.assertEqual(self.ok("POST", room + "/posts", self.owner, json=post)["id"], first["id"])

    def test_only_direct_posts_are_accepted(self):
        agents = [self.agent(self.owner, name=f"Agent {n}") for n in range(3)]
        room, session = self.room(agents)
        self.ok("POST", room + "/start", self.owner)
        ids = [agent["id"] for agent in agents]
        for flow in ("round", "pipe", "cross", "debate"):
            response = self.request("POST", room + "/posts", self.owner, json={
                "content": "legacy", "flow": flow, "agent_ids": ids, "attachments": []})
            self.assertEqual(response.status_code, 400, flow)
        self.assertEqual(self.request("POST", "/api/sessions", self.owner, json={"flow": "pipe"}).status_code, 400)
        self.assertNotIn("initial_flow", self.client.app.state.db.get("wb_rooms", session["id"]))
        self.assertNotIn("flow", self.ok("GET", room, self.owner))
        saved = self.ok("PATCH", "/api/preferences", self.owner, json={
            "session_flows": {session["id"]: "pipe"}, "session_targets": {session["id"]: ids[:1]}})
        self.assertEqual(saved, self.ok("GET", "/api/preferences", self.owner))
        self.assertNotIn("session_flows", saved)
        self.assertEqual(saved["session_targets"], {session["id"]: ids[:1]})

    def test_agents_no_longer_delegate_or_auto_reply(self):
        first, second = self.agent(self.owner, name="First"), self.agent(self.owner, name="Second")
        room, session = self.room([first, second])
        self.ok("POST", room + "/start", self.owner)
        db = self.client.app.state.db
        with db.transaction():
            stored = db.get("wb_rooms", session["id"])
            db.put("wb_rooms", session["id"], stored | {"policy": {**(stored.get("policy") or {}),
                                                                   "agent_to_agent": True, "auto_reply": True}})
        policy = self.ok("GET", room, self.owner)["policy"]
        self.assertNotIn("agent_to_agent", policy)
        self.assertNotIn("auto_reply", policy)
        self.assertEqual(self.request("PATCH", room + "/policy", self.owner, json={"agent_to_agent": True}).status_code, 400)
        post = {"flow": "direct", "attachments": []}
        self.ok("POST", room + "/posts", self.owner, json=post | {"content": "nobody picked", "agent_ids": []})
        # The fake reply repeats the post, so the old delegation would have picked up @Second.
        self.ok("POST", room + "/posts", self.owner, json=post | {"content": "please ask @Second", "agent_ids": [first["id"]]})
        deadline = monotonic() + 5
        while monotonic() < deadline and not any(t["status"] == "done" for t in db.list("wb_tasks")):
            sleep(0.05)
        sleep(0.5)
        self.assertEqual([(t["agent_id"], t["status"]) for t in db.list("wb_tasks")], [(first["id"], "done")])

    def test_room_branch_worktree_authorization(self):
        agent = self.agent(self.owner)
        room, session = self.room([agent], guests=(self.alice,))
        other, other_session = self.room([agent])
        self.ok("POST", room + "/start", self.owner)
        self.assertEqual(404, self.request("GET", room + "/worktrees", self.outside).status_code)
        branch = session["active_branch_id"]
        self.assertEqual(403, self.request("PATCH", room + f"/branches/{branch}", self.alice,
                                          json={"title": "Different title"}).status_code)
        self.ok("POST", room + "/branches", self.alice, json={"branch_id": branch})
        foreign_branch = other_session["active_branch_id"]
        self.assertEqual(404, self.request("POST", room + "/branches", self.alice,
                                          json={"branch_id": foreign_branch}).status_code)
        self.assertEqual(404, self.request("PATCH", other, self.outside, json={"title": "New"}).status_code)
        wt = self.ok("GET", room + "/worktrees", self.alice)[0]
        for suffix in ("merge", "reject"):
            response = self.request("POST", room + f"/worktrees/{wt['id']}/{suffix}", self.alice)
            self.assertEqual(response.status_code, 403)
        review_update = {"worktree_branch": wt["worktree_branch"], "status": "review"}
        self.assertEqual(403, self.request("POST", room + "/worktrees", self.alice,
                                          json=review_update).status_code)
        self.assertEqual(400, self.request("POST", room + "/worktrees", self.alice,
                                          json={"worktree_branch": "wt/example", "status": "merged"}).status_code)
        self.ok("POST", room + "/worktrees", self.owner, json={**review_update, "files_changed": 7})
        updated = self.ok("POST", room + "/worktrees", self.owner,
                          json={"worktree_branch": wt["worktree_branch"], "ci_status": "passed"})
        self.assertEqual(updated["files_changed"], 7)
        self.assertEqual(self.ok("POST", room + f"/worktrees/{wt['id']}/merge", self.owner)["status"], "merged")
        self.assertEqual(409, self.request("POST", room + f"/worktrees/{wt['id']}/reject", self.owner).status_code)

    def test_approval_is_private_to_authorized_viewers_and_single_decision(self):
        agent = self.agent(self.owner)
        room, _ = self.room([agent], guests=(self.alice, self.bob))
        self.ok("POST", room + "/start", self.owner)
        foreign = self.agent(self.outside)
        self.assertEqual(404, self.request("POST", room + "/approvals", self.owner,
            json={"title": "Review", "command": "git status", "agent_id": foreign["id"]}).status_code)
        for sensitive in (SECRET, BASE_URL):
            response = self.request("POST", room + "/approvals", self.owner,
                                    json={"title": "Review", "command": sensitive})
            self.assertEqual(response.status_code, 400)
            self.assertNotIn(sensitive, response.text)
        approval = self.ok("POST", room + "/approvals", self.alice, json={
            "title": "Review", "command": "git status", "detail": "private review note",
        })
        self.assertEqual(self.ok("GET", room + "/approvals", self.bob)[0]["command"], "")
        self.assertEqual(self.ok("GET", room + "/approvals", self.owner)[0]["command"], "git status")
        endpoint = room + f"/approvals/{approval['id']}/decide"
        self.assertEqual(403, self.request("POST", endpoint, self.bob, json={"decision": "approve"}).status_code)
        self.assertEqual(403, self.request("POST", endpoint, self.owner, json={"decision": "once"}).status_code)
        with ThreadPoolExecutor(max_workers=2) as workers:
            calls = [workers.submit(self.request, "POST", endpoint, actor, json={"decision": decision, "confirm_password": "StrongHost99"})
                     for actor, decision in ((self.owner, "once"), (self.alice, "reject"))]
            self.assertEqual(sorted(call.result().status_code for call in calls), [200, 409])
        self.assertEqual(409, self.request("POST", endpoint, self.owner, json={"decision": "approve"}).status_code)

    def test_team_agent_extensions_and_directory(self):
        shared = self.agent(self.owner, monthly_budget_cny=10)
        self.assertEqual(shared["credential"]["hint"], "••••")
        self.assertNotIn(SECRET, json.dumps(shared))
        self.agent(self.owner, shared=False)
        team = self.ok("POST", "/api/extensions", self.owner, json={
            "kind": "skill", "scope": "team", "text": "---\nname: Review\ndescription: Team checks\n---\nCheck the result.",
        })
        self.assertFalse(self.ok("GET", "/api/agents/pool", self.alice))
        self.assertNotIn(self.owner[0], [user["id"] for user in self.ok("GET", "/api/users", self.alice)])
        room, _ = self.room([shared], guests=(self.alice,))
        pool = self.ok("GET", "/api/agents/pool", self.alice)
        self.assertEqual([agent["id"] for agent in pool], [shared["id"]])
        self.assertNotIn("base_url", pool[0])
        self.assertNotIn("credential", pool[0])
        self.assertIsNone(pool[0]["monthly_budget_cny"])
        ext_path = "/api/extensions/" + team["id"]
        self.assertIn(team["id"], [item["id"] for item in self.ok("GET", "/api/extensions", self.alice)])
        self.assertNotIn(team["id"], [item["id"] for item in self.ok("GET", "/api/extensions", self.outside)])
        self.assertEqual(404, self.request("PATCH", ext_path, self.alice, json={"enabled": False}).status_code)
        self.assertEqual(404, self.request("DELETE", ext_path, self.alice).status_code)
        self.ok("PATCH", ext_path, self.owner, json={"agent_ids": [shared["id"]]})
        self.ok("DELETE", room + f"/members/{self.alice[0]}", self.owner)
        self.assertFalse(self.ok("GET", "/api/agents/pool", self.alice))
        self.assertNotIn(team["id"], [item["id"] for item in self.ok("GET", "/api/extensions", self.alice)])

    def test_memory_edit_permissions_and_safe_shared_export(self):
        room, _ = self.room([self.agent(self.owner)], guests=(self.alice, self.bob))
        def add(scope, content, confirmed=True):
            return self.ok("POST", room + "/memory", self.alice, json={
                "scope": scope, "content": content, "kind": "decision", "confirmed": confirmed,
            })
        private = add("user", "Alice private note")
        pending = add("session", "pending-room-note", False)
        shared = add("session", "<b>Team note</b>")
        view = self.ok("GET", room + "/memory", self.bob)["items"]
        self.assertNotIn(private["id"], [item["id"] for item in view])
        self.assertFalse(next(item for item in view if item["id"] == shared["id"])["can_edit"])
        self.assertEqual(404, self.request("POST", room + f"/memory/{pending['id']}/confirm", self.bob).status_code)
        self.assertEqual(404, self.request("POST", room + f"/memory/{private['id']}/confirm", self.owner).status_code)
        self.assertEqual(404, self.request("GET", room + "/memory/export", self.outside).status_code)
        export = self.ok("GET", room + "/memory/export?format=json", self.alice)["markdown"]
        self.assertIn("Team note", export)
        self.assertNotIn("<b>", export)
        self.assertNotIn("Alice private note", export)
        self.assertNotIn("pending-room-note", export)
        self.ok("POST", room + f"/memory/{pending['id']}/confirm", self.owner)
        self.assertIn("pending", self.ok("GET", room + "/memory/export?format=json", self.bob)["markdown"])

    def test_private_attachments_socket_snapshot_and_revocation(self):
        agent = self.agent(self.owner)
        room, _ = self.room([agent], guests=(self.alice,))
        self.ok("POST", room + "/start", self.owner)
        file = self.ok("POST", room + "/files", self.owner, data={"shared": "false"},
                       files={"file": ("note.txt", b"owner-only text", "text/plain")})
        endpoint = f"{room}/files/{file['id']}/content"
        self.assertEqual(404, self.request("GET", endpoint, self.alice).status_code)
        self.assertEqual(self.request("GET", endpoint, self.owner).content, b"owner-only text")
        ws_path = ORIGIN.replace("https:", "wss:") + room.replace("/api/sessions", "/ws/sessions")
        with self.client.websocket_connect(ws_path, headers={
            "Cookie": f"rt_session={self.alice[1]}", "Origin": ORIGIN,
        }) as socket:
            snapshot = socket.receive_json()
            self.assertEqual(snapshot["type"], "snapshot")
            self.assertFalse(snapshot["files"])
            self.assertTrue({"session", "posts", "tasks", "branches", "approvals", "worktrees", "memory", "events"} <= snapshot.keys())
            socket.receive_json()  # presence
            self.ok("DELETE", room + f"/members/{self.alice[0]}", self.owner)
            with self.assertRaises(WebSocketDisconnect) as closed:
                socket.receive_json()
            self.assertEqual(closed.exception.code, 4404)

    def test_revoked_node_stays_revoked_after_member_rejoins(self):
        room, session = self.room([self.agent(self.owner)], guests=(self.alice,))
        link = f"/api/rooms/{session['id']}/links"
        token = self.ok("POST", link, self.owner, json={"peer_id": self.alice[0], "name": "Fixture"})["token"]
        headers = {"X-Polylogue-Node": token}
        self.assertEqual(self.client.post("/api/links/poll", headers=headers).status_code, 200)
        self.ok("DELETE", room + f"/members/{self.alice[0]}", self.owner)
        self.invite(room, self.alice)
        self.assertEqual(self.client.post("/api/links/poll", headers=headers).status_code, 401)

    def test_room_rejects_credential_bearing_repo_url(self):
        response = self.request("POST", "/api/sessions", self.owner, json={
            "repo_url": "https://fixture:private-note@repo.example.test/project.git",
        })
        self.assertEqual(response.status_code, 400)
        self.assertNotIn("private-note", response.text)

    def test_same_origin_cookie_cache_and_room_invite_limits(self):
        response = self.request("POST", "/api/sessions", self.owner,
                                headers={"Origin": "https://other.test"}, json={})
        self.assertEqual(response.status_code, 403)
        self.assertIn("no-store", response.headers["cache-control"])
        room, _ = self.room([self.agent(self.owner)])
        with self.client.websocket_connect(ORIGIN.replace("https:", "wss:") + room.replace("/api/sessions", "/ws/sessions"), headers={
            "Cookie": f"rt_session={self.owner[1]}", "Origin": "https://other.test",
        }) as socket:
            with self.assertRaises(WebSocketDisconnect) as closed:
                socket.receive_json()
            self.assertEqual(closed.exception.code, 4401)
        for _ in range(20):
            self.assertEqual(404, self.request("POST", "/api/sessions/join", self.outside,
                                              json={"code": "NOPE00"}).status_code)
        self.assertEqual(429, self.request("POST", "/api/sessions/join", self.alice,
                                          json={"code": "NOPE00"}).status_code)


class MeteredWorkbenchTests(WorkbenchTestCase):
    fake = False

    def test_budget_gate_serializes_billable_dispatch_and_auto_memory(self):
        started, release = Event(), Event()
        calls = []
        def model(agent, key, prompt, images, **kwargs):
            calls.append((agent["id"], prompt))
            started.set()
            if not release.wait(timeout=5):
                raise AssertionError("fixture was not released")
            kwargs["report"]({"input_tokens": 100, "output_tokens": 20, "cache_read_tokens": 0})
            return "fixture response"
        with patch("app.workbench_state.model_request", side_effect=model), patch(
            "app.workbench_state.estimate_cny", return_value=1.0
        ):
            agents = [self.agent(self.owner, name=f"Agent {i}") for i in range(2)]
            room, _ = self.room(agents, budget_cny=1.0)
            self.ok("POST", room + "/start", self.owner)
            payload = {"content": "Request", "flow": "direct", "attachments": [],
                       "agent_ids": [agent["id"] for agent in agents]}
            self.ok("POST", room + "/posts", self.owner, json=payload)
            self.assertTrue(started.wait(timeout=3))
            self.assertEqual(len(calls), 1)
            release.set()
            deadline = monotonic() + 5
            while monotonic() < deadline:
                snapshot = self.ok("GET", room, self.owner)
                if snapshot["budget_exceeded"] and not snapshot["busy"]:
                    break
                sleep(0.025)
            self.assertEqual(snapshot["cost_cny"], 1.0)
            self.assertTrue(snapshot["budget_exceeded"])
            self.assertFalse(snapshot["busy"])
            self.assertEqual(len(calls), 1)
            response = self.request("POST", room + "/posts", self.owner, json=payload)
            self.assertEqual(response.status_code, 402)
            self.assertEqual(response.json()["error"]["code"], "budget_exceeded")

    def test_private_context_does_not_enter_public_model_prompt(self):
        captured = Event()
        prompts = []
        def model(_agent, _key, prompt, _images, **_kwargs):
            prompts.append(prompt)
            captured.set()
            return "fixture response"
        agent = self.agent(self.owner)
        room, _ = self.room([agent], guests=(self.alice,), budget_cny=None)
        self.ok("POST", room + "/start", self.owner)
        self.ok("PATCH", room + "/policy", self.owner, json={"memory_auto": False})
        self.ok("POST", room + "/memory", self.owner, json={
            "scope": "user", "content": "private profile marker", "kind": "fact",
        })
        upload = self.ok("POST", room + "/files", self.owner, data={"shared": "false"},
                         files={"file": ("note.txt", b"private file marker", "text/plain")})
        self.ok("POST", room + "/posts", self.owner, json={
            "content": "private history marker", "flow": "direct", "agent_ids": [],
            "attachments": [{"file_id": upload["id"], "agent_ids": []}],
        })
        with patch("app.workbench_state.model_request", side_effect=model):
            self.ok("POST", room + "/posts", self.owner, json={
                "content": "Public request", "flow": "direct", "agent_ids": [agent["id"]], "attachments": [],
            })
            self.assertTrue(captured.wait(timeout=3))
        self.assertIn("Public request", prompts[0])
        self.assertNotIn("private", prompts[0])

    def test_zero_agent_budget_blocks_dispatch(self):
        agent = self.agent(self.owner, monthly_budget_cny=0)
        room, _ = self.room([agent], budget_cny=None)
        self.ok("POST", room + "/start", self.owner)
        with patch("app.workbench_state.model_request") as model:
            response = self.request("POST", room + "/posts", self.owner, json={
                "content": "Request", "flow": "direct", "attachments": [], "agent_ids": [agent["id"]],
            })
            self.assertEqual(response.status_code, 402)
            model.assert_not_called()


class ProxyCompatibilityTests(TestCase):
    def test_trusted_proxy_preserves_secure_login_and_websocket(self):
        app = ProxyHeadersMiddleware(
            create_app(Settings(database=":memory:", admin_code="TABLE2", fake=True)),
            trusted_hosts="testclient",
        )
        headers = {"Host": "polylogue.test", "Origin": ORIGIN, "X-Forwarded-Proto": "https"}
        with TestClient(app) as client:
            response = client.post("/api/auth/register", headers=headers, json={
                "invite_code": "TABLE2", "username": "host_proxy", "name": "Host", "password": "ProxyUser99",
            })
            self.assertEqual(response.status_code, 201)
            self.assertIn("Secure", response.headers["set-cookie"])
            headers["Cookie"] = f"rt_session={response.cookies.get('rt_session')}"
            session = client.post("/api/sessions", headers=headers, json={})
            self.assertEqual(session.status_code, 200)
            with client.websocket_connect(f"/ws/sessions/{session.json()['id']}", headers=headers) as socket:
                self.assertEqual(socket.receive_json()["type"], "snapshot")


class ModelOutputTests(TestCase):
    def test_secret_split_across_stream_frames_is_redacted(self):
        messages = ["Before ", SECRET[:8], SECRET[8:], " after ", BASE_URL]
        source = BytesIO("".join("data: " + json.dumps({"choices": [{"delta": {"content": text}}]}) + "\n" for text in messages).encode())
        deltas = []
        result = read_stream(source, False, deltas.append, sensitive=(SECRET, BASE_URL))
        self.assertEqual("".join(deltas), result)
        self.assertNotIn(SECRET, result)
        self.assertNotIn(BASE_URL, result)
        self.assertIn("Before", result)
