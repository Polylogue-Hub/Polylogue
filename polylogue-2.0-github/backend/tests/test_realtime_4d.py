"""Tests for the four-dimension real-time collaboration prototypes (Issue #10):
- 持久 (Persistence): room_events monotonic seq + WS after_seq replay + HTTP catch-up
- 高效 (Efficiency): mid-run steering (steer endpoint + heartbeat delivery & ack)
- 主动 (Proactivity): quiet active-file overlap warning across concurrent runs
- 连续 (Continuity): cross-turn handoff summary + pinned shared memory injection
"""
from datetime import datetime, timezone
import unittest

from app import runner_service as rs
from app.auth import COOKIE
from app.db import Store
from test_runner_api import fixture
from test_workbench import WorkbenchTestCase


class FourDimensionBackendTests(WorkbenchTestCase):
    def setUp(self):
        super().setUp()
        path, room = self.room([self.agent(self.owner)])
        self.ok("POST", path + "/start", self.owner)
        self.rid = room["id"]
        made = self.ok("POST", "/api/runners", self.owner, json={"name": "Laptop"})
        self.runner_id = made["runner"]["id"]
        self.device_headers = {"X-Polylogue-Runner": made["token"]}
        self.hello_payload = fixture("hello_request")
        self.hello_payload["drivers"][0]["name"] = "mock"
        self.workspace_id = self.hello_payload["workspaces"][0]["id"]
        res = self.client.post("/api/runner/v1/hello", headers=self.device_headers, json=self.hello_payload)
        self.assertEqual(res.status_code, 200, res.text)

    def _start_run(self, prompt="do task"):
        return self.ok("POST", f"/api/sessions/{self.rid}/agent-runs", self.owner, json={
            "runner_id": self.runner_id, "workspace_id": self.workspace_id,
            "driver": "mock", "prompt": prompt,
        })

    def _claim(self):
        res = self.client.post("/api/runner/v1/claim", headers=self.device_headers, json={"wait_s": 0})
        self.assertEqual(res.status_code, 200, res.text)
        return res.json()

    def test_persistence_room_events_after_seq_ws_and_http_replay(self):
        self.client.cookies.set(COOKIE, self.owner[1])
        with self.client.websocket_connect(f"/ws/sessions/{self.rid}") as ws:
            snap = ws.receive_json()
            self.assertEqual(snap["type"], "snapshot")
            cursor = snap["seq"]

        self.ok("POST", f"/api/sessions/{self.rid}/posts", self.owner, json={
            "content": "离线期间消息一", "flow": "direct", "agent_ids": [], "attachments": [],
        })
        self.ok("POST", f"/api/sessions/{self.rid}/posts", self.owner, json={
            "content": "离线期间消息二", "flow": "direct", "agent_ids": [], "attachments": [],
        })

        body = self.ok("GET", f"/api/sessions/{self.rid}/events?after_seq={cursor}", self.owner)
        self.assertFalse(body["reset"])
        post_texts = [e["post"]["content"] for e in body["events"] if e["type"] == "post"]
        self.assertEqual(post_texts, ["离线期间消息一", "离线期间消息二"])
        self.assertGreater(body["next_after_seq"], cursor)

        self.client.cookies.set(COOKIE, self.owner[1])
        with self.client.websocket_connect(f"/ws/sessions/{self.rid}?after_seq={cursor}") as ws:
            received = []
            while True:
                msg = ws.receive_json()
                received.append(msg)
                if msg["type"] == "replay_done":
                    break
            types = [m["type"] for m in received]
            self.assertNotIn("snapshot", types)
            self.assertIn("replay_done", types)
            replayed_posts = [m["post"]["content"] for m in received if m["type"] == "post"]
            self.assertEqual(replayed_posts, ["离线期间消息一", "离线期间消息二"])

    def test_efficiency_mid_run_steer_delivery_and_ack(self):
        run = self._start_run(prompt="refactor auth")
        claimed = self._claim()
        lease = claimed["lease"]
        rid_run = run["id"]

        steered = self.ok("POST", f"/api/sessions/{self.rid}/agent-runs/{rid_run}/steer", self.owner,
                          json={"message": "先只改单测，不要动数据库 schema"})
        steer_id = steered["steer_id"]
        self.assertEqual(steer_id, 1)

        hb1 = self.client.post(f"/api/runner/v1/agent-runs/{rid_run}/events", headers=self.device_headers, json={
            "fencing_token": lease["fencing_token"],
            "events": [{
                "client_seq": 1, "type": "run.started",
                "driver": "mock", "driver_version": "1", "model": None,
                "base_sha": "abc", "work_branch": run["work_branch"],
            }],
            "deltas": [],
        })
        self.assertEqual(hb1.status_code, 200, hb1.text)
        self.assertEqual(len(hb1.json()["steers"]), 1)
        self.assertEqual(hb1.json()["steers"][0]["message"], "先只改单测，不要动数据库 schema")

        hb2 = self.client.post(f"/api/runner/v1/agent-runs/{rid_run}/events", headers=self.device_headers, json={
            "fencing_token": lease["fencing_token"],
            "acked_steer_id": steer_id,
            "events": [{
                "client_seq": 2, "type": "run.steered",
                "steer_id": steer_id, "message": "先只改单测，不要动数据库 schema",
            }],
            "deltas": [],
        })
        self.assertEqual(hb2.status_code, 200, hb2.text)
        self.assertEqual(hb2.json()["steers"], [])

    def test_proactivity_quiet_active_file_overlap_detection(self):
        hello_two = dict(self.hello_payload, slots=2)
        res = self.client.post("/api/runner/v1/hello", headers=self.device_headers, json=hello_two)
        self.assertEqual(res.status_code, 200, res.text)
        r1 = self._start_run(prompt="task 1")
        r2 = self._start_run(prompt="task 2")
        c1 = self._claim()
        c2 = self._claim()

        # Disjoint files -> stay completely quiet (no file_overlap)
        self.assertEqual(self.client.post(
            f"/api/runner/v1/agent-runs/{r1['id']}/events", headers=self.device_headers, json={
                "fencing_token": c1["lease"]["fencing_token"],
                "events": [
                    {"client_seq": 1, "type": "run.started", "driver": "mock", "driver_version": "1",
                     "model": None, "base_sha": "a", "work_branch": r1["work_branch"]},
                    {"client_seq": 2, "type": "item.started", "item": {
                        "id": "i1", "kind": "file_change", "status": "in_progress", "title": "edit",
                        "files": [{"path": "backend/app/auth.py", "change": "modify"}],
                    }},
                ],
                "deltas": [],
            }).status_code, 200)
        self.assertEqual(self.client.post(
            f"/api/runner/v1/agent-runs/{r2['id']}/events", headers=self.device_headers, json={
                "fencing_token": c2["lease"]["fencing_token"],
                "events": [
                    {"client_seq": 1, "type": "run.started", "driver": "mock", "driver_version": "1",
                     "model": None, "base_sha": "a", "work_branch": r2["work_branch"]},
                    {"client_seq": 2, "type": "item.started", "item": {
                        "id": "i1", "kind": "file_change", "status": "in_progress", "title": "edit",
                        "files": [{"path": "frontend/src/App.tsx", "change": "modify"}],
                    }},
                ],
                "deltas": [],
            }).status_code, 200)

        ev_before = self.ok("GET", f"/api/sessions/{self.rid}/events?after_seq=0", self.owner)["events"]
        self.assertEqual([e for e in ev_before if e["type"] == "file_overlap"], [])

        # Touching overlapping file -> emits exactly one file_overlap alert
        self.assertEqual(self.client.post(
            f"/api/runner/v1/agent-runs/{r2['id']}/events", headers=self.device_headers, json={
                "fencing_token": c2["lease"]["fencing_token"],
                "events": [
                    {"client_seq": 3, "type": "item.completed", "item": {
                        "id": "i2", "kind": "file_change", "status": "completed", "title": "edit",
                        "files": [{"path": "backend/app/auth.py", "change": "modify"}],
                    }},
                ],
                "deltas": [],
            }).status_code, 200)

        ev_after = self.ok("GET", f"/api/sessions/{self.rid}/events?after_seq=0", self.owner)["events"]
        overlaps = [e for e in ev_after if e["type"] == "file_overlap"]
        self.assertEqual(len(overlaps), 1)
        self.assertEqual(overlaps[0]["paths"], ["backend/app/auth.py"])

        d1 = self.ok("GET", f"/api/sessions/{self.rid}/agent-runs/{r1['id']}", self.owner)
        d2 = self.ok("GET", f"/api/sessions/{self.rid}/agent-runs/{r2['id']}", self.owner)
        self.assertEqual(d1["file_overlaps"][0]["paths"], ["backend/app/auth.py"])
        self.assertEqual(d2["file_overlaps"][0]["paths"], ["backend/app/auth.py"])


