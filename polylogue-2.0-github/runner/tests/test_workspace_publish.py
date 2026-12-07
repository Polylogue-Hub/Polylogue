"""Preparing a run against a shared remote: real bare repository and clones in a temporary directory."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from polylogue_runner.workspace import Workspaces, WorkspaceError, git
from tests.support import commit, head, testbed, workspace

BRANCH = "polylogue/arun/11111111"


class PrepareWithRemoteTests(TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.origin, self.a, self.b = testbed(self.root)
        self.config, ws = workspace(self.root, "runner-a", self.a)
        self.ws = Workspaces(self.config)
        self.spec = dict(workspace_id=ws, id="arun_" + "1" * 32, base_ref="main", work_branch=BRANCH,
                         publish=dict(remote="origin"))
        self.resume = dict(self.spec, publish=dict(remote="origin", **{"continue": True}))

    def advance_main_from_b(self):
        sha = commit(self.b, "CHANGES.md", "- change\n", "Member B: change")
        git(self.b, "push", "--quiet", "origin", "main")
        return sha

    def push_task_branch_from_b(self, text="from b\n"):
        """Member B puts the task branch on the remote; member A has never seen it."""
        git(self.b, "fetch", "--quiet", "origin")
        exists = not git(self.b, "rev-parse", "--verify", "--quiet", "refs/remotes/origin/" + BRANCH, check=False).returncode
        git(self.b, "checkout", "--quiet", "-B", BRANCH, "origin/" + BRANCH if exists else "origin/main")
        sha = commit(self.b, "task.txt", text, "task work")
        git(self.b, "push", "--quiet", "origin", BRANCH)
        return sha

    def primary(self):
        return [git(self.a, *args).stdout for args in (("rev-parse", "HEAD"), ("status", "--porcelain"),
                                                       ("rev-parse", "refs/heads/main"))]

    def error(self, spec):
        with self.assertRaises(WorkspaceError) as caught:
            self.ws.prepare(spec)
        return caught.exception

    # New task ---------------------------------------------------------------

    def test_new_task_starts_from_the_remote_base_not_the_stale_local_one(self):
        stale = head(self.a, "refs/heads/main")
        newest = self.advance_main_from_b()
        before = self.primary()
        tree = self.ws.prepare(self.spec)
        self.assertNotEqual(newest, stale)
        self.assertEqual(tree.base_sha, newest)
        self.assertEqual(head(tree.path), newest)
        self.assertEqual((tree.branch, tree.remote), (BRANCH, "origin"))
        self.assertEqual(self.primary(), before)
        self.assertEqual(head(self.a, "refs/heads/main"), stale)
        self.ws.discard(tree)

    def test_new_task_ignores_a_base_that_exists_only_locally(self):
        git(self.a, "branch", "local-only")
        failure = self.error(dict(self.spec, base_ref="local-only"))
        self.assertEqual(failure.code, "remote_unavailable")
        self.assertFalse(git(self.a, "branch", "--list", BRANCH).stdout.strip())

    def test_new_task_with_an_unreachable_remote(self):
        gone = self.root / "Gone Remote.git"
        git(self.a, "remote", "set-url", "origin", str(gone))
        failure = self.error(self.spec)
        self.assertEqual(failure.code, "remote_unavailable")
        for secret in (str(gone), gone.as_posix(), "Gone Remote", self.root.name):
            self.assertNotIn(secret.lower(), str(failure).lower())
        self.assertIn("origin", str(failure))

    def test_new_task_refuses_an_existing_local_task_branch(self):
        git(self.a, "branch", BRANCH)
        kept = head(self.a, BRANCH)
        self.assertEqual(self.error(self.spec).code, "branch_exists")
        self.assertEqual(head(self.a, BRANCH), kept)

    def test_remote_name_cannot_smuggle_an_option(self):
        for name in ("--upload-pack=x", "-o", "a b", "", "../x"):
            with self.subTest(name=name):
                self.assertEqual(self.error(dict(self.spec, publish=dict(remote=name))).code, "workspace_invalid")

    # Continue ---------------------------------------------------------------

    def test_continue_creates_the_branch_from_the_remote_when_this_machine_never_had_it(self):
        tip = self.push_task_branch_from_b()
        before = self.primary()
        tree = self.ws.prepare(dict(self.resume, base_ref="ignored when continuing"))
        self.assertEqual(tree.base_sha, tip)
        self.assertEqual(head(self.a, BRANCH), tip)
        self.assertEqual((tree.path / "task.txt").read_text(encoding="utf8"), "from b\n")
        self.assertEqual(self.primary(), before)
        self.ws.discard(tree)

    def test_continue_moves_an_older_local_branch_to_the_remote_tip(self):
        first = self.push_task_branch_from_b()
        self.ws.discard(self.ws.prepare(self.resume))
        self.assertEqual(head(self.a, BRANCH), first)
        second = self.push_task_branch_from_b("from b again\n")
        tree = self.ws.prepare(self.resume)
        self.assertEqual((tree.base_sha, head(self.a, BRANCH)), (second, second))
        self.ws.discard(tree)
        # Already at the remote tip: nothing to move, still accepted.
        tree = self.ws.prepare(self.resume)
        self.assertEqual(tree.base_sha, second)
        self.ws.discard(tree)

    def test_continue_sets_unpushed_local_commits_aside_and_starts_from_the_remote(self):
        self.push_task_branch_from_b()
        self.ws.discard(self.ws.prepare(self.resume))
        git(self.a, "checkout", "--quiet", BRANCH)
        unpushed = commit(self.a, "local.txt", "only here\n", "not pushed")
        git(self.a, "checkout", "--quiet", "main")
        before = self.primary()
        kept = []
        for label in ("ahead of the remote", "diverged from the remote"):
            with self.subTest(label):
                tip = head(self.b, BRANCH)
                tree = self.ws.prepare(self.resume)
                self.assertRegex(tree.kept, "^" + BRANCH + r"-local-[0-9]{8}T[0-9]{6}Z(-[0-9]+)?$")
                self.assertEqual(head(self.a, tree.kept), unpushed)
                self.assertEqual((tree.base_sha, head(self.a, BRANCH), head(tree.path)), (tip, tip, tip))
                self.assertFalse((tree.path / "local.txt").exists())
                self.assertEqual(self.primary(), before)
                kept.append(tree.kept)
                self.ws.discard(tree)
            # Put the same commits back on the task branch and let the remote move on.
            git(self.a, "branch", "-f", BRANCH, unpushed)
            self.push_task_branch_from_b(f"remote moved on after {label}\n")
        self.assertEqual(len(set(kept)), 2)
        for name in kept:
            self.assertEqual(head(self.a, name), unpushed)

    def test_continue_leaves_no_kept_branch_when_nothing_is_set_aside(self):
        self.push_task_branch_from_b()
        tree = self.ws.prepare(self.resume)
        self.assertIsNone(tree.kept)
        self.ws.discard(tree)
        self.push_task_branch_from_b("newer\n")
        tree = self.ws.prepare(self.resume)
        self.assertIsNone(tree.kept)
        self.assertEqual(git(self.a, "branch", "--list", "*-local-*").stdout.strip(), "")
        self.ws.discard(tree)

    def test_continue_refuses_a_branch_checked_out_in_the_workspace(self):
        self.push_task_branch_from_b()
        self.ws.discard(self.ws.prepare(self.resume))
        git(self.a, "checkout", "--quiet", BRANCH)
        held = head(self.a)
        self.push_task_branch_from_b("newer\n")
        self.assertEqual(self.error(self.resume).code, "branch_exists")
        self.assertEqual(head(self.a), held)
        # Also when the checked-out branch has commits of its own: it is never renamed under the member.
        mine = commit(self.a, "mine.txt", "mine\n", "member's own")
        self.assertEqual(self.error(self.resume).code, "branch_exists")
        self.assertEqual((head(self.a), git(self.a, "symbolic-ref", "--short", "HEAD").stdout.strip()), (mine, BRANCH))

    def test_continue_without_the_branch_on_the_remote(self):
        self.assertEqual(self.error(self.resume).code, "remote_unavailable")
        self.assertFalse(git(self.a, "branch", "--list", BRANCH).stdout.strip())

    # Phase 1 behaviour --------------------------------------------------------

    def test_without_publish_nothing_is_fetched(self):
        stale = head(self.a, "refs/heads/main")
        self.advance_main_from_b()
        spec = {key: value for key, value in self.spec.items() if key != "publish"}
        tree = self.ws.prepare(spec)
        self.assertEqual(tree.base_sha, stale)
        self.assertIsNone(tree.remote)
        self.assertEqual(head(self.a, "refs/remotes/origin/main"), stale)
        self.ws.discard(tree)

    def test_task_branch_name_is_checked(self):
        self.push_task_branch_from_b()
        other = dict(self.resume, id="arun_" + "2" * 32)
        tree = self.ws.prepare(other)  # a continuing run has its own id and the task's branch
        self.assertEqual(tree.branch, BRANCH)
        self.ws.discard(tree)
        self.assertEqual(self.error(dict(self.spec, id="arun_" + "2" * 32)).code, "workspace_invalid")
        for name in ("main", "polylogue/arun/../../main", "polylogue/arun/1111111", "refs/heads/polylogue/arun/11111111"):
            with self.subTest(name=name):
                self.assertEqual(self.error(dict(other, work_branch=name)).code, "workspace_invalid")
