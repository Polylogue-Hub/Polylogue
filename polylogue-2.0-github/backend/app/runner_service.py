"""State transitions execute inside the caller's Store transaction. Publish only after commit."""
from datetime import datetime, timedelta
from hashlib import sha256
import json
import re
from urllib.parse import quote

from .auth import ApiError
from .db import new_id
from .workbench_state import can_call_agent, public

RUNS = "wb_agent_runs"
RUNNERS = "wb_runners"
AGENTS = "wb_runner_agents"
LEASED = {"claimed", "running"}
ACTIVE = LEASED | {"queued"}
TTL = 60
MAX_EVENTS = 5000
VALID_BRANCH_RE = re.compile(r"^[A-Za-z0-9._/-]{1,160}$")


def normalize_branch_ref(branch: str) -> str:
    """Check a run's base branch and return it as refs/heads/<name>; raise ValueError if Git would reject it."""
    branch = (branch or "").strip()
    short = branch[len("refs/heads/"):] if branch.startswith("refs/heads/") else branch
    if (
        not short
        or not VALID_BRANCH_RE.fullmatch(short)
        or ".." in short
        or short.startswith(".")
        or short.endswith(".")
        or "//" in short
        or any(part.endswith(".lock") for part in short.split("/"))
        or short.startswith("/")
        or short.endswith("/")
        or short.startswith("-")
        or "/." in short
    ):
        raise ValueError(f"Invalid Git branch: {branch}")
    return f"refs/heads/{short}"


def online(runner, instant):
    seen = runner.get("last_seen_at")
    return bool(not runner["revoked_at"] and seen and
                instant - datetime.fromisoformat(seen) <= timedelta(seconds=45))


def active_model(db, room, model_id, uid):
    if not room or uid not in room["member_ids"] or room.get("agent_states", {}).get(model_id) != "active":
        return None
    model = db.get("wb_agents", model_id)
    return model if can_call_agent(room, model, uid) else None


def model_view(db, model_id, model):
    model = model or {}
    owner_id = model.get("owner_id")
    owner = (db.get("users", owner_id) or {}) if owner_id else {}
    return dict(id=model_id, name=model.get("name"), model=model.get("model"),
                owner_id=owner_id, owner_name=owner.get("name"))


def agent_view(db, agent, instant):
    owner = db.get("users", agent["owner_id"]) or {}
    runner = db.get(RUNNERS, agent["runner_id"]) or {}
    if runner.get("revoked_at"):
        runner = {}
    workspace = next((w for w in runner.get("workspaces", ()) if w["id"] == agent["workspace_id"]), {})
    model_id = agent.get("borrow_model_id")
    return dict(public(agent), owner_name=owner.get("name", agent["owner_id"]),
                runner_name=runner.get("name"), workspace_name=workspace.get("name"),
                remote_id=(workspace.get("remote") or {}).get("id"),
                online=bool(workspace and online(runner, instant)),
                borrow_model=model_view(db, model_id, db.get("wb_agents", model_id)) if model_id else None)


def room_agents(db, room, instant):
    return [agent_view(db, agent, instant) for agent in db.room_records(AGENTS, room["id"])
            if agent["owner_id"] in room["member_ids"]]


def handoff_dir(run):
    """Folder on the task branch for this task's handoff documents: handoff/<task number>."""
    return "handoff/" + run["work_branch"].rsplit("/", 1)[1]


def pushed(run):
    return bool(run["status"] == "succeeded" and (run.get("result") or {}).get("pushed"))


def pull_command(remote, branch):
    """One command per line; Windows PowerShell 5.1 cannot chain with "&&".

    The last line only fast-forwards: it brings an older local copy of the branch up to date
    and stops without changing anything when that copy has commits of its own.
    """
    return "\n".join([f"git fetch {remote} {branch}", f"git switch {branch}", "git merge --ff-only FETCH_HEAD"])


def handoff(run):
    """What another member needs to take the task over. None until the branch is on the remote."""
    if not pushed(run):
        return None
    result, branch = run["result"], run["work_branch"]
    # The name this server sent to the Runner, never the one the Runner reported back.
    remote = run.get("_remote") or "origin"
    compare = None
    if (run.get("remote_id") or "").startswith("github.com/"):
        # Opens GitHub's "new pull request" page; nothing is created until the member confirms there.
        compare = (f"https://{quote(run['remote_id'], safe='/')}/compare/"
                   f"{quote(run['base_ref'], safe='/')}...{quote(branch, safe='/')}?expand=1")
    return dict(path=result.get("handoff_path"),
                pull_command=pull_command(remote, branch), compare_url=compare)


