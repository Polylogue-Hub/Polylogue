from contextlib import contextmanager
from dataclasses import dataclass
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

from .config import ensure_runner_directory
from .proc import environment, executable
from .remote import remote_id


class WorkspaceError(RuntimeError):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def git(cwd, *args, check=True, output=None, network=False):
    cmd = [executable("git"), "-c", "core.hooksPath=" + os.devnull, "-c", "commit.gpgsign=false", *args]
    env = dict(environment(), GIT_TERMINAL_PROMPT="0")
    if network:
        # Without usable credentials the command must fail at once, not open a window or wait.
        env["GCM_INTERACTIVE"] = "Never"
    return subprocess.run(cmd, cwd=cwd, env=env,
                          stdin=subprocess.DEVNULL, stdout=output or subprocess.PIPE, stderr=subprocess.PIPE,
                          encoding="utf8", errors="replace", timeout=120, check=check)


def repository(path):
    try:
        return Path(git(path, "rev-parse", "--show-toplevel").stdout.strip()).resolve(strict=True)
    except (OSError, subprocess.SubprocessError) as exc:
        raise WorkspaceError("workspace_invalid", "Registered Git workspace is unavailable") from exc


def origin(path):
    """The workspace's `origin` remote as reported to the server, or None without one."""
    try:
        repo = repository(path)
    except WorkspaceError:
        return None
    url = git(repo, "remote", "get-url", "origin", check=False)
    if url.returncode or not url.stdout.strip():
        return None
    return dict(name="origin", id=remote_id(url.stdout.strip(), repo))


def remote_error(repo, remote, output):
    """Git's own explanation, without the remote address or anything that signs in to it."""
    text = output.strip()
    url = git(repo, "remote", "get-url", remote, check=False).stdout.strip()
    for spelling in {url, url.replace("\\", "/"), url.replace("/", "\\")} - {""}:
        text = re.sub(re.escape(spelling), remote, text, flags=re.IGNORECASE)
    text = re.sub(r"(?<=://)[^/\s@]+@", "", text)
    return text[-1500:]


@dataclass(frozen=True)
class Tree:
    repo: Path
    path: Path
    branch: str
    base_sha: str
    remote: str | None = None


