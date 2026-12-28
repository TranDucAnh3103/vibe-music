# MyPop-music BaseCore — Phase 1 Architecture Change Plan

- **Prepared by:** Lead Architecture Agent
- **Date:** 2026-12-28
- **Purpose:** Ordered remediation tasks required to resolve all accepted/modified review findings (`ARCH-001`–`ARCH-016`) and bring Phase 1 Architecture Design to final approval readiness.
- **Execution Gate:** **DO NOT** execute tasks dependent on `DECISION-001`–`DECISION-003` until the User approves those decisions; **DO NOT** unlock Phase 2 or write source code/scaffolds during Phase 1 remediation.

---

## 1. Critical Fixes (Must Complete Before Phase 1 Closure)

### `CHG-001` — Fix SQLite Backup Execution Boundary & Non-Root UID Isolation
- **Related Finding:** `ARCH-001`
- **Target Files (Phase 1 Docs):** `docs/phase1_architecture_design.md` (Sec. 1.3 `OC-3` notes, Sec. 3, Sec. 6.3, Sec. 8 `ADR-0004`), `docs/claude_code_review_package.md` (Sec. 6 `ADR-0004`, Sec. 9).
- **Required Changes:**
  - Specify that host cron / systemd timer (`OC-3`) invokes `scripts/backup-sqlite.sh` strictly as scheduler + `flock` + disk-headroom check (`>= 2x` DB size) + retention + logging.
  - Prohibit host `root` or host `sqlite3` CLI from opening live `app.db` / `-wal` / `-shm`.
  - Specify backup execution inside Backend container UID `65532:65532` via Go binary subcommand (`docker exec --user 65532:65532 backend /app/server backup --dest /backups/...` with `PRAGMA busy_timeout=5000`) OR internal `0600` Unix socket running `VACUUM INTO` → `PRAGMA integrity_check` → `fsync` → atomic rename + `.sha256`.
  - Document why `VACUUM INTO` is selected over SQLite Online Backup API for `modernc.org/sqlite`.
  - Reconcile Sec. 3 (`internal/platform/sqlite`) with Sec. 6.3 so there is one unambiguous backup path.
- **Acceptance Criteria:** Zero contradiction between Sec. 3, Sec. 6.3, and `ADR-0004`; explicit UID `65532:65532` ownership & atomic finalize steps documented; restore drill preserves `65532:65532` ownership and clears stale `-wal`/`-shm`.
- **Dependencies:** None (informs `CHG-002` and `CHG-004`).

### `CHG-002` — Define Per-Container Hardening & Runtime Contracts (`non-root`, `cap_drop`, `read_only`)
- **Related Finding:** `ARCH-002`
- **Target Files (Phase 1 Docs):** `docs/phase1_architecture_design.md` (Sec. 7.3, Sec. 8 `ADR-0006`, Sec. 10 `AC-11`), `docs/claude_code_review_package.md` (Sec. 6 `ADR-0006`, Sec. 7).
- **Required Changes:**
  - Add per-container runtime contract table:
    - **`gonic`:** `GONIC_LISTEN_ADDR=0.0.0.0:4747` (unprivileged port `> 1024` → keeps `cap_drop: [ALL]` with **zero** `cap_add`), `user: "${PUID:-1000}:${PGID:-1000}"`, `read_only: true`, writable persistent `/data`, `/cache`, `tmpfs: /tmp`, Day-0 check for `/playlists`/`/podcasts`.
    - **`caddy` (Topology A):** `read_only: true`, non-root, persistent `/data` & `/config`, prefer internal `:8080`/`:8443` with Docker port mapping `80:8080`, `443:8443` (keeping `cap_drop: [ALL]`; document `cap_add: [NET_BIND_SERVICE]` only as explicit fallback).
    - **`backend`:** Pre-created `/data` (and `/backups` if mounted) owned by `65532:65532` via builder `COPY --chown=65532:65532` into distroless, `tmpfs: /tmp:noexec,nosuid,size=64m`, `cap_drop: [ALL]`.
  - Update `AC-11` to require verifying actual `read_only: true` + non-root container startup and DB write test in Docker.
