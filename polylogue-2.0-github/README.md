<div align="center">

# Polylogue 2.1

**多人 × 多 Agent 的协作开发工作台**

让一个团队和一群 AI Agent 在同一个房间里并行写代码、互相审阅、以可验证的方式合入。

[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Backend](https://img.shields.io/badge/backend-FastAPI%20%2B%20SQLite-009688.svg)](backend)
[![Frontend](https://img.shields.io/badge/frontend-React%2019%20%2B%20Vite%207-61dafb.svg)](frontend)
[![Desktop](https://img.shields.io/badge/desktop-Windows%20WebView2-0078d4.svg)](desktop)
[![Tests](https://img.shields.io/badge/tests-101%20backend%20%7C%2087%20runner%20%7C%206%20frontend-brightgreen.svg)](backend/tests)
[![PWA](https://img.shields.io/badge/mobile-PWA%20ready-5a0fc8.svg)](frontend/public/manifest.webmanifest)

[简体中文](README.md) · [English](README.en.md)

<img src="docs/design/mockups/d02-workbench.png" alt="Polylogue 工作台" width="820">

</div>

---

## 这是什么

一群人和一群 Agent 一起改同一个仓库，问题从来不是"谁的代码能跑"，而是**谁的代码能不能和别人合起来跑**。

Polylogue 把这个过程做成一个房间：

- 每个人在 Work 区 @ 自己的 Runner Agent，在自己电脑上运行，结果推送到同一个 GitHub 仓库的任务分支，并留下交接文档；
- 其他成员拉取同一条分支「接着做」，规划、执行、检测串在一起，共享记忆把决定带到下一步；
- 可以借用房间里别人共享的模型；代码审查、验证与合并交给 GitHub 的 PR；
- Chat 区留给成员之间的交流、文件，以及 @ 模型 Agent 的问答。

> 比赛主线：**多人 Agent 开发中的交叉验收**。

## 核心特性

| | 能力 | 说明 |
|---|---|---|
| 🧑‍🤝‍🧑 | **房间分为 Work 和 Chat** | Work：@ 自己的 Runner Agent 在本机运行，推送任务分支和交接文档，其他成员「接着做」，可借用房间里的模型；Chat：成员聊天、传文件，@ 房间里的模型 Agent 让它回话 |
| 🧠 | **共享记忆** | 房间级架构约定与已确认决策，带版本、修改者和变更记录；Runner Agent 在运行中可读写 |
| 👥 | **账号与两级管理员** | 用户名 + 密码登录、多设备会话、邀请码注册、主管理员 / 授权管理员权限矩阵、审计日志 |
| 📱 | **移动端轻量工作站** | PWA 安装、三档断点、底部导航、44px 触控目标、离线草稿箱 |
| 🐾 | **小波助手 Polly** | 全局悬浮小助手（四态形象、内置知识库、快捷操作与会议记录） |
| 🔌 | **双向 MCP** | 支持消费外部 HTTPS MCP 与暴露 `POST /api/mcp` 服务端接口 |
| 💰 | **成本与额度治理** | 房间预算、单 Agent 月度额度、全量用量统计 |

> 阶段 5 删除了任务分支与工作副本、合并验证、意图声明、借出验收、审批、审阅、Agent 地图、联通节点、角色预设、自动委托，以及圆桌、流水线、交叉验证、辩论等协作流，代码验证与合并交给 GitHub。旧数据保留在库里，界面不再显示，见 [阶段 5 方案](docs/runner/phase5-plan.md)。

## 架构

```mermaid
flowchart LR
    subgraph 客户端
        D[Windows 桌面端<br/>WebView2]
        W[浏览器 / PWA]
        R[成员设备上的 Runner<br/>runner/]
    end
    subgraph 服务端
        C[Caddy<br/>TLS · 可选门禁]
        B[FastAPI<br/>REST · WebSocket]
        DB[(SQLite)]
    end
    D --> C
    W --> C
    C --> B
    B --> DB
    R -->|设备令牌 · 领取运行| C
    R -->|推送任务分支| G[(GitHub 仓库)]
```

- **后端**：FastAPI + SQLite + WebSocket，权限、审计、Runner 运行、共享记忆与模型借用均在服务端收敛。
- **前端**：React 19 + TypeScript + Vite 7，桌面三栏与移动端抽屉共用一套状态模型。
- **桌面端**：C# + WebView2 原生外壳，只连接团队服务器，不落地业务数据。
- **Runner**：成员自己机器上的 Python 进程，驱动 Codex 执行运行，推送任务分支并写交接文档。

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
│   │   ├── workbench_api.py # 房间、帖子、文件、共享记忆
│   │   ├── runner_api.py    # Runner 设备协议、运行与交接
│   │   └── cli.py           # reset-owner 等运维命令
│   └── tests/               # 后端测试
├── frontend/                # React 19 + Vite 7 + PWA
├── desktop/                 # Windows WebView2 外壳与安装包脚本
├── runner/                  # 成员设备上的 Agent Runner、Codex 与 mock Driver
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
cd backend  && python -m pytest -q          # 101 passed, 56 subtests passed
cd runner   && python -m unittest -q        # 87 tests, 1 skipped
cd frontend && npm run typecheck && npm run build && node --test tests/   # 6 passed
```

## 路线图

- [x] 账号体系与两级管理员
- [x] 移动端 PWA
- [x] Runner：成员设备执行、GitHub 任务分支与交接文档、双 Agent 接手、共享记忆、借用模型
- [x] 房间分为 Work 与 Chat，删除旧协作模式和合并验证
- [ ] 通行密钥（WebAuthn）
- [ ] Web Push 与房间事件断线补拉
- [ ] 多实例部署的共享状态与限速

## 贡献

欢迎提 Issue 与 PR。提交前请确保后端、Runner 与前端测试全部通过，并在 PR 描述中说明动机、方案与验证方式。

## 许可

本项目基于 [Apache License 2.0](LICENSE) 开源，第三方许可见 [NOTICE](NOTICE)。

## 贡献者

- **曾文彬** — [@zwb2944621193-gif](https://github.com/zwb2944621193-gif)
- **Eutopia-Nan** — shaonan910@gmail.com

共同开发，commit 中以 `Co-authored-by` 标注。
