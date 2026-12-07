"""Pushing the task branch (plan 5.3 and 5.4) against a real bare remote."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, mock

from polylogue_runner import workspace as module
from polylogue_runner.workspace import Workspaces, WorkspaceError, git, remote_error
from tests.support import commit, head, testbed, workspace

BRANCH = "polylogue/arun/11111111"
REF = "refs/heads/" + BRANCH


def refs(repo):
    return dict(reversed(line.split()) for line in git(repo, "for-each-ref", "--format=%(objectname) %(refname)").stdout.splitlines())


def reject_pushes(origin, text="policy: task branches are closed"):
    hook = origin / "hooks" / "pre-receive"
    hook.parent.mkdir(exist_ok=True)
    hook.write_text(f"#!/bin/sh\necho '{text}' >&2\nexit 1\n", encoding="utf8", newline="\n")
    os.chmod(hook, 0o755)


class PublishTests(TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.origin, self.a, self.b = testbed(self.root)
        self.config, ws = workspace(self.root, "runner-a", self.a)
        self.ws = Workspaces(self.config)
        self.spec = dict(workspace_id=ws, id="arun_" + "1" * 32, base_ref="main", work_branch=BRANCH,
                         publish=dict(remote="origin"))
        self.pauses = []

    def finished(self):
        tree = self.ws.prepare(self.spec)
        (tree.path / "work.txt").write_text("work\n", encoding="utf8", newline="\n")
        return tree, self.ws.finalize(tree, "done")["head_sha"]

    def calls(self, spy, command):
        return [call.args[1:] for call in spy.call_args_list if call.args[1] == command]

    def failure(self, tree, sha):
        with self.assertRaises(WorkspaceError) as caught:
            self.ws.publish(tree, sha, pause=self.pauses.append)
        self.assertEqual(caught.exception.code, "push_failed")
        return str(caught.exception)

    def test_push_adds_exactly_the_task_branch(self):
        tree, sha = self.finished()
        git(self.a, "tag", "local-tag")
        git(self.a, "branch", "private-experiment")
        before = refs(self.origin)
        with mock.patch.object(module, "git", wraps=git) as spy:
            self.ws.publish(tree, sha, pause=self.pauses.append)
        self.assertEqual(refs(self.origin), before | {REF: sha})
        self.assertEqual(self.pauses, [])
        pushes = self.calls(spy, "push")
        self.assertEqual(pushes, [("push", "--porcelain", "origin", f"{REF}:{REF}")])
        self.assertTrue(all(call.kwargs.get("network") for call in spy.call_args_list
                            if call.args[1] in ("push", "ls-remote")))
        self.assertEqual(head(self.a), head(self.a, "refs/heads/main"))

    def test_network_commands_never_wait_for_input(self):
        with mock.patch.object(module.subprocess, "run") as run:
            git(self.a, "ls-remote", "origin", network=True)
            online = run.call_args.kwargs["env"]
            git(self.a, "status")
            offline = run.call_args.kwargs["env"]
        self.assertEqual((online["GIT_TERMINAL_PROMPT"], online["GCM_INTERACTIVE"]), ("0", "Never"))
        self.assertEqual(offline["GIT_TERMINAL_PROMPT"], "0")
        self.assertEqual(run.call_args.kwargs["stdin"], module.subprocess.DEVNULL)
        self.assertIn("core.hooksPath=" + os.devnull, run.call_args.args[0])

    def test_remote_rejection_fails_once_and_keeps_the_local_branch(self):
        tree, sha = self.finished()
        reject_pushes(self.origin)
        before = refs(self.origin)
        with mock.patch.object(module, "git", wraps=git) as spy:
            message = self.failure(tree, sha)
        self.assertEqual(len(self.calls(spy, "push")), 1)
        self.assertEqual(self.pauses, [])
        self.assertIn("policy: task branches are closed", message)
        self.assertEqual(refs(self.origin), before)
        self.assertEqual(head(self.a, BRANCH), sha)
        for secret in (str(self.origin), self.origin.as_posix(), self.root.name):
            self.assertNotIn(secret.lower(), message.lower())

    def test_remote_branch_that_moved_on_is_not_overwritten(self):
        tree, sha = self.finished()
        git(self.b, "checkout", "--quiet", "-b", BRANCH, "origin/main")
        theirs = commit(self.b, "theirs.txt", "theirs\n", "pushed first")
        git(self.b, "push", "--quiet", "origin", BRANCH)
        with mock.patch.object(module, "git", wraps=git) as spy:
            message = self.failure(tree, sha)
        self.assertEqual(len(self.calls(spy, "push")), 1)
        self.assertIn("rejected", message)
        self.assertEqual(refs(self.origin)[REF], theirs)
        self.assertEqual(head(self.a, BRANCH), sha)

    def test_unreachable_remote_is_retried_twice_then_fails(self):
        tree, sha = self.finished()
        git(self.a, "remote", "set-url", "origin", str(self.root / "gone.git"))
        with mock.patch.object(module, "git", wraps=git) as spy:
            message = self.failure(tree, sha)
        self.assertEqual(len(self.calls(spy, "push")), 3)
        self.assertEqual(self.pauses, [2, 5])
        self.assertNotIn("gone.git", message)
        self.assertEqual(head(self.a, BRANCH), sha)

    def test_push_succeeds_when_the_remote_comes_back(self):
        tree, sha = self.finished()
        git(self.a, "remote", "set-url", "origin", str(self.root / "gone.git"))

        def restore(delay):
            self.pauses.append(delay)
            git(self.a, "remote", "set-url", "origin", str(self.origin))

        self.ws.publish(tree, sha, pause=restore)
        self.assertEqual(self.pauses, [2])
        self.assertEqual(refs(self.origin)[REF], sha)

    def test_push_is_not_trusted_until_the_remote_shows_the_commit(self):
        tree, sha = self.finished()
        real = git

        def stale(cwd, *args, **options):
            done = real(cwd, *args, **options)
            if args[0] == "ls-remote":
                done.stdout = "0" * 40 + "\t" + REF + "\n"
            return done

        with mock.patch.object(module, "git", side_effect=stale):
            self.assertIn("not at the pushed commit", self.failure(tree, sha))

    def test_error_text_hides_addresses_and_sign_in_details(self):
        git(self.a, "remote", "set-url", "origin", "https://someone:ghp_secret123@example.invalid/team/repo.git")
        text = remote_error(self.a, "origin",
                            "fatal: unable to access 'https://someone:ghp_secret123@example.invalid/team/repo.git/': x\n"
                            "remote: see https://bot:hunter2@mirror.invalid/a for details")
        self.assertNotIn("ghp_secret123", text)
        self.assertNotIn("someone", text)
        self.assertNotIn("hunter2", text)
        self.assertIn("unable to access 'origin/'", text)
        self.assertIn("https://mirror.invalid/a", text)

    def test_doctor_reports_whether_each_remote_answers(self):
        saved = next(iter(self.config.data["workspaces"].values()))
        self.assertEqual(self.ws.remote_status(saved), (True, "1 branches"))
        git(self.a, "remote", "set-url", "origin", str(self.root / "gone.git"))
        reachable, detail = self.ws.remote_status(saved)
        self.assertFalse(reachable)
        self.assertNotIn("gone.git", detail)
        git(self.a, "remote", "remove", "origin")
        self.assertIsNone(self.ws.remote_status(saved))
