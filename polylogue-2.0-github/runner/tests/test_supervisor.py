from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from polylogue_runner.drivers.mock import MockDriver
from polylogue_runner.remote import remote_id
from polylogue_runner.supervisor import Supervisor
from polylogue_runner.workspace import git, origin
from tests.support import protocol, testbed, workspace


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