- **Acceptance Criteria:** Every container has explicit port, UID/GID, capability set, writable volumes, and `tmpfs` documented; zero unresolved port `< 1024` conflicts.
- **Dependencies:** `DECISION-001` (determines whether a separate `web` container contract is needed).

### `CHG-003` — Lock Argon2id Memory/Semaphore Contract, Two-Layer CSRF Ordering & Session Invariants
- **Related Finding:** `ARCH-003`
- **Target Files (Phase 1 Docs):** `docs/phase1_architecture_design.md` (Sec. 6.1, Sec. 7.2, Sec. 7.3, Sec. 8 `ADR-0005`, Sec. 10 `AC-6`), `docs/claude_code_review_package.md` (Sec. 4.3, Sec. 6 `ADR-0005`, Sec. 7, Sec. 9).
- **Required Changes:**
  - Lock Argon2id parameters: `m = 32768 KiB` (32 MiB), `t = 2`, `p = 1`, `saltLen = 16`, `keyLen = 32`, gated by global semaphore `maxConcurrentHashes = 2` (`2s` acquire timeout → `429`/`503`; peak Argon2id memory `<= 64 MiB`).
  - Update middleware sequence diagram (Sec. 4.3 / Sec. 6.1) and Sec. 7.2 into explicit two-layer CSRF defense:
    - Step 8 (Pre-AuthN): `Origin` vs `ALLOWED_ORIGINS` + `Sec-Fetch-Site` Fetch Metadata + `Content-Type: application/json` for mutating endpoints.
    - Step 9 (AuthN): Session cookie lookup (hashed opaque token).
    - Step 10 (Post-AuthN): Session-bound Synchronizer CSRF token (`X-CSRF-Token`) on authenticated mutating routes.
  - Specify session rotation on login/privilege change, `__Host-` cookie prefix when `COOKIE_SECURE=true`, idle TTL (`7d`) + absolute TTL (`30d`), throttled `last_seen_at` writes (max once per `10 min`), dummy Argon2id verify on unknown user, and CLI/env-once initial admin bootstrap.
- **Acceptance Criteria:** Sequence diagrams and text match 100%; Argon2id memory math (`2 × 32 MiB = 64 MiB <= 512M` cap) documented; `AC-6` covers both Pre-AuthN Origin/Fetch-Metadata and Post-AuthN CSRF token tests + concurrency semaphore test.
- **Dependencies:** None (coordinates with `CHG-007` and `CHG-012`).

---

## 2. High-Priority Fixes

### `CHG-004` — Harden SQLite WAL Writer/Reader DSNs & Shutdown Checkpoint
- **Related Finding:** `ARCH-004`
- **Target Files (Phase 1 Docs):** `docs/phase1_architecture_design.md` (Sec. 7.2, Sec. 8 `ADR-0004`, Sec. 10 `AC-7`), `docs/claude_code_review_package.md` (Sec. 6 `ADR-0004`).
- **Required Changes:**
  - Split DSN specs explicitly:
    - Writer (`MaxOpenConns(1)`, `MaxIdleConns(1)`, `ConnMaxLifetime(0)`): `?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(ON)&_pragma=synchronous(NORMAL)&_pragma=cache_size(-8000)&_txlock=immediate`
    - Reader (`MaxOpenConns(4)`): `?_pragma=busy_timeout(5000)&_pragma=foreign_keys(ON)&_pragma=query_only(ON)&_pragma=cache_size(-4000)`
  - Remove `_pragma=temp_store(MEMORY)`.
  - Require `sqlclosecheck` and `rowserrcheck` linters in `.golangci.yml` (`ADR-0008`).
  - Add bounded `PRAGMA wal_checkpoint(TRUNCATE)` (`2s` timeout, warn-on-busy) after closing `Reader` pool in shutdown flow.
