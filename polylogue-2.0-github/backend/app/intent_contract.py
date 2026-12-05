"""WP4: OpenAPI interface intent declarations, conflict detection, and 4-combination verification.

Identifier format (v1, OpenAPI only):
    METHOD /path
    METHOD /path#field
    METHOD /path#field=enum_value
Example:
    GET /api/items#mode=detail
"""

from __future__ import annotations

from pathlib import Path
import re
from typing import Any

from .auth import ApiError
from .db import new_id, now
from .merge_verify import (
    MergeBlocked,
    Runner,
    docker_recipe_runner,
    fetch_mirror,
    git,
    normalize_branch_ref,
    revision,
    temp_worktree,
    try_revision,
)


HTTP_METHODS = ("GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS")
INTENT_REF_RE = re.compile(
    r"^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(/[^#\s]*)(?:#([A-Za-z0-9_.\-\[\]]+)(?:=([^\s#]+))?)?$",
    re.IGNORECASE,
)


def parse_api_ref(ref: str) -> tuple[str, str, str | None, str | None]:
    raw = (ref or "").strip()
    m = INTENT_REF_RE.fullmatch(raw)
    if not m:
        raise ApiError(
            400,
            "invalid_intent_ref",
            f"接口意图标识格式无效：{ref!r}（仅支持 OpenAPI 格式：METHOD /path[#field[=value]]）",
        )
    method = m.group(1).upper()
    path = m.group(2)
    field = m.group(3)
    enum_val = m.group(4)
    return method, path, field, enum_val


def normalize_api_ref(ref: str) -> str:
    method, path, field, enum_val = parse_api_ref(ref)
    base = f"{method} {path}"
    if field is None:
        return base
    if enum_val is None:
        return f"{base}#{field}"
    return f"{base}#{field}={enum_val}"


def normalize_intent_list(refs: list[str] | None) -> list[str]:
    if not refs:
        return []
    return list(dict.fromkeys(normalize_api_ref(r) for r in refs))


def refs_conflict(change_ref: str, use_ref: str) -> bool:
    """Return True if a declared `change_ref` affects a declared `use_ref`."""
    c_method, c_path, c_field, c_val = parse_api_ref(change_ref)
    u_method, u_path, u_field, u_val = parse_api_ref(use_ref)
    if c_method != u_method or c_path != u_path:
        return False
    # Changing/removing the whole operation affects all uses of it.
    if c_field is None:
        return True
    # Changing/removing a field affects uses of the whole operation? No, only uses of that field (or operation-wide).
    if u_field is None:
        return True
    if c_field != u_field:
        return False
    # Changing/removing the field affects any specific enum value on that field.
    if c_val is None or u_val is None:
        return True
    return c_val == u_val


# ==================== OpenAPI Diff Utility ====================


def _resolve_ref(spec: dict, node: Any, seen: set[str] | None = None) -> dict:
    if not isinstance(node, dict):
        return {}
    ref = node.get("$ref")
    if not isinstance(ref, str) or not ref.startswith("#/"):
        return node
    seen = seen or set()
    if ref in seen:
        return {}
    seen.add(ref)
    cur: Any = spec
    for part in ref[2:].split("/"):
        if isinstance(cur, dict) and part in cur:
            cur = cur[part]
        else:
            return {}
    return _resolve_ref(spec, cur, seen)


