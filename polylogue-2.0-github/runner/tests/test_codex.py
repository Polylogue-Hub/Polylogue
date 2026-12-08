import io
import json
import os
from pathlib import Path
import subprocess
import sys
import threading
from tempfile import TemporaryDirectory
from unittest import TestCase, mock

from polylogue_runner.drivers.base import RunSpec
from polylogue_runner.drivers.codex import CodexDriver, CodexHandle, failure, item_view, launch_codex
from polylogue_runner.drivers.jsonrpc import frames, Writer
from polylogue_runner.proc import launch, kill_tree
from polylogue_runner.protocol import Buffer
from tests.record_codex_fixture import clean_deltas, leak
from tests.support import protocol


class CodexTests(TestCase):
    def test_model_provider_only_changes_borrowing_launch(self):
        cwd = Path.cwd()
        with mock.patch("polylogue_runner.drivers.codex.launch") as launch:
            launch_codex(cwd, None)
            launch.assert_called_once_with(["codex", "app-server"], cwd)
            launch.reset_mock()
            relay = {"base_url": "http://127.0.0.1:8765/v1", "key": "local-test-key"}
            with mock.patch("polylogue_runner.drivers.codex.environment", return_value={
                "NO_PROXY": "upper.example", "no_proxy": "lower.example", "PATH": "bin",
            }):
                launch_codex(cwd, relay)
            launch.assert_called_once_with([
                "codex", "-c", 'model_provider="polylogue"',
                "-c", 'model_providers.polylogue.name="Polylogue"',
                "-c", 'model_providers.polylogue.base_url="http://127.0.0.1:8765/v1"',
                "-c", 'model_providers.polylogue.env_key="PLG_MODEL_RELAY_KEY"',
                "-c", 'model_providers.polylogue.wire_api="responses"', "app-server",
            ], cwd, env={
                "NO_PROXY": "upper.example,127.0.0.1,localhost", "no_proxy": "lower.example,127.0.0.1,localhost",
                "PATH": "bin", "PLG_MODEL_RELAY_KEY": relay["key"],
            })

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

    def test_replays_recorded_success_turn(self):
        # Recorded from Codex 0.144.5 on Windows by tests/record_codex_fixture.py. Codex wrote the
        # file through shell commands, so this recording has no fileChange and no outputDelta frame.
        path = Path(__file__).parent / "fixtures/codex-0.144.5-windows-success.jsonl"
        process = ReplayProcess(path)
        sink = RecordingSink()
        with mock.patch("polylogue_runner.drivers.codex.launch", return_value=process) as launch_codex:
            handle = CodexDriver().start(RunSpec("arun_" + "f" * 32, "Append a line", "model-x", "workspace_write", 60),
                                         Path.cwd(), sink)
            outcome = handle.wait(10)
        self.assertEqual(launch_codex.call_args.args[0], ["codex", "app-server"])
        sent = [json.loads(line) for line in process.stdin.getvalue().splitlines()]
        self.assertEqual([frame["method"] for frame in sent], ["initialize", "initialized", "thread/start", "turn/start"])
        self.assertEqual({key: sent[2]["params"][key] for key in ("sandbox", "approvalPolicy", "ephemeral", "model")},
                         {"sandbox": "workspace-write", "approvalPolicy": "never", "ephemeral": True, "model": "model-x"})
        self.assertEqual(sent[3]["params"]["threadId"], "fixture-1")
        self.assertNotIn("capabilities", sent[0]["params"])
        self.assertNotIn("dynamicTools", sent[2]["params"])
        self.assertEqual(sent[3]["params"]["input"][0]["text"], "Append a line")

        self.assertEqual((outcome.status, outcome.error), ("completed", None))
        self.assertIn("Runner fixture verified.", outcome.final_message)
        self.assertEqual(outcome.usage, {"input_tokens": 96834, "output_tokens": 637, "cached_input_tokens": 88448})
        self.assertEqual(handle.turn_id, "fixture-2")
        self.assertFalse(handle.active)

        self.assertEqual(sink.events[0]["type"], "warning")
        items = [event for event in sink.events if event["type"].startswith("item.")]
        self.assertEqual([(event["type"][5:], event["item"]["kind"]) for event in items],
                         [(phase, kind) for kind in ("agent_message", "command", "agent_message", "command",
                                                     "command", "agent_message")
                          for phase in ("started", "completed")])
        self.assertEqual({event["item"]["status"] for event in items if event["type"] == "item.started"}, {"in_progress"})
        commands = [event["item"] for event in items if event["type"] == "item.completed" and event["item"]["kind"] == "command"]
        self.assertEqual([(item["status"], item["exit_code"]) for item in commands], [("completed", 0)] * 3)
        self.assertIn("Add-Content", commands[1]["command"])
        self.assertEqual(commands[2]["output_tail"], "Runner fixture verified.\r\n")
        messages = [event["item"] for event in items if event["type"] == "item.completed" and event["item"]["kind"] == "agent_message"]
        self.assertEqual(messages[-1]["text"], outcome.final_message)
        # Streamed text adds up to the final value of each message; reasoning without a summary is not reported.
        self.assertEqual(sink.deltas, {(item["id"], "text"): item["text"] for item in messages})
        self.assertEqual([event["usage"]["input_tokens"] for event in sink.events if event["type"] == "usage"], [15657])

    def run_tool_replay(self, process, callback):
        sink = RecordingSink()
        catalog = protocol("tools_response")
        spec = RunSpec("arun_fixture", "Plan and remember the decision", None, "workspace_write", 60,
                       tools=catalog["tools"], tools_hint=catalog["hint"], call_tool=callback)
        with mock.patch("polylogue_runner.drivers.codex.launch", return_value=process):
            outcome = CodexDriver().start(spec, Path.cwd(), sink).wait(10)
        sent = list(frames(io.BytesIO(process.stdin.getvalue())))
        return outcome, sent, sink, spec

    def test_replays_recorded_dynamic_tool_calls(self):
        process = ReplayProcess(Path(__file__).parent / "fixtures/codex-0.144.5-windows-tools.jsonl")
        callback = mock.Mock(side_effect=[(True, {"items": ["决策"]}), (False, {"code": "limit"})])
        outcome, sent, sink, spec = self.run_tool_replay(process, callback)
        self.assertEqual(outcome.status, "completed", outcome)
        self.assertEqual(sent[0]["params"]["capabilities"], {"experimentalApi": True})
        self.assertEqual(sent[2]["params"]["dynamicTools"], [
            dict(type="function", name=t["name"], description=t["description"], inputSchema=t["input_schema"])
            for t in spec.tools
        ])
        self.assertEqual(sent[3]["params"]["input"][0]["text"], spec.prompt + "\n\n---\n" + spec.tools_hint)
        self.assertEqual(callback.call_args_list, [
            mock.call("memory_search", {"query": "base branch", "limit": 10}),
            mock.call("memory_write", {"kind": "decision", "content": "Runner fixture: tools verified."}),
        ])
        self.assertEqual(sent[4:], [
            {"id": 0, "result": {"success": True, "contentItems": [{"type": "inputText", "text": '{"items": ["决策"]}'}]}},
            {"id": 1, "result": {"success": False, "contentItems": [{"type": "inputText", "text": '{"code": "limit"}'}]}},
        ])
        self.assertFalse([e for e in sink.events if e["type"] == "request.resolved"])
        tools = [e["item"] for e in sink.events if e["type"] == "item.completed" and e["item"]["kind"] == "tool_call"]
        self.assertEqual([item["title"] for item in tools], ["memory_search", "memory_write"])
        self.assertTrue(all("text" not in item for item in tools))

    def test_retries_thread_once_after_recorded_rejection(self):
        fixtures = Path(__file__).parent / "fixtures"
        with (fixtures / "codex-0.144.5-windows-tools-rejected.jsonl").open("rb") as stream:
            rejection = list(frames(stream))
        for retries_successfully in (True, False):
            with self.subTest(retries_successfully=retries_successfully):
                process = ReplayProcess(fixtures / "codex-0.144.5-windows-success.jsonl")
                success = list(frames(process.stdout))
                process.stdout.close()
                # Only the rejection frames are recorded for this run. Reuse
                # the successful thread/turn replies with their new client IDs.
                rest = []
                for frame in success[1:] if retries_successfully else [rejection[1]]:
                    rest.append(dict(frame, id=frame["id"] + 1) if "id" in frame else frame)
                process.stdout = io.BytesIO(b"".join(
                    (json.dumps(frame) + "\n").encode("utf8") for frame in rejection + rest))
                callback = mock.Mock()
                outcome, sent, sink, spec = self.run_tool_replay(process, callback)
                expected = ["initialize", "initialized", "thread/start", "thread/start"]
                if retries_successfully:
                    expected.append("turn/start")
                    self.assertEqual(sent[4]["params"]["input"][0]["text"], spec.prompt)
                self.assertEqual([frame["method"] for frame in sent], expected)
                self.assertEqual(outcome.status, "completed" if retries_successfully else "failed")
                self.assertIn("dynamicTools", sent[2]["params"])
                self.assertNotIn("dynamicTools", sent[3]["params"])
                warnings = [e["message"] for e in sink.events if e["type"] == "warning"
                            and "Shared memory tools" in e["message"]]
                self.assertEqual(len(warnings), 1)
                self.assertIn("experimentalApi", warnings[0])
                callback.assert_not_called()

    def test_recorder_cleans_paths_split_across_deltas(self):
        cwd = Path.cwd()
        sink = Buffer("", cwd)
        text = f"see {cwd / 'README.md'} ok"

        def delta(item, value):
            return {"method": "item/agentMessage/delta", "params": {"itemId": item, "delta": value}}

        recording = [delta("a", text[:9]), delta("b", "fine"), delta("a", text[9:])]
        self.assertIsNotNone(leak(recording))
        cleaned = clean_deltas(recording, sink)
        self.assertEqual(cleaned, [delta("a", sink.clean(text)), delta("b", "fine")])
        self.assertIsNone(leak(cleaned))
        self.assertEqual(leak([delta("a", "token sk-abcdefghij12")]), "local path or credential pattern")


class ReplayProcess:
    """Stands in for `codex app-server`: stdout replays a recording, stdin keeps what the driver sent."""

    class Sent(io.BytesIO):
        def close(self):
            pass

    def __init__(self, path):
        self.stdin, self.stdout, self.stderr = self.Sent(), path.open("rb"), io.BytesIO()
        self.returncode = 0

    def wait(self, timeout=None):
        return self.returncode

    def poll(self):
        return self.returncode


class RecordingSink:
    def __init__(self):
        self.events, self.deltas = [], {}

    def emit(self, type, **payload):
        self.events.append(dict(payload, type=type))

    def delta(self, item_id, channel, text):
        self.deltas[item_id, channel] = self.deltas.get((item_id, channel), "") + text
