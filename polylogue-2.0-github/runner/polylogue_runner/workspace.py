from contextlib import contextmanager
from dataclasses import dataclass
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time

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
        # Failures are classified by git's English messages.
        env["LC_ALL"] = "C"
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


HANDOFF_ROOT = "handoff"


def pull_commands(remote, branch):
    """How another machine gets the task branch. One command per line: PowerShell 5.1 has no "&&".

    The last step only fast-forwards, so it works with or without an older local copy of
    the branch and stops, changing nothing, when that copy has commits of its own.
    """
    return [f"git fetch {remote} {branch}", f"git switch {branch}", "git merge --ff-only FETCH_HEAD"]

PUSH_RETRY_DELAYS = (2, 5)
# Only a failure to reach the remote is retried. A remote that answered "no" is final.
_TRANSIENT = re.compile(r"could not resolve host|connection (timed out|refused|reset)|failed to connect|"
                        r"network is unreachable|timed out|early eof|unexpected disconnect|rpc failed|"
                        r"could not read from remote repository|unable to access", re.IGNORECASE)
_REFUSED = re.compile(r"rejected|permission denied|denied|authentication failed|returned error: 40[134]|"
                      r"terminal prompts disabled|not found|protected branch", re.IGNORECASE)


def handoff_numbers(folder):
    """Numbers of the NN.md documents already in a task's handoff folder."""
    if not folder.is_dir():
        return []
    return [int(entry.stem) for entry in folder.iterdir() if re.fullmatch(r"[0-9]{2,}\.md", entry.name)]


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
    # Branch that now holds local commits set aside when continuing from the remote.
    kept: str | None = None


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
        publish = spec.get("publish")
        remote = publish["remote"] if publish else None
        resume = bool(publish and publish.get("continue"))
        branch = spec["work_branch"]
        # A new task owns the branch named after its run. A continuing run works on the
        # branch of the first run in its task, so only the shape of the name can be checked.
        if not re.fullmatch(r"polylogue/arun/[0-9a-f]{8}", branch) or (
                not resume and branch != "polylogue/arun/" + spec["id"][-8:]):
            raise WorkspaceError("workspace_invalid", "Unexpected task branch")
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
        kept = None
        if local and local != sha:
            if ("branch refs/heads/" + branch) in git(repo, "worktree", "list", "--porcelain").stdout.splitlines():
                raise WorkspaceError("branch_exists", "Task branch is checked out in the workspace")
            if git(repo, "merge-base", "--is-ancestor", local, sha, check=False).returncode:
                # Commits that never reached the remote: a failed earlier attempt, or the member's
                # own. Keep them under another name so this machine can continue the task.
                stamp = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime())
                kept = next(name for name in (f"{branch}-local-{stamp}{suffix}" for suffix in ("", *map("-{}".format, range(2, 99))))
                            if git(repo, "show-ref", "--verify", "--quiet", "refs/heads/" + name, check=False).returncode)
                git(repo, "branch", "-m", branch, kept)
        if not self.root.is_dir():
            ensure_runner_directory(self.config.home)
            ensure_runner_directory(self.root)
        # -B moves an existing branch; the checks above allow that only when nothing would be lost.
        added = git(repo, "worktree", "add", "-B" if resume else "-b", branch, str(dest), sha, check=False)
        if added.returncode:
            if resume and local:
                raise WorkspaceError("branch_exists", "Task branch is checked out in the workspace")
            raise subprocess.CalledProcessError(added.returncode, added.args, added.stdout, added.stderr)
        return Tree(repo, dest, branch, sha, remote, kept)

    def discard(self, tree):
        git(tree.repo, "worktree", "remove", "--force", str(tree.path))
        if tree.path.exists():
            # git reports success but leaves the folder when it contains a directory junction.
            # rmtree removes a junction or link itself and never what it points to.
            shutil.rmtree(self.location(tree.path.name))

    def commit(self, path, message):
        config = []
        for key, fallback in [("user.name", "Polylogue Runner"), ("user.email", "runner@polylogue.invalid")]:
            if not git(path, "config", "--get", key, check=False).stdout.strip():
                config.extend(["-c", f"{key}={fallback}"])
        git(path, *config, "commit", "-m", message)

    def staged(self, path):
        state = git(path, "diff", "--cached", "--quiet", check=False)
        if state.returncode not in (0, 1):
            raise WorkspaceError("internal", "Cannot read staged changes")
        return bool(state.returncode)

    def handoff_dir(self, tree, handoff):
        """The task's folder inside the checkout. The server names it; accept only the expected one."""
        task = tree.branch.rsplit("/", 1)[1]
        if handoff["dir"] != HANDOFF_ROOT + "/" + task:
            raise WorkspaceError("workspace_invalid", "Unexpected handoff folder")
        # The Runner writes here outside the agent's sandbox. The agent, or a commit on the
        # branch, may have put a link or junction in the way that leads out of the checkout.
        root = os.path.realpath(tree.path)
        for parts in ((HANDOFF_ROOT,), (HANDOFF_ROOT, task)):
            entry = tree.path.joinpath(*parts)
            if not os.path.lexists(entry):
                break
            inside = os.path.normcase(os.path.realpath(entry)) == os.path.normcase(os.path.join(root, *parts))
            if entry.is_symlink() or not entry.is_dir() or not inside:
                raise WorkspaceError("workspace_invalid", "Handoff folder is not a plain directory inside the checkout")
        return tree.path / HANDOFF_ROOT / task

    def handoff_hint(self, tree, handoff):
        """What a continuing agent is told to read first, or "" when no document exists yet."""
        numbers = handoff_numbers(self.handoff_dir(tree, handoff))
        if not numbers:
            return ""
        return (f"开始前请先阅读 `{handoff['dir']}/` 目录下的交接文档，"
                f"最新的一份是 `{handoff['dir']}/{max(numbers):02d}.md`。\n\n")

    def write_handoff(self, tree, handoff, message):
        """Write the next numbered document and commit it apart from the agent's changes (plan D9)."""
        path, clean = tree.path, handoff["clean"]
        folder = self.handoff_dir(tree, handoff)
        number = max(handoff_numbers(folder), default=0) + 1
        names = git(path, "diff", "--no-ext-diff", "--no-renames", "--name-status", "-z", tree.base_sha, "HEAD",
                    "--", ".", f":(exclude,top){HANDOFF_ROOT}").stdout.split("\0")
        labels = dict(A="新增", D="删除")
        files = [f"- `{name}`（{labels.get(kind[:1], '修改')}）" for kind, name in zip(names[0::2], names[1::2])]
        if len(files) > 200:
            files = files[:200] + [f"- 另有 {len(files) - 200} 个文件"]
        prompt = clean(handoff["prompt"]).strip()
        title = next((line.strip() for line in prompt.splitlines() if line.strip()), "")[:60]
        cell = lambda value: " ".join(str(value).split()).replace("|", r"\|")
        agent = handoff["driver"] + (" · " + handoff["model"] if handoff.get("model") else "")
        text = "\n".join([
            f"# 交接 {number:02d} · {title}", "",
            "| 项 | 值 |", "| --- | --- |",
            f"| 任务分支 | `{tree.branch}` |",
            f"| 运行 | `{handoff['run_id']}` |",
            f"| 发起人 | {cell(clean(handoff['author']))} |",
            f"| Agent | {cell(agent)} |",
            f"| 起点提交 | `{tree.base_sha[:12]}` |",
            f"| 时间 | {handoff['at']} |", "",
            "## 任务", "", prompt, "",
            "## 结果", "", clean(message).strip() or "无", "",
            "## 改动的文件", "", *(files or ["无"]), "",
            "## 接手", "", "```bash",
            *pull_commands(tree.remote, tree.branch), "```", ""])
        folder.mkdir(parents=True, exist_ok=True)
        relative = f"{handoff['dir']}/{number:02d}.md"
        # Check again now that the folder exists, and never write through an existing entry.
        with (self.handoff_dir(tree, handoff) / f"{number:02d}.md").open("x", encoding="utf8", newline="\n") as output:
            output.write(text.replace("\r\n", "\n"))
        # Anything the agent itself left under handoff/ belongs to this commit, never to the code commit.
        git(path, "add", "-A", "--", HANDOFF_ROOT)
        self.commit(path, f"polylogue: handoff {tree.branch.rsplit('/', 1)[1]}/{number:02d}")
        return relative

    def finalize(self, tree, message, handoff=None):
        path = tree.path
        if git(path, "symbolic-ref", "-q", "HEAD", check=False).stdout.strip() != "refs/heads/"+tree.branch:
            raise WorkspaceError("internal", "Task checkout changed branch; retaining worktree for inspection")
        if handoff:
            self.handoff_dir(tree, handoff)
            git(path, "add", "-A", "--", ".", f":(exclude,top){HANDOFF_ROOT}")
        else:
            git(path, "add", "-A")
        if self.staged(path):
            self.commit(path, "polylogue: agent run " + path.name)
        written = self.write_handoff(tree, handoff, message) if handoff else None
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
        result = dict(base_sha=tree.base_sha, head_sha=head, work_branch=tree.branch, no_changes=not rows,
                      commits=commits, files_changed=len(rows), additions=adds, deletions=deletes,
                      diff_preview=preview, final_message=message[-30000:])
        if written:
            result["handoff_path"] = written
        return result

    def publish(self, tree, head, pause=time.sleep):
        """Push the task branch and confirm the remote holds `head`. Raises push_failed (plan 5.3)."""
        ref = "refs/heads/" + tree.branch
        for delay in (*PUSH_RETRY_DELAYS, None):
            try:
                # One ref, never forced, no tags: a remote branch that moved on must reject this.
                pushed = git(tree.repo, "push", "--porcelain", tree.remote, f"{ref}:{ref}", check=False, network=True)
            except subprocess.TimeoutExpired:
                detail, transient = "Push timed out", True
            else:
                if not pushed.returncode:
                    break
                refused = "\n".join(line for line in pushed.stdout.splitlines() if line.startswith("!"))
                detail = remote_error(tree.repo, tree.remote, pushed.stderr + "\n" + refused)
                transient = not refused and bool(_TRANSIENT.search(pushed.stderr)) and not _REFUSED.search(pushed.stderr)
            if delay is None or not transient:
                raise WorkspaceError("push_failed", f"Cannot push {tree.branch} to {tree.remote}: {detail}")
            pause(delay)
        try:
            listed = git(tree.repo, "ls-remote", tree.remote, ref, check=False, network=True)
        except subprocess.TimeoutExpired:
            raise WorkspaceError("push_failed", "Pushed, but the remote could not be read back") from None
        seen = listed.stdout.split()[:1]
        if listed.returncode or seen != [head]:
            raise WorkspaceError("push_failed", "Pushed, but the remote branch is not at the pushed commit")

    def remote_status(self, saved):
        """For doctor: (reachable, detail) for a registered workspace, or None without an origin."""
        try:
            repo = repository(saved["path"])
        except WorkspaceError as exc:
            return False, str(exc)
        if origin(repo) is None:
            return None
        try:
            listed = git(repo, "ls-remote", "--heads", "origin", check=False, network=True)
        except subprocess.TimeoutExpired:
            return False, "timed out"
        if listed.returncode:
            return False, remote_error(repo, "origin", listed.stderr)
        return True, f"{len(listed.stdout.splitlines())} branches"
