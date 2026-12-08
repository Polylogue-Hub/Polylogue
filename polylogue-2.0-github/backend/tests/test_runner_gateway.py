from io import BytesIO
import json
import socket
from threading import Event
from unittest import TestCase
from unittest.mock import Mock, patch

from app import runner_gateway as gateway, runner_service as service
from app.auth import ApiError
from test_runner_borrowing import BorrowingCase
from test_workbench import BASE_URL, SECRET


def usage_line(kind="response.completed", **usage):
    return b"data: " + json.dumps({"type": kind, "response": {"usage": usage}}).encode() + b"\n"


class GatewayCases(BorrowingCase):
    def setUp(self):
        super().setUp()
        self.run_record = self.enqueue(self.save_borrower())
        self.run_id = self.run_record["id"]
        self.fence = self.claim()["lease"]["fencing_token"]
        self.gateway_url = f"/api/runner/v1/agent-runs/{self.run_id}/model/responses"
        self.headers = {"X-Polylogue-Runner": self.device["token"], "X-Polylogue-Fencing": str(self.fence),
                        "Content-Type": "application/json"}

    def relay(self, content=b"{}", *, headers=None, path=None):
        return self.client.post(path or self.gateway_url, content=content, headers=self.headers | (headers or {}))

    def check_error(self, status, code, **kwargs):
        before = self.db.get(service.RUNS, self.run_id).get("_model_requests")
        reply = self.relay(**kwargs)
        self.assertEqual(reply.status_code, status, reply.text)
        self.assertEqual(reply.json()["error"]["code"], code)
        self.assertEqual(self.db.get(service.RUNS, self.run_id).get("_model_requests"), before)
        self.assertEqual(self.db.list("wb_usage"), [])


