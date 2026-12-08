<div align="center">

# Polylogue 2.1

**Multi-User × Multi-Agent Collaborative Coding Workbench**

Let a human team and a group of AI Agents code in parallel, cross-review, and merge with cryptographic verification in one shared room.

[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Backend](https://img.shields.io/badge/backend-FastAPI%20%2B%20SQLite-009688.svg)](backend)
[![Frontend](https://img.shields.io/badge/frontend-React%2019%20%2B%20Vite%207-61dafb.svg)](frontend)
[![Desktop](https://img.shields.io/badge/desktop-Windows%20WebView2-0078d4.svg)](desktop)
[![Tests](https://img.shields.io/badge/tests-101%20backend%20%7C%2087%20runner%20%7C%206%20frontend-brightgreen.svg)](backend/tests)
[![PWA](https://img.shields.io/badge/mobile-PWA%20ready-5a0fc8.svg)](frontend/public/manifest.webmanifest)

[简体中文](README.md) · [English](README.en.md)

<img src="docs/design/mockups/d02-workbench.png" alt="Polylogue Workbench" width="820">

</div>

---

## What is Polylogue?

When a team of developers and AI Agents edit the same repository in parallel, the hard problem is never whether one person's code runs—it is **whether everyone's changes still work after they are merged together**.

Polylogue turns that workflow into a shared room:

- In Work, each member @-mentions their own Runner Agent, which runs on their machine, pushes a task branch to the shared GitHub repository and leaves a handoff document;
- Other members pull the same branch and continue it, chaining plan, implement and check, with shared memory carrying decisions forward;
- Members can borrow a model someone shared in the room; code review, verification and merging happen in GitHub pull requests;
- Chat is for people talking to each other, sharing files and asking model Agents.

> Core theme: **Cross-Verification in Multi-Agent Collaborative Development**.

## Key Features

| | Capability | Highlights |
|---|---|---|
| 🧑‍🤝‍🧑 | **Rooms Split into Work and Chat** | Work: @ your own Runner Agent to run on your machine, push a task branch with a handoff document, let others continue it, optionally with a borrowed room model. Chat: members talk, share files, and @ a model Agent for a reply |
| 🧠 | **Shared Memory** | Room-level conventions and confirmed decisions with versions, editors and history; Runner Agents can read and write it during a run |
| 👥 | **Full Account System & Two-Tier RBAC** | Self-chosen username + password (Argon2id), multi-device 30-day sliding sessions, owner / admin / member roles via unified `can()`, full audit log |
| 📱 | **Mobile Lightweight Workstation (PWA)** | Installable PWA shell, 3 responsive breakpoints, bottom navigation, 44px touch targets, offline outbox with idempotency keys |
| 🐾 | **Polly Assistant** | Global floating assistant (4-pose avatar, built-in KB, safe shortcuts & meeting notes) |
| 🔌 | **Bidirectional MCP** | Consumes remote HTTPS MCP tools and exposes a `POST /api/mcp` server endpoint |
| 💰 | **Cost & Quota Governance** | Room budgets, per-Agent monthly limits, full token and cost analytics |

> Phase 5 removed task branches and worktrees, verified merges, intent contracts, lent verification, approvals, reviews, the Agent map, linked nodes, role presets, automatic delegation and the Roundtable, Pipeline, Cross-Check and Debate workflows; code verification and merging move to GitHub. Old records stay in the database but are no longer shown. See the [phase 5 plan](docs/runner/phase5-plan.md) (Chinese).

## Architecture

```mermaid
flowchart LR
    subgraph Clients
        D[Windows Desktop<br/>WebView2]
        W[Browser / PWA]
        R[Runner on member devices<br/>runner/]
    end
    subgraph Server
        C[Caddy<br/>TLS · Optional Gateway]
        B[FastAPI<br/>REST · WebSocket]
        DB[(SQLite)]
    end
    D --> C
    W --> C
    C --> B
    B --> DB
    R -->|Device token · claim runs| C
    R -->|Push task branches| G[(GitHub repository)]
```

- **Backend**: FastAPI + SQLite + WebSocket; auth, RBAC, audit logging, Runner runs, shared memory and model borrowing all converge on the server.
- **Frontend**: React 19 + TypeScript + Vite 7; desktop 3-column workbench and mobile drawer workstation share one unified state model.
- **Desktop**: C# + WebView2 native Windows shell connecting directly to the team server without persisting business data locally.
- **Runner**: A Python process on each member's machine that drives Codex, pushes task branches and writes handoff documents.

## Quick Start

### Docker Compose (Recommended)

```bash
git clone https://github.com/zwb2944621193-gif/Polylogue-Hub.git
cd Polylogue-Hub

cp .env.example .env
cp deploy/backend.env.example deploy/backend.env
```

Edit `.env` and set your domain:

```bash
SITE_HOST=polylogue.example.com
```

Edit `deploy/backend.env` and set the initial owner invite code (`A-Z`, `2-9`, recommended 10 chars):

```bash
ADMIN_INVITE_CODE=ABCDEFGHJK
```

Build and launch:

```bash
cd frontend && npm ci && VITE_MOCK=0 npm run build && cd ..
docker compose up -d --build
```

Open `https://your-domain`, register the owner account using the initial admin code, and invite teammates to register with their own username and password.

> Caddy Basic Auth gateway is **disabled by default**. Set `GATEWAY_USER` / `GATEWAY_HASH` / `GATEWAY_TOKEN` in `.env` if you want an extra outer perimeter gate.

### Local Development

```bash
# Backend
cd backend
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -e .
ADMIN_INVITE_CODE=ABCDEFGHJK uvicorn app.main:app --reload --port 8000

# Frontend (separate terminal)
cd frontend
npm install
npm run dev
```

### Windows Desktop Build

```powershell
pwsh desktop/Build.ps1 -Sdk <WebView2 SDK Directory>
pwsh desktop/Build-Setup.ps1 -Payload <payload.zip> -Output Polylogue-2.1-Setup.exe
```

## Project Structure

```text
├── backend/                    # FastAPI + SQLite + WebSocket
│   ├── app/
│   │   ├── auth.py             # Accounts, Argon2id, sessions, reset codes, rate limits
│   │   ├── permissions.py      # Role matrix & unified can() checker
│   │   ├── workbench_api.py    # Rooms, posts, files, shared memory
│   │   ├── runner_api.py       # Runner device protocol, runs and handoffs
│   │   └── cli.py              # Operations CLI (e.g. reset-owner)
│   └── tests/                  # Backend tests
├── frontend/                   # React 19 + Vite 7 + PWA
├── desktop/                    # Windows WebView2 shell & Setup.exe builder
├── runner/                     # Agent Runner on members' devices, Codex and mock drivers
├── deploy/                     # Caddyfile, entrypoint, backup & rollback scripts
├── docs/
│   ├── api-phase1.md           # Phase 1 API reference
│   └── design/                 # UI spec & 43 screen mockups
├── CHANGELOG.md
└── docker-compose.yml
```

## Documentation

- [Changelog](CHANGELOG.md)
- [v2.2 Architecture Roadmap](docs/roadmap-v2.2.md)
- [API Reference](docs/api-phase1.md)
- [UI Specification](docs/design/phase1-ui-spec.md)
- [Mockup Index](docs/design/mockups/index.html)
- [Deployment Guide](deploy/DEPLOY.md)

## Testing

```bash
cd backend  && python -m pytest -q          # 101 passed, 56 subtests passed
cd runner   && python -m unittest -q        # 87 tests, 1 skipped
cd frontend && npm run typecheck && npm run build && node --test tests/   # 6 passed
```

## Roadmap

- [x] Full account system & two-tier RBAC
- [x] Mobile PWA workstation & offline outbox
- [x] Runner: member-device runs, GitHub task branches with handoff documents, two-Agent continuation, shared memory, borrowed models
- [x] Rooms split into Work and Chat; legacy modes and merge verification removed
- [ ] Passkeys (WebAuthn)
- [ ] Web Push & room event gap backfill
- [ ] Multi-instance shared presence & rate limiting

## Contributing

Issues and Pull Requests are welcome. Before submitting, please verify that backend, Runner, and frontend checks pass, and describe the motivation, design, and verification in your PR.

## License

Released under the [Apache License 2.0](LICENSE). Third-party notices are listed in [NOTICE](NOTICE).

## Contributors

Co-authored by:

- **Zeng Wenbin** — [@zwb2944621193-gif](https://github.com/zwb2944621193-gif)
- **Eutopia** — shaonan910@gmail.com

Joint development is recorded via Git `Co-authored-by` trailers.
