"""A stable identity for a Git remote, so two machines can tell they share one repository."""
import hashlib
import os
from pathlib import Path
import re
from urllib.parse import unquote, urlsplit
from urllib.request import url2pathname

_SCP = re.compile(r"^(?:[^@/\\:]+@)?(\[[^\]/\\]+\]|[^:/\\\[\]]+):(.*)$", re.DOTALL)


def _network(host, path):
    path = path.strip("/")
    while path.lower().endswith(".git"):
        path = path[:-4].rstrip("/")
    return f"{host}/{path}".lower().rstrip("/")


def _local(path, base):
    """Hash the path: the server must be able to compare it but never learn it."""
    location = Path(path)
    if not location.is_absolute():
        location = Path(base or Path.cwd()) / location
    try:
        text = str(location.resolve())
    except OSError:
        text = os.path.abspath(location)
    if os.name == "nt":
        text = text.lower().replace("\\", "/")
    if len(text) > 1 and not re.fullmatch(r"[a-z]:/", text):
        text = text.rstrip("/")
    return "local:" + hashlib.sha256(text.encode("utf8")).hexdigest()[:12]


def remote_id(url, base=None):
    """Normalize a remote URL as Git would read it. `base` resolves a relative local path."""
    url = url.strip()
    scheme = re.match(r"^([A-Za-z][A-Za-z0-9+.-]*)://", url)
    if scheme:
        parts = urlsplit(url)
        if scheme[1].lower() == "file":
            target = url2pathname(unquote(parts.path) if os.name != "nt" else parts.path)
            if parts.netloc and parts.netloc.lower() != "localhost":
                target = f"//{parts.netloc}{parts.path}"
            return _local(target, base)
        if parts.hostname:
            return _network(parts.hostname, unquote(parts.path))
    else:
        scp = _SCP.match(url)
        drive = os.name == "nt" and re.match(r"^[A-Za-z]:", url)
        if scp and not drive:
            return _network(scp[1].strip("[]"), scp[2])
    return _local(url, base)
