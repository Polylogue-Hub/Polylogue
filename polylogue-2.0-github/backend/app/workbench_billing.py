import http.client
import json
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from threading import Lock
from time import monotonic
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener

from .auth import ApiError


FAN_HOST = "apikey.fan"
SHANGHAI = timezone(timedelta(hours=8))
METRICS = ("requests", "input_tokens", "output_tokens", "total_tokens",
           "cache_creation_tokens", "cache_read_tokens")
PRICING_FIELDS = ("provider_id", "channel", "model")
FAN_RATE_TTL = 6 * 60 * 60
FAN_PUBLISHED_MODEL_PRICES = {
    "gpt-6.2-sol": ("2", "10", "0.1"),
    "gpt-6.2-astra": ("8", "40", "0.4"),
}
_fan_rates = (0, [])
_fan_rate_lock = Lock()


def pricing_snapshot(agent):
    fields = {field: agent[field] for field in PRICING_FIELDS}
    if fan_agent(agent) and agent.get("fan_group_id"):
        fields.update(fan_group_id=agent["fan_group_id"], base_url=agent["base_url"])
    return fields


def fan_agent(agent):
    return (agent["provider_id"] == "apikey_fan" and agent["channel"] == "apikey_fan"
            and agent["base_url"] in {"https://api.apikey.fan/v1", "https://apikey.fan/v1"})


def interval(start: date | None, end: date | None):
    today = datetime.now(SHANGHAI).date()
    if start is None and end is None:
        return today - timedelta(days=29), today
    if start is None or end is None or end > today or not 0 <= (end - start).days < 90:
        raise ApiError(400, "invalid_billing_range", "请选择有效的账单日期，最长 90 天")
    return start, end


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def provider_get(path, key=None):
    headers = {"Accept": "application/json", "User-Agent": "Polylogue/2.0"}
    if key is not None:
        headers["Authorization"] = "Bearer " + key
    try:
        request = Request(f"https://{FAN_HOST}{path}", headers=headers, method="GET")
        with build_opener(NoRedirect()).open(request, timeout=12) as response:
            body = response.read(1_000_001)
            status = response.status
        if status != 200 or len(body) > 1_000_000:
            raise ValueError()
        data = json.loads(body, parse_float=Decimal)
        if isinstance(data, dict) and data.get("code") == 0 and "data" in data:
            return data["data"]
        return data
    except HTTPError as error:
        error.close()
        if key is not None and error.code in (401, 403):
            raise ApiError(502, "billing_key_rejected", "APIKEY.FAN 拒绝了该密钥的查询请求") from None
        if error.code == 429:
            raise ApiError(503, "billing_rate_limited", "APIKEY.FAN 查询过于频繁，请稍后重试") from None
        raise ApiError(502, "billing_unavailable", "APIKEY.FAN 暂时无法提供查询数据") from None
    except (URLError, OSError, ValueError, http.client.HTTPException):
        raise ApiError(502, "billing_unavailable", "暂时无法读取 APIKEY.FAN 数据，请稍后重试") from None


def decimal_value(value):
    if isinstance(value, bool) or not isinstance(value, (int, float, Decimal, str)) or len(str(value)) > 80:
        return None
    try:
        amount = Decimal(str(value))
        return amount if amount.is_finite() and 0 <= amount <= 10**15 and amount.adjusted() >= -24 else None
    except InvalidOperation:
        return None


def count(value):
    amount = decimal_value(value)
    return int(amount) if amount is not None and amount == amount.to_integral_value() else None


def report_row(item):
    metrics = {key: count(item.get(key)) for key in METRICS}
    if metrics["cache_creation_tokens"] is None:
        metrics["cache_creation_tokens"] = count(item.get("cache_write_tokens"))
    actual = decimal_value(item.get("actual_cost"))
    return {**metrics, "actual_cost_usd": format(actual, "f") if actual is not None else None}


def report_rows(items, label, aliases):
    rows = []
    for item in items if isinstance(items, list) else []:
        if not isinstance(item, dict):
            continue
        value = next((item[key] for key in aliases if isinstance(item.get(key), str) and item[key]), None)
        if value:
            rows.append({label: value[:100], **report_row(item)})
    return rows


