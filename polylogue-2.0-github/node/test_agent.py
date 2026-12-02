import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import unittest
from types import SimpleNamespace

from agent import SERVICE, make_result, model_endpoint, snapshot, solve


class LocalAgentTest(unittest.TestCase):
    def test_api_routes_keep_model_keys_separate(self):
        self.assertEqual(model_endpoint(None), SERVICE)
        self.assertEqual(model_endpoint("https://relay.example/v1/"), "https://relay.example/v1/chat/completions")
        for invalid in ("http://relay.example/v1", "https://name:secret@relay.example/v1", "https://relay.example/v1?k=2"):
            with self.subTest(base=invalid), self.assertRaises(ValueError):
                model_endpoint(invalid)
        response = {"choices": [{"finish_reason": "stop", "message": {"content": '{"answer":"ok","edits":[]}'}}]}
        args = SimpleNamespace(mock=False, allow_edit=False, model="relay-model", api_base="https://relay.example/v1")
        with patch("agent.post", return_value=response) as post:
            self.assertIn("ok", solve(args, "test", "relay-test-key", "rev", {"README.md": "safe"}))
        url, payload, headers, _ = post.call_args.args
        self.assertEqual(url, "https://relay.example/v1/chat/completions")
        self.assertEqual(payload["model"], "relay-model")
        self.assertEqual(headers["Authorization"], "Bearer relay-test-key")
        self.assertIn("max_tokens", payload)

    def test_snapshot_is_limited_to_approved_committed_files(self):
        with TemporaryDirectory() as temp, patch.dict("os.environ", {
            "GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "safe.directory",
            "GIT_CONFIG_VALUE_0": Path(temp).as_posix(),
        }):
            project = Path(temp)
            subprocess.run(["git", "init", "-q", temp], check=True)
            (project / "README.md").write_bytes(b"reviewed\n")
            (project / ".env").write_bytes(b"local secret\n")
            (project / "说明.md").write_bytes("已审核\n".encode())
            subprocess.run(["git", "-C", temp, "add", "."], check=True)
            subprocess.run(["git", "-C", temp, "-c", "user.name=Test", "-c", "user.email=test@example.com",
                            "commit", "-qm", "test"], check=True)
            (project / "README.md").write_bytes(b"uncommitted\n")
            (project / "scratch.md").write_bytes(b"untracked\n")

            commit, files = snapshot(project, ["README.md", "说明.md"])
            self.assertEqual(files, {"README.md": "reviewed\n", "说明.md": "已审核\n"})
            for path in (".env", "../outside.txt", "scratch.md", "."):
                with self.subTest(path=path), self.assertRaises(ValueError):
                    snapshot(project, [path])

            edit = {"answer": "summary", "edits": [{"path": "README.md", "content": "updated\n"}]}
            self.assertIn("+updated\n", make_result(edit, commit, files, True))
            with self.assertRaises(ValueError):
                make_result(edit, commit, files, False)
            edit["edits"][0]["path"] = ".env"
            with self.assertRaises(ValueError):
                make_result(edit, commit, files, True)


if __name__ == "__main__":
    unittest.main()
