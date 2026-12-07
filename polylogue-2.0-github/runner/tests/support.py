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
