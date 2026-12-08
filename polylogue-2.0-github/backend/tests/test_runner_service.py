from datetime import timedelta
from unittest import TestCase
from unittest.mock import patch

from app import runner_service as s
from app.auth import ApiError
from app.db import Store, now


class BranchNameTests(TestCase):
    def test_normalize_branch_ref(self):
        self.assertEqual(s.normalize_branch_ref("main"), "refs/heads/main")
        self.assertEqual(s.normalize_branch_ref(" refs/heads/feature/x "), "refs/heads/feature/x")
        for bad in ("", "refs/heads/", "../main", "a..b", ".hidden", "end.", "a//b", "x.lock", "dir/x.lock/y",
                    "/lead", "trail/", "-flag", "a/.b", "has space", "x" * 161):
            with self.assertRaises(ValueError, msg=bad):
                s.normalize_branch_ref(bad)


class RunnerStateTests(TestCase):
    def setUp(self):
        self.db = Store(":memory:")
        self.addCleanup(self.db.close)
        self.t = now()
        self.notices = []
        self.runner = dict(id="rn", owner_id="u", name="device", slots=1)
        self.user = dict(id="u", name="user")
        self.room = dict(id="room", member_ids=["u"])
        with self.db.transaction():
            self.db.put("wb_rooms", "room", self.room)
            run = s.queued(self.db, self.room, self.user, self.runner, dict(id="ws", name="repo"),
                           dict(prompt="hi", model=None, driver="mock", base_ref="main", policy={}, client_id=None),
                           self.t, self.notices)
        self.id = run["id"]

    def transition(self, fn, payload):
        with self.db.transaction():
            return fn(self.db, self.db.get(s.RUNS, self.id), payload, self.t, self.notices)

    def claim(self):
        with self.db.transaction():
            return s.claim(self.db, self.runner, self.t, self.notices)

    def batch(self, seq, token=1):
        return dict(fencing_token=token, events=[dict(type="run.started", client_seq=seq)], deltas=[])

    def test_complete_sequence_and_replay(self):
        self.assertEqual(self.claim()["agent_run"]["id"], self.id)
        self.assertIsNone(self.claim()["agent_run"])
        result = dict(status="succeeded", fencing_token=1, last_client_seq=0, usage=None, error=None, result=None)
        with self.assertRaisesRegex(ApiError, "Missing"):
            self.transition(s.complete, result)
        with self.assertRaisesRegex(ApiError, "Unexpected"):
            self.transition(s.events, self.batch(2))
        self.transition(s.events, self.batch(1))
        self.transition(s.events, self.batch(1))
        with self.assertRaisesRegex(ApiError, "Unexpected"):
            self.transition(s.complete, result)
        result["last_client_seq"] = 1
        closed = self.transition(s.complete, result)
        self.assertEqual(closed, self.transition(s.complete, result))
        with self.assertRaisesRegex(ApiError, "Different"):
            self.transition(s.complete, dict(result, status="failed"))
        with self.assertRaises(ApiError):
            self.transition(s.events, self.batch(1))
        self.assertEqual([e["type"] for e in self.db.run_events(self.id)],
                         ["run.queued", "run.claimed", "run.started", "run.terminal"])

    def test_expiry_and_stale_token(self):
        self.claim()
        with self.assertRaises(ApiError):
            self.transition(s.events, self.batch(1, token=2))
        self.transition(s.cancel, self.user)
        s.reap(self.db, self.t + timedelta(seconds=61))
        self.assertEqual(self.db.get(s.RUNS, self.id)["error"]["code"], "runner_lost")
        with self.assertRaises(ApiError):
            self.transition(s.events, self.batch(1))

    def test_queue_timeout_and_departed_creator(self):
        with self.db.transaction():
            self.db.put("wb_rooms", "room", dict(self.room, member_ids=[]))
        self.assertIsNone(self.claim()["agent_run"])
        s.reap(self.db, self.t + timedelta(minutes=10))
        self.assertEqual(self.db.get(s.RUNS, self.id)["error"]["code"], "not_claimed")

    def test_queued_cancel(self):
        self.assertEqual(self.transition(s.cancel, self.user)["status"], "cancelled")
        with self.assertRaises(ApiError):
            self.transition(s.cancel, self.user)

    def test_running_cancel_and_cap(self):
        self.claim()
        with patch.object(s, "MAX_EVENTS", 4):
            self.transition(s.events, self.batch(1))
            self.transition(s.cancel, self.user)
            result = self.transition(s.complete, dict(fencing_token=1, last_client_seq=1, status="cancelled",
                                                      error=None, result=None, usage=None))
        self.assertTrue(result["events_truncated"])
        self.assertEqual(self.db.run_events(self.id)[-1]["type"], "run.terminal")
