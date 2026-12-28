# MyPop-music — Phase 0 Decision Log & Phase 1 BaseCore Architecture Design (v1.1 — Remediated)

> [!IMPORTANT]
> **Strict Gate Status (`OC-5`):**
> - **Phase 1 Status:** **`CLOSED / APPROVED` (2026-12-28)** *(All 16 findings adjudicated & applied via `CHG-001`–`CHG-016`; `DECISION-001`–`DECISION-003` Option A + `/grill-me` micro-decisions `G-001`–`G-006` locked by User; `ADR-0001`–`ADR-0010` promoted to **`Accepted`**).*
> - **Phase 2 Status:** **`AUTHORIZED — Day-0 Pre-Flight`** *(Code generation begins only after reviewing Day-0 Pre-Flight diagnostics).*
> - **Workspace State:** `F:\Build\MyPop-music` contains the **33 approved empty directories** + `docs/` documentation files ONLY (zero code, zero Dockerfiles, zero configs, zero migrations, no `.git`).
>
> **Environment Baseline (`Verified` 2026-12-28):** Local Windows tools: `go1.26.0 windows/amd64`, `node v22.14.0`, `npm 11.7.0`, `pnpm 10.6.2`, `docker 29.8.2`, `git 2.51.0.windows.1`. Missing locally: `bun`, `golangci-lint`, `gcc` (for local `-race`). *(Toolchain drift vs `OC-4` pins is a Phase 2 Day-0 Pre-Flight prerequisite.)*

---

## Stage 1 Summary

| Field | Value |
| :--- | :--- |
| **Objective** | Formalize `D-001`–`D-014`, `OC-1`–`OC-5`, User-approved `DECISION-001`–`DECISION-003` (Option A), and all 16 adjudicated review fixes (`CHG-001`–`CHG-016`) into a final approval-ready BaseCore Architecture Baseline. |
| **Scope** | Architecture, boundaries, acyclic DAG & `depguard`, monorepo layout, core sequence flows, container hardening contracts, security/backup/streaming/PWA specs, `docs/adr/ADR-0001..0010.md`, and updated Phase 2 `AC-1`–`AC-12`. **No product features, no code, no Dockerfiles, no configs.** |
| **Deliverables** | Updated Blueprint (this file), updated [claude_code_review_package.md](./claude_code_review_package.md), 10 full MADR files in [docs/adr/](./adr/), Adjudication Decision Log, Change Plan, and Approval Checklist in [docs/review/](./review/). |
| **Acceptance Criteria** | `AC-1.1` All `D-001`–`D-014` traced (`DECISION-001..003` Option A amendments recorded). `AC-1.2` All `OC-1`–`OC-5` reflected. `AC-1.3` Claude Code review completed (`16/16` findings adjudicated & applied). `AC-1.4` User grants final Architecture Baseline approval before Phase 2. |
| **Status** | **`CLOSED / APPROVED` (2026-12-28)** — **Phase 2 `AUTHORIZED — Day-0 Pre-Flight`**. |

---

## 1. Phase 0 — Approved Discovery Decision Log & Operational Amendments

### 1.1 Architectural Baseline (`D-001` – `D-014`, incl. User-Approved `DECISION-001..003` Amendments)

