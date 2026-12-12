import json
from functools import wraps
from threading import RLock
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from uuid import uuid4

from sqlalchemy import URL, create_engine


TEAM_TIMEZONE = timezone(timedelta(hours=8))


def now():
    return datetime.now(TEAM_TIMEZONE)


def new_id(prefix):
    return f"{prefix}_{uuid4().hex}"


def money(value):
    return Decimal(str(value)).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)


def serialized(method):
    @wraps(method)
    def call(self, *args, **kwargs):
        with self._lock:
            return method(self, *args, **kwargs)
    return call


class Store:
    def __init__(self, path):
        if path != ":memory:":
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        self._lock = RLock()
        self._tx_depth = 0
        self.engine = create_engine(
            URL.create("sqlite", database=path),
            connect_args={"check_same_thread": False},
        )
        self.conn = self.engine.connect()
        self.conn.exec_driver_sql("PRAGMA journal_mode=WAL")
        schema = """
            CREATE TABLE IF NOT EXISTS records (
                collection TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL,
                PRIMARY KEY (collection, key)
            );
            CREATE TABLE IF NOT EXISTS messages (
                room TEXT NOT NULL, seq INTEGER NOT NULL, value TEXT NOT NULL,
                PRIMARY KEY (room, seq)
            );
            CREATE TABLE IF NOT EXISTS agent_run_events (
                run_id TEXT NOT NULL, seq INTEGER NOT NULL, value TEXT NOT NULL,
                PRIMARY KEY (run_id, seq)
            );
            CREATE TABLE IF NOT EXISTS room_events (
                room TEXT NOT NULL,
                seq INTEGER NOT NULL,
                type TEXT NOT NULL,
                visibility TEXT NOT NULL DEFAULT 'room',
                value TEXT NOT NULL,
                created_at TEXT NOT NULL,
                PRIMARY KEY (room, seq)
            );
            CREATE INDEX IF NOT EXISTS room_events_created ON room_events(created_at);
            CREATE TABLE IF NOT EXISTS charges (
                id INTEGER PRIMARY KEY, date TEXT NOT NULL, room TEXT NOT NULL,
                member TEXT NOT NULL, user TEXT NOT NULL, amount INTEGER NOT NULL,
                tokens_in INTEGER NOT NULL, tokens_out INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS charges_date ON charges(date);
            CREATE INDEX IF NOT EXISTS records_session
                ON records(collection, json_extract(value, '$.session_id'));
            CREATE INDEX IF NOT EXISTS records_usage_agent ON records(
                COALESCE(json_extract(value, '$.billed_agent_id'), json_extract(value, '$.agent_id'))
            ) WHERE collection='wb_usage';
            CREATE INDEX IF NOT EXISTS records_pending_tasks
                ON records(json_extract(value, '$.status')) WHERE collection='wb_tasks';
            CREATE INDEX IF NOT EXISTS records_link_room
                ON records(collection, json_extract(value, '$.room_id'))
                WHERE collection IN ('links', 'link_jobs', 'wb_memory');
            CREATE TABLE IF NOT EXISTS audit_logs (
                id TEXT PRIMARY KEY,
                at TEXT NOT NULL,
                actor_id TEXT NOT NULL,
                actor_name TEXT NOT NULL,
                actor_role TEXT NOT NULL,
                action TEXT NOT NULL,
                target_type TEXT NOT NULL,
                target_id TEXT NOT NULL,
                detail TEXT NOT NULL,
                ip TEXT NOT NULL,
                device_name TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS audit_logs_at ON audit_logs(at);
            CREATE INDEX IF NOT EXISTS audit_logs_actor ON audit_logs(actor_id);
            -- test_runs 是已删除的合并验证留下的表，保留以免改动已有数据，不再写入
            CREATE TABLE IF NOT EXISTS test_runs (
                id TEXT PRIMARY KEY,
                session_id TEXT NOT NULL,
                worktree_id TEXT,
                target_ref TEXT NOT NULL,
                source_ref TEXT NOT NULL,
                base_sha TEXT NOT NULL,
                head_sha TEXT NOT NULL,
                candidate_sha TEXT,
                recipe TEXT NOT NULL,
                verdict TEXT NOT NULL CHECK (verdict IN ('passed', 'failed', 'conflict')),
                detail TEXT NOT NULL,
                tested_without_suite INTEGER NOT NULL DEFAULT 0,
                created_by TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS test_runs_session ON test_runs(session_id, created_at);
        """
        for statement in schema.strip().rstrip(";").split(";"):
            self.conn.exec_driver_sql(statement)
        self.conn.commit()

    @contextmanager
    def transaction(self):
        # SQLAlchemy starts a logical transaction for reads too. Writes start
        # an explicit SQLite transaction so all related changes commit together.
        with self._lock:
            if self.conn.in_transaction():
                self.conn.rollback()
            with self.conn.begin():
                self.conn.exec_driver_sql("BEGIN IMMEDIATE")
                self._tx_depth += 1
                try:
                    yield
                finally:
                    self._tx_depth -= 1

    @serialized
    def close(self):
        self.conn.close()
        self.engine.dispose()

    @serialized
    def get(self, collection, key):
        row = self.conn.exec_driver_sql(
            "SELECT value FROM records WHERE collection=? AND key=?", (collection, key),
        ).fetchone()
        return json.loads(row[0]) if row else None

    @serialized
    def list(self, collection):
        return [json.loads(row[0]) for row in self.conn.exec_driver_sql(
            "SELECT value FROM records WHERE collection=? ORDER BY rowid", (collection,),
        )]

    @serialized
    def room_records(self, collection, room):
        return [json.loads(row[0]) for row in self.conn.exec_driver_sql(
            "SELECT value FROM records WHERE collection=? AND json_extract(value, '$.session_id')=? ORDER BY rowid",
            (collection, room),
        )]

    @serialized
    def agent_usage(self, agent):
        return [json.loads(row[0]) for row in self.conn.exec_driver_sql(
            "SELECT value FROM records WHERE collection='wb_usage' AND "
            "COALESCE(json_extract(value, '$.billed_agent_id'), json_extract(value, '$.agent_id'))=?",
            (agent,),
        )]

    @serialized
    def link_records(self, collection, room):
        return [json.loads(row[0]) for row in self.conn.exec_driver_sql(
            "SELECT value FROM records WHERE collection IN ('links', 'link_jobs', 'wb_memory') "
            "AND collection=? AND json_extract(value, '$.room_id')=? ORDER BY rowid",
            (collection, room),
        )]

    @serialized
    def pending_tasks(self):
        return [json.loads(row[0]) for row in self.conn.exec_driver_sql(
            "SELECT value FROM records WHERE collection='wb_tasks' "
            "AND json_extract(value, '$.status') IN ('queued','waiting') ORDER BY rowid"
        )]

    @serialized
    def room_memory(self, room, owner=None):
        return [json.loads(row[0]) for row in self.conn.exec_driver_sql(
            "SELECT value FROM records WHERE collection='wb_memory' AND ("
            "json_extract(value, '$.room_id')=? OR (json_extract(value, '$.scope')='user' "
            "AND json_extract(value, '$.owner_id')=?)) ORDER BY rowid",
            (room, owner),
        )]

    @serialized
    def put(self, collection, key, value):
        self.conn.exec_driver_sql(
            "INSERT INTO records VALUES (?, ?, ?) ON CONFLICT(collection,key) DO UPDATE SET value=excluded.value",
            (collection, key, json.dumps(value, ensure_ascii=False)),
        )

    @serialized
    def delete(self, collection, key):
        self.conn.exec_driver_sql("DELETE FROM records WHERE collection=? AND key=?", (collection, key))

    @serialized
    def messages(self, room, last_seq=0):
        return [json.loads(row[0]) for row in self.conn.exec_driver_sql(
            "SELECT value FROM messages WHERE room=? AND seq>? ORDER BY seq", (room, last_seq),
        )]

    @serialized
    def append_run_event(self, run_id, event):
        self.conn.exec_driver_sql("INSERT INTO agent_run_events VALUES (?, ?, ?)",
                                  (run_id, event["seq"], json.dumps(event, ensure_ascii=False)))

    @serialized
    def run_events(self, run_id, after_seq=0, limit=200):
        rows = self.conn.exec_driver_sql(
            "SELECT value FROM agent_run_events WHERE run_id=? AND seq>? ORDER BY seq LIMIT ?",
            (run_id, after_seq, limit))
        return [json.loads(row[0]) for row in rows]

    @serialized
    def delete_run_events(self, run_id):
        self.conn.exec_driver_sql("DELETE FROM agent_run_events WHERE run_id=?", (run_id,))

    @serialized
    def append_room_event(self, room, event_type, payload, visibility="room", created_at=None, max_keep=5000):
        created = created_at or now().isoformat()

        def _insert():
            row = self.conn.exec_driver_sql(
                "SELECT COALESCE(MAX(seq), 0) + 1 FROM room_events WHERE room=?",
                (room,),
            ).fetchone()
            seq = int(row[0])
            stored = dict(payload, seq=seq)
            self.conn.exec_driver_sql(
                "INSERT INTO room_events (room, seq, type, visibility, value, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (room, seq, event_type, visibility, json.dumps(stored, ensure_ascii=False), created),
            )
            if max_keep and seq > max_keep:
                self.conn.exec_driver_sql(
                    "DELETE FROM room_events WHERE room=? AND seq<=?",
                    (room, seq - max_keep),
                )
            return seq

        if self._tx_depth > 0:
            return _insert()
        with self.transaction():
            return _insert()

    @serialized
    def room_seq_bounds(self, room):
        row = self.conn.exec_driver_sql(
            "SELECT MIN(seq), MAX(seq) FROM room_events WHERE room=?",
            (room,),
        ).fetchone()
        if not row or row[1] is None:
            return 0, 0
        return int(row[0]), int(row[1])

    @serialized
    def room_events_after(self, room, after_seq=0, limit=200, uid=None):
        if uid is None:
            rows = self.conn.exec_driver_sql(
                "SELECT value FROM room_events WHERE room=? AND seq>? AND visibility='room' ORDER BY seq LIMIT ?",
                (room, after_seq, limit),
            ).fetchall()
        else:
            rows = self.conn.exec_driver_sql(
                "SELECT value FROM room_events WHERE room=? AND seq>? AND (visibility='room' OR visibility=?) "
                "ORDER BY seq LIMIT ?",
                (room, after_seq, f"user:{uid}", limit),
            ).fetchall()
        return [json.loads(row[0]) for row in rows]

    @serialized
    def delete_room_events(self, room):
        self.conn.exec_driver_sql("DELETE FROM room_events WHERE room=?", (room,))

    @serialized
    def put_message(self, message):
        self.conn.exec_driver_sql(
            "INSERT INTO messages VALUES (?, ?, ?) ON CONFLICT(room,seq) DO UPDATE SET value=excluded.value",
            (message["room_id"], message["seq"], json.dumps(message, ensure_ascii=False)),
        )

    @serialized
    def delete_room(self, room):
        with self.transaction():
            for collection in ("rooms", "room_members", "room_states", "room_summaries"):
                self.delete(collection, room)
            self.conn.exec_driver_sql("DELETE FROM messages WHERE room=?", (room,))
            self.conn.exec_driver_sql(
                "DELETE FROM records WHERE collection IN ('links', 'link_jobs') AND json_extract(value, '$.room_id')=?",
                (room,),
            )

    @serialized
    def charge(self, room, user, member, usage):
        amount = int(money(usage.cost_cny or 0) * 10000)
        self.conn.exec_driver_sql(
            "INSERT INTO charges(date,room,member,user,amount,tokens_in,tokens_out) VALUES (?,?,?,?,?,?,?)",
            (now().date().isoformat(), room, member, user, amount, usage.tokens_in, usage.tokens_out),
        )

    @serialized
    def charges(self, since=""):
        return self.conn.exec_driver_sql(
            "SELECT date, room, member, user, amount, tokens_in, tokens_out FROM charges WHERE date>=? ORDER BY date",
            (since,),
        ).fetchall()

    @serialized
    def monthly_cost(self, *, user=None, member=None):
        month = now().date().replace(day=1).isoformat()
        amount = self.conn.exec_driver_sql(
            "SELECT COALESCE(SUM(amount),0) FROM charges WHERE date>=? "
            "AND (? IS NULL OR user=?) AND (? IS NULL OR member=?)",
            (month, user, user, member, member),
        ).fetchone()[0]
        return Decimal(amount) / 10000

    @serialized
    def append_audit(
        self,
        *,
        actor_id: str,
        actor_name: str,
        actor_role: str,
        action: str,
        target_type: str = "",
        target_id: str = "",
        detail: dict | None = None,
        ip: str = "",
        device_name: str = "",
    ):
        entry = dict(
            id=new_id("aud"),
            at=now().isoformat(),
            actor_id=actor_id,
            actor_name=actor_name,
            actor_role=actor_role,
            action=action,
            target_type=target_type,
            target_id=target_id,
            detail=detail or {},
            ip=ip or "",
            device_name=device_name or "",
        )
        self.conn.exec_driver_sql(
            "INSERT INTO audit_logs (id,at,actor_id,actor_name,actor_role,action,target_type,target_id,detail,ip,device_name) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (
                entry["id"], entry["at"], entry["actor_id"], entry["actor_name"], entry["actor_role"],
                entry["action"], entry["target_type"], entry["target_id"],
                json.dumps(entry["detail"], ensure_ascii=False), entry["ip"], entry["device_name"],
            ),
        )
        return entry

    @serialized
    def list_audit_logs(self, *, user_id: str | None = None, limit: int = 200):
        if user_id is None:
            rows = self.conn.exec_driver_sql(
                "SELECT id,at,actor_id,actor_name,actor_role,action,target_type,target_id,detail,ip,device_name "
                "FROM audit_logs ORDER BY rowid DESC LIMIT ?",
                (limit,),
            ).fetchall()
        else:
            rows = self.conn.exec_driver_sql(
                "SELECT id,at,actor_id,actor_name,actor_role,action,target_type,target_id,detail,ip,device_name "
                "FROM audit_logs WHERE actor_id=? OR (target_type='user' AND target_id=?) "
                "ORDER BY rowid DESC LIMIT ?",
                (user_id, user_id, limit),
            ).fetchall()
        return [
            dict(
                id=row[0], at=row[1], actor_id=row[2], actor_name=row[3], actor_role=row[4],
                action=row[5], target_type=row[6], target_id=row[7],
                detail=json.loads(row[8]), ip=row[9], device_name=row[10],
            )
            for row in rows
        ]
