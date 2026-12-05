"""WP3 tests: all 6 prototype merge verification scenarios + mirror repo, remote push, approval binding, manual fallback."""

from contextlib import ExitStack
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from fastapi.testclient import TestClient

from app.config import Settings
from app.db import Store
from app.main import create_app
from app.merge_verify import (
    MergeBlocked,
    PushFailed,
    RecheckRequired,
    git,
    publish_verified,
    revision,
    temp_worktree,
    verify_candidate,
)


ORIGIN = "https://polylogue.test"


def write_json(tree: Path, filename: str, value):
    (tree / filename).write_text(json.dumps(value, indent=2) + "\n", encoding="utf-8")


def contract_runner(tree: Path, _command: str) -> tuple[bool, str]:
    """Same deterministic contract recipe as polylogue_merge_demo.py."""
    try:
        frontend = json.loads((tree / "frontend.json").read_text(encoding="utf-8"))
        backend = json.loads((tree / "backend.json").read_text(encoding="utf-8"))
        mode = frontend["mode"]
        modes = backend["supported_modes"]
        if not isinstance(mode, str) or not isinstance(modes, list) or not all(isinstance(m, str) for m in modes):
            return False, "前端 mode 应为字符串，后端 supported_modes 应为字符串数组"
        if mode not in modes:
            return False, f"前端默认模式 {mode!r} 不在后端支持列表中"
        return True, "contract ok"
    except (OSError, ValueError, KeyError, TypeError) as exc:
        return False, f"验证输入无效：{exc}"


def init_demo_repo(root: Path) -> Path:
    repo = root / "origin.git"
    seed = root / "seed"
    git(root, "init", "--quiet", "--bare", "-b", "main", str(repo))
    git(repo, "worktree", "add", "--orphan", "-b", "main", str(seed))
    write_json(seed, "frontend.json", {"mode": "basic"})
    write_json(seed, "backend.json", {"supported_modes": ["basic", "detail", "compact"]})
    git(seed, "add", "frontend.json", "backend.json")
    git(seed, "commit", "--quiet", "-m", "Initial client and API")
    git(repo, "worktree", "remove", str(seed))
    git(repo, "branch", "task/demo", "main")
    edit_repo_branch(repo, "task/demo", "frontend.json", {"mode": "detail"})
    return repo


def edit_repo_branch(repo: Path, branch: str, filename: str, value) -> str:
    with temp_worktree(repo, branch, detached=False) as tree:
        write_json(tree, filename, value)
        git(tree, "add", "--", filename)
        git(tree, "commit", "--quiet", "-m", f"Update {filename}")
        return revision(tree, "HEAD")