| ID | Category | Approved Decision (v1.1) | Status | ADR |
| :--- | :--- | :--- | :--- | :--- |
| `D-001` | System Boundaries | Personal/Family multi-user (1–10 users), `admin`/`member`, `user_id` ownership from day 1, no SaaS multi-tenancy; Gonic hidden behind Go BFF using Subsonic API `v1.16.1` token+salt & dedicated non-admin service account after rotating default `admin:admin`. | `APPROVED` | [ADR-0001](./adr/ADR-0001.md) |
| `D-002` | Frontend | SolidJS + Vite + TypeScript strict, `@solidjs/router`, Tailwind CSS v4 tokens, Dark/Light theme, Liquid Glass cap (2–3 layers + reduced-transparency fallback), strict App-Shell PWA (`navigateFallbackDenylist`, zero caching of `/api/*`, audio, `Range`, `206`). | `APPROVED` | [ADR-0002](./adr/ADR-0002.md) |
| `D-003` | Backend | Go `1.27.5` Modular Monolith, `net/http`, manual DI, `encoding/json` v1, acyclic DAG (`backend/migrations/embed.go`, stdlib-only `health`), graceful shutdown (`streamShutdownCtx` + `sync.WaitGroup`). *Amended by `DECISION-002` (Option A): `internal/platform/worker` deferred from BaseCore; semaphores & `errgroup.SetLimit` retained.* | `APPROVED` | [ADR-0003](./adr/ADR-0003.md) |
| `D-004` | Database | `modernc.org/sqlite`, `CGO_ENABLED=0`, WAL + split DSNs (`Writer`: `_txlock=immediate`, `cache_size(-8000)`; `Reader`: `query_only(ON)`, `cache_size(-4000)`; no `temp_store(MEMORY)`), shutdown `wal_checkpoint(TRUNCATE)`, `goose` + `embed.FS`, `app_meta`-only `00001`, local disk only, never read Gonic DB. | `APPROVED` | [ADR-0004](./adr/ADR-0004.md) |
| `D-005` | AuthN/AuthZ | Opaque server-side session (SHA-256 hash), `__Host-` cookie prefix when `Secure`, `HttpOnly` + `SameSite=Lax`, bounded Argon2id (`m=32768 KiB, t=2, p=1`, semaphore `max=2`), two-layer CSRF (Pre-AuthN `Origin`/`Sec-Fetch-Site`/`Content-Type`, Post-AuthN `X-CSRF-Token`), hard-capped rate limiter (`10,000` + LRU), session rotation, throttled `last_seen_at`, dummy hash, admin bootstrap. | `APPROVED` | [ADR-0005](./adr/ADR-0005.md) |
| `D-006` | Infrastructure | Multi-arch Docker Compose (`amd64`/`arm64`), optional Caddy overlay (zero duplicate proxy), per-container hardening contracts (`gonic` `:4747` zero `cap_add`; `caddy` `80:8080`/`443:8443` + `/data`/`/config`; distroless `backend` `/data` UID `65532`), `pids_limit`, `stop_grace_period: 20s`. *Amended by `DECISION-001` (Option A): Go Backend serves `apps/web/dist` directly (no standalone static `web` runtime container).* | `APPROVED` | [ADR-0006](./adr/ADR-0006.md) |
| `D-007` | Runtime & Resources | Target host RAM budget 3.5 GB; `mem_limit` hard cgroup ceilings (`backend: 512M`, `gonic: 768M`, `caddy: 128M`); **provisional/experimental `GOMEMLIMIT=360MiB`** (NOT benchmarked), `1 MiB` JSON body cap, `cpus` & `pids_limit`, Phase 3 Linux cgroup v2 + PSI benchmark protocol. | `APPROVED` | [ADR-0006](./adr/ADR-0006.md) |
| `D-008` | Security & Obs | `log/slog` JSON (with redaction + `*url.Error` query strip), `/healthz` (liveness only), `/readyz` (non-blocking Gonic soft status, `1s` timeout, `5–10s` cache), Request ID, safe error envelope, `*_FILE` secrets, security headers. *Amended by `DECISION-002` (Option A): `/metrics` listener deferred from BaseCore.* | `APPROVED` | [ADR-0007](./adr/ADR-0007.md) |
| `D-009` | Testing & Quality | `go test`, `CGO_ENABLED=1 go test -race` (Linux CI), `golangci-lint v2.13.2+` (`version: "2"`, `depguard`, `sqlclosecheck`, `rowserrcheck`), `govulncheck`, `GOTOOLCHAIN=local`, TS strict, ESLint, Vitest, Playwright (incl. SW `/healthz`), multi-arch Docker & Compose boot tests. | `APPROVED` | [ADR-0008](./adr/ADR-0008.md) |
| `D-010` | Repository | Monorepo: `.github/workflows`, `.agent-state` (gitignored), `apps/web`, `backend`, `docs`, `infra`, `scripts`, `tests`. *Amended by `DECISION-003` (Option A): exact 4 root `.md` files (`AGENTS.md`, `README.md`, `ARCHITECTURE.md`, `SECURITY.md`) + canonical continuity in `docs/` (`docs/handoff.md`, `docs/memory.md`, `docs/decisions.md`, `docs/sessions/`, `docs/adr/`, `docs/runbooks/`); NO top-level `handoff/` folder.* | `APPROVED` | [ADR-0009](./adr/ADR-0009.md) |
| `D-011` | AI Agent Governance | Claude Code = Lead Architect (`ARCHITECTURE.md`, `docs/adr/`); Codex = single-writer (`backend/`, `apps/web/src/`); Antigravity = single-writer (`infra/`, `scripts/`, `.github/`, `tests/e2e/`, `docs/handoff.md`). Branch/worktree isolation + `.github/CODEOWNERS`. | `APPROVED` | [ADR-0009](./adr/ADR-0009.md) |
| `D-012` | Scalability | Modular Monolith, selective Ports & Adapters (`MediaStreamPort` full for `AC-9`; `MediaCatalogPort` minimal `Ping(ctx)` in BaseCore; `JobQueuePort` deferred), no microservices. | `APPROVED` | [ADR-0003](./adr/ADR-0003.md) |
| `D-013` | Media Streaming | Backend streaming proxy: `format=raw` default, `doSanitized` `*url.Error` query strip, `HEAD`/`Range`/`If-Range` & `200`/`206`/`304`/`416` pass-through, 32 KB loop, `ResponseController.SetWriteDeadline(30s)` + `Unwrap()`, stream semaphore (`4/user`, `16 global`), `X-Accel-Buffering: no`, dedicated seek rate-limit bucket, `streamShutdownCtx`. | `APPROVED` | [ADR-0010](./adr/ADR-0010.md) |
| `D-014` | Backup & Recovery | Host cron/systemd (`OC-3`) schedules `scripts/backup-sqlite.sh` (`flock`, `>=2x` disk check, retention, logging); **execution runs inside Backend UID `65532:65532`** (`VACUUM INTO` + `PRAGMA integrity_check` + `fsync` + atomic rename + `.sha256`); host `root` / `sqlite3` forbidden on live `app.db`; separate Gonic DB backup. | `APPROVED` | [ADR-0004](./adr/ADR-0004.md) |

### 1.2 Operational Confirmations (`OC-1` – `OC-5`) & User Adjudication Decisions (`DECISION-001` – `DECISION-003`)

