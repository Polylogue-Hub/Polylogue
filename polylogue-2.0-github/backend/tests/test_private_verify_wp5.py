"""WP5 tests: delegated one-shot private verification (`verify` only, offline wait, expiry, revoke, stale guard)."""

from contextlib import ExitStack
from datetime import timedelta
from unittest import TestCase

from fastapi.testclient import TestClient

from app.config import Settings
from app.db import now
from app.main import create_app


ORIGIN = "https://polylogue.test"


class PrivateVerifyWP5Tests(TestCase):
    def setUp(self):
        self.stack = self.enterContext(ExitStack())
        self.settings = Settings(database=":memory:", admin_code="TABLE2", fake=True)
        self.app = create_app(self.settings)
        self.client = self.stack.enter_context(TestClient(self.app, base_url=ORIGIN))

        r = self.client.post("/api/auth/register", json={
            "invite_code": "TABLE2", "username": "dev_a", "name": "Alice", "password": "AlicePass99",
        })
        self.alice = (r.json()["id"], r.cookies.get("rt_session"))
        self.client.cookies.clear()
        inv = self._ok("POST", "/api/invites", self.alice, json={"note": "Bob"})["code"]
        rb = self.client.post("/api/auth/register", json={
            "invite_code": inv, "username": "qa_b", "name": "Bob", "password": "BobPass99",
        })
        self.bob = (rb.json()["id"], rb.cookies.get("rt_session"))
        self.client.cookies.clear()

        ag = self._ok("POST", "/api/agents", self.alice, json={
            "name": "DevBot", "role": "", "provider_id": "compatible", "channel": "compatible",
            "model": "test-model", "base_url": "https://models.example.test/v1", "api_key": "secret-key-1234",
        })
        rm = self._ok("POST", "/api/sessions", self.alice, json={"title": "VerifyRoom", "agent_ids": [ag["id"]]})
        self.rid = rm["id"]
        rc = self._ok("POST", f"/api/sessions/{self.rid}/invites", self.alice)["code"]
        self._ok("POST", "/api/sessions/join", self.bob, json={"code": rc})
        self._ok("POST", f"/api/sessions/{self.rid}/start", self.alice)

        self.wt = self._ok("POST", f"/api/sessions/{self.rid}/worktrees", self.alice, json={
            "worktree_branch": "feat/compat", "status": "review",
        })
        # Bob pairs his node with Alice via links.py
        self.bob_node_token = self._ok(
            "POST", f"/api/rooms/{self.rid}/links", self.bob, json={"peer_id": self.alice[0], "name": "Bob-QA-Node"}
        )["token"]

    def _req(self, method, path, actor, **kwargs):
        headers = {"Cookie": f"rt_session={actor[1]}", **kwargs.pop("headers", {})}
        return self.client.request(method, path, headers=headers, **kwargs)

    def _ok(self, method, path, actor, **kwargs):
        r = self._req(method, path, actor, **kwargs)
        self.assertTrue(r.is_success, (method, path, r.status_code, r.text))
        return r.json() if r.content else None

    def test_disabled_node_owner_cannot_poll(self):
        db = self.app.state.db
        with db.transaction():
            member = db.get("users", self.bob[0])
            member["disabled"] = True
            db.put("users", self.bob[0], member)
        self.assertEqual(self.client.post("/api/links/poll", headers={"X-Polylogue-Node": self.bob_node_token}).status_code, 401)

    def test_candidate_changed_before_first_result(self):
        path = f"/api/sessions/{self.rid}/private-verifications"
        rec = self._ok("POST", path, self.alice, json={"owner_id": self.bob[0], "candidate_sha": "abcd1234",
            "test_suite_name": "suite", "worktree_id": self.wt["id"]})
        self._ok("POST", f"{path}/{rec['id']}/decide", self.bob, json={"decision": "approve"})
        headers = {"X-Polylogue-Node": self.bob_node_token}
        self.client.post("/api/links/poll?private_verify_ready=true", headers=headers)
        db = self.app.state.db
        with db.transaction():
            wt = db.get("wb_worktrees", self.wt["id"])
            wt["tested_sha"] = "abcd5678"
            db.put("wb_worktrees", wt["id"], wt)
        result = self.client.post(f"/api/links/verify/{rec['id']}/finish", headers=headers, json={
            "case_id": "suite", "passed": True, "sanitized_summary": "ok", "commit_sha": "abcd1234"})
        self.assertEqual(result.json()["status"], "stale_ignored")

    def test_only_verify_op_offline_wait_sanitized_return_and_owner_only_control(self):
        # Non-verify op is rejected
        bad_op = self._req("POST", f"/api/sessions/{self.rid}/private-verifications", self.alice, json={
            "op": "exec", "owner_id": self.bob[0], "candidate_sha": "aaaa1111", "test_suite_name": "compat-v1",
        })
        self.assertEqual(bad_op.status_code, 400)

        # Alice requests private verification from Bob (Bob's node is NOT online yet)
        pv = self._ok("POST", f"/api/sessions/{self.rid}/private-verifications", self.alice, json={
            "op": "verify",
            "owner_id": self.bob[0],
            "candidate_sha": "aaaa1111",
            "test_suite_name": "compat-v1",
            "budget_limit_cny": 5.0,
            "ttl_minutes": 30,
            "worktree_id": self.wt["id"],
        })
        self.assertEqual(pv["status"], "pending_approval")

        # Alice (requester / dev agent) CANNOT self-approve or revoke
        self.assertEqual(
            self._req("POST", f"/api/sessions/{self.rid}/private-verifications/{pv['id']}/decide", self.alice,
                      json={"decision": "approve"}).status_code,
            403,
        )
        self.assertEqual(
            self._req("POST", f"/api/sessions/{self.rid}/private-verifications/{pv['id']}/revoke", self.alice).status_code,
            403,
        )

        # Bob approves while Bob's node is offline -> status is "waiting_for_owner_online"
        approved = self._ok("POST", f"/api/sessions/{self.rid}/private-verifications/{pv['id']}/decide", self.bob,
                            json={"decision": "approve"})
        self.assertEqual(approved["status"], "waiting_for_owner_online")

        unsupported = self.client.post("/api/links/poll", headers={"X-Polylogue-Node": self.bob_node_token})
        self.assertIsNone(unsupported.json()["verify_job"])

        # Bob's node comes online and polls -> automatically claims the verify_job
        polled = self.client.post("/api/links/poll?private_verify_ready=true", headers={"X-Polylogue-Node": self.bob_node_token}).json()
        self.assertIsNone(polled["job"])
        self.assertIsNotNone(polled["verify_job"])
        self.assertEqual(polled["verify_job"]["id"], pv["id"])
        self.assertEqual(polled["verify_job"]["candidate_sha"], "aaaa1111")

        # Extra/unapproved fields in finish payload are rejected (strict 4-field schema!)
        bad_res = self.client.post(
            f"/api/links/verify/{pv['id']}/finish",
            headers={"X-Polylogue-Node": self.bob_node_token},
            json={
                "case_id": "compat-v1", "passed": True, "sanitized_summary": "ok",
                "commit_sha": "aaaa1111", "raw_private_test_code": "assert secret",
            },
        )
        self.assertEqual(bad_res.status_code, 400)

        # Wrong commit_sha is rejected
        wrong_sha = self.client.post(
            f"/api/links/verify/{pv['id']}/finish",
            headers={"X-Polylogue-Node": self.bob_node_token},
            json={"case_id": "compat-v1", "passed": True, "sanitized_summary": "ok", "commit_sha": "bbbb2222"},
        )
        self.assertEqual(wrong_sha.status_code, 409)
        self.assertEqual(wrong_sha.json()["error"]["code"], "commit_mismatch")

        mismatch = self.client.post(
            f"/api/links/verify/{pv['id']}/finish", headers={"X-Polylogue-Node": self.bob_node_token},
            json={"case_id": "other-suite", "passed": True, "sanitized_summary": "ok", "commit_sha": "aaaa1111"},
        )
        self.assertEqual(mismatch.status_code, 409)

        # Valid 4-field sanitized result succeeds
        done = self.client.post(
            f"/api/links/verify/{pv['id']}/finish",
            headers={"X-Polylogue-Node": self.bob_node_token},
            json={"case_id": "compat-v1", "passed": True, "sanitized_summary": "3/3 cases passed", "commit_sha": "aaaa1111"},
        )
        self.assertEqual(done.status_code, 200)
        self.assertEqual(done.json()["status"], "completed")
        self.assertEqual(set(done.json()["result"].keys()), {"case_id", "passed", "sanitized_summary", "commit_sha"})

    def test_revocation_expiry_and_late_old_result_cannot_overwrite_newer_commit(self):
        # Bring Bob's node online
        self.client.post("/api/links/poll?private_verify_ready=true", headers={"X-Polylogue-Node": self.bob_node_token})

        # 1) Revocation blocks node from finishing
        pv_rev = self._ok("POST", f"/api/sessions/{self.rid}/private-verifications", self.alice, json={
            "owner_id": self.bob[0], "candidate_sha": "1111aaaa", "test_suite_name": "suite-r",
        })
        self._ok("POST", f"/api/sessions/{self.rid}/private-verifications/{pv_rev['id']}/decide", self.bob,
                 json={"decision": "approve"})
        polled = self.client.post("/api/links/poll?private_verify_ready=true", headers={"X-Polylogue-Node": self.bob_node_token}).json()
        self.assertEqual(polled["verify_job"]["id"], pv_rev["id"])
        self._ok("POST", f"/api/sessions/{self.rid}/private-verifications/{pv_rev['id']}/revoke", self.bob)
        fin = self.client.post(
            f"/api/links/verify/{pv_rev['id']}/finish",
            headers={"X-Polylogue-Node": self.bob_node_token},
            json={"case_id": "suite-r", "passed": True, "sanitized_summary": "ok", "commit_sha": "1111aaaa"},
        )
        self.assertEqual(fin.status_code, 409)
        self.assertEqual(fin.json()["error"]["code"], "verify_revoked")

        # 2) Expiry automatically marks request expired
        pv_exp = self._ok("POST", f"/api/sessions/{self.rid}/private-verifications", self.alice, json={
            "owner_id": self.bob[0], "candidate_sha": "2222bbbb", "test_suite_name": "suite-e", "ttl_minutes": 1,
        })
        db = self.app.state.db
        rec = db.get("wb_private_verifications", pv_exp["id"])
        rec["expires_at"] = (now() - timedelta(seconds=5)).isoformat()
        with db.transaction():
            db.put("wb_private_verifications", pv_exp["id"], rec)
        dec_exp = self._req("POST", f"/api/sessions/{self.rid}/private-verifications/{pv_exp['id']}/decide", self.bob,
                            json={"decision": "approve"})
        self.assertEqual(dec_exp.status_code, 409)
        self.assertEqual(dec_exp.json()["error"]["code"], "verify_expired")

        # 3) Late result for old commit SHA MUST NOT overwrite result for newer commit SHA!
        pv_old = self._ok("POST", f"/api/sessions/{self.rid}/private-verifications", self.alice, json={
            "owner_id": self.bob[0], "candidate_sha": "3333cccc", "test_suite_name": "compat-v2",
            "worktree_id": self.wt["id"],
        })
        self._ok("POST", f"/api/sessions/{self.rid}/private-verifications/{pv_old['id']}/decide", self.bob,
                 json={"decision": "approve"})
        self.assertEqual(
            self.client.post("/api/links/poll?private_verify_ready=true", headers={"X-Polylogue-Node": self.bob_node_token}).json()["verify_job"]["id"],
            pv_old["id"],
        )

        # New commit arrives; Alice requests verification for new SHA and it completes first
        pv_new = self._ok("POST", f"/api/sessions/{self.rid}/private-verifications", self.alice, json={
            "owner_id": self.bob[0], "candidate_sha": "4444dddd", "test_suite_name": "compat-v2",
            "worktree_id": self.wt["id"],
        })
        self._ok("POST", f"/api/sessions/{self.rid}/private-verifications/{pv_new['id']}/decide", self.bob,
                 json={"decision": "approve"})
        self.assertEqual(
            self.client.post("/api/links/poll?private_verify_ready=true", headers={"X-Polylogue-Node": self.bob_node_token}).json()["verify_job"]["id"],
            pv_new["id"],
        )
        self.assertEqual(
            self.client.post(
                f"/api/links/verify/{pv_new['id']}/finish",
                headers={"X-Polylogue-Node": self.bob_node_token},
                json={"case_id": "compat-v2", "passed": True, "sanitized_summary": "new sha passed", "commit_sha": "4444dddd"},
            ).status_code,
            200,
        )

        # Now late result for pv_old arrives -> marked stale_ignored and does NOT overwrite worktree result!
        late = self.client.post(
            f"/api/links/verify/{pv_old['id']}/finish",
            headers={"X-Polylogue-Node": self.bob_node_token},
            json={"case_id": "compat-v2", "passed": False, "sanitized_summary": "old sha failed", "commit_sha": "3333cccc"},
        )
        self.assertEqual(late.status_code, 200)
        self.assertEqual(late.json()["status"], "stale_ignored")
        self.assertTrue(late.json()["stale_ignored"])

        wt_now = next(w for w in self._ok("GET", f"/api/sessions/{self.rid}/worktrees", self.alice) if w["id"] == self.wt["id"])
        self.assertEqual(wt_now["private_verification"]["commit_sha"], "4444dddd")
        self.assertTrue(wt_now["private_verification"]["passed"])
