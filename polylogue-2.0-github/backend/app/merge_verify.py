"""Real Git merge verification & atomic publish ("verified commit == merged commit").

Ported and extended from the Polylogue merge verification prototype:
- Detached temporary worktree merge (`git merge --no-ff --no-edit`)
- Isolated test recipe execution (Docker sandbox flags or injectable runner)
- Atomic publish via `git update-ref --stdin` with idempotent receipt refs
- Atomic remote push via `git push origin <candidate>:<target> --force-with-lease=<target>:<base_sha>`
"""

from __future__ import annotations

from contextlib import contextmanager
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
from threading import Lock
from weakref import WeakValueDictionary
from typing import Callable
from uuid import uuid4

from .db import now


class MergeBlocked(Exception):
    def __init__(self, message: str, code: str = "merge_blocked"):
        super().__init__(message)
        self.code = code
        self.message = message


class RecheckRequired(MergeBlocked):
    def __init__(self, message: str = "分支已更新，请用新版本重新验证"):
        super().__init__(message, code="recheck_required")


class PushFailed(MergeBlocked):
    def __init__(self, message: str):
        super().__init__(message, code="push_failed")


Runner = Callable[[Path, str], tuple[bool, str]]

VALID_BRANCH_RE = re.compile(r"^[A-Za-z0-9._/-]{1,160}$")


def normalize_branch_ref(branch: str) -> str:
    branch = (branch or "").strip()
    if branch.startswith("refs/heads/"):
        short = branch[len("refs/heads/"):]
    else:
        short = branch
    if (
        not short
        or not VALID_BRANCH_RE.fullmatch(short)
        or ".." in short
        or short.startswith(".")
        or short.endswith(".")
        or "//" in short
        or any(part.endswith(".lock") for part in short.split("/"))
        or short.startswith("/")
        or short.endswith("/")
        or short.startswith("-")
        or "/." in short
    ):
        raise MergeBlocked(f"分支名无效：{branch}", code="invalid_branch")
    return f"refs/heads/{short}"


def git(directory: Path | str, *args: str, input_bytes: bytes | None = None, check: bool = True, timeout: int = 60):
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith("GIT_")}
    env.update(
        GIT_CONFIG_NOSYSTEM="1",
        GIT_CONFIG_GLOBAL=os.devnull,
        GIT_TERMINAL_PROMPT="0",
        GIT_ALLOW_PROTOCOL="file:http:https:ssh:git",
    )
    result = subprocess.run(
        [
            "git",
            "-C",
            str(directory),
            "-c",
            "user.name=Polylogue Verifier",
            "-c",
            "user.email=verifier@polylogue.local",
            "-c",
            "core.autocrlf=false",
            *args,
        ],
        env=env,
        input=input_bytes,
        capture_output=True,
        timeout=timeout,
    )
    if check and result.returncode:
        err = result.stderr.decode("utf-8", errors="replace").strip()
        raise RuntimeError(err or f"git {' '.join(args)} failed with code {result.returncode}")
    return result


def revision(repo: Path | str, ref: str) -> str:
    return git(repo, "rev-parse", "--verify", ref).stdout.decode("ascii").strip()


def try_revision(repo: Path | str, ref: str) -> str | None:
    res = git(repo, "rev-parse", "--verify", "--quiet", "--end-of-options", ref, check=False)
    if res.returncode != 0:
        return None
    return res.stdout.decode("ascii").strip() or None


@contextmanager
def temp_worktree(repo: Path, revision_or_branch: str, *, detached: bool = True):
    repo = Path(repo).resolve()
    with tempfile.TemporaryDirectory(prefix="polylogue-wt-", dir=repo.parent) as folder:
        tree = Path(folder).resolve() / "checkout"
        flags = ["--detach"] if detached else []
        git(repo, "worktree", "add", "--quiet", *flags, str(tree), revision_or_branch)
        try:
            yield tree
        finally:
            git(repo, "worktree", "remove", "--force", str(tree), check=False)
            shutil.rmtree(tree, ignore_errors=True)