| ID | Topic | Confirmed Choice | Status |
| :--- | :--- | :--- | :--- |
| `OC-1` | Reverse Proxy | **Caddy optional overlay** (Topology A) OR **external Nginx / Cloudflare Tunnel** (Topology B). Zero duplicate proxy. Both forward to single upstream `backend:8080` (`DECISION-001` Option A). | `APPROVED` |
| `OC-2` | Server Architecture | Multi-platform **`linux/amd64` + `linux/arm64`** Docker builds; confirm actual `uname -m` on target server before production deploy. | `APPROVED` |
| `OC-3` | SQLite Backup | **Host cron / systemd timer** invoking `scripts/backup-sqlite.sh` (no always-on backup container). Script triggers Backend binary under **UID `65532:65532`** (`VACUUM INTO` + `integrity_check`); never host `root` `sqlite3` on live DB. | `APPROVED` |
| `OC-4` | Toolchain Pin | **Go `1.27.5`**, **pnpm `10.34.10`**, **Node.js exact `26.x.y` Active LTS** (patch locked Day 0), **`golangci-lint v2.13.2+`** (`version: "2"`), `GOTOOLCHAIN=local` in CI, pinned Docker SHA256 digests, split `CGO_ENABLED=0` build vs `CGO_ENABLED=1` `-race` CI. | `APPROVED` |
| `OC-5` | Phase 2 Gate | Independent review completed (`16/16` adjudicated & remediated), `/grill-me` locked (`G-001`–`G-006`), `ADR-0001`–`ADR-0010` **`Accepted`**. **Phase 1 `CLOSED / APPROVED` (2026-12-28); Phase 2 `AUTHORIZED — Day-0 Pre-Flight`.** | `APPROVED` |
| `DECISION-001` | Frontend SPA Deployment | **Option A:** Go Backend serves `apps/web/dist` directly (no standalone runtime `web` container; unified multi-stage `backend.Dockerfile`). | `APPROVED` (2026-12-28) |
| `DECISION-002` | Worker & `/metrics` | **Option A:** Defer `internal/platform/worker/` and `internal/platform/metrics/` from BaseCore; retain graceful shutdown, `streamShutdownCtx`, semaphores & `errgroup.SetLimit`. | `APPROVED` (2026-12-28) |
| `DECISION-003` | Handoff & Root Docs | **Option A:** Canonical continuity in `docs/` (`docs/handoff.md`, `docs/memory.md`, `docs/decisions.md`, `docs/sessions/`, NO top-level `handoff/`) + exact 4 root `.md` files (`AGENTS.md`, `README.md`, `ARCHITECTURE.md`, `SECURITY.md`). | `APPROVED` (2026-12-28) |

### 1.3 Toolchain Pin Matrix & Verified Local Drift (`OC-4`, `CHG-010`)

| Tool | Pinned Target (`OC-4`) | Official Release Status (`Verified` 2026-12-28) | Local Windows Host (`Verified`) | Day-0 Pre-Flight Requirement |
| :--- | :--- | :--- | :--- | :--- |
| Go | `1.27.5` | Released `2026-12-08` (security fixes in `net/http`, `encoding/json`, `mime`, etc.) | `go1.26.0 windows/amd64` | **Upgrade required** (or containerized Go `1.27.5`) |
| pnpm | `10.34.10` | Released ~`2026-12-10` (fixes Windows `cross-spawn` `GHSA-ghv9-86vm-4v8m` & YAML merge limits) | `10.6.2` | **Upgrade required** |
| Node.js | Exact **`26.x.y`** Active LTS (Lithium) | Active LTS since `2026-10-28`, EOL `2029-04-30` (`22.x` EOL `2027-04-30`) | `v22.14.0` | **Upgrade & lock exact patch Day 0** |
| `golangci-lint` | **`v2.13.2+`** (`version: "2"` schema) | `v2.13.0+` required for Go `1.27` | `NOT FOUND` | **Install pinned v2 binary / CI** |
| Docker Images | Multi-arch pinned tag + SHA256 digest | Verify `amd64` + `arm64` manifests (`golang:1.27.5`, `sentriz/gonic`) | Docker `29.8.2` | **Verify Day 0 (`docker manifest inspect`)** |

---

## 2. Overall System Architecture

### 2.1 High-Level Deployment & Trust Boundary Diagram (`DECISION-001` Option A)

```mermaid
flowchart TB
  subgraph Internet["External Network / Client Devices"]
    Browser["Browser / Mobile PWA (SolidJS)"]
    GH["GitHub Actions CI/CD"]
  end

  subgraph Edge["Edge Layer (Dual Topology OC-1 — Zero Duplicate Proxy)"]
    Proxy["Optional Caddy Overlay (Topology A) OR External Nginx / Cloudflare Tunnel (Topology B)"]
  end

  subgraph DockerPublic["Docker Network: edge_net"]
    Backend["Go Backend Modular Monolith (net/http, distroless 65532:65532, CGO_ENABLED=0, serves API + apps/web/dist)"]
  end

  subgraph DockerInternal["Docker Network: media_internal (internal: true)"]
    Gonic["Gonic (sentriz/gonic, un-forked, non-root, :4747, zero cap_add)"]
  end

  subgraph Storage["Local Persistent Disk Volumes (No SMB/NFS for SQLite)"]
    AppDB[("app.db (SQLite WAL, UID 65532:65532)")]
    GonicDB[("gonic.db (Gonic Internal - NEVER touched by Backend)")]
    MusicVol[("Music Library Volume (ro for Gonic)")]
    BackupVol[("Backup Staging / Snapshots")]
  end

  Browser -->|"HTTPS (443) - __Host- Cookie + Two-Layer CSRF"| Proxy
  Proxy -->|"Single Upstream HTTP backend:8080 (API + SPA dist + /healthz + /readyz)"| Backend
  Backend -->|"HTTP Subsonic v1.16.1 + Range (format=raw, doSanitized)"| Gonic
  Backend -->|"Split WAL Pools (Writer=1 immediate / Reader=4 query_only)"| AppDB
  Gonic -->|"Read/Write (Owned solely by Gonic)"| GonicDB
  Gonic -->|"Read-only audio files"| MusicVol
  Backend -.->|"Host timer triggers UID 65532: VACUUM INTO + integrity_check"| BackupVol
  GonicDB -.->|"Separate safe backup procedure"| BackupVol
```

### 2.2 Provisional RAM & Resource Budget (3.5 GB Host Ceiling — **NOT Benchmarked**, `CHG-012`)

> [!WARNING]
> **cgroup v2 vs `GOMEMLIMIT`:** Docker `mem_limit: 512M` is a **hard Linux cgroup v2 ceiling** (kernel sends `SIGKILL` if exceeded). **`GOMEMLIMIT=360MiB` is an experimental/provisional Go GC soft target — NOT a benchmarked guarantee against OOM-kill.** All numbers below MUST be verified via the Phase 3 Linux cgroup v2 + PSI benchmark protocol (`memory.current`, `memory.peak`, `memory.pressure`, Go `MemStats`) across 5 load profiles: (1) idle, (2) 5 direct streams, (3) 2 concurrent `ffmpeg` transcodes + scan, (4) Argon2id login burst, (5) live `VACUUM INTO` under load.

