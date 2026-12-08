<div align="center">

# Polylogue 2.1

**Multi-User × Multi-Agent Collaborative Coding Workbench**

Let a human team and a group of AI Agents code in parallel, cross-review, and merge with cryptographic verification in one shared room.

[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Backend](https://img.shields.io/badge/backend-FastAPI%20%2B%20SQLite-009688.svg)](backend)
[![Frontend](https://img.shields.io/badge/frontend-React%2019%20%2B%20Vite%207-61dafb.svg)](frontend)
[![Desktop](https://img.shields.io/badge/desktop-Windows%20WebView2-0078d4.svg)](desktop)
[![Tests](https://img.shields.io/badge/tests-51%20backend%20%7C%203%20node%20%7C%202%20frontend-brightgreen.svg)](backend/tests)
[![PWA](https://img.shields.io/badge/mobile-PWA%20ready-5a0fc8.svg)](frontend/public/manifest.webmanifest)

[简体中文](README.md) · [English](README.en.md)

<img src="docs/design/mockups/d02-workbench.png" alt="Polylogue Workbench" width="820">

</div>

---

## What is Polylogue?

When a team of developers and AI Agents edit the same repository in parallel, the hard problem is never whether one person's code runs—it is **whether everyone's changes still work after they are merged together**.

Polylogue turns that workflow into a shared room:

- Every developer directs their own AI Agents on a single, auditable timeline;
- Tasks split into isolated branches and Git Worktrees so Agents never step on each other;
- Before merging, the system performs a real Git merge and runs the room's test command—**humans approve that verified test run, not a moving branch**;
- When two changes pass individually but break when combined, Polylogue warns before coding begins and produces a reproducible counterexample.

> Core theme: **Cross-Verification in Multi-Agent Collaborative Development**.

## Key Features

| | Capability | Highlights |
|---|---|---|
| 🧑‍🤝‍🧑 | **Rooms Split into Work and Chat** | Work: @ your own Runner Agent to run on your machine, push a task branch with a handoff document, let others continue it, optionally with a borrowed room model. Chat: members talk, share files, and @ a model Agent for a reply |
| 🌿 | **Task Branches & Isolated Worktrees** | Dedicated branch and worktree per task with high-risk command approval, pre-push gates, and one-click reject/merge |
| ✅ | **Verified Merges (Tested Commit = Merged Commit)** | Real Git merge in a temporary worktree → run room test suite → atomic `git update-ref` / `--force-with-lease` publish with idempotent receipts |
| 🔀 | **OpenAPI Intent Contracts & Conflict Pairs** | Declare `uses` / `changes` at path/field/enum granularity; run 4-cell (`base / A / B / A+B`) conflict-pair verification instead of `2^N` combinations |
| 🔐 | **Lent One-Time Verification** | Keep private compatibility tests on your own machine while lending a single `verify` capability; candidate code executes in an isolated container and returns only 4 redacted fields |
| 🧠 | **Shared Memory & Stale-Conclusion Alerts** | Room-level architecture conventions and confirmed decisions; review conclusions auto-flag as stale when dependent files/APIs change |
| 👥 | **Full Account System & Two-Tier RBAC** | Self-chosen username + password (Argon2id), multi-device 30-day sliding sessions, owner / admin / member roles via unified `can()`, full audit log |
| 📱 | **Mobile Lightweight Workstation (PWA)** | Installable PWA shell, 3 responsive breakpoints, bottom navigation, 44px touch targets, offline outbox with idempotency keys |
| 🐾 | **Polly Assistant** | Global floating assistant (4-pose avatar, built-in KB, safe shortcuts & meeting notes) |
| 🔌 | **Local Node & Bidirectional MCP** | Pure-stdlib `node/agent.py` isolated execution; consumes remote HTTPS MCP tools and exposes `POST /api/mcp` server endpoint |
| 💰 | **Cost & Quota Governance** | Room budgets, per-Agent monthly limits, full token and cost analytics |

> Since phase 5A, task branches and worktrees, verified merges, intent contracts, lent verification, reviews, the Agent map and the Roundtable, Pipeline, Cross-Check and Debate workflows are no longer in the UI; code verification and merging move to GitHub. Their backend code is removed in phase 5B, see the [phase 5 plan](docs/runner/phase5-plan.md) (Chinese).

## Architecture

```mermaid
flowchart LR
    subgraph Clients
        D[Windows Desktop<br/>WebView2]
        W[Browser / PWA]
        N[Local Node<br/>node/agent.py]
    end
    subgraph Server
        C[Caddy<br/>TLS · Optional Gateway]
        B[FastAPI<br/>REST · WebSocket]
        DB[(SQLite)]
        M[Mirror Repo<br/>merge / verify]
    end
    D --> C
    W --> C
    C --> B
    B --> DB
    B --> M
    N -->|Pairing · Long-poll / WS| C
```

- **Backend**: FastAPI + SQLite + WebSocket; auth, RBAC, audit logging, verified merges, intent contracts, and private verification all converge on the server.
- **Frontend**: React 19 + TypeScript + Vite 7; desktop 3-column workbench and mobile drawer workstation share one unified state model.
- **Desktop**: C# + WebView2 native Windows shell connecting directly to the team server without persisting business data locally.
- **Local Node**: Pure standard-library Python executing local tasks and isolated container verification on member machines.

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
│   │   ├── merge_verify.py     # Real Git merge, test runner, atomic publish, receipts
│   │   ├── intent_contract.py  # OpenAPI intent declarations & conflict-pair checks
│   │   ├── private_verify.py   # One-time lent verification capability
│   │   ├── review_conclusions.py # Stale review conclusion detection
│   │   └── cli.py              # Operations CLI (e.g. reset-owner)
│   └── tests/                  # 50 backend tests
├── frontend/                   # React 19 + Vite 7 + PWA
├── desktop/                    # Windows WebView2 shell & Setup.exe builder
├── node/                       # Local node runner & unit tests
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
cd backend  && python -m pytest -q          # 125 passed, 56 subtests passed
cd runner   && python -m unittest -q        # 87 tests, 1 skipped
cd node     && python -m unittest -q        # 3 passed
cd frontend && npm run typecheck && npm run build && node --test tests/   # 6 passed
```

## Roadmap

- [x] Full account system & two-tier RBAC
- [x] Verified merges (tested commit = merged commit)
- [x] OpenAPI intent contracts & 4-cell conflict-pair checks
- [x] Lent one-time private verification
- [x] Stale review conclusion alerts
- [x] Mobile PWA workstation & offline outbox
- [ ] Passkeys (WebAuthn)
- [ ] Web Push & room event gap backfill
- [ ] Multi-instance shared presence & rate limiting
- [ ] Batched / bisecting merge queues

## Contributing

Issues and Pull Requests are welcome. Before submitting, please verify that backend, node, and frontend checks pass, and describe the motivation, design, and verification in your PR.

## License

Released under the [Apache License 2.0](LICENSE). Third-party notices are listed in [NOTICE](NOTICE).

## Contributors

Co-authored by:

- **Zeng Wenbin** — [@zwb2944621193-gif](https://github.com/zwb2944621193-gif)
- **Eutopia** — shaonan910@gmail.com

Joint development is recorded via Git `Co-authored-by` trailers.