class GatewayTests(GatewayCases):
    fake = False

    def test_auth_size_and_json_precede_lease_checks(self):
        with patch.object(gateway, "REQUEST_LIMIT", 20):
            self.check_error(401, "runner_token", content=b"[" * 21, headers={"X-Polylogue-Runner": "invalid"})
            self.check_error(413, "body_limit", content=b"[" * 21, headers={"X-Polylogue-Fencing": ""})
            self.check_error(413, "body_limit", content=iter((b"[" * 11, b"[" * 10)))
        for content in (b"[]", b"{", b'{"a": NaN}', b'{"a": 1e999}', b"\xff"):
            self.check_error(400, "invalid_request", content=content, headers={"X-Polylogue-Fencing": ""})
        with patch.object(gateway, "authenticate", side_effect=[
            self.db.get(service.RUNNERS, self.spec["runner_id"]),
            ApiError(401, "runner_token", "Invalid device credentials"),
        ]):
            self.check_error(401, "runner_token")

    def test_lease_precedes_borrowing(self):
        for fencing in ("", "one", "1.0", str(self.fence + 1)):
            self.check_error(409, "lease_lost", headers={"X-Polylogue-Fencing": fencing})
        self.check_error(409, "lease_lost", path=self.gateway_url.replace(self.run_id, "unknown"))
        other, _, _ = self.register_runner(self.bob)
        self.check_error(409, "lease_lost", headers={"X-Polylogue-Runner": other["token"]})
        lease = self.db.get(service.RUNS, self.run_id)["_lease"]
        self.update_record(service.RUNS, self.run_id, _lease=lease | {"expires_at": "2000-01-01T00:00:00+00:00"})
        self.check_error(409, "lease_lost")
        self.update_record(service.RUNS, self.run_id, _lease=lease, status="succeeded")
        self.check_error(409, "lease_lost")
        self.update_record(service.RUNS, self.run_id, status="claimed", borrowed_model=None)
        self.check_error(409, "model_not_borrowed")

    def test_revocation_precedes_limits_and_both_budgets_precede_key(self):
        self.update_record(service.RUNS, self.run_id, _model_requests=400)
        self.update_record("wb_rooms", self.room_id, budget_cny=0)
        self.update_record("wb_agents", self.model_id, shared=False, _secret="invalid")
        self.check_error(403, "model_revoked")
        self.update_record("wb_agents", self.model_id, shared=True)
        room = self.db.get("wb_rooms", self.room_id)
        self.update_record("wb_rooms", self.room_id, member_ids=[self.owner[0]])
        self.check_error(403, "model_revoked")
        self.update_record("wb_rooms", self.room_id, member_ids=room["member_ids"],
                           agent_states={self.model_id: "paused"})
        self.check_error(403, "model_revoked")
        self.update_record("wb_rooms", self.room_id, agent_states=room["agent_states"])
        model = self.db.get("wb_agents", self.model_id)
        with self.db.transaction():
            self.db.delete("wb_agents", self.model_id)
        self.check_error(403, "model_revoked")
        with self.db.transaction():
            self.db.put("wb_agents", self.model_id, model)
        self.check_error(402, "run_limit")
        self.update_record(service.RUNS, self.run_id, _model_requests=0)
        self.check_error(402, "budget_exhausted")
        self.update_record("wb_rooms", self.room_id, budget_cny=None)
        self.update_record("wb_agents", self.model_id, monthly_budget_cny=0)
        self.check_error(402, "budget_exhausted")
        self.update_record("wb_agents", self.model_id, monthly_budget_cny=None)
        self.check_error(400, "model_upstream")
        self.update_record("wb_agents", self.model_id, _secret=None)
        self.check_error(400, "model_upstream")

    def test_upstream_failures_are_mapped_and_counted_without_usage(self):
        mappings = [
            (429, 429, "model_rate_limited", "The provider is rate limiting this model"),
            (401, 400, "model_upstream", "The provider rejected the key of this model"),
            (403, 400, "model_upstream", "The provider rejected the key of this model"),
            (404, 400, "model_upstream", "The endpoint of this model does not offer the Responses API"),
            (422, 400, "model_upstream", "The provider refused the request: [已隐藏] [已隐藏]"),
            (302, 502, "model_network", gateway.NETWORK_ERROR),
            (500, 502, "model_network", gateway.NETWORK_ERROR),
        ]
        for count, (upstream, status, code, message) in enumerate(mappings, 1):
            with self.subTest(upstream=upstream):
                body = BytesIO(f"{SECRET} {BASE_URL}".encode())
                with patch.object(gateway, "open_upstream", return_value=(upstream, body)):
                    reply = self.relay()
                self.assertTrue(body.closed)
                self.assertEqual((reply.status_code, reply.json()["error"]), (status, dict(code=code, message=message)))
                self.assertEqual(self.db.get(service.RUNS, self.run_id)["_model_requests"], count)
        self.update_record(service.RUNS, self.run_id, _model_requests=399)
        with patch.object(gateway, "open_upstream", side_effect=TimeoutError(SECRET)) as upstream:
            reply = self.relay()
            self.assertEqual(reply.status_code, 502)
            self.assertNotIn(SECRET, reply.text)
            self.check_error(402, "run_limit")
        upstream.assert_called_once()

    def test_model_body_and_billing_use_current_record_while_run_keeps_snapshot(self):
        self.update_record("wb_agents", self.model_id, model="updated", name="Current")
        stream = BytesIO(
            f"data: {SECRET} {BASE_URL}\n".encode()
            + usage_line(input_tokens=1200, output_tokens=30, input_tokens_details={"cached_tokens": 200})
        )
        tools = [{"type": kind} for kind in gateway.BUILTIN_TOOLS] + [{"type": "function", "name": "safe"}]
        incoming = dict(model="client", input=[{"role": "user", "content": "keep"}], tools=tools,
                        store=True, stream=False, client_metadata={"cwd": "private"}, background=True)
        with patch.object(gateway, "open_upstream", return_value=(200, stream)) as upstream:
            reply = self.relay(json.dumps(incoming).encode(), headers={"Authorization": "Bearer client"})
        self.assertEqual(reply.status_code, 200)
        self.assertTrue(reply.headers["content-type"].startswith("text/event-stream"))
        self.assertNotIn(SECRET, reply.text)
        self.assertIn(BASE_URL, reply.text)
        model, key, body = upstream.call_args.args
        self.assertEqual((model["id"], key), (self.model_id, SECRET))
        self.assertEqual(json.loads(body), dict(model="updated", input=incoming["input"], tools=tools[-1:],
                                                store=False, stream=True))
        record, = self.db.list("wb_usage")
        self.assertEqual((record["id"], record["owner_id"], record["caller_id"], record["run_id"],
                          record["agent_id"], record["agent_name"], record["cost_cny"]),
                         (f"arun:{self.run_id}:1", self.owner[0], self.alice[0], self.run_id,
                          self.model_id, "Current", None))
        self.assertEqual(record["tokens"], dict(input_tokens=1200, output_tokens=30, cache_read_tokens=200))


