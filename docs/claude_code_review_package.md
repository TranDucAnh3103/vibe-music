# MyPop-music — Complete Architecture Review Package (v1.1 — Remediated Post-Review)

> [!CAUTION]
> **STRICT EXECUTION & APPROVAL GATE (`OC-5`):**
> - **Phase 1 Status:** **`CLOSED / APPROVED` (2026-12-28)** *(Independent Review completed: `16/16` findings adjudicated & applied via `CHG-001`–`CHG-016`; `DECISION-001`–`DECISION-003` Option A + `/grill-me` `G-001`–`G-006` locked; `ADR-0001`–`ADR-0010` promoted to **`Accepted`**).*
> - **Phase 2 Status:** **`AUTHORIZED — Day-0 Pre-Flight`** *(See `docs/handoff.md` for live Pre-Flight diagnostics).*
> - **Workspace State:** `F:\Build\MyPop-music` contains the **33 approved empty directories** + `docs/` markdown files only (zero source code, zero Dockerfiles, zero configs, zero migrations, no `.git`).
> - **Original Review Report (Preserved Verbatim):** [claude_code_review_findings.md](./review/claude_code_review_findings.md)
> - **Adjudication Records:** [architecture_adjudication_decision_log.md](./review/architecture_adjudication_decision_log.md) | [architecture_change_plan.md](./review/architecture_change_plan.md) | [phase1_approval_checklist.md](./review/phase1_approval_checklist.md)
> - **Companion Blueprint:** [phase1_architecture_design.md](./phase1_architecture_design.md)

---

## 1. Project Context & Scope

- **Product Vision (Long-Term):** Self-hosted Music Streaming Platform with Spotify-like UX.
- **Current Stage Scope (ONLY):** **BaseCore Codebase Foundation** — architecture, boundaries, skeletons, config, logging, errors, middleware, SQLite WAL/migration/backup foundations, health/readiness, streaming boundary adapter, design tokens, PWA shell, unified Docker/Compose, CI quality gates, and multi-agent governance.
- **Explicit Non-Goals:** Full Spotify clone UI/Player/Playlist/Search/Recommendations, YouTube Importer, Media Conversion Pipeline, Auth CRUD endpoints/UI in BaseCore (Phase 3), Python/Rust, forking `sentriz/gonic`.
- **Environment Baseline (`Verified` 2026-12-28):** Windows dev host: `go1.26.0`, `node v22.14.0`, `npm 11.7.0`, `pnpm 10.6.2`, `docker 29.8.2`, `git 2.51.0.windows.1`; missing locally: `bun`, `golangci-lint`, `gcc`.

---

## 2. Approved Baseline (`D-001`–`D-014`, `OC-1`–`OC-5`, `DECISION-001`–`DECISION-003`)