| Component | Idle Est. | `mem_limit` | `cpus` | `pids_limit` | Notes |
| :--- | :---: | :---: | :---: | :---: | :--- |
| Host OS + Kernel + Dockerd | ~450 MB | *(host reserved)* | — | — | Verify on target host |
| Optional Caddy Overlay *(Topology A)* | ~25–40 MB | `128M` | `0.5` | `64` | Disabled in Topology B |
| External Nginx / `cloudflared` *(Topology B)* | ~40–100 MB | *(external)* | — | — | Replaces Caddy |
| Go Backend (`backend`, incl. SPA `dist`) | ~25–60 MB | `512M` | `1.0` | `64` | Provisional `GOMEMLIMIT=360MiB`, `1 MiB` JSON body cap |
| Gonic (`sentriz/gonic`, un-forked) | ~30–80 MB | `768M` | `1.5` | `128` | Verify `ffmpeg` transcode spike |
| **Total Stack Cap (Topology A)** | **~530–630 MB** | **~1,408 MB** | — | — | Leaves ~1.6–2.0 GB OS page cache / backup headroom |

---

## 3. Repository Structure (Approved Monorepo Skeleton — `DECISION-001..003` Option A)

```text
MyPop-music/
├── AGENTS.md                        # Root 1/4: AI governance, single-writer ownership, continuity protocol
├── README.md                        # Root 2/4: Quickstart, local dev & test commands
├── ARCHITECTURE.md                  # Root 3/4: System overview, BaseCore scope, boundaries
├── SECURITY.md                      # Root 4/4: Threat model, controls, secrets policy, reporting
├── .editorconfig / .gitignore / .gitattributes / .env.example / Makefile
├── .github/workflows/               # CI quality gates (mirror scripts/verify.*) + CODEOWNERS
├── .agent-state/                    # Gitignored intra-task scratchpad
├── apps/web/                        # SolidJS + Vite + TS strict + Tailwind v4 + PWA
│   ├── public/
│   └── src/{app/, components/, config/, design-system/, features/, lib/, test/}
├── backend/                         # Go 1.27.5 Modular Monolith (single go.mod, .golangci.yml v2)
│   ├── cmd/server/                  # Minimal entrypoint
│   ├── migrations/                  # 00001_baseline_schema.sql (app_meta only) + embed.go (//go:embed *.sql)
│   └── internal/
│       ├── app/                     # Composition root (manual DI, lifecycle, streamShutdownCtx)
│       ├── config/                  # Typed config + fail-fast validation (*_FILE secrets)
│       ├── ports/                   # MediaStreamPort (full), MediaCatalogPort (Ping only in BaseCore)
│       ├── health/                  # Stdlib-only /healthz & non-blocking /readyz (CheckFunc)
│       ├── identity/                # stdlib + argon2 only (Principal, Role, SessionStore, bounded Argon2id)
│       ├── modules/                 # Future bounded-context domain modules
│       └── platform/
│           ├── logger/              # log/slog JSON + redaction
│           ├── httpx/               # Server, middleware, SPA static handler, CSRF, rate limit, Unwrap()
│           ├── sqlite/              # modernc.org/sqlite split WAL pools + VACUUM INTO backup helper
│           ├── migrations/          # goose runner importing backend/migrations.FS
│           └── gonic/               # Subsonic v1.16.1 client (doSanitized) + Range stream proxy
├── infra/
│   ├── docker/                      # Unified multi-stage backend.Dockerfile (builds SPA + Go) + Caddyfile
│   ├── compose/                     # docker-compose.yml + .dev.yml + .caddy.yml (optional overlay)
│   └── backup/                      # Host cron / systemd timer templates
├── scripts/                         # verify.ps1/.sh, backup-sqlite.sh (triggers UID 65532), restore-sqlite.sh
├── tests/{e2e/, integration/}       # Playwright smoke + cross-container/backup/stream tests
└── docs/
    ├── adr/                         # ADR-0001.md .. ADR-0010.md (complete MADR format)
    ├── architecture/                # Diagrams, RAM benchmark logs
    ├── runbooks/                    # deployment.md (Gonic admin:admin rotation), testing.md, backup-restore.md
    ├── review/                      # Independent review findings, adjudication log, change plan, checklist
    ├── sessions/                    # Archived session summaries
    ├── handoff.md                   # Canonical current handoff (replaces top-level handoff/)
    ├── memory.md                    # Deduplicated durable project facts
    └── decisions.md                 # Discovery & operational decision log (D-NNN, OC-N, DECISION-NNN)
```

*(Deferred from BaseCore per `DECISION-002` Option A: `backend/internal/platform/worker/`, `backend/internal/platform/metrics/`. Removed per `DECISION-001` Option A: standalone runtime `web.Dockerfile`. Removed per `DECISION-003` Option A: top-level `handoff/` folder and 4 redundant root `.md` files.)*

---

## 4. Module Boundaries & Acyclic DAG (`CHG-007`)

### 4.1 Dependency Direction Diagram (Zero Cycles)

```mermaid
flowchart LR
  Main["cmd/server"] --> App["internal/app (Composition Root)"]
  App --> Config["internal/config"]
  App --> Platform["internal/platform/*"]
  App --> Health["internal/health (stdlib CheckFunc)"]
  App --> Identity["internal/identity (stdlib + argon2)"]
  App --> Ports["internal/ports"]

  PlatformMigrations["platform/migrations"] --> EmbedSQL["backend/migrations (embed.go)"]
  PlatformGonic["platform/gonic"] --> Ports
  PlatformGonic --> Config
  PlatformGonic --> PlatformLogger["platform/logger"]
  PlatformSQLite["platform/sqlite"] --> Config
  PlatformHTTP["platform/httpx"] --> Identity
  PlatformHTTP --> PlatformLogger

  Modules["internal/modules/* (Future)"] -.-> Ports
  Modules -.-> Identity
```

