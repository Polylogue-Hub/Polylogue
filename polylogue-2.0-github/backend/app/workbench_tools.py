import json
from urllib.parse import urlsplit

from .workbench_models import public_https


class HttpMcp:
    def __init__(self, url):
        self.url = urlsplit(url)
        self.session = None
        self.version = "2025-11-25"
        self.counter = 0

    def rpc(self, method, arguments, notify=False):
        self.counter += 1
        header = {"Accept": "application/json, text/event-stream", "Content-Type": "application/json",
                  "MCP-Protocol-Version": self.version}
        if self.session:
            header["Mcp-Session-Id"] = self.session
        payload = dict(jsonrpc="2.0", method=method, params=arguments)
        if not notify:
            payload["id"] = self.counter
        connect = public_https(self.url.hostname, self.url.port or 443)
        connect.timeout = 8
        try:
            connect.request("POST", self.url.path or "/", json.dumps(payload).encode(), header)
            reply = connect.getresponse()
            if notify and reply.status in {200, 202, 204}:
                return {}
            if reply.status != 200:
                raise ValueError("远程 MCP 拒绝请求")
            if method == "initialize":
                self.session = reply.getheader("Mcp-Session-Id")
            if "text/event-stream" in reply.getheader("Content-Type", ""):
                for _ in range(80):
                    line = reply.readline(131073)
                    if not line or len(line) > 131072:
                        break
                    if line.startswith(b"data:"):
                        item = json.loads(line[5:])
                        if item.get("id") == self.counter:
                            return self.result(item)
                raise ValueError("远程 MCP 没有返回结果")
            raw = reply.read(262145)
            if len(raw) > 262144:
                raise ValueError("远程 MCP 返回的数据过大")
            item = json.loads(raw)
            if item.get("id") != self.counter:
                raise ValueError("远程 MCP 响应不匹配")
            return self.result(item)
        finally:
            connect.close()

    @staticmethod
    def result(message):
        if "error" in message or not isinstance(message.get("result"), dict):
            raise ValueError("远程 MCP 操作失败")
        return message["result"]

    def discover(self):
        response = self.rpc("initialize", dict(protocolVersion=self.version, capabilities={},
                            clientInfo=dict(name="Polylogue", version="2.0")))
        self.version = response["protocolVersion"]
        if self.version not in {"2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"}:
            raise ValueError("远程 MCP 版本不受支持")
        self.rpc("notifications/initialized", {}, notify=True)
        tools = self.rpc("tools/list", {})["tools"]
        if not isinstance(tools, list):
            raise ValueError("远程 MCP 工具列表无效")
        return tools[:50]

    def read(self, tool, params):
        return self.rpc("tools/call", dict(name=tool, arguments=params))


def read_only(tool):
    info = tool.get("annotations")
    return isinstance(info, dict) and info.get("readOnlyHint") is True and info.get("destructiveHint") is not True


def assigned_tools(state, agent):
    entries = []
    for item in state.db.list("wb_extensions"):
        config = item.get("_config") or {}
        if (item["kind"] != "mcp" or not item["enabled"] or agent["id"] not in item["agent_ids"]):
            continue
        if item["_owner_id"] != agent["owner_id"]:
            continue
        if config.get("transport") != "http":
            continue
        client = HttpMcp(config["url"])
        for tool in item.get("_tools", []):
            if (not isinstance(tool, dict) or not isinstance(tool.get("name"), str)
                    or not read_only(tool) or not isinstance(tool.get("inputSchema"), dict)):
                continue
            name = f"mcp_{len(entries)}"
            entries.append((dict(name=name, description=str(tool.get("description") or tool["name"])[:400],
                                 input_schema=tool["inputSchema"]), client, tool["name"]))
            if len(entries) == 12:
                return entries
    return entries
