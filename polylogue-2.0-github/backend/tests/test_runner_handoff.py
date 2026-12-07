"""Two members, two Runners, one shared remote: A runs, B continues, A continues again.

Room HTTP API -> real supervisors -> mock driver -> real git over a bare repository
and two clones in a temporary directory. Covers acceptance B2 to B7 of the phase 2 plan.
"""
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from unittest import mock

from test_workbench import WorkbenchTestCase

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "runner"))
from polylogue_runner.client import Client, RemoteError
from polylogue_runner.config import Config
from polylogue_runner.drivers.mock import MockDriver
from polylogue_runner.supervisor import Supervisor
from polylogue_runner.workspace import git
from tests import support
from tests.support import FailingDriver, commit, head, run_commands


def refs(repo):
    listed = git(repo, "for-each-ref", "--format=%(objectname) %(refname)").stdout.splitlines()
    return dict(reversed(line.split()) for line in listed)


class Member:
    def __init__(self, case, user, repo, home):
        self.user, self.repo = user, repo
        device = case.ok("POST", "/api/runners", user, json={"name": home.name})
        self.token = device["token"]
        config = Config(home)
        config.data.update(token=self.token, server="https://testserver")
        self.spec = dict(workspace_id=config.add(repo, repo.name, "main"), runner_id=device["runner"]["id"], driver="mock")
        self.supervisor = Supervisor(config, Client(config.data, case.transport), [MockDriver()], interval=0.05)
        self.supervisor.hello()

    def checkout(self):
        return [git(self.repo, *args).stdout for args in (("rev-parse", "HEAD"), ("status", "--porcelain"),
                                                          ("rev-parse", "refs/heads/main"))]


