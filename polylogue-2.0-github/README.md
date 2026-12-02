# Polylogue 2.0

**多人多 Agent 合作开发工作台** —— 让团队成员与多个 AI Agent（Claude、GPT、Gemini、DeepSeek 及任意 OpenAI 兼容模型）在同一协作空间中并行开发、审阅代码、共享记忆与隔离 Worktree。

---

## 核心特性

- **多人多 Agent 实时协作**：支持多位团队成员与多个不同模型/角色的 Agent 在同一房间内并行工作，支持直发、轮流讨论、流水线、交叉审阅、辩论等多种协作流。
- **任务分支与 Worktree 隔离**：按任务维度创建分支与隔离 Worktree，支持审批模式（高风险/推送前审批）、合并与驳回。
- **云端账号与模型同步**：使用同一 6 位邀请码 + 昵称在电脑客户端、手机、平板登录，自动同步个人模型池、加密 API Key、角色预设、默认调用模型与房间偏好。
- **全端适配**：桌面端专业三栏工作台 + 手机/平板抽屉式响应式网页，支持邀请码登录后的长期免密通行（`HttpOnly; Secure; SameSite=Lax` Cookie 自动续期）。
- **本地联通节点（Node）**：支持通过 `node/agent.py` 安全配对本地仓库执行代码任务与文件协作，内置密钥脱敏与权限隔离。
- **成本与额度治理**：支持房间预算与单 Agent 月度额度控制，以及全量用量统计。

---

## 目录结构

```text
├── backend/              # FastAPI + SQLite + WebSocket 协作后端
├── frontend/             # React + TypeScript + Vite 响应式前端
├── desktop/              # Windows WebView2 桌面客户端源码（C# / PowerShell）
├── node/                 # 本地联通节点脚本与测试
├── deploy/               # Caddyfile、Dockerfile、上线与回滚脚本
├── docker-compose.yml    # Docker Compose 一键编排
├── .env.example          # 网关与域名环境变量模板
└── LICENSE               # Apache-2.0 开源协议
```

---

## 快速部署（Docker Compose）

### 1. 准备配置文件

```bash
cp .env.example .env
cp deploy/backend.env.example deploy/backend.env
```

编辑 `.env`，填写你的域名、网关账号、Caddy bcrypt 密码哈希与随机 64 位 `GATEWAY_TOKEN`：

```bash
# 生成 Caddy 网关密码哈希
docker run --rm caddy:2.11-alpine caddy hash-password --plaintext '你的强密码'

# 生成 64 位随机 GATEWAY_TOKEN
python3 -c "import secrets; print(secrets.token_hex(32))"
```

编辑 `deploy/backend.env`，填写必填的 6 位管理员邀请码 `ADMIN_INVITE_CODE`（仅支持 `A-Z`、`2-9`，排除 `0/1/O/I`）。

### 2. 构建前端并启动服务

```bash
cd frontend
npm ci
VITE_MOCK=0 npm run build
cd ..

docker compose up -d --build
```

启动后访问 `https://你的域名`，首次输入网关账号密码与 6 位管理员邀请码即可进入工作台。

---

## 本地开发

### 后端

```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate
# macOS/Linux: source .venv/bin/activate
pip install -e .
ADMIN_INVITE_CODE=ABCDEF uvicorn app.main:app --reload --port 8000
```

### 前端

```bash
cd frontend
npm install
npm run dev
```

---

## 致谢与共创者

- Co-authored by **Eutopia-Nan** (`shaonan910@gmail.com`)

---

## 开源协议

本项目基于 [Apache License 2.0](LICENSE) 开源。
