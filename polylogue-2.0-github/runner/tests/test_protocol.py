from contextlib import nullcontext
from pathlib import Path, PureWindowsPath
import random
from tempfile import TemporaryDirectory
import time
import unittest
from unittest import mock
from unittest.mock import Mock
from polylogue_runner.config import server_url
from polylogue_runner.protocol import Buffer, path_spellings
from polylogue_runner.supervisor import Supervisor
from polylogue_runner.drivers.base import RunSpec
from polylogue_runner.drivers.mock import MockDriver


class ProtocolTests(unittest.TestCase):
    def test_limits_ack_redaction(self):
        path = Path.cwd()
        b = Buffer("secret-token", path)
        for i in range(110):
            b.emit("warning", message="secret-token " + str(path))
        one = b.batch(1)
        self.assertEqual(len(one["events"]), 100)
        self.assertEqual(one["events"][0]["message"], "[redacted] .")
        self.assertEqual(one, b.batch(1))
        b.ack(100)
        self.assertEqual(b.batch(1)["events"][0]["client_seq"], 101)

    def test_local_http(self):
        self.assertEqual(server_url("http://localhost:8000", True), "http://localhost:8000")
        for url in ["http://localhost.evil", "http://localhost@evil", "http://example.org"]:
            with self.assertRaises(ValueError):
                server_url(url, True)

    def test_mock_interrupt(self):
        with TemporaryDirectory() as temp:
            spec = RunSpec("arun_1", 'mock:{"steps":[{"sleep":30}]}', None, "read_only", 60)
            handle = MockDriver().start(spec, Path(temp), Buffer("tok", Path(temp)))
            handle.interrupt()
            self.assertEqual(handle.wait(1).status, "interrupted")


    def test_windows_worktree_and_powershell_paths_are_removed(self):
        path = PureWindowsPath(r"C:\Users\Sample User\.polylogue-runner\worktrees\arun_123")
        shell = r"C:\Users\Sample User\AppData\Local\Microsoft\WindowsApps\pwsh.exe"
        buffer = Buffer("sensitive-token", path)
        escaped = str(path).replace("\\", "\\\\").upper()
        escaped_shell = shell.replace("\\", "\\\\")
        command = f'"{escaped_shell}" -Command "Get-ChildItem {escaped}"'
        buffer.emit("item.completed", item=dict(title=command, command=command,
                                                output_tail=str(path) + " sensitive-token"))
        buffer.delta("1", "output", str(path).replace("\\", "\\\\"))
        body = buffer.batch(1)
        item = body["events"][0]["item"]
        self.assertEqual(item["title"], '"pwsh.exe" -Command "Get-ChildItem ."')
        self.assertEqual(item["command"], item["title"])
        self.assertEqual(item["output_tail"], ". [redacted]")
        self.assertEqual(body["deltas"][0]["text"], ".")
        self.assertEqual(buffer.clean(r'C:\Program Files\PowerShell\7\pwsh.exe -NoProfile'),
                         'pwsh.exe -NoProfile')
        self.assertEqual(buffer.clean(r'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe'),
                         'powershell.exe')


    def stream(self, buffer, parts, item="i"):
        """Send each part as its own batch, then complete the item. Returns the delta texts in order."""
        sent = []
        for part in parts:
            buffer.delta(item, "text", part)
            sent.extend(delta["text"] for delta in buffer.batch(1)["deltas"])
        buffer.emit("item.completed", item=dict(id=item, kind="agent_message", status="completed", text=""))
        sent.extend(delta["text"] for delta in buffer.batch(1)["deltas"])
        return sent

    def test_secret_cut_at_every_position_never_reaches_a_delta(self):
        # "arun_0abc" ends in the letter that also starts every Windows path here, and the
        # home path is the start of the worktree path. Both once let part of a path through.
        home = PureWindowsPath(r"C:\Users\someone")
        path = home / ".polylogue-runner" / "worktrees" / "arun_0abc"
        token = "rn_0123.secret-value"
        cases = []
        runner_home = PureWindowsPath(r"D:\Other\Runner")
        for target, replacement in ((path, "."), (home, "~"), (runner_home, "[runner]")):
            double = str(target).replace("\\", "\\\\")
            for label, spelling, sep in (("native", str(target), "\\"), ("double", double, "\\" * 2),
                                         ("quad", double.replace("\\", "\\\\"), "\\" * 4),
                                         ("slash", target.as_posix(), "/"),
                                         ("bash", "/" + target.drive[0].lower() + target.as_posix()[2:], "/")):
                cases.append((f"{replacement} {label}", spelling, sep, replacement))
        self.assertEqual({spelling for _, spelling, _, _ in cases[:5]}, set(path_spellings(path)))
        cases.append(("token", token, "/", "[redacted]"))
        cases.append(("url", "https://user:private@host.example", "/", "https://host.example"))
        rng = random.Random(0)
        with mock.patch("polylogue_runner.protocol.Path.home", return_value=home):
            for label, secret, sep, replacement in cases:
                text = f"done [README.md]({secret}{sep}README.md), {secret} for the answer"
                expected = f"done [README.md]({replacement}{sep}README.md), {replacement} for the answer"
                splits = [list(text)]
                splits.extend([text[:cut], text[cut:]] for cut in range(1, len(text)))
                for _ in range(100):
                    cuts = sorted(rng.sample(range(1, len(text)), rng.randint(2, 6)))
                    splits.append([text[a:b] for a, b in zip([0, *cuts], [*cuts, len(text)])])
                for parts in splits:
                    with self.subTest(secret=label, parts=[len(part) for part in parts][:7]):
                        sent = self.stream(Buffer(token, path, runner_home), parts)
                        self.assertEqual("".join(sent), expected)
                        self.assertNotIn("", sent)

    def test_streaming_url_redaction_is_bounded(self):
        path = PureWindowsPath(r"C:\Users\sample\tree")
        for length in (1024, 1025):
            value = "https://" + "u" * length + "@example.org/repo"
            expected = "https://example.org/repo" if length == 1024 else value
            for parts in ([value], list(value), [value[:8], value[8:-20], value[-20:]]):
                with self.subTest(length=length, parts=len(parts)):
                    self.assertEqual("".join(self.stream(Buffer("", path), parts)), expected)
        buffer = Buffer("", path)
        buffer.delta("i", "text", "scheme://" + "u" * 1025)
        self.assertEqual(buffer.batch(1)["deltas"][0]["text"], "scheme://" + "u" * 1025)

    def test_reported_split_of_a_worktree_link(self):
        path = PureWindowsPath(r"C:\Users\someone\.polylogue-runner\worktrees\arun_0123")
        text = "done [README.md](" + path.as_posix() + "/README.md)"
        sent = self.stream(Buffer("tok", path), [text[:19], text[19:60], text[60:]])
        self.assertEqual(sent, ["done [README.md](", "./README.md)"])

    def test_held_delta_tail_waits_without_keeping_the_heartbeat_busy(self):
        path = PureWindowsPath(r"C:\Users\someone\.polylogue-runner\worktrees\arun_0123")
        buffer = Buffer("rn_0123.secret-value", path)
        buffer.delta("i", "text", "Looking for the answer")
        # "r" may begin the token, so it waits for the next fragment instead of being replaced.
        self.assertEqual(buffer.batch(1)["deltas"], [dict(item_id="i", channel="text", text="Looking for the answe")])
        self.assertFalse(buffer.pending())
        self.assertFalse(buffer.deltas_due())
        self.assertEqual(buffer.batch(1)["deltas"], [])
        buffer.delta("i", "text", " is easy")
        self.assertTrue(buffer.pending())
        self.assertEqual(buffer.batch(1)["deltas"][0]["text"], "r is easy")

    def test_finish_releases_tails_of_items_that_never_completed(self):
        path = PureWindowsPath(r"C:\Users\someone\.polylogue-runner\worktrees\arun_0123")
        buffer = Buffer("rn_0123.secret-value", path)
        buffer.delta("i", "output", "see C:\\Users")
        self.assertEqual([delta["text"] for delta in buffer.batch(1)["deltas"]], ["see "])
        self.assertFalse(buffer.pending())
        buffer.finish()
        self.assertTrue(buffer.pending())
        self.assertEqual([delta["text"] for delta in buffer.batch(1)["deltas"]], ["C:\\Users"])
        self.assertFalse(buffer.pending())

    def test_oversized_delta_is_cleaned_before_it_is_cut(self):
        path = PureWindowsPath(r"C:\Users\someone\.polylogue-runner\worktrees\arun_0123")
        buffer = Buffer("rn_0123.secret-value", path)
        buffer.delta("i", "output", str(path) + "y" * (8002 - len(str(path))))
        text = buffer.batch(1)["deltas"][0]["text"]
        self.assertNotIn("someone", text)
        self.assertLessEqual(len(text), 8000)

    def test_deep_escaped_path_is_cleaned_quickly(self):
        # Runs of separators once made the PowerShell rule backtrack exponentially: this
        # input took about 13 seconds, and each further directory level eight times longer.
        path = PureWindowsPath(r"C:\Users\someone\.polylogue-runner\worktrees") / ("arun_" + "0123456789abcdef" * 2)
        buffer = Buffer("rn_0123.secret-value", path)
        deep = str(path / "src" / "app" / "main.py").replace("\\", "\\" * 4)
        started = time.perf_counter()
        self.assertEqual(buffer.clean(deep), "." + "\\" * 4 + ("\\" * 4).join(["src", "app", "main.py"]))
        self.assertLess(time.perf_counter() - started, 2)
        shell = r"C:\\\\Program Files\\\\PowerShell\\\\7\\\\pwsh.exe -NoProfile"
        self.assertEqual(buffer.clean(shell), "pwsh.exe -NoProfile")

    def test_daemon_keeps_claiming_after_execute_raises(self):
        claim = {"agent_run": {"id": "run-example"}, "lease": {}}
        client = Mock()
        client.post.side_effect = [{}, claim, claim, KeyboardInterrupt()]
        workspace = Mock()
        workspace.lock.return_value = nullcontext()
        supervisor = Supervisor(Mock(data={"workspaces": {}}), client, [], workspace=workspace)
        supervisor.execute = Mock(side_effect=[RuntimeError("first run"), None])
        with self.assertLogs("polylogue_runner.supervisor", level="ERROR"):
            with self.assertRaises(KeyboardInterrupt):
                supervisor.run()
        self.assertEqual(supervisor.execute.call_count, 2)
