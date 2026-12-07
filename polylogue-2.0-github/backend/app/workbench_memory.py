from datetime import datetime
import re

from .db import new_id, now


MEMORY_FIELDS = ("id", "scope", "kind", "content", "source", "created_at", "updated_at",
                 "expires_at", "superseded_by", "pinned", "confirmed", "confirmed_by", "version", "updated_by")
MEMORY_HISTORY = "wb_memory_history"


def memory_item(record, *, can_edit=True):
    item = {field: record.get(field) for field in MEMORY_FIELDS}
    item["can_edit"] = can_edit
    item["version"] = record.get("version", 1)
    if item["confirmed"] is None:
        item["confirmed"] = True
    return item


def memory_actor(user_id, user_name, *, agent_name=None, run_id=None):
    return dict(user_id=user_id, user_name=user_name, agent_name=agent_name, run_id=run_id)


def can_edit_memory(item, uid, room_owner_id):
    return uid == item["owner_id"] or (item["scope"] == "session" and uid == room_owner_id)


def memory_history(db, rid, memory_id, limit):
    changes = reversed(db.room_records(MEMORY_HISTORY, rid))
    return sorted((change for change in changes if memory_id is None or change["memory_id"] == memory_id),
                  key=lambda change: change["at"], reverse=True)[:limit]


def record_change(db, item, action, actor, at):
    if item["scope"] == "session":
        change = dict(id=new_id("mh"), session_id=item["room_id"], memory_id=item["id"],
                      version=item.get("version", 1), action=action, kind=item["kind"],
                      content=item["content"], at=at, by=actor)
        db.put(MEMORY_HISTORY, change["id"], change)


def restore_memory_predecessor(db, item, at):
    if item["scope"] == "session":
        for older in db.room_memory(item["room_id"]):
            if older.get("superseded_by") == item["id"]:
                older.update(superseded_by=None, updated_at=at)
                db.put("wb_memory", older["id"], older)


def save_memory(db, item):
    if item.get("confirmed") is False:
        restore_memory_predecessor(db, item, item["updated_at"])
    if item.get("confirmed") and item.get("_replaces"):
        old = db.get("wb_memory", item.pop("_replaces"))
        if (old and old["room_id"] == item["room_id"] and old["owner_id"] == item["owner_id"]
                and not old["pinned"] and not old["superseded_by"]):
            old.update(superseded_by=item["id"], updated_at=item["updated_at"])
            db.put("wb_memory", old["id"], old)
    db.put("wb_memory", item["id"], item)


def create_memory(db, item, actor):
    item.update(version=1, updated_by=actor)
    save_memory(db, item)
    record_change(db, item, "create", actor, item["updated_at"])


def update_memory(db, item, changes, actor, at):
    revised = any(field in changes and changes[field] != item[field] for field in ("content", "kind"))
    if revised:
        item.pop("_replaces", None)
        item.update(version=item.get("version", 1) + 1, updated_by=actor)
    item.update(changes, updated_at=at)
    save_memory(db, item)
    if revised:
        record_change(db, item, "update", actor, at)
    return revised


def delete_memory(db, item, actor, at):
    db.delete("wb_memory", item["id"])
    restore_memory_predecessor(db, item, at)
    record_change(db, item, "delete", actor, at)


def memory_changed(state, room, record):
    if record["scope"] == "user":
        for member_room in state.db.list("wb_rooms"):
            if record["owner_id"] in member_room["member_ids"]:
                state.send(member_room["id"], lambda viewer: dict(type="memory", memory=memory_view(
                    state, member_room["id"], viewer, owner_id=member_room["owner_id"])),
                    lambda viewer: viewer == record["owner_id"])
    else:
        state.send(room["id"], lambda viewer: dict(type="memory", memory=memory_view(
            state, room["id"], viewer, owner_id=room["owner_id"])))


def available_memory(state, rid, uid):
    return state.db.room_memory(rid, uid)


def current(item):
    return not item["superseded_by"] and (
        not item["expires_at"] or datetime.fromisoformat(item["expires_at"]) > now()
    )


def is_confirmed(item):
    return item.get("confirmed", True) is not False


def memory_context(items, query):
    terms = set(re.findall(r"[a-z0-9]+|[\u3400-\u9fff]", query.casefold()))
    live = [item for item in items if current(item) and is_confirmed(item)]
    pinned = [item for item in live if item["pinned"]][-8:]
    other = sorted(
        (item for item in live if not item["pinned"]),
        key=lambda item: (sum(term in item["content"].casefold() for term in terms), item["updated_at"]),
        reverse=True,
    )
    return "\n".join(f"- {item['content'][:500]}" for item in pinned + other[:8])[:8000]


def memory_view(state, rid, uid, *, owner_id=None):
    records = available_memory(state, rid, uid)
    active = sorted((item for item in records if current(item) and is_confirmed(item)),
                    key=lambda item: item["updated_at"], reverse=True)
    static = [item["content"] for item in active if item["kind"] in {"fact", "preference"}][:6]
    dynamic = [item["content"] for item in active if item["kind"] not in {"fact", "preference"}][:6]
    return dict(profile=dict(static=static, dynamic=dynamic, updated_at=active[0]["updated_at"] if active else None),
                items=[memory_item(item, can_edit=can_edit_memory(item, uid, owner_id)) for item in reversed(records)],
                context_tokens=(len(memory_context(records, "")) + 2) // 3)


def markdown_text(value):
    return re.sub(r"([!#&()*+.<>\[\]_`{}|~\\-])", r"\\\1", " ".join(value.split()))


def export_memory_markdown(state, room):
    confirmed = [item for item in state.db.room_memory(room["id"])
                 if item["scope"] == "session" and current(item) and is_confirmed(item)]
    lines = [
        f"# POLYLOGUE · {markdown_text(room['title'])}",
        "",
        f"- 仓库：{markdown_text(room.get('repo_name') or '未绑定')}",
        f"- 基准分支：{markdown_text(room.get('base_branch') or 'main')}",
        f"- 导出时间：{now().isoformat(timespec='seconds')}",
        "",
    ]

    def section(title, items, *, checkbox=False):
        lines.append(f"## {title}")
        lines.append("")
        if not items:
            lines.append("_暂无条目_")
            lines.append("")
            return
        for item in items:
            pin = "（置顶）" if item.get("pinned") else ""
            author = (item.get("source") or {}).get("author") or "团队"
            prefix = "- [ ] " if checkbox else "- "
            lines.append(f"{prefix}{markdown_text(item['content'])}{pin}（来源：{markdown_text(author)}）")
        lines.append("")

    conventions = [i for i in confirmed if i["kind"] in {"decision", "preference"}]
    facts = [i for i in confirmed if i["kind"] in {"fact", "summary"}]
    todos = [i for i in confirmed if i["kind"] == "todo"]

    section("长期架构约定与决策", sorted(conventions, key=lambda x: (not x.get("pinned"), x["updated_at"])))
    section("项目事实与上下文摘要", sorted(facts, key=lambda x: (not x.get("pinned"), x["updated_at"])))
    section("待办事项", todos, checkbox=True)
    return "\n".join(lines).strip() + "\n"