def fan_usage(key, start, end):
    query = urlencode(dict(start_date=start.isoformat(), end_date=end.isoformat(),
                           days=(end - start).days + 1, timezone="Asia/Shanghai"))
    return provider_get("/v1/usage?" + query, key)


def fan_bill(key, start, end, *, usage=None):
    data = fan_usage(key, start, end) if usage is None else usage
    nested = data.get("usage") if isinstance(data, dict) else None
    total = data.get("total") if isinstance(data, dict) else None
    if isinstance(nested, dict):
        data = {**nested, **data}
        if not isinstance(total, dict):
            total = nested.get("total")
    if not isinstance(total, dict):
        raise ApiError(502, "billing_unavailable", "APIKEY.FAN 返回了无法识别的账单格式")
    return dict(start_date=start.isoformat(), end_date=end.isoformat(), total=report_row(total),
                daily=report_rows(data.get("daily_usage"), "date", ("date", "day", "created_at")),
                models=report_rows(data.get("model_stats"), "model", ("model",)))


def fan_groups():
    global _fan_rates
    with _fan_rate_lock:
        expires, data = _fan_rates
        if expires and monotonic() < expires:
            return data
        data = provider_get("/api/v1/pricing/groups")
        if not isinstance(data, list):
            raise ApiError(502, "billing_unavailable", "APIKEY.FAN 返回了无法识别的报价格式")
        _fan_rates = (monotonic() + FAN_RATE_TTL, data)
        return data


def fan_prices():
    groups = []
    for group in fan_groups():
        if not isinstance(group, dict) or not isinstance(group.get("id"), int) or not isinstance(group.get("name"), str):
            continue
        multiplier = decimal_value(group.get("rate_multiplier"))
        models = group.get("display_models")
        groups.append(dict(id=group["id"], name=group["name"][:120], rate_multiplier=str(multiplier) if multiplier is not None else None,
                           models=[m[:100] for m in models if isinstance(m, str)] if isinstance(models, list) else []))
    return dict(groups=groups)


def estimate_cny(agent, tokens, exchange_rate):
    if agent["provider_id"] == "ollama" or agent["channel"] == "cli":
        return 0
    input_tokens, output_tokens = tokens.get("input_tokens"), tokens.get("output_tokens")
    cached, created = tokens.get("cache_read_tokens"), tokens.get("cache_creation_tokens")
    if input_tokens is None or output_tokens is None or cached is None:
        return None
    provider = agent["provider_id"]
    model = agent["model"]
    multiplier = Decimal(1)
    is_fan = agent["channel"] == "apikey_fan" and agent.get("fan_group_id") and fan_agent(agent)
    if is_fan:
        try:
            group = next((row for row in fan_groups() if isinstance(row, dict) and row.get("id") == agent["fan_group_id"]), {})
        except ApiError:
            return None
        provider = group.get("platform")
        model = model.removeprefix(f"{provider}/")
        multiplier = decimal_value(group.get("rate_multiplier"))
        models = group.get("display_models")
        if (multiplier is None or group.get("status") != "active" or group.get("peak_rate_enabled")
                or not isinstance(models, list) or model not in models):
            return None
        if group.get("long_context_pricing_enabled") and input_tokens + output_tokens + (created or 0) + (cached if provider == "anthropic" else 0) > 32_000:
            return None
    elif agent["channel"] != "official":
        return None
    if provider not in {"openai", "anthropic", "deepseek", "gemini", "dashscope"}:
        return None
    try:
        from litellm import model_cost

        price = model_cost.get(provider + "/" + model) or model_cost.get(model)
        if not price and is_fan and provider == "openai" and model in FAN_PUBLISHED_MODEL_PRICES:
            fields = ("input_cost_per_token", "output_cost_per_token", "cache_read_input_token_cost")
            price = {name: Decimal(value) / 1_000_000 for name, value in zip(fields, FAN_PUBLISHED_MODEL_PRICES[model])}
            price["litellm_provider"] = provider
        if (not price or price.get("litellm_provider") != provider
                or (not is_fan and any("above" in field and "tokens" in field and "cost" in field and value is not None
                                       for field, value in price.items()))):
            return None
        if provider == "anthropic":
            if created is None:
                return None
        else:
            if cached > input_tokens:
                return None
            input_tokens -= cached
        cost = Decimal()
        for quantity, field in ((input_tokens, "input_cost_per_token"), (output_tokens, "output_cost_per_token"),
                                (cached, "cache_read_input_token_cost"), (created, "cache_creation_input_token_cost")):
            if quantity:
                unit_price = decimal_value(price.get(field))
                if unit_price is None:
                    return None
                cost += quantity * unit_price
        return float(cost * multiplier * exchange_rate)
    except (ImportError, ArithmeticError, TypeError):
        return None