class ContinuityContextUnitTests(unittest.TestCase):
    def test_instructed_injects_previous_handoff_and_pinned_memory_only(self):
        db = Store(":memory:")
        try:
            with db.transaction():
                db.put(rs.RUNS, "arun_prev", {
                    "id": "arun_prev", "session_id": "r1", "created_by_name": "Alice",
                    "agent_name": "架构师", "work_branch": "polylogue/arun/12345678",
                    "result": {"handoff_path": "handoff/12345678/01.md", "files_changed": 3, "additions": 40, "deletions": 5},
                })
                db.put("wb_memory", "m1", {
                    "id": "m1", "room_id": "r1", "scope": "session", "kind": "decision",
                    "content": "默认保持单机 SQLite 无外部强依赖", "pinned": True, "confirmed": True,
                })
                db.put("wb_memory", "m2", {
                    "id": "m2", "room_id": "r1", "scope": "session", "kind": "fact",
                    "content": "未置顶条目不应自动注入", "pinned": False, "confirmed": True,
                })
                db.put("wb_memory", "m3", {
                    "id": "m3", "room_id": "r1", "scope": "session", "kind": "decision",
                    "content": "已删除条目不应注入", "pinned": True, "confirmed": True,
                    "deleted_at": datetime.now(timezone.utc).isoformat(),
                })
            run = {
                "session_id": "r1", "continue_from": "arun_prev",
                "prompt": "接着实现单元测试", "agent_name": "执行者", "agent_role": "写代码并自测",
            }
            hint = rs.continuity_hint(run, db)
            self.assertIn("跨轮次延续上下文", hint)
            self.assertIn("handoff/12345678/01.md", hint)
            self.assertIn("默认保持单机 SQLite 无外部强依赖", hint)
            self.assertNotIn("未置顶条目不应自动注入", hint)
            self.assertNotIn("已删除条目不应注入", hint)
            self.assertEqual(rs.instructed(run), "接着实现单元测试\n\n---\n你在这个任务里的角色：执行者\n分工说明：\n写代码并自测")
        finally:
            db.close()
