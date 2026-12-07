from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from polylogue_runner.drivers.base import RunSpec
from polylogue_runner.drivers.mock import MockDriver
from polylogue_runner.protocol import Buffer


class MockPromptTests(unittest.TestCase):
    def run_prompt(self, cwd, prompt):
        spec = RunSpec("arun_1", prompt, None, "workspace_write", 60)
        return MockDriver().start(spec, cwd, Buffer("", cwd)).wait(5)

    def test_mock_json_between_handoff_and_role(self):
        with TemporaryDirectory() as temp:
            cwd = Path(temp)
            prompt = ('开始前请先阅读 `handoff/00000001/` 目录下的交接文档，'
                      '最新的一份是 `handoff/00000001/01.md`。\n\n'
                      'mock:  {"steps":[{"message":"done"}]}\n\n---\n分工说明：\nreview')
            outcome = self.run_prompt(cwd, prompt)
            self.assertEqual(outcome.status, "completed")
            self.assertEqual(list(cwd.iterdir()), [])
            self.assertEqual(outcome.final_message, "done")

    def test_role_with_mock_marker_does_not_become_an_instruction(self):
        with TemporaryDirectory() as temp:
            cwd = Path(temp)
            prompt = 'ordinary task\n\n---\n分工说明：\nmock:{"steps":[{"write":"ignored","content":"x"}]}'
            outcome = self.run_prompt(cwd, prompt)
            self.assertEqual(outcome.status, "completed")
            self.assertEqual((cwd / "POLYLOGUE_MOCK.md").read_text(encoding="utf-8"), prompt)
            self.assertFalse((cwd / "ignored").exists())
