import json
import os
import re
from dataclasses import dataclass, field
from decimal import Decimal
from pathlib import Path
from urllib.parse import urlsplit

from dotenv import load_dotenv

from .auth import normalize_invite
from .db import money


@dataclass(frozen=True)
class RelayModel:
    model: str
    api_base: str
    key_env: str
    label: str


def relay_models_from_env(raw):
    try:
        entries = json.loads(raw)
        routes = {}
        for alias, entry in entries.items():
            route = RelayModel(**entry)
            url = urlsplit(route.api_base)
            if (not re.fullmatch(r"relay/[A-Za-z0-9_.-]+", alias)
                    or not route.model.strip() or not route.label.strip()
                    or not re.fullmatch(r"RELAY_[A-Z0-9_]+_API_KEY", route.key_env)
                    or url.scheme != "https" or not url.hostname or url.username or url.password
                    or url.query or url.fragment or url.path.rstrip("/").endswith("/chat/completions")):
                raise ValueError
            routes[alias] = route
    except (ValueError, TypeError, AttributeError):
        raise ValueError("ROUNDTABLE_RELAY_MODELS 格式无效，请参照部署文档") from None
    return routes


@dataclass(frozen=True)
class Settings:
    database: str
    admin_code: str
    fake: bool = False
    fake_delay: float = 0.03
    usd_cny_rate: Decimal = Decimal("7.2")
    secure_cookie: bool = False
    monthly_user_limit: float | None = None
    extra_models: dict[str, str] = field(default_factory=dict)
    relay_models: dict[str, RelayModel] = field(default_factory=dict)

    sandbox_enabled: bool = False
    sandbox_image: str = "roundtable-sandbox"
    sandbox_timeout: int = 20
    sandbox_max_parallel: int = 2
    sandbox_max_runs_per_turn: int = 5
    sandbox_memory: str = "512m"
    tool_models: frozenset[str] = frozenset()
    legacy_login_days: int = 30

    def __post_init__(self):
        if not 1 <= self.sandbox_timeout <= 60:
            raise ValueError("SANDBOX_TIMEOUT 必须为 1–60 秒")
        if min(self.sandbox_max_parallel, self.sandbox_max_runs_per_turn) < 1:
            raise ValueError("沙箱并发数和每轮次数必须至少为 1")
        if self.legacy_login_days < 0:
            raise ValueError("LEGACY_LOGIN_DAYS 不能为负数")

    @classmethod
    def load(cls):
        load_dotenv(Path.cwd() / ".env")
        mode = os.getenv("LLM_MODE", "real").lower()
        if mode not in {"fake", "real"}:
            raise ValueError("LLM_MODE 必须为 fake 或 real")
        code = os.getenv("ADMIN_INVITE_CODE", "TABLE2" if mode == "fake" else "")
        if not code:
            raise ValueError("请设置 ADMIN_INVITE_CODE")
        user_limit = os.getenv("DEFAULT_MONTHLY_LIMIT_CNY", "").strip()
        monthly_user_limit = float(money(user_limit)) if user_limit else None
        if monthly_user_limit is not None and monthly_user_limit < 0:
            raise ValueError("DEFAULT_MONTHLY_LIMIT_CNY 必须是非负金额")
        extra_models = {}
        for entry in os.getenv("EXTRA_MODELS", "").split(","):
            model, _, label = entry.partition("=")
            model = model.strip()
            if model:
                extra_models[model] = label.strip() or model.split("/", 1)[-1]
        return cls(
            database=os.getenv("DATABASE_PATH", "roundtable.db"),
            admin_code=normalize_invite(code), fake=mode == "fake",
            fake_delay=float(os.getenv("FAKE_LLM_DELAY", "0.03")),
            usd_cny_rate=Decimal(os.getenv("USD_CNY_RATE", "7.2")),
            secure_cookie=os.getenv("SESSION_COOKIE_SECURE", "0") == "1",
            monthly_user_limit=monthly_user_limit,
            extra_models=extra_models,
            relay_models=relay_models_from_env(os.getenv("ROUNDTABLE_RELAY_MODELS", "{}")),
            sandbox_enabled=os.getenv("SANDBOX_ENABLED", "0") == "1",
            sandbox_image=os.getenv("SANDBOX_IMAGE", "roundtable-sandbox"),
            sandbox_timeout=int(os.getenv("SANDBOX_TIMEOUT", "20")),
            sandbox_max_parallel=int(os.getenv("SANDBOX_MAX_PARALLEL", "2")),
            sandbox_max_runs_per_turn=int(os.getenv("SANDBOX_MAX_RUNS_PER_TURN", "5")),
            sandbox_memory=os.getenv("SANDBOX_MEMORY", "512m"),
            tool_models=frozenset(part.strip() for part in os.getenv("TOOL_MODELS", "").split(",") if part.strip()),
            legacy_login_days=int(os.getenv("LEGACY_LOGIN_DAYS", "30")),
        )
