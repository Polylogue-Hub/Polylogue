"""A run-scoped loopback relay. Codex never receives the device or model credential."""
from contextlib import suppress
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import secrets
import socket
from threading import Lock, Thread

from .client import RemoteError, encode


BODY_LIMIT = 16_000_000


class RelayServer(ThreadingHTTPServer):
    def __init__(self, client, path, token, key):
        self.client, self.path, self.token, self.key = client, path, token, key
        self.connections = set()
        self.lock = Lock()
        super().__init__(("127.0.0.1", 0), RelayHandler)

    def get_request(self):
        connection, address = super().get_request()
        connection.settimeout(300)
        with self.lock:
            self.connections.add(connection)
        return connection, address

    def close_request(self, request):
        with self.lock:
            self.connections.discard(request)
        super().close_request(request)

    def server_close(self):
        super().server_close()
        with self.lock:
            for connection in self.connections:
                with suppress(OSError):
                    connection.shutdown(socket.SHUT_RDWR)

    def handle_error(self, request, client_address):
        # Request bodies and credentials must stay out of handler diagnostics.
        pass


class RelayHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def send_error(self, code, message=None, explain=None):
        super().send_error(404 if code == 501 else code, message, explain)

    def start_reply(self, status, mime, *, length=None, chunked=False):
        self.close_connection = True
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Connection", "close")
        if length is not None:
            self.send_header("Content-Length", str(length))
        if chunked:
            self.send_header("Transfer-Encoding", "chunked")
        self.end_headers()

    def error_reply(self, status, code, message):
        body = encode({"error": {"code": code, "message": message}})
        self.start_reply(status, "application/json", length=len(body))
        self.wfile.write(body)

    def do_POST(self):
        if self.path != "/v1/responses":
            self.send_error(404)
            return
        supplied = self.headers.get("Authorization", "").encode("latin-1")
        if not secrets.compare_digest(supplied, ("Bearer " + self.server.key).encode()):
            self.error_reply(401, "relay_token", "Invalid local relay credentials")
            return
        try:
            length = int(self.headers.get("Content-Length", ""))
            if not 0 <= length <= BODY_LIMIT:
                raise ValueError
            raw = self.rfile.read(length)
            body = json.loads(raw)
            if len(raw) != length or not isinstance(body, dict):
                raise ValueError
            body.pop("client_metadata", None)
            payload = encode(body)
        except (ValueError, RecursionError):
            self.error_reply(400, "invalid_request", "Expected a JSON object")
            return

        try:
            status, mime, chunks = self.server.client.stream(self.server.path, payload, {
                "X-Polylogue-Fencing": str(self.server.token), "Content-Type": "application/json",
            })
        except RemoteError:
            self.error_reply(502, "model_network", "Could not reach the Polylogue server")
            return
        try:
            chunked = status == 200
            status = status if status in (200, 429) else 400 if 400 <= status < 500 else 502
            self.start_reply(status, mime, chunked=chunked)
            for chunk in chunks:
                if chunk:
                    self.wfile.write(f"{len(chunk):X}\r\n".encode() + chunk + b"\r\n" if chunked else chunk)
            if chunked:
                self.wfile.write(b"0\r\n\r\n")
        except (OSError, http.client.HTTPException):
            pass
        finally:
            close = getattr(chunks, "close", None)
            if close:
                close()


class ModelRelay:
    def __init__(self, client, path, token):
        key = secrets.token_urlsafe(32)
        self.server = RelayServer(client, path, token, key)
        self.options = dict(base_url=f"http://127.0.0.1:{self.server.server_port}/v1", key=key)
        self.thread = Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.1}, daemon=True)
        try:
            self.thread.start()
        except BaseException:
            self.server.server_close()
            raise

    def close(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