def mirror_repo_path(data_dir: Path, room_id: str) -> Path:
    safe_id = re.sub(r"[^A-Za-z0-9_.-]", "_", room_id)
    return Path(data_dir).resolve() / "repos" / f"{safe_id}.git"


def ensure_mirror_repo(data_dir: Path, room_id: str, remote_url: str) -> Path:
    """Create or fetch a server-side mirror repository at `<data>/repos/<room>.git`."""
    dest = mirror_repo_path(data_dir, room_id)
    dest.parent.mkdir(parents=True, exist_ok=True)
    if not dest.exists():
        # Clone bare mirror from origin, then unset remote.origin.mirror so targeted
        # atomic refspec pushes (`git push origin <sha>:<ref> --force-with-lease=...`) succeed.
        git(dest.parent, "clone", "--mirror", "--quiet", "--", remote_url, str(dest))
        git(dest, "config", "--unset", "remote.origin.mirror", check=False)
    else:
        current_url = git(dest, "remote", "get-url", "origin", check=False).stdout.decode("utf-8", errors="replace").strip()
        if current_url != remote_url:
            git(dest, "remote", "set-url", "origin", remote_url)
        fetch_mirror(dest)
    return dest


def fetch_mirror(repo: Path):
    """Fetch latest refs from origin into the server mirror if an origin remote exists."""
    has_origin = git(repo, "remote", "get-url", "origin", check=False).returncode == 0
    if has_origin:
        # Mirror clone maps refs/*:refs/*; update refs/heads/* without clobbering refs/polylogue/*
        git(repo, "fetch", "--prune", "--quiet", "origin", "+refs/heads/*:refs/heads/*", timeout=60)


def docker_sandbox_args(
    tree: Path,
    command: str,
    *,
    image: str = "roundtable-sandbox",
    memory: str = "512m",
    cpus: str = "1",
    pids_limit: str = "128",
) -> list[str]:
    """Build hardened Docker command reusing sandbox.py's isolation flags."""
    return [
        "docker", "run", "--rm",
        "--network", "none",
        "--read-only",
        "--tmpfs", "/tmp:rw,nosuid,nodev,size=256m,mode=1777",
        "--tmpfs", "/work:rw,nosuid,nodev,size=256m,uid=10001,gid=10001",
        "--user", "10001:10001",
        "--cap-drop", "ALL",
        "--security-opt", "no-new-privileges",
        "--memory", memory,
        "--memory-swap", memory,
        "--cpus", cpus,
        "--pids-limit", pids_limit,
        "--log-driver", "none",
        "--pull", "never",
        "-v", f"{Path(tree).resolve()}:/src:ro",
        "-w", "/work",
        image,
        "sh", "-lc", f"cp -a /src/. /work/ && {command}",
    ]


def docker_recipe_runner(
    image: str = "roundtable-sandbox",
    memory: str = "512m",
    timeout: int = 120,
) -> Runner:
    def _run(tree: Path, command: str) -> tuple[bool, str]:
        args = docker_sandbox_args(tree, command, image=image, memory=memory)
        name = "polylogue-test-" + uuid4().hex
        args[3:3] = ["--name", name]
        try:
            proc = subprocess.run(args, capture_output=True, timeout=timeout)
        except FileNotFoundError:
            return False, "测试运行失败：未找到 Docker 运行环境"
        except subprocess.TimeoutExpired:
            subprocess.run(["docker", "rm", "-f", name], capture_output=True, timeout=15)
            return False, f"测试配方执行超时（>{timeout}s）"
        out = (proc.stdout + proc.stderr).decode("utf-8", errors="replace").strip()
        return proc.returncode == 0, out[:8000]

    return _run


