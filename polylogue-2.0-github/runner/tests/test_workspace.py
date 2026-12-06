from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from polylogue_runner.config import Config
from polylogue_runner.workspace import Workspaces, WorkspaceError, git


class WorkspaceTests(TestCase):
    def setUp(self):
        root = Path(self.enterContext(TemporaryDirectory()))
        self.repo = root / "repo"
        self.repo.mkdir()
        git(self.repo, "init", "-b", "main")
        (self.repo / "README").write_text("base")
        git(self.repo, "add", ".")
        git(self.repo, "-c", "user.name=Test", "-c", "user.email=a@test.invalid", "commit", "-m", "base")
        self.config = Config(root / "runner")
        self.ws = Workspaces(self.config)
        self.spec = dict(workspace_id=self.config.add(self.repo, "Repo", "main"), id="arun_"+"1"*32,
                         base_ref="main", work_branch="polylogue/arun/11111111")

    def test_primary_checkout_unchanged(self):
        (self.repo / "staged").write_text("a")
        git(self.repo, "add", "staged")
        (self.repo / "staged").write_text("b")
        (self.repo / ".env").write_text("private")
        def snapshot():
            return [git(self.repo, *args).stdout for args in [("rev-parse","HEAD"), ("diff","--cached"),
                    ("diff",), ("status","--porcelain")]]
        before = snapshot()
        tree = self.ws.prepare(self.spec)
        self.assertFalse((tree.path/".env").exists())
        (tree.path/"notes").write_text("done")
        result = self.ws.finalize(tree, "ok")
        self.assertEqual(result["files_changed"], 1)
        self.assertEqual(git(self.repo, "show", tree.branch+":notes").stdout, "done")
        self.assertEqual(snapshot(), before)
        self.assertFalse(tree.path.exists())
        with self.assertRaisesRegex(WorkspaceError, "already exists"):
            self.ws.prepare(self.spec)

    def test_unknown_base_and_cleanup(self):
        with self.assertRaisesRegex(WorkspaceError, "No local base"):
            self.ws.prepare(dict(self.spec, base_ref="missing"))
        tree = self.ws.prepare(self.spec)
        self.ws.cleanup()
        self.assertFalse(tree.path.exists())
        self.assertNotIn(str(tree.path), git(self.repo, "worktree", "list").stdout)
