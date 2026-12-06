import io
import json
import os
from pathlib import Path
import subprocess
import sys
import threading
from tempfile import TemporaryDirectory
from unittest import TestCase, mock

from polylogue_runner.drivers.codex import CodexDriver, CodexHandle, failure, item_view
from polylogue_runner.drivers.jsonrpc import frames, Writer
from polylogue_runner.proc import launch, kill_tree
from polylogue_runner.protocol import Buffer


class CodexTests(TestCase):
    def test_real_frames(self):
        path = Path(__file__).parent / "fixtures/codex-0.144.5-windows.jsonl"
        with path.open("rb") as stream:
            recording = list(frames(stream))
        self.assertEqual(recording[1]["result"]["sandbox"]["type"], "readOnly")
        handle = CodexHandle.__new__(CodexHandle)
        handle.lock = threading.RLock()
        handle.interrupted = False
        handle.last_message, handle.usage = "", None
        handle.active, handle.cwd = {}, Path.cwd()
        handle.sink = Buffer("test-token", Path.cwd())
        for frame in recording[2:]:
            outcome = handle.notification(frame["method"], frame["params"])
        self.assertEqual(outcome.status, "failed")
        self.assertIn("stream disconnected", outcome.error["message"])
        self.assertFalse(handle.active)

    def test_rpc_jsonl_and_policy(self):
        stream = io.BytesIO()
        handle = CodexHandle.__new__(CodexHandle)
        handle.writer = Writer(stream)
        handle.sink = Buffer("test-token", Path.cwd())
        for i, method in enumerate(["item/fileChange/requestApproval", "item/permissions/requestApproval", "newMethod"]):
            handle.answer(dict(id=i, method=method))
        stream.seek(0)
        records = list(frames(stream))
        self.assertEqual(records[0]["result"]["decision"], "decline")
        self.assertEqual(records[1]["result"]["permissions"], {})
        self.assertEqual(records[2]["error"]["code"], -32601)
        self.assertEqual(len(handle.sink.batch(1)["events"]), 3)
        self.assertEqual(failure("usageLimitExceeded").error["code"], "usage_limit")

    def test_item_mapping(self):
        item = item_view(dict(type="reasoning", id="i", summary=["summary"], content=["private"]), False, Path.cwd())
        self.assertEqual(item["text"], "summary")
        self.assertNotIn("private", str(item))

    def test_process_environment_and_termination(self):
        with TemporaryDirectory() as tmp, mock.patch.dict(os.environ, {"POLYLOGUE_TEST_SECRET":"private"}):
            proc = launch([sys.executable, "-u", "-c",
                           "import os,time; print('POLYLOGUE_TEST_SECRET' in os.environ); time.sleep(60)"], tmp)
            try:
                self.assertEqual(proc.stdout.readline().strip(), b"False")
                kill_tree(proc)
                self.assertIsNotNone(proc.poll())
            finally:
                if proc.poll() is None:
                    proc.kill()
                    proc.wait()
                for stream in (proc.stdin, proc.stdout, proc.stderr):
                    stream.close()


    def test_flat_messages_and_empty_reasoning(self):
        self.assertEqual(failure({"message": "Usage limit reached"}).error,
                         {"code": "usage_limit", "message": "Usage limit reached"})
        handle = CodexHandle.__new__(CodexHandle)
        handle.sink = Buffer("token", Path.cwd())
        handle.cwd = Path.cwd()
        handle.active = {}
        handle.notification("error", {"error": {"message": "Access denied", "code": 500}})
        item = {"id": "reason", "type": "reasoning", "summary": []}
        handle.notification("item/started", {"item": item})
        handle.notification("item/completed", {"item": item})
        self.assertFalse(handle.active)
        self.assertEqual([e["message"] for e in handle.sink.batch(1)["events"]], ["Access denied"])
        handle.notification("item/completed", {"item": dict(item, summary=["Plan"])})
        self.assertEqual(handle.sink.batch(1)["events"][-1]["item"]["text"], "Plan")

    def test_file_change_contract_from_codex_schema(self):
        item = item_view(dict(type="fileChange", id="change", status="completed",
                              changes=[dict(path="README.md", kind={"type": "update"})]), False, Path.cwd())
        self.assertEqual(item["kind"], "file_change")
        self.assertEqual(item["files"], [{"path": "README.md", "change": "modify"}])