### 4.2 Strict Dependency Rules (`backend/.golangci.yml` `version: "2"` `depguard` + ESLint)

| Source Layer | May Import | **FORBIDDEN** Imports |
| :--- | :--- | :--- |
| `cmd/server` | `internal/app` | All other `internal/*` directly |
| `internal/config` | Stdlib only (+ minimal env parser if approved) | `platform/*`, `health`, `identity`, `modules/*` |
| `internal/ports` | Stdlib only | Concrete adapters (`platform/gonic`, `platform/sqlite`, `modernc.org/sqlite`) |
| `backend/migrations` | Stdlib (`embed`) only | Any `internal/*` package |
| `internal/platform/logger` | Stdlib (`log/slog`) | `httpx`, `sqlite`, `gonic`, `migrations`, `modules/*` |
| `internal/platform/sqlite` | Stdlib, `modernc.org/sqlite`, `internal/config` | `platform/gonic`, `platform/httpx`, `modules/*` |
| `internal/platform/migrations` | Stdlib, `goose`, `backend/migrations` | `platform/gonic`, `platform/httpx`, `modules/*` |
| `internal/platform/httpx` | Stdlib, `internal/identity`, `internal/platform/logger` | `platform/gonic`, `platform/sqlite`, `modules/*` |
| `internal/platform/gonic` | Stdlib, `internal/ports`, `internal/config`, `internal/platform/logger` | `platform/sqlite`, `internal/identity`, `modules/*` |
| `internal/identity` | Stdlib, `golang.org/x/crypto/argon2` | **`platform/httpx`**, `platform/gonic`, `platform/sqlite`, `modules/*` |
| `internal/health` | Stdlib only (`CheckFunc`) | **`platform/sqlite`**, `platform/gonic`, `ports`, `modules/*` |
| `internal/modules/*` *(future)* | `internal/ports`, `internal/identity` | `platform/gonic`, direct `modernc.org/sqlite`, sibling module cycles |
| `apps/web/src/components` | `design-system`, `lib` | `features/*`, `app/*` |
| `apps/web/src/features/*` *(future)* | `components`, `design-system`, `lib` | Gonic URLs, sibling feature internals |

---

## 5. Single-Writer Ownership & Multi-Agent Governance (`D-011`, `CHG-011`)

| Module / Path | Single-Writer Owner | Approver for Boundary Change |
| :--- | :--- | :--- |
| `ARCHITECTURE.md`, `docs/adr/`, `docs/decisions.md` | **Claude Code** (Lead Architect) | User + Lead Architect |
| `backend/` (`cmd/`, `internal/`, `migrations/`, `.golangci.yml`) | **Codex** (Implementation & Unit/Int Tests) | Lead Architect (protected by `CODEOWNERS`) |
| `apps/web/src/` (components, design-system, app, lib, Vitest) | **Codex** (Implementation & Unit Tests) | Lead Architect for stack/token shifts |
| `infra/`, `scripts/`, `.github/`, `tests/e2e/`, `docs/handoff.md` | **Antigravity** (Orchestration, Infra, CI, Playwright QA) | User for prod/deploy/security policy |
| `AGENTS.md`, `SECURITY.md` | Protected (`CODEOWNERS`) | User + Lead Architect |

- **Worktree Isolation Rule:** Never allow two agents to edit the same working tree concurrently; use sequential handoffs or isolated git branches/worktrees.
- **UI QA Boundary:** When Antigravity finds UI bugs during Playwright QA, it files a scoped fix task for Codex (or applies on a dedicated sequential branch), never modifying `apps/web/src/` concurrently.

---

## 6. Core Data Flows (BaseCore Level)

### 6.1 Request Lifecycle (Two-Layer CSRF, Bounded Argon2id, Errors) (`CHG-003`)

```mermaid
sequenceDiagram
  autonumber
  participant C as Browser / PWA
  participant P as Edge Proxy (Optional Caddy / External)
  participant MW as httpx Middleware (Unwrap() enabled)
  participant H as Handler (API / Auth / SPA dist)
  participant DB as SQLite WAL (Writer=1 / Reader=4)

  C->>P: HTTPS Request (__Host- Cookie + Origin + X-CSRF-Token)
  P->>MW: Forward HTTP to backend:8080 (+ Trusted X-Forwarded-For)
  MW->>MW: 1. Recovery -> 2. RequestID -> 3. RealIP (TRUSTED_PROXIES CIDR)
  MW->>MW: 4. slog JSON Access Log (redacted) -> 5. Security Headers
  MW->>MW: 6. Rate Limiter (10k LRU cap; separate stream bucket) -> 7. MaxBytes (1 MiB JSON)
  MW->>MW: 8. Pre-AuthN CSRF (mutating): Origin + Sec-Fetch-Site + Content-Type: application/json
  MW->>MW: 9. AuthN Session Lookup (SHA-256 hash; throttled last_seen_at 1x/10m)
  MW->>MW: 10. Post-AuthN CSRF (authenticated mutating): session-bound X-CSRF-Token
  MW->>H: Route Dispatch (per-route ctx timeout OR SPA fallback w/ denylist)
  H->>DB: Parameterized SQL (Writer _txlock=immediate / Reader query_only=ON)
  DB-->>H: Result or sentinel error
  H-->>MW: Response OR safe JSON AppError (no stack leak)
  MW-->>P: Response + X-Request-ID + Cache-Control (no-store + Vary: Cookie, Origin on /api/*)
  P-->>C: HTTPS Response
```

### 6.2 Audio Streaming Proxy Flow (`HEAD`/`Range`/`200`/`206`/`416`, Sanitized, Cancel-Safe) (`CHG-005`)

