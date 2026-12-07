"""Newline-delimited JSON-RPC, as spoken by codex app-server on stdio."""
import json
import threading


def frames(stream):
    for line in stream:
        value = json.loads(line)
        if not isinstance(value, dict) or not ("method" in value or "id" in value):
            raise ValueError("Invalid app-server frame")
        yield value


class Writer:
    def __init__(self, stream):
        self.stream = stream
        self.lock = threading.Lock()
        self.next_id = 1

    def send(self, message):
        with self.lock:
            self._write(message)

    def request(self, method, params):
        with self.lock:
            ident = self.next_id
            self.next_id += 1
            self._write(dict(id=ident, method=method, params=params))
            return ident

    def _write(self, value):
        self.stream.write((json.dumps(value, ensure_ascii=False)+"\n").encode())
        self.stream.flush()