- **Acceptance Criteria:** Writer and Reader DSNs explicitly differentiated; `AC-7` verifies `Reader` rejects writes and `_txlock=immediate` works under `modernc.org/sqlite`.
- **Dependencies:** `CHG-001`, `CHG-013`.

### `CHG-005` — Complete Streaming Proxy Contract & `*url.Error` Credential Sanitizer
- **Related Finding:** `ARCH-005`
- **Target Files (Phase 1 Docs):** `docs/phase1_architecture_design.md` (Sec. 6.2, Sec. 7.2, Sec. 8 `ADR-0010`, Sec. 10 `AC-9`), `docs/claude_code_review_package.md` (Sec. 4.4, Sec. 6 `ADR-0010`, Sec. 7, Sec. 9).
- **Required Changes:**
  - Mandate `doSanitized(req)` wrapper in `platform/gonic` stripping `RawQuery` from `*url.Error` so Subsonic `u/t/s/p` never reach logs or error strings.
  - Specify `HEAD`, `Range`, `If-Range`, and pass-through for `200`, `206`, `304`, `416` (`Accept-Ranges`, `Content-Range`, `Content-Length`, `Content-Type`, `ETag`).
  - Mandate per-chunk `http.NewResponseController(w).SetWriteDeadline(30s)` (handling `http.ErrNotSupported` cleanly in tests) + `Unwrap() http.ResponseWriter` on all `httpx` wrappers.
  - Add concurrent stream semaphore (`4/user`, `16 global`), `X-Accel-Buffering: no`, `Cache-Control: private, no-store`, and dedicated higher-burst seek rate-limit bucket for `/api/v1/stream/*`.
  - Update `AC-9` to include credential-redaction error test, `HEAD`/`416`/`200` transcode fallback test, and `Unwrap()` verification.
- **Acceptance Criteria:** All 6 streaming gaps in `ARCH-005` reflected in `ADR-0010` and `AC-9`.
- **Dependencies:** `CHG-008`, `CHG-013`.

### `CHG-006` — Finalize Static SPA Serving Topology (`DECISION-001`)
- **Related Finding:** `ARCH-006`
- **Target Files (Phase 1 Docs):** `docs/phase1_architecture_design.md` (Sec. 1.3 `OC-1`, Sec. 2.1, Sec. 2.2, Sec. 3, Sec. 8 `ADR-0006`, Sec. 10 `AC-11`), `docs/claude_code_review_package.md` (Sec. 3, Sec. 4.1, Sec. 5.1, Sec. 8, Sec. 9).
- **Required Changes:**
  - *Blocked on `DECISION-001`.*
  - If **Option A** approved: Remove standalone runtime `web.Dockerfile`, document Go Backend serving `apps/web/dist` (`os.DirFS`/`embed.FS`) with strict SPA fallback denylist (`/api/*`, `/healthz`, `/readyz`, `/metrics`, missing extension paths → `404`), unified `Cache-Control` matrix, and single upstream `backend:8080` for both Topology A & B.
  - If **Option B** or **Option C** approved: Document exact Topology B routing/RAM allocation and eliminate Caddy/web duplication.
- **Acceptance Criteria:** Zero contradiction across Deployment diagram, Repo tree, RAM table, and `ADR-0006`; SPA fallback rules explicitly testable.
- **Dependencies:** **`DECISION-001` (User Approval)**.

