"""WP6 tests: stale review conclusions computed via git diff + OpenAPI intent changes & owner WS alerts."""

from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.merge_verify import git, revision, temp_worktree


ORIGIN = "https://polylogue.test"


def edit_file_branch(repo: Path, branch: str, filename: str, content: str) -> str:
    with temp_worktree(repo, branch, detached=False) as tree:
        (tree / filename).write_text(content, encoding="utf-8")
        git(tree, "add", "--", filename)
        git(tree, "commit", "--quiet", "-m", f"Update {filename}")
        return revision(tree, "HEAD")


class StaleReviewsWP6Tests(TestCase):
    def setUp(self):
        self.stack = self.enterContext(ExitStack())
        tmp = self.stack.enter_context(TemporaryDirectory(prefix="polylogue-wp6-"))
        self.root = Path(tmp).resolve()
        self.origin = self.root / "origin.git"
        seed = self.root / "seed"
        git(self.root, "init", "--quiet", "--bare", "-b", "main", str(self.origin))
        git(self.origin, "worktree", "add", "--orphan", "-b", "main", str(seed))
        (seed / "auth.py").write_text("def login(): return True\n", encoding="utf-8")
        (seed / "copy.txt").write_text("Welcome to Polylogue\n", encoding="utf-8")
        git(seed, "add", "auth.py", "copy.txt")
        git(seed, "commit", "--quiet", "-m", "v1")
        git(self.origin, "worktree", "remove", str(seed))
        self.v1_sha = revision(self.origin, "refs/heads/main")
        git(self.origin, "branch", "feat/auth-refactor", "main")

        self.settings = Settings(database=":memory:", admin_code="TABLE2", fake=True)
        self.app = create_app(self.settings)
        self.client = self.stack.enter_context(TestClient(self.app, base_url=ORIGIN))
        self.app.state.workbench.test_runner = lambda _tree, _cmd: (True, "all checks passed")

        r = self.client.post("/api/auth/register", json={
            "invite_code": "TABLE2", "username": "rev_a", "name": "Alice", "password": "AlicePass99",
        })
        self.alice = (r.json()["id"], r.cookies.get("rt_session"))
        self.client.cookies.clear()
        inv = self._ok("POST", "/api/invites", self.alice, json={"note": "Bob"})["code"]
        rb = self.client.post("/api/auth/register", json={
            "invite_code": inv, "username": "rev_b", "name": "Bob", "password": "BobPass99",
        })
        self.bob = (rb.json()["id"], rb.cookies.get("rt_session"))
        self.client.cookies.clear()

        ag = self._ok("POST", "/api/agents", self.alice, json={
            "name": "Dev", "role": "", "provider_id": "compatible", "channel": "compatible",
            "model": "test-model", "base_url": "https://models.example.test/v1", "api_key": "secret-key-1234",
        })
        rm = self._ok("POST", "/api/sessions", self.alice, json={"title": "ReviewRoom", "agent_ids": [ag["id"]]})
        self.rid = rm["id"]
        rc = self._ok("POST", f"/api/sessions/{self.rid}/invites", self.alice)["code"]
        self._ok("POST", "/api/sessions/join", self.bob, json={"code": rc})
        self._ok("POST", f"/api/sessions/{self.rid}/start", self.alice)
        self._ok("POST", f"/api/sessions/{self.rid}/repo/mirror", self.alice, json={
            "remote_url": str(self.origin), "test_command": "pytest -q", "push_enabled": False,
        })

    def _req(self, method, path, actor, **kwargs):
        headers = {"Cookie": f"rt_session={actor[1]}", **kwargs.pop("headers", {})}
        return self.client.request(method, path, headers=headers, **kwargs)

    def _ok(self, method, path, actor, **kwargs):
        r = self._req(method, path, actor, **kwargs)
        self.assertTrue(r.is_success, (method, path, r.status_code, r.text))
        return r.json() if r.content else None

    def test_git_diff_marks_only_affected_conclusions_needs_review_and_notifies_owner(self):
        # Bob owns conclusion #1 ("旧客户端仍能登录", depends on auth.py & POST /api/auth/login)
        c_auth = self._ok("POST", f"/api/sessions/{self.rid}/reviews", self.bob, json={
            "text": "旧客户端仍能登录",
            "verified_sha": self.v1_sha,
            "depends_files": ["auth.py"],
            "depends_apis": ["POST /api/auth/login"],
            "test_case_id": "test_legacy_login",
        })
        # Alice owns conclusion #2 ("登录页文案正确", depends on copy.txt)
        c_copy = self._ok("POST", f"/api/sessions/{self.rid}/reviews", self.alice, json={
            "text": "登录页文案正确",
            "verified_sha": self.v1_sha,
            "depends_files": ["copy.txt"],
            "test_case_id": "test_copy",
        })
        self.assertEqual(c_auth["status"], "valid")
        self.assertEqual(c_copy["status"], "valid")

        # New commit on feat/auth-refactor modifies ONLY auth.py
        edit_file_branch(self.origin, "feat/auth-refactor", "auth.py", "def login(): return 'v2'\n")
        wt = self._ok("POST", f"/api/sessions/{self.rid}/worktrees", self.alice, json={
            "worktree_branch": "feat/auth-refactor", "base_branch": "main", "status": "review",
        })

        # Bob listens on /ws/user; when Alice runs WP3 verify, Bob gets `review_stale`!
        with self.client.websocket_connect(
            ORIGIN.replace("https:", "wss:") + "/ws/user",
            headers={"Cookie": f"rt_session={self.bob[1]}", "Origin": ORIGIN},
        ) as ws:
            ws.receive_json()  # hello
            ver = self._ok("POST", f"/api/sessions/{self.rid}/worktrees/{wt['id']}/verify", self.alice, json={"fetch": True})
            new_sha = ver["test_run"]["candidate_sha"]
            evt = ws.receive_json()
            self.assertEqual(evt["type"], "review_stale")
            self.assertEqual(evt["conclusion"]["id"], c_auth["id"])
            self.assertIn("auth.py", evt["reason"]["changed_files"])
            self.assertEqual(evt["reason"]["diff_range"], f"{self.v1_sha}..{new_sha}")

        # Verify statuses: auth conclusion is needs_review, copy conclusion stays valid!
        all_reviews = {r["id"]: r for r in self._ok("GET", f"/api/sessions/{self.rid}/reviews", self.alice)}
        self.assertEqual(all_reviews[c_auth["id"]]["status"], "needs_review")
        self.assertEqual(all_reviews[c_copy["id"]]["status"], "valid")

        # Bob reconfirms c_auth at new_sha -> back to valid
        reconf = self._ok("POST", f"/api/sessions/{self.rid}/reviews/{c_auth['id']}/reconfirm", self.bob, json={
            "verified_sha": new_sha, "note": "已复测旧客户端",
        })
        self.assertEqual(reconf["status"], "valid")
        self.assertEqual(reconf["verified_sha"], new_sha)

        # API intent declaration change also marks c_auth as needs_review
        self._ok("PUT", f"/api/sessions/{self.rid}/worktrees/{wt['id']}/intent", self.alice, json={
            "uses": [], "changes": ["POST /api/auth/login#invite_code"],
        })
        stale_list = self._ok("GET", f"/api/sessions/{self.rid}/reviews?status=needs_review", self.bob)
        self.assertEqual([r["id"] for r in stale_list], [c_auth["id"]])