class Workspaces:
    def __init__(self, config):
        self.config = config
        self.root = config.home / "worktrees"

    @contextmanager
    def lock(self):
        ensure_runner_directory(self.config.home)
        with (self.config.home / "run.lock").open("a+b") as lockfile:
            lockfile.seek(0)
            try:
                if os.name == "nt":
                    import msvcrt
                    msvcrt.locking(lockfile.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(lockfile.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            except OSError as exc:
                raise RuntimeError("Another Runner is using this configuration") from exc
            yield

    def location(self, ident):
        if not re.fullmatch(r"arun_[0-9a-f]{32}", ident) or self.root.resolve() != self.root:
            raise WorkspaceError("workspace_invalid", "Unexpected worktree path")
        location = self.root / ident
        if location.resolve() != location:
            raise WorkspaceError("workspace_invalid", "Worktree path redirected")
        return location

    def cleanup(self):
        if self.root.resolve() != self.root:
            raise WorkspaceError("workspace_invalid", "Worktree root redirected")
        ensure_runner_directory(self.root)
        for entry in self.root.iterdir():
            if re.fullmatch(r"arun_[0-9a-f]{32}", entry.name) and self.location(entry.name).is_dir():
                if os.name == "nt":
                    ensure_runner_directory(entry)
                shutil.rmtree(entry)
        for ws in self.config.data["workspaces"].values():
            try:
                git(repository(ws["path"]), "worktree", "prune")
            except WorkspaceError:
                continue

    def prepare(self, spec):
        ws = self.config.data["workspaces"].get(spec["workspace_id"])
        if not ws:
            raise WorkspaceError("workspace_invalid", "Unknown registered workspace")
        repo = repository(ws["path"])
        dest = self.location(spec["id"])
        if dest.is_relative_to(repo):
            raise WorkspaceError("workspace_invalid", "Worktree must be outside the registered repository")
        branch = "polylogue/arun/" + spec["id"][-8:]
        if spec["work_branch"] != branch:
            raise WorkspaceError("workspace_invalid", "Unexpected task branch")
        publish = spec.get("publish")
        remote = publish["remote"] if publish else None
        resume = bool(publish and publish.get("continue"))
        if remote is not None and not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,99}", remote):
            raise WorkspaceError("workspace_invalid", "Unexpected remote name")
        base = spec["base_ref"]
        valid = re.fullmatch(r"[A-Za-z0-9._/-]{1,160}", base) and not git(
            repo, "check-ref-format", "refs/heads/"+base, check=False).returncode
        if not valid and not resume:
            raise WorkspaceError("base_ref_not_found", "Invalid base branch")
        local = git(repo, "rev-parse", "--verify", "--quiet", "refs/heads/"+branch+"^{commit}", check=False).stdout.strip()
        if not publish:
            for prefix in ("refs/heads/", "refs/remotes/origin/"):
                found = git(repo, "rev-parse", "--verify", prefix + base + "^{commit}", check=False)
                if not found.returncode:
                    break
            else:
                raise WorkspaceError("base_ref_not_found", "No local base ref; fetch the base before running")
            sha = found.stdout.strip()
        else:
            # The shared remote is the authority: start from what it holds now, not from local refs.
            source = branch if resume else base
            tracking = f"refs/remotes/{remote}/{source}"
            fetched = git(repo, "fetch", "--no-tags", remote, f"+refs/heads/{source}:{tracking}", check=False, network=True)
            if fetched.returncode:
                raise WorkspaceError("remote_unavailable", f"Cannot fetch {source} from {remote}: "
                                     + remote_error(repo, remote, fetched.stderr))
            sha = git(repo, "rev-parse", "--verify", tracking + "^{commit}").stdout.strip()
        if local and not resume:
            raise WorkspaceError("branch_exists", "Task branch already exists")
        if local and local != sha and git(repo, "merge-base", "--is-ancestor", local, sha, check=False).returncode:
            raise WorkspaceError("branch_exists", "Task branch has local commits that are not on the remote")
        if not self.root.is_dir():
            ensure_runner_directory(self.config.home)
            ensure_runner_directory(self.root)
        # -B moves an existing branch; the checks above allow that only when nothing would be lost.
        added = git(repo, "worktree", "add", "-B" if resume else "-b", branch, str(dest), sha, check=False)
        if added.returncode:
            if resume and local:
                raise WorkspaceError("branch_exists", "Task branch is checked out in the workspace")
            raise subprocess.CalledProcessError(added.returncode, added.args, added.stdout, added.stderr)
        return Tree(repo, dest, branch, sha, remote)

    def discard(self, tree):
        git(tree.repo, "worktree", "remove", "--force", str(tree.path))

    def finalize(self, tree, message):
        path = tree.path
        if git(path, "symbolic-ref", "-q", "HEAD", check=False).stdout.strip() != "refs/heads/"+tree.branch:
            raise WorkspaceError("internal", "Task checkout changed branch; retaining worktree for inspection")
        git(path, "add", "-A")
        staged = git(path, "diff", "--cached", "--quiet", check=False)
        if staged.returncode not in (0, 1):
            raise WorkspaceError("internal", "Cannot read staged changes")
        if staged.returncode:
            config = []
            for key, fallback in [("user.name", "Polylogue Runner"), ("user.email", "runner@polylogue.invalid")]:
                if not git(path, "config", "--get", key, check=False).stdout.strip():
                    config.extend(["-c", f"{key}={fallback}"])
            git(path, *config, "commit", "-m", "polylogue: agent run " + path.name)
        head = git(path, "rev-parse", "HEAD").stdout.strip()
        rows = git(path, "diff", "--no-ext-diff", "--numstat", tree.base_sha, head).stdout.splitlines()
        adds = deletes = 0
        for row in rows:
            added, deleted, _ = row.split("\t", 2)
            adds += int(added) if added.isdigit() else 0
            deletes += int(deleted) if deleted.isdigit() else 0
        with tempfile.TemporaryFile() as output:
            git(path, "diff", "--no-ext-diff", "--no-textconv", tree.base_sha, head, output=output)
            output.seek(0)
            preview = output.read(80000).decode("utf8", "replace")[:20000]
        commits = int(git(path, "rev-list", "--count", tree.base_sha+".."+head).stdout)
        self.discard(tree)
        return dict(base_sha=tree.base_sha, head_sha=head, work_branch=tree.branch, no_changes=not rows,
                    commits=commits, files_changed=len(rows), additions=adds, deletions=deletes,
                    diff_preview=preview, final_message=message[-30000:])
