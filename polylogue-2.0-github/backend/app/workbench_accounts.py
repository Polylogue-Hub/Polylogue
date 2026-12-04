import asyncio
from datetime import datetime, time, timedelta, timezone
from decimal import Decimal, InvalidOperation
from hashlib import sha256
import json
from time import monotonic
from urllib.parse import urlencode
from urllib.request import Request, build_opener

from .workbench_billing import NoRedirect, decimal_value, fan_agent, fan_bill, fan_usage


PROVIDERS = {
    "apikey_fan": ("APIKEY.FAN", "https://apikey.fan/"),
    "openai": ("OpenAI", "https://platform.openai.com/usage"),
    "anthropic": ("Anthropic", "https://platform.claude.com/"),
    "deepseek": ("DeepSeek", "https://platform.deepseek.com/"),
    "gemini": ("Google Gemini", "https://console.cloud.google.com/billing"),
    "dashscope": ("通义千问", "https://bailian.console.aliyun.com/"),
    "zhipu": ("智谱 GLM", "https://z.ai/"),
    "moonshot": ("Kimi", "https://platform.kimi.ai/"),
}


def get_json(origin, path, headers):
    request = Request(origin + path, headers={"Accept": "application/json", **headers})
    with build_opener(NoRedirect()).open(request, timeout=6) as response:
        raw = response.read(1_000_001)
    if len(raw) > 1_000_000:
        raise ValueError("账单响应过大")
    return json.loads(raw, parse_float=Decimal)


def exact_amount(value):
    try:
        money = Decimal(str(value))
    except InvalidOperation:
        raise ValueError("账单金额格式错误") from None
    if not money.is_finite() or abs(money) > 10**15:
        raise ValueError("账单金额无效")
    return money


def org_costs(provider, key, start, end):
    first = datetime.combine(start, time.min, tzinfo=timezone.utc)
    last = datetime.combine(end + timedelta(days=1), time.min, tzinfo=timezone.utc)
    if provider == "openai":
        origin, route = "https://api.openai.com", "/v1/organization/costs?"
        headers = {"Authorization": f"Bearer {key}"}
        params = dict(start_time=int(first.timestamp()), end_time=int(last.timestamp()), limit=90)
    else:
        origin, route = "https://api.anthropic.com", "/v1/organizations/cost_report?"
        headers = {"x-api-key": key, "anthropic-version": "2023-06-01"}
        params = dict(starting_at=first.isoformat(), ending_at=last.isoformat(), limit=90)
    daily = {}
    for _ in range(4):
        data = get_json(origin, route + urlencode(params), headers)
        for bucket in data["data"]:
            if provider == "openai":
                date = datetime.fromtimestamp(bucket["start_time"], timezone.utc).date().isoformat()
                amounts = [item["amount"] for item in bucket["results"]]
                values = [exact_amount(amount["value"]) for amount in amounts if amount["currency"].lower() == "usd"]
            else:
                date = datetime.fromisoformat(bucket["starting_at"]).date().isoformat()
                values = [exact_amount(item["amount"]) / 100 for item in bucket["results"] if item["currency"].lower() == "usd"]
            daily[date] = daily.get(date, Decimal(0)) + sum(values, Decimal(0))
        if not data.get("has_more"):
            return dict(currency="USD", total_cost=float(sum(daily.values(), Decimal(0))),
                        daily=[dict(date=day, cost=float(amount)) for day, amount in sorted(daily.items())],
                        message="供应商组织账单，日期按 UTC")
        params["page"] = data["next_page"]
    raise ValueError("账单分页超出查询限制")


def account_report(agent, key, start, end):
    provider = agent["provider_id"]
    if agent["channel"] == "cli":
        return dict(status="subscription", message="订阅制，按供应商套餐计费")
    if fan_agent(agent):
        data = fan_usage(key, start, end)
        bill = fan_bill(key, start, end, usage=data)
        amount = decimal_value(data.get("balance"))
        unit = data.get("unit")
        return dict(status="ok", currency=unit if unit in {"USD", "CNY"} else "USD",
                    total_cost=float(bill["total"]["actual_cost_usd"]) if bill["total"]["actual_cost_usd"] is not None else None,
                    balance=float(amount) if amount is not None else None,
                    requests=bill["total"]["requests"], total_tokens=bill["total"]["total_tokens"],
                    daily=[dict(date=row["date"], cost=float(row["actual_cost_usd"]))
                           for row in bill["daily"] if row["actual_cost_usd"] is not None])
    if agent["channel"] != "official":
        return dict(status="unsupported", message="此兼容地址没有已核实的账单接口")
    if provider in {"openai", "anthropic"}:
        prefix = "sk-admin-" if provider == "openai" else "sk-ant-admin"
        if not key.startswith(prefix):
            return dict(status="error", message="组织账单需要供应商管理员 Key")
        return dict(status="ok", **org_costs(provider, key, start, end))
    if provider == "deepseek":
        data = get_json("https://api.deepseek.com", "/user/balance", {"Authorization": f"Bearer {key}"})
        balances = [row for row in data["balance_infos"] if row["currency"] in {"USD", "CNY"}]
        balance = next((row for row in balances if row["currency"] == "CNY"), balances[0] if balances else None)
        if balance is not None:
            amount = exact_amount(balance["total_balance"])
            return dict(status="ok", currency=balance["currency"], balance=float(amount), message="供应商只提供余额")
        return dict(status="error", message="供应商未返回可识别的余额")
    return dict(status="unsupported", message="请到供应商控制台查看账单")


async def all_accounts(state, uid, start, end):
    groups = {}
    for agent in state.db.list("wb_agents"):
        if agent["owner_id"] != uid or (not agent.get("_secret") and agent["channel"] != "cli"):
            continue
        try:
            key = state.vault.open(agent.get("_secret"))
        except Exception:
            key = None
        provider = agent["provider_id"]
        endpoint = agent["base_url"] if agent["channel"] == "compatible" else agent["channel"]
        identity = sha256(json.dumps([uid, provider, endpoint, key if key is not None else agent["id"]]).encode()).hexdigest()
        account = groups.setdefault(identity, (agent, key, []))
        account[2].append(agent["name"])

    async def fetch(identity, agent, key, names):
        provider = agent["provider_id"]
        label, console = PROVIDERS.get(provider, (provider, None))
        base = dict(account_id=identity[:24], provider_id=provider, provider_label=label,
                    key_hint=(agent.get("credential") or {}).get("hint"), agent_names=names, console_url=console,
                    currency="USD", total_cost=None, balance=None, requests=None, total_tokens=None, daily=[], message=None)
        cache_key = identity, start, end
        cached = state.account_bills.get(cache_key)
        if cached and monotonic() - cached[0] < 600:
            return {**base, **cached[1]}
        try:
            if key is None:
                raise ValueError("无法读取密钥")
            async with state.billing_workers:
                result = await asyncio.wait_for(asyncio.to_thread(account_report, agent, key, start, end), 8)
        except Exception:
            result = dict(status="error", message="供应商拒绝请求、查询超时或返回了无法识别的账单")
        if result["status"] != "error":
            if len(state.account_bills) >= 256:
                state.account_bills.pop(next(iter(state.account_bills)))
            state.account_bills[cache_key] = monotonic(), result
        return {**base, **result}

    accounts = await asyncio.gather(*(fetch(identity, *group) for identity, group in groups.items()))
    return dict(start_date=start.isoformat(), end_date=end.isoformat(),
                usd_cny_rate=float(state.settings.usd_cny_rate), accounts=accounts)