def _extract_schema_fields(spec: dict, schema: dict, prefix: str = "", ancestors=frozenset(), *, budget) -> dict[str, set[str]]:
    """Return mapping field_name -> set of enum string values (empty set if no enum)."""
    resolved = _resolve_ref(spec, schema)
    fields: dict[str, set[str]] = {}
    if not isinstance(resolved, dict):
        return fields
    if id(resolved) in ancestors:
        return fields
    ancestors = ancestors | {id(resolved)}
    props = resolved.get("properties")
    if isinstance(props, dict):
        for name, prop_schema in props.items():
            budget[0] -= 1
            if budget[0] < 0:
                raise ApiError(400, "spec_too_complex", "OpenAPI 引用展开后字段过多")
            full = f"{prefix}.{name}" if prefix else name
            prop = _resolve_ref(spec, prop_schema)
            enums = {str(v) for v in prop.get("enum", [])} if isinstance(prop.get("enum"), list) else set()
            fields[full] = enums
            if isinstance(prop.get("properties"), dict):
                fields.update(_extract_schema_fields(spec, prop, full, ancestors, budget=budget))
            elif isinstance(prop.get("items"), dict):
                item_prop = _resolve_ref(spec, prop["items"])
                if isinstance(item_prop.get("enum"), list):
                    fields[full] |= {str(v) for v in item_prop["enum"]}
                if isinstance(item_prop.get("properties"), dict):
                    fields.update(_extract_schema_fields(spec, item_prop, f"{full}[]", ancestors, budget=budget))
    elif isinstance(resolved.get("items"), dict):
        fields.update(_extract_schema_fields(spec, resolved["items"], prefix, ancestors, budget=budget))
    return fields


def _extract_operations(spec: dict) -> dict[str, dict[str, set[str]]]:
    """Return mapping 'METHOD /path' -> {field_or_param_name: set(enum_values)}."""
    ops: dict[str, dict[str, set[str]]] = {}
    budget = [50000]
    paths = spec.get("paths")
    if not isinstance(paths, dict):
        return ops
    for path, path_item in paths.items():
        if not isinstance(path_item, dict):
            continue
        common_params = path_item.get("parameters") or []
        for method_lower, op in path_item.items():
            method = method_lower.upper()
            if method not in HTTP_METHODS or not isinstance(op, dict):
                continue
            op_key = f"{method} {path}"
            fields: dict[str, set[str]] = {}
            # Parameters (query, path, header, cookie)
            for param in [*common_params, *(op.get("parameters") or [])]:
                param = _resolve_ref(spec, param)
                pname = param.get("name")
                if not isinstance(pname, str) or not pname:
                    continue
                pschema = _resolve_ref(spec, param.get("schema") or {})
                enums = {str(v) for v in pschema.get("enum", [])} if isinstance(pschema.get("enum"), list) else set()
                fields[pname] = fields.get(pname, set()) | enums
            # Request body (JSON)
            req_body = _resolve_ref(spec, op.get("requestBody") or {})
            for media in (req_body.get("content") or {}).values():
                if isinstance(media, dict) and isinstance(media.get("schema"), dict):
                    for fname, enums in _extract_schema_fields(spec, media["schema"], budget=budget).items():
                        fields[fname] = fields.get(fname, set()) | enums
            # Responses (JSON)
            for resp in (op.get("responses") or {}).values():
                resp = _resolve_ref(spec, resp)
                for media in (resp.get("content") or {}).values():
                    if isinstance(media, dict) and isinstance(media.get("schema"), dict):
                        for fname, enums in _extract_schema_fields(spec, media["schema"], budget=budget).items():
                            fields[fname] = fields.get(fname, set()) | enums
            ops[op_key] = fields
    return ops


def diff_openapi_changes(before_spec: dict, after_spec: dict) -> list[dict]:
    """Compute removed/renamed operations, fields/params, and enum values between two OpenAPI specs."""
    before_ops = _extract_operations(before_spec or {})
    after_ops = _extract_operations(after_spec or {})
    changes: list[dict] = []

    for op_key, before_fields in before_ops.items():
        if op_key not in after_ops:
            changes.append(dict(
                ref=normalize_api_ref(op_key),
                change="removed_operation",
                detail=f"接口 {op_key} 已删除或改名",
            ))
            continue
        after_fields = after_ops[op_key]
        for fname, before_enums in before_fields.items():
            if fname not in after_fields:
                changes.append(dict(
                    ref=normalize_api_ref(f"{op_key}#{fname}"),
                    change="removed_field",
                    detail=f"接口 {op_key} 的字段/参数 {fname} 已删除或改名",
                ))
                continue
            after_enums = after_fields[fname]
            for val in sorted(before_enums - after_enums):
                changes.append(dict(
                    ref=normalize_api_ref(f"{op_key}#{fname}={val}"),
                    change="removed_enum",
                    detail=f"接口 {op_key} 的 {fname} 移除了枚举值 {val!r}",
                ))
    return changes


