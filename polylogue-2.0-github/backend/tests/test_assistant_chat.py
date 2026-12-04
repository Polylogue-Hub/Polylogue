from fastapi.testclient import TestClient

from app import workbench_api
from app.config import Settings
from app.main import create_app
from app.workbench_models import ModelError


def _make_client(*, fake=True):
    settings = Settings(
        database=":memory:",
        admin_code="ABCDEFGHJK",
        fake=fake,
        secure_cookie=False,
    )
    return TestClient(create_app(settings))


def _create_agent(client, name="小波测试", shared=True, api_key="sk-test-secret-1234"):
    res = client.post(
        "/api/agents",
        json={
            "name": name,
            "role": "团队助手",
            "provider_id": "openai",
            "channel": "official",
            "base_url": "https://api.openai.com/v1",
            "model": "gpt-5-mini",
            "shared": shared,
            "api_key": api_key,
        },
    )
    assert res.status_code in (200, 201), res.text
    return res.json()


def test_assistant_chat_auth_and_fake_mode():
    with _make_client(fake=True) as client:
        r0 = client.post("/api/assistant/chat", json={"agent_id": "a_1", "message": "你好"})
        assert r0.status_code == 401

        reg = client.post(
            "/api/auth/register",
            json={
                "invite_code": "ABCDEFGHJK",
                "username": "polly_owner",
                "name": "Owner",
                "password": "StrongPass99",
            },
        )
        assert reg.status_code in (200, 201), reg.text

        agent = _create_agent(client, name="小波主模型")
        r = client.post(
            "/api/assistant/chat",
            json={
                "agent_id": agent["id"],
                "message": "怎么开启真实合并验证？",
                "context": [
                    {
                        "title": "合并验证",
                        "answer": "在工作台右侧工作副本栏点击「合并验证」。",
                        "source": "工作台 › 工作副本",
                    }
                ],
                "history": [{"role": "user", "content": "你好"}, {"role": "assistant", "content": "你好，我是小波"}],
            },
        )
        assert r.status_code == 200, r.text
        body = r.json()
        assert "合并验证" in body["reply"]
        assert body["agent_name"] == "小波主模型"
        assert body["model"] == "gpt-5-mini"
        assert body["source"] == "工作台 › 工作副本"


def test_assistant_chat_real_mode_calls_model_and_records_usage(monkeypatch):
    captured = {}

    def fake_model_request(agent, key, prompt, images, *, short=False, emit=None, report=None, tools=None, invoke=None):
        captured["agent_role"] = agent["role"]
        captured["key"] = key
        captured["prompt"] = prompt
        if report:
            report({"input_tokens": 120, "output_tokens": 48})
        return "真实 API 返回：点击工作副本栏的「合并验证」即可。"

    monkeypatch.setattr(workbench_api, "model_request", fake_model_request)

    with _make_client(fake=False) as client:
        reg = client.post(
            "/api/auth/register",
            json={
                "invite_code": "ABCDEFGHJK",
                "username": "polly_real",
                "name": "RealOwner",
                "password": "StrongPass99",
            },
        )
        assert reg.status_code in (200, 201), reg.text

        agent_with_key = _create_agent(client, name="真实GPT", api_key="sk-live-secret-9999")
        agent_no_key = _create_agent(client, name="无密钥模型", api_key=None)

        # Missing API key returns clear 400 invalid_key
        r_no_key = client.post(
            "/api/assistant/chat",
            json={"agent_id": agent_no_key["id"], "message": "测试无密钥"},
        )
        assert r_no_key.status_code == 400
        assert r_no_key.json()["error"]["code"] == "invalid_key"

        # Valid key invokes model_request with Polly prompt + KB + history
        r_ok = client.post(
            "/api/assistant/chat",
            json={
                "agent_id": agent_with_key["id"],
                "message": "怎么看 Agent 地图？",
                "history": [{"role": "user", "content": "上个问题"}],
                "context": [{"title": "Agent 地图", "answer": "左侧栏点击「地图」查看。", "source": "左侧栏 › 地图"}],
            },
        )
        assert r_ok.status_code == 200, r_ok.text
        data = r_ok.json()
        assert data["reply"].startswith("真实 API 返回")
        assert captured["key"] == "sk-live-secret-9999"
        assert "小波 Polly" in captured["agent_role"]
        assert "Agent 地图" in captured["prompt"]
        assert "上个问题" in captured["prompt"]

        # ModelError maps cleanly without leaking key
        def broken_model(*args, **kwargs):
            raise ModelError("rate_limited")

        monkeypatch.setattr(workbench_api, "model_request", broken_model)
        r_err = client.post(
            "/api/assistant/chat",
            json={"agent_id": agent_with_key["id"], "message": "再次测试"},
        )
        assert r_err.status_code == 429
        assert r_err.json()["error"]["code"] == "rate_limited"
        assert "sk-live-secret-9999" not in r_err.text


def test_assistant_chat_private_agent_isolation():
    with _make_client(fake=True) as client:
        # User 1 (owner)
        r1 = client.post(
            "/api/auth/register",
            json={
                "invite_code": "ABCDEFGHJK",
                "username": "u_one",
                "name": "One",
                "password": "StrongPass99",
            },
        )
        assert r1.status_code in (200, 201)
        priv_agent = _create_agent(client, name="私有模型", shared=False)

        # Create invite for User 2
        inv = client.post("/api/invites", json={"note": "member", "ttl_days": 7})
        assert inv.status_code in (200, 201), inv.text
        code = inv.json()["code"]

        # Switch to User 2
        client.post("/api/auth/logout")
        r2 = client.post(
            "/api/auth/register",
            json={
                "invite_code": code,
                "username": "u_two",
                "name": "Two",
                "password": "StrongPass99",
            },
        )
        assert r2.status_code in (200, 201), r2.text

        # User 2 cannot call User 1's private agent
        r_denied = client.post(
            "/api/assistant/chat",
            json={"agent_id": priv_agent["id"], "message": "试图越权调用"},
        )
        assert r_denied.status_code == 404