```mermaid
sequenceDiagram
  autonumber
  participant C as Audio Element / Safari
  participant MW as Go Backend (AuthZ + Stream Sem + Seek Bucket)
  participant G as Gonic (media_internal :4747)

  Note over C,MW: SW bypasses /api/*, audio/*, Range, and 206 completely
  C->>MW: GET/HEAD /api/v1/stream/{trackID} (Cookie + Range / If-Range)
  MW->>MW: AuthZ + trackID check + acquire stream semaphore (4/user, 16 global)
  MW->>G: Subsonic v1.16.1 GET/HEAD (format=raw default) via doSanitized (strips *url.Error RawQuery)
  Note over MW,G: No global WriteTimeout; ResponseHeaderTimeout protects upstream hang
  G-->>MW: 200 (transcode miss) / 206 / 304 / 416 + Range headers
  MW-->>C: Pass-through safe headers + X-Accel-Buffering: no + Cache-Control: private, no-store
  loop Fixed 32 KB chunk loop
    MW->>MW: ResponseController.SetWriteDeadline(30s) (requires Unwrap())
    G-->>MW: Audio chunk
    MW-->>C: Flush chunk to client
  end
  C--xMW: Client seeks/closes tab OR SIGTERM cancels streamShutdownCtx
  MW--xG: Immediately cancels upstream request (sync.WaitGroup decremented)
```

### 6.3 Graceful Shutdown & UID-Safe SQLite Backup Flow (`CHG-001`, `CHG-004`, `CHG-013`)

```mermaid
sequenceDiagram
  autonumber
  participant OS as Docker / SIGTERM (stop_grace_period: 20s)
  participant App as internal/app Lifecycle
  participant HTTP as net/http Server (BaseContext intact)
  participant ST as Active Streams (streamShutdownCtx + WG)
  participant DB as SQLite WAL (Reader=4, Writer=1)

  OS->>App: SIGTERM / SIGINT
  App->>App: t=0s Mark /readyz = 503 Not Ready
  App->>ST: t=1s Cancel streamShutdownCtx (audio stops cleanly; browser Range-resumes)
  App->>HTTP: server.Shutdown(shutdownCtx 10s) (short JSON requests drain cleanly)
  HTTP-->>App: In-flight HTTP handlers exited
  App->>ST: streamWG.Wait() (zero orphan streaming goroutines)
  App->>DB: Close Reader pool -> PRAGMA wal_checkpoint(TRUNCATE) (2s timeout) -> Close Writer
  DB-->>App: Clean exit code 0 (< 20s grace period)
```

**UID-Safe Backup Flow (`OC-3`, `CHG-001`):**
1. Host `cron` / `systemd` timer invokes `scripts/backup-sqlite.sh` (no always-on backup container).
2. Script acquires `flock`, checks `>= 2×` DB size free disk headroom, and logs structured output.
3. **Never** run host `root` or host `sqlite3` against live `app.db` / `-wal` / `-shm`. Script triggers the **Go Backend binary under UID `65532:65532`** (**locked `G-001`:** `docker exec --user 65532:65532 backend /app/server backup --dest /backups/<ts>.db.tmp` with `busy_timeout=5000`; no internal Unix domain socket listener).
4. Inside Go: execute `VACUUM INTO` `.tmp` → `PRAGMA integrity_check` (`ok`) → `fsync` → atomic rename `.tmp` → `.db` + `.sha256`.
5. Script prunes old snapshots per retention policy (never deleting newest verified snapshot).
6. Restore (`scripts/restore-sqlite.sh`): stop Backend → verify `.sha256` & `integrity_check` → replace `app.db` preserving `65532:65532` and removing stale `-wal`/`-shm` → start Backend → confirm `/readyz` `200 OK`.

---

## 7. Subsystem Architecture Specifications (Summary — Full Details in `docs/adr/`)

- **Frontend (`apps/web`, [ADR-0002](./adr/ADR-0002.md)):** SolidJS + Vite + TS strict + Tailwind v4 tokens + Dark/Light themes + Liquid Glass cap (2–3 layers + reduced-transparency fallback); `vite-plugin-pwa` `registerType: 'prompt'`, `workbox.navigateFallbackDenylist: [/^\/api\//, /^\/healthz$/, /^\/readyz$/, /^\/metrics$/]`; `Cache-Control` matrix (`index.html`/`sw.js`/`manifest`: `no-cache`; hashed `/assets/*`: `immutable`; `/api/*`: `private, no-store` + `Vary: Cookie, Origin`); zero private data in SW Cache Storage / `localStorage`.
- **Backend (`backend/`, [ADR-0003](./adr/ADR-0003.md), [ADR-0004](./adr/ADR-0004.md), [ADR-0005](./adr/ADR-0005.md), [ADR-0007](./adr/ADR-0007.md), [ADR-0010](./adr/ADR-0010.md)):** Go `1.27.5` `net/http`, `encoding/json` v1, manual DI, serves `apps/web/dist` via **`os.DirFS(cfg.StaticDir)`** (`G-005`, copied to `/web/dist` in unified `backend.Dockerfile`; empty `STATIC_DIR` in local dev behind Vite proxy) with strict non-API SPA fallback; split SQLite DSNs (`Writer`: `_txlock=immediate`, `cache_size(-8000)`; `Reader`: `query_only(ON)`, `cache_size(-4000)`; no `temp_store(MEMORY)`); `00001_baseline_schema.sql` = `app_meta` only (Phase 3 `users`/`sessions` target contract in `ADR-0005`; CLI `bootstrap-admin` per `G-004`); Argon2id `m=32768 KiB, t=2, p=1` + global semaphore `max=2` (`<= 64 MiB`, `G-003`); two-layer CSRF; hard-capped rate limiter (`10,000` + LRU); `/healthz` liveness only; `/readyz` non-blocking Gonic soft status (`1s` timeout, `5–10s` cache); `doSanitized` `*url.Error` strip; `streamShutdownCtx`; **`worker/` and `/metrics` deferred (`DECISION-002` Option A; Phase 3+ light periodic chores use `time.Ticker` + `sync.WaitGroup`, `G-006`)**.
- **Per-Container Hardening Contracts ([ADR-0006](./adr/ADR-0006.md) — `G-002`: `cap_drop: [ALL]` with zero `cap_add` across all 3 containers):**
  - **`backend` (distroless `65532:65532`):** `:8080`, `cap_drop: [ALL]`, `read_only: true`, builder `COPY --chown=65532:65532 /data`, `tmpfs: /tmp:noexec,nosuid,size=64m`, `pids_limit: 64`, `stop_grace_period: 20s`.
  - **`gonic` (`${PUID:-1000}:${PGID:-1000}`):** `GONIC_LISTEN_ADDR=0.0.0.0:4747` (unprivileged `> 1024` → `cap_drop: [ALL]`, **zero `cap_add`**), `read_only: true`, writable `/data`, `/cache`, `tmpfs: /tmp` *(verify `/playlists`/`/podcasts` Day 0)*, `/music:ro`, `pids_limit: 128`, `stop_grace_period: 20s`, `media_internal` (`internal: true`).
  - **`caddy` (optional Topology A):** non-root, internal `:8080`/`:8443` (`http_port 8080`, `https_port 8443`) mapped `80:8080`, `443:8443` (`cap_drop: [ALL]`, **zero `cap_add`**), `read_only: true`, persistent `/data` & `/config`, `pids_limit: 64`, `stop_grace_period: 20s`.

