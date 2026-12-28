# MyPop-music — Append-Only Decisions Log

All foundational discovery decisions (`D-001`–`D-014`), operational confirmations (`OC-1`–`OC-5`), post-review adjudication decisions (`DECISION-001`–`DECISION-003`), and `/grill-me` locked micro-decisions (`G-001`–`G-006`) are recorded here. Do not delete entries — supersede via a new ADR/entry instead.

---

## Discovery Baseline (`D-001` – `D-014` — `APPROVED`)

| ID | Category | Decision | ADR |
| :--- | :--- | :--- | :--- |
| `D-001` | System Boundaries | Personal/Family (1–10 users), `admin`/`member`, `user_id` ownership day 1, no SaaS multi-tenancy; Gonic hidden behind Go BFF (`media_internal`, Subsonic `v1.16.1` token+salt, rotate `admin:admin`, dedicated non-admin service account). | [ADR-0001](./adr/ADR-0001.md) |
| `D-002` | Frontend | SolidJS + Vite + TS strict, `@solidjs/router`, Tailwind CSS v4, Dark/Light theme, Liquid Glass cap (2–3 layers + fallback), strict App-Shell PWA (`navigateFallbackDenylist`, `Cache-Control`/`Vary`, never cache `/api/*`, audio, `Range`, `206`). | [ADR-0002](./adr/ADR-0002.md) |
| `D-003` | Backend | Go `1.27.5` Modular Monolith, `net/http`, `encoding/json` v1, manual DI, clean acyclic DAG (`backend/migrations/embed.go`, stdlib `health`), `streamShutdownCtx`. *Amended by `DECISION-002` A & `G-006`: `worker/` deferred.* | [ADR-0003](./adr/ADR-0003.md) |
| `D-004` | Database | `modernc.org/sqlite`, `CGO_ENABLED=0`, WAL split DSNs (`Writer`: `_txlock=immediate`, `cache_size(-8000)`; `Reader`: `query_only(ON)`, `cache_size(-4000)`; no `temp_store(MEMORY)`), shutdown `wal_checkpoint(TRUNCATE)`, `goose`, `app_meta`-only `00001`, local disk only. | [ADR-0004](./adr/ADR-0004.md) |
| `D-005` | AuthN/AuthZ | Opaque hashed sessions, `__Host-` cookie (`HttpOnly`, `Secure`, `SameSite=Lax`), bounded Argon2id (`G-003`), two-layer CSRF & CLI `bootstrap-admin` (`G-004`), LRU rate limiter (`10,000`), session rotation, throttled `last_seen_at`, dummy hash. | [ADR-0005](./adr/ADR-0005.md) |
| `D-006` | Infrastructure | Multi-arch Compose (`amd64`/`arm64`), optional Caddy overlay, zero `cap_add` hardening across all 3 containers (`G-002`), `pids_limit`, `stop_grace_period: 20s`. *Amended by `DECISION-001` A & `G-005`: Go serves `/web/dist`.* | [ADR-0006](./adr/ADR-0006.md) |
| `D-007` | Runtime & Resources | 3.5 GB host RAM ceiling; hard cgroup `mem_limit` (`backend: 512M`, `gonic: 768M`, `caddy: 128M`); provisional `GOMEMLIMIT=360MiB` (unbenchmarked), `1 MiB` JSON body cap, `cpus`, Phase 3 Linux cgroup v2 + PSI benchmark. | [ADR-0006](./adr/ADR-0006.md) |
| `D-008` | Security & Obs | `log/slog` JSON (redacted + `*url.Error` strip), `/healthz` liveness, `/readyz` non-blocking Gonic soft status (`1s` timeout, `5–10s` cache), Request ID, safe errors, `*_FILE` secrets. *Amended by `DECISION-002` A: `/metrics` deferred.* | [ADR-0007](./adr/ADR-0007.md) |
| `D-009` | Testing & Quality | `go test`, `CGO_ENABLED=1 go test -race` (Linux CI), `golangci-lint v2.13.2+` (`version: "2"`, `depguard`, `sqlclosecheck`, `rowserrcheck`), `govulncheck`, `GOTOOLCHAIN=local`, TS strict, ESLint, Vitest, Playwright (incl. SW `/healthz`), Docker boot validation. | [ADR-0008](./adr/ADR-0008.md) |
| `D-010` | Repository | Monorepo. *Amended by `DECISION-003` A: 4 root `.md` (`AGENTS.md`, `README.md`, `ARCHITECTURE.md`, `SECURITY.md`) + canonical `docs/handoff.md` (NO top-level `handoff/`).* | [ADR-0009](./adr/ADR-0009.md) |
| `D-011` | AI Agent Governance | Single-writer ownership (`Claude Code`: `ARCHITECTURE.md`/`docs/adr/`; `Codex`: `backend/`/`apps/web/src/`; `Antigravity`: `infra/`/`scripts/`/`.github/`/`tests/e2e/`/`docs/handoff.md`), worktree isolation, `.github/CODEOWNERS`. | [ADR-0009](./adr/ADR-0009.md) |
| `D-012` | Scalability | Selective Ports (`MediaStreamPort` full for `AC-9`, `MediaCatalogPort` `Ping(ctx)` only in BaseCore, `JobQueuePort` deferred), no microservices. | [ADR-0003](./adr/ADR-0003.md) |
| `D-013` | Media Streaming | `format=raw` default, `doSanitized` `*url.Error` strip, `HEAD`/`Range`/`If-Range`/`200`/`206`/`304`/`416`, 32 KB loop, `SetWriteDeadline(30s)` + `Unwrap()`, stream sem (`4/user`, `16 global`), `X-Accel-Buffering: no`, seek bucket, `streamShutdownCtx`. | [ADR-0010](./adr/ADR-0010.md) |
| `D-014` | Backup & Recovery | Host cron/systemd (`OC-3`) triggers Go binary UID `65532:65532` (`G-001`) running `VACUUM INTO` + `PRAGMA integrity_check` + `fsync` + atomic rename + `.sha256`; separate Gonic DB backup. | [ADR-0004](./adr/ADR-0004.md) |