### `CHG-007` — Fix Go Package DAG, `//go:embed` Layout & Complete `depguard` Matrix
- **Related Finding:** `ARCH-007`
- **Target Files (Phase 1 Docs):** `docs/phase1_architecture_design.md` (Sec. 3, Sec. 4.1, Sec. 4.2, Sec. 7.2, Sec. 8 `ADR-0003`), `docs/claude_code_review_package.md` (Sec. 4.2, Sec. 5.1, Sec. 5.2).
- **Required Changes:**
  - Add `backend/migrations/embed.go` (`//go:embed *.sql`) imported by `internal/platform/migrations` (eliminating illegal `..` embed path).
  - Remove `Identity --> PlatformHTTP` arrow from diagrams; keep `internal/identity` dependent only on stdlib + `argon2`, with `internal/platform/httpx` importing `internal/identity` one-way.
  - Make `internal/health` stdlib-only (`CheckFunc`), removing direct `platform/sqlite` / `ports` imports from diagrams and tables.
  - Add explicit rows for `internal/platform/httpx`, `internal/platform/migrations`, and `backend/migrations` to the `depguard` table.
- **Acceptance Criteria:** Dependency diagram and `depguard` table match 100% with zero cycles and valid Go `//go:embed` paths.
- **Dependencies:** `DECISION-002` (determines whether `internal/platform/worker` & `internal/platform/metrics` rows remain in the package tree).

### `CHG-008` — Lock `/readyz` Non-Blocking Gonic Contract, `pids_limit` & Gonic First-Boot Security
- **Related Finding:** `ARCH-008`
- **Target Files (Phase 1 Docs):** `docs/phase1_architecture_design.md` (Sec. 1.2, Sec. 7.2, Sec. 8 `ADR-0001`, `ADR-0006`, `ADR-0007`, `ADR-010`), `docs/claude_code_review_package.md` (Sec. 6).
- **Required Changes:**
  - Define `/readyz` as `503` ONLY on App DB failure, migration mismatch, or shutdown; report Gonic as non-blocking `"gonic": "ok"|"degraded"|"disabled"` with `1s` probe timeout + `5–10s` cached status.
  - Add `pids_limit: 128` (`gonic`) and `pids_limit: 64` (`backend`) to `ADR-0006`.
  - Document mandatory first-boot rotation of Gonic default `admin:admin` and creation of dedicated non-admin service account in `ADR-0001` & `DEPLOYMENT.md` plan, plus Subsonic API contract (`v1.16.1`, token+salt).
  - Default BaseCore stream adapter to `format=raw` while keeping `MediaStreamPort` request options extensible.
- **Acceptance Criteria:** `/readyz` cannot cascade-fail Backend on Gonic scan; Gonic default-password risk mitigated by explicit provisioning runbook; `pids_limit` recorded.
- **Dependencies:** None.

---

## 3. Medium & Low Improvements

### `CHG-009` — Rate-Limiter Hard Cap, Minimal `MediaCatalogPort` & Worker/Metrics Scope (`DECISION-002`)
- **Related Finding:** `ARCH-009`
- **Target Files (Phase 1 Docs):** `docs/phase1_architecture_design.md` (Sec. 3, Sec. 7.2, Sec. 8 `ADR-0003`, `ADR-0005`, `ADR-0007`, Sec. 10 `AC-8`), `docs/claude_code_review_package.md` (Sec. 5.1, Sec. 6).
- **Required Changes:**
  - Immediate (no approval needed): Add hard max-entries cap (`10,000` keys) + LRU eviction to in-memory rate limiter; scope `MediaCatalogPort` in BaseCore to `Ping(ctx)` only.
  - Pending **`DECISION-002`**: Apply User decision on `internal/platform/worker` & `/metrics`. If deferred, preserve all core lifecycle/shutdown/semaphore primitives and re-scope `AC-8` to verify graceful shutdown, stream cancellation, and bounded concurrency semaphores.
- **Acceptance Criteria:** Rate limiter RAM strictly bounded; `AC-8` verifies real concurrency/shutdown behavior without dead abstractions.
- **Dependencies:** **`DECISION-002` (User Approval)** for worker/metrics portion.

