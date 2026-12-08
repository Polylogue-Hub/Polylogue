"""Shared memory handoffs through two Supervisors and a real Git remote."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from test_runner_handoff import Member, RemoteError, git, support
from test_workbench import WorkbenchTestCase


class RunnerMemoryLoopTests(WorkbenchTestCase):
    def transport(self, path, payload, headers):
        response = self.client.post(path, json=payload, headers=headers)
        if not response.is_success:
            error = response.json()["error"]
            raise RemoteError(response.status_code, error["code"], error.get("detail"))
        return response.json()

    def start(self, member, agent, *tools):
        reply = self.ok("POST", f"{self.room_path}/runner-agents/{agent['id']}/runs", member.user, json={
            "prompt": "mock:" + json.dumps({"steps": [
                dict(tool=name, arguments=arguments) for name, arguments in tools
            ]}, ensure_ascii=False),
        })
        ident = reply["id"]
        member.supervisor.run(once=True)
        path = f"{self.room_path}/agent-runs/{ident}"
        run = self.ok("GET", path, member.user)
        self.assertEqual(run["status"], "succeeded", run)
        self.assertIsNone(run["continue_from"])
        self.assertEqual(run["task_id"], ident)
        self.assertTrue(run["result"]["pushed"])
        self.assertEqual(git(self.origin, "rev-parse", "refs/heads/" + run["work_branch"]).stdout.strip(),
                         run["result"]["head_sha"])
        events = self.ok("GET", path + "/events", member.user)["events"]
        results = [json.loads(event["item"]["text"]) for event in events
                   if event["type"] == "item.completed" and event["item"]["kind"] == "tool_call"]
        self.assertEqual(len(results), len(tools))
        return run, results

    def test_planner_implementer_and_reviewer_share_versioned_decision(self):
        root = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.origin, repo_a, repo_b = support.testbed(root)
        self.room_path, _ = self.room([self.agent(self.owner)], guests=(self.alice, self.bob))
        self.ok("POST", self.room_path + "/start", self.owner)
        a = Member(self, self.alice, repo_a, root / "runner-a")
        b = Member(self, self.bob, repo_b, root / "runner-b")

        def add_agent(member, name):
            return self.ok("POST", self.room_path + "/runner-agents", member.user,
                           json=dict(member.spec, name=name, role="Use shared project memory."))

        planner, implementer, reviewer = add_agent(a, "规划"), add_agent(b, "执行"), add_agent(a, "检测")
        plan, (created,) = self.start(a, planner, ("memory_write", {"kind": "decision", "content": "使用令牌桶限流"}))
        self.assertTrue(created["ok"])
        memories = self.room_path + "/memory"
        (decision,) = self.ok("GET", memories, self.bob)["items"]
        mid = decision["id"]
        self.assertEqual(decision["version"], 1)
        self.assertEqual(decision["source"], dict(author="规划（Alice）", run_id=plan["id"]))
        self.assertEqual(decision["updated_by"], dict(
            user_id=self.alice[0], user_name="Alice", agent_name="规划", run_id=plan["id"]))

        _, (search, read, forbidden, written) = self.start(
            b, implementer,
            ("memory_search", {"query": "令牌桶"}), ("memory_read", {"id": mid}),
            ("memory_update", {"id": mid, "version": 1, "content": "不可覆盖"}),
            ("memory_write", {"kind": "summary", "content": "完成令牌桶实现与测试"}),
        )
        self.assertTrue(search["ok"])
        self.assertEqual([x["id"] for x in search["result"]["items"]], [mid])
        self.assertEqual(read["result"]["item"]["content"], decision["content"])
        self.assertFalse(read["result"]["item"]["can_edit"])
        self.assertEqual(forbidden["error"]["code"], "forbidden")
        self.assertEqual(written["result"]["item"]["author"], "执行（Bob）")
        self.assertIn(decision, self.ok("GET", memories, self.bob)["items"])

        edited, (update, conflict) = self.start(
            a, reviewer, ("memory_update", {"id": mid, "version": 1, "content": "按用户用令牌桶限流"}),
            ("memory_update", {"id": mid, "version": 1, "content": "过期版本不能覆盖"}),
        )
        self.assertEqual(update["result"]["item"]["version"], 2)
        self.assertEqual(conflict["error"]["code"], "version_conflict")
        deleted, (remove,) = self.start(a, reviewer, ("memory_delete", {"id": mid, "version": 2}))
        self.assertEqual(remove["result"], {"deleted": mid})
        (summary,) = self.ok("GET", memories, self.bob)["items"]
        self.assertEqual(summary["id"], written["result"]["item"]["id"])
        history = self.ok("GET", memories + f"/history?memory_id={mid}", self.bob)["changes"]
        self.assertEqual([(item["action"], item["version"], item["by"]["run_id"], item["by"]["agent_name"])
                          for item in history],
                         [("delete", 2, deleted["id"], "检测"), ("update", 2, edited["id"], "检测"),
                          ("create", 1, plan["id"], "规划")])
