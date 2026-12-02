from datetime import datetime
import re

from .db import now


MEMORY_FIELDS = ("id", "scope", "kind", "content", "source", "created_at", "updated_at",
                 "expires_at", "superseded_by", "pinned", "confirmed", "confirmed_by")


def memory_item(record, *, can_edit=True):
    item = {field: record.get(field) for field in MEMORY_FIELDS}
    item["can_edit"] = can_edit
    if item["confirmed"] is None:
        item["confirmed"] = True
    return item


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
                items=[memory_item(item, can_edit=uid in {item["owner_id"], owner_id}) for item in reversed(records)],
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