---

## 8. Architecture Decision Records (`docs/adr/ADR-0001.md` – `ADR-0010.md`)

All 10 ADRs are complete MADR documents and **`Accepted` (User Approved 2026-12-28)**:

| ADR | Title | Key Locked Updates (v1.1) | Status |
| :--- | :--- | :--- | :--- |
| [ADR-0001](./adr/ADR-0001.md) | Personal/Family Multi-User & Hidden Gonic Boundary | Subsonic `v1.16.1` token+salt, rotate `admin:admin`, dedicated non-admin service user (`CHG-008`). | `Accepted` |
| [ADR-0002](./adr/ADR-0002.md) | SolidJS + Tailwind v4 & Strict App-Shell PWA | `navigateFallbackDenylist`, `Cache-Control`/`Vary` matrix, shared-device hygiene (`CHG-015`). | `Accepted` |
| [ADR-0003](./adr/ADR-0003.md) | Go Modular Monolith, Clean DAG & Graceful Lifecycle | `encoding/json` v1, `embed.go`, clean DAG, `worker/` deferred (`DECISION-002` A, `G-006`), `streamShutdownCtx`. | `Accepted` |
| [ADR-0004](./adr/ADR-0004.md) | Pure-Go SQLite WAL, `goose` & UID-Safe Backup | Split Writer/Reader DSNs, no `temp_store(MEMORY)`, `wal_checkpoint(TRUNCATE)`, `docker exec` UID `65532` `VACUUM INTO` (`G-001`). | `Accepted` |
| [ADR-0005](./adr/ADR-0005.md) | Opaque Sessions, Bounded Argon2id & Two-Layer CSRF | `m=32768, t=2, p=1` + sem `max=2` (`G-003`), Step 8/9/10 CSRF + CLI `bootstrap-admin` (`G-004`), `__Host-`, LRU rate-limit cap. | `Accepted` |
| [ADR-0006](./adr/ADR-0006.md) | Multi-Arch Compose, Single-Origin SPA & RAM Budget | Zero `cap_add` across all 3 containers (`G-002`), `os.DirFS` `/web/dist` (`G-005`), provisional `GOMEMLIMIT=360MiB`. | `Accepted` |
| [ADR-0007](./adr/ADR-0007.md) | Lightweight Observability & Non-Blocking `/readyz` | `*url.Error` strip, non-blocking Gonic soft status (`1s` timeout + `5–10s` cache), `/metrics` deferred (`DECISION-002` A). | `Accepted` |
| [ADR-0008](./adr/ADR-0008.md) | Pinned Toolchain, Split CGO & Verification Gates | Exact Node `26.x.y` Day 0, `golangci-lint v2.13.2+` (`version: "2"`), `sqlclosecheck`/`rowserrcheck`, `GOTOOLCHAIN=local`. | `Accepted` |
| [ADR-0009](./adr/ADR-0009.md) | Monorepo Layout, `docs/` Continuity & Governance | 4 root `.md`, `docs/handoff.md` (`DECISION-003` A), single-writer ownership, worktrees, `CODEOWNERS`. | `Accepted` |
| [ADR-0010](./adr/ADR-0010.md) | Backend Range Streaming Proxy & Credential Safety | `doSanitized`, `HEAD`/`Range`/`If-Range`/`200`/`206`/`304`/`416`, `format=raw`, `SetWriteDeadline(30s)` + `Unwrap()`, `X-Accel-Buffering: no`. | `Accepted` |

---

## 9. Risk Register (Residual Post-Remediation)

| Risk | Likelihood | Impact | Mitigation / Control |
| :--- | :---: | :---: | :--- |
| Unverified target server arch / proxy / disk (`OC-1`, `OC-2`, `D-004`) | Medium | High | Mandatory pre-production host inspection checklist (`uname -m`, local disk, external proxy). |
| Provisional `GOMEMLIMIT=360MiB` / transcode RAM spike | Medium | High | Container `mem_limit`/`pids_limit`/`cpus`, `format=raw` default, Phase 3 Linux cgroup v2 + PSI 5-scenario benchmark (`D-007`). |
| Go `1.27.5` / `sentriz/gonic` Day-0 compatibility | Low | Medium | Phase 2 Day-0 Pre-Flight: verify multi-arch digests, `/playlists`+`/podcasts` write paths, `modernc.org/sqlite` + `goose` + `golangci-lint v2.13.2+`. |
| Windows local `-race` blocked (no `gcc`) | High | Low | Linux `ubuntu-latest` CI runs mandatory `CGO_ENABLED=1 go test -race ./...`. |
| AI agent drift / concurrent edit collision | Low | High | `depguard` v2, ESLint rules, single-writer ownership, worktree isolation, `.github/CODEOWNERS`. |

