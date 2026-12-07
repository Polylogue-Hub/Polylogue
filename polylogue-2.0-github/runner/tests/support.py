"""Shared scaffolding: a bare remote with clones in a temporary directory, like testbed/."""
import json
from pathlib import Path

from polylogue_runner.config import Config
from polylogue_runner.workspace import git

FIXTURES = Path(__file__).parent / "fixtures"


def protocol(name):
    return json.loads((FIXTURES / "protocol" / (name + ".json")).read_text(encoding="utf8"))


def commit(repo, name, text, message="change"):
    (repo / name).parent.mkdir(parents=True, exist_ok=True)
    (repo / name).write_text(text, encoding="utf8", newline="\n")
    git(repo, "add", "-A")
    git(repo, "commit", "-m", message)
    return head(repo)


def head(repo, ref="HEAD"):
    return git(repo, "rev-parse", ref).stdout.strip()


def clone(origin, target, member):
    git(origin.parent, "clone", "--quiet", str(origin), str(target))
    git(target, "config", "user.name", member)
    git(target, "config", "user.email", member.lower().replace(" ", "-") + "@testbed.invalid")
    git(target, "config", "core.autocrlf", "false")
    return target


def testbed(root):
    """origin.git (bare), member-a and member-b (clones) with one commit on main."""
    origin = root / "origin.git"
    git(root, "init", "--bare", "-b", "main", str(origin))
    a = clone(origin, root / "member-a", "Member A")
    (a / ".gitattributes").write_text("* text=auto eol=lf\n", encoding="utf8", newline="\n")
    commit(a, "README.md", "# Testbed\n", "Initial project")
    git(a, "push", "--quiet", "-u", "origin", "main")
    b = clone(origin, root / "member-b", "Member B")
    return origin, a, b


def workspace(root, name, repo):
    """A Runner configuration directory with `repo` registered. Returns (config, workspace id)."""
    config = Config(root / name)
    return config, config.add(repo, repo.name, "main")


def link_directory(link, target):
    """A directory link that needs no privilege: a junction on Windows, a symlink elsewhere."""
    import os
    import subprocess
    if os.name == "nt":
        from polylogue_runner.proc import system_executable
        subprocess.run([system_executable("cmd"), "/c", "mklink", "/J", str(link), str(target)],
                       check=True, capture_output=True)
    else:
        os.symlink(target, link, target_is_directory=True)


def run_commands(repo, text):
    """Run the copyable pull commands, one per line, as a member would. Returns the last result."""
    import shlex
    done = None
    for line in text.splitlines():
        words = shlex.split(line)
        assert words[0] == "git", line
        done = git(repo, *words[1:], check=False)
        if done.returncode:
            break
    return done


class FailingDriver:
    """A mock driver that writes one file and then fails, whatever the prompt says.

    A continuing run has a reading hint in front of its prompt, so a "mock:" script in the
    prompt would not be recognised there.
    """
    name = "mock"
    SCRIPT = 'mock:{"steps":[{"write":"partial.txt","content":"half"},{"fail":{"code":"usage_limit","message":"quota"}}]}'

    def __init__(self):
        from polylogue_runner.drivers.mock import MockDriver
        self.inner = MockDriver()

    def probe(self):
        return self.inner.probe()

    def start(self, spec, cwd, sink):
        from dataclasses import replace
        return self.inner.start(replace(spec, prompt=self.SCRIPT), cwd, sink)
