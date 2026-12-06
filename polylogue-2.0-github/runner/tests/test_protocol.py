from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from polylogue_runner.config import server_url
from polylogue_runner.protocol import Buffer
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