| ID | Summary (v1.1 Remediated) | Status | ADR |
| :--- | :--- | :--- | :--- |
| `D-001` | 1–10 users (`admin`/`member`), `user_id` ownership day 1, no SaaS multi-tenancy; Gonic hidden (`media_internal`), Subsonic `v1.16.1` token+salt, rotate `admin:admin`, non-admin service user. | `APPROVED` | [ADR-0001](./adr/ADR-0001.md) |
| `D-002` | SolidJS + Vite + TS strict + Tailwind v4 + Dark/Light + Liquid Glass cap; strict App-Shell PWA (`navigateFallbackDenylist`, `Cache-Control`/`Vary` matrix, shared-device hygiene). | `APPROVED` | [ADR-0002](./adr/ADR-0002.md) |
| `D-003` | Go `1.27.5` Modular Monolith, `net/http`, `encoding/json` v1, manual DI, clean acyclic DAG (`backend/migrations/embed.go`, stdlib `health`), `streamShutdownCtx`. *`DECISION-002` A: `worker/` deferred; semaphores & `errgroup.SetLimit` retained.* | `APPROVED` | [ADR-0003](./adr/ADR-0003.md) |
| `D-004` | `modernc.org/sqlite` (`CGO_ENABLED=0`), split WAL DSNs (`Writer`: `_txlock=immediate`, `cache_size(-8000)`; `Reader`: `query_only(ON)`, `cache_size(-4000)`; no `temp_store(MEMORY)`), shutdown `wal_checkpoint(TRUNCATE)`, `goose`, `app_meta`-only `00001`, local disk only. | `APPROVED` | [ADR-0004](./adr/ADR-0004.md) |
| `D-005` | Opaque hashed sessions, `__Host-` cookie (`HttpOnly`, `Secure`, `SameSite=Lax`), Argon2id (`m=32768, t=2, p=1`, semaphore `max=2`), two-layer CSRF (Step 8 Pre-AuthN / Step 10 Post-AuthN), LRU-capped rate limiter (`10,000`), session rotation, throttled `last_seen_at`, dummy hash, admin bootstrap. | `APPROVED` | [ADR-0005](./adr/ADR-0005.md) |
| `D-006` | Multi-arch Compose (`amd64`/`arm64`), optional Caddy overlay, per-container hardening (`gonic :4747` zero `cap_add`, `caddy 80:8080/443:8443`, distroless `backend` `/data` UID `65532`), `pids_limit`, `stop_grace_period: 20s`. *`DECISION-001` A: Go serves `apps/web/dist` (no static `web` container).* | `APPROVED` | [ADR-0006](./adr/ADR-0006.md) |
| `D-007` | 3.5 GB host RAM ceiling; hard cgroup `mem_limit` (`backend: 512M`, `gonic: 768M`, `caddy: 128M`), **provisional `GOMEMLIMIT=360MiB`** (unbenchmarked), `1 MiB` JSON body cap, `cpus`, Phase 3 Linux cgroup v2 + PSI benchmark. | `APPROVED` | [ADR-0006](./adr/ADR-0006.md) |
| `D-008` | `log/slog` JSON (redacted + `*url.Error` strip), `/healthz` liveness, `/readyz` non-blocking Gonic soft status (`1s` timeout + `5–10s` cache), Request ID, safe errors, `*_FILE` secrets. *`DECISION-002` A: `/metrics` deferred.* | `APPROVED` | [ADR-0007](./adr/ADR-0007.md) |
| `D-009` | `CGO_ENABLED=1 go test -race` (Linux CI), `golangci-lint v2.13.2+` (`version: "2"`, `depguard`, `sqlclosecheck`, `rowserrcheck`), `govulncheck`, `GOTOOLCHAIN=local`, TS strict, ESLint, Vitest, Playwright (incl. SW `/healthz`), Docker boot validation. | `APPROVED` | [ADR-0008](./adr/ADR-0008.md) |
| `D-010` | Monorepo (`apps/web`, `backend`, `infra`, `docs`, `tests`, `scripts`, `.agent-state`, `.github/workflows`). *`DECISION-003` A: 4 root `.md` (`AGENTS.md`, `README.md`, `ARCHITECTURE.md`, `SECURITY.md`) + canonical `docs/handoff.md` (NO top-level `handoff/`).* | `APPROVED` | [ADR-0009](./adr/ADR-0009.md) |
| `D-011` | Single-writer ownership (`Claude Code`: `ARCHITECTURE.md`/`docs/adr/`; `Codex`: `backend/`/`apps/web/src/`; `Antigravity`: `infra/`/`scripts/`/`.github/`/`tests/e2e/`/`docs/handoff.md`), worktree isolation, `.github/CODEOWNERS`. | `APPROVED` | [ADR-0009](./adr/ADR-0009.md) |
| `D-012` | Selective Ports (`MediaStreamPort` full for `AC-9`, `MediaCatalogPort` `Ping(ctx)` only in BaseCore, `JobQueuePort` deferred). | `APPROVED` | [ADR-0003](./adr/ADR-0003.md) |
| `D-013` | Streaming proxy: `format=raw` default, `doSanitized` `*url.Error` strip, `HEAD`/`Range`/`If-Range`/`200`/`206`/`304`/`416`, 32 KB loop, `SetWriteDeadline(30s)` + `Unwrap()`, stream sem (`4/user`, `16 global`), `X-Accel-Buffering: no`, seek bucket, `streamShutdownCtx`. | `APPROVED` | [ADR-0010](./adr/ADR-0010.md) |
| `D-014` | Host cron/systemd (`OC-3`) schedules `scripts/backup-sqlite.sh` (`flock`, `>=2x` disk, retention); execution inside **Backend UID `65532:65532`** (`VACUUM INTO` + `integrity_check` + atomic rename + `.sha256`); zero host `root` on live `app.db`. | `APPROVED` | [ADR-0004](./adr/ADR-0004.md) |

