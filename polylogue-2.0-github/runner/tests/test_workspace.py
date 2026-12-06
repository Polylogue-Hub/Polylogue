import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from unittest import TestCase, mock, skipUnless

from polylogue_runner.config import Config
from polylogue_runner.proc import system_executable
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


    @skipUnless(os.name == "nt" and sys.version_info >= (3, 13), "Windows protected DACL regression")
    def test_repairs_legacy_runner_directories(self):
        ident = subprocess.check_output([system_executable("whoami"), "/user", "/fo", "csv", "/nh"])
        sid = re.search(rb'S-1-(?:[0-9]+-)*[0-9]+', ident)[0].decode()
        home = self.config.home.with_name("legacy")
        home.mkdir(mode=0o700)
        config = Config(home)
        config.save()
        workspace = Workspaces(config)
        workspace.root.mkdir(mode=0o700)
        with workspace.lock():
            workspace.cleanup()
        for path in (home, workspace.root):
            saved_acl = home.parent / "acl.txt"
            subprocess.run([system_executable("icacls"), str(path), "/save", str(saved_acl)], check=True, capture_output=True)
            acl = saved_acl.read_text("utf-16-le").lstrip("\ufeff")
            alias = "LA" if sid.endswith("-500") else sid
            self.assertRegex(acl, rf"\(A;[^;]*OI[^;]*CI[^;]*;FA;;;{alias}\)")

    @skipUnless(os.name == "nt", "Windows system tools")
    def test_runner_directory_ignores_tools_shadowed_on_path(self):
        # Git Bash lists a GNU whoami ahead of System32; it rejects /user.
        shadow = self.config.home.with_name("shadow")
        shadow.mkdir()
        for name in ("whoami", "icacls"):
            (shadow / (name + ".bat")).write_text("@exit /b 1")
        with mock.patch.dict(os.environ, {"PATH": str(shadow) + os.pathsep + os.environ["PATH"]}):
            self.assertEqual(Path(shutil.which("whoami")).parent, shadow)
            fresh = Config(self.config.home.with_name("fresh"))
            fresh.save()
        self.assertTrue(fresh.path.is_file())
