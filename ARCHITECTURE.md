# ARCHITECTURE.md — MyPop-music BaseCore

Canonical architecture summary. Authoritative decisions live in [docs/adr/ADR-0001.md](./docs/adr/ADR-0001.md)–[ADR-0010.md](./docs/adr/ADR-0010.md) (all **`Accepted`** as of `2026-12-28`).

## 1. System Overview & Boundaries

- **Scale:** Personal/Family multi-user (1–10 users, `admin` / `member`, `user_id` ownership day 1, no SaaS multi-tenancy).
- **Single-Origin Deployment (`G-005`):** Both Topology A (optional Caddy overlay) and Topology B (external Nginx / Cloudflare Tunnel) route all traffic to a single upstream `backend:8080`. The unified multi-stage `backend.Dockerfile` copies `apps/web/dist` into `/web/dist`, served via `os.DirFS(cfg.StaticDir)` with strict non-API SPA fallback (`/api/*`, `/healthz`, `/readyz`, `/metrics`, and missing extension paths return `404`).
- **Hidden Media Engine (`ADR-0001`):** Un-forked `sentriz/gonic` runs exclusively inside Docker network `media_internal` (`internal: true`) on unprivileged port `:4747`. Go Backend authenticates via Subsonic API `v1.16.1` token+salt using a dedicated non-admin service account and defaults stream requests to `format=raw`.

## 2. Backend Acyclic DAG (`ADR-0003`)

```text
cmd/server -> internal/app -> { config, ports, health, identity, platform/* }
internal/platform/migrations -> backend/migrations (embed.go)
internal/platform/gonic      -> { ports, config, platform/logger }
internal/platform/sqlite     -> { config }
internal/platform/httpx      -> { identity, platform/logger }
internal/identity            -> stdlib + golang.org/x/crypto/argon2 ONLY
internal/health              -> stdlib ONLY (CheckFunc)
```

Enforced in CI via `backend/.golangci.yml` (`version: "2"` `depguard`, `sqlclosecheck`, `rowserrcheck`).

## 3. Core Runtime Contracts (`G-001` – `G-006`)

- **Backup (`G-001`, `ADR-0004`):** Host cron/systemd timer triggers `docker exec --user 65532:65532 backend /app/server backup --dest /backups/<ts>.db.tmp` (`VACUUM INTO` + `PRAGMA integrity_check` + `fsync` + atomic rename + `.sha256`).
- **Hardening (`G-002`, `ADR-0006`):** All 3 containers (`backend` `65532:65532`, `gonic :4747`, optional `caddy :8080/:8443` mapped `80:8080`/`443:8443`) run with `cap_drop: [ALL]`, **zero `cap_add`**, `read_only: true`, `no-new-privileges: true`, `pids_limit`, and `stop_grace_period: 20s`.
- **Argon2id & CSRF (`G-003`, `G-004`, `ADR-0005`):** `m=32768 KiB, t=2, p=1` behind global semaphore `max=2` (`<= 64 MiB` peak); Step 8 Pre-AuthN (`Origin` + `Sec-Fetch-Site` + `Content-Type: application/json`), Step 9 AuthN (`SessionStore`), Step 10 Post-AuthN (`X-CSRF-Token`); CLI `bootstrap-admin`.
- **Deferred Scope (`G-006`, `DECISION-002` Option A):** `internal/platform/worker/` and `internal/platform/metrics/` are deferred from BaseCore; Phase 3+ lightweight periodic chores use `time.Ticker` + `ctx.Done()` + `sync.WaitGroup` inside `internal/app`.
- **Graceful Shutdown (`ADR-0003`):** `t=0s` `/readyz=503` → `t=1s` cancel dedicated `streamShutdownCtx` + `server.Shutdown(10s)` (short JSON drains cleanly) → `streamWG.Wait()` → close SQLite `Reader` → `PRAGMA wal_checkpoint(TRUNCATE)` (`2s`) → close `Writer`.
- **RAM Budget (`ADR-0006`):** 3.5 GB host ceiling; `backend: 512M` (provisional/unbenchmarked `GOMEMLIMIT=360MiB`), `gonic: 768M`, `caddy: 128M`.