def view(run):
    """A run as members see it."""
    agent_fields = {key: run.get(key) for key in ("agent_id", "agent_name", "agent_role")}
    return public(run) | agent_fields | {
        "handoff": handoff(run),
        "borrowed_model": run.get("borrowed_model"),
        "active_files": run.get("active_files", []),
        "file_overlaps": run.get("file_overlaps", []),
    }


def _pinned_room_memory(db, rid, limit=5, max_chars=800):
    items = []
    total = 0
    for entry in db.room_memory(rid):
        if entry.get("scope") != "session" or entry.get("room_id") != rid:
            continue
        if not entry.get("pinned") or not entry.get("confirmed", True):
            continue
        if entry.get("deleted_at") or entry.get("superseded_by"):
            continue
        text = (entry.get("content") or "").strip()
        if not text:
            continue
        line = f"- [{entry.get('kind', 'fact')}] {text[:200]}"
        if total + len(line) > max_chars:
            break
        items.append(line)
        total += len(line)
        if len(items) >= limit:
            break
    return items


def continuity_hint(run, db):
    """Compact cross-turn continuity summary and pinned room conventions (kept separate from user prompt)."""
    if db is None:
        return ""
    sections = []
    if prev_id := run.get("continue_from"):
        prev = db.get(RUNS, prev_id)
        if prev:
            res = prev.get("result") or {}
            prev_actor = prev.get("agent_name") or prev.get("created_by_name") or "上一位成员"
            lines = [
                "【跨轮次延续上下文】",
                f"- 接手自：{prev.get('created_by_name', '未知')}（{prev_actor}）",
                f"- 任务分支：{prev.get('work_branch', '')}",
            ]
            if res.get("handoff_path"):
                lines.append(f"- 交接文档：{res['handoff_path']}")
            if res.get("files_changed"):
                lines.append(f"- 上一轮改动：{res['files_changed']} 个文件（+{res.get('additions', 0)} / -{res.get('deletions', 0)}）")
            sections.append("\n".join(lines))
    pinned = _pinned_room_memory(db, run["session_id"])
    if pinned:
        sections.append("【房间置顶共享约定】\n" + "\n".join(pinned))
    return "\n\n".join(sections)


def instructed(run):
    prompt = run["prompt"]
    if not run.get("agent_name"):
        return prompt
    return f"{prompt}\n\n---\n你在这个任务里的角色：{run['agent_name']}\n分工说明：\n{run['agent_role']}"


def room_runs(db, rid, limit):
    return [view(r) for r in reversed(db.room_records(RUNS, rid)[-limit:])]


def save(db, run, notices, changed=True):
    db.put(RUNS, run["id"], run)
    if changed:
        notices.append((run["session_id"], {"type": "agent_run", "agent_run": view(run)}))


def count_memory_write(db, run):
    run["_memory_writes"] = run.get("_memory_writes", 0) + 1
    db.put(RUNS, run["id"], run)


def event(db, run, instant, notices, kind, **fields):
    # Reserve the last slot for the terminal event.
    if run["last_seq"] >= MAX_EVENTS - (kind != "run.terminal"):
        run["events_truncated"] = True
        return
    run["last_seq"] += 1
    value = dict(fields, type=kind, at=instant.isoformat(), seq=run["last_seq"])
    db.append_run_event(run["id"], value)
    notices.append((run["session_id"], dict(type="agent_run_event", agent_run_id=run["id"], event=value)))


def continuation(db, rid, ident, workspace):
    """The run a new run may continue, after the checks of plan 4.3."""
    previous = db.get(RUNS, ident)
    if not previous or previous["session_id"] != rid or not pushed(previous):
        raise ApiError(400, "continue_unavailable", "Only a succeeded run of this room whose branch was pushed can be continued")
    remote = workspace.get("remote") or {}
    if not previous.get("remote_id") or remote.get("id") != previous["remote_id"]:
        raise ApiError(400, "workspace_remote_mismatch", "The workspace is not a clone of the repository that run was pushed to")
    return previous


