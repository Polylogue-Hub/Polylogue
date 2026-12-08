import http.client
import json
from pathlib import Path
from types import SimpleNamespace
from unittest import TestCase, mock

from polylogue_runner.client import Client, RemoteError
from polylogue_runner.drivers.base import RunSpec
from polylogue_runner.drivers.mock import MockDriver, model_message
from polylogue_runner.model_relay import ModelRelay
from polylogue_runner.protocol import Buffer
from polylogue_runner.supervisor import ModelUnavailable, Supervisor
from tests.support import protocol


class ModelNegotiationTests(TestCase):
    def supervisor(self):
        config = SimpleNamespace(data={"workspaces": {}})
        client = mock.Mock()
        client.post.return_value = protocol("hello_response_model")
        return Supervisor(config, client, [MockDriver()], workspace=mock.Mock()), client

    def test_model_capability_is_only_echoed_in_second_hello(self):
        supervisor, client = self.supervisor()
        client.post.side_effect = lambda _path, payload: protocol("hello_response_model") | {
            "observed_features": payload.get("features"),
        }
        features = []
        original = client.post.side_effect

        def post(path, payload):
            features.append(payload.get("features"))
            return original(path, payload)

        client.post.side_effect = post
        supervisor.hello()
        self.assertEqual(features, [None, protocol("hello_request_model")["features"]])

    def test_model_query_retries_only_network_and_server_errors(self):
        supervisor, client = self.supervisor()
        beat = SimpleNamespace(prefix="agent-runs/run/", token=1)
        self.assertIsNone(supervisor.confirm_model(beat))
        client.post.assert_not_called()
        supervisor.features = frozenset({"model"})
        client.post.side_effect = [RemoteError(0, "connection_error"), RemoteError(502, "model_network"),
                                   protocol("model_response")]
        with mock.patch("polylogue_runner.supervisor.time.sleep") as sleep:
            self.assertEqual(supervisor.confirm_model(beat), protocol("model_response")["model"])
        self.assertEqual(sleep.call_args_list, [mock.call(1), mock.call(1)])
        self.assertEqual(client.post.call_args_list,
                         [mock.call("agent-runs/run/model", protocol("model_request"))] * 3)
        client.post.reset_mock(side_effect=True)
        client.post.side_effect = RemoteError(409, "lease_lost")
        with self.assertRaisesRegex(ModelUnavailable, "Could not confirm the model for this run"):
            supervisor.confirm_model(beat)
        client.post.assert_called_once()
        client.post.side_effect = [RemoteError(503, "unavailable")] * 3
        with mock.patch("polylogue_runner.supervisor.time.sleep"):
            with self.assertRaises(ModelUnavailable):
                supervisor.confirm_model(beat)

    def test_relay_key_is_redacted_like_device_token_even_when_split(self):
        sink = Buffer("device-token", Path.cwd())
        sink.add_credential("local-test-key")
        visible, tail = sink.split("output local-test")
        self.assertEqual((visible, tail), ("output ", "local-test"))
        self.assertEqual(sink.clean(tail + "-key"), "[redacted]")


class ModelRelayTests(TestCase):
    def setUp(self):
        self.transport = mock.Mock()
        self.client = Client({"server": "https://server.example", "token": "device-token"},
                             stream_transport=self.transport)
        self.relay = ModelRelay(self.client, "agent-runs/r1/model/responses", 1)
        self.addCleanup(self.relay.close)

    def request(self, method="POST", path="/v1/responses", body=b"{}", key=None, **headers):
        connection = http.client.HTTPConnection("127.0.0.1", self.relay.server.server_port, timeout=5)
        self.addCleanup(connection.close)
        connection.request(method, path, body, {"Authorization": "Bearer " + (key or self.relay.options["key"]),
                                                 **headers})
        return connection.getresponse()

    def test_only_local_authenticated_responses_are_relayed(self):
        for reply, status in ((self.request(method="GET", path="/v1/models"), 404),
                              (self.request(key="wrong"), 401), (self.request(body=b"[]"), 400)):
            self.assertEqual(reply.status, status)
            reply.close()
        self.transport.assert_not_called()
        self.transport.return_value = 200, "text/event-stream", iter((b"data: 1\n\n", b"data: 2\n\n"))
        config = {"POLYLOGUE_GATEWAY_USER": "user", "POLYLOGUE_GATEWAY_PASSWORD": "pass"}
        with mock.patch.dict("os.environ", config):
            reply = self.request(body=b'{"input":"text","client_metadata":{"cwd":"local"}}',
                                 **{"X-Codex-Turn-Metadata": "private", "X-Polylogue-Runner": "fake-token"})
            self.assertEqual((reply.status, reply.getheader("Transfer-Encoding"), reply.read()),
                             (200, "chunked", b"data: 1\n\ndata: 2\n\n"))
        path, body, headers = self.transport.call_args.args
        self.assertEqual(path, "/api/runner/v1/agent-runs/r1/model/responses")
        self.assertEqual(json.loads(body), {"input": "text"})
        self.assertEqual(headers, {"Content-Type": "application/json", "X-Polylogue-Fencing": "1",
                                   "X-Polylogue-Runner": "device-token", "Authorization": "Basic dXNlcjpwYXNz"})

    def test_status_mapping_and_mock_message(self):
        error = b'{"error":{"code":"budget_exhausted","message":"Budget quota used"}}'
        for upstream, local in ((402, 400), (429, 429), (503, 502)):
            self.transport.return_value = upstream, "application/json", (error,)
            reply = self.request()
            self.assertEqual((reply.status, reply.read()), (local, error))
        self.transport.side_effect = RemoteError(0, "connection_error")
        reply = self.request()
        self.assertEqual((reply.status, json.loads(reply.read())["error"]["code"]), (502, "model_network"))
        self.transport.side_effect = None
        self.transport.return_value = 200, "text/event-stream", (
            b'data: {"type":"response.output_item.done","item":{"content":[{"type":"output_text","text":"Done"}]}}\n\n',
        )
        spec = RunSpec("run", "", "test-model", "read_only", 60, model_relay=self.relay.options)
        self.assertEqual(model_message(spec, "prompt"), "Done")
        self.assertEqual(json.loads(self.transport.call_args.args[1]),
                         dict(model="test-model", input="prompt", stream=False, store=True))