def diff_openapi_change_refs(before_spec: dict, after_spec: dict) -> list[str]:
    return list(dict.fromkeys(item["ref"] for item in diff_openapi_changes(before_spec, after_spec)))


# ==================== Conflict Detection ====================


def detect_pair_conflicts(wt_a: dict, wt_b: dict) -> list[dict]:
    """Return list of matched (change, use) conflicts between two worktrees/tasks."""
    if wt_a["id"] == wt_b["id"]:
        return []
    matches = []
    a_changes = wt_a.get("intent_changes") or []
    a_uses = wt_a.get("intent_uses") or []
    b_changes = wt_b.get("intent_changes") or []
    b_uses = wt_b.get("intent_uses") or []

    for ch in a_changes:
        for us in b_uses:
            if refs_conflict(ch, us):
                matches.append(dict(
                    changer_id=wt_a["id"],
                    changer_branch=wt_a.get("worktree_branch", ""),
                    user_id_wt=wt_b["id"],
                    user_branch=wt_b.get("worktree_branch", ""),
                    change_ref=ch,
                    use_ref=us,
                ))
    for ch in b_changes:
        for us in a_uses:
            if refs_conflict(ch, us):
                matches.append(dict(
                    changer_id=wt_b["id"],
                    changer_branch=wt_b.get("worktree_branch", ""),
                    user_id_wt=wt_a["id"],
                    user_branch=wt_a.get("worktree_branch", ""),
                    change_ref=ch,
                    use_ref=us,
                ))
    return matches


def recompute_room_intent_alerts(worktrees: list[dict], instant: str) -> tuple[list[dict], list[dict]]:
    """Recompute reciprocal `intent_alerts` on all active worktrees in a room.

    Returns (updated_worktrees, conflict_pairs).
    """
    active = [w for w in worktrees if w.get("status") not in {"merged", "rejected"}]
    alerts_by_id: dict[str, list[dict]] = {w["id"]: [] for w in worktrees}
    pairs: list[dict] = []

    for i in range(len(active)):
        for j in range(i + 1, len(active)):
            a, b = active[i], active[j]
            matches = detect_pair_conflicts(a, b)
            if not matches:
                continue
            pairs.append(dict(worktree_a_id=a["id"], worktree_b_id=b["id"], matches=matches))
            for m in matches:
                summary = (
                    f"{m['changer_branch']} 声明修改 {m['change_ref']}，"
                    f"可能影响 {m['user_branch']} 依赖的 {m['use_ref']}"
                )
                alerts_by_id[a["id"]].append(dict(
                    peer_worktree_id=b["id"],
                    peer_branch=b.get("worktree_branch", ""),
                    change_ref=m["change_ref"],
                    use_ref=m["use_ref"],
                    role="changer" if m["changer_id"] == a["id"] else "consumer",
                    summary=summary,
                    detected_at=instant,
                ))
                alerts_by_id[b["id"]].append(dict(
                    peer_worktree_id=a["id"],
                    peer_branch=a.get("worktree_branch", ""),
                    change_ref=m["change_ref"],
                    use_ref=m["use_ref"],
                    role="changer" if m["changer_id"] == b["id"] else "consumer",
                    summary=summary,
                    detected_at=instant,
                ))

    changed = []
    for w in worktrees:
        new_alerts = alerts_by_id.get(w["id"], [])
        if w.get("intent_alerts") != new_alerts:
            w["intent_alerts"] = new_alerts
            changed.append(w)
    return changed, pairs


# ==================== 4-Combination Verification ====================


