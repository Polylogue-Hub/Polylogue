"""Preview or fill missing workbench estimates using recorded pricing metadata."""

import argparse
from decimal import Decimal, InvalidOperation
import os
from pathlib import Path

from .db import Store
from .workbench_billing import PRICING_FIELDS, estimate_cny


def backfill(store, rate, *, apply=False):
    result = dict(eligible=0, missing_pricing_config=0, missing_rate_or_usage=0)
    with store.transaction():
        for call in store.list("wb_usage"):
            if call.get("cost_cny") is not None:
                continue
            pricing = call.get("pricing")
            if not isinstance(pricing, dict) or any(not isinstance(pricing.get(field), str) for field in PRICING_FIELDS):
                result["missing_pricing_config"] += 1
                continue
            call_cost = estimate_cny(pricing, call.get("tokens", {}), rate)
            if call_cost is None:
                result["missing_rate_or_usage"] += 1
                continue
            result["eligible"] += 1
            if apply:
                call["cost_cny"] = call_cost
                store.put("wb_usage", call["id"], call)
                task = store.get("wb_tasks", call["id"].rpartition(":")[0])
                if (task and call["id"] == f"{task['id']}:{task['attempt']}"
                        and task["status"] == "done" and task.get("cost_cny") is None):
                    task["cost_cny"] = call_cost
                    store.put("wb_tasks", task["id"], task)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path, help="Path to an existing Polylogue database")
    parser.add_argument("--usd-cny-rate", required=True)
    parser.add_argument("--apply", action="store_true", help="Write estimates. Stop the app and back up the database first.")
    args = parser.parse_args()
    try:
        rate = Decimal(args.usd_cny_rate)
        if not rate.is_finite() or rate <= 0:
            raise InvalidOperation
    except InvalidOperation:
        parser.error("Enter a positive exchange rate")
    if not args.database.is_file():
        parser.error("Database does not exist")
    os.environ.setdefault("LITELLM_LOCAL_MODEL_COST_MAP", "True")
    store = Store(str(args.database))
    try:
        result = backfill(store, rate, apply=args.apply)
    finally:
        store.close()
    mode = "applied" if args.apply else "preview"
    print(f"{mode} {result}")


if __name__ == "__main__":
    main()
