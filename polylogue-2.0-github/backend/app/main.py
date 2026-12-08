import os
from contextlib import asynccontextmanager
from pathlib import Path
from tempfile import TemporaryDirectory

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException

from .api import _issue_pass_cookies, api
from .auth import (
    COOKIE,
    ApiError,
    InviteAttempts,
    LoginRateLimiter,
    effective_scheme,
    migrate_auth_data,
    new_user,
    same_origin,
)
from .config import Settings
from .db import Store, now
from .runner_service import room_agents, room_runs
from .runner_api import RunnerHub, recycle, runner_router
from .runner_gateway import router as runner_gateway_router
from .links import links
from .mcp_server import mcp_router
from .private_verify import private_verify
from .review_conclusions import reviews_router
from .workbench_api import wb
from .workbench_state import Workbench


def create_app(settings: Settings | None = None):
    @asynccontextmanager
    async def lifespan(app):
        state = app.state
        state.settings = settings or Settings.load()
        state.invite_attempts = InviteAttempts()
        state.login_limiter = LoginRateLimiter()
        settings_now = state.settings
        db = state.db = Store(settings_now.database)
        temporary = None
        workbench = None
        try:
            data = os.getenv("WORKBENCH_DATA")
            if not data and settings_now.database == ":memory:":
                temporary = TemporaryDirectory(prefix="polylogue-workbench-")
                data = temporary.name
            workbench = state.workbench = Workbench(
                db, settings_now,
                Path(data) if data else Path(settings_now.database).resolve().parent / "workbench",
            )
            if settings_now.fake and not db.get("settings", "fake_seeded"):
                with db.transaction():
                    if not db.list("users"):
                        user = new_user("管理员", role="owner", monthly_limit=settings_now.monthly_user_limit,
                                        needs_migration=True)
                        db.put("users", user["id"], user)
                        db.put("settings", "seed_admin", user["id"])
                    db.put("settings", "fake_seeded", True)
            migrate_auth_data(db, settings_now)
            workbench.snapshot_extras.append(lambda room, uid: {
                "agent_runs": room_runs(db, room["id"], 20),
                "runner_agents": room_agents(db, room, now()),
            })
            state.runner_hub = RunnerHub()
            workbench.spawn(recycle(state))
            yield
        finally:
            if workbench is not None:
                await workbench.stop()
            db.close()
            if temporary is not None:
                temporary.cleanup()

    app = FastAPI(title="Polylogue", lifespan=lifespan)

    @app.middleware("http")
    async def protect_api(request: Request, call_next):
        if not request.url.path.startswith("/api/"):
            return await call_next(request)
        origin = request.headers.get("origin")
        scheme = effective_scheme(request.headers, request.url.scheme, request.app.state.settings.secure_cookie)
        if request.method not in {"GET", "HEAD", "OPTIONS"} and origin is not None and not same_origin(
            origin, request.headers.get("host"), scheme
        ):
            response = failure(403, "invalid_origin", "请求来源与当前站点不一致")
        else:
            response = await call_next(request)
        if getattr(request.state, "session", None) and "set-cookie" not in response.headers:
            _issue_pass_cookies(request, response, request.cookies.get(COOKIE))
        response.headers["Cache-Control"] = "private, no-store"
        return response

    @app.exception_handler(ApiError)
    async def api_error(_request: Request, exc: ApiError):
        return failure(exc.status, exc.code, exc.message, exc.detail)

    @app.exception_handler(RequestValidationError)
    async def invalid_request(request: Request, _exc: RequestValidationError):
        path = request.url.path
        status = 422 if path == "/api/role-presets" or path.startswith("/api/role-presets/") else 400
        return failure(status, "invalid_request", "请求字段无效")

    @app.exception_handler(HTTPException)
    async def http_error(_request: Request, exc: HTTPException):
        messages = {404: ("not_found", "接口不存在"), 405: ("method_not_allowed", "不支持该请求方法")}
        code, message = messages.get(exc.status_code, ("http_error", "请求失败"))
        return failure(exc.status_code, code, message)

    @app.exception_handler(Exception)
    async def server_error(_request: Request, _exc: Exception):
        return failure(500, "internal_error", "服务器暂时无法处理请求")

    app.include_router(runner_router)
    app.include_router(runner_gateway_router)
    app.include_router(api)
    app.include_router(links)
    app.include_router(mcp_router)
    app.include_router(private_verify)
    app.include_router(reviews_router)
    app.include_router(wb)
    return app


def failure(status, code, message, detail=None):
    payload = {"code": code, "message": message}
    if detail is not None:
        payload["detail"] = detail
    return JSONResponse(status_code=status, content={"error": payload})


app = create_app()
