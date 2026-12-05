"""WP1 tests: registration, password rules & Argon2id, sessions, rate limiting, reset, CLI, legacy migration."""

from contextlib import ExitStack
from datetime import timedelta
import io
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.auth import PASSWORD_HASHER, migrate_auth_data, new_user
from app.cli import main as cli_main
from app.config import Settings
from app.db import Store, now
from app.main import create_app


ORIGIN = "https://polylogue.test"


class AuthWP1Tests(TestCase):
    def setUp(self):
        self.stack = self.enterContext(ExitStack())
        self.settings = Settings(database=":memory:", admin_code="TABLE2", fake=True, legacy_login_days=30)
        self.app = create_app(self.settings)
        self.client = self.stack.enter_context(TestClient(self.app, base_url=ORIGIN))

    def _register(self, invite_code, username, name, password, *, ua="Mozilla/5.0 (Windows NT 10.0) Chrome/120.0"):
        resp = self.client.post(
            "/api/auth/register",
            headers={"User-Agent": ua},
            json={"invite_code": invite_code, "username": username, "name": name, "password": password},
        )
        return resp

    def test_register_password_rules_blacklist_and_argon2id(self):
        # Too short
        r = self._register("TABLE2", "owner_one", "Owner", "Aa123")
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json()["error"]["code"], "weak_password")
        # Missing uppercase
        r = self._register("TABLE2", "owner_one", "Owner", "abcdef1")
        self.assertEqual(r.status_code, 400)
        # Missing digit
        r = self._register("TABLE2", "owner_one", "Owner", "Abcdefg")
        self.assertEqual(r.status_code, 400)
        # Blacklisted weak password (case-insensitive)
        for weak in ("Abc123", "Passw0rd", "Qwerty1", "Admin123"):
            r = self._register("TABLE2", "owner_one", "Owner", weak)
            self.assertEqual(r.status_code, 400, weak)
            self.assertIn("常见弱密码", r.json()["error"]["message"])
        # Invalid username
        r = self._register("TABLE2", "ab", "Owner", "ValidPass99")
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json()["error"]["code"], "invalid_username")
        r = self._register("TABLE2", "bad-name!", "Owner", "ValidPass99")
        self.assertEqual(r.status_code, 400)

        # Valid owner registration
        r = self._register("TABLE2", "owner_one", "主管理员", "ValidPass99")
        self.assertEqual(r.status_code, 201)
        body = r.json()
        self.assertEqual(body["role"], "owner")
        self.assertEqual(body["username"], "owner_one")
        self.assertNotIn("_password_hash", body)

        # Verify Argon2id storage parameters (>= 19 MiB, t>=2, p=1)
        stored = self.app.state.db.get("users", body["id"])
        pwd_hash = stored["_password_hash"]
        self.assertTrue(pwd_hash.startswith("$argon2id$"))
        self.assertIn("m=19456", pwd_hash)
        self.assertIn("t=2", pwd_hash)
        self.assertIn("p=1", pwd_hash)
        self.assertGreaterEqual(PASSWORD_HASHER.memory_cost, 19456)
        self.assertGreaterEqual(PASSWORD_HASHER.time_cost, 2)

        # Second use of initial admin invite code must fail
        self.client.cookies.clear()
        r2 = self._register("TABLE2", "owner_two", "Second", "ValidPass99")
        self.assertEqual(r2.status_code, 400)
        self.assertEqual(r2.json()["error"]["code"], "invite_used")

    def test_multi_device_sessions_sliding_expiry_and_password_change_revokes_others(self):
        r = self._register("TABLE2", "alice_dev", "Alice", "AlicePass88", ua="Mozilla/5.0 (Windows NT 10.0) Chrome/121.0")
        self.assertEqual(r.status_code, 201)
        win_cookie = r.cookies.get("rt_session")
        self.client.cookies.clear()

        # Login from iPhone
        r_phone = self.client.post(
            "/api/auth/login",
            headers={"User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) AppleWebKit/605.1.15 Safari/604.1"},
            json={"username": "alice_dev", "password": "AlicePass88"},
        )
        self.assertEqual(r_phone.status_code, 200)
        iphone_cookie = r_phone.cookies.get("rt_session")
        self.client.cookies.clear()

        # Login from macOS
        r_mac = self.client.post(
            "/api/auth/login",
            headers={"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Safari/605.1.15"},
            json={"username": "alice_dev", "password": "AlicePass88"},
        )
        self.assertEqual(r_mac.status_code, 200)
        mac_cookie = r_mac.cookies.get("rt_session")
        self.client.cookies.clear()

        active = self.client.get("/api/users", headers={"Cookie": f"rt_session={win_cookie}"})
        self.assertIn("Max-Age=2592000", active.headers["set-cookie"])
        self.client.cookies.clear()

        # List sessions from Windows
        sessions = self.client.get("/api/auth/sessions", headers={"Cookie": f"rt_session={win_cookie}"}).json()
        self.assertEqual(len(sessions), 3)
        devices = {s["device_name"] for s in sessions}
        self.assertIn("Windows · Chrome", devices)
        self.assertIn("iPhone · Safari", devices)
        self.assertIn("macOS · Safari", devices)
        self.assertEqual(sum(1 for s in sessions if s["current"]), 1)

        # Logout specific device (macOS)
        mac_sess = next(s for s in sessions if s["device_name"] == "macOS · Safari")
        del_r = self.client.delete(f"/api/auth/sessions/{mac_sess['id']}", headers={"Cookie": f"rt_session={win_cookie}"})
        self.assertEqual(del_r.status_code, 204)
        self.assertEqual(self.client.get("/api/auth/me", headers={"Cookie": f"rt_session={mac_cookie}"}).status_code, 401)
        self.assertEqual(self.client.get("/api/auth/me", headers={"Cookie": f"rt_session={iphone_cookie}"}).status_code, 200)

        # Sliding expiry check: simulate 29 days idle still valid and extends; 31 days expired
        db = self.app.state.db
        all_s = db.list("sessions")
        win_raw = next(s for s in all_s if s["device_name"] == "Windows · Chrome")
        old_exp = (now() + timedelta(days=1)).isoformat()
        win_raw["expires_at"] = old_exp
        with db.transaction():
            db.put("sessions", win_raw["token_hash"], win_raw)
        self.assertEqual(self.client.get("/api/auth/me", headers={"Cookie": f"rt_session={win_cookie}"}).status_code, 200)
        refreshed = db.get("sessions", win_raw["token_hash"])
        self.assertGreater(refreshed["expires_at"], old_exp)

        # Change password -> revokes iPhone session, keeps current Windows session
        ch = self.client.post(
            "/api/auth/password",
            headers={"Cookie": f"rt_session={win_cookie}"},
            json={"current_password": "AlicePass88", "new_password": "NewAlice99", "confirm_password": "NewAlice99"},
        )
        self.assertEqual(ch.status_code, 200)
        self.assertEqual(ch.json()["revoked_other_sessions"], 1)
        self.assertEqual(self.client.get("/api/auth/me", headers={"Cookie": f"rt_session={iphone_cookie}"}).status_code, 401)
        self.assertEqual(self.client.get("/api/auth/me", headers={"Cookie": f"rt_session={win_cookie}"}).status_code, 200)

        # Expired session (>30 days) is rejected
        win_raw = db.get("sessions", win_raw["token_hash"])
        win_raw["expires_at"] = (now() - timedelta(seconds=1)).isoformat()
        with db.transaction():
            db.put("sessions", win_raw["token_hash"], win_raw)
        self.assertEqual(self.client.get("/api/auth/me", headers={"Cookie": f"rt_session={win_cookie}"}).status_code, 401)

    def test_login_rate_limit_progressive_backoff_and_uniform_error(self):
        self._register("TABLE2", "bob_user", "Bob", "BobPass77")
        self.client.cookies.clear()

        # Nonexistent user & wrong password return identical error message
        r_missing = self.client.post("/api/auth/login", json={"username": "no_such_user", "password": "Wrong123"})
        r_wrong = self.client.post("/api/auth/login", json={"username": "bob_user", "password": "Wrong123"})
        self.assertEqual(r_missing.status_code, 401)
        self.assertEqual(r_wrong.status_code, 401)
        self.assertEqual(r_missing.json()["error"]["message"], r_wrong.json()["error"]["message"])
        self.assertEqual(r_wrong.json()["error"]["message"], "用户名或密码错误")

        # Trigger backoff on 4th failure for bob_user
        for _ in range(3):
            self.client.post("/api/auth/login", json={"username": "bob_user", "password": "Wrong123"})
        r_limited = self.client.post("/api/auth/login", json={"username": "bob_user", "password": "BobPass77"})
        self.assertEqual(r_limited.status_code, 429)
        self.assertEqual(r_limited.json()["error"]["code"], "login_rate_limited")

    def test_legacy_migration_gate_and_expiry_window(self):
        # Seed a legacy pre-WP1 member bound to an old 6-char invite
        db = self.app.state.db
        legacy_user = new_user("LegacyAlice", role="member", needs_migration=True)
        with db.transaction():
            db.put("users", legacy_user["id"], legacy_user)
            db.put("invites", "ABC234", {
                "code": "ABC234", "note": "legacy", "created_at": now().isoformat(),
                "expires_at": None, "used_by": legacy_user["id"], "max_uses": 1, "uses": [],
            })

        # Legacy login succeeds during transition period and sets needs_migration=True
        r = self.client.post("/api/auth/login", json={"invite_code": "ABC234", "name": "LegacyAlice"})
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.json()["needs_migration"])
        cookie = r.cookies.get("rt_session")
        self.client.cookies.clear()

        # Before completing migration, normal APIs are blocked with 403 migration_required
        blocked = self.client.get("/api/users", headers={"Cookie": f"rt_session={cookie}"})
        self.assertEqual(blocked.status_code, 403)
        self.assertEqual(blocked.json()["error"]["code"], "migration_required")

        from starlette.websockets import WebSocketDisconnect
        for path in ("/ws/user", "/ws/sessions/migration-gate"):
            with self.client.websocket_connect(path, headers={"Cookie": f"rt_session={cookie}"}) as socket:
                with self.assertRaises(WebSocketDisconnect) as closed:
                    socket.receive_json()
                self.assertEqual(closed.exception.code, 4401)

        # Complete migration
        mig = self.client.post(
            "/api/auth/migrate",
            headers={"Cookie": f"rt_session={cookie}"},
            json={"username": "legacy_alice", "password": "Migrated99", "confirm_password": "Migrated99"},
        )
        self.assertEqual(mig.status_code, 200)
        self.assertFalse(mig.json()["needs_migration"])
        self.assertEqual(mig.json()["username"], "legacy_alice")

        # Now normal API works
        ok = self.client.get("/api/users", headers={"Cookie": f"rt_session={cookie}"})
        self.assertEqual(ok.status_code, 200)

        # Legacy login is now rejected for migrated account
        again = self.client.post("/api/auth/login", json={"invite_code": "ABC234", "name": "LegacyAlice"})
        self.assertEqual(again.status_code, 400)
        self.assertEqual(again.json()["error"]["code"], "already_migrated")

        # Expired transition window blocks legacy login with 410
        with db.transaction():
            db.put("settings", "legacy_login_started_at", (now() - timedelta(days=31)).isoformat())
        expired = self.client.post("/api/auth/login", json={"invite_code": "ABC234", "name": "LegacyAlice"})
        self.assertEqual(expired.status_code, 410)
        self.assertEqual(expired.json()["error"]["code"], "legacy_login_closed")

    def test_cli_reset_owner_and_one_time_reset_code(self):
        with TemporaryDirectory() as tmp:
            db_path = str(Path(tmp) / "test.db")
            settings = Settings(database=db_path, admin_code="TABLE2", fake=True)
            app = create_app(settings)
            with TestClient(app, base_url=ORIGIN) as client:
                r = client.post("/api/auth/register", json={
                    "invite_code": "TABLE2", "username": "boss", "name": "Boss", "password": "InitialPass99",
                })
                self.assertEqual(r.status_code, 201)
                old_cookie = r.cookies.get("rt_session")

            # Run CLI recovery command
            buf = io.StringIO()
            with patch("sys.stdout", buf):
                exit_code = cli_main(["reset-owner", "--db", db_path])
            self.assertEqual(exit_code, 0)
            out = buf.getvalue()
            code_line = next(line for line in out.splitlines() if "重置码:" in line)
            reset_code = code_line.split(":", 1)[1].strip()
            self.assertEqual(len(reset_code), 12)

            # Use reset code to reset password; audit written; old session invalidated; code is one-time
            app2 = create_app(settings)
            with TestClient(app2, base_url=ORIGIN) as client:
                res = client.post("/api/auth/reset-password", json={
                    "username": "boss", "reset_code": reset_code, "new_password": "Recovered99",
                })
                self.assertEqual(res.status_code, 200)
                # Old session revoked
                self.assertEqual(client.get("/api/auth/me", headers={"Cookie": f"rt_session={old_cookie}"}).status_code, 401)
                # Reuse reset code fails
                reuse = client.post("/api/auth/reset-password", json={
                    "username": "boss", "reset_code": reset_code, "new_password": "Recovered88",
                })
                self.assertEqual(reuse.status_code, 400)
                # New password logs in
                login_r = client.post("/api/auth/login", json={"username": "boss", "password": "Recovered99"})
                self.assertEqual(login_r.status_code, 200)
                # Audit log contains cli reset entry
                logs = client.get("/api/audit-logs").json()
                self.assertTrue(any(log["action"] == "owner.cli_reset_code" for log in logs))

    def test_startup_migration_converts_legacy_is_admin_to_role(self):
        db = Store(":memory:")
        self.addCleanup(db.close)
        with db.transaction():
            db.put("users", "u_boss", {"id": "u_boss", "name": "Boss", "short": "Bo", "color": "#fff", "is_admin": True})
            db.put("users", "u_sub", {"id": "u_sub", "name": "Sub", "short": "Su", "color": "#fff", "is_admin": True})
            db.put("users", "u_mem", {"id": "u_mem", "name": "Mem", "short": "Me", "color": "#fff", "is_admin": False})
            db.put("admin_binding", "TABLE2", {"used_by": "u_boss"})
        settings = Settings(database=":memory:", admin_code="TABLE2", fake=True)
        migrate_auth_data(db, settings)
        self.assertEqual(db.get("users", "u_boss")["role"], "owner")
        self.assertEqual(db.get("users", "u_sub")["role"], "admin")
        self.assertEqual(db.get("users", "u_mem")["role"], "member")