### `CHG-010` — Pin Exact Toolchain & `golangci-lint v2` Schema (`OC-4`)
- **Related Finding:** `ARCH-010`
- **Target Files (Phase 1 Docs):** `docs/phase1_architecture_design.md` (Sec. 1.4, Sec. 7.4, Sec. 8 `ADR-0003`, `ADR-0008`), `docs/claude_code_review_package.md` (Sec. 3, Sec. 9).
- **Required Changes:**
  - Require exact Node.js `26.x.y` patch pin locked at Phase 2 Day 0; pin `golangci-lint v2.13.2+` and `.golangci.yml` `version: "2"` schema; set `GOTOOLCHAIN=local` in CI; standardize `encoding/json` (v1); add mandatory Phase 2 Day-0 Pre-Flight toolchain alignment & manifest verification checklist.
- **Acceptance Criteria:** Zero unpinned version ranges; `.golangci.yml` schema v2 explicitly mandated for Go `1.27.5`.
- **Dependencies:** None.

### `CHG-011` — Harden Multi-Agent Governance, Ownership & Finalize Handoff/Doc Layout (`DECISION-003`)
- **Related Finding:** `ARCH-011`
- **Target Files (Phase 1 Docs):** `docs/phase1_architecture_design.md` (Sec. 1.2, Sec. 3, Sec. 5, Sec. 7.5, Sec. 8 `ADR-0009`, Sec. 10 `AC-2`), `docs/claude_code_review_package.md` (Sec. 5.1, Sec. 6 `ADR-0009`), `docs/handoff_snapshot.md` (when next checkpoint runs).
- **Required Changes:**
  - Immediate: Enforce single-writer directory ownership (`Codex`: `backend/`, `apps/web/src/`; `Antigravity`: `infra/`, `scripts/`, `.github/`, `tests/e2e/`), git branch/worktree isolation, and `.github/CODEOWNERS` for `AGENTS.md`, `docs/adr/`, `backend/.golangci.yml`, `.github/workflows/`.
  - Pending **`DECISION-003`**: Apply User choice on `docs/handoff.md` vs `handoff/` and root Markdown count (`AGENTS.md`, `README.md`, `ARCHITECTURE.md`, `SECURITY.md` if Option A chosen; CI guard against `docs/handoff.md` if Option C chosen).
- **Acceptance Criteria:** Single unambiguous continuity path (zero dual truth); zero overlapping write ownership on shared directories.
- **Dependencies:** **`DECISION-003` (User Approval)** for handoff/root docs portion.

### `CHG-012` — Update RAM Budget Table, Provisional `GOMEMLIMIT` & Benchmark Protocol
- **Related Finding:** `ARCH-012`
- **Target Files (Phase 1 Docs):** `docs/phase1_architecture_design.md` (Sec. 2.2, Sec. 7.4, Sec. 8 `ADR-0006`), `docs/claude_code_review_package.md` (Sec. 8).
- **Required Changes:**
  - Set `GOMEMLIMIT=360MiB` inside `mem_limit: 512M` explicitly labeled **experimental / provisional (unbenchmarked)** and explain cgroup v2 hard ceiling vs Go GC soft target.
  - Add `http.MaxBytesReader` = `1 MiB` for JSON API, initial `cpus`, `pids_limit`, and Topology B external proxy overhead (`~40–100 MB`).
  - Document 5-scenario Linux benchmark protocol (cgroup `memory.peak`, Linux PSI `memory.pressure`, Go `MemStats`).
- **Acceptance Criteria:** RAM table matches exact container topology (`DECISION-001`) and defines objective Phase 3 benchmark criteria.
- **Dependencies:** `DECISION-001`, `CHG-003`.

