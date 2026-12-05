import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import unittest
from types import SimpleNamespace

from agent import (
    SERVICE,
    VERIFY_RESULT_KEYS,
    build_verify_container_cmd,
    make_result,
    model_endpoint,
    run_isolated_verify,
    snapshot,
    solve,
)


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

    def test_private_verify_enforces_container_isolation_and_sanitized_output(self):
        with TemporaryDirectory() as tmp:
            cand = Path(tmp) / "candidate"
            suite = Path(tmp) / "private_cases"
            cand.mkdir()
            suite.mkdir()
            subprocess.run(["git", "init", "-q", str(cand)], check=True)
            sample = cand / "sample.txt"
            sample.write_text("approved")
            subprocess.run(["git", "-C", str(cand), "add", "."], check=True)
            subprocess.run(["git", "-C", str(cand), "-c", "user.name=Test", "-c", "user.email=t@example.com", "commit", "-qm", "base"], check=True)
            sha = subprocess.check_output(["git", "-C", str(cand), "rev-parse", "HEAD"], text=True).strip()
            sample.write_text("dirty")
            captured = {}

            def fake_docker(cmd, timeout):
                mounted = Path(next(arg.removesuffix(":/candidate:ro") for arg in cmd if arg.endswith(":/candidate:ro")))
                self.assertEqual((mounted / "sample.txt").read_text(), "approved")
                captured["cmd"] = cmd
                captured["timeout"] = timeout
                raw = (
                    f"FAILED {suite.resolve()}/secret_test.py::test_compat\n"
                    "api_key=sk-super-secret-value\n"
                    "/private_suite/secret_case.py:12 AssertionError: mode detail rejected\n"
                )
                return 1, raw

            res = run_isolated_verify(
                case_id="compat-suite-01",
                commit_sha=sha,
                candidate_dir=cand,
                private_suite_dir=suite,
                command="pytest -q /private_suite",
                docker_runner=fake_docker,
            )

            # Verify sandbox isolation flags are strictly enforced
            cmd = captured["cmd"]
            self.assertEqual(cmd[:3], ["docker", "run", "--rm"])
            self.assertIn("--network", cmd)
            self.assertEqual(cmd[cmd.index("--network") + 1], "none")
            self.assertIn("--read-only", cmd)
            self.assertIn("--cap-drop", cmd)
            self.assertEqual(cmd[cmd.index("--cap-drop") + 1], "ALL")
            self.assertIn("--security-opt", cmd)
            self.assertEqual(cmd[cmd.index("--security-opt") + 1], "no-new-privileges")
            self.assertIn("--user", cmd)
            self.assertNotEqual(cmd[cmd.index("--user") + 1], "0:0")
            self.assertIn("--memory", cmd)
            self.assertIn("--cpus", cmd)
            self.assertIn("--pids-limit", cmd)

            # Verify output contains strictly the 4 allowed fields and no leaked paths/secrets
            self.assertEqual(set(res.keys()), set(VERIFY_RESULT_KEYS))
            self.assertEqual(res["case_id"], "compat-suite-01")
            self.assertFalse(res["passed"])
            self.assertEqual(res["commit_sha"], sha)
            self.assertNotIn("test_compat", res["sanitized_summary"])
            self.assertNotIn("sk-super-secret-value", res["sanitized_summary"])
            self.assertNotIn(str(suite.resolve()), res["sanitized_summary"])
            self.assertNotIn("/private_suite/secret_case.py", res["sanitized_summary"])


if __name__ == "__main__":
    unittest.main()
