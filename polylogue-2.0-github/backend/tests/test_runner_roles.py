"""Exercise four role handoffs with two actual Runners and one bare Git remote."""
from pathlib import Path
from tempfile import TemporaryDirectory

from test_runner_handoff import Member, support, git
from test_workbench import WorkbenchTestCase


class RunnerRoleLoopTests(WorkbenchTestCase):
    def test_plan_implement_review_and_rework_on_one_task_branch(self):
        root = Path(self.enterContext(TemporaryDirectory())).resolve()
        origin, repo_a, repo_b = support.testbed(root)
        room, _ = self.room([self.agent(self.owner)], guests=(self.alice, self.bob))
        self.ok("POST", room + "/start", self.owner)

        def transport(path, payload, headers):
            response = self.client.post(path, json=payload, headers=headers)
            response.raise_for_status()
            return response.json()

        self.transport = transport
        a = Member(self, self.alice, repo_a, root / "runner-a")
        b = Member(self, self.bob, repo_b, root / "runner-b")
        executable_role = "Implement the plan. | Preserve existing inputs.\nTest the empty case."
        roles = [(a, "规划", "Plan without editing."), (b, "执行", executable_role),
                 (a, "检测", "Review without editing."), (b, "执行", executable_role)]
        agents = {}
        previous = None
        docs = {}
        for n, ((member, name, role), prompt, files, message) in enumerate(zip(
            roles,
            [
                'mock:{"steps":[{"message":"plan ready"}]}',
                'mock:{"steps":[{"write":"notes.txt","content":"implemented\\n"},{"message":"tested"}]}',
                'mock:{"steps":[{"message":"needs rework"}]}',
                "Apply the review feedback.\nKeep the original API.",
            ],
            [[], ["notes.txt"], [], ["POLYLOGUE_MOCK.md"]],
            ["plan ready", "tested", "needs rework", None],
        ), 1):
            if name not in agents:
                agents[name] = self.ok("POST", room + "/runner-agents", member.user,
                                       json=dict(member.spec, name=name, role=role))
            agent = agents[name]
            started = self.ok("POST", f"{room}/runner-agents/{agent['id']}/runs", member.user,
                              json=dict(prompt=prompt, continue_from=previous and previous["id"]))
            member.supervisor.run(once=True)
            run = self.ok("GET", f"{room}/agent-runs/{started['id']}", member.user)
            self.assertEqual(run["status"], "succeeded", run)
            self.assertEqual((run["agent_id"], run["agent_name"], run["agent_role"]), (agent["id"], name, role))
            self.assertEqual(run["prompt"], prompt)
            result = run["result"]
            ref = "refs/heads/" + run["work_branch"]
            self.assertTrue(result["pushed"])
            self.assertEqual(git(origin, "rev-parse", ref).stdout.strip(), result["head_sha"])
            if previous:
                self.assertEqual(run["work_branch"], previous["work_branch"])
                self.assertEqual(run["task_id"], previous["task_id"])
                self.assertEqual(run["continue_from"], previous["id"])
                self.assertEqual(result["base_sha"], previous["result"]["head_sha"])
            else:
                self.assertEqual(run["task_id"], run["id"])
            folder = "handoff/" + ref.rsplit("/", 1)[-1]
            path = f"{folder}/{n:02d}.md"
            self.assertEqual(result["commits"], 1 + bool(files))
            self.assertEqual(result["handoff_path"], path)
            changed = git(origin, "show", "--format=", "--name-only", ref).stdout.splitlines()
            self.assertEqual(changed, [path])
            if files:
                self.assertEqual(git(origin, "show", "--format=", "--name-only", ref + "~1").stdout.splitlines(), files)
            doc = git(origin, "show", f"{ref}:{path}").stdout
            self.assertEqual(doc.splitlines()[0], f"# 交接 {n:02d} · {prompt.splitlines()[0][:60]}")
            instructed = f"{prompt}\n\n---\n你在这个任务里的角色：{name}\n分工说明：\n{role}"
            self.assertIn("## 任务\n\n" + instructed + "\n", doc)
            if files:
                self.assertIn(f"## 改动的文件\n\n- `{files[0]}`", doc)
            else:
                self.assertIn("## 改动的文件\n\n无", doc)
            if message is not None:
                self.assertEqual(result["final_message"], message)
            else:
                sent = result["final_message"]
                self.assertIn(f"`{folder}/03.md`", sent)
                self.assertTrue(sent.endswith(instructed), sent)
                self.assertEqual(git(origin, "show", f"{ref}:POLYLOGUE_MOCK.md").stdout, sent)
            docs[path] = doc
            for saved, original in docs.items():
                self.assertEqual(git(origin, "show", f"{ref}:{saved}").stdout, original)
            previous = run