### `CHG-013` — Fix Graceful Shutdown Lifecycle (`streamShutdownCtx` + `stop_grace_period: 20s`)
- **Related Finding:** `ARCH-013`
- **Target Files (Phase 1 Docs):** `docs/phase1_architecture_design.md` (Sec. 6.3, Sec. 8 `ADR-0003`, `ADR-0006`, `ADR-0010`), `docs/claude_code_review_package.md` (Sec. 4.5).
- **Required Changes:**
  - Replace incorrect `Shutdown` auto-cancel claim with dedicated `streamShutdownCtx` + active-stream `sync.WaitGroup` (leaving `http.Server.BaseContext` intact so short JSON writes drain naturally during `SHUTDOWN_TIMEOUT=10s`).
  - Sequence: `t=0s` `/readyz=503` → `t=1s` cancel `streamShutdownCtx` + `server.Shutdown(10s)` → wait active stream cleanup → close SQLite Reader → `wal_checkpoint(TRUNCATE)` (`2s`) → close Writer.
  - Set Compose `stop_grace_period: 20s` and require a stream-active shutdown integration test (`< 3s` exit, `0` leaked goroutines).
- **Acceptance Criteria:** Sequence diagrams and Compose timeout specs align (`stop_grace_period > total app drain time`).
- **Dependencies:** `CHG-004`, `CHG-005`.

### `CHG-014` — Clarify BaseCore Schema Boundary & Document Phase 3 `users`/`sessions` Contract
- **Related Finding:** `ARCH-014`
- **Target Files (Phase 1 Docs):** `docs/phase1_architecture_design.md` (Sec. 1.2, Sec. 7.2, Sec. 8 `ADR-0004`, `ADR-0005`, Sec. 10 `AC-6`, `AC-7`).
- **Required Changes:**
  - State clearly that `00001_baseline_schema.sql` contains `app_meta` only because Auth HTTP CRUD flows are Phase 3 (BaseCore tests AuthN middleware with an in-memory fake `SessionStore`).
  - Add hard rule: if persistent Auth endpoints move into BaseCore, `users`/`sessions` migrations MUST ship in BaseCore.
  - Record target Phase 3 `users` and `sessions` schema contract in `ADR-0005`.
- **Acceptance Criteria:** Zero ambiguity for Codex on `00001` vs Phase 3 `00002` migrations.
- **Dependencies:** `CHG-003`.

### `CHG-015` — Add PWA `navigateFallbackDenylist`, `Cache-Control` Matrix & Shared-Device Hygiene
- **Related Finding:** `ARCH-016`
- **Target Files (Phase 1 Docs):** `docs/phase1_architecture_design.md` (Sec. 7.1, Sec. 8 `ADR-0002`, Sec. 10 `AC-10`).
- **Required Changes:**
  - Mandate `workbox.navigateFallbackDenylist: [/^\/api\//, /^\/healthz$/, /^\/readyz$/, /^\/metrics$/]`.
  - Document `Cache-Control` matrix (`index.html`/`sw.js`/`manifest`: `no-cache`; hashed `/assets/*`: `public, max-age=31536000, immutable`; `/api/*`: `private, no-store` + `Vary: Cookie, Origin`).
  - Document shared-device logout hygiene (never persist private data in SW Cache Storage or `localStorage`; clear in-memory stores on logout).
  - Add Playwright smoke test for direct `/healthz` navigation while SW is active.
- **Acceptance Criteria:** All PWA cache/navigation edge cases captured in `ADR-0002` and `AC-10`.
- **Dependencies:** `DECISION-001` (determines which server emits static `Cache-Control` headers).

---

## 4. Documentation Changes & ADR Expansion

### `CHG-016` — Expand `ADR-0001`–`ADR-0010` to Complete MADR Format & Synchronize Companion Docs
- **Related Finding:** `ARCH-015` (and consolidates `CHG-001`–`CHG-015`)
- **Target Files (Phase 1 Docs):** `docs/phase1_architecture_design.md` (Sec. 8), `docs/claude_code_review_package.md` (Sec. 6), and (upon Phase 1 closure) `docs/adr/ADR-0001..0010.md`.
- **Required Changes:**
  - Expand every ADR (`ADR-0001`–`ADR-0010`) from 1-row summary into complete MADR format (Context, Decision Drivers, Decision, Considered Alternatives, Consequences, Verification Criteria) incorporating all approved `CHG-001`–`CHG-015` contracts.
  - Keep `ADR-0001`–`ADR-0010` numbering stable; use explicit subsections inside `ADR-0006` (Hardening / Reverse Proxy Topology / RAM Budget) and `ADR-0008` (Testing Layers / Toolchain & CGO Policy).
  - Sync `docs/claude_code_review_package.md` and `docs/phase1_architecture_design.md` so both files remain 100% consistent.