---

## Operational Confirmations (`OC-1` – `OC-5` — `APPROVED`)

| ID | Topic | Confirmed Decision |
| :--- | :--- | :--- |
| `OC-1` | Reverse Proxy | Optional Caddy overlay (Topology A) OR external Nginx/Cloudflare Tunnel (Topology B); zero duplicate proxy; single upstream `backend:8080`. |
| `OC-2` | Server Architecture | Multi-platform `linux/amd64` + `linux/arm64` builds; verify host `uname -m` before production deploy. |
| `OC-3` | SQLite Backup | Host cron/systemd timer invoking `scripts/backup-sqlite.sh` (no always-on backup container, no host `root` `sqlite3` on live `app.db`). |
| `OC-4` | Toolchain Pin | Go `1.27.5`, pnpm `10.34.10`, exact Node.js `26.x.y` Active LTS (patch locked Day 0), `golangci-lint v2.13.2+` (`version: "2"`), `GOTOOLCHAIN=local` in CI, pinned Docker SHA256 digests, split `CGO_ENABLED=0/1`. |
| `OC-5` | Phase 2 Gate | Closed 2026-12-28 after independent review (`16/16` remediated), `/grill-me` locks (`G-001`–`G-006`), and User approval promoting `ADR-0001`–`ADR-0010` to `Accepted`. Phase 2 **AUTHORIZED** (Day-0 Pre-Flight). |

---

## Adjudication Decisions (`DECISION-001` – `DECISION-003` — `APPROVED` 2026-12-28)

| ID | Topic | Approved Option |
| :--- | :--- | :--- |
| `DECISION-001` | Frontend SPA Deployment (`ARCH-006`) | **Option A:** Go Backend serves `apps/web/dist` directly (no standalone runtime `web` container; unified multi-stage `backend.Dockerfile`). |
| `DECISION-002` | Worker Pool & `/metrics` (`ARCH-009`) | **Option A:** Defer `internal/platform/worker/` & `internal/platform/metrics/` from BaseCore; retain graceful shutdown, `streamShutdownCtx`, semaphores & `errgroup.SetLimit`. |
| `DECISION-003` | Handoff & Root Docs (`ARCH-011`) | **Option A:** Canonical `docs/handoff.md` (NO top-level `handoff/` folder) + exact 4 root `.md` files (`AGENTS.md`, `README.md`, `ARCHITECTURE.md`, `SECURITY.md`). |

---

## `/grill-me` Locked Micro-Decisions (`G-001` – `G-006` — `APPROVED` 2026-12-28)

| ID | Related Item | Locked Decision | ADR |
| :--- | :--- | :--- | :--- |
| `G-001` | `ARCH-001` | Host timer triggers `docker exec --user 65532:65532 backend /app/server backup --dest /backups/<ts>.db.tmp` (`VACUUM INTO` + `PRAGMA integrity_check`; no Unix socket listener). | `ADR-0004` |
| `G-002` | `ARCH-002` | All 3 containers (`backend`, `gonic :4747`, `caddy :8080/:8443` mapped `80:8080`/`443:8443`) run with `cap_drop: [ALL]` and **zero `cap_add`**, `read_only: true`. | `ADR-0006` |
| `G-003` | `ARCH-003a` | Argon2id `m=32768 KiB (32 MiB), t=2, p=1, saltLen=16, keyLen=32` + global semaphore `max=2` (`2s` timeout → `429`/`503`; peak `<= 64 MiB`). | `ADR-0005` |
| `G-004` | `ARCH-003b` | Two-layer CSRF (Step 8 Pre-AuthN + Step 10 Post-AuthN `X-CSRF-Token`) + initial admin via CLI `docker exec --user 65532:65532 backend /app/server bootstrap-admin` (no password in `.env`). | `ADR-0005` |
| `G-005` | `DECISION-001` | Unified multi-stage `backend.Dockerfile` copies `apps/web/dist` → `/web/dist`, served via `os.DirFS(cfg.StaticDir)` (empty `STATIC_DIR` in local dev behind Vite proxy; no `//go:embed` coupling). | `ADR-0006` |
| `G-006` | `DECISION-002` | Phase 3+ light periodic chores use a single `time.Ticker` goroutine (`ctx.Done()` + `sync.WaitGroup`) in `internal/app`; durable SQLite job queue only for restart-survivable heavy jobs; `/metrics` only when a scraper exists. | `ADR-0003` |
