"""Phase 5 end to end: Chat and Work side by side in one room, without new production code.

Two members, a real app, real Supervisors, the mock driver and a real bare Git remote.
Chat: Alice uploads a file and asks Host's model Agent. Work: Host plans, Alice continues
with Host's borrowed model, Host checks; shared memory carries the decision across all three.
"""
from io import BytesIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic, sleep
from unittest.mock import patch

from app import runner_gateway as gateway
import test_runner_handoff as handoff
from test_runner_handoff import git, support
from test_workbench import ORIGIN, WorkbenchTestCase

FILE_TEXT = "退款接口的约束：同一订单号只能退款一次。\n"
MODEL_REPLY = "收到，按文件里的约束处理。"


def mock(*steps):
    return "mock:" + json.dumps({"steps": list(steps)}, ensure_ascii=False)


class RoomIntegrationTests(WorkbenchTestCase):
    # Real model calls are replaced at their seams (chat: model_request; Work: open_upstream) so usage is recorded.
    fake = False
    transport = handoff.HandoffLoopTests.transport

    def stream_transport(self, path, body, headers):
        response = self.client.post(path, content=body, headers=headers)
        return response.status_code, response.headers.get("content-type", "application/json"), [response.content]

    def wait_for(self, check, timeout=15):
        deadline = monotonic() + timeout
        while monotonic() < deadline:
            value = check()
            if value:
                return value
            sleep(0.05)
        self.fail("timed out waiting for the room")

    def snapshot(self, actor):
        path = ORIGIN.replace("https:", "wss:") + self.room_path.replace("/api/sessions", "/ws/sessions")
        with self.client.websocket_connect(path, headers={"Cookie": f"rt_session={actor[1]}", "Origin": ORIGIN}) as socket:
            snapshot = socket.receive_json()
        self.assertEqual(snapshot["type"], "snapshot")
        return snapshot

    def start(self, member, agent, prompt, continue_from=None):
        started = self.ok("POST", f"{self.room_path}/runner-agents/{agent['id']}/runs", member.user,
                          json=dict(prompt=prompt, continue_from=continue_from))
        member.supervisor.run(once=True)
        run = self.ok("GET", f"{self.room_path}/agent-runs/{started['id']}", member.user)
        self.assertEqual(run["status"], "succeeded", run)
        self.assertTrue(run["result"]["pushed"], run)
        events = self.ok("GET", f"{self.room_path}/agent-runs/{run['id']}/events", member.user)["events"]
        tools = [json.loads(event["item"]["text"]) for event in events
                 if event["type"] == "item.completed" and event["item"]["kind"] == "tool_call"]
        return run, tools

    def posts(self):
        return self.db.list("wb_posts")

    def test_chat_and_work_share_one_room(self):
        root = Path(self.enterContext(TemporaryDirectory())).resolve()
        origin, repo_host, repo_alice = support.testbed(root)

        # 1. Host and Alice are in a started room; Host's model Agent is shared.
        model = self.agent(self.owner, name="HostModel", model="borrowed-upstream")
        self.assertTrue(model["shared"])
        self.room_path, room = self.room([model], guests=(self.alice,))
        self.ok("POST", self.room_path + "/start", self.owner)
        self.db = self.client.app.state.db
        runs_url = self.room_path + "/agent-runs"

        # 2. Chat: Alice shares a file and asks Host's model Agent about it.
        upload = self.ok("POST", self.room_path + "/files", self.alice, data={"shared": "true"},
                         files={"file": ("rules.txt", FILE_TEXT.encode(), "text/plain")})
        self.wait_for(lambda: (self.db.get("wb_files", upload["id"]) or {}).get("processing"))
        prompts = []

        def model_request(agent, key, prompt, images, **options):
            prompts.append(prompt)
            return MODEL_REPLY

        with patch("app.workbench_state.model_request", side_effect=model_request):
            post = self.ok("POST", self.room_path + "/posts", self.alice, json={
                "content": "@HostModel 看下这个文件", "flow": "direct", "agent_ids": [model["id"]],
                "attachments": [{"file_id": upload["id"], "agent_ids": [model["id"]]}],
            })
            task = self.wait_for(lambda: next((t for t in self.db.list("wb_tasks")
                                               if t["post_id"] == post["id"] and t["status"] in ("done", "failed")), None))
        self.assertEqual((task["status"], task["content"]), ("done", MODEL_REPLY), task)
        self.assertEqual(len(prompts), 1)
        self.assertIn(FILE_TEXT.strip(), prompts[0])
        seen = self.snapshot(self.owner)
        self.assertEqual([p["id"] for p in seen["posts"]], [post["id"]])
        self.assertEqual([f["id"] for f in seen["files"]], [upload["id"]])
        self.assertEqual([t["status"] for t in seen["tasks"]], ["done"])
        self.assertEqual(self.ok("GET", runs_url, self.owner), [])

        # 3. Work: Host's planner records a decision in shared memory and pushes 01.md.
        host = handoff.Member(self, self.owner, repo_host, root / "runner-host")
        alice = handoff.Member(self, self.alice, repo_alice, root / "runner-alice")
        alice.supervisor.client.stream_transport = self.stream_transport
        agents_url = self.room_path + "/runner-agents"
        planner = self.ok("POST", agents_url, self.owner, json=dict(host.spec, name="规划", role="只写方案。"))
        executor = self.ok("POST", agents_url, self.alice, json=dict(
            alice.spec, name="执行", role="按方案实现。", borrow_model_id=model["id"]))
        checker = self.ok("POST", agents_url, self.owner, json=dict(host.spec, name="检测", role="只做检测。"))

        plan, (written,) = self.start(host, planner, mock(
            dict(tool="memory_write", arguments=dict(kind="decision", content="退款按订单号做幂等")),
            dict(message="方案已写好"),
        ))
        self.assertTrue(written["ok"], written)
        memory_id = written["result"]["item"]["id"]
        self.assertEqual(len(self.posts()), 1)
        branch, task_id = plan["work_branch"], plan["task_id"]
        folder = "handoff/" + branch.rsplit("/", 1)[-1]
        self.assertEqual(plan["result"]["handoff_path"], folder + "/01.md")

        # 4. Alice's executor borrows Host's model, reads the decision and continues the same task.
        stream = BytesIO(b"".join(b"data: " + json.dumps(event).encode() + b"\n\n" for event in gateway.FAKE_EVENTS))
        with patch.object(gateway, "open_upstream", return_value=(200, stream)) as upstream:
            work, (read,) = self.start(alice, executor, mock(
                dict(tool="memory_read", arguments=dict(id=memory_id)),
                dict(model="按方案实现退款幂等"),
                dict(write="notes/refund.txt", content="implemented\n"),
            ), continue_from=plan["id"])
        upstream.assert_called_once()
        self.assertEqual(read["result"]["item"]["content"], "退款按订单号做幂等")
        self.assertEqual(work["result"]["final_message"], "（本地测试）借用模型的回复")
        self.assertEqual(work["borrowed_model"], dict(id=model["id"], name="HostModel", model="borrowed-upstream",
                                                      owner_id=self.owner[0], owner_name="Host"))
        self.assertEqual((work["work_branch"], work["task_id"], work["continue_from"]), (branch, task_id, plan["id"]))
        self.assertEqual(work["result"]["base_sha"], plan["result"]["head_sha"])
        self.assertEqual(work["result"]["handoff_path"], folder + "/02.md")
        billed = [row for row in self.db.list("wb_usage") if row.get("run_id") == work["id"]]
        self.assertEqual([(row["owner_id"], row["caller_id"]) for row in billed], [(self.owner[0], self.alice[0])])
        self.assertEqual(len(self.posts()), 1)

        # 5. Host's checker continues and revises the decision: version 2, edited by Host through 检测.
        check, (updated,) = self.start(host, checker, mock(
            dict(tool="memory_update", arguments=dict(id=memory_id, version=1, content="退款按订单号加请求号做幂等")),
            dict(message="结论：通过"),
        ), continue_from=work["id"])
        self.assertEqual(updated["result"]["item"]["version"], 2)
        self.assertEqual(check["result"]["handoff_path"], folder + "/03.md")
        item = next(i for i in self.ok("GET", self.room_path + "/memory", self.alice)["items"] if i["id"] == memory_id)
        self.assertEqual((item["version"], item["content"]), (2, "退款按订单号加请求号做幂等"))
        self.assertEqual(item["updated_by"], dict(user_id=self.owner[0], user_name="Host",
                                                  agent_name="检测", run_id=check["id"]))

        # 6. Chat and Work stayed apart: one post, three runs on one task, three handoff documents.
        seen = self.snapshot(self.alice)
        self.assertEqual([p["id"] for p in seen["posts"]], [post["id"]])
        self.assertEqual(len(seen["tasks"]), 1)
        runs = self.ok("GET", runs_url, self.alice)
        self.assertEqual(sorted(r["id"] for r in runs), sorted([plan["id"], work["id"], check["id"]]))
        self.assertEqual({r["task_id"] for r in runs}, {task_id})
        self.assertEqual(git(origin, "rev-parse", "refs/heads/" + branch).stdout.strip(), check["result"]["head_sha"])
        listed = git(origin, "ls-tree", "--name-only", branch, folder + "/").stdout.split()
        self.assertEqual(listed, [folder + "/01.md", folder + "/02.md", folder + "/03.md"])
        self.assertEqual(git(origin, "show", f"{branch}:notes/refund.txt").stdout, "implemented\n")