### Operational Choices (`OC-1`–`OC-5`) & Toolchain Baseline
- **`OC-1` (`APPROVED`):** Caddy optional overlay (Topology A) OR external Nginx/Cloudflare Tunnel (Topology B); both forward to single upstream `backend:8080` (`DECISION-001` Option A).
- **`OC-2` (`APPROVED`):** Multi-platform `linux/amd64` + `linux/arm64` builds; verify host `uname -m` before production deploy.
- **`OC-3` (`APPROVED`):** Host cron/systemd timer triggers Backend UID `65532:65532` `VACUUM INTO` + `integrity_check` (no always-on backup container, no host `root` `sqlite3` on live DB).
- **`OC-4` (`APPROVED`):** Go `1.27.5`, pnpm `10.34.10`, exact Node.js `26.x.y` Active LTS (locked Day 0), `golangci-lint v2.13.2+` (`version: "2"`), `GOTOOLCHAIN=local` in CI, pinned Docker SHA256 digests, split `CGO_ENABLED=0/1`.
- **`OC-5` (`APPROVED`):** Independent review, remediation & `/grill-me` locks (`G-001`–`G-006`) complete; **Phase 1 `CLOSED / APPROVED` (2026-12-28); Phase 2 `AUTHORIZED — Day-0 Pre-Flight`.**

---

## 3. Updated Architecture Diagrams (v1.1)

### 3.1 Deployment & Trust Boundary Diagram (`DECISION-001` Option A)
```mermaid
flowchart TB
  Browser["Browser / Mobile PWA (SolidJS)"] -->|"HTTPS (443)"| Proxy["Optional Caddy (A) OR External Nginx / Cloudflare Tunnel (B)"]
  Proxy -->|"Single Upstream: backend:8080 (API + SPA dist + /healthz + /readyz)"| Backend["Go Backend (distroless 65532:65532, read_only, CGO_ENABLED=0)"]
  Backend -->|"Subsonic v1.16.1 + Range (media_internal, format=raw)"| Gonic["Gonic (non-root, :4747, cap_drop ALL, pids_limit 128)"]
  Backend -->|"Split WAL (Writer immediate / Reader query_only)"| AppDB[("app.db (UID 65532)")]
  Gonic --> GonicDB[("gonic.db (Gonic internal only)")]
  Gonic --> MusicVol[("Music Library (ro)")]
  Backend -.->|"Host timer triggers UID 65532 VACUUM INTO"| BackupVol[("Backups + sha256")]
```

### 3.2 Acyclic Go Module Dependency Diagram (`CHG-007`)
```mermaid
flowchart LR
  Main["cmd/server"] --> App["internal/app"]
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

### 3.3 Graceful Shutdown Lifecycle (`CHG-013`)
```mermaid
sequenceDiagram
  autonumber
  participant OS as Docker / SIGTERM (stop_grace_period: 20s)
  participant App as internal/app
  participant ST as Active Streams (streamShutdownCtx + WG)
  participant HTTP as net/http Server (BaseContext intact)
  participant DB as SQLite WAL

  OS->>App: SIGTERM / SIGINT
  App->>App: t=0s /readyz = 503 Not Ready
  App->>ST: t=1s cancel streamShutdownCtx
  App->>HTTP: server.Shutdown(10s) (short JSON drains cleanly)
  HTTP-->>App: Handlers drained
  App->>ST: streamWG.Wait()
  App->>DB: Close Reader -> wal_checkpoint(TRUNCATE) (2s) -> Close Writer
  DB-->>App: Exit 0
