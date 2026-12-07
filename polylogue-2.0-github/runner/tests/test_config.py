from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path, PureWindowsPath
import os
import unittest
from unittest.mock import patch

from polylogue_runner.__main__ import main
from polylogue_runner.config import Config
from polylogue_runner.proc import environment
from polylogue_runner.protocol import Buffer


class ConfigHomeTests(unittest.TestCase):
    def test_default_home(self):
        with patch.dict("os.environ"):
            os.environ.pop("POLYLOGUE_RUNNER_HOME", None)
            self.assertEqual(Config().home, (Path.home() / ".polylogue-runner").resolve())

    def test_environment_home_and_explicit_override(self):
        configured = Path.cwd() / "alternate-config"
        explicit = Path.cwd() / "explicit-config"
        with patch.dict("os.environ", {"POLYLOGUE_RUNNER_HOME": str(configured)}):
            self.assertEqual(Config().home, configured.resolve())
            self.assertEqual(Config(explicit).home, explicit.resolve())
            self.assertNotIn("POLYLOGUE_RUNNER_HOME", environment())

    def test_doctor_displays_home_first(self):
        configured = Path.cwd() / "alternate-config"
        output = StringIO()
        with (patch.dict("os.environ", {"POLYLOGUE_RUNNER_HOME": str(configured)}),
              patch("polylogue_runner.workspace.git") as git, redirect_stdout(output)):
            git.side_effect = RuntimeError("stop after displaying the configuration directory")
            with self.assertRaises(RuntimeError):
                main(["doctor"])
        self.assertEqual(output.getvalue().splitlines()[0], f"Runner home: {configured.resolve()}")

    def test_external_home_is_cleaned_after_worktree_and_user_home(self):
        runner_home = PureWindowsPath(r"D:\Runner Config")
        user_home = PureWindowsPath(r"C:\Users\sample")
        worktree = runner_home / "worktrees" / "arun_123"
        with patch("polylogue_runner.protocol.Path.home", return_value=user_home):
            buffer = Buffer("token", worktree, runner_home)
            inside = Buffer("token", worktree, user_home / ".polylogue-runner")
        self.assertEqual(buffer.clean(f"{runner_home} {worktree} {user_home}"), "[runner] . ~")
        self.assertEqual(inside.clean(f"{user_home / '.polylogue-runner'}"), "~\\.polylogue-runner")