- **Acceptance Criteria:** All 10 ADRs ready for Lead Architect co-sign (0 `Blocked`, 0 `Changes Requested`) and User final sign-off.
- **Dependencies:** `CHG-001`–`CHG-015`, `DECISION-001`–`DECISION-003`.

---

## 5. Verification Requirements (Traceable to `test-and-verification`)

| Verification Layer | When Executed | Required Evidence (`PASS` required before Phase 2/3 Gate) | Covered Findings |
| :--- | :--- | :--- | :--- |
| **Phase 1 Doc Cross-Audit** | End of Phase 1 (before User final approval) | Zero contradiction across diagrams, `depguard` table, RAM table, `ADR-0001`–`ADR-0010`, `AC-1`–`AC-12`; all 3 User decisions recorded. | `ARCH-006`, `ARCH-007`, `ARCH-011`, `ARCH-015` |
| **Phase 2 Day-0 Pre-Flight** | Immediately after Phase 2 unlock | Local/CI exact tool versions (`Go 1.27.5`, `pnpm 10.34.10`, exact `Node 26.x.y`, `golangci-lint v2.13.2+` w/ `version: "2"`), `docker manifest inspect` for `golang:1.27.5` & `sentriz/gonic` (`amd64`+`arm64`), compile smoke of `modernc.org/sqlite` + `goose` + `govulncheck`. | `ARCH-002`, `ARCH-010` |
| **Static & Lint Gate** | Phase 2 CI + local | `gofmt`, `go vet`, `golangci-lint` (`depguard`, `sqlclosecheck`, `rowserrcheck`), `govulncheck`, `tsc --noEmit`, ESLint. | `ARCH-004`, `ARCH-007`, `ARCH-010` |
| **Unit & Concurrency Tests** | Phase 2 CI (`CGO_ENABLED=1 go test -race ./...`) | Argon2id semaphore concurrency (`max=2`), Pre-AuthN Origin/Fetch-Metadata + Post-AuthN CSRF, rate-limiter max-entries eviction, `*url.Error` credential redaction, `Unwrap()` + `HEAD`/`200`/`206`/`416` streaming, SPA fallback denylist (`/api/*`, `/healthz`, missing `.js`). | `ARCH-003`, `ARCH-005`, `ARCH-006`, `ARCH-009` |
| **Integration Tests** | Phase 2 CI / Docker | SQLite `Reader` rejects write (`query_only(ON)`), Writer `_txlock=immediate`, `VACUUM INTO` via UID `65532` + `PRAGMA integrity_check` + restore + subsequent write, active-stream `SIGTERM` shutdown (`< 3s`, `0` goroutine leaks), Compose `read_only: true` + non-root boot (`gonic :4747`, `backend 65532`, `caddy`). | `ARCH-001`, `ARCH-002`, `ARCH-004`, `ARCH-008`, `ARCH-013` |
| **Playwright E2E Smoke** | Phase 2 CI | App shell renders, theme toggle works, SW active does NOT cache `/api/*` or `206`, direct navigation to `/healthz` bypasses SW `navigateFallback` and returns JSON. | `ARCH-016` |
| **Linux RAM & Load Benchmark** | Phase 3 (pre-production lock) | Measured cgroup v2 `memory.peak`, Linux PSI `memory.pressure`, Go `MemStats` under 5 load profiles (idle, 5 direct streams, 2 ffmpeg transcodes + scan, login burst, live `VACUUM INTO`). | `ARCH-012` |
