import os
import json
from datetime import timedelta
from fastapi.testclient import TestClient

from app.config import Settings
from app.db import now
from app.main import create_app
from test_workbench import WorkbenchTestCase


def _make_client():
    settings = Settings(
        database=":memory:",
        admin_code="ABCDEFGHJK",
        fake=True,
        secure_cookie=False,
    )
    return TestClient(create_app(settings))


def test_mcp_server_auth_and_tools():
    with _make_client() as client:
        # Unauthenticated MCP call rejected with 401
        r0 = client.post("/api/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
        assert r0.status_code == 401

        # Register owner
        reg = client.post(
            "/api/auth/register",
            json={
                "invite_code": "ABCDEFGHJK",
                "username": "owner_mcp",
                "name": "Owner",
                "password": "StrongPass99",
            },
        )
        assert reg.status_code in (200, 201), reg.text

        # Initialize
        init_res = client.post("/api/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "initialize"})
        assert init_res.status_code == 200
        body = init_res.json()
        assert body["result"]["serverInfo"]["name"] == "polylogue-mcp"
        assert body["result"]["serverInfo"]["version"] == "2.1.0"

        # List tools
        list_res = client.post("/api/mcp", json={"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
        names = [t["name"] for t in list_res.json()["result"]["tools"]]
        assert "polylogue_whoami" in names
        assert "polylogue_list_rooms" in names
        assert "polylogue_list_agents" in names
        assert "polylogue_room_memories" in names
        assert "polylogue_list_reviews" in names

        # Call polylogue_whoami
        who = client.post(
            "/api/mcp",
            json={"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "polylogue_whoami", "arguments": {}}},
        )
        assert who.status_code == 200
        txt = who.json()["result"]["content"][0]["text"]
        assert "owner_mcp" in txt and '"role": "owner"' in txt

        # Call polylogue_room_memories for non-existent room returns clean isError
        bad_mem = client.post(
            "/api/mcp",
            json={
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {"name": "polylogue_room_memories", "arguments": {"room_id": "rm_missing"}},
            },
        )
        assert bad_mem.status_code == 200
        assert bad_mem.json()["result"]["isError"] is True



class RoomMcpTests(WorkbenchTestCase):
    def test_member_can_read_active_room_memory(self):
        room, session = self.room([], guests=(self.alice,))
        for text, extra in (
            ("active", {}),
            ("draft", {"confirmed": False}),
            ("personal", {"scope": "user"}),
            ("expired", {"expires_at": (now() - timedelta(seconds=5)).isoformat()}),
        ):
            item = self.ok("POST", room + "/memory", self.alice,
                           json=dict(scope="session", kind="fact", content=text) | extra)
            if text == "active":
                active = item

        def run(actor, name, **args):
            return self.ok("POST", "/api/mcp", actor, json=dict(jsonrpc="2.0", id=1, method="tools/call",
                           params=dict(name=name, arguments=args)))["result"]

        visible = run(self.alice, "polylogue_list_rooms")
        self.assertEqual([r["id"] for r in json.loads(visible["content"][0]["text"])], [session["id"]])
        result = run(self.alice, "polylogue_room_memories", room_id=session["id"])
        self.assertFalse(result.get("isError", False))
        self.assertEqual(json.loads(result["content"][0]["text"]), [
            dict(id=active["id"], kind="fact", content="active", version=1,
                 author="Alice", updated_at=active["updated_at"])
        ])
        self.assertFalse(run(self.alice, "polylogue_list_reviews", room_id=session["id"]).get("isError", False))
        self.assertTrue(run(self.outside, "polylogue_room_memories", room_id=session["id"])["isError"])