class FakeGatewayTests(GatewayCases):
    def test_fake_returns_codex_events_without_credentials_or_billing(self):
        self.update_record("wb_agents", self.model_id, _secret=None)
        with patch.object(gateway, "open_upstream") as upstream:
            reply = self.relay()
        self.assertEqual(reply.status_code, 200)
        observed = [json.loads(line[6:]) for line in reply.text.splitlines() if line.startswith("data: ")]
        self.assertEqual(observed, list(gateway.FAKE_EVENTS))
        self.assertEqual(self.db.get(service.RUNS, self.run_id)["_model_requests"], 1)
        self.assertEqual(self.db.list("wb_usage"), [])
        upstream.assert_not_called()


class UpstreamReaderTests(TestCase):
    def test_after_disconnect_reader_extracts_the_last_usage_and_closes(self):
        response = BytesIO(
            b"data: ignored\n" + usage_line(input_tokens=True, output_tokens=-1)
            + usage_line("response.incomplete", input_tokens=20, output_tokens=3)
            + usage_line("response.failed", input_tokens=25, output_tokens=4, input_tokens_details={"cached_tokens": 2})
        )
        received, account = [], Mock()

        def emit(line):
            if not received:
                received.append(line)

        gateway.read_upstream(response, b"secret", emit, account, expired=lambda: False)
        self.assertTrue(response.closed)
        self.assertEqual(received, [b"data: ignored\n"])
        account.assert_called_once_with(dict(input_tokens=25, output_tokens=4, cache_read_tokens=2))

    def test_size_bound_and_read_error_close_and_bill_once(self):
        line = usage_line(input_tokens=11, output_tokens=3)
        response = BytesIO(line + b"x" * 1000)
        output, account = [], Mock()
        gateway.read_upstream(response, b"secret", output.append, account, expired=lambda: False,
                              byte_limit=len(line) + 20)
        self.assertTrue(response.closed)
        self.assertEqual(output, [line])
        account.assert_called_once_with(dict(input_tokens=11, output_tokens=3, cache_read_tokens=0))
        upstream, account = Mock(), Mock()
        upstream.readline.side_effect = TimeoutError
        with self.assertRaises(TimeoutError):
            gateway.read_upstream(upstream, b"secret", output.append, account, expired=lambda: False)
        upstream.close.assert_called_once_with()
        account.assert_called_once_with({})

    def test_connection_sets_only_service_headers_and_required_http_framing(self):
        connection = Mock()
        connection.getresponse.return_value.status = 200
        model = {"base_url": "https://provider.example:8443/v1/responses/"}
        on_transport = Mock()
        connection.attach_mock(on_transport, "on_transport")
        with patch.object(gateway, "public_https", return_value=connection) as public_https:
            status, response = gateway.open_upstream(model, SECRET, b"{}", on_transport=on_transport)
        self.assertEqual(status, 200)
        public_https.assert_called_once_with("provider.example", 8443)
        connection.putrequest.assert_called_once_with("POST", "/v1/responses", skip_accept_encoding=True)
        connection.sock.settimeout.assert_called_once_with(300)
        self.assertEqual(dict(call.args for call in connection.putheader.call_args_list), {
            "Authorization": "Bearer " + SECRET, "Content-Type": "application/json", "Accept": "text/event-stream",
            "User-Agent": "Polylogue/2.0", "Content-Length": "2",
        })
        connection.endheaders.assert_called_once_with(b"{}")
        on_transport.assert_called_once_with(connection.sock)
        self.assertLess([call[0] for call in connection.mock_calls].index("on_transport"),
                        [call[0] for call in connection.mock_calls].index("getresponse"))
        response.close()
        connection.close.assert_called_once_with()

    def test_disconnected_transport_is_interrupted_even_if_headers_are_pending(self):
        relay = gateway.RelayResponse.__new__(gateway.RelayResponse)
        relay.done = Event()
        relay.drain_until = 0
        transport = Mock()
        relay.set_transport(transport)
        transport.shutdown.assert_called_once_with(socket.SHUT_RDWR)
