"""WP4 tests: OpenAPI diff, intent declarations, reciprocal conflict alerts, and 4-combination verification."""

from contextlib import ExitStack
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from fastapi.testclient import TestClient

from app.config import Settings
from app.intent_contract import diff_openapi_change_refs, diff_openapi_changes
from app.main import create_app
from app.merge_verify import git, revision, temp_worktree


ORIGIN = "https://polylogue.test"


def write_json(tree: Path, filename: str, value):
    (tree / filename).write_text(json.dumps(value, indent=2) + "\n", encoding="utf-8")


def edit_branch(repo: Path, branch: str, filename: str, value) -> str:
    with temp_worktree(repo, branch, detached=False) as tree:
        write_json(tree, filename, value)
        git(tree, "add", "--", filename)
        git(tree, "commit", "--quiet", "-m", f"Update {filename}")
        return revision(tree, "HEAD")


def mode_contract_runner(tree: Path, _cmd: str) -> tuple[bool, str]:
    frontend = json.loads((tree / "frontend.json").read_text(encoding="utf-8"))
    backend = json.loads((tree / "backend.json").read_text(encoding="utf-8"))
    mode = frontend["mode"]
    if mode not in backend["supported_modes"]:
        return False, f"GET /api/items?mode={mode} -> 400 unsupported mode (supported={backend['supported_modes']})"
    return True, f"GET /api/items?mode={mode} -> 200 OK"