def _run_combo_case(
    repo: Path,
    base_sha: str,
    branches_to_merge: list[str],
    test_command: str,
    runner: Runner | None,
) -> dict:
    with temp_worktree(repo, base_sha, detached=True) as tree:
        for branch_sha in branches_to_merge:
            merge = git(tree, "merge", "--no-ff", "--no-edit", branch_sha, check=False)
            if merge.returncode != 0:
                conflicts = git(tree, "diff", "--name-only", "--diff-filter=U", check=False).stdout.decode(
                    "utf-8", errors="replace"
                ).strip()
                return dict(
                    verdict="conflict",
                    candidate_sha=None,
                    output=conflicts or "Git 合并冲突",
                )
        candidate = revision(tree, "HEAD")
        cmd = (test_command or "").strip()
        if not cmd:
            return dict(
                verdict="passed",
                candidate_sha=candidate,
                output="合并成功（未跑测试：未配置测试配方）",
            )
        exec_fn = runner or docker_recipe_runner()
        try:
            passed, output = exec_fn(tree, cmd)
            return dict(
                verdict="passed" if passed else "failed",
                candidate_sha=candidate,
                output=output or ("测试通过" if passed else "测试失败"),
            )
        except Exception as exc:
            return dict(verdict="failed", candidate_sha=candidate, output=f"测试执行异常：{exc}")


def verify_conflict_pair(
    repo: Path,
    *,
    session_id: str,
    wt_a: dict,
    wt_b: dict,
    base_branch: str = "main",
    test_command: str = "",
    runner: Runner | None = None,
    created_by: str = "system",
    fetch: bool = False,
) -> dict:
    """Run 4-combination verification (baseline, only_a, only_b, both) ONLY for a declared conflicting pair."""
    matches = detect_pair_conflicts(wt_a, wt_b)
    if not matches:
        raise ApiError(
            400,
            "no_declared_conflict",
            "组合验证只针对存在接口意图冲突的一对任务执行，请先声明双方冲突的 uses/changes",
        )
    repo = Path(repo).resolve()
    if fetch:
        fetch_mirror(repo)

    base_ref = normalize_branch_ref(base_branch)
    ref_a = normalize_branch_ref(wt_a["worktree_branch"])
    ref_b = normalize_branch_ref(wt_b["worktree_branch"])

    base_sha = try_revision(repo, base_ref)
    sha_a = try_revision(repo, ref_a)
    sha_b = try_revision(repo, ref_b)
    if not base_sha or not sha_a or not sha_b:
        raise MergeBlocked("基准分支或任务分支在镜像仓库中不存在", code="branch_not_found")

    combos = {
        "baseline": _run_combo_case(repo, base_sha, [], test_command, runner),
        "only_a": _run_combo_case(repo, base_sha, [sha_a], test_command, runner),
        "only_b": _run_combo_case(repo, base_sha, [sha_b], test_command, runner),
        "both": _run_combo_case(repo, base_sha, [sha_a, sha_b], test_command, runner),
    }

    interaction_failure = (
        combos["baseline"]["verdict"] == "passed"
        and combos["only_a"]["verdict"] == "passed"
        and combos["only_b"]["verdict"] == "passed"
        and combos["both"]["verdict"] != "passed"
    )
    reproducible_failure = combos["both"]["output"] if combos["both"]["verdict"] != "passed" else ""

    return dict(
        id=new_id("cmb"),
        session_id=session_id,
        worktree_a_id=wt_a["id"],
        worktree_a_branch=wt_a["worktree_branch"],
        worktree_b_id=wt_b["id"],
        worktree_b_branch=wt_b["worktree_branch"],
        base_branch=base_branch,
        base_sha=base_sha,
        head_a_sha=sha_a,
        head_b_sha=sha_b,
        matches=matches,
        combinations=combos,
        interaction_failure=interaction_failure,
        reproducible_failure=reproducible_failure,
        advisory_note="接口意图声明仅作提前提醒，最终合入以真实合并后的完整测试为准",
        created_by=created_by,
        created_at=now().isoformat(),
    )