def session_spend(state, rid):
    total = 0.0
    for call in state.rows("wb_usage", rid):
        if call.get("cost_cny") is not None:
            total += float(call["cost_cny"])
    return round(total, 4)


def agent_month_costs(state, agent_ids):
    month_start = datetime.now(SHANGHAI).date().replace(day=1)
    totals = dict.fromkeys(agent_ids, 0.0)
    if not totals:
        return totals
    calls = state.db.agent_usage(next(iter(totals))) if len(totals) == 1 else state.db.list("wb_usage")
    for call in calls:
        aid = call.get("billed_agent_id") or call.get("agent_id")
        if aid not in totals or call.get("cost_cny") is None:
            continue
        try:
            day = datetime.fromisoformat(call["at"]).astimezone(SHANGHAI).date()
        except (ValueError, TypeError, KeyError):
            continue
        if day >= month_start:
            totals[aid] += float(call["cost_cny"])
    return {aid: round(total, 4) for aid, total in totals.items()}


def agent_month_cost(state, agent_id):
    return agent_month_costs(state, (agent_id,))[agent_id]


def cost_overview(state, uid, range_name):
    today = datetime.now(SHANGHAI).date()
    since = {"week": today - timedelta(days=today.weekday()), "month": today.replace(day=1), "all": None}[range_name]
    rooms = {room["id"]: room for room in state.db.list("wb_rooms") if uid in room["member_ids"]}
    agents = {agent["id"]: agent for agent in state.db.list("wb_agents")}
    users = {user["id"]: user for user in state.db.list("users")}
    sessions, days, members, providers = {}, {}, {}, {}
    requests = tokens = unpriced = cache_read = input_total = 0
    for call in state.db.list("wb_usage"):
        room = rooms.get(call["session_id"])
        agent = agents.get(call["agent_id"], {})
        owner = call.get("owner_id") or agent.get("owner_id")
        caller = call.get("caller_id", call.get("user_id"))
        if not room or call.get("_private") not in (None, uid):
            continue
        day = datetime.fromisoformat(call["at"]).astimezone(SHANGHAI).date()
        if since and day < since:
            continue
        session = sessions.setdefault(room["id"], dict(
            session_id=room["id"], title=room["title"], space="team", updated_at=room["updated_at"],
            repo_name=room.get("repo_name"), budget_cny=room.get("budget_cny"),
            total_cny=None, requests=0, priced_requests=0, tokens=0, agents={},
        ))
        owner_user = users.get(owner, {})
        row = session["agents"].setdefault(call["agent_id"], dict(
            agent_id=call["agent_id"], name=call["agent_name"], color=agent.get("color", "#7c8cff"),
            owner_id=owner, owner_name=owner_user.get("name", "成员"), cost_cny=None, requests=0, priced_requests=0,
            tokens=0, unpriced_reason=None,
        ))
        usage = call.get("tokens", {})
        inp = usage.get("input_tokens", 0) or 0
        outp = usage.get("output_tokens", 0) or 0
        cached = usage.get("cache_read_tokens", 0) or 0
        quantity = inp + outp
        channel = call.get("pricing", {}).get("channel", agent.get("channel"))
        provider_id = call.get("pricing", {}).get("provider_id", agent.get("provider_id", "other"))
        if channel == "cli" and row["unpriced_reason"] is None:
            row["unpriced_reason"] = "订阅制，按套餐计费"
        requests += 1
        tokens += quantity
        input_total += inp
        cache_read += cached
        for item in (session, row):
            item["requests"] += 1
            item["tokens"] += quantity
        if owner:
            m_row = members.setdefault(owner, dict(
                user_id=owner, name=owner_user.get("name", "成员"), color=owner_user.get("color", "#7c8cff"),
                billed_cny=0.0, triggered_cny=0.0, requests=0, tokens=0,
            ))
            m_row["requests"] += 1
            m_row["tokens"] += quantity
        if caller:
            caller_user = users.get(caller, {})
            members.setdefault(caller, dict(
                user_id=caller, name=caller_user.get("name", "成员"), color=caller_user.get("color", "#7c8cff"),
                billed_cny=0.0, triggered_cny=0.0, requests=0, tokens=0,
            ))
        amount = call.get("cost_cny")
        if amount is None:
            unpriced += 1
            row["unpriced_reason"] = call.get("unpriced_reason") or (
                "自定义兼容地址，没有公开单价" if channel == "compatible" else "缺少用量或可核对的单价"
            )
            continue
        for item, field in ((session, "total_cny"), (row, "cost_cny")):
            item["priced_requests"] += 1
            item[field] = round((item[field] or 0) + amount, 4)
        days[day] = round(days.get(day, 0) + amount, 4)
        if owner:
            members[owner]["billed_cny"] = round(members[owner]["billed_cny"] + amount, 4)
        if caller:
            members[caller]["triggered_cny"] = round(members[caller]["triggered_cny"] + amount, 4)
        p_row = providers.setdefault(provider_id, dict(provider_id=provider_id, cost_cny=0.0, requests=0, tokens=0))
        p_row["cost_cny"] = round(p_row["cost_cny"] + amount, 4)
        p_row["requests"] += 1
        p_row["tokens"] += quantity
    for session in sessions.values():
        session["agents"] = list(session["agents"].values())
    cache_hit_ratio = round(cache_read / input_total, 4) if input_total else 0.0
    return dict(range=range_name, total_cny=round(sum(days.values()), 4), unpriced_requests=unpriced, requests=requests,
                tokens=tokens, cache_read_tokens=cache_read, cache_hit_ratio=cache_hit_ratio,
                sessions=sorted(sessions.values(), key=lambda s: s["updated_at"], reverse=True),
                by_member=sorted(members.values(), key=lambda m: (-m["billed_cny"], m["name"])),
                by_provider=sorted(providers.values(), key=lambda p: (-p["cost_cny"], p["provider_id"])),
                by_day=[dict(date=day.isoformat(), cost_cny=amount) for day, amount in sorted(days.items())])


