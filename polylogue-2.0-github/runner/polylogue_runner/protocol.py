from collections import deque
from pathlib import Path
import re
from time import monotonic
import threading
from .client import encode


_SEP = r"[\\/]+"
# Each directory name must be non-empty. With an optional name, a run of separators
# (escaped paths have two or four in a row) can be divided in many ways and matching
# time grows exponentially with path depth.
_POWERSHELL = re.compile(
    rf"\b[A-Z]:{_SEP}(?:[^\\/\r\n\"'<>|;&]+{_SEP})*?(pwsh\.exe|powershell\.exe)\b", re.IGNORECASE
)


_USERINFO_LIMIT = 1024
_USERINFO = rf"[^/\s@]{{1,{_USERINFO_LIMIT}}}@"
_URL_USERINFO = re.compile(rf"://{_USERINFO}")
_URL_TAIL = re.compile(rf"://[^/\s@]{{0,{_USERINFO_LIMIT}}}\Z|:/?\Z")


def path_spellings(path):
    native = str(path)
    escaped = native.replace("\\", "\\\\")
    posix = path.as_posix()
    spellings = {native, escaped, escaped.replace("\\", "\\\\"), posix}
    if re.match(r"^[A-Za-z]:/", posix):
        spellings.add("/" + posix[0].lower() + posix[2:])
    return sorted(spellings, key=len, reverse=True)


class Buffer:
    def __init__(self, token, path, runner_home=None):
        self.credentials = [token] if token else []
        paths = [(p, ".") for p in path_spellings(path)]
        paths.extend((p, "~") for p in path_spellings(Path.home()))
        if runner_home is not None:
            paths.extend((p, "[runner]") for p in path_spellings(runner_home))
        windows = any(re.match(r"^[A-Za-z]:", p) for p, _ in paths)
        self.path_rules = [(re.compile(re.escape(p), re.IGNORECASE if windows else 0), replacement)
                           for p, replacement in paths]
        self.secrets = [token, *(p for p, _ in paths)]
        self.patterns = [_URL_USERINFO, *(pattern for pattern, _ in self.path_rules)]
        if token:
            self.patterns.append(re.compile(re.escape(token)))
        self.lock = threading.Lock()
        self.events = deque()
        self.deltas = {}
        self.ended = set()
        self.finished = False
        self.seq = 0
        self.delta_since = None

    def add_credential(self, value):
        with self.lock:
            self.credentials.append(value)
            self.secrets.append(value)
            self.patterns.append(re.compile(re.escape(value)))

    def split(self, text):
        """Return the cleaned part of text that can be released and the raw tail to hold.

        The tail is the longest ending that a later fragment could complete into a
        secret. It stays raw: one secret can be the start of another (the home path
        begins the worktree path), and cleaning the shorter one early would leave the
        rest of the longer one unmatched.
        """
        url_tail = _URL_TAIL.search(text)
        cut = url_tail.start() if url_tail else len(text)
        for secret in self.secrets:
            for size in range(min(len(text), len(secret) - 1), len(text) - cut, -1):
                # Ignoring case can only hold back more than the cleaning rules would match.
                if all(a == b or a.lower() == b.lower() for a, b in zip(text[-size:], secret)):
                    cut = len(text) - size
                    break
        moved = True
        while moved:
            # A complete secret that straddles the cut must stay in one piece.
            moved = False
            for pattern in self.patterns:
                for match in pattern.finditer(text):
                    if match.start() < cut < match.end():
                        cut, moved = match.start(), True
        return self.clean(text[:cut]), text[cut:]

    def clean(self, value, *, keys=False):
        if isinstance(value, str):
            value = _URL_USERINFO.sub("://", value)
            for credential in self.credentials:
                value = value.replace(credential, "[redacted]")
            value = _POWERSHELL.sub(r"\1", value)
            for pattern, replacement in self.path_rules:
                value = pattern.sub(lambda _: replacement, value)
            return value
        if isinstance(value, list):
            return [self.clean(v, keys=keys) for v in value]
        if isinstance(value, dict):
            return {(self.clean(k) if keys else k): self.clean(v, keys=keys) for k, v in value.items()}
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
            if type == "item.completed" and "id" in item:
                # Nothing more will arrive for this item, so its held tail can go out.
                self.ended.add(item["id"])

    def delta(self, item_id, channel, text):
        with self.lock:
            if self.delta_since is None:
                self.delta_since = monotonic()
            key = (item_id, channel)
            text = self.deltas.get(key, "") + text
            if len(text) > 8000:
                # Cutting raw text can remove the start of a secret and leave the rest unmatched.
                ready, held = self.split(text)
                text = ready[-8000:] + held
            self.deltas[key] = text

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
            waiting = False
            for key, value in list(self.deltas.items()):
                # Sending or dropping a tail that may start a secret would let the rest of
                # that secret through unmatched in the following batch, so it waits here.
                released = self.finished or key[0] in self.ended
                ready, held = (self.clean(value), "") if released else self.split(value)
                if ready:
                    body["deltas"].append(dict(item_id=key[0], channel=key[1], text=ready[-8000:]))
                    if len(body["deltas"]) > 64 or len(encode(body)) > 200000:
                        body["deltas"].pop()
                        waiting = True
                        break
                if held:
                    self.deltas[key] = held
                else:
                    del self.deltas[key]
            if not waiting:
                self.delta_since = None
        return body

    def finish(self):
        """The driver has stopped, so every held tail can go out with the next batch."""
        with self.lock:
            self.finished = True
            if self.deltas and self.delta_since is None:
                self.delta_since = monotonic()

    def ack(self, seq):
        with self.lock:
            while self.events and self.events[0]["client_seq"] <= seq:
                self.events.popleft()

    def deltas_due(self):
        with self.lock:
            return self.delta_since is not None and monotonic() - self.delta_since >= 0.2

    def pending(self):
        # A held tail alone is not pending: it leaves with the next fragment or when its item completes.
        with self.lock:
            return bool(self.events) or self.delta_since is not None