class IntentContractWP4Tests(TestCase):
    def setUp(self):
        self.stack = self.enterContext(ExitStack())
        tmp = self.stack.enter_context(TemporaryDirectory(prefix="polylogue-wp4-"))
        self.root = Path(tmp).resolve()
        self.origin = self.root / "origin.git"
        seed = self.root / "seed"
        git(self.root, "init", "--quiet", "--bare", "-b", "main", str(self.origin))
        git(self.origin, "worktree", "add", "--orphan", "-b", "main", str(seed))
        write_json(seed, "frontend.json", {"mode": "basic"})
        write_json(seed, "backend.json", {"supported_modes": ["basic", "detail"]})
        git(seed, "add", "frontend.json", "backend.json")
        git(seed, "commit", "--quiet", "-m", "Initial")
        git(self.origin, "worktree", "remove", str(seed))
        # Branch A (frontend): changes default mode to "detail"
        git(self.origin, "branch", "feat/frontend-detail", "main")
        edit_branch(self.origin, "feat/frontend-detail", "frontend.json", {"mode": "detail"})
        # Branch B (backend): removes "detail" from supported_modes
        git(self.origin, "branch", "feat/backend-drop-detail", "main")
        edit_branch(self.origin, "feat/backend-drop-detail", "backend.json", {"supported_modes": ["basic"]})
        # Branch C (unrelated): touches readme
        git(self.origin, "branch", "feat/docs-only", "main")
        edit_branch(self.origin, "feat/docs-only", "docs.json", {"note": "hi"})

        self.settings = Settings(database=":memory:", admin_code="TABLE2", fake=True)
        self.app = create_app(self.settings)
        self.client = self.stack.enter_context(TestClient(self.app, base_url=ORIGIN))
        self.app.state.workbench.test_runner = mode_contract_runner

        r = self.client.post("/api/auth/register", json={
            "invite_code": "TABLE2", "username": "lead_a", "name": "Alice", "password": "AlicePass99",
        })
        self.alice = (r.json()["id"], r.cookies.get("rt_session"))
        self.client.cookies.clear()
        inv = self._ok("POST", "/api/invites", self.alice, json={"note": "Bob"})["code"]
        rb = self.client.post("/api/auth/register", json={
            "invite_code": inv, "username": "dev_b", "name": "Bob", "password": "BobPass99",
        })
        self.bob = (rb.json()["id"], rb.cookies.get("rt_session"))
        self.client.cookies.clear()

        ag = self._ok("POST", "/api/agents", self.alice, json={
            "name": "DevBot", "role": "", "provider_id": "compatible", "channel": "compatible",
            "model": "test-model", "base_url": "https://models.example.test/v1", "api_key": "secret-key-1234",
        })
        rm = self._ok("POST", "/api/sessions", self.alice, json={"title": "ContractRoom", "agent_ids": [ag["id"]]})
        self.rid = rm["id"]
        rc = self._ok("POST", f"/api/sessions/{self.rid}/invites", self.alice)["code"]
        self._ok("POST", "/api/sessions/join", self.bob, json={"code": rc})
        self._ok("POST", f"/api/sessions/{self.rid}/start", self.alice)
        self._ok("POST", f"/api/sessions/{self.rid}/repo/mirror", self.alice, json={
            "remote_url": str(self.origin), "test_command": "contract", "push_enabled": False,
        })

    def _req(self, method, path, actor, **kwargs):
        headers = {"Cookie": f"rt_session={actor[1]}", **kwargs.pop("headers", {})}
        return self.client.request(method, path, headers=headers, **kwargs)

    def _ok(self, method, path, actor, **kwargs):
        r = self._req(method, path, actor, **kwargs)
        self.assertTrue(r.is_success, (method, path, r.status_code, r.text))
        return r.json() if r.content else None

    def test_invalid_and_oversize_openapi(self):
        path = f"/api/sessions/{self.rid}/openapi-diff"
        for payload, expected in ((b"{", 400), (b" " * (8 * 1024 * 1024 + 1), 413)):
            response = self.client.post(path, content=payload, headers={"Cookie": f"rt_session={self.alice[1]}"})
            self.assertEqual(response.status_code, expected)

    def test_recursive_schema_preserves_changed_fields(self):
        ref = {"$ref": "#/components/schemas/Node"}
        node = {"properties": {"next": ref, "title": {"type": "string"}}}
        spec = {"paths": {"/node": {"get": {"responses": {"200": {"content": {
            "application/json": {"schema": ref}}}}}}}, "components": {"schemas": {"Node": node}}}
        import copy
        after = copy.deepcopy(spec)
        del after["components"]["schemas"]["Node"]["properties"]["title"]
        self.assertTrue(diff_openapi_changes(spec, after))

    def test_openapi_diff_detects_removed_ops_fields_and_enums(self):
        before = {
            "openapi": "3.0.0",
            "paths": {
                "/api/items": {
                    "get": {
                        "parameters": [
                            {"name": "mode", "in": "query", "schema": {"type": "string", "enum": ["basic", "detail"]}},
                            {"name": "legacy_flag", "in": "query", "schema": {"type": "boolean"}},
                        ],
                        "responses": {
                            "200": {
                                "content": {
                                    "application/json": {
                                        "schema": {"$ref": "#/components/schemas/ItemResp"}
                                    }
                                }
                            }
                        },
                    }
                },
                "/api/old": {"delete": {"responses": {"204": {}}}},
            },
            "components": {
                "schemas": {
                    "ItemResp": {
                        "type": "object",
                        "properties": {
                            "id": {"type": "string"},
                            "obsolete": {"type": "string"},
                        },
                    }
                }
            },
        }
        after = {
            "openapi": "3.0.0",
            "paths": {
                "/api/items": {
                    "get": {
                        "parameters": [
                            {"name": "mode", "in": "query", "schema": {"type": "string", "enum": ["basic"]}},
                        ],
                        "responses": {
                            "200": {
                                "content": {
                                    "application/json": {
                                        "schema": {
                                            "type": "object",
                                            "properties": {"id": {"type": "string"}},
                                        }
                                    }
                                }
                            }
                        },
                    }
                }
            },
        }
        refs = diff_openapi_change_refs(before, after)
        self.assertIn("GET /api/items#mode=detail", refs)
        self.assertIn("GET /api/items#legacy_flag", refs)
        self.assertIn("GET /api/items#obsolete", refs)
        self.assertIn("DELETE /api/old", refs)

        # Also works via API endpoint
        api_res = self._ok("POST", f"/api/sessions/{self.rid}/openapi-diff", self.alice, json={
            "before": before, "after": after,
        })
        self.assertIn("GET /api/items#mode=detail", api_res["refs"])

    def test_conflict_alert_on_both_cards_ws_event_and_4_combo_verification(self):
        # Create worktrees A (Alice), B (Bob), C (unrelated)
        wt_a = self._ok("POST", f"/api/sessions/{self.rid}/worktrees", self.alice, json={
            "worktree_branch": "feat/frontend-detail", "status": "review",
            "intent_uses": ["GET /api/items#mode=detail"],
        })
        wt_b = self._ok("POST", f"/api/sessions/{self.rid}/worktrees", self.bob, json={
            "worktree_branch": "feat/backend-drop-detail", "status": "review",
        })
        wt_c = self._ok("POST", f"/api/sessions/{self.rid}/worktrees", self.alice, json={
            "worktree_branch": "feat/docs-only", "status": "review",
        })

        # Invalid identifier format is rejected
        bad = self._req("PUT", f"/api/sessions/{self.rid}/worktrees/{wt_b['id']}/intent", self.bob, json={
            "uses": [], "changes": ["not-an-openapi-id"],
        })
        self.assertEqual(bad.status_code, 400)
        self.assertEqual(bad.json()["error"]["code"], "invalid_intent_ref")

        # Non-conflicting pair cannot trigger 4-combo verification (never 2^N!)
        no_conflict = self._req("POST", f"/api/sessions/{self.rid}/worktrees/combo-verify", self.alice, json={
            "worktree_a_id": wt_a["id"], "worktree_b_id": wt_c["id"],
        })
        self.assertEqual(no_conflict.status_code, 400)
        self.assertEqual(no_conflict.json()["error"]["code"], "no_declared_conflict")

        # Bob declares change `GET /api/items#mode=detail` -> reciprocal alert on BOTH A and B + WS event!
        with self.client.websocket_connect(
            ORIGIN.replace("https:", "wss:") + "/ws/user",
            headers={"Cookie": f"rt_session={self.alice[1]}", "Origin": ORIGIN},
        ) as ws:
            ws.receive_json()  # hello
            res = self._ok("PUT", f"/api/sessions/{self.rid}/worktrees/{wt_b['id']}/intent", self.bob, json={
                "uses": [], "changes": ["GET /api/items#mode=detail"],
            })
            self.assertEqual(len(res["conflicts"]), 1)
            evt = ws.receive_json()
            self.assertEqual(evt["type"], "intent_conflict")

        wts = {w["id"]: w for w in self._ok("GET", f"/api/sessions/{self.rid}/worktrees", self.alice)}
        self.assertEqual(len(wts[wt_a["id"]]["intent_alerts"]), 1)
        self.assertEqual(len(wts[wt_b["id"]]["intent_alerts"]), 1)
        self.assertEqual(len(wts[wt_c["id"]].get("intent_alerts") or []), 0)

        # Now run 4-combination verification on the conflicting pair (A, B)
        combo = self._ok("POST", f"/api/sessions/{self.rid}/worktrees/combo-verify", self.alice, json={
            "worktree_a_id": wt_a["id"], "worktree_b_id": wt_b["id"],
        })
        self.assertEqual(combo["combinations"]["baseline"]["verdict"], "passed")
        self.assertEqual(combo["combinations"]["only_a"]["verdict"], "passed")
        self.assertEqual(combo["combinations"]["only_b"]["verdict"], "passed")
        self.assertEqual(combo["combinations"]["both"]["verdict"], "failed")
        self.assertTrue(combo["interaction_failure"])
        self.assertIn("GET /api/items?mode=detail", combo["reproducible_failure"])