def usage_summary(state, uid, range_name):
    today = datetime.now(SHANGHAI).date()
    since = {"week": today - timedelta(days=today.weekday()), "month": today.replace(day=1), "all": None}[range_name]
    rooms = {room["id"]: room["title"] for room in state.db.list("wb_rooms") if uid in room["member_ids"]}
    users = {user["id"]: user["name"] for user in state.db.list("users")}
    agents = {agent["id"]: agent for agent in state.db.list("wb_agents")}
    fields = METRICS[1:3] + METRICS[4:]
    groups = {"by_agent": {}, "by_session": {}, "by_member": {}}
    for call in state.db.list("wb_usage"):
        rid = call["session_id"]
        agent = agents.get(call["agent_id"], {})
        caller = call.get("caller_id", call.get("user_id"))
        owner = call.get("owner_id") or agent.get("owner_id")
        if rid not in rooms or uid not in {caller, owner}:
            continue
        if since and datetime.fromisoformat(call["at"]).astimezone(SHANGHAI).date() < since:
            continue
        owner_name = users.get(owner, "成员") if owner else "团队公池"
        for group, ident, name in (("by_agent", call["agent_id"], call["agent_name"]),
                                   ("by_session", rid, rooms[rid]),
                                   ("by_member", owner or "team_pool", owner_name)):
            row = groups[group].setdefault(ident, dict(id=ident, name=name, owner_id=owner if group == "by_agent" else None,
                                                        owner_name=owner_name if group == "by_agent" else None,
                                                        requests=0, measured_requests=0,
                                                        priced_requests=0, estimated_cost_cny=None,
                                                        **dict.fromkeys(fields)))
            row["requests"] += 1
            tokens = call.get("tokens", {})
            row["measured_requests"] += int("input_tokens" in tokens and "output_tokens" in tokens)
            for field in fields:
                if field in tokens:
                    row[field] = (row[field] or 0) + tokens[field]
            amount = call.get("cost_cny")
            if amount is not None:
                row["priced_requests"] += 1
                row["estimated_cost_cny"] = round((row["estimated_cost_cny"] or 0) + amount, 4)
    return {group: sorted(rows.values(), key=lambda row: (-row["requests"], row["name"])) for group, rows in groups.items()}
