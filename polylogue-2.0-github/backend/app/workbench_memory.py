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


def memory_terms(query):
    return set(re.findall(r"[a-z0-9]+|[\u3400-\u9fff]", query.casefold()))


def memory_score(item, terms):
    content = item["content"].casefold()
    return sum(term in content for term in terms)


def memory_context(items, query):
    terms = memory_terms(query)
    live = [item for item in items if current(item) and is_confirmed(item)]
    pinned = [item for item in live if item["pinned"]][-8:]
    other = sorted(
        (item for item in live if not item["pinned"]),
        key=lambda item: (memory_score(item, terms), item["updated_at"]),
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


TOOL_CATALOG = {'tools': [{'name': 'memory_search',
            'description': '在本房间的共享记忆里查找条目。共享记忆由房间成员和各自的 Agent 共同维护，内容是项目知识、任务规划、技术决策和执行成果。不给 query '
                           '时列出最近的条目。content 超过 300 个字符会截断，完整内容用 memory_read 读取。',
            'input_schema': {'type': 'object',
                             'additionalProperties': False,
                             'properties': {'query': {'type': 'string', 'maxLength': 200},
                                            'kind': {'type': 'string',
                                                     'enum': ['fact',
                                                              'preference',
                                                              'decision',
                                                              'todo',
                                                              'summary']},
                                            'limit': {'type': 'integer', 'minimum': 1, 'maximum': 50}}}},
           {'name': 'memory_read',
            'description': '按 id 读取一条共享记忆的完整内容、当前版本号和最后修改者。',
            'input_schema': {'type': 'object',
                             'additionalProperties': False,
                             'required': ['id'],
                             'properties': {'id': {'type': 'string'}}}},
           {'name': 'memory_write',
            'description': '向本房间的共享记忆新增一条。一条只写一件事，写成不看上下文也能读懂的完整句子。kind：fact 是项目知识与事实，decision '
                           '是技术决策与约定，todo 是任务规划与待办，summary 是执行成果与结论，preference 是偏好。不要写入密钥、令牌或本机路径。',
            'input_schema': {'type': 'object',
                             'additionalProperties': False,
                             'required': ['kind', 'content'],
                             'properties': {'kind': {'type': 'string',
                                                     'enum': ['fact',
                                                              'preference',
                                                              'decision',
                                                              'todo',
                                                              'summary']},
                                            'content': {'type': 'string',
                                                        'minLength': 1,
                                                        'maxLength': 5000}}}},
           {'name': 'memory_update',
            'description': '修改一条共享记忆的内容或类别，content 和 kind 至少给一个。version '
                           '填你读到的版本号；这一条在此期间被改过时会失败，重新读取后再改。只能修改发起这次运行的成员（及其 Agent）创建的条目，房主可以修改全部；can_edit '
                           '为 false 的条目请另写一条。',
            'input_schema': {'type': 'object',
                             'additionalProperties': False,
                             'required': ['id', 'version'],
                             'properties': {'id': {'type': 'string'},
                                            'version': {'type': 'integer', 'minimum': 1},
                                            'content': {'type': 'string',
                                                        'minLength': 1,
                                                        'maxLength': 5000},
                                            'kind': {'type': 'string',
                                                     'enum': ['fact',
                                                              'preference',
                                                              'decision',
                                                              'todo',
                                                              'summary']}}}},
           {'name': 'memory_delete',
            'description': '删除一条共享记忆，规则同 memory_update。删除会留下变更记录。',
            'input_schema': {'type': 'object',
                             'additionalProperties': False,
                             'required': ['id', 'version'],
                             'properties': {'id': {'type': 'string'},
                                            'version': {'type': 'integer', 'minimum': 1}}}}],
 'hint': '这个房间有共享记忆，可以用 memory_search、memory_read、memory_write、memory_update、memory_delete 读写。开始前先用 '
         'memory_search 查与任务有关的条目；任务中形成的技术决策、任务规划和执行结果，用 memory_write 记下来。'}
TOOL_SCHEMAS = {tool["name"]: tool["input_schema"] for tool in TOOL_CATALOG["tools"]}
MEMORY_WRITES = {"memory_write", "memory_update", "memory_delete"}
MAX_MEMORY_WRITES = 50


def shared_current(item, rid):
    return (item["room_id"] == rid and item["scope"] == "session"
            and current(item) and is_confirmed(item))


def shared_memories(db, rid):
    return [item for item in db.room_memory(rid) if shared_current(item, rid)]


def memory_author(item):
    return (item.get("source") or {}).get("author") or "团队"


def memory_summary(item):
    return dict(id=item["id"], kind=item["kind"], content=item["content"][:300],
                truncated=len(item["content"]) > 300, version=item.get("version", 1),
                pinned=item["pinned"], author=memory_author(item), updated_at=item["updated_at"])


def tool_item(item, editable):
    actor = item.get("updated_by")
    return dict(id=item["id"], kind=item["kind"], content=item["content"], version=item.get("version", 1),
                pinned=item["pinned"], author=memory_author(item),
                updated_by={key: actor[key] for key in ("user_name", "agent_name")} if actor else None,
                created_at=item["created_at"], updated_at=item["updated_at"], can_edit=editable)


def search_memories(db, rid, *, query="", kind=None, limit=20):
    items = [item for item in shared_memories(db, rid) if kind is None or item["kind"] == kind]
    if query:
        terms = memory_terms(query)
        scored = [(memory_score(item, terms), item) for item in items]
        ranked = sorted(((score, item) for score, item in scored if score),
                        key=lambda pair: (pair[0], pair[1]["updated_at"]), reverse=True)
        items = [item for _, item in ranked]
    else:
        items.sort(key=lambda item: (item["pinned"], item["updated_at"]), reverse=True)
    return dict(total=len(items), items=[memory_summary(item) for item in items[:limit]])


def validate_tool_arguments(name, schema, arguments):
    properties = schema["properties"]
    required = set(schema.get("required", ()))
    if arguments.keys() - properties.keys() or any(arguments.get(key) is None for key in required):
        return None

    cleaned = {}
    for key, value in arguments.items():
        if value is None:
            continue
        field = properties[key]
        if field["type"] == "integer":
            if type(value) is not int or value < field["minimum"] or value > field.get("maximum", value):
                return None
        else:
            if not isinstance(value, str):
                return None
            if key == "content":
                value = value.strip()
            if (not field.get("minLength", 0) <= len(value) <= field.get("maxLength", len(value))
                    or value not in field.get("enum", (value,))):
                return None
            if key == "query":
                value = value.strip()
        cleaned[key] = value
    if name == "memory_update" and cleaned.keys().isdisjoint({"content", "kind"}):
        return None
    return cleaned


def tool_failure(code, message):
    return dict(ok=False, error=dict(code=code, message=message)), None


def tool_success(result, changed=None):
    return dict(ok=True, result=result), changed


def call_memory_tool(db, room, run, name, arguments, instant):
    """Validate and apply one call inside the device route's transaction."""
    uid = run["created_by"]
    if not room or uid not in room["member_ids"]:
        return tool_failure("forbidden", "The member no longer has access to this room")
    schema = TOOL_SCHEMAS.get(name)
    if schema is None:
        return tool_failure("unknown_tool", "Unknown shared memory tool")
    args = validate_tool_arguments(name, schema, arguments)
    if args is None:
        return tool_failure("invalid_arguments", "Invalid shared memory tool arguments")
    if name in MEMORY_WRITES and run.get("_memory_writes", 0) >= MAX_MEMORY_WRITES:
        return tool_failure("limit", "This run reached the shared memory write limit")

    rid = room["id"]
    if name == "memory_search":
        return tool_success(search_memories(db, rid, **args))

    at = instant.isoformat()
    actor = memory_actor(uid, run["created_by_name"], agent_name=run.get("agent_name"), run_id=run["id"])
    if name == "memory_write":
        label = actor["agent_name"] or "Runner"
        item = dict(id=new_id("m"), room_id=rid, owner_id=uid, scope="session",
                    kind=args["kind"], content=args["content"],
                    source=dict(author=f"{label}（{actor['user_name']}）", run_id=run["id"]),
                    created_at=at, updated_at=at, expires_at=None, superseded_by=None,
                    pinned=False, confirmed=True, confirmed_by=None)
        create_memory(db, item, actor)
        return tool_success(dict(item=tool_item(item, True)), item)

    item = db.get("wb_memory", args["id"])
    if not item or not shared_current(item, rid):
        return tool_failure("not_found", "Shared memory entry was not found")
    editable = can_edit_memory(item, uid, room["owner_id"])
    if name == "memory_read":
        return tool_success(dict(item=tool_item(item, editable)))
    if not editable:
        return tool_failure("forbidden", "Only the entry owner or room owner can change this entry")
    version = item.get("version", 1)
    if args["version"] != version:
        return tool_failure("version_conflict", f"Current version is {version}; read the entry again")
    if name == "memory_delete":
        delete_memory(db, item, actor, at)
        return tool_success(dict(deleted=item["id"]), item)

    changes = {key: args[key] for key in ("content", "kind") if key in args and args[key] != item[key]}
    if changes:
        update_memory(db, item, changes, actor, at)
    return tool_success(dict(item=tool_item(item, True)), item if changes else None)
