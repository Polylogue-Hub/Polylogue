"""WP2 tests: every row of the 5.7.3.1 permission matrix, guardrails, invites, and account-based approvals."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from unittest import TestCase

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.permissions import can


ORIGIN = "https://polylogue.test"


class RBACWP2Tests(TestCase):
    def setUp(self):
        self.stack = self.enterContext(ExitStack())
        self.settings = Settings(database=":memory:", admin_code="TABLE2", fake=True)
        self.app = create_app(self.settings)
        self.client = self.stack.enter_context(TestClient(self.app, base_url=ORIGIN))

        # Register owner, admin (promoted), member A, member B
        self.owner = self._reg("TABLE2", "owner_u", "Owner", "OwnerPass99")
        self.admin = self._reg(self._invite(self.owner), "admin_u", "Admin", "AdminPass99")
        self.alice = self._reg(self._invite(self.owner), "alice_u", "Alice", "AlicePass99")
        self.bob = self._reg(self._invite(self.owner), "bob_u", "Bob", "BobPass99")

        # Promote admin_u to authorized admin (requires owner's confirm_password)
        r = self._req("PUT", f"/api/admin/users/{self.admin['id']}/role", self.owner,
                      json={"role": "admin", "confirm_password": "OwnerPass99"})
        self.assertEqual(r.status_code, 200)
        self.admin["role"] = "admin"

    def _req(self, method, path, actor, **kwargs):
        headers = {"Cookie": f"rt_session={actor['cookie']}", **kwargs.pop("headers", {})}
        return self.client.request(method, path, headers=headers, **kwargs)

    def _reg(self, code, username, name, password, *, ua="Mozilla/5.0 (Windows NT 10.0) Chrome/120.0"):
        r = self.client.post("/api/auth/register", headers={"User-Agent": ua}, json={
            "invite_code": code, "username": username, "name": name, "password": password,
        })
        self.assertEqual(r.status_code, 201, r.text)
        data = r.json()
        data["cookie"] = r.cookies.get("rt_session")
        data["password"] = password
        self.client.cookies.clear()
        return data

    def _invite(self, actor, **payload):
        r = self._req("POST", "/api/invites", actor, json={"note": "test", **payload})
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()["code"]

    def _room(self, creator, guests=()):
        ag = self._req("POST", "/api/agents", creator, json={
            "name": "Bot", "role": "", "provider_id": "compatible", "channel": "compatible",
            "model": "test-model", "base_url": "https://models.example.test/v1", "api_key": "secret-key-1234",
        }).json()
        rm = self._req("POST", "/api/sessions", creator, json={"title": "Room", "agent_ids": [ag["id"]]}).json()
        code = self._req("POST", f"/api/sessions/{rm['id']}/invites", creator).json()["code"]
        for g in guests:
            self.assertEqual(self._req("POST", "/api/sessions/join", g, json={"code": code}).status_code, 200)
        self.assertEqual(self._req("POST", f"/api/sessions/{rm['id']}/start", creator).status_code, 200)
        return rm, ag

    def test_permission_matrix_unit_every_row(self):
        """Directly verify every single row of 5.7.3.1 through can(user, action, **ctx)."""
        owner = {"id": "u_o", "role": "owner"}
        admin = {"id": "u_a", "role": "admin"}
        member = {"id": "u_m", "role": "member"}
        other_admin = {"id": "u_a2", "role": "admin"}
        other_member = {"id": "u_m2", "role": "member"}

        # Invites
        self.assertTrue(can(owner, "invite.list"))
        self.assertTrue(can(admin, "invite.list"))
        self.assertFalse(can(member, "invite.list"))

        self.assertTrue(can(owner, "invite.create", ttl_days=365, max_uses=50))
        self.assertTrue(can(admin, "invite.create", ttl_days=30, max_uses=10))
        self.assertFalse(can(admin, "invite.create", ttl_days=31, max_uses=10))
        self.assertFalse(can(admin, "invite.create", ttl_days=30, max_uses=11))
        self.assertFalse(can(member, "invite.create", ttl_days=7, max_uses=1))

        self.assertTrue(can(owner, "invite.create_unlimited"))
        self.assertFalse(can(admin, "invite.create_unlimited"))
        self.assertFalse(can(member, "invite.create_unlimited"))

        inv_by_owner = {"created_by": "u_o"}
        inv_by_admin = {"created_by": "u_a"}
        self.assertTrue(can(owner, "invite.revoke", invite=inv_by_admin))
        self.assertTrue(can(admin, "invite.revoke", invite=inv_by_admin))
        self.assertFalse(can(admin, "invite.revoke", invite=inv_by_owner))
        self.assertFalse(can(member, "invite.revoke", invite=inv_by_admin))

        self.assertTrue(can(owner, "invite.admin_code"))
        self.assertFalse(can(admin, "invite.admin_code"))
        self.assertFalse(can(member, "invite.admin_code"))

        # Members
        self.assertTrue(can(owner, "user.list_all"))
        self.assertTrue(can(admin, "user.list_all"))
        self.assertFalse(can(member, "user.list_all"))
        self.assertTrue(can(member, "user.view", target_id="u_m2", teammates={"u_m2"}))
        self.assertFalse(can(member, "user.view", target_id="u_x", teammates={"u_m2"}))

        self.assertTrue(can(owner, "user.reset_password", target=other_admin))
        self.assertTrue(can(admin, "user.reset_password", target=other_member))
        self.assertFalse(can(admin, "user.reset_password", target=other_admin))
        self.assertFalse(can(admin, "user.reset_password", target=owner))
        self.assertFalse(can(member, "user.reset_password", target=other_member))

        self.assertTrue(can(owner, "user.disable", target=other_admin))
        self.assertFalse(can(owner, "user.disable", target=owner))  # owner protected
        self.assertTrue(can(admin, "user.disable", target=other_member))
        self.assertFalse(can(admin, "user.disable", target=other_admin))
        self.assertFalse(can(member, "user.disable", target=other_member))

        self.assertTrue(can(owner, "user.delete", target=other_member))
        self.assertFalse(can(owner, "user.delete", target=owner))
        self.assertFalse(can(admin, "user.delete", target=other_member))
        self.assertFalse(can(member, "user.delete", target=other_member))

        self.assertTrue(can(owner, "user.set_budget", budget=500, per_user_cap=100, team_budget=200, projected_total=500))
        self.assertTrue(can(admin, "user.set_budget", budget=80, per_user_cap=100, team_budget=200, projected_total=180))
        self.assertFalse(can(admin, "user.set_budget", budget=120, per_user_cap=100, team_budget=200, projected_total=180))
        self.assertFalse(can(admin, "user.set_budget", budget=80, per_user_cap=100, team_budget=200, projected_total=210))
        self.assertFalse(can(member, "user.set_budget", budget=10))

        self.assertTrue(can(owner, "budget.set_team_limits"))
        self.assertFalse(can(admin, "budget.set_team_limits"))
        self.assertTrue(can(admin, "budget.view_team_limits"))
        self.assertFalse(can(member, "budget.view_team_limits"))

        # Admins
        self.assertTrue(can(owner, "admin.grant_revoke", target=other_member))
        self.assertFalse(can(owner, "admin.grant_revoke", target=owner))
        self.assertFalse(can(admin, "admin.grant_revoke", target=other_member))
        self.assertFalse(can(member, "admin.grant_revoke", target=other_member))

        self.assertTrue(can(owner, "admin.manage", target=other_admin))
        self.assertFalse(can(admin, "admin.manage", target=other_admin))

        self.assertTrue(can(owner, "owner.transfer", target=other_admin))
        self.assertFalse(can(admin, "owner.transfer", target=other_member))
        self.assertFalse(can(member, "owner.transfer", target=other_member))

        # Approvals
        room_with_admin = {"owner_id": "u_m", "member_ids": ["u_m", "u_a", "u_m2"]}
        room_without_admin = {"owner_id": "u_m", "member_ids": ["u_m", "u_m2"]}
        ap = {"owner_id": "u_m"}
        self.assertTrue(can(member, "approval.decide", room=room_with_admin, approval=ap))
        self.assertFalse(can(other_member, "approval.decide", room=room_with_admin, approval=ap))
        self.assertTrue(can(owner, "approval.decide", room=room_without_admin, approval=ap))
        self.assertTrue(can(admin, "approval.decide", room=room_with_admin, approval=ap))
        self.assertFalse(can(admin, "approval.decide", room=room_without_admin, approval=ap))

        # System & Audit
        self.assertTrue(can(owner, "settings.update_global"))
        self.assertFalse(can(admin, "settings.update_global"))
        self.assertTrue(can(admin, "settings.view_global"))
        self.assertFalse(can(member, "settings.view_global"))

        self.assertTrue(can(owner, "audit.view_all"))
        self.assertTrue(can(admin, "audit.view_all"))
        self.assertFalse(can(member, "audit.view_all"))
        self.assertTrue(can(member, "audit.view_own"))
        self.assertTrue(can(owner, "audit.export"))
        self.assertFalse(can(admin, "audit.export"))
        self.assertFalse(can(member, "audit.export"))
        self.assertFalse(can(owner, "audit.delete"))
        self.assertFalse(can(admin, "audit.delete"))
        self.assertFalse(can(member, "audit.delete"))

        self.assertTrue(can(owner, "room.delete", room=room_without_admin))
        self.assertFalse(can(admin, "room.delete", room=room_without_admin))
        self.assertTrue(can(member, "room.delete", room=room_without_admin))
        self.assertFalse(can(other_member, "room.delete", room=room_without_admin))

        self.assertTrue(can(member, "self.manage", owner_id="u_m"))
        self.assertFalse(can(member, "self.manage", owner_id="u_m2"))

    def test_invites_lifecycle_persistence_and_role_limits(self):
        # Member cannot view or create invites
        self.assertEqual(self._req("GET", "/api/invites", self.alice).status_code, 403)
        self.assertEqual(self._req("POST", "/api/invites", self.alice, json={"note": "x"}).status_code, 403)

        # Admin cannot create >30d, >10 uses, or permanent/unlimited invites
        self.assertEqual(self._req("POST", "/api/invites", self.admin, json={"note": "a", "ttl_days": 31, "max_uses": 1}).status_code, 403)
        self.assertEqual(self._req("POST", "/api/invites", self.admin, json={"note": "a", "ttl_days": 7, "max_uses": 11}).status_code, 403)
        self.assertEqual(self._req("POST", "/api/invites", self.admin, json={"note": "a", "ttl_days": None, "max_uses": 1}).status_code, 403)
        self.assertEqual(self._req("POST", "/api/invites", self.admin, json={"note": "a", "ttl_days": 7, "max_uses": None}).status_code, 403)

        # Admin can create <=30d & <=10 uses; code length is 8-10 chars
        adm_inv = self._req("POST", "/api/invites", self.admin, json={"note": "adm-code", "ttl_days": 30, "max_uses": 2}).json()
        self.assertGreaterEqual(len(adm_inv["code"]), 8)
        self.assertLessEqual(len(adm_inv["code"]), 10)
        self.assertEqual(adm_inv["status"], "active")

        patched = self._req("PATCH", f"/api/invites/{adm_inv['code']}", self.admin, json={"note": "updated"})
        self.assertEqual(patched.status_code, 200)
        audit = self.app.state.db.list_audit_logs()
        self.assertTrue(any(row["action"] == "invite.update" and row["target_id"] == adm_inv["code"] for row in audit))

        # Owner can create permanent & unlimited invite
        own_inv = self._req("POST", "/api/invites", self.owner, json={"note": "perm", "ttl_days": None, "max_uses": None}).json()
        self.assertIsNone(own_inv["expires_at"])
        self.assertIsNone(own_inv["max_uses"])

        # Admin cannot revoke owner's invite, CAN revoke own invite (stays in list with status=revoked)
        self.assertEqual(self._req("DELETE", f"/api/invites/{own_inv['code']}", self.admin).status_code, 403)
        rev = self._req("DELETE", f"/api/invites/{adm_inv['code']}", self.admin)
        self.assertEqual(rev.status_code, 200)
        self.assertEqual(rev.json()["status"], "revoked")

        # Invite stays in list forever
        all_invs = self._req("GET", "/api/invites", self.owner).json()
        found = next(i for i in all_invs if i["code"] == adm_inv["code"])
        self.assertEqual(found["status"], "revoked")

        # Initial admin code: owner only; rotate requires password
        self.assertEqual(self._req("GET", "/api/invites/admin-code", self.admin).status_code, 403)
        self.assertEqual(self._req("GET", "/api/invites/admin-code", self.owner).json()["code"], "TABLE2")
        self.assertEqual(self._req("POST", "/api/invites/admin-code/rotate", self.owner, json={}).status_code, 403)
        rot = self._req("POST", "/api/invites/admin-code/rotate", self.owner, json={"confirm_password": "OwnerPass99"})
        self.assertEqual(rot.status_code, 200)
        self.assertNotEqual(rot.json()["code"], "TABLE2")

    def test_guardrails_reauth_instant_revoke_ws_and_owner_transfer(self):
        # Sensitive ops require reauth
        self.assertEqual(self._req("PATCH", "/api/admin/settings", self.owner, json={"default_model": "gpt-5"}).status_code, 403)
        self.assertEqual(self._req("PATCH", "/api/admin/settings", self.owner,
                                   json={"default_model": "gpt-5", "confirm_password": "Wrong99"}).status_code, 403)
        ok_set = self._req("PATCH", "/api/admin/settings", self.owner,
                           json={"default_model": "gpt-5", "confirm_password": "OwnerPass99"})
        self.assertEqual(ok_set.status_code, 200)
        self.assertEqual(ok_set.json()["default_model"], "gpt-5")
        # Admin can read but not update global settings
        self.assertEqual(self._req("GET", "/api/admin/settings", self.admin).status_code, 200)
        self.assertEqual(self._req("PATCH", "/api/admin/settings", self.admin,
                                   json={"default_model": "x", "confirm_password": "AdminPass99"}).status_code, 403)

        # Owner cannot be disabled or deleted
        self.assertEqual(self._req("POST", f"/api/admin/users/{self.owner['id']}/disable", self.admin).status_code, 403)
        self.assertEqual(self._req("POST", f"/api/admin/users/{self.owner['id']}/disable", self.owner).status_code, 403)
        self.assertEqual(self._req("DELETE", f"/api/admin/users/{self.owner['id']}", self.owner,
                                   json={"confirm_password": "OwnerPass99"}).status_code, 403)

        # Instant revocation pushes WS role_changed event to revoked admin
        with self.client.websocket_connect(
            ORIGIN.replace("https:", "wss:") + "/ws/user",
            headers={"Cookie": f"rt_session={self.admin['cookie']}", "Origin": ORIGIN},
        ) as ws:
            hello = ws.receive_json()
            self.assertEqual(hello["type"], "hello")
            r = self._req("PUT", f"/api/admin/users/{self.admin['id']}/role", self.owner,
                          json={"role": "member", "confirm_password": "OwnerPass99"})
            self.assertEqual(r.status_code, 200)
            evt = ws.receive_json()
            self.assertEqual(evt["type"], "role_changed")
            self.assertEqual(evt["new_role"], "member")
            self.assertTrue(evt["close_admin_ui"])

        # Re-promote admin, then test owner transfer (requires target confirmation; old owner becomes admin)
        self.assertEqual(self._req("PUT", f"/api/admin/users/{self.admin['id']}/role", self.owner,
                                   json={"role": "admin", "confirm_password": "OwnerPass99"}).status_code, 200)
        t_init = self._req("POST", "/api/admin/owner/transfer", self.owner,
                           json={"target_user_id": self.admin["id"], "confirm_password": "OwnerPass99"})
        self.assertEqual(t_init.status_code, 200)
        # Wrong person cannot accept
        self.assertEqual(self._req("POST", "/api/admin/owner/transfer/accept", self.alice).status_code, 403)
        # Target confirms -> becomes owner, old owner becomes admin
        t_acc = self._req("POST", "/api/admin/owner/transfer/accept", self.admin)
        self.assertEqual(t_acc.status_code, 200)
        self.assertEqual(t_acc.json()["new_owner"]["role"], "owner")
        self.assertEqual(t_acc.json()["former_owner"]["role"], "admin")

    def test_budgets_audit_and_room_delete_rules(self):
        # Owner sets team budget 200 & per-user cap 100
        self.assertEqual(self._req("PATCH", "/api/admin/budgets", self.admin, json={"team_budget_cny": 500}).status_code, 403)
        self.assertEqual(self._req("PATCH", "/api/admin/budgets", self.owner,
                                   json={"team_budget_cny": 200, "per_user_limit_cny": 100}).status_code, 200)
        # Admin can set alice within limits, cannot exceed per_user_cap or team_budget
        self.assertEqual(self._req("PUT", f"/api/admin/users/{self.alice['id']}/budget", self.admin,
                                   json={"monthly_limit_cny": 100}).status_code, 200)
        self.assertEqual(self._req("PUT", f"/api/admin/users/{self.bob['id']}/budget", self.admin,
                                   json={"monthly_limit_cny": 120}).status_code, 403)
        self.assertEqual(self._req("PUT", f"/api/admin/users/{self.bob['id']}/budget", self.admin,
                                   json={"monthly_limit_cny": 100}).status_code, 200)
        # Adding more to admin would exceed team_budget=200
        self.assertEqual(self._req("PUT", f"/api/admin/users/{self.admin['id']}/budget", self.admin,
                                   json={"monthly_limit_cny": 10}).status_code, 403)

        # Audit logs: owner/admin view all, member views own, only owner exports, nobody deletes
        self.assertEqual(self._req("GET", "/api/audit-logs", self.alice).status_code, 200)
        self.assertEqual(self._req("GET", "/api/audit-logs/export", self.admin).status_code, 403)
        self.assertEqual(self._req("GET", "/api/audit-logs/export", self.alice).status_code, 403)
        self.assertEqual(self._req("GET", "/api/audit-logs/export?format=csv", self.owner).status_code, 200)
        self.assertEqual(self._req("DELETE", "/api/audit-logs", self.owner).status_code, 403)

        # Delete other's room: admin forbidden, owner requires confirm=true
        rm, _ = self._room(self.alice, guests=(self.admin,))
        self.assertEqual(self._req("DELETE", f"/api/sessions/{rm['id']}", self.admin).status_code, 403)
        self.assertEqual(self._req("DELETE", f"/api/sessions/{rm['id']}", self.owner).status_code, 400)
        self.assertEqual(self._req("DELETE", f"/api/sessions/{rm['id']}?confirm=true", self.owner).status_code, 403)
        self.assertEqual(self._req("DELETE", f"/api/sessions/{rm['id']}?confirm=true", self.owner,
                                   json={"confirm_password": "OwnerPass99"}).status_code, 204)

    def test_account_based_approval_cross_device_sync_concurrency_and_high_risk_reauth(self):
        # Alice creates room with Admin inside; Owner is NOT in room; Bob is NOT in room
        rm, ag = self._room(self.alice, guests=(self.admin,))
        # Alice creates a high-risk approval (git_push)
        ap = self._req("POST", f"/api/sessions/{rm['id']}/approvals", self.alice, json={
            "kind": "git_push", "risk": "high", "title": "Push main", "command": "git push origin main",
        }).json()
        self.assertTrue(ap["require_reauth"])

        # Owner CAN view and decide even though not in room; high-risk approval requires password
        self.assertEqual(self._req("GET", f"/api/sessions/{rm['id']}/approvals", self.owner).status_code, 200)
        self.assertEqual(
            self._req("POST", f"/api/sessions/{rm['id']}/approvals/{ap['id']}/decide", self.owner,
                      json={"decision": "approve"}).status_code,
            403,
        )

        # Alice logs in on a second device (iPhone) and listens on /ws/user from Windows
        r_phone = self.client.post(
            "/api/auth/login",
            headers={"User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1"},
            json={"username": "alice_u", "password": "AlicePass99"},
        )
        alice_phone = {"cookie": r_phone.cookies.get("rt_session")}
        self.client.cookies.clear()

        with self.client.websocket_connect(
            ORIGIN.replace("https:", "wss:") + "/ws/user",
            headers={"Cookie": f"rt_session={self.alice['cookie']}", "Origin": ORIGIN},
        ) as ws:
            ws.receive_json()  # hello
            # Approve from iPhone with confirm_password
            dec = self._req("POST", f"/api/sessions/{rm['id']}/approvals/{ap['id']}/decide", alice_phone,
                            json={"decision": "approve", "confirm_password": "AlicePass99"})
            self.assertEqual(dec.status_code, 200, dec.text)
            body = dec.json()
            self.assertEqual(body["decided_device"], "iPhone · Safari")
            self.assertEqual(body["decided_by"], self.alice["id"])
            # Windows receives approval_synced event
            sync = ws.receive_json()
            self.assertEqual(sync["type"], "approval_synced")
            self.assertEqual(sync["decided_device"], "iPhone · Safari")

        # Second attempt returns 409 with who & device info
        dup = self._req("POST", f"/api/sessions/{rm['id']}/approvals/{ap['id']}/decide", self.admin,
                        json={"decision": "approve", "confirm_password": "AdminPass99"})
        self.assertEqual(dup.status_code, 409)
        self.assertIn("iPhone · Safari", dup.json()["error"]["message"])
        self.assertEqual(dup.json()["error"]["detail"]["decided_device"], "iPhone · Safari")

        # Admin CANNOT decide approval in a room admin is NOT a member of
        rm2, _ = self._room(self.bob)
        ap2 = self._req("POST", f"/api/sessions/{rm2['id']}/approvals", self.bob, json={
            "kind": "shell_command", "risk": "low", "title": "Run lint", "command": "ruff check",
        }).json()
        self.assertEqual(self._req("POST", f"/api/sessions/{rm2['id']}/approvals/{ap2['id']}/decide", self.admin,
                                   json={"decision": "approve"}).status_code, 404)
        # Owner CAN decide in rm2!
        self.assertEqual(self._req("POST", f"/api/sessions/{rm2['id']}/approvals/{ap2['id']}/decide", self.owner,
                                   json={"decision": "approve"}).status_code, 200)