```

---

## 4. Complete `depguard` Dependency Matrix (`CHG-007`)

| Layer | Allowed Imports | Forbidden Imports |
| :--- | :--- | :--- |
| `cmd/server` | `internal/app` | All other `internal/*` directly |
| `internal/config` | Stdlib only (+ minimal env parser) | `platform/*`, `health`, `identity`, `modules/*` |
| `internal/ports` | Stdlib only | Concrete adapters (`platform/gonic`, `platform/sqlite`, `modernc.org/sqlite`) |
| `backend/migrations` | Stdlib (`embed`) only | Any `internal/*` |
| `internal/platform/logger` | Stdlib (`log/slog`) | `httpx`, `sqlite`, `gonic`, `migrations`, `modules/*` |
| `internal/platform/sqlite` | Stdlib, `modernc.org/sqlite`, `internal/config` | `platform/gonic`, `platform/httpx`, `modules/*` |
| `internal/platform/migrations` | Stdlib, `goose`, `backend/migrations` | `platform/gonic`, `platform/httpx`, `modules/*` |
| `internal/platform/httpx` | Stdlib, `internal/identity`, `internal/platform/logger` | `platform/gonic`, `platform/sqlite`, `modules/*` |
| `internal/platform/gonic` | Stdlib, `internal/ports`, `internal/config`, `internal/platform/logger` | `platform/sqlite`, `internal/identity`, `modules/*` |
| `internal/identity` | Stdlib, `golang.org/x/crypto/argon2` | `platform/httpx`, `platform/gonic`, `platform/sqlite`, `modules/*` |
| `internal/health` | Stdlib only (`CheckFunc`) | `platform/sqlite`, `platform/gonic`, `ports`, `modules/*` |
| `internal/modules/*` *(future)* | `internal/ports`, `internal/identity` | `platform/gonic`, direct `modernc.org/sqlite`, sibling cycles |
| `apps/web/src/components` | `design-system`, `lib` | `features/*`, `app/*` |
| `apps/web/src/features/*` *(future)* | `components`, `design-system`, `lib` | Gonic URLs, sibling internals |

---

## 5. Summary of Applied Remediations (`CHG-001` – `CHG-016`)

- **Critical Resolved in Docs:** `ARCH-001` (UID `65532` `VACUUM INTO` inside Backend), `ARCH-002` (per-container hardening table; Gonic `:4747` zero `cap_add`), `ARCH-003` (Argon2id `m=32768, t=2, p=1` + sem `max=2`, two-layer CSRF Steps 8/9/10, session invariants).
- **High Resolved in Docs:** `ARCH-004` (split SQLite DSNs, no `temp_store(MEMORY)`, `sqlclosecheck`/`rowserrcheck`, shutdown checkpoint), `ARCH-005` (`doSanitized` `*url.Error`, Safari `HEAD`/`200`/`206`/`416`, `SetWriteDeadline(30s)` + `Unwrap()`, `X-Accel-Buffering: no`, stream sem, seek bucket), `ARCH-006` (`DECISION-001` Option A Go serves `dist`), `ARCH-007` (`backend/migrations/embed.go`, acyclic DAG, complete `depguard`), `ARCH-008` (non-blocking `/readyz`, `pids_limit`, Gonic `admin:admin` rotation, `format=raw`).
- **Medium/Low Resolved in Docs:** `ARCH-009` (rate-limit `10,000` LRU cap, minimal `MediaCatalogPort`, `DECISION-002` Option A), `ARCH-010` (exact Node `26.x.y`, `golangci-lint v2.13.2+` `version: "2"`, `GOTOOLCHAIN=local`, `encoding/json` v1), `ARCH-011` (`DECISION-003` Option A `docs/handoff.md` + 4 root `.md`, single-writer ownership, `CODEOWNERS`), `ARCH-012` (provisional `GOMEMLIMIT=360MiB`, benchmark protocol), `ARCH-013` (`streamShutdownCtx` + `stop_grace_period: 20s`), `ARCH-014` (`app_meta`-only `00001` + Phase 3 schema contract), `ARCH-015` (10 full MADR files in [docs/adr/](./adr/)), `ARCH-016` (`navigateFallbackDenylist`, `Cache-Control`/`Vary` matrix, shared-device hygiene).

---

## 6. Verification & Residual Risks

Full verification matrix and closure status are tracked in [phase1_approval_checklist.md](./review/phase1_approval_checklist.md). Residual runtime prerequisites (target server `uname -m`, external proxy presence, local disk confirmation, Phase 2 Day-0 toolchain & multi-arch manifest checks, and Phase 3 Linux cgroup v2 + PSI RAM benchmarking) remain clearly flagged.