class HandoffLoopTests(WorkbenchTestCase):
    def setUp(self):
        super().setUp()
        self.root = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.origin, repo_a, repo_b = support.testbed(self.root)
        self.room_path, _ = self.room([self.agent(self.owner)], guests=(self.alice, self.bob))
        self.ok("POST", self.room_path + "/start", self.owner)
        self.url = self.room_path + "/agent-runs"
        self.a = Member(self, self.alice, repo_a, self.root / "runner-a")
        self.b = Member(self, self.bob, repo_b, self.root / "runner-b")

    def transport(self, path, payload, headers):
        res = self.client.post(path, json=payload, headers=headers)
        if not res.is_success:
            err = res.json()["error"]
            raise RemoteError(res.status_code, err["code"], err.get("detail"))
        return res.json()

    def run_as(self, member, prompt, **fields):
        created = self.ok("POST", self.url, member.user, json=dict(member.spec, prompt=prompt) | fields)
        member.supervisor.run(once=True)
        return self.ok("GET", self.url + "/" + created["id"], member.user)

    def show(self, path, ref):
        return git(self.origin, "show", f"{ref}:{path}").stdout

    def changed(self, commit_id):
        return git(self.origin, "show", "--no-renames", "--name-only", "--format=", commit_id).stdout.split()

    def test_a_runs_b_continues_a_continues_again(self):
        # B2: the remote main moves on; A's local main is stale and must not be the base.
        stale = head(self.a.repo, "refs/heads/main")
        newest = commit(self.b.repo, "CHANGES.md", "- change\n", "Member B: change")
        git(self.b.repo, "push", "--quiet", "origin", "main")
        before_refs, before_a = refs(self.origin), self.a.checkout()

        first = self.run_as(self.a, 'mock:{"steps":[{"write":"notes/a.txt","content":"from a\\n"},{"message":"A is done"}]}')
        self.assertEqual(first["status"], "succeeded", first)
        result, branch, task = first["result"], first["work_branch"], first["id"][-8:]
        self.assertEqual(result["base_sha"], newest)
        self.assertNotEqual(newest, stale)
        self.assertEqual(head(self.a.repo, "refs/heads/main"), stale)

        # B3: exactly one new ref on the remote, at head_sha; A's own checkout untouched.
        ref = "refs/heads/" + branch
        self.assertEqual(refs(self.origin), before_refs | {ref: result["head_sha"]})
        self.assertEqual(self.a.checkout(), before_a)
        self.assertEqual((result["pushed"], result["remote"]), (True, "origin"))

        # B4: the handoff document, in its own commit, and the pull command for the next member.
        folder = "handoff/" + task
        self.assertEqual(result["handoff_path"], folder + "/01.md")
        document = self.show(folder + "/01.md", branch)
        self.assertTrue(document.startswith("# 交接 01 · mock:"))
        for expected in (f"| 任务分支 | `{branch}` |", f"| 运行 | `{first['id']}` |", f"| 发起人 | {first['created_by_name']} |",
                         "| Agent | mock |", f"| 起点提交 | `{newest[:12]}` |", "## 结果\n\nA is done\n",
                         "- `notes/a.txt`（新增）",
                         f"git fetch origin {branch}\ngit switch {branch}\ngit merge --ff-only FETCH_HEAD\n"):
            self.assertIn(expected, document)
        for secret in (self.root.name, "runner-a", "member-a", self.a.token, self.a.token.split(".")[1], str(Path.home())):
            self.assertNotIn(secret.lower(), document.lower())
        self.assertNotIn("\r", document)
        self.assertEqual(self.changed(result["head_sha"]), [folder + "/01.md"])
        self.assertEqual(self.changed(result["head_sha"] + "~1"), ["notes/a.txt"])
        self.assertEqual(result["commits"], 2)
        self.assertEqual(first["handoff"], dict(path=folder + "/01.md", compare_url=None,
                                                pull_command=f"git fetch origin {branch}\ngit switch {branch}\n"
                                                             "git merge --ff-only FETCH_HEAD"))
        self.assertEqual((first["task_id"], first["continue_from"]), (first["id"], None))

        # B5: B never had the branch; it starts from A's commit, is told to read 01, and pushes 02.
        self.assertFalse(git(self.b.repo, "branch", "--list", "--all", "*arun*").stdout.strip())
        before_b = self.b.checkout()
        second = self.run_as(self.b, "continue the work", continue_from=first["id"], base_ref="ignored")
        self.assertEqual(second["status"], "succeeded", second)
        self.assertEqual((second["work_branch"], second["task_id"], second["continue_from"]), (branch, first["id"], first["id"]))
        self.assertEqual(second["result"]["base_sha"], result["head_sha"])
        self.assertIn(f"`{folder}/01.md`", second["result"]["final_message"])
        self.assertTrue(second["result"]["final_message"].endswith("continue the work"))
        self.assertEqual(refs(self.origin), before_refs | {ref: second["result"]["head_sha"]})
        git(self.origin, "merge-base", "--is-ancestor", result["head_sha"], second["result"]["head_sha"])
        self.assertEqual(second["result"]["handoff_path"], folder + "/02.md")
        self.assertEqual(self.show("notes/a.txt", branch), "from a\n")
        two = self.show(folder + "/02.md", branch)
        self.assertIn("## 任务\n\ncontinue the work\n", two)
        self.assertIn(f"| 发起人 | {second['created_by_name']} |", two)
        self.assertIn(f"| 起点提交 | `{result['head_sha'][:12]}` |", two)
        self.assertEqual(self.show(folder + "/01.md", branch), document)
        self.assertEqual(self.b.checkout(), before_b)

        # B6: back on A's machine the old local branch is moved to the remote tip; 03 follows.
        self.assertEqual(head(self.a.repo, branch), result["head_sha"])
        third = self.run_as(self.a, "finish it", continue_from=second["id"])
        self.assertEqual(third["status"], "succeeded", third)
        self.assertEqual(third["result"]["base_sha"], second["result"]["head_sha"])
        self.assertEqual(third["result"]["handoff_path"], folder + "/03.md")
        self.assertIn(f"`{folder}/02.md`", third["result"]["final_message"])
        self.assertEqual(refs(self.origin), before_refs | {ref: third["result"]["head_sha"]})
        self.assertEqual(head(self.a.repo, branch), third["result"]["head_sha"])
        self.assertEqual(self.a.checkout(), before_a)
        listed = git(self.origin, "ls-tree", "--name-only", branch, folder + "/").stdout.split()
        self.assertEqual(listed, [folder + "/01.md", folder + "/02.md", folder + "/03.md"])
        handoffs = git(self.origin, "log", "--format=%s", f"{newest}..{branch}", "--", "handoff").stdout.split("\n")
        self.assertEqual([line for line in handoffs if line],
                         [f"polylogue: handoff {task}/{number}" for number in ("03", "02", "01")])
        self.assertEqual([run["task_id"] for run in self.ok("GET", self.url, self.owner)], [first["id"]] * 3)
        for run_id in (first["id"], second["id"], third["id"]):
            events = self.ok("GET", f"{self.url}/{run_id}/events", self.owner)["events"]
            self.assertEqual([e["seq"] for e in events], list(range(1, len(events) + 1)))
            self.assertNotIn(self.root.name.lower(), str(events).lower())

    def test_push_does_not_overwrite_a_remote_branch_that_moved_on(self):
        # B7: someone else pushes the same branch while A's run is finishing.
        publish = self.a.supervisor.workspace.publish
        theirs = {}

        def raced(tree, sha, **options):
            git(self.b.repo, "checkout", "--quiet", "-b", tree.branch, "origin/main")
            theirs["sha"] = commit(self.b.repo, "theirs.txt", "theirs\n", "pushed first")
            git(self.b.repo, "push", "--quiet", "origin", tree.branch)
            return publish(tree, sha, **options)

        with mock.patch.object(self.a.supervisor.workspace, "publish", raced):
            run = self.run_as(self.a, "my work")
        self.assertEqual((run["status"], run["error"]["code"]), ("failed", "push_failed"), run)
        self.assertIn("rejected", run["error"]["message"])
        self.assertNotIn(self.root.name.lower(), str(run).lower())
        self.assertEqual(refs(self.origin)["refs/heads/" + run["work_branch"]], theirs["sha"])
        self.assertEqual(run["result"]["pushed"], False)
        self.assertEqual(head(self.a.repo, run["work_branch"]), run["result"]["head_sha"])
        self.assertEqual(git(self.a.repo, "show", run["work_branch"] + ":POLYLOGUE_MOCK.md").stdout, "my work")
        self.assertIsNone(run["handoff"])
        refused = self.request("POST", self.url, self.b.user, json=dict(self.b.spec, prompt="x", continue_from=run["id"]))
        self.assertEqual(refused.json()["error"]["code"], "continue_unavailable")

    def test_continuing_keeps_unpushed_local_commits_on_another_branch(self):
        # B7 as revised after review: local commits that never reached the remote are not lost
        # and no longer block this machine from continuing the task.
        first = self.run_as(self.a, "first")
        branch = first["work_branch"]
        second = self.run_as(self.b, "second", continue_from=first["id"])
        self.assertEqual(second["status"], "succeeded", second)
        git(self.a.repo, "checkout", "--quiet", branch)
        unpushed = commit(self.a.repo, "local.txt", "only on A\n", "not pushed")
        git(self.a.repo, "checkout", "--quiet", "main")
        third = self.run_as(self.a, "third", continue_from=second["id"])
        self.assertEqual(third["status"], "succeeded", third)
        self.assertEqual(third["result"]["base_sha"], second["result"]["head_sha"])
        self.assertEqual(refs(self.origin)["refs/heads/" + branch], third["result"]["head_sha"])
        kept = git(self.a.repo, "branch", "--list", "--format=%(refname:short)", branch + "-local-*").stdout.split()
        self.assertEqual([head(self.a.repo, name) for name in kept], [unpushed])
        self.assertNotIn(kept[0], refs(self.origin))
        warnings = [e["message"] for e in self.ok("GET", f"{self.url}/{third['id']}/events", self.owner)["events"]
                    if e["type"] == "warning"]
        self.assertEqual(len(warnings), 1)
        self.assertIn(kept[0], warnings[0])
        self.assertNotIn("local.txt", git(self.origin, "ls-tree", "-r", "--name-only", branch).stdout)

    def test_failed_continuation_can_be_retried_on_the_same_machine(self):
        first = self.run_as(self.a, "first")
        with mock.patch.dict(self.b.supervisor.drivers, {"mock": FailingDriver()}):
            failed = self.run_as(self.b, "second", continue_from=first["id"])
        self.assertEqual((failed["status"], failed["error"]["code"]), ("failed", "usage_limit"), failed)
        self.assertEqual(refs(self.origin)["refs/heads/" + first["work_branch"]], first["result"]["head_sha"])
        again = self.run_as(self.b, "second try", continue_from=first["id"])
        self.assertEqual(again["status"], "succeeded", again)
        self.assertEqual(again["result"]["base_sha"], first["result"]["head_sha"])
        self.assertEqual(again["result"]["handoff_path"], f"handoff/{first['id'][-8:]}/02.md")
        kept = git(self.b.repo, "branch", "--list", "--format=%(refname:short)", first["work_branch"] + "-local-*").stdout.split()
        self.assertEqual([head(self.b.repo, name) for name in kept], [failed["result"]["head_sha"]])

    def test_pull_commands_work_as_shown_and_never_discard_local_commits(self):
        first = self.run_as(self.a, "first")
        branch, commands = first["work_branch"], first["handoff"]["pull_command"]
        self.assertEqual(len(commands.splitlines()), 3)
        self.assertNotIn("&&", commands)
        # A clone that never had the branch.
        fresh = support.clone(self.origin, self.root / "member-c", "Member C")
        self.assertEqual(run_commands(fresh, commands).returncode, 0)
        self.assertEqual((head(fresh), git(fresh, "symbolic-ref", "--short", "HEAD").stdout.strip()),
                         (first["result"]["head_sha"], branch))
        # A clone with an older copy of the branch: it moves forward.
        second = self.run_as(self.b, "second", continue_from=first["id"])
        self.assertEqual(second["handoff"]["pull_command"], commands)
        git(fresh, "switch", "--quiet", "main")
        self.assertEqual(run_commands(fresh, commands).returncode, 0)
        self.assertEqual(head(fresh), second["result"]["head_sha"])
        self.assertEqual(run_commands(self.a.repo, commands).returncode, 0)
        self.assertEqual(head(self.a.repo), second["result"]["head_sha"])
        git(self.a.repo, "switch", "--quiet", "main")
        # A clone with its own commits on the branch: the last command stops and keeps them.
        mine = commit(fresh, "mine.txt", "mine\n", "local work")
        third = self.run_as(self.a, "third", continue_from=second["id"])
        self.assertEqual(third["status"], "succeeded", third)
        stopped = run_commands(fresh, commands)
        self.assertNotEqual(stopped.returncode, 0)
        self.assertEqual(head(fresh), mine)
        self.assertEqual(git(fresh, "status", "--porcelain").stdout.strip(), "")
