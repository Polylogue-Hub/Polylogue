from collections import deque
from pathlib import Path
import re
from time import monotonic
import threading
from .client import encode


_SEP = r"[\\/]+"
_POWERSHELL = re.compile(
    rf"\b[A-Z]:{_SEP}(?:[^\\/\r\n\"'<>|;&]*{_SEP})*?(pwsh\.exe|powershell\.exe)\b", re.IGNORECASE
)


def path_spellings(path):
    native = str(path)
    escaped = native.replace("\\", "\\\\")
    return sorted({native, escaped, escaped.replace("\\", "\\\\"), path.as_posix()},
                  key=len, reverse=True)


class Buffer:
    def __init__(self, token, path):
        self.token = token
        paths = [(p, ".") for p in path_spellings(path)]
        paths.extend((p, "~") for p in path_spellings(Path.home()))
        windows = bool(re.match(r"^[A-Za-z]:", str(path)))
        self.path_rules = [(re.compile(re.escape(p), re.IGNORECASE if windows else 0), replacement)
                           for p, replacement in paths]
        self.secrets = [token, *(p for p, _ in paths)]
        self.lock = threading.Lock()
        self.events = deque()
        self.deltas = {}
        self.seq = 0
        self.delta_since = None

    def clean(self, value):
        if isinstance(value, str):
            if self.token:
                value = value.replace(self.token, "[redacted]")
            value = _POWERSHELL.sub(r"\1", value)
            for pattern, replacement in self.path_rules:
                value = pattern.sub(lambda _: replacement, value)
            return value
        if isinstance(value, list):
            return [self.clean(v) for v in value]
        if isinstance(value, dict):
            return {k: self.clean(v) for k, v in value.items()}
        return value

    def emit(self, type, **payload):
        value = self.clean(payload)
        item = value.get("item", {})
        for key, cap in (("text", 8000), ("title", 8000), ("command", 8000), ("output_tail", 4000)):
            if isinstance(item.get(key), str):
                item[key] = item[key][-cap:]
        if item.get("files"):
            item["files"] = [dict(f, path=f["path"][-200:]) for f in item["files"][:80]]
        if "message" in value:
            value["message"] = value["message"][-8000:]
        # Each single event must fit even with JSON escaping and multibyte text.
        while len(encode(value)) > 198000:
            if item.get("files"):
                item["files"] = item["files"][:len(item["files"]) // 2]
            else:
                key = max(("text", "title", "command", "output_tail"), key=lambda k: len(item.get(k) or ""))
                if not item.get(key):
                    raise ValueError("Oversized event")
                item[key] = item[key][len(item[key]) // 2 + 1:]
        with self.lock:
            self.seq += 1
            self.events.append(dict(value, type=type, client_seq=self.seq))

    def delta(self, item_id, channel, text):
        with self.lock:
            if not self.deltas:
                self.delta_since = monotonic()
            key = (item_id, channel)
            # Clean after coalescing so secrets spanning adjacent fragments are redacted.
            self.deltas[key] = (self.deltas.get(key, "") + text)[-8000:]

    def batch(self, token):
        body = dict(fencing_token=token, events=[], deltas=[])
        with self.lock:
            for event in self.events:
                body["events"].append(event)
                if len(encode(body)) > 200000:
                    body["events"].pop()
                    break
                if len(body["events"]) == 100:
                    break
            for key, value in list(self.deltas.items())[:64]:
                clean = self.clean(value)
                for secret in self.secrets:
                    # Suppress a partial secret at the network packet boundary.
                    for size in range(min(len(clean), len(secret) - 1), 0, -1):
                        if clean.endswith(secret[:size]):
                            clean = clean[:-size] + "[redacted]"
                            break
                body["deltas"].append(dict(item_id=key[0], channel=key[1], text=clean))
                if len(encode(body)) > 200000:
                    body["deltas"].pop()
                    break
                del self.deltas[key]
        return body

    def ack(self, seq):
        with self.lock:
            while self.events and self.events[0]["client_seq"] <= seq:
                self.events.popleft()

    def deltas_due(self):
        with self.lock:
            return bool(self.deltas and monotonic() - self.delta_since >= 0.2)

    def pending(self):
        with self.lock:
            return bool(self.events or self.deltas)
