"""State transitions execute inside the caller's Store transaction. Publish only after commit."""
from datetime import datetime, timedelta
from hashlib import sha256
import json

from .auth import ApiError
from .db import new_id
from .workbench_state import public

RUNS = "wb_agent_runs"
RUNNERS = "wb_runners"
LEASED = {"claimed", "running"}
ACTIVE = LEASED | {"queued"}
TTL = 60
MAX_EVENTS = 5000


def online(runner, instant):
    seen = runner.get("last_seen_at")
    return bool(not runner["revoked_at"] and seen and
                instant - datetime.fromisoformat(seen) <= timedelta(seconds=45))


def room_runs(db, rid, limit):
    return [public(r) for r in reversed(db.room_records(RUNS, rid)[-limit:])]


def save(db, run, notices, changed=True):
    db.put(RUNS, run["id"], run)
    if changed:
        notices.append((run["session_id"], {"type": "agent_run", "agent_run": public(run)}))


def event(db, run, instant, notices, kind, **fields):
    # Reserve the last slot for the terminal event.
    if run["last_seq"] >= MAX_EVENTS - (kind != "run.terminal"):
        run["events_truncated"] = True
        return
    run["last_seq"] += 1
    value = dict(fields, type=kind, at=instant.isoformat(), seq=run["last_seq"])
    db.append_run_event(run["id"], value)
    notices.append((run["session_id"], dict(type="agent_run_event", agent_run_id=run["id"], event=value)))


def queued(db, room, user, runner, workspace, spec, instant, notices):
    ident = new_id("arun")
    run = dict(spec, id=ident, session_id=room["id"], created_by=user["id"], created_by_name=user["name"],
               runner_id=runner["id"], runner_owner_id=runner["owner_id"], runner_name=runner["name"],
               workspace_id=workspace["id"], workspace_name=workspace["name"],
               work_branch="polylogue/arun/" + ident[-8:], attempt=0, status="queued",
               error=None, result=None, usage=None, cancel_requested_at=None, cancel_requested_by=None,
               created_at=instant.isoformat(), claimed_at=None, started_at=None, finished_at=None,
               last_seq=0, events_truncated=False, _lease=None, _last_client_seq=0)
    event(db, run, instant, notices, "run.queued")
    save(db, run, notices)
    return run


def terminal(db, run, status, error, instant, notices):
    run.update(status=status, error=error, finished_at=instant.isoformat(), _lease=None)
    event(db, run, instant, notices, "run.terminal", status=status, error=error)
    save(db, run, notices)


def fail(db, run, code, instant, notices):
    terminal(db, run, "failed", {"code": code, "message": code}, instant, notices)


def expire(db, run, instant, notices):
    if run["status"] in LEASED and datetime.fromisoformat(run["_lease"]["expires_at"]) <= instant:
        fail(db, run, "runner_lost", instant, notices)
    elif run["status"] == "queued" and instant - datetime.fromisoformat(run["created_at"]) >= timedelta(minutes=10):
        fail(db, run, "not_claimed", instant, notices)


def reap(db, instant):
    notices = []
    with db.transaction():
        for run in db.list(RUNS):
            expire(db, run, instant, notices)
    return notices


def claim(db, runner, instant, notices):
    owned = [r for r in db.list(RUNS) if r["runner_id"] == runner["id"]]
    for run in owned:
        expire(db, run, instant, notices)
    if sum(r["status"] in LEASED for r in owned) >= runner["slots"]:
        return {"agent_run": None}
    for run in owned:
        if run["status"] != "queued":
            continue
        room = db.get("wb_rooms", run["session_id"]) or {}
        if run["created_by"] not in room.get("member_ids", ()):
            continue
        attempt = run["attempt"] + 1
        run.update(status="claimed", claimed_at=instant.isoformat(), attempt=attempt,
                   _lease=dict(fencing_token=attempt, expires_at=(instant + timedelta(seconds=TTL)).isoformat()))
        event(db, run, instant, notices, "run.claimed", runner_name=runner["name"], attempt=attempt)
        save(db, run, notices)
        fields = "id session_id driver model prompt workspace_id base_ref work_branch policy attempt".split()
        return dict(agent_run={k: run[k] for k in fields}, lease=dict(fencing_token=attempt, ttl_s=TTL))
    return {"agent_run": None}


def verify_lease(run, token, instant):
    lease = run.get("_lease")
    if not lease or lease["fencing_token"] != token or datetime.fromisoformat(lease["expires_at"]) <= instant:
        raise ApiError(409, "lease_lost", "The lease has expired or is no longer current")


def gap(expected):
    return ApiError(409, "seq_gap", "Unexpected event sequence", {"expected": expected})


def events(db, run, batch, instant, notices):
    verify_lease(run, batch["fencing_token"], instant)
    previous = run["status"], run["events_truncated"]
    for value in batch["events"]:
        seq = value["client_seq"]
        if seq <= run["_last_client_seq"]:
            continue
        if seq != run["_last_client_seq"] + 1:
            raise gap(run["_last_client_seq"] + 1)
        if value["type"] == "run.started" and run["status"] == "claimed":
            run.update(status="running", started_at=instant.isoformat())
        fields = {k: v for k, v in value.items() if k not in {"type", "client_seq", "seq", "at"}}
        event(db, run, instant, notices, value["type"], **fields)
        run["_last_client_seq"] = seq
    for delta in batch["deltas"]:
        notices.append((run["session_id"], dict(delta, type="agent_run_delta", agent_run_id=run["id"])))
    run["_lease"]["expires_at"] = (instant + timedelta(seconds=TTL)).isoformat()
    save(db, run, notices, changed=previous != (run["status"], run["events_truncated"]))
    return dict(acked_client_seq=run["_last_client_seq"], cancel_requested=bool(run["cancel_requested_at"]),
                lease_ttl_s=TTL)


def complete(db, run, payload, instant, notices):
    digest = sha256(json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    if run.get("_completion"):
        if payload["fencing_token"] != run["attempt"]:
            raise ApiError(409, "lease_lost", "Stale lease")
        if digest != run["_completion"]:
            raise ApiError(409, "run_closed", "Different result already recorded")
        return public(run)
    verify_lease(run, payload["fencing_token"], instant)
    if payload["last_client_seq"] != run["_last_client_seq"]:
        raise gap(run["_last_client_seq"] + 1)
    if payload["status"] == "succeeded" and run["status"] != "running":
        raise ApiError(409, "not_started", "Missing run.started")
    run.update(result=payload["result"], usage=payload["usage"], _completion=digest)
    terminal(db, run, payload["status"], payload["error"], instant, notices)
    return public(run)


def cancel(db, run, user, instant, notices):
    if run["status"] not in ACTIVE:
        raise ApiError(409, "run_closed", "Run already finished")
    if not run["cancel_requested_at"]:
        run.update(cancel_requested_at=instant.isoformat(), cancel_requested_by=user["id"])
        event(db, run, instant, notices, "run.cancel_requested", by=user["id"])
        if run["status"] == "queued":
            terminal(db, run, "cancelled", None, instant, notices)
        else:
            save(db, run, notices)
    return public(run)


def purge_room_agent_runs(db, rid):
    for run in db.room_records(RUNS, rid):
        db.delete_run_events(run["id"])
        db.delete(RUNS, run["id"])
