<div align="center">

# Polylogue 2.1

**多人 × 多 Agent 的协作开发工作台**

让一个团队和一群 AI Agent 在同一个房间里并行写代码、互相审阅、以可验证的方式合入。

[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Backend](https://img.shields.io/badge/backend-FastAPI%20%2B%20SQLite-009688.svg)](backend)
[![Frontend](https://img.shields.io/badge/frontend-React%2019%20%2B%20Vite%207-61dafb.svg)](frontend)
[![Desktop](https://img.shields.io/badge/desktop-Windows%20WebView2-0078d4.svg)](desktop)
[![Tests](https://img.shields.io/badge/tests-51%20backend%20%7C%203%20node%20%7C%202%20frontend-brightgreen.svg)](backend/tests)
[![PWA](https://img.shields.io/badge/mobile-PWA%20ready-5a0fc8.svg)](frontend/public/manifest.webmanifest)

[简体中文](README.md) · [English](README.en.md)

<img src="docs/design/mockups/d02-workbench.png" alt="Polylogue 工作台" width="820">

</div>

---

## 这是什么

一群人和一群 Agent 一起改同一个仓库，问题从来不是"谁的代码能跑"，而是**谁的代码能不能和别人合起来跑**。

Polylogue 把这个过程做成一个房间：

- 每个人指挥自己的 Agent 干活，Agent 的每一步都留在时间线上；
- 任务按分支和隔离 Worktree 拆开，互不踩脚；
- 合入前先真实合并、真实跑测试，**人批准的是那一次测试，不是那个分支**；
- 两个人的改动单独都通过、合起来却出错时，系统在写代码之前就提醒，并给出可复现的反例。

> 比赛主线：**多人 Agent 开发中的交叉验收**。

## 核心特性

| | 能力 | 说明 |
|---|---|---|
| 🧑‍🤝‍🧑 | **房间分为 Work 和 Chat** | Work：@ 自己的 Runner Agent 在本机运行，推送任务分支和交接文档，其他成员「接着做」，可借用房间里的模型；Chat：成员聊天、传文件，@ 房间里的模型 Agent 让它回话 |
| 🌿 | **任务分支与 Worktree 隔离** | 每个任务独立分支与工作副本，支持高风险审批、推送前审批、驳回 |
| ✅ | **测过的提交 = 合入的提交** | 临时工作副本真实合并 → 跑房间配置的测试 → 原子推进主分支；审批绑定测试记录，重复提交幂等 |
| 🔀 | **接口级意图声明** | 任务声明依赖（uses）与将改变（changes）的 OpenAPI 路径 / 字段 / 枚举；冲突对做"原版 / 仅 A / 仅 B / A+B"四组验证 |
| 🔐 | **借出一次验收能力** | 私有用例留在自己设备，只借出一次 `verify`；候选代码在隔离容器里跑，回传四个脱敏字段 |
| 🧠 | **共享记忆与结论过期** | 房间级架构约定、已确认决策；依赖变化时把旧结论标为"待复核" |
| 👥 | **账号与两级管理员** | 用户名 + 密码登录、多设备会话、邀请码注册、主管理员 / 授权管理员权限矩阵、审计日志 |
| 📱 | **移动端轻量工作站** | PWA 安装、三档断点、底部导航、44px 触控目标、离线草稿箱 |
| 🐾 | **小波助手 Polly** | 全局悬浮小助手（四态形象、内置知识库、快捷操作与会议记录） |
| 🔌 | **本地联通节点与双向 MCP** | `node/agent.py` 零三方依赖隔离执行；支持消费外部 HTTPS MCP 与暴露 `POST /api/mcp` 服务端接口 |
| 💰 | **成本与额度治理** | 房间预算、单 Agent 月度额度、全量用量统计 |

> 阶段 5A 起，任务分支与工作副本、合并验证、意图声明、借出验收、审阅、Agent 地图，以及圆桌、流水线、交叉验证、辩论等协作流不再出现在界面上，代码验证与合并交给 GitHub。对应的后端代码在阶段 5B 删除，见 [阶段 5 方案](docs/runner/phase5-plan.md)。

## 架构

```mermaid
flowchart LR
    subgraph 客户端
        D[Windows 桌面端<br/>WebView2]
        W[浏览器 / PWA]
        N[本地联通节点<br/>node/agent.py]
    end
    subgraph 服务端
        C[Caddy<br/>TLS · 可选门禁]
        B[FastAPI<br/>REST · WebSocket]
        DB[(SQLite)]
        M[镜像仓库<br/>merge / verify]
    end
    D --> C
    W --> C
    C --> B
    B --> DB
    B --> M
    N -->|配对 · 长轮询 / WS| C
```

- **后端**：FastAPI + SQLite + WebSocket，权限、审计、合并验证、意图声明、私有验收均在服务端收敛。
- **前端**：React 19 + TypeScript + Vite 7，桌面三栏与移动端抽屉共用一套状态模型。
- **桌面端**：C# + WebView2 原生外壳，只连接团队服务器，不落地业务数据。
- **节点**：纯标准库 Python，负责在成员自己的机器上执行任务与隔离验收。

## 快速开始

### Docker Compose（推荐）

```bash
git clone https://github.com/zwb2944621193-gif/Polylogue-Hub.git
cd Polylogue-Hub

cp .env.example .env
cp deploy/backend.env.example deploy/backend.env
```

编辑 `.env`，只填域名：

```bash
SITE_HOST=polylogue.example.com
```

编辑 `deploy/backend.env`，填写初始管理员码（`A-Z`、`2-9`，建议 10 位）：

```bash
ADMIN_INVITE_CODE=ABCDEFGHJK
```

构建并启动：

```bash
cd frontend && npm ci && VITE_MOCK=0 npm run build && cd ..
docker compose up -d --build
```

访问 `https://你的域名`，用初始管理员码注册主管理员，之后每位成员用邀请码注册、用用户名和密码登录。

> 网关门禁（Caddy basic auth）**默认关闭**。需要额外一层访问控制时，再在 `.env` 填 `GATEWAY_USER` / `GATEWAY_HASH` / `GATEWAY_TOKEN`。

### 本地开发

```bash
# 后端
cd backend
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -e .
ADMIN_INVITE_CODE=ABCDEFGHJK uvicorn app.main:app --reload --port 8000

# 前端（另开终端）
cd frontend
npm install
npm run dev
```

### Windows 桌面端

```powershell
pwsh desktop/Build.ps1 -Sdk <WebView2 SDK 目录>
pwsh desktop/Build-Setup.ps1 -Payload <payload.zip> -Output Polylogue-Setup.exe
```

个人设备执行编码任务的配置与验收步骤见 [Runner 使用说明](runner/README.md)。

## 项目结构

```text
├── backend/                 # FastAPI + SQLite + WebSocket
│   ├── app/
│   │   ├── auth.py          # 账号、密码、会话、重置码、限速
│   │   ├── permissions.py   # 角色矩阵与 can() 统一检查
│   │   ├── merge_verify.py  # 真实合并、测试、原子发布、回执
│   │   ├── intent_contract.py # OpenAPI 级意图声明与冲突对
│   │   ├── private_verify.py  # 借出一次验收
│   │   ├── review_conclusions.py # 结论过期
│   │   └── cli.py           # reset-owner 等运维命令
│   └── tests/               # 50 项后端测试
├── frontend/                # React 19 + Vite 7 + PWA
├── desktop/                 # Windows WebView2 外壳与安装包脚本
├── runner/                  # 成员设备上的 Agent Runner、Codex 与 mock Driver
├── node/                    # 本地联通节点
├── deploy/                  # Caddy、镜像构建、上线与回滚脚本
├── docs/
│   ├── api-phase1.md        # 第一阶段 API 说明
│   └── design/              # UI 规格与 43 张界面稿
├── CHANGELOG.md
└── docker-compose.yml
```

## 文档

- [更新日志](CHANGELOG.md)
- [2.2 架构演进路线图](docs/roadmap-v2.2.md)
- [API 说明](docs/api-phase1.md)
- [UI 规格](docs/design/phase1-ui-spec.md)
- [界面稿索引](docs/design/mockups/index.html)
- [部署手册](deploy/DEPLOY.md)

## 测试

```bash
cd backend  && python -m pytest -q          # 125 passed, 56 subtests passed
cd runner   && python -m unittest -q        # 87 tests, 1 skipped
cd node     && python -m unittest -q        # 3 passed
cd frontend && npm run typecheck && npm run build && node --test tests/   # 6 passed
```

## 路线图

- [x] 账号体系与两级管理员
- [x] 真实合并验证（测过的提交 = 合入的提交）
- [x] 接口级意图声明与冲突对验证
- [x] 借出一次验收能力
- [x] 结论过期提醒
- [x] 移动端 PWA
- [ ] 通行密钥（WebAuthn）
- [ ] Web Push 与房间事件断线补拉
- [ ] 多实例部署的共享状态与限速
- [ ] 合并队列批量与二分

## 贡献

欢迎提 Issue 与 PR。提交前请确保后端、节点与前端测试全部通过，并在 PR 描述中说明动机、方案与验证方式。

## 许可

本项目基于 [Apache License 2.0](LICENSE) 开源，第三方许可见 [NOTICE](NOTICE)。

## 贡献者

- **曾文彬** — [@zwb2944621193-gif](https://github.com/zwb2944621193-gif)
- **Eutopia-Nan** — shaonan910@gmail.com

共同开发，commit 中以 `Co-authored-by` 标注。