def queued(db, room, user, runner, workspace, spec, instant, notices, previous=None, *, agent=None,
           borrowed_model=None):
    ident = new_id("arun")
    remote = workspace.get("remote") or {}
    run = dict(spec, id=ident, session_id=room["id"], created_by=user["id"], created_by_name=user["name"],
               agent_id=agent["id"] if agent else None, agent_name=agent["name"] if agent else None,
               agent_role=agent["role"] if agent else None,
               runner_id=runner["id"], runner_owner_id=runner["owner_id"], runner_name=runner["name"],
               workspace_id=workspace["id"], workspace_name=workspace["name"],
               remote_id=remote.get("id"), _remote=remote.get("name"),
               # One task, one branch: a continuing run commits to the branch of the task's first run.
               task_id=previous["task_id"] if previous else ident,
               continue_from=previous["id"] if previous else None,
               work_branch=previous["work_branch"] if previous else "polylogue/arun/" + ident[-8:],
               attempt=0, status="queued",
               error=None, result=None, usage=None, cancel_requested_at=None, cancel_requested_by=None,
               created_at=instant.isoformat(), claimed_at=None, started_at=None, finished_at=None,
               last_seq=0, events_truncated=False, active_files=[], file_overlaps=[],
               _lease=None, _last_client_seq=0, _memory_writes=0, _steers=[], _acked_steer_id=0, _notified_overlaps=[])
    if borrowed_model is not None:
        run.update(model=borrowed_model["model"], borrowed_model=borrowed_model, _model_requests=0)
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
        if run.get("borrowed_model") and "model" not in runner.get("features", ()):
            fail(db, run, "runner_outdated", instant, notices)
            continue
        attempt = run["attempt"] + 1
        run.update(status="claimed", claimed_at=instant.isoformat(), attempt=attempt,
                   _lease=dict(fencing_token=attempt, expires_at=(instant + timedelta(seconds=TTL)).isoformat()))
        event(db, run, instant, notices, "run.claimed", runner_name=runner["name"], attempt=attempt)
        save(db, run, notices)
        fields = "id session_id driver model workspace_id base_ref work_branch policy attempt".split()
        job = {k: run[k] for k in fields}
        job["prompt"] = instructed(run)
        if hint := continuity_hint(run, db):
            job["continuity_hint"] = hint
        # Only a Runner that negotiated "publish" reports a remote, so only it receives these.
        if run.get("remote_id") and run["policy"].get("mode") == "workspace_write":
            job["publish"] = {"remote": run["_remote"], "continue": bool(run.get("continue_from"))}
            job["handoff"] = dict(dir=handoff_dir(run), author=run["created_by_name"])
        return dict(agent_run=job, lease=dict(fencing_token=attempt, ttl_s=TTL))
    return {"agent_run": None}


def verify_lease(run, token, instant):
    lease = run.get("_lease")
    if not lease or lease["fencing_token"] != token or datetime.fromisoformat(lease["expires_at"]) <= instant:
        raise ApiError(409, "lease_lost", "The lease has expired or is no longer current")


def gap(expected):
    return ApiError(409, "seq_gap", "Unexpected event sequence", {"expected": expected})


def _track_file_overlaps(db, run, touched_paths, instant, notices):
    if not touched_paths:
        return False
    existing = list(run.get("active_files") or ())
    merged = sorted(set(existing) | set(touched_paths))
    changed = merged != existing
    run["active_files"] = merged
    notified = set(run.get("_notified_overlaps") or ())
    for other in db.room_records(RUNS, run["session_id"]):
        if other["id"] == run["id"] or other["status"] not in LEASED:
            continue
        overlap = sorted(set(merged) & set(other.get("active_files") or ()))
        if not overlap:
            continue
        new_paths = [p for p in overlap if f"{other['id']}:{p}" not in notified]
        if not new_paths:
            continue
        for p in new_paths:
            notified.add(f"{other['id']}:{p}")
        alert = dict(
            paths=new_paths,
            at=instant.isoformat(),
            runs=[
                dict(id=r["id"], agent_name=r.get("agent_name"), created_by_name=r.get("created_by_name"),
                     work_branch=r.get("work_branch"))
                for r in (run, other)
            ],
        )
        run.setdefault("file_overlaps", []).append(alert)
        other.setdefault("file_overlaps", []).append(alert)
        other.setdefault("_notified_overlaps", [])
        for p in new_paths:
            key = f"{run['id']}:{p}"
            if key not in other["_notified_overlaps"]:
                other["_notified_overlaps"].append(key)
        save(db, other, notices, changed=True)
        notices.append((run["session_id"], dict(type="file_overlap", **alert)))
        changed = True
    run["_notified_overlaps"] = sorted(notified)
    return changed


