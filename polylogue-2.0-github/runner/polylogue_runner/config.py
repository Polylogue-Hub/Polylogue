import hashlib
import json
import os
import tempfile
from pathlib import Path
from urllib.parse import urlsplit


def server_url(value, local_http=False):
    url = urlsplit(value)
    local = local_http and url.hostname in ("127.0.0.1", "localhost") and url.scheme == "http"
    if not (url.scheme == "https" or local) or not url.hostname or url.username or url.password or url.query or url.fragment:
        raise ValueError("Use an HTTPS server URL (local HTTP requires --local-http)")
    return value.rstrip("/")


class Config:
    def __init__(self, home=None):
        self.home = Path(home or Path.home() / ".polylogue-runner").resolve()
        self.path = self.home / "config.json"
        self.data = json.loads(self.path.read_text("utf8")) if self.path.is_file() else {"workspaces": {}}

    def save(self):
        self.home.mkdir(mode=0o700, parents=True, exist_ok=True)
        fd, name = tempfile.mkstemp(dir=self.home)
        try:
            with os.fdopen(fd, "w", encoding="utf8") as out:
                json.dump(self.data, out, ensure_ascii=False, indent=2)
            os.replace(name, self.path)
        finally:
            Path(name).unlink(missing_ok=True)

    def add(self, path, name, branch):
        real = Path(path).resolve(strict=True)
        ident = "ws_" + hashlib.sha256(os.fsencode(str(real))).hexdigest()[:12]
        self.data["workspaces"][ident] = dict(id=ident, path=str(real), name=name or real.name, default_branch=branch)
        self.save()
        return ident