class PrototypeScenariosWP3Tests(TestCase):
    """All 6 scenarios ported directly from polylogue_merge_demo.py."""

    def setUp(self):
        tmp = TemporaryDirectory(prefix="polylogue-wp3-")
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.repo = init_demo_repo(self.root)
        self.db = Store(":memory:")
        self.addCleanup(self.db.close)

    def _verify(self):
        return verify_candidate(
            self.repo,
            self.db,
            session_id="r_demo",
            target_branch="main",
            source_branch="task/demo",
            test_command="contract-check",
            recipe_name="client-api-mode/v1",
            runner=contract_runner,
        )

    def test_1_verified_commit_is_the_published_commit(self):
        run = self._verify()
        self.assertEqual(run["verdict"], "passed")
        candidate = revision(self.repo, f"refs/polylogue/checks/{run['id']}")
        self.assertEqual(candidate, run["candidate_sha"])
        self.assertEqual(publish_verified(self.repo, self.db, run["id"], expected_recipe="client-api-mode/v1"), "merged")
        self.assertEqual(revision(self.repo, "refs/heads/main"), candidate)

    def test_background_reader_cannot_observe_rolled_back_run(self):
        from concurrent.futures import ThreadPoolExecutor
        from threading import Event
        started = Event()
        def read():
            started.set()
            return self.db.get("checks", "pending")
        with ThreadPoolExecutor() as pool:
            with self.assertRaises(ValueError), self.db.transaction():
                self.db.put("checks", "pending", "uncommitted")
                reader = pool.submit(read)
                self.assertTrue(started.wait(2))
                self.assertRaises(TimeoutError, reader.result, timeout=0.05)
                raise ValueError("rollback")
            self.assertIsNone(reader.result(timeout=2))

    def test_diff_preserves_unicode_and_both_sides_of_rename(self):
        from app.merge_verify import changed_files_between
        with temp_worktree(self.repo, "main") as tree:
            old = revision(tree, "HEAD")
            git(tree, "mv", "frontend.json", "接口.json")
            git(tree, "commit", "-qm", "rename")
            self.assertCountEqual(changed_files_between(self.repo, old, revision(tree, "HEAD")),
                                  ["frontend.json", "接口.json"])

    def test_sandbox_timeout_removes_named_container(self):
        import subprocess
        from unittest.mock import patch
        from app.merge_verify import docker_recipe_runner
        with patch("app.merge_verify.subprocess.run", side_effect=[subprocess.TimeoutExpired("docker", 1), None]) as run:
            passed, detail = docker_recipe_runner(timeout=1)(self.root, "run-tests")
        self.assertFalse(passed)
        self.assertIn("超时", detail)
        command = run.call_args_list[0].args[0]
        name = command[command.index("--name") + 1]
        self.assertEqual(run.call_args_list[1].args[0], ["docker", "rm", "-f", name])

    def test_concurrent_publish_has_one_receipt(self):
        from concurrent.futures import ThreadPoolExecutor
        run = self._verify()
        with ThreadPoolExecutor(max_workers=4) as pool:
            outcomes = list(pool.map(lambda _: publish_verified(self.repo, self.db, run["id"]), range(4)))
        self.assertCountEqual(outcomes, ["merged", "already_merged", "already_merged", "already_merged"])

    def test_concurrent_remote_publish_has_one_receipt(self):
        from concurrent.futures import ThreadPoolExecutor
        from app.merge_verify import ensure_mirror_repo
        mirror = ensure_mirror_repo(self.root, "room", str(self.repo))
        run = verify_candidate(mirror, self.db, session_id="room", source_branch="task/demo")
        with ThreadPoolExecutor(max_workers=3) as pool:
            outcomes = list(pool.map(lambda _: publish_verified(mirror, self.db, run["id"], push_remote=True), range(3)))
        self.assertCountEqual(outcomes, ["merged", "already_merged", "already_merged"])
        self.assertEqual(revision(self.repo, "refs/heads/main"), run["candidate_sha"])

    def test_2_duplicate_request(self):
        run = self._verify()
        self.assertEqual(publish_verified(self.repo, self.db, run["id"]), "merged")
        newer = edit_repo_branch(self.repo, "main", "notes.json", {"review": "done"})
        self.assertEqual(publish_verified(self.repo, self.db, run["id"]), "already_merged")
        self.assertEqual(revision(self.repo, "refs/heads/main"), newer)

    def test_3_target_changed(self):
        run = self._verify()
        newer = edit_repo_branch(self.repo, "main", "notes.json", {"updated": True})
        with self.assertRaises(RecheckRequired):
            publish_verified(self.repo, self.db, run["id"])
        self.assertEqual(revision(self.repo, "refs/heads/main"), newer)

    def test_4_source_changed(self):
        base = revision(self.repo, "refs/heads/main")
        run = self._verify()
        edit_repo_branch(self.repo, "task/demo", "notes.json", {"updated": True})
        with self.assertRaises(RecheckRequired):
            publish_verified(self.repo, self.db, run["id"])
        self.assertEqual(revision(self.repo, "refs/heads/main"), base)

    def test_5_disjoint_files_can_break_the_contract(self):
        base = edit_repo_branch(self.repo, "main", "backend.json", {"supported_modes": ["basic"]})
        for ref in ("refs/heads/main", "refs/heads/task/demo"):
            with temp_worktree(self.repo, revision(self.repo, ref), detached=True) as tree:
                ok, _ = contract_runner(tree, "")
                self.assertTrue(ok)
        run = self._verify()
        self.assertEqual(run["verdict"], "failed")
        self.assertIn("detail", run["detail"])
        with self.assertRaises(MergeBlocked):
            publish_verified(self.repo, self.db, run["id"])
        self.assertEqual(revision(self.repo, "refs/heads/main"), base)

    def test_6_text_conflict(self):
        base = edit_repo_branch(self.repo, "main", "frontend.json", {"mode": "compact"})
        run = self._verify()
        self.assertEqual((run["verdict"], run["detail"]), ("conflict", "frontend.json"))
        with self.assertRaises(MergeBlocked):
            publish_verified(self.repo, self.db, run["id"])
        self.assertEqual(revision(self.repo, "refs/heads/main"), base)


