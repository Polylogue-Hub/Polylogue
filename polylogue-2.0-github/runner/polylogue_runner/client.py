import base64
import http.client
import json
import os
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener

from .config import server_url


class RemoteError(Exception):
    def __init__(self, status, code, detail=None):
        super().__init__(f"Runner API {status}: {code}")
        self.status, self.code, self.detail = status, code, detail or {}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def encode(body):
    return json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode("utf8")


class ResponseChunks:
    def __init__(self, reply):
        self.reply = reply

    def __iter__(self):
        with self.reply:
            while chunk := self.reply.read1(64 * 1024):
                yield chunk

    def close(self):
        self.reply.close()


class Client:
    def __init__(self, config, transport=None, stream_transport=None):
        self.server = server_url(config["server"], config.get("local_http", False))
        self.token = config["token"]
        self.transport = transport or self._http
        self.stream_transport = stream_transport or self._http_stream
        self.opener = build_opener(NoRedirect())

    def _http(self, path, payload, headers):
        request = Request(self.server + path, data=encode(payload), headers=headers, method="POST")
        try:
            with self.opener.open(request, timeout=30) as reply:
                return json.load(reply)
        except HTTPError as exc:
            try:
                error = json.load(exc)["error"]
            except (ValueError, KeyError, TypeError):
                error = {}
            raise RemoteError(exc.code, error.get("code", "http_error"), error.get("detail")) from exc
        except (URLError, TimeoutError, OSError) as exc:
            raise RemoteError(0, "connection_error") from exc

    def headers(self, extra=None):
        headers = {"Content-Type": "application/json", **(extra or {}), "X-Polylogue-Runner": self.token}
        user, password = os.getenv("POLYLOGUE_GATEWAY_USER"), os.getenv("POLYLOGUE_GATEWAY_PASSWORD")
        if user and password:
            headers["Authorization"] = "Basic " + base64.b64encode(f"{user}:{password}".encode()).decode()
        return headers

    def post(self, path, payload):
        return self.transport("/api/runner/v1/" + path, payload, self.headers())

    def _http_stream(self, path, body, headers):
        request = Request(self.server + path, data=body, headers=headers, method="POST")
        try:
            reply = self.opener.open(request, timeout=300)
        except HTTPError as exc:
            reply = exc
        except (URLError, OSError, http.client.HTTPException) as exc:
            raise RemoteError(0, "connection_error") from exc
        return reply.code, reply.headers.get("Content-Type", "application/json"), ResponseChunks(reply)

    def stream(self, path, body, headers):
        return self.stream_transport("/api/runner/v1/" + path, body, self.headers(headers))
