"""The handoff document a Runner leaves on the task branch (plan 5.2)."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from polylogue_runner.protocol import Buffer
from polylogue_runner.workspace import Workspaces, WorkspaceError, git
from tests.support import head, link_directory, testbed, workspace

BRANCH = "polylogue/arun/11111111"
FOLDER = "handoff/11111111"
TOKEN = "rn_0123.secret-value"

EXPECTED = """# 交接 01 · 在 README 末尾追加一行说明

| 项 | 值 |
| --- | --- |
| 任务分支 | `polylogue/arun/11111111` |
| 运行 | `arun_11111111111111111111111111111111` |
| 发起人 | 张三 |
| Agent | codex · gpt-5.6-luna |
| 起点提交 | `{base}` |
| 时间 | 2026-12-07T10:00:00+00:00 |

## 任务

在 README 末尾追加一行说明

## 结果

已追加。

## 改动的文件

- `README.md`（修改）
- `docs/new file.md`（新增）
- `old.txt`（删除）

## 接手

```bash
git fetch origin polylogue/arun/11111111
git switch polylogue/arun/11111111
git merge --ff-only FETCH_HEAD
```
"""


class HandoffTests(TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.origin, self.a, self.b = testbed(self.root)
        (self.a / "old.txt").write_text("old\n", encoding="utf8", newline="\n")
        git(self.a, "add", "-A")
        git(self.a, "commit", "-m", "add old")
        git(self.a, "push", "--quiet", "origin", "main")
        self.config, ws = workspace(self.root, "runner-a", self.a)
        self.ws = Workspaces(self.config)
        self.spec = dict(workspace_id=ws, id="arun_" + "1" * 32, base_ref="main", work_branch=BRANCH,
                         publish=dict(remote="origin"))

    def note(self, tree, **changes):
        return dict(dict(dir=FOLDER, author="张三", run_id=self.spec["id"], prompt="在 README 末尾追加一行说明",
                         driver="codex", model="gpt-5.6-luna", clean=Buffer(TOKEN, tree.path).clean,
                         at="2026-12-07T10:00:00+00:00"), **changes)

    def files(self, commit):
        return git(self.a, "show", "--no-renames", "--name-only", "--format=", commit).stdout.split()

    def subject(self, commit):
        return git(self.a, "log", "-1", "--format=%s", commit).stdout.strip()

    def document(self, name="01.md", ref=BRANCH):
        blob = git(self.a, "cat-file", "-p", f"{ref}:{FOLDER}/{name}", output=None)
        return blob.stdout

    def test_document_follows_the_template_in_its_own_commit(self):
        tree = self.ws.prepare(self.spec)
        (tree.path / "README.md").write_text("# Testbed\nmore\n", encoding="utf8", newline="\n")
        (tree.path / "docs").mkdir()
        (tree.path / "docs" / "new file.md").write_text("new\n", encoding="utf8", newline="\n")
        (tree.path / "old.txt").unlink()
        result = self.ws.finalize(tree, "已追加。", self.note(tree))
        self.assertEqual(result["handoff_path"], FOLDER + "/01.md")
        self.assertEqual((result["commits"], result["files_changed"], result["no_changes"]), (2, 4, False))
        self.assertEqual(result["head_sha"], head(self.a, BRANCH))
        self.assertEqual(self.document(), EXPECTED.format(base=tree.base_sha[:12]))
        # Separate commits (plan D9): the log can be dropped from history without touching code.
        self.assertEqual(self.subject(BRANCH), "polylogue: handoff 11111111/01")
        self.assertEqual(self.files(BRANCH), [FOLDER + "/01.md"])
        self.assertEqual(self.subject(BRANCH + "~1"), "polylogue: agent run " + self.spec["id"])
        self.assertFalse([name for name in self.files(BRANCH + "~1") if name.startswith("handoff/")])
        self.assertEqual(head(self.a, BRANCH + "~2"), tree.base_sha)
        raw = git(self.a, "rev-parse", f"{BRANCH}:{FOLDER}/01.md").stdout.strip()
        size = int(git(self.a, "cat-file", "-s", raw).stdout)
        self.assertEqual(size, len(EXPECTED.format(base=tree.base_sha[:12]).encode("utf8")))  # LF only, UTF-8
        self.assertFalse(tree.path.exists())

    def test_run_without_code_changes_still_hands_over(self):
        tree = self.ws.prepare(self.spec)
        result = self.ws.finalize(tree, "", self.note(tree, model=None))
        self.assertEqual((result["commits"], result["no_changes"], result["files_changed"]), (1, False, 1))
        text = self.document()
        self.assertIn("| Agent | codex |\n", text)
        self.assertIn("## 结果\n\n无\n\n## 改动的文件\n\n无\n", text)
        self.assertEqual(head(self.a, BRANCH + "~1"), tree.base_sha)

    def test_agent_edits_under_handoff_stay_out_of_the_code_commit(self):
        tree = self.ws.prepare(self.spec)
        (tree.path / "calc.py").write_text("x = 1\n", encoding="utf8", newline="\n")
        (tree.path / "handoff" / "11111111").mkdir(parents=True)
        (tree.path / "handoff" / "11111111" / "notes.txt").write_text("agent notes\n", encoding="utf8")
        (tree.path / "handoff" / "elsewhere.md").write_text("stray\n", encoding="utf8")
        self.ws.finalize(tree, "ok", self.note(tree))
        self.assertEqual(self.files(BRANCH + "~1"), ["calc.py"])
        self.assertEqual(sorted(self.files(BRANCH)),
                         [FOLDER + "/01.md", FOLDER + "/notes.txt", "handoff/elsewhere.md"])
        self.assertIn("- `calc.py`（新增）\n\n## 接手", self.document())

    def test_numbers_continue_from_the_highest_existing_document(self):
        tree = self.ws.prepare(self.spec)
        self.assertEqual(self.ws.handoff_hint(tree, dict(dir=FOLDER)), "")
        folder = tree.path / "handoff" / "11111111"
        folder.mkdir(parents=True)
        for name in ("01.md", "02.md", "09.md", "draft.md", "3.md"):
            (folder / name).write_text("earlier\n", encoding="utf8")
        hint = self.ws.handoff_hint(tree, dict(dir=FOLDER))
        self.assertIn(f"`{FOLDER}/`", hint)
        self.assertIn(f"`{FOLDER}/09.md`", hint)
        self.assertTrue(hint.endswith("\n\n"))
        result = self.ws.finalize(tree, "ok", self.note(tree))
        self.assertEqual(result["handoff_path"], FOLDER + "/10.md")
        self.assertTrue(self.document("10.md").startswith("# 交接 10 · "))

    def test_second_run_on_the_branch_writes_the_next_number(self):
        tree = self.ws.prepare(self.spec)
        first = self.ws.finalize(tree, "first", self.note(tree))
        git(self.a, "push", "--quiet", "origin", BRANCH)
        again = dict(self.spec, id="arun_" + "2" * 32, publish=dict(remote="origin", **{"continue": True}))
        tree = self.ws.prepare(again)
        self.assertEqual(tree.base_sha, first["head_sha"])
        self.assertIn(f"`{FOLDER}/01.md`", self.ws.handoff_hint(tree, dict(dir=FOLDER)))
        second = self.ws.finalize(tree, "second", self.note(tree, run_id=again["id"]))
        self.assertEqual(second["handoff_path"], FOLDER + "/02.md")
        self.assertEqual((second["commits"], second["files_changed"]), (1, 1))
        text = self.document("02.md")
        self.assertIn(f"| 起点提交 | `{first['head_sha'][:12]}` |", text)
        self.assertIn("| 运行 | `arun_" + "2" * 32 + "` |", text)
        self.assertEqual(self.document("01.md"), self.document("01.md", first["head_sha"]))

    def test_document_is_cleaned_and_keeps_the_table_intact(self):
        tree = self.ws.prepare(self.spec)
        home = Path.home()
        prompt = ("\n\n  " + "长" * 80 + "\n" + f"see {tree.path}\\README.md and {tree.path.as_posix()}/x, "
                  f"home {home}, token {TOKEN}")
        message = f"wrote {str(tree.path).replace(chr(92), chr(92) * 2)}\\\\out.txt with {TOKEN}"
        self.ws.finalize(tree, message, self.note(tree, prompt=prompt, author="A|B\nC"))
        text = self.document()
        self.assertEqual(text.splitlines()[0], "# 交接 01 · " + "长" * 60)
        self.assertIn("| 发起人 | A\\|B C |\n", text)
        self.assertIn("see .\\README.md and ./x, home ~, token [redacted]", text)
        self.assertIn("wrote .\\\\out.txt with [redacted]", text)
        for secret in (TOKEN, str(tree.path), tree.path.as_posix(), str(home), self.root.name, "runner-a"):
            self.assertNotIn(secret.lower(), text.lower())

    def test_only_the_tasks_own_folder_is_accepted(self):
        for folder in ("handoff/22222222", "handoff", "handoff/11111111/..", "../handoff/11111111", ".git/hooks", ""):
            with self.subTest(folder=folder):
                tree = self.ws.prepare(self.spec)
                with self.assertRaises(WorkspaceError) as caught:
                    self.ws.finalize(tree, "ok", self.note(tree, dir=folder))
                self.assertEqual(caught.exception.code, "workspace_invalid")
                self.assertEqual(head(self.a, BRANCH), tree.base_sha)
                self.ws.discard(tree)
                git(self.a, "branch", "-D", BRANCH)

    def test_handoff_folder_that_leads_out_of_the_checkout_is_refused(self):
        # The Runner writes the document outside the agent's sandbox, so a link or junction
        # planted by the agent must not redirect that write.
        outside = self.root / "outside"
        outside.mkdir()

        def junction_at_task(tree):
            (tree.path / "handoff").mkdir()
            link_directory(tree.path / "handoff" / "11111111", outside)

        def junction_at_root(tree):
            (outside / "11111111").mkdir(exist_ok=True)
            link_directory(tree.path / "handoff", outside)

        def junction_inside(tree):
            (tree.path / "elsewhere").mkdir()
            (tree.path / "handoff").mkdir()
            link_directory(tree.path / "handoff" / "11111111", tree.path / "elsewhere")

        def plain_file(tree):
            (tree.path / "handoff").write_text("not a folder", encoding="utf8")

        for plant in (junction_at_task, junction_at_root, junction_inside, plain_file):
            with self.subTest(plant.__name__):
                tree = self.ws.prepare(self.spec)
                (tree.path / "code.txt").write_text("work\n", encoding="utf8")
                plant(tree)
                with self.assertRaises(WorkspaceError) as caught:
                    self.ws.finalize(tree, "done", self.note(tree))
                self.assertEqual(caught.exception.code, "workspace_invalid")
                self.assertEqual([entry.name for entry in outside.iterdir() if entry.is_file()], [])
                self.assertEqual(list((outside / "11111111").iterdir()) if (outside / "11111111").exists() else [], [])
                self.assertFalse((tree.path / "elsewhere" / "01.md").exists())
                self.assertEqual(head(self.a, BRANCH), tree.base_sha)
                if plant is not plain_file:
                    with self.assertRaises(WorkspaceError):
                        self.ws.handoff_hint(tree, dict(dir=FOLDER))
                self.ws.discard(tree)
                git(self.a, "branch", "-D", BRANCH)
