from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, mock

from polylogue_runner.drivers.mock import MockDriver
from polylogue_runner.remote import remote_id
from polylogue_runner.supervisor import Supervisor
from polylogue_runner.workspace import git, origin
from tests.support import FailingDriver, link_directory, protocol, testbed, workspace


class FakeServer:
    def __init__(self, features):
        self.features, self.posts = features, []
        self.token = "rn_test.secret"

    def post(self, path, payload):
        self.posts.append((path, payload))
        reply = protocol("hello_response")
        if self.features is not None:
            reply["features"] = self.features
        return reply


class HelloTests(TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.origin, self.a, self.b = testbed(self.root)
        self.config, self.ws = workspace(self.root, "runner-a", self.a)
        plain = self.root / "plain"
        plain.mkdir()
        git(plain, "init", "-b", "main")
        self.plain = self.config.add(plain, "plain", "main")

    def supervisor(self, features):
        server = FakeServer(features)
        return server, Supervisor(self.config, server, [MockDriver()])

    def test_server_without_features_gets_the_phase1_hello_only(self):
        for features in (None, [], ["something-else"]):
            with self.subTest(features=features):
                server, supervisor = self.supervisor(features)
                supervisor.hello()
                self.assertEqual(len(server.posts), 1)
                payload = server.posts[0][1]
                self.assertEqual(set(payload), set(protocol("hello_request")))
                for space in payload["workspaces"]:
                    self.assertEqual(set(space), {"id", "name", "default_branch"})
                self.assertNotIn("publish", supervisor.features)

    def test_remotes_are_reported_once_the_server_offers_publish(self):
        server, supervisor = self.supervisor(["publish"])
        supervisor.hello()
        self.assertIn("publish", supervisor.features)
        self.assertEqual([path for path, _ in server.posts], ["hello", "hello"])
        spaces = {space["id"]: space for space in server.posts[1][1]["workspaces"]}
        expected = remote_id(str(self.origin))
        self.assertEqual(spaces[self.ws]["remote"], {"name": "origin", "id": expected})
        self.assertIsNone(spaces[self.plain]["remote"])
        self.assertRegex(expected, r"^local:[0-9a-f]{12}$")
        self.assertNotIn(self.root.name, str(server.posts))
        # Both members name the same repository.
        self.assertEqual(origin(self.b), origin(self.a))

    def test_origin_of_a_missing_workspace_is_none(self):
        self.assertIsNone(origin(self.root / "gone"))


class RunServer(FakeServer):
    """Accepts everything a run posts and keeps the completion."""

    def post(self, path, payload):
        if path == "hello":
            return super().post(path, payload)
        self.posts.append((path, payload))
        if path.endswith("/complete"):
            self.completed = payload
            return {}
        self.acked = max([event["client_seq"] for event in payload["events"]], default=getattr(self, "acked", 0))
        return dict(acked_client_seq=self.acked, cancel_requested=False, lease_ttl_s=60)


class ExecuteTests(TestCase):
    BRANCH = "polylogue/arun/11111111"

    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.origin, self.a, self.b = testbed(self.root)
        self.config, self.ws = workspace(self.root, "runner-a", self.a)
        self.start = git(self.origin, "rev-parse", "refs/heads/main").stdout.strip()

    def run_once(self, features=("publish",), prompt="write the notes", ident="1", config=None, driver=None, **changes):
        server = self.server = RunServer(list(features))
        supervisor = Supervisor(config or self.config, server, [driver or MockDriver()], interval=0.05)
        supervisor.hello()
        run = protocol("claim_response_publish")["agent_run"] | dict(
            id="arun_" + ident * 32, workspace_id=self.ws, prompt=prompt, work_branch=self.BRANCH) | changes
        supervisor.execute(run, dict(fencing_token=1, ttl_s=60))
        return server.completed

    def remote_branch(self):
        listed = git(self.origin, "rev-parse", "--verify", "--quiet", "refs/heads/" + self.BRANCH, check=False)
        return listed.stdout.strip() or None

    def test_successful_run_is_pushed_with_its_handoff(self):
        done = self.run_once()
        self.assertEqual((done["status"], done["error"]), ("succeeded", None))
        result = done["result"]
        self.assertEqual((result["pushed"], result["remote"], result["handoff_path"]),
                         (True, "origin", "handoff/11111111/01.md"))
        self.assertEqual((result["base_sha"], result["commits"]), (self.start, 2))
        self.assertEqual(self.remote_branch(), result["head_sha"])
        text = git(self.origin, "show", f"{self.BRANCH}:handoff/11111111/01.md").stdout
        self.assertIn("| 发起人 | Demo |", text)
        self.assertIn("## 任务\n\nwrite the notes\n", text)
        self.assertIn("- `POLYLOGUE_MOCK.md`（新增）", text)

    def test_without_the_negotiated_feature_the_run_ends_as_in_phase_one(self):
        with mock.patch("polylogue_runner.workspace.git", wraps=git) as spy:
            done = self.run_once(features=())
        self.assertEqual(done["status"], "succeeded")
        self.assertEqual(set(done["result"]), set(protocol("complete_request")["result"]))
        self.assertEqual(done["result"]["commits"], 1)
        self.assertIsNone(self.remote_branch())
        self.assertFalse([call for call in spy.call_args_list if call.args[1] in ("fetch", "push", "ls-remote")])
        self.assertFalse(git(self.a, "ls-tree", "-r", "--name-only", self.BRANCH, "handoff").stdout.strip())

    def test_run_without_publish_from_a_publishing_server_is_left_alone(self):
        done = self.run_once(publish=None, handoff=dict(dir="handoff/11111111", author="Demo"))
        self.assertEqual(set(done["result"]), set(protocol("complete_request")["result"]))
        self.assertIsNone(self.remote_branch())

    def test_failed_driver_writes_no_handoff_and_pushes_nothing(self):
        done = self.run_once(prompt='mock:{"steps":[{"write":"partial.txt","content":"x"},'
                                    '{"fail":{"code":"driver_failed","message":"boom"}}]}')
        self.assertEqual((done["status"], done["error"]["code"]), ("failed", "driver_failed"))
        self.assertEqual((done["result"]["pushed"], done["result"]["remote"]), (False, "origin"))
        self.assertNotIn("handoff_path", done["result"])
        self.assertIsNone(self.remote_branch())
        self.assertEqual(git(self.a, "show", self.BRANCH + ":partial.txt").stdout, "x")

    def test_rejected_push_fails_the_run_and_keeps_the_work(self):
        from tests.test_publish import reject_pushes
        reject_pushes(self.origin, "policy: no pushes today")
        done = self.run_once()
        self.assertEqual((done["status"], done["error"]["code"]), ("failed", "push_failed"))
        self.assertIn("policy: no pushes today", done["error"]["message"])
        self.assertNotIn(self.root.name.lower(), str(done).lower())
        result = done["result"]
        self.assertEqual((result["pushed"], result["handoff_path"]), (False, "handoff/11111111/01.md"))
        self.assertIsNone(self.remote_branch())
        self.assertEqual(git(self.a, "rev-parse", self.BRANCH).stdout.strip(), result["head_sha"])

    def test_unreachable_remote_fails_before_the_driver_starts(self):
        git(self.a, "remote", "set-url", "origin", str(self.root / "gone.git"))
        done = self.run_once()
        self.assertEqual((done["status"], done["error"]["code"]), ("failed", "remote_unavailable"))
        self.assertIsNone(done["result"])
        self.assertNotIn("gone.git", done["error"]["message"])

    def test_continuing_run_is_told_to_read_the_latest_handoff(self):
        first = self.run_once()["result"]
        config_b, ws_b = workspace(self.root, "runner-b", self.b)
        done = self.run_once(config=config_b, workspace_id=ws_b, ident="2", prompt="carry on",
                             publish={"remote": "origin", "continue": True})
        self.assertEqual(done["status"], "succeeded", done)
        result = done["result"]
        self.assertEqual((result["base_sha"], result["handoff_path"]), (first["head_sha"], "handoff/11111111/02.md"))
        self.assertEqual(self.remote_branch(), result["head_sha"])
        # The mock driver echoes its prompt, so the reply shows what the agent was given.
        self.assertTrue(result["final_message"].endswith("carry on"))
        self.assertIn("`handoff/11111111/01.md`", result["final_message"])
        second = git(self.origin, "show", f"{self.BRANCH}:handoff/11111111/02.md").stdout
        self.assertIn("## 任务\n\ncarry on\n", second)
        git(self.origin, "merge-base", "--is-ancestor", first["head_sha"], result["head_sha"])

    def warnings(self):
        return [event["message"] for path, payload in self.server.posts if path.endswith("/events")
                for event in payload["events"] if event["type"] == "warning"]

    def test_failed_continuation_does_not_block_the_next_one(self):
        # A continuing run that fails still commits its partial work locally. The next
        # attempt on this machine must start from the remote and keep that work aside.
        first = self.run_once()["result"]
        resume = {"remote": "origin", "continue": True}
        failed = self.run_once(ident="2", publish=resume, driver=FailingDriver())
        self.assertEqual((failed["status"], failed["error"]["code"], failed["result"]["pushed"]), ("failed", "usage_limit", False))
        partial = failed["result"]["head_sha"]
        self.assertEqual(self.remote_branch(), first["head_sha"])
        self.assertEqual(self.warnings(), [])
        done = self.run_once(ident="3", publish=resume, prompt="try again")
        self.assertEqual(done["status"], "succeeded", done)
        self.assertEqual(done["result"]["base_sha"], first["head_sha"])
        self.assertEqual(self.remote_branch(), done["result"]["head_sha"])
        self.assertEqual(done["result"]["handoff_path"], "handoff/11111111/02.md")
        kept = git(self.a, "branch", "--list", "--format=%(refname:short)", self.BRANCH + "-local-*").stdout.split()
        self.assertEqual(len(kept), 1)
        self.assertEqual(git(self.a, "rev-parse", kept[0]).stdout.strip(), partial)
        self.assertEqual(git(self.a, "show", kept[0] + ":partial.txt").stdout, "half")
        self.assertEqual(len(self.warnings()), 1)
        self.assertIn(kept[0], self.warnings()[0])
        # run.started stays the first event the Runner reports.
        events = [event["type"] for path, payload in self.server.posts if path.endswith("/events") for event in payload["events"]]
        self.assertEqual(events[0], "run.started")
        self.assertNotIn("partial.txt", git(self.origin, "ls-tree", "-r", "--name-only", self.BRANCH).stdout)

    def test_agent_cannot_redirect_the_handoff_document_out_of_the_checkout(self):
        outside = self.root / "outside"
        outside.mkdir()

        class Planting(MockDriver):
            def start(self, spec, cwd, sink):
                (cwd / "handoff").mkdir()
                link_directory(cwd / "handoff" / "11111111", outside)
                return super().start(spec, cwd, sink)

        done = self.run_once(driver=Planting())
        self.assertEqual((done["status"], done["error"]["code"]), ("failed", "workspace_invalid"))
        self.assertEqual(list(outside.iterdir()), [])
        self.assertIsNone(self.remote_branch())
