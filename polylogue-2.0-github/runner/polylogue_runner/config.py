import hashlib
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

from .proc import environment, system_executable


def ensure_runner_directory(path):
    if os.name != "nt":
        path.mkdir(mode=0o700, parents=True, exist_ok=True)
        return
    path.mkdir(parents=True, exist_ok=True)
    # Python 3.13+ mode=0700 uses a protected DACL with an OWNER RIGHTS ACE.
    # Codex's Windows sandbox needs an explicit inheritable ACE for this user.
    env = environment()
    identity = subprocess.check_output([system_executable("whoami"), "/user", "/fo", "csv", "/nh"],
                                       env=env, timeout=10, stderr=subprocess.DEVNULL)
    sid = re.search(rb'S-1-(?:[0-9]+-)*[0-9]+', identity)
    if sid is None:
        raise RuntimeError("Cannot determine Windows user SID for Runner directory")
    result = subprocess.run([system_executable("icacls"), str(path), "/grant:r", f"*{sid[0].decode()}:(OI)(CI)F"],
                            env=env, timeout=10, capture_output=True)
    if result.returncode:
        detail = (result.stderr or result.stdout).decode("oem", errors="replace").strip()
        raise RuntimeError(f"Cannot repair Runner directory permissions: {detail}")


def server_url(value, local_http=False):
    url = urlsplit(value)
    local = local_http and url.hostname in ("127.0.0.1", "localhost") and url.scheme == "http"
    if not (url.scheme == "https" or local) or not url.hostname or url.username or url.password or url.query or url.fragment:
        raise ValueError("Use an HTTPS server URL (local HTTP requires --local-http)")
    return value.rstrip("/")


class Config:
    def __init__(self, home=None):
        configured = os.environ.get("POLYLOGUE_RUNNER_HOME")
        self.home = Path(home if home is not None else configured or Path.home() / ".polylogue-runner").resolve()
        self.path = self.home / "config.json"
        self.data = json.loads(self.path.read_text("utf8")) if self.path.is_file() else {"workspaces": {}}

    def save(self):
        ensure_runner_directory(self.home)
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