class MergeVerifyAPIWP3Tests(TestCase):
    def setUp(self):
        self.stack = self.enterContext(ExitStack())
        tmp = self.stack.enter_context(TemporaryDirectory(prefix="polylogue-wp3-api-"))
        self.root = Path(tmp).resolve()
        self.origin = init_demo_repo(self.root)
        self.settings = Settings(database=":memory:", admin_code="TABLE2", fake=True)
        self.app = create_app(self.settings)
        self.client = self.stack.enter_context(TestClient(self.app, base_url=ORIGIN))
        self.app.state.workbench.test_runner = contract_runner

        r = self.client.post("/api/auth/register", json={
            "invite_code": "TABLE2", "username": "host_m", "name": "Host", "password": "HostPass99",
        })
        self.owner = (r.json()["id"], r.cookies.get("rt_session"))
        self.client.cookies.clear()

        ag = self._ok("POST", "/api/agents", json={
            "name": "Coder", "role": "", "provider_id": "compatible", "channel": "compatible",
            "model": "test-model", "base_url": "https://models.example.test/v1", "api_key": "secret-key-1234",
        })
        rm = self._ok("POST", "/api/sessions", json={"title": "RepoRoom", "agent_ids": [ag["id"]]})
        self.rid = rm["id"]
        self._ok("POST", f"/api/sessions/{self.rid}/start")

    def _req(self, method, path, **kwargs):
        headers = {"Cookie": f"rt_session={self.owner[1]}", **kwargs.pop("headers", {})}
        return self.client.request(method, path, headers=headers, **kwargs)

    def _ok(self, method, path, **kwargs):
        r = self._req(method, path, **kwargs)
        self.assertTrue(r.is_success, (method, path, r.status_code, r.text))
        return r.json() if r.content else None

    def test_production_rejects_host_path_and_option_like_remote(self):
        from unittest.mock import patch
        path = f"/api/sessions/{self.rid}/repo/mirror"
        with patch.dict(self.settings.__dict__, fake=False):
            for remote in (str(self.origin), "-invalid:repo"):
                response = self._req("POST", path, json={"remote_url": remote})
                self.assertEqual(response.json()["error"]["code"], "invalid_repo")

    def test_mirror_verify_approval_bound_run_and_atomic_remote_push(self):
        # Configure server-side mirror pointing to local bare origin + test command + push_enabled
        sess = self._ok("POST", f"/api/sessions/{self.rid}/repo/mirror", json={
            "remote_url": str(self.origin),
            "test_command": "pytest -q",
            "push_enabled": True,
        })
        self.assertTrue(sess["server_repo_configured"])

        wt = self._ok("POST", f"/api/sessions/{self.rid}/worktrees", json={
            "worktree_branch": "task/demo", "base_branch": "main", "status": "review",
        })

        # Merging before verification is blocked
        unverified = self._req("POST", f"/api/sessions/{self.rid}/worktrees/{wt['id']}/merge")
        self.assertEqual(unverified.status_code, 409)
        self.assertEqual(unverified.json()["error"]["code"], "verification_required")

        # Run real merge verification
        ver = self._ok("POST", f"/api/sessions/{self.rid}/worktrees/{wt['id']}/verify", json={"fetch": True})
        run = ver["test_run"]
        self.assertEqual(run["verdict"], "passed")
        self.assertFalse(run["tested_without_suite"])
        self.assertEqual(ver["worktree"]["tested_sha"], run["candidate_sha"])

        # Create merge approval bound to run_id
        ap = self._ok("POST", f"/api/sessions/{self.rid}/approvals", json={
            "kind": "git_merge", "risk": "high", "title": "Merge task/demo",
            "command": "git merge task/demo", "worktree_id": wt["id"], "run_id": run["id"],
        })
        # High-risk git_merge approval requires password confirmation
        self.assertEqual(
            self._req("POST", f"/api/sessions/{self.rid}/approvals/{ap['id']}/decide",
                      json={"decision": "approve"}).status_code,
            403,
        )
        self._ok("POST", f"/api/sessions/{self.rid}/approvals/{ap['id']}/decide",
                 json={"decision": "approve", "confirm_password": "HostPass99"})

        # Publish verified commit & push atomically to bare origin
        merged = self._ok("POST", f"/api/sessions/{self.rid}/worktrees/{wt['id']}/merge",
                          json={"approval_id": ap["id"], "run_id": run["id"]})
        self.assertEqual(merged["status"], "merged")
        self.assertEqual(merged["source"], "verified")
        self.assertEqual(merged["merged_sha"], run["candidate_sha"])
        self.assertEqual(merged["publish_result"], "merged")
        # Bare origin's main now points to exact tested candidate SHA
        self.assertEqual(revision(self.origin, "refs/heads/main"), run["candidate_sha"])

    def test_stale_approval_rejected_when_branch_changes(self):
        self._ok("POST", f"/api/sessions/{self.rid}/repo/mirror", json={
            "remote_url": str(self.origin), "test_command": "pytest -q", "push_enabled": False,
        })
        wt = self._ok("POST", f"/api/sessions/{self.rid}/worktrees", json={
            "worktree_branch": "task/demo", "base_branch": "main", "status": "review",
        })
        run = self._ok("POST", f"/api/sessions/{self.rid}/worktrees/{wt['id']}/verify", json={"fetch": True})["test_run"]
        ap = self._ok("POST", f"/api/sessions/{self.rid}/approvals", json={
            "kind": "git_merge", "risk": "high", "title": "Merge", "command": "git merge",
            "worktree_id": wt["id"], "run_id": run["id"],
        })
        # Advance main in mirror (simulating concurrent commit landing before approval)
        mirror = Path(self.app.state.db.get("wb_rooms", self.rid)["mirror_repo_path"])
        edit_repo_branch(mirror, "main", "notes.json", {"concurrent": True})

        # Approving stale run_id returns 409 recheck_required
        stale = self._req("POST", f"/api/sessions/{self.rid}/approvals/{ap['id']}/decide",
                          json={"decision": "approve", "confirm_password": "HostPass99"})
        self.assertEqual(stale.status_code, 409)
        self.assertEqual(stale.json()["error"]["code"], "recheck_required")

    def test_push_failure_returns_clear_error_without_changing_state(self):
        self._ok("POST", f"/api/sessions/{self.rid}/repo/mirror", json={
            "remote_url": str(self.origin), "test_command": "pytest -q", "push_enabled": True,
        })
        wt = self._ok("POST", f"/api/sessions/{self.rid}/worktrees", json={
            "worktree_branch": "task/demo", "base_branch": "main", "status": "review",
        })
        run = self._ok("POST", f"/api/sessions/{self.rid}/worktrees/{wt['id']}/verify", json={"fetch": True})["test_run"]
        path = f"/api/sessions/{self.rid}/worktrees/{wt['id']}/merge"
        self.assertEqual(self._req("POST", path, json={"run_id": run["id"]}).status_code, 403)
        # A passing run with an easier recipe cannot replace the configured test suite.
        custom = self._ok("POST", f"/api/sessions/{self.rid}/worktrees/{wt['id']}/verify", json={"test_command": ""})["test_run"]
        denied = self._req("POST", path, json={"run_id": custom["id"], "confirm_password": "HostPass99"})
        self.assertEqual(denied.status_code, 409)
        # Point mirror's origin to an invalid/unwritable URL to simulate missing push credentials
        mirror = Path(self.app.state.db.get("wb_rooms", self.rid)["mirror_repo_path"])
        base_before = revision(mirror, "refs/heads/main")
        git(mirror, "remote", "set-url", "origin", str(self.root / "no-such-remote.git"))

        res = self._req("POST", f"/api/sessions/{self.rid}/worktrees/{wt['id']}/merge", json={"run_id": run["id"], "confirm_password": "HostPass99"})
        self.assertEqual(res.status_code, 502)
        self.assertEqual(res.json()["error"]["code"], "push_failed")
        # State unchanged: mirror main and worktree status untouched
        self.assertEqual(revision(mirror, "refs/heads/main"), base_before)
        wt_after = next(w for w in self._ok("GET", f"/api/sessions/{self.rid}/worktrees") if w["id"] == wt["id"])
        self.assertEqual(wt_after["status"], "review")

    def test_merge_only_without_test_command_and_manual_mode_without_mirror(self):
        # Room without mirror -> manual merge marks source="manual"
        wt_manual = self._ok("POST", f"/api/sessions/{self.rid}/worktrees", json={
            "worktree_branch": "feat/manual-one", "status": "review",
        })
        merged_m = self._ok("POST", f"/api/sessions/{self.rid}/worktrees/{wt_manual['id']}/merge")
        self.assertEqual(merged_m["source"], "manual")

        # Configure mirror WITHOUT test_command -> merge-only recipe & tested_without_suite=True
        self._ok("POST", f"/api/sessions/{self.rid}/repo/mirror", json={
            "remote_url": str(self.origin), "test_command": "", "push_enabled": False,
        })
        wt_mo = self._ok("POST", f"/api/sessions/{self.rid}/worktrees", json={
            "worktree_branch": "task/demo", "base_branch": "main", "status": "review",
        })
        ver = self._ok("POST", f"/api/sessions/{self.rid}/worktrees/{wt_mo['id']}/verify", json={"fetch": True})
        self.assertEqual(ver["test_run"]["recipe"], "merge-only")
        self.assertTrue(ver["test_run"]["tested_without_suite"])
        self.assertIn("未跑测试", ver["test_run"]["detail"])
