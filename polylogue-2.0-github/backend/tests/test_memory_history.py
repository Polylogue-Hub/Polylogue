from test_workbench import WorkbenchTestCase


class MemoryHistoryTests(WorkbenchTestCase):
    def test_version_actor_and_history_through_room_api(self):
        room, session = self.room([], guests=(self.alice, self.bob))
        base = room + "/memory"
        actor = dict(user_id=self.alice[0], user_name="Alice", agent_name=None, run_id=None)
        item = self.ok("POST", base, self.alice, json=dict(
            scope="session", kind="decision", content="First decision"))
        mid = item["id"]
        path = f"{base}/{mid}"
        history = base + "/history"
        self.assertEqual((item["version"], item["updated_by"]), (1, actor))

        for patch in ({"pinned": True}, {"confirmed": False}, {"content": "First decision"}):
            item = self.ok("PATCH", path, self.alice, json=patch)
            self.assertEqual((item["version"], item["updated_by"]), (1, actor))
        item = self.ok("POST", path + "/confirm", self.owner)
        self.assertTrue(item["confirmed"])
        self.assertEqual((item["version"], item["updated_by"]), (1, actor))

        revised = self.ok("PATCH", path, self.owner, json={"content": "Revised decision"})
        self.assertEqual(revised["version"], 2)
        self.assertEqual(revised["updated_by"]["user_name"], "Host")
        self.assertFalse(revised["confirmed"])
        self.assertEqual(404, self.request("DELETE", path, self.bob).status_code)
        self.ok("DELETE", path, self.alice)
        changes = self.ok("GET", history, self.bob)["changes"]
        self.assertEqual([(c["action"], c["version"], c["content"], c["by"]["user_name"]) for c in changes],
                         [("delete", 2, "Revised decision", "Alice"),
                          ("update", 2, "Revised decision", "Host"),
                          ("create", 1, "First decision", "Alice")])
        self.assertTrue(all(c["session_id"] == session["id"] and c["kind"] == "decision" for c in changes))
        self.assertEqual(changes[:1], self.ok("GET", history + f"?limit=1&memory_id={mid}",
                                             self.bob)["changes"])
        self.assertEqual([], self.ok("GET", history + "?memory_id=missing", self.bob)["changes"])
        self.assertEqual(404, self.request("GET", history, self.outside).status_code)
        for limit in (0, 201):
            self.assertEqual(400, self.request("GET", history + f"?limit={limit}", self.bob).status_code)
        self.ok("DELETE", room, self.owner)
        self.assertEqual([], self.client.app.state.db.room_records("wb_memory_history", session["id"]))

    def test_private_and_legacy_memories(self):
        room, session = self.room([], guests=(self.alice,))
        base = room + "/memory"
        private = self.ok("POST", base, self.alice, json=dict(scope="user", kind="fact", content="private"))
        self.assertEqual(1, private["version"])
        path = f"{base}/{private['id']}"
        self.assertEqual(404, self.request("PATCH", path, self.owner, json={"content": "no"}).status_code)
        self.assertEqual(2, self.ok("PATCH", path, self.alice, json={"content": "private edit"})["version"])
        self.ok("DELETE", path, self.alice)

        db = self.client.app.state.db
        legacy = dict(id="m_legacy", scope="session", kind="fact", content="draft", source={},
                      room_id=session["id"], owner_id=self.alice[0], created_at="2026-01-01T00:00:00+00:00",
                      updated_at="2026-01-01T00:00:00+00:00", expires_at=None,
                      superseded_by=None, pinned=False, confirmed=False, confirmed_by=None)
        with db.transaction():
            db.put("wb_memory", legacy["id"], legacy)
        (item,) = self.ok("GET", base, self.alice)["items"]
        self.assertEqual((item["version"], item["updated_by"]), (1, None))
        self.ok("POST", base + "/m_legacy/confirm", self.alice)
        self.assertEqual([], self.ok("GET", base + "/history", self.owner)["changes"])
        item = self.ok("PATCH", base + "/m_legacy", self.alice, json={"content": "revised"})
        self.assertEqual(2, item["version"])
        self.ok("DELETE", base + "/m_legacy", self.alice)
        changes = self.ok("GET", base + "/history", self.owner)["changes"]
        self.assertEqual([("delete", 2), ("update", 2)], [(c["action"], c["version"]) for c in changes])
