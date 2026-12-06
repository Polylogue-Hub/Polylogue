from contextlib import nullcontext
from pathlib import Path, PureWindowsPath
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock
from polylogue_runner.config import server_url
from polylogue_runner.protocol import Buffer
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