def verify_candidate(
    repo: Path,
    db,
    *,
    session_id: str,
    target_branch: str = "main",
    source_branch: str = "task/demo",
    worktree_id: str | None = None,
    test_command: str | None = None,
    recipe_name: str | None = None,
    runner: Runner | None = None,
    created_by: str = "system",
    fetch: bool = False,
) -> dict:
    """Merge `source_branch` into `target_branch` inside a temp worktree, run recipe, record `test_runs`."""
    repo = Path(repo).resolve()
    target_ref = normalize_branch_ref(target_branch)
    source_ref = normalize_branch_ref(source_branch)
    if fetch:
        fetch_mirror(repo)

    base = try_revision(repo, target_ref)
    head = try_revision(repo, source_ref)
    if not base:
        raise MergeBlocked(f"目标分支不存在：{target_ref}", code="branch_not_found")
    if not head:
        raise MergeBlocked(f"源分支不存在：{source_ref}", code="branch_not_found")

    run_id = uuid4().hex
    candidate = None
    cmd = (test_command or "").strip()
    tested_without_suite = not bool(cmd)
    recipe = recipe_name or (f"cmd:{cmd}" if cmd else "merge-only")

    with temp_worktree(repo, base, detached=True) as tree:
        merge = git(tree, "merge", "--no-ff", "--no-edit", head, check=False)
        if merge.returncode != 0:
            conflicts_raw = git(tree, "diff", "--name-only", "--diff-filter=U", check=False).stdout
            conflicts = conflicts_raw.decode("utf-8", errors="replace").strip()
            if not conflicts:
                err = merge.stderr.decode("utf-8", errors="replace").strip()
                raise RuntimeError(err or "git merge failed unexpectedly")
            verdict = "conflict"
            detail = conflicts
        else:
            candidate = revision(tree, "HEAD")
            if tested_without_suite:
                verdict = "passed"
                detail = "合并成功（未跑测试：未配置测试配方）"
            else:
                exec_fn = runner or docker_recipe_runner()
                try:
                    passed, output = exec_fn(tree, cmd)
                    verdict = "passed" if passed else "failed"
                    detail = output or ("测试通过" if passed else "测试失败")
                except Exception as exc:
                    verdict = "failed"
                    detail = f"测试执行异常：{exc}"
            # Anchor candidate commit so it remains reachable while awaiting approval.
            git(repo, "update-ref", f"refs/polylogue/checks/{run_id}", candidate)

    run = dict(
        id=run_id,
        session_id=session_id,
        worktree_id=worktree_id,
        target_ref=target_ref,
        source_ref=source_ref,
        base_sha=base,
        head_sha=head,
        candidate_sha=candidate,
        recipe=recipe,
        verdict=verdict,
        detail=detail,
        tested_without_suite=tested_without_suite,
        created_by=created_by,
        created_at=now().isoformat(),
    )
    with db.transaction():
        db.put_test_run(run)
    return run


def run_is_fresh(repo: Path, run: dict) -> bool:
    """Check whether base_sha and head_sha still match the repository refs."""
    if not run or not run.get("candidate_sha"):
        return False
    cur_base = try_revision(repo, run["target_ref"])
    cur_head = try_revision(repo, run["source_ref"])
    cur_check = try_revision(repo, f"refs/polylogue/checks/{run['id']}")
    return (
        cur_base == run["base_sha"]
        and cur_head == run["head_sha"]
        and cur_check == run["candidate_sha"]
    )


_publish_locks = WeakValueDictionary()
_publish_locks_guard = Lock()


def publish_verified(repo: Path, db, run_id: str, *, expected_recipe: str | None = None,
                     push_remote: bool = False) -> str:
    repo = Path(repo).resolve()
    with _publish_locks_guard:
        lock = _publish_locks.get(repo)
        if lock is None:
            lock = Lock()
            _publish_locks[repo] = lock
    with lock:
        return _publish_verified(repo, db, run_id, expected_recipe=expected_recipe, push_remote=push_remote)