---

## 10. Phase 2 BaseCore Acceptance Criteria (`AC-1` .. `AC-12` — Updated v1.1)

> [!NOTE]
> **EXECUTION GATE (`OC-5`):** Phase 1 **`CLOSED / APPROVED` (2026-12-28)**. Phase 2 **`AUTHORIZED — Day-0 Pre-Flight`** (see `docs/handoff.md` for live Pre-Flight evidence).

| ID | Criterion | Verification Method |
| :--- | :--- | :--- |
| `AC-1` | Repo initialized cleanly with approved monorepo layout, `.gitignore`, `.editorconfig`, `.gitattributes`, `.env.example`, zero committed secrets, and `.github/CODEOWNERS`. | File tree audit + secret scan |
| `AC-2` | Exact **4 root `.md` files** (`AGENTS.md`, `README.md`, `ARCHITECTURE.md`, `SECURITY.md`), NO top-level `handoff/` folder, canonical `docs/{handoff.md, memory.md, decisions.md, sessions/, adr/ADR-0001..0010.md, runbooks/}` with zero contradictions. | Doc audit |
| `AC-3` | Go backend builds statically (`CGO_ENABLED=0`), uses `encoding/json` v1, passes `go vet`, `golangci-lint v2.13.2+` (`version: "2"`, `depguard`, `sqlclosecheck`, `rowserrcheck`), `govulncheck`, and `go test` (`CGO_ENABLED=1 -race` in Linux CI). | CLI exit code + CI logs |
| `AC-4` | Config validation fails fast on missing/unsafe prod settings (`APP_ENV=production` + `COOKIE_SECURE=false`) without printing secrets; Day-0 toolchain exact versions verified (`Go 1.27.5`, `pnpm 10.34.10`, exact `Node 26.x.y`). | Unit tests + Pre-Flight log |
| `AC-5` | `log/slog` JSON redacts sensitive fields; `X-Request-ID` propagates end-to-end; error envelope leaks zero stack traces; `/healthz` is liveness-only; `/readyz` treats Gonic as non-blocking soft status (`1s` timeout + `5–10s` cache). | Unit/HTTP handler tests |
| `AC-6` | Middleware enforces security headers, `1 MiB` JSON body cap, `TRUSTED_PROXIES` RealIP, hard-capped rate limiter (`10,000` + LRU), Step 8 Pre-AuthN (`Origin` + `Sec-Fetch-Site` + `Content-Type`), Step 9 AuthN (mock `SessionStore`), Step 10 Post-AuthN (`X-CSRF-Token`), and Argon2id semaphore (`m=32768, t=2, p=1, max=2`). | Unit/concurrency tests |
| `AC-7` | SQLite WAL initializes via `modernc.org/sqlite` (`CGO_ENABLED=0`) using split DSNs (`Writer` `_txlock=immediate`, `Reader` `query_only(ON)` rejects write, no `temp_store(MEMORY)`), runs `goose` + `backend/migrations/embed.go` (`00001` = `app_meta` only), and UID `65532` `VACUUM INTO` backup/restore passes `PRAGMA integrity_check` + subsequent write. | Integration test |
| `AC-8` | *(Re-scoped per `DECISION-002` Option A)* Graceful shutdown marks `/readyz=503`, cancels dedicated `streamShutdownCtx` at `1s` (active mock stream exits `< 3s`, `0` leaked goroutines) while short JSON requests drain cleanly under `SHUTDOWN_TIMEOUT=10s`, runs `PRAGMA wal_checkpoint(TRUNCATE)` (`2s`), and closes SQLite cleanly; concurrency semaphores enforced. | Integration + lifecycle test |
| `AC-9` | `platform/gonic` sends Subsonic `v1.16.1` (`format=raw` default), passes `HEAD`/`Range`/`If-Range` & `200`/`206`/`304`/`416`, strips upstream headers, sets `X-Accel-Buffering: no` & `Cache-Control: private, no-store`, uses 32 KB loop + `ResponseController.SetWriteDeadline(30s)` (`Unwrap()`), enforces stream semaphore & seek bucket, sanitizes `*url.Error` (`0` `u=`/`t=`/`s=`/`p=` leaks), and cancels upstream on disconnect. | `httptest` mock Gonic test (w/ goroutine leak check) |
| `AC-10` | `apps/web` passes `tsc --noEmit` (strict), ESLint, Vitest + SolidJS Testing Library, Vite prod build, Dark/Light theme toggle, ErrorBoundary, `navigateFallbackDenylist`, `Cache-Control`/`Vary` headers, SW excludes `/api`, audio, `Range`, `206`, and direct `/healthz` navigation returns JSON (not `index.html`). | CLI checks + Playwright smoke + Go header tests |
| `AC-11` | Unified multi-stage `backend.Dockerfile` builds non-root distroless (`65532:65532` w/ pre-created `/data`) serving Go + `apps/web/dist` (strict SPA fallback returning `404` for `/api/missing` & `/assets/missing.js`); multi-arch `amd64`+`arm64`; `docker compose config` & actual `read_only: true` boot succeed for `backend`, `gonic` (`:4747`, zero `cap_add`, `pids_limit: 128`), and optional `caddy` (`80:8080`/`443:8443`, `/data`, `/config`), with `stop_grace_period: 20s`. | Docker CLI + Compose boot validation |
| `AC-12` | `.github/workflows/ci.yml` mirrors `scripts/verify.*` with `GOTOOLCHAIN=local` and all automated quality gates above, passing static YAML validation. | Workflow check + local mirror |