def events(db, run, batch, instant, notices):
    verify_lease(run, batch["fencing_token"], instant)
    previous = run["status"], run["events_truncated"]
    files_changed = False
    for value in batch["events"]:
        seq = value["client_seq"]
        if seq <= run["_last_client_seq"]:
            continue
        if seq != run["_last_client_seq"] + 1:
            raise gap(run["_last_client_seq"] + 1)
        if value["type"] == "run.started" and run["status"] == "claimed":
            run.update(status="running", started_at=instant.isoformat())
        if value["type"] in ("item.started", "item.completed"):
            item = value.get("item") or {}
            if item.get("kind") == "file_change" and item.get("files"):
                paths = [entry["path"] for entry in item["files"] if entry.get("path")]
                if _track_file_overlaps(db, run, paths, instant, notices):
                    files_changed = True
        fields = {k: v for k, v in value.items() if k not in {"type", "client_seq", "seq", "at"}}
        event(db, run, instant, notices, value["type"], **fields)
        run["_last_client_seq"] = seq
    for delta in batch["deltas"]:
        notices.append((run["session_id"], dict(delta, type="agent_run_delta", agent_run_id=run["id"])))
    acked_steer = batch.get("acked_steer_id")
    if acked_steer is not None and acked_steer > run.get("_acked_steer_id", 0):
        run["_acked_steer_id"] = acked_steer
    run["_lease"]["expires_at"] = (instant + timedelta(seconds=TTL)).isoformat()
    save(db, run, notices, changed=files_changed or previous != (run["status"], run["events_truncated"]))
    pending_steers = [
        dict(id=st["id"], message=st["message"], by_name=st["by_name"])
        for st in run.get("_steers", ())
        if st["id"] > run.get("_acked_steer_id", 0)
    ]
    return dict(acked_client_seq=run["_last_client_seq"], cancel_requested=bool(run["cancel_requested_at"]),
                lease_ttl_s=TTL, steers=pending_steers)


def steer(db, run, user, message, instant, notices):
    if run["status"] not in LEASED:
        raise ApiError(409, "run_not_running", "Only an active running task can be steered")
    steers = run.setdefault("_steers", [])
    if len(steers) >= 20:
        raise ApiError(409, "too_many_steers", "Too many mid-run steering instructions for one run")
    steer_id = (steers[-1]["id"] if steers else 0) + 1
    entry = dict(id=steer_id, message=message, by=user["id"], by_name=user["name"], at=instant.isoformat())
    steers.append(entry)
    event(db, run, instant, notices, "run.steer_requested", steer_id=steer_id, message=message,
          by=user["id"], by_name=user["name"])
    save(db, run, notices)
    return dict(steer_id=steer_id, agent_run=view(run))


def complete(db, run, payload, instant, notices):
    digest = sha256(json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    if run.get("_completion"):
        if payload["fencing_token"] != run["attempt"]:
            raise ApiError(409, "lease_lost", "Stale lease")
        if digest != run["_completion"]:
            raise ApiError(409, "run_closed", "Different result already recorded")
        return view(run)
    verify_lease(run, payload["fencing_token"], instant)
    if payload["last_client_seq"] != run["_last_client_seq"]:
        raise gap(run["_last_client_seq"] + 1)
    if payload["status"] == "succeeded" and run["status"] != "running":
        raise ApiError(409, "not_started", "Missing run.started")
    run.update(result=payload["result"], usage=payload["usage"], _completion=digest)
    terminal(db, run, payload["status"], payload["error"], instant, notices)
    return view(run)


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
    return view(run)


def purge_room_agent_runs(db, rid):
    for run in db.room_records(RUNS, rid):
        db.delete_run_events(run["id"])
        db.delete(RUNS, run["id"])
    for agent in db.room_records(AGENTS, rid):
        db.delete(AGENTS, agent["id"])