def _publish_verified(
    repo: Path,
    db,
    run_id: str,
    *,
    expected_recipe: str | None = None,
    push_remote: bool = False,
) -> str:
    """Atomically advance `target_ref` to the exact verified candidate commit.

    Returns `"merged"` or `"already_merged"`.
    Raises `RecheckRequired` if either target or source branch changed since verification,
    `PushFailed` if remote push fails (leaving local mirror untouched),
    or `MergeBlocked` if no passed run exists.
    """
    repo = Path(repo).resolve()
    run = db.get_test_run(run_id)
    if run is None or run["verdict"] != "passed" or not run.get("candidate_sha"):
        raise MergeBlocked("缺少通过验证的测试记录")
    if expected_recipe is not None and run["recipe"] != expected_recipe:
        raise MergeBlocked("测试记录的配方与当前房间要求不一致")

    candidate = run["candidate_sha"]
    target_ref = run["target_ref"]
    source_ref = run["source_ref"]
    receipt = f"refs/polylogue/merged/{run_id}"

    # Fast-path idempotency check: if receipt already points to candidate, return already_merged.
    prior = try_revision(repo, receipt)
    if prior == candidate:
        return "already_merged"

    # Pre-check refs before attempting optional remote push.
    for ref, expected in ((target_ref, run["base_sha"]), (source_ref, run["head_sha"])):
        if try_revision(repo, ref) != expected:
            if try_revision(repo, receipt) == candidate:
                return "already_merged"
            raise RecheckRequired("分支已更新，请用新版本重新验证")
    if try_revision(repo, f"refs/polylogue/checks/{run_id}") != candidate:
        raise MergeBlocked("验证候选提交引用已失效，请重新验证")

    # If pushing to remote origin, push atomically with --force-with-lease BEFORE advancing local ref.
    if push_remote:
        has_origin = git(repo, "remote", "get-url", "origin", check=False).returncode == 0
        if not has_origin:
            raise PushFailed("未配置远端 origin，无法推送")
        push = git(
            repo,
            "push",
            "origin",
            f"{candidate}:{target_ref}",
            f"--force-with-lease={target_ref}:{run['base_sha']}",
            check=False,
            timeout=60,
        )
        if push.returncode != 0:
            if try_revision(repo, receipt) == candidate:
                return "already_merged"
            err = push.stderr.decode("utf-8", errors="replace").strip()
            low = err.lower()
            if "stale info" in low or "fetch first" in low or "non-fast-forward" in low:
                raise RecheckRequired("远端分支已更新，请重新同步并验证")
            raise PushFailed(f"推送远端失败（请检查推送凭据或权限）：{err or '未知错误'}")

    # Atomic local ref update + receipt creation.
    # Note: a mirror clone's fetch refspec (`+refs/*:refs/*`) may cause `git push`
    # above to auto-update local `target_ref` to `candidate` upon remote success.
    if push_remote and try_revision(repo, target_ref) == candidate:
        transaction = (
            f"verify refs/polylogue/checks/{run_id} {candidate}\n"
            f"verify {source_ref} {run['head_sha']}\n"
            f"verify {target_ref} {candidate}\n"
            f"create {receipt} {candidate}\n"
        )
    else:
        transaction = (
            f"verify refs/polylogue/checks/{run_id} {candidate}\n"
            f"verify {source_ref} {run['head_sha']}\n"
            f"update {target_ref} {candidate} {run['base_sha']}\n"
            f"create {receipt} {candidate}\n"
        )
    result = git(repo, "update-ref", "--stdin", input_bytes=transaction.encode("ascii"), check=False)
    if result.returncode == 0:
        return "merged"

    # Handle race where another request completed the same run_id concurrently.
    if try_revision(repo, receipt) == candidate:
        return "already_merged"
    for ref, expected in ((target_ref, run["base_sha"]), (source_ref, run["head_sha"])):
        if try_revision(repo, ref) != expected:
            if try_revision(repo, receipt) == candidate:
                return "already_merged"
            raise RecheckRequired("分支已更新，请用新版本重新验证")
    err = result.stderr.decode("utf-8", errors="replace").strip()
    raise MergeBlocked(err or "原子更新引用失败")


def changed_files_between(repo: Path, old_sha: str, new_sha: str) -> list[str]:
    """Return list of file paths modified between `old_sha` and `new_sha`."""
    res = git(repo, "diff", "--no-renames", "--name-only", "-z", "--end-of-options", f"{old_sha}..{new_sha}", "--", check=False)
    if res.returncode != 0:
        return []
    return [path for path in res.stdout.decode("utf-8", errors="replace").split("\0") if path]
