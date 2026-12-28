# MyPop-music BaseCore — Architecture Adjudication Decision Log

- **Role:** Lead Architecture Agent (Phase 1 Adjudication — Post Independent Review)
- **Date:** 2026-12-28
- **Phase 1 Status:** **`CLOSED / APPROVED` (2026-12-28)**
- **Phase 2 Authorization Gate:** **`AUTHORIZED — Day-0 Pre-Flight`** *(All `DECISION-001`–`DECISION-003` Option A + `/grill-me` micro-decisions `G-001`–`G-006` approved 2026-12-28; `ADR-0001`–`ADR-0010` promoted to **`Accepted`**).*

---

## 1. Input Documents & Live Workspace Verification (`Verified` 2026-12-28)

### 1.1 Live Workspace State (`F:\Build\MyPop-music`)
Verified via `Get-ChildItem -Recurse -Force` (no `.git`, zero source code, zero scaffolds, zero Dockerfiles, zero configs; contains **4 items** inside `docs/` only):

| Path | Type | Size (Bytes) | Lines | Status |
| :--- | :--- | :---: | :---: | :--- |
| `F:\Build\MyPop-music\docs\` | Directory | — | — | Untouched |
| `F:\Build\MyPop-music\docs\claude_code_review_package.md` | File | `30,488` | `387` | Read in full & untouched |
| `F:\Build\MyPop-music\docs\phase1_architecture_design.md` | File | `54,807` | `550` | Read in full & untouched |
| `F:\Build\MyPop-music\docs\handoff_snapshot.md` | File | `9,380` | `117` | Read in full & untouched |

### 1.2 Review Findings Source Verification
| File | Path | Size (Bytes) | Lines | Status |
| :--- | :--- | :---: | :---: | :--- |
| `claude_code_review_findings.md` | `C:\Users\trand\.gemini\antigravity\brain\195379d6-1577-4eb1-b741-0094d981b8f6\claude_code_review_findings.md` | `101,793` | `561` | Read in full & untouched |

*(Note: Workspace copies of `claude_code_review_package.md` and `phase1_architecture_design.md` were diffed against the companion artifact copies in `brain\803fb52f-386d-4b71-b549-87f44aa10480\`; the only differences are relative Markdown links and updated workspace-guardrail wording noting that `docs/` holds the 3 Phase 0/1 markdown files.)*

---

## 2. Executive Adjudication Summary

- **Total Findings Evaluated:** `16` (`ARCH-001`–`ARCH-016`: 3 Critical, 5 High, 5 Medium, 3 Low)
- **Adjudication Breakdown:**
  - **`Accept`:** `7` (`ARCH-004`, `ARCH-005`, `ARCH-007`, `ARCH-008`, `ARCH-010`, `ARCH-015`, `ARCH-016`)
  - **`Modify`:** `9` (`ARCH-001`, `ARCH-002`, `ARCH-003`, `ARCH-006`, `ARCH-009`, `ARCH-011`, `ARCH-012`, `ARCH-013`, `ARCH-014`)
  - **`Reject`:** `0`
  - **`Need clarification`:** `0`
- **User Decisions Recorded (2026-12-28):** `DECISION-001` = **`APPROVED — Option A`**, `DECISION-002` = **`APPROVED — Option A`**, `DECISION-003` = **`APPROVED — Option A`**. All `CHG-001`–`CHG-016` applied to Phase 1 docs & `docs/adr/ADR-0001..0010.md`.

### Key Independent Corrections Made to Claude Code's Review
Rather than rubber-stamping every remediation proposed by Claude Code, this adjudication identified **6 important technical nuances/corrections**:
1. **`ARCH-001` (SQLite `VACUUM INTO` vs Backup API & Lock Model):** Claude overstated write-lock contention during `VACUUM INTO` (in WAL mode `VACUUM INTO` acquires a read snapshot on the source DB, not an exclusive write lock) and suggested `docker exec` without flagging distroless has no shell. Refined to: Go binary exposes a native `backup` subcommand (or internal Unix-socket trigger) executing `VACUUM INTO` + `PRAGMA integrity_check` under UID `65532:65532` (explaining why `VACUUM INTO` is preferred over SQLite Online Backup API in `modernc.org/sqlite`).
2. **`ARCH-002` (Gonic Port `4747` vs `NET_BIND_SERVICE`):** Port `4747` is `> 1024` (unprivileged) and therefore **does NOT require `CAP_NET_BIND_SERVICE`**. The bind failure only occurs if the official Docker image's default `GONIC_LISTEN_ADDR=:80` is left unconfigured. Setting `GONIC_LISTEN_ADDR=0.0.0.0:4747` keeps `cap_drop: [ALL]` with zero `cap_add`; similarly Caddy should prefer internal port remap (`80:8080`, `443:8443`) before falling back to `NET_BIND_SERVICE`.
3. **`ARCH-003` (CSRF Middleware Layering):** Claude partially conflated stateless Origin/Fetch-Metadata validation with stateful Synchronizer CSRF Token validation. Proper architecture separates them into **Step 8 (Pre-AuthN: `Origin` + `Sec-Fetch-Site` + `Content-Type: application/json`, protecting login CSRF cheaply without DB lookup)** and **Step 10 (Post-AuthN: session-bound `X-CSRF-Token` verified after Step 9 Session Lookup)**.
4. **`ARCH-011` (Root Docs Set):** Claude proposed folding `SECURITY.md` into `ARCHITECTURE.md` to reach 4 root files. Keeping `SECURITY.md` at repository root alongside `README.md`, `AGENTS.md`, and `ARCHITECTURE.md` (moving operational runbooks into `docs/`) is cleaner and aligns with standard GitHub/OSS security hygiene.
5. **`ARCH-012` (`GOMEMLIMIT` Semantics):** Clarified that `GOMEMLIMIT=360MiB` is a **provisional/experimental soft GC target**, NOT a benchmarked guarantee against Linux cgroup v2 hard OOM-kill (`mem_limit=512M`). Added Linux PSI (`memory.pressure`) + `memory.peak` benchmark criteria.
6. **`ARCH-013` (Stream Shutdown vs `BaseContext`):** Canceling `http.Server.BaseContext` on `SIGTERM` risks aborting in-flight short JSON write requests prematurely. Refined to use a **dedicated `streamShutdownCtx`** injected exclusively into the streaming handler + active-stream tracking (`sync.WaitGroup`), letting short JSON requests drain naturally under `http.Server.Shutdown(10s)` while `stop_grace_period: 20s` protects SQLite checkpoint/close.
7. **`ARCH-014` (BaseCore Schema Rule):** Confirmed `00001_baseline_schema.sql` stays `app_meta`-only **strictly because** persistent Auth CRUD endpoints are scoped to Phase 3 (BaseCore includes `identity` contracts + mock-tested AuthN middleware only); added explicit rule that if persistent Auth endpoints are ever pulled into BaseCore, `users`/`sessions` migrations **must not** be deferred, and locked target Phase 3 schema contract in `ADR-0005`.

---

## 3. Finding-by-Finding Adjudication (`ARCH-001` – `ARCH-016`)

### `ARCH-001` — SQLite Backup (`VACUUM INTO`) & Container Non-Root UID Conflict

| Trường | Nội dung |
| :--- | :--- |
| **Finding ID** | `ARCH-001` |
| **Severity** | **Critical** |
| **Claude's claim** | Host cron running host `sqlite3` directly on live `app.db` (`OC-3`) conflicts with non-root container UID `65532`, Docker named volumes, and Go's single-writer handle; risks `root:root` ownership on `-wal`/`-shm` causing `SQLITE_READONLY`; contradicts `internal/platform/sqlite` backup helper in Blueprint Sec. 3. |
| **Independent assessment** | **Valid Critical root cause, refined mechanism.** Letting a host `root` process touch live WAL/SHM files owned by UID `65532` is a real failure mode that breaks container writes. Also confirmed direct contradiction between `phase1_architecture_design.md` Sec. 3 (Go `VACUUM INTO` helper) and Sec. 6.3 (`scripts/backup-sqlite.sh` invoking host `sqlite3`). **Corrections to Claude:** (1) In WAL mode, `VACUUM INTO` takes a *read snapshot* on source (writers still append to WAL, though checkpointing pauses until backup completes). (2) Comparing **SQLite Backup API vs `VACUUM INTO`**: `modernc.org/sqlite` does not expose a clean high-level `database/sql` Online Backup API wrapper without unsafe/internal `libc` bindings, whereas `VACUUM INTO` is pure SQL, produces a defragmented single-file snapshot (no `-wal`/`-shm`), and works identically in `modernc.org/sqlite` — at the cost of ~`1x–2x` temporary disk space. (3) Because `backend.Dockerfile` uses `distroless/static:nonroot` (no shell, no `sqlite3`), the Go binary itself must implement the backup execution (`docker exec --user 65532:65532 backend /app/server backup --dest /backups/...` with `PRAGMA busy_timeout=5000`, OR an internal `0600` Unix domain socket trigger invoking `VACUUM INTO` on the live Go `Writer` handle). Host cron/systemd timer (`OC-3`) remains strictly the scheduler + `flock` + retention wrapper and **never** touches live `app.db` as `root`. |
| **Technical evidence** | `phase1_architecture_design.md` Sec. 1.3 (`OC-3`), Sec. 3 (`internal/platform/sqlite`), Sec. 6.3, Sec. 7.2, Sec. 8 (`ADR-0004`); `claude_code_review_package.md` Sec. 3, Sec. 6 (`ADR-0004`), Sec. 9 (#9). |
| **Decision proposal** | **Modify** |
| **Required changes** | 1. Standardize backup execution inside Backend UID `65532:65532` using Go binary subcommand (or internal `0600` Unix socket) running `VACUUM INTO` into `.tmp` + `PRAGMA integrity_check` inside Go + `fsync` + atomic rename + `.sha256`.<br>2. Keep host cron / systemd timer (`OC-3`) invoking `scripts/backup-sqlite.sh` for scheduling, `flock`, disk-headroom check (`>= 2x` DB size), structured logging, and retention pruning.<br>3. Explicitly prohibit host `root` or host `sqlite3` from opening live `app.db`.<br>4. Document bind-mount vs volume UID `65532:65532` ownership contract in `ADR-0004` & `DEPLOYMENT.md`. |
| **Regression risk** | Low. Running `docker exec` requires Docker CLI access for the host timer account (or group `docker`), whereas an internal Unix socket avoids Docker-socket privilege on the timer user but adds ~40 lines of socket listener code. Must document chosen trigger's least-privilege host user. |
| **Approval required** | **No** *(preserves `D-004`, `D-014`, `OC-3`)*. |

---

### `ARCH-002` — Docker Hardening (`non-root`, `cap_drop: [ALL]`, `read_only: true`) & Runtime Contracts

| Trường | Nội dung |
| :--- | :--- |
| **Finding ID** | `ARCH-002` |
| **Severity** | **Critical** |
| **Claude's claim** | Uniform `non-root` + `cap_drop: [ALL]` + `read_only: true` (only `/tmp` tmpfs) causes first-boot crash-loops for Gonic (default port `:80` + writable paths), Caddy (ports `:80`/`:443` + `/data`, `/config`), and distroless Backend (`/data` ownership for UID `65532`). |
| **Independent assessment** | **Valid Critical runtime gap, with explicit port-capability verification.**<br>1. **Gonic (`sentriz/gonic`):** Standalone binary defaults to `:4747`, **but** the official Docker image sets `GONIC_LISTEN_ADDR=:80` / `EXPOSE 80`. **Crucial clarification:** Port `4747` is `> 1024` (unprivileged) and therefore **does NOT need `CAP_NET_BIND_SERVICE`**. By explicitly configuring `GONIC_LISTEN_ADDR=0.0.0.0:4747`, Gonic runs with `cap_drop: [ALL]` and zero `cap_add`! Required writable mounts: persistent `/data` and `/cache`, `tmpfs: /tmp`, and verify `/playlists` & `/podcasts` write behavior against the pinned image on Phase 2 Day 0.<br>2. **Caddy (Topology A):** Requires persistent writable `/data` (ACME TLS certs) and `/config` volumes. To keep `cap_drop: [ALL]` + non-root without extra capabilities, prefer binding Caddy internally to `:8080`/`:8443` (`http_port 8080`, `https_port 8443`) with Docker port mapping `80:8080`, `443:8443`; only add `cap_add: [NET_BIND_SERVICE]` if host-network or internal `:80`/`:443` binding is strictly needed.<br>3. **Distroless Backend (UID `65532`):** Valid — `backend.Dockerfile` must pre-create `/data` (and `/backups` mount dir) owned by `65532:65532` in builder stage and `COPY --chown=65532:65532` into distroless, plus `tmpfs: /tmp:noexec,nosuid,size=64m`. |
| **Technical evidence** | `phase1_architecture_design.md` Sec. 7.3, Sec. 8 (`ADR-0006`); `claude_code_review_package.md` Sec. 6 (`ADR-0006`), Sec. 7, Sec. 9 (#5). |
| **Decision proposal** | **Modify** |
| **Required changes** | Add explicit per-container runtime contract table to `ADR-0006` and `DEPLOYMENT.md`:<br>- `gonic`: `GONIC_LISTEN_ADDR=0.0.0.0:4747`, `cap_drop: [ALL]` (no `NET_BIND_SERVICE`), `user: "${PUID:-1000}:${PGID:-1000}"`, writable `/data`, `/cache`, `tmpfs: /tmp`, verify `/playlists`/`/podcasts`.<br>- `caddy`: `read_only: true`, non-root, writable `/data`, `/config`, prefer port remap `80:8080`/`443:8443` (fallback `cap_add: [NET_BIND_SERVICE]` documented).<br>- `backend`: pre-created `/data` owned by `65532:65532`, `tmpfs: /tmp:noexec,nosuid,size=64m`, `cap_drop: [ALL]`, host bind-mount `chown` runbook. |
| **Regression risk** | Low. Misconfigured host bind-mount UIDs can still cause startup permission errors; mitigate with Phase 2 Compose integration test (`AC-11`) booting all services under `read_only: true` + non-root. |
| **Approval required** | **No** *(implements `D-006` safely)*. |

---

### `ARCH-003` — Argon2id OOM-Kill Vector, Auth/CSRF Middleware Ordering & Session Invariants

| Trường | Nội dung |
| :--- | :--- |
| **Finding ID** | `ARCH-003` |
| **Severity** | **Critical** |
| **Claude's claim** | Unbounded Argon2id (`m/t/p` unspecified, no concurrency semaphore) allows 6–8 parallel logins to OOM-kill the `512M` container; Step 8 CSRF before Step 9 AuthN breaks Synchronizer CSRF Token; missing session rotation, `__Host-` prefix, dummy hash, throttled `last_seen_at`, and initial admin bootstrap. |
| **Independent assessment** | **Valid Critical finding, with required correction on CSRF middleware layering.**<br>1. **Argon2id memory math:** Under `mem_limit: 512M` (provisional `GOMEMLIMIT=360MiB`), unthrottled Argon2id at `64 MiB` × `8` concurrent logins = `512 MiB` → instant cgroup OOM-kill (`SIGKILL` 137) even across rotating IPs. Locking **`m = 32768 KiB` (32 MiB), `t = 2`, `p = 1`, `saltLen = 16`, `keyLen = 32`** (exceeds OWASP minimum `19 MiB / t=2 / p=1`) behind a **global semaphore `maxConcurrentHashes = 2`** (acquire timeout `2s` → `429`/`503`) caps peak Argon2id memory at **`2 × 32 MiB = 64 MiB`** (~12.5% of container cap).<br>2. **CSRF vs AuthN ordering correction:** Origin/Fetch Metadata validation and Synchronizer CSRF Token validation are **two distinct layers** and must NOT be collapsed into one step:<br>   - **Step 8 (Pre-AuthN, stateless, zero DB hit):** Validate `Sec-Fetch-Site` (`same-origin` / `none` as appropriate), `Origin` against `ALLOWED_ORIGINS`, and require `Content-Type: application/json` on mutating endpoints. Running this *before* AuthN blocks cross-site forged POSTs and login CSRF cheaply.<br>   - **Step 9 (AuthN):** Lookup hashed opaque session cookie in `SessionStore`.<br>   - **Step 10 (Post-AuthN, stateful):** Verify session-bound Synchronizer CSRF token (`X-CSRF-Token`) on authenticated mutating routes.<br>3. **Session invariants:** Fully valid — mandate session ID rotation on login/privilege change, `__Host-` cookie prefix when `COOKIE_SECURE=true`, idle TTL (`7d`) + absolute TTL (`30d`), throttled `last_seen_at` updates (max once per `10 min` to avoid SQLite write contention), dummy Argon2id verification on unknown username (through the same semaphore), and non-public CLI/env-once initial admin bootstrap. |
| **Technical evidence** | `phase1_architecture_design.md` Sec. 6.1, Sec. 7.2, Sec. 7.3, Sec. 8 (`ADR-0005`); `claude_code_review_package.md` Sec. 4.3, Sec. 6 (`ADR-0005`), Sec. 9 (#6). |
| **Decision proposal** | **Modify** |
| **Required changes** | Update `ADR-0005` and Request Lifecycle diagram (Sec. 4.3 / Sec. 6.1):<br>1. Lock Argon2id `m=32768 KiB, t=2, p=1, keyLen=32, saltLen=16` + global semaphore `max=2` (`<= 64 MiB` peak, `2s` wait timeout).<br>2. Split CSRF into Step 8 (Pre-AuthN `Origin` + `Sec-Fetch-Site` + `Content-Type`) and Step 10 (Post-AuthN session-bound `X-CSRF-Token`).<br>3. Add session rotation, `__Host-` cookie prefix in prod, idle/absolute TTL, throttled `last_seen_at`, dummy Argon2id verify, and non-public initial admin bootstrap. |
| **Regression risk** | Low. Strict `Origin`/`Sec-Fetch-Site` checks must allow legitimate non-browser health probes (`GET /healthz`, `GET /readyz`, which are non-mutating) and local dev origin via `ALLOWED_ORIGINS`. Verify with `httpx` middleware unit tests (`AC-6`). |
| **Approval required** | **No** *(strengthens `D-005`)*. |

---

### `ARCH-004` — SQLite WAL Concurrency (`_txlock=immediate`, `query_only(ON)`, `temp_store`, WAL Checkpoint)

| Trường | Nội dung |
| :--- | :--- |
| **Finding ID** | `ARCH-004` |
| **Severity** | **High** |
| **Claude's claim** | Writer DSN lacks `_txlock=immediate` (causing `DEFERRED` lock-upgrade `SQLITE_BUSY` bypassing `busy_timeout`); Reader pool lacks `query_only(ON)`; `_pragma=temp_store(MEMORY)` risks RAM spikes in `512M`; lacks `cache_size` cap, `sqlclosecheck`/`rowserrcheck`, and shutdown `PRAGMA wal_checkpoint(TRUNCATE)`. |
| **Independent assessment** | **Fully valid High finding.** Every item reflects real `modernc.org/sqlite` + WAL production behavior. Adding one practical safeguard: shutdown `PRAGMA wal_checkpoint(TRUNCATE)` must run with a short bounded timeout (`2s`) after closing `Reader` pool and log a warning (never panic) if busy, since WAL recovery remains crash-safe. Phase 2 `AC-7` integration tests must verify that `modernc.org/sqlite` rejects writes on the `Reader` pool (`query_only(ON)`) and honors `_txlock=immediate`. |
| **Technical evidence** | `phase1_architecture_design.md` Sec. 7.2, Sec. 8 (`ADR-0004`); `claude_code_review_package.md` Sec. 6 (`ADR-0004`). |
| **Decision proposal** | **Accept** |
| **Required changes** | Update `ADR-0004` & Sec. 7.2:<br>- Writer DSN: `?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(ON)&_pragma=synchronous(NORMAL)&_pragma=cache_size(-8000)&_txlock=immediate` (`MaxOpenConns(1)`, `MaxIdleConns(1)`, `ConnMaxLifetime(0)`).<br>- Reader DSN: `?_pragma=busy_timeout(5000)&_pragma=foreign_keys(ON)&_pragma=query_only(ON)&_pragma=cache_size(-4000)` (`MaxOpenConns(4)`).<br>- Remove `_pragma=temp_store(MEMORY)`.<br>- Enable `sqlclosecheck` and `rowserrcheck` in `.golangci.yml`.<br>- Run `PRAGMA wal_checkpoint(TRUNCATE)` (2s timeout) during graceful shutdown after closing `Reader` pool. |
| **Regression risk** | Very low. `query_only(ON)` will immediately surface any bug where code mistakenly sends a write query to `Reader` (desirable fail-fast). |
| **Approval required** | **No**. |

---

### `ARCH-005` — Streaming Proxy: `*url.Error` Secret Leak, Safari/Transcode Edge Cases, Slow-Client Deadlines & Proxy Buffering

| Trường | Nội dung |
| :--- | :--- |
| **Finding ID** | `ARCH-005` |
| **Severity** | **High** |
| **Claude's claim** | `http.Client.Do` returns `*url.Error` containing full Subsonic query params (`u/t/s/p`) that leak into logs; missing Safari `HEAD`/`Range: bytes=0-1`/`If-Range`/`416`/transcode `200`; missing `X-Accel-Buffering: no`, per-chunk `SetWriteDeadline`, stream semaphore, seek rate-limit bucket, and `Unwrap()` on `ResponseWriter` wrappers. |
| **Independent assessment** | **Fully valid High finding.** Go's `*url.Error.Error()` prints `e.URL` verbatim, bypassing `slog` attribute-name redaction — this is a confirmed credential-leak bug if not wrapped. Safari `<audio>` range-probing, Gonic transcode `200 OK` cache-miss behavior, Nginx default `proxy_buffering on`, slow-client goroutine pinning when `WriteTimeout` is disabled, `http.ResponseController` requiring `Unwrap()`, and rapid-seek `429` collisions are all high-probability real-world failures. |
| **Technical evidence** | `phase1_architecture_design.md` Sec. 6.2, Sec. 7.2, Sec. 8 (`ADR-0010`); `claude_code_review_package.md` Sec. 4.4, Sec. 6 (`ADR-0010`), Sec. 7, Sec. 9 (#7). |
| **Decision proposal** | **Accept** |
| **Required changes** | Update `ADR-0010` and `AC-9`:<br>1. Mandate `doSanitized(req)` wrapper in `platform/gonic` stripping `RawQuery` from `*url.Error` + mandatory unit test asserting zero credential leakage on dial/timeout errors.<br>2. Specify `HEAD`, `Range`, `If-Range`, `200`/`206`/`304`/`416` pass-through (`Accept-Ranges`, `Content-Range`, `Content-Length`, `Content-Type`, `ETag`).<br>3. Enforce per-chunk `http.NewResponseController(w).SetWriteDeadline(30s)` + `Unwrap() http.ResponseWriter` on all `httpx` wrappers.<br>4. Add concurrent stream semaphore (e.g., `4/user`, `16 global`), `X-Accel-Buffering: no`, `Cache-Control: private, no-store`, and a higher-burst rate-limit bucket for `/api/v1/stream/*`. |
| **Regression risk** | Low. Ensure `SetWriteDeadline` failure on test `httptest.ResponseRecorder` (`errors.Is(err, http.ErrNotSupported)`) is handled gracefully without breaking unit tests. |
| **Approval required** | **No**. |

---

### `ARCH-006` — Static SPA Serving Strategy in Topology B (`OC-1`) & `web.Dockerfile` Contradiction

| Trường | Nội dung |
| :--- | :--- |
| **Finding ID** | `ARCH-006` |
| **Severity** | **High** |
| **Claude's claim** | Keeping a separate static runtime container (`web.Dockerfile`) contradicts `OC-1` (no duplicate proxy), omits a container from the RAM table, duplicates CSP/cache headers, and breaks single-origin Cloudflare Tunnel; recommends Go Backend serve `apps/web/dist` directly. |
| **Independent assessment** | **Valid High architectural ambiguity — requires explicit User decision (`DECISION-001`).**<br>- Confirmed contradiction between `phase1_architecture_design.md` Sec. 2.1 (Topology A Caddy serves `dist`, Topology B undecided), Sec. 3 (`web.Dockerfile` runtime static server), and Sec. 2.2 (RAM table omits `web`).<br>- Evaluating **Go Backend serving `apps/web/dist`** vs **Separate web container**:<br>  - **Networking & Same-Origin:** Go Backend serving `dist` gives **1 single upstream (`backend:8080`)** for BOTH Topology A (Caddy) and Topology B (External Nginx / Cloudflare Tunnel), eliminating split ingress routing and guaranteeing consistent `SameSite=Lax` cookies, CSP, and `Cache-Control`.<br>  - **Critical SPA Fallback Guardrails (mandatory if Option A is chosen):** Fallback to `index.html` MUST apply **only** to `GET`/`HEAD` requests for non-reserved, extensionless SPA routes — **NEVER** to `/api/*`, `/healthz`, `/readyz`, `/metrics`, or missing static files with extensions (e.g., `/assets/missing.js` MUST return `404`, not `200 index.html`).<br>  - **Cache Policy:** `index.html`, `sw.js`, `manifest.webmanifest` → `Cache-Control: no-cache`; hashed `/assets/*` → `Cache-Control: public, max-age=31536000, immutable`; `/api/*` → `Cache-Control: private, no-store` + `Vary: Cookie, Origin`.<br>  - **Trade-off:** Slightly couples frontend artifact packaging to backend image/mount (solved cleanly via multi-stage Dockerfile build stage or read-only volume), trivial CPU/RAM overhead for 1–10 users. |
| **Technical evidence** | `phase1_architecture_design.md` Sec. 1.3 (`OC-1`), Sec. 2.1, Sec. 2.2, Sec. 3 (`web.Dockerfile`); `claude_code_review_package.md` Sec. 3, Sec. 8, Sec. 9 (#2), Sec. 10 (Probe #5). |
| **Decision proposal** | **Modify** *(escalate topology choice to **`DECISION-001 — PENDING USER APPROVAL`**; add strict non-API SPA fallback & cache rules)*. |
| **Required changes** | Pending User selection on `DECISION-001`: update `ADR-0006`, Sec. 2.1, Sec. 2.2, Sec. 3, and `AC-11` to lock exact static serving topology, strict SPA fallback denylist, and cache headers. Do **not** alter topology until approved. |
| **Regression risk** | Medium if SPA fallback is implemented naively (returning `200 index.html` on `/api/v1/unknown` or missing `.js` chunks breaks API error handling and PWA asset updates). Mitigate with unit tests for `/api/*`, `/healthz`, `/readyz`, `/metrics`, `/assets/missing.js`, and `/app/route`. |
| **Approval required** | **Yes (`DECISION-001`)**. |

---

### `ARCH-007` — Go Dependency Graph & Compile-Blocking Contradictions (`//go:embed ..`, `identity` ↔ `httpx`, `depguard`)

| Trường | Nội dung |
| :--- | :--- |
| **Finding ID** | `ARCH-007` |
| **Severity** | **High** |
| **Claude's claim** | `//go:embed` cannot traverse `..` (`backend/migrations/` vs `internal/platform/migrations/`); `identity --> httpx` diagram conflicts with AuthN middleware inside `httpx` (import cycle) and Table 5.2; `health` imports differ between docs; `httpx` and `migrations` missing from `depguard` table. |
| **Independent assessment** | **100% Valid High compile-blocking finding.** Independently verified all 4 contradictions directly in `phase1_architecture_design.md` Sec. 3, Sec. 4.1, Sec. 4.2, Sec. 7.2 and `claude_code_review_package.md` Sec. 4.2, Sec. 5.1, Sec. 5.2. Leaving these unfixed guarantees compilation failure and `depguard` friction on Day 1 of Phase 2. |
| **Technical evidence** | `phase1_architecture_design.md` Sec. 3, Sec. 4.1, Sec. 4.2, Sec. 7.2; `claude_code_review_package.md` Sec. 4.2, Sec. 5.1, Sec. 5.2. |
| **Decision proposal** | **Accept** |
| **Required changes** | 1. Fix `embed.FS`: add `backend/migrations/embed.go` (`package migrations; //go:embed *.sql; var FS embed.FS`) imported by `internal/platform/migrations` (or place SQL files under `backend/internal/platform/migrations/sql/`).<br>2. Break `identity` ↔ `httpx` cycle: `internal/identity` imports stdlib + `argon2` only; `internal/platform/httpx` (or `httpx` auth middleware) imports `internal/identity` one-way.<br>3. Make `internal/health` stdlib-only (`type CheckFunc func(context.Context) error`); `internal/app` injects SQLite ping and Gonic ping.<br>4. Add explicit `depguard` rows for `internal/platform/httpx`, `internal/platform/migrations`, and `backend/migrations` in Table 4.2 / Table 5.2 and update Mermaid Diagram 4.1 / 4.2. |
| **Regression risk** | None — eliminates compile errors and enforces a clean acyclic DAG. |
| **Approval required** | **No**. |

---

### `ARCH-008` — Gonic Default Credentials (`admin:admin`), `pids_limit`, Default Stream Mode & `/readyz` Cascading Failure

| Trường | Nội dung |
| :--- | :--- |
| **Finding ID** | `ARCH-008` |
| **Severity** | **High** |
| **Claude's claim** | Missing bootstrap runbook to rotate Gonic default `admin:admin` and create non-admin service user; missing `pids_limit` for `ffmpeg` transcode storms; `/readyz` failing on slow/down Gonic can knock entire Backend offline during library scans. |
| **Independent assessment** | **Valid High finding.** All three points are accurate operational/security gaps. Keeping `/readyz` dependent ONLY on App DB + migration state + shutdown flag, while reporting Gonic as a **non-blocking soft dependency** probed with `1s` timeout + `5–10s` cached status, prevents both cascading outages and `/readyz` probe amplification against Gonic. Defaulting BaseCore streaming to `format=raw` (while keeping `MediaStreamPort` request options extensible for opt-in transcode later) avoids accidental `ffmpeg` spikes. |
| **Technical evidence** | `phase1_architecture_design.md` Sec. 1.2, Sec. 7.2, Sec. 9; `claude_code_review_package.md` Sec. 6 (`ADR-0001`, `ADR-0007`), Sec. 7. |
| **Decision proposal** | **Accept** |
| **Required changes** | 1. Lock `/readyz` contract in `ADR-0007`: returns `503` ONLY for App DB failure, migration mismatch, or active shutdown; Gonic reported as non-blocking `"gonic": "ok"|"degraded"|"disabled"` with `1s` timeout and `5–10s` TTL cache.<br>2. Add `pids_limit: 128` (`gonic`) and `pids_limit: 64` (`backend`) to `ADR-0006`.<br>3. Add mandatory first-boot Gonic credential rotation & non-admin service account creation runbook to `ADR-0001` & `DEPLOYMENT.md`.<br>4. Default BaseCore stream adapter to `format=raw` (keeping optional transcode params extensible in `MediaStreamPort`). |
| **Regression risk** | Low. Monitoring/alerts must inspect the JSON `"dependencies.gonic"` field (not only HTTP `200` on `/readyz`) to notice prolonged Gonic outages. |
| **Approval required** | **No**. |

---

### `ARCH-009` — Over-Engineering Audit (`internal/platform/worker`, `/metrics`, `MediaCatalogPort`, Rate-Limiter Cap)

| Trường | Nội dung |
| :--- | :--- |
| **Finding ID** | `ARCH-009` |
| **Severity** | **Medium** |
| **Claude's claim** | `internal/platform/worker` (`AC-8`), `/metrics` listener, and full `MediaCatalogPort` have no real callers/consumers in BaseCore; 22+ markdown files cause doc rot; in-memory rate limiter lacks hard max-entries cap. |
| **Independent assessment** | **Valid Medium finding — split into non-approval hardening vs User-approval scope deferral (`DECISION-002`).**<br>1. **Accept immediately (no approval needed):** (a) Add a **hard max-entries cap** (e.g., `10,000` keys) + LRU eviction to the in-memory rate limiter so burst IPv6 traffic cannot grow RAM unbounded between periodic sweeps. (b) Keep `MediaCatalogPort` minimal (`Ping(ctx)` only) in BaseCore so we don't invent premature catalog DTOs.<br>2. **Escalate to `DECISION-002` (`PENDING USER APPROVAL`):** Deferring `internal/platform/worker` (since `D-003` explicitly listed "bounded worker pool") and `/metrics` listener (`D-008` listed "optional `/metrics`"). **Strict safeguard:** Deferring the caller-less channel worker pool MUST **NOT** remove any core lifecycle/concurrency foundations — BaseCore MUST still retain signal handling, bounded concurrency primitives (Argon2id semaphore, stream semaphore, `errgroup.SetLimit` convention), request context cancellation, and graceful HTTP + SQLite shutdown (`ARCH-013`).<br>3. Doc consolidation is tracked cleanly under `ARCH-011` / `DECISION-003`. |
| **Technical evidence** | `phase1_architecture_design.md` Sec. 1.1 (`D-003`, `D-008`, `D-012`), Sec. 3, Sec. 7.2, Sec. 10 (`AC-8`); `claude_code_review_package.md` Sec. 5.1, Sec. 10 (Probe #7). |
| **Decision proposal** | **Modify** *(split immediate hardening from **`DECISION-002 — PENDING USER APPROVAL`**; guarantee lifecycle foundations remain intact)*. |
| **Required changes** | 1. Immediate: Add hard max-entries cap + LRU eviction to `httpx` rate limiter (`ADR-0005`); scope `MediaCatalogPort` to `Ping(ctx)` in BaseCore (`ADR-0003`).<br>2. Pending `DECISION-002`: Update `ADR-0003`, `ADR-0007`, Sec. 3, and `AC-8` based on User choice (if worker deferred, re-scope `AC-8` to verify graceful shutdown + active-stream cancellation + semaphore concurrency bounds). |
| **Regression risk** | Low if lifecycle/concurrency primitives are kept intact. If `AC-8` were deleted outright instead of re-scoped to shutdown/concurrency verification, shutdown bugs could go untested — therefore `AC-8` must be preserved/re-scoped, never dropped silently. |
| **Approval required** | **Yes (`DECISION-002`)** for worker/metrics deferral; **No** for rate-limiter cap & minimal `MediaCatalogPort`. |

---

### `ARCH-010` — Toolchain Pinning (`OC-4`): Exact Node Patch, `golangci-lint v2.13+`, `encoding/json`, Windows Drift

| Trường | Nội dung |
| :--- | :--- |
| **Finding ID** | `ARCH-010` |
| **Severity** | **Medium** |
| **Claude's claim** | Go `1.27.5`, pnpm `10.34.10`, Node `26.x` are valid; however `26.x` is not an exact patch pin, `golangci-lint` requires `v2.13.0+` (`version: "2"` schema) for Go `1.27`, `encoding/json` v1 vs v2 is undecided, and local Windows tools (`go1.26.0`, `pnpm 10.6.2`, `node v22.14.0`, no `golangci-lint`/`gcc`) drift sharply. |
| **Independent assessment** | **100% Valid Medium finding.** Independently confirmed: `golangci-lint` enforces build Go version `>=` module Go version (`v2.13.0+` required for Go `1.27`, using v2 config schema); leaving `26.x` unpinned undermines `OC-4`; `GOTOOLCHAIN=local` in CI prevents silent auto-downloads; standardizing `encoding/json` v1 avoids mixed stdlib usage across packages. |
| **Technical evidence** | `phase1_architecture_design.md` Sec. 1.3 (`OC-4`), Sec. 1.4, Sec. 7.4, Sec. 8 (`ADR-0008`); `claude_code_review_package.md` Sec. 3, Sec. 9 (#3, #4). |
| **Decision proposal** | **Accept** |
| **Required changes** | Update `ADR-0003` & `ADR-0008`:<br>1. Require exact Node.js `26.x.y` patch pin locked at Phase 2 Day 0.<br>2. Pin `golangci-lint` `v2.13.2+` (exact version) and mandate `.golangci.yml` `version: "2"`.<br>3. Set `GOTOOLCHAIN=local` in CI.<br>4. Standardize on `encoding/json` (v1) in BaseCore.<br>5. Define mandatory Phase 2 Day-0 Pre-Flight step upgrading local Windows host (or running pinned Docker verify target) + verifying `golang:1.27.5` multi-arch manifest and `modernc.org/sqlite`/`goose`/`govulncheck` compatibility. |
| **Regression risk** | Low. Note that local Windows `go test -race` remains `BLOCKED` unless MinGW `gcc` is installed (already handled by Linux CI `CGO_ENABLED=1` gate). |
| **Approval required** | **No** *(strictly enforces `OC-4`)*. |

---

### `ARCH-011` — Handoff Path (`handoff/` vs `docs/handoff.md`), Root Documentation & Multi-Agent Governance

| Trường | Nội dung |
| :--- | :--- |
| **Finding ID** | `ARCH-011` |
| **Severity** | **Medium** |
| **Claude's claim** | `handoff/current.md` conflicts with `handoff` skill default `docs/handoff.md`; shared directory ownership allows parallel edit collisions; lacks `.github/CODEOWNERS`; recommends replacing `handoff/` with `docs/handoff.md` and consolidating 8 root `.md` files to 4. |
| **Independent assessment** | **Valid Medium finding — split into immediate governance hardening vs User-approval repo structure decision (`DECISION-003`).**<br>1. **Cross-check against prior decisions & live workspace:** `D-010` / `ADR-0009` originally planned `handoff/{current.md, memory.md, sessions/, templates/}` + `docs/{adr/, architecture/, decisions/}` + `.agent-state/` (gitignored). Yet `code-craft` Sec. 5 & the installed `handoff` skill hardcode `docs/{handoff.md, memory.md, decisions.md, sessions/}`, `handoff_snapshot.md` (Resume Instruction #5) already flagged this exact friction, and `F:\Build\MyPop-music\docs\` already exists.<br>2. **Zero Dual-Truth Mapping (under recommended Option A):**<br>   - Current handoff → `docs/handoff.md` (replaces `docs/handoff_snapshot.md`)<br>   - Agent memory → `docs/memory.md`<br>   - Decisions log → `docs/decisions.md` (`D-NNN`, `OC-N`)<br>   - Session history → `docs/sessions/`<br>   - ADRs → `docs/adr/`<br>   - Temporary intra-task scratchpad → `.agent-state/` (gitignored)<br>   - No top-level `handoff/` folder.<br>3. **Refinement on root Markdown files (4 files kept if Option A approved):**<br>   - `AGENTS.md` — Authoritative multi-agent governance contract (roles, single-writer directory ownership, approval boundaries, continuity protocol, forbidden ops).<br>   - `README.md` — Quickstart, local dev & test commands (links to detailed runbooks under `docs/`).<br>   - `ARCHITECTURE.md` — Canonical system architecture, BaseCore scope, boundaries & deployment overview (links to `docs/adr/` and `docs/runbooks/`).<br>   - `SECURITY.md` — Threat model, security controls, secrets policy, vulnerability reporting *(kept at root rather than folded into `ARCHITECTURE.md` for standard security discoverability)*.<br>4. **Immediate non-approval governance fixes:** Enforce single-writer directory ownership (`Codex`: `backend/`, `apps/web/src/`; `Antigravity`: `infra/`, `scripts/`, `.github/`, `tests/e2e/`), mandate git branch/worktree isolation (never concurrent edits on one working tree), and add `.github/CODEOWNERS` for `AGENTS.md`, `docs/adr/`, `backend/.golangci.yml`, `.github/workflows/`. |
| **Technical evidence** | `phase1_architecture_design.md` Sec. 1.2, Sec. 3, Sec. 5, Sec. 7.5; `docs/handoff_snapshot.md` (Resume Instruction #5); `code-craft/SKILL.md` Sec. 5. |
| **Decision proposal** | **Modify** *(accept single-writer ownership & `CODEOWNERS` immediately; refine 4-file root set keeping `SECURITY.md`; escalate handoff/doc layout to **`DECISION-003 — PENDING USER APPROVAL`**)*. |
| **Required changes** | 1. Immediate: Update `ADR-0009` & Sec. 5/7.5 with single-writer ownership, git branch/worktree rule, and `.github/CODEOWNERS`.<br>2. Pending `DECISION-003`: Update `ADR-0009`, Sec. 3, and `AC-2` to reflect User's choice on `docs/handoff.md` vs `handoff/` and root Markdown count. |
| **Regression risk** | Low. If Option C (keep `handoff/`) is chosen instead, must add a CI check forbidding `docs/handoff.md` creation so `handoff` skill cannot silently create dual truth. |
| **Approval required** | **Yes (`DECISION-003`)** for handoff path & root docs; **No** for ownership & `CODEOWNERS`. |

---

### `ARCH-012` — RAM Budget (`3.5 GB`), `GOMEMLIMIT` vs cgroup & Benchmark Protocol

| Trường | Nội dung |
| :--- | :--- |
| **Finding ID** | `ARCH-012` |
| **Severity** | **Medium** |
| **Claude's claim** | RAM table omits `web` container and external proxy; `GOMEMLIMIT=400MiB` inside `512M` is too tight → lower to `360MiB`; lacks `cpus`/`pids_limit`, `1 MiB` JSON body cap, and concrete benchmark scenarios. |
| **Independent assessment** | **Valid Medium finding, with mandatory runtime clarification.**<br>- **cgroup vs `GOMEMLIMIT` distinction:** Docker `mem_limit: 512M` is a **hard Linux cgroup v2 ceiling** (includes Go heap, stacks, runtime, `modernc.org/sqlite` memory, and charged page cache); exceeding it causes immediate kernel `SIGKILL`. `GOMEMLIMIT` is a **soft Go GC target** only and does NOT guarantee OOM immunity against allocation bursts or non-Go memory.<br>- **Provisional label:** Therefore, **`GOMEMLIMIT=360MiB` inside `mem_limit: 512M` MUST be explicitly documented as an experimental/provisional starting value — NOT a benchmarked value or production guarantee.**<br>- **Benchmark & monitoring plan:** Define a repeatable Phase 3 Linux benchmark measuring cgroup `memory.current`, `memory.peak`, Linux PSI (`memory.pressure`), and Go `runtime.MemStats` across 5 scenarios (idle, 5 direct streams, 2 concurrent Gonic transcodes + library scan, Argon2id login burst, live `VACUUM INTO` during load) and record results in `docs/architecture/ram-benchmark.md` before locking final limits (`D-007`). Also account for Topology B external proxy (`~40–100 MB`) and `DECISION-001` outcome in the RAM table. |
| **Technical evidence** | `phase1_architecture_design.md` Sec. 1.1 (`D-007`), Sec. 2.2, Sec. 9; `claude_code_review_package.md` Sec. 8. |
| **Decision proposal** | **Modify** |
| **Required changes** | Update `ADR-0006` and Sec. 2.2:<br>1. Set provisional `GOMEMLIMIT=360MiB` (explicitly marked *experimental/unbenchmarked*), `http.MaxBytesReader` = `1 MiB` for JSON API, initial `cpus` (`backend: 1.0`, `gonic: 1.5`, `caddy: 0.5`) and `pids_limit`.<br>2. Account for Topology B proxy overhead (and `web` container if Option B is chosen on `DECISION-001`).<br>3. Add 5-scenario Linux cgroup + PSI memory benchmark protocol to `TESTING.md` / `docs/architecture/`. |
| **Regression risk** | Very low. Slightly more frequent Go GC cycles at `360MiB` are negligible at 1–10 user scale. |
| **Approval required** | **No** *(implements `D-007`)*. |

---

### `ARCH-013` — Graceful Shutdown (`http.Server.Shutdown`, Active Streams & `stop_grace_period`)

| Trường | Nội dung |
| :--- | :--- |
| **Finding ID** | `ARCH-013` |
| **Severity** | **Medium** |
| **Claude's claim** | `http.Server.Shutdown(15s)` does NOT cancel active stream `r.Context()`; Docker default `stop_grace_period` is `10s` (`< 15s`); proposes `BaseContext` cancel + `SHUTDOWN_TIMEOUT=10s` + `stop_grace_period: 20s`. |
| **Independent assessment** | **Valid Medium finding, with important Go lifecycle correction.**<br>- Claude is 100% right that Go's `http.Server.Shutdown(ctx)` waits indefinitely (up to `ctx` deadline) for active handlers and does NOT automatically cancel `r.Context()`, and that Docker's default `10s` `stop_grace_period` will `SIGKILL` the app before a `15s` shutdown finishes (breaking SQLite WAL checkpoint/close).<br>- **Correction to Claude's `BaseContext` suggestion:** Canceling `http.Server.BaseContext` immediately on `SIGTERM` would prematurely abort **short in-flight JSON write requests** (e.g., DB writes needing 50ms). Instead:<br>  1. Keep `http.Server.BaseContext` bound to the hard shutdown deadline so short JSON requests drain naturally.<br>  2. Inject a **dedicated `streamShutdownCtx`** exclusively into the streaming handler + track active stream handlers via `sync.WaitGroup` (or atomic counter).<br>  3. Shutdown sequence on `SIGTERM`/`SIGINT`: `t=0s` mark `/readyz = 503` → `t=1s` cancel `streamShutdownCtx` (active audio streams terminate promptly; browsers auto-resume via `Range`) and invoke `server.Shutdown(10s)` → `streamWG.Wait()` → close SQLite `Reader` pool → `PRAGMA wal_checkpoint(TRUNCATE)` (`2s` timeout) → close `Writer` pool → exit `0`.<br>  4. Set `stop_grace_period: 20s` in Compose (`20s > 1s + 10s + 2s = 13s`). |
| **Technical evidence** | `phase1_architecture_design.md` Sec. 6.3, Sec. 8 (`ADR-0003`, `ADR-0010`); `claude_code_review_package.md` Sec. 4.5. |
| **Decision proposal** | **Modify** |
| **Required changes** | Update `ADR-0003`, `ADR-0006`, `ADR-0010`, and Graceful Shutdown sequence diagram (Sec. 4.5 / Sec. 6.3): add dedicated `streamShutdownCtx`, active-stream tracking (`sync.WaitGroup`), `SHUTDOWN_TIMEOUT=10s`, `stop_grace_period: 20s`, and an integration test verifying shutdown completes in `< 3s` with `0` leaked goroutines during an active mock stream. |
| **Regression risk** | Low. Active listeners experience a ~1s audio interruption during deploy/restart, which HTML5 `<audio>` resumes via HTTP `Range`. |
| **Approval required** | **No**. |

---

### `ARCH-014` — BaseCore Database Schema Boundary (`app_meta` vs `users` / `sessions`)

| Trường | Nội dung |
| :--- | :--- |
| **Finding ID** | `ARCH-014` |
| **Severity** | **Low** |
| **Claude's claim** | BaseCore `00001_baseline_schema.sql` only includes `app_meta`, while `identity/` and AuthN middleware are included; recommends clarifying that BaseCore AuthN uses an in-memory mock `SessionStore` and defers `users`/`sessions` tables to Phase 3. |
| **Independent assessment** | **Valid scope-clarity gap — must enforce strict coupling between Auth scope and DB schema.**<br>- Checked `phase1_architecture_design.md` Sec. 1.2 & Sec. 10: BaseCore explicitly scopes `identity/` to **foundation contracts only** (`Principal`, `Role`, `SessionStore` interface, `Argon2id` helper + semaphore, AuthN middleware) with **zero Auth HTTP endpoints/CRUD** (full Auth flows belong to Phase 3).<br>- Under that confirmed scope, `00001_baseline_schema.sql` containing ONLY `app_meta` + mock `SessionStore` unit tests in BaseCore is valid — **PROVIDED** we enforce two guardrails:<br>  1. **Hard Coupling Rule:** If persistent Auth endpoints (`login`/`logout`/`/me`) are ever moved into BaseCore, the `users` and `sessions` SQL migrations **MUST NOT** be deferred and must ship alongside them.<br>  2. **Pre-defined Target Schema Contract (Phase 3):** Document the exact planned columns/indexes in `ADR-0005` (`users`: `id`, `username` UNIQUE, `password_hash`, `role` CHECK `('admin','member')`, `disabled_at`, `created_at`, `updated_at`; `sessions`: `id`, `user_id` FK ON DELETE CASCADE, `token_hash` UNIQUE, `csrf_token_hash`, `expires_at`, `idle_expires_at`, `last_seen_at`, `revoked_at`, `created_at`) so Phase 3 migration `00002_auth_users_sessions.sql` is unambiguous and Codex never invents a half-baked table in `00001`. |
| **Technical evidence** | `phase1_architecture_design.md` Sec. 1.2, Sec. 7.2, Sec. 10 (`AC-6`, `AC-7`). |
| **Decision proposal** | **Modify** |
| **Required changes** | Update `ADR-0004`, `ADR-0005`, `AC-6`, and `AC-7`: state explicitly that BaseCore `00001` has `app_meta` only because Auth HTTP flows are Phase 3; enforce the coupling rule (no persistent Auth without `users`/`sessions` schema); record target Phase 3 `users`/`sessions` schema contract in `ADR-0005`. |
| **Regression risk** | None. |
| **Approval required** | **No** *(matches existing Phase 1 scope in Sec. 1.2 & Sec. 10)*. |

---

### `ARCH-015` — Expanding 1-Row ADR Summaries (`ADR-0001`–`ADR-0010`) to Full MADR Documents

| Trường | Nội dung |
| :--- | :--- |
| **Finding ID** | `ARCH-015` |
| **Severity** | **Low** |
| **Claude's claim** | `ADR-0001`–`ADR-0010` are currently 1-row summary table entries lacking Context, Decision Drivers, Alternatives, Consequences, and Verification criteria; `ADR-0006` and `ADR-0008` bundle multiple topics. |
| **Independent assessment** | **Valid Low/Governance finding.** Co-signing 1-row summaries leaves critical contracts (Argon2id `m/t/p`, SQLite pragmas, streaming error redaction, container ports/mounts) under-specified and forces implementation agents to guess. Keeping ADR numbering `ADR-0001`–`ADR-0010` stable (using clear subsections inside `ADR-0006` and `ADR-0008` rather than renumbering) avoids broken references. |
| **Technical evidence** | `phase1_architecture_design.md` Sec. 8; `claude_code_review_package.md` Sec. 6. |
| **Decision proposal** | **Accept** |
| **Required changes** | Expand `ADR-0001`–`ADR-0010` into concise, complete MADR sections/documents (Context, Decision Drivers, Decision, Alternatives Considered, Positive/Negative Consequences, Verification) incorporating all accepted/modified contracts from `ARCH-001`–`ARCH-016` prior to final Phase 1 approval. |
| **Regression risk** | None. |
| **Approval required** | **No**. |

---

### `ARCH-016` — PWA Workbox `navigateFallbackDenylist`, `Cache-Control` Matrix & Cross-Account Hygiene

| Trường | Nội dung |
| :--- | :--- |
| **Finding ID** | `ARCH-016` |
| **Severity** | **Low** |
| **Claude's claim** | Missing Workbox `navigateFallbackDenylist` for `/api/*`, `/healthz`, `/readyz`, `/metrics`; missing `Cache-Control` matrix for `index.html`, `sw.js`, hashed assets, and private API (`Vary: Cookie`); cross-account cache risk on shared family devices. |
| **Independent assessment** | **Fully valid finding (elevated verification priority for security hygiene).** Confirmed all 4 PWA/caching controls are essential:<br>1. `workbox.navigateFallbackDenylist: [/^\/api\//, /^\/healthz$/, /^\/readyz$/, /^\/metrics$/]` prevents SW from intercepting direct browser navigations to backend endpoints.<br>2. Workbox runtime caching strictly denies `/api/*`, audio MIME types, `Range` requests, and HTTP `206` (`NetworkOnly`).<br>3. Server `Cache-Control` matrix: `index.html` / `sw.js` / `manifest.webmanifest` → `no-cache`; hashed `/assets/*` → `public, max-age=31536000, immutable`; `/api/*` → `private, no-store` + `Vary: Cookie, Origin`.<br>4. Shared-device family account safety: never persist private user API data in SW Cache Storage or `localStorage` (only non-sensitive theme preference in `localStorage`), and reset all in-memory SolidJS stores on logout (Phase 3). |
| **Technical evidence** | `phase1_architecture_design.md` Sec. 7.1, Sec. 8 (`ADR-0002`), Sec. 10 (`AC-10`). |
| **Decision proposal** | **Accept** |
| **Required changes** | Update `ADR-0002`, Sec. 7.1, and `AC-10`: specify `navigateFallbackDenylist`, full `Cache-Control`/`Vary` matrix, shared-device logout hygiene, and add a Playwright smoke check verifying direct navigation to `/healthz` bypasses SW fallback and returns backend JSON. |
| **Regression risk** | None. |
| **Approval required** | **No**. |

---

## 4. User Adjudication Decisions (`DECISION-001` – `DECISION-003` — All `APPROVED` 2026-12-28)

> [!NOTE]
> All three decisions below were explicitly approved by the User on `2026-12-28` via interactive prompt and applied to `docs/phase1_architecture_design.md`, `docs/claude_code_review_package.md`, `docs/adr/ADR-0001..0010.md`, and the 33-directory empty monorepo skeleton. **Phase 2 code implementation remains `LOCKED / NOT AUTHORIZED` pending final Phase 1 sign-off (`OC-5`).**

### `DECISION-001` — Frontend Deployment & Static SPA Serving (`ARCH-006`, `OC-1`, `D-006`)
- **Status:** **`APPROVED — Option A` (2026-12-28)**
- **Context:** `OC-1` requires supporting both Topology A (optional Caddy overlay) and Topology B (external Nginx or Cloudflare Tunnel) with zero duplicate reverse proxy, while Blueprint Sec. 3 still defines a standalone `infra/docker/web.Dockerfile` static container omitted from the RAM table.
- **Options:**
  - **Option A — Go Backend serves SPA from `apps/web/dist` *(Recommended)*:**
    - Build `apps/web/dist` in a build stage (no separate static web runtime container) and serve via Go Backend (`os.DirFS`/`embed.FS`) with strict non-API SPA fallback (never fallback `/api/*`, `/healthz`, `/readyz`, `/metrics`, or missing files with extensions) and unified `Cache-Control` + CSP headers.
    - *Pros:* Single upstream `backend:8080` for BOTH Topology A (Caddy) and Topology B (External Nginx & Cloudflare Tunnel); eliminates 1 container & RAM overhead; single tested source of truth for CSP/Cache-Control/SPA fallback; zero duplicate proxy risk.
    - *Cons / Trade-offs:* Frontend static assets deploy with backend image (or read-only volume mount); Go serves ~0.5–2 MB static assets (negligible CPU/RAM for 1–10 users).
  - **Option B — Keep separate static web container (`web.Dockerfile`):**
    - Run dedicated non-root nginx/caddy static container alongside Go Backend.
    - *Pros:* Decouples frontend image releases from Go binary.
    - *Cons:* Creates duplicate web server in Topology A unless conditionally disabled; requires split path routing (`/api/*` vs `/`) in Cloudflare Tunnel / external Nginx; duplicates CSP & `Cache-Control` config across multiple servers; adds extra container RAM not currently budgeted.
  - **Option C — External proxy serves `dist` in Topology B; Caddy serves `dist` in Topology A (no static container, Go serves API only):**
    - *Pros:* No static file handler in Go; no extra container.
    - *Cons:* Fails on Cloudflare Tunnel (cannot serve local static files without an HTTP server); duplicates SPA fallback & cache headers between `Caddyfile` and external Nginx config.
- **Lead Architecture Recommendation:** **Option A** *(cleanest single-origin architecture for 1–10 users across Caddy, Nginx, and Cloudflare Tunnel)*.

---

### `DECISION-002` — Bounded Worker Pool & `/metrics` Listener Scope in BaseCore (`ARCH-009`, `D-003`, `D-008`)
- **Status:** **`APPROVED — Option A` (2026-12-28)**
- **Context:** In BaseCore, `internal/platform/worker` has zero production callers and `/metrics` (`METRICS_ADDR`) has no monitoring consumer (`D-008` excludes Prometheus/Grafana in BaseCore). Deferring them avoids dead code, while keeping all core lifecycle, graceful shutdown, request cancellation, and concurrency semaphore primitives intact.
- **Options:**
  - **Option A — Defer both `internal/platform/worker` and `/metrics` listener from BaseCore *(Recommended)*:**
    - Keep all core lifecycle/concurrency foundations (graceful shutdown, `streamShutdownCtx`, Argon2id & stream semaphores, `errgroup.SetLimit` convention). Add worker/job queue only when a real async feature arrives (allowing choice between in-memory vs durable SQLite job table), and add `/metrics` only when a scraper exists. Re-scope `AC-8` to shutdown + concurrency bounds.
    - *Pros:* Zero dead code; avoids throwing away volatile in-memory worker pool if Phase 3+ needs durable SQLite jobs; eliminates second HTTP listener & shutdown surface.
    - *Cons:* Requires amending `D-003` (worker pool deferred to first real async use case) and `AC-8`.
  - **Option B — Keep `internal/platform/worker`, defer `/metrics`:**
    - *Pros:* Preserves `D-003` wording verbatim.
    - *Cons:* Ships a caller-less volatile worker pool tested only by synthetic unit tests.
  - **Option C — Keep `/metrics`, defer `internal/platform/worker`:**
    - *Pros:* Exposes basic runtime metrics early.
    - *Cons:* Maintains a second internal HTTP server (`METRICS_ADDR`) with no consumer in BaseCore.
  - **Option D — Keep both `internal/platform/worker` and `/metrics` in BaseCore:**
    - *Pros:* Zero change to `D-003`/`D-008`.
    - *Cons:* Highest boilerplate and unused code in BaseCore for 1–10 users.
- **Lead Architecture Recommendation:** **Option A** *(strictly preserving all graceful shutdown, request cancellation, and concurrency semaphore primitives)*.

---

### `DECISION-003` — Handoff Path & Root Documentation Structure (`ARCH-011`, `ARCH-009`, `D-010`, `ADR-0009`)
- **Status:** **`APPROVED — Option A` (2026-12-28)**
- **Context:** `D-010` / `ADR-0009` previously chose `handoff/{current.md, memory.md, sessions/, templates/}` plus 8 root Markdown files (`README.md`, `AGENTS.md`, `SPEC.md`, `ARCHITECTURE.md`, `DEVELOPMENT.md`, `TESTING.md`, `DEPLOYMENT.md`, `SECURITY.md`) and `.agent-state/` (gitignored). However, `code-craft` Sec. 5 and the `handoff` skill hardcode `docs/{handoff.md, memory.md, decisions.md, sessions/}`, which already caused friction noted in `docs/handoff_snapshot.md` (Resume Instruction #5), and `F:\Build\MyPop-music\docs\` already exists.
- **Options:**
  - **Option A — Use `docs/handoff.md` (aligned with `handoff` skill) AND consolidate root Markdown files to 4 *(Recommended)*:**
    - Canonical continuity paths: `docs/handoff.md` (current handoff), `docs/memory.md` (agent memory), `docs/decisions.md` (decision log), `docs/sessions/` (session history), `docs/adr/` (ADRs), `.agent-state/` (gitignored temporary scratchpad). Remove top-level `handoff/` directory.
    - Root Markdown files kept (exact 4): **`AGENTS.md`** (AI governance & ownership contract), **`README.md`** (quickstart + dev/test entry), **`ARCHITECTURE.md`** (architecture + BaseCore scope + deployment overview), **`SECURITY.md`** (threat model & security policy). Detailed operational guides (`deployment.md`, `testing.md`) live under `docs/runbooks/`.
    - *Pros:* Zero split-brain with `handoff` skill & `code-craft`; eliminates ~50% doc duplication; cleaner repo root.
    - *Cons:* Requires amending `D-010` / `ADR-0009`.
  - **Option B — Change ONLY handoff path to `docs/handoff.md`, keep all 8 root Markdown files:**
    - *Pros:* Solves `handoff` skill split-brain while preserving every root doc named in `D-010`.
    - *Cons:* Retains overlap across `SPEC.md`, `ARCHITECTURE.md`, `DEVELOPMENT.md`, `TESTING.md`, `DEPLOYMENT.md`.
  - **Option C — Keep current structure (`handoff/` + 8 root Markdown files):**
    - *Pros:* Zero change to `D-010`.
    - *Cons:* Requires adding an explicit CI check failing if `docs/handoff.md` is created and explicitly forbidding default `continuity.py` paths in `AGENTS.md`; highest doc-drift risk.
- **Lead Architecture Recommendation:** **Option A** *(eliminates dual-truth friction cleanly and keeps `AGENTS.md` + `SECURITY.md` prominent at root)*.

---

## 5. Cross-Decision Dependency Graph

```mermaid
flowchart TD
  D1["DECISION-001 (ARCH-006): Frontend SPA Serving"] --> RAM["ARCH-012: RAM Budget Table & Compose Services"]
  D1 --> HARDEN["ARCH-002: Container Hardening (web vs backend vs caddy)"]
  D1 --> PWA["ARCH-016: Cache-Control & SPA Fallback Owner"]

  D2["DECISION-002 (ARCH-009): Worker & Metrics Scope"] --> SHUT["ARCH-013: Graceful Shutdown & AC-8 Re-scope"]
  D2 --> DEP["ARCH-007: Backend Package Tree & depguard Rules"]

  D3["DECISION-003 (ARCH-011): Handoff Path & Root Docs"] --> ADRS["ARCH-015: Full MADR Expansion & Doc Targets"]
  D3 --> GOV["ARCH-011: AGENTS.md & CI Guardrails"]

  C1["ARCH-001: SQLite Backup UID 65532"] --> HARDEN
  C1 --> SQL["ARCH-004: SQLite WAL Pragmas & Shutdown Checkpoint"]
  C3["ARCH-003: Argon2id Semaphore & CSRF Order"] --> RAM
  C3 --> DEP
  S5["ARCH-005: Streaming Contract & URL Sanitizer"] --> SHUT
  S5 --> G8["ARCH-008: Gonic Readyz & pids_limit"]
  T10["ARCH-010: Toolchain Exact Pins & golangci-lint v2"] --> DEP
  ALL["All Above Resolved"] --> CLOSE["Phase 1 Final Approval & Phase 2 Unlock (OC-5)"]
```

---

## 6. Residual Risks (Remaining Even After Phase 1 Fixes)

1. **Unverified Target Production Server (`OC-1`, `OC-2`):** Actual host CPU architecture (`linux/amd64` vs `linux/arm64`), RAM/swap configuration, local disk verification (non-SMB/NFS), and presence of an external reverse proxy remain unknown until host inspection before production deploy.
2. **Unbenchmarked RAM & Transcode Behavior (`D-007`, `ARCH-012`):** `GOMEMLIMIT=360MiB`, `backend: 512M`, and `gonic: 768M` remain **provisional estimates** until Linux cgroup v2 + PSI benchmarks run in Phase 3 with real FLAC/ffmpeg workloads.
3. **Unverified Go `1.27.5` + 3rd-Party Runtime Compatibility (`ARCH-010`):** Actual compatibility of `modernc.org/sqlite`, `goose`, `govulncheck`, `golangci-lint v2.13+`, and multi-arch `golang:1.27.5` / `sentriz/gonic` manifests must be proven on Phase 2 Day 0 before broad coding begins.
4. **Windows Dev Host Drift (`OC-4`):** Local Windows host currently runs `go1.26.0`, `pnpm 10.6.2`, `node v22.14.0`, and lacks `golangci-lint` and `gcc` (`go test -race`). Pre-flight local alignment (or Dockerized verification) is required when Phase 2 starts.
5. **Gonic Image Internal Writable Paths (`ARCH-002`, `OC-2`):** Exact write requirements of `/playlists` and `/podcasts` under `read_only: true` must be verified against the exact pinned `sentriz/gonic` digest during Phase 2 Compose smoke testing (`AC-11`).
6. **External `sentriz/gonic` Upstream Changes:** Although un-forked and digest-pinned, future Gonic upgrades require re-checking Subsonic `Range` behavior, non-root compatibility, and default listen port before bumping digests.

---

## 7. `/grill-me` Locked Micro-Decisions (`G-001` – `G-006`, Approved 2026-12-28)

| ID | Related Finding / Decision | Locked Choice | ADR |
| :--- | :--- | :--- | :--- |
| `G-001` | `ARCH-001` | Host timer runs `docker exec --user 65532:65532 backend /app/server backup --dest /backups/<ts>.db.tmp` (`VACUUM INTO` + `PRAGMA integrity_check`; no internal Unix socket listener). | `ADR-0004` |
| `G-002` | `ARCH-002` | All 3 containers (`backend`, `gonic :4747`, `caddy :8080/:8443` mapped `80:8080`/`443:8443`) run with `cap_drop: [ALL]` and **zero `cap_add`**, `read_only: true`, explicit writable mounts. | `ADR-0006` |
| `G-003` | `ARCH-003a` | Argon2id locked to `m=32768 KiB (32 MiB), t=2, p=1, saltLen=16, keyLen=32` + global semaphore `max=2` (`2s` wait timeout → `429`/`503`; peak `<= 64 MiB`). | `ADR-0005` |
| `G-004` | `ARCH-003b` | Keep 2-layer CSRF (Step 8 Pre-AuthN `Origin`+`Sec-Fetch-Site`+`Content-Type: application/json`, Step 10 Post-AuthN `X-CSRF-Token`) + initial admin via CLI `bootstrap-admin` (no password in `.env`). | `ADR-0005` |
| `G-005` | `DECISION-001` | Unified multi-stage `backend.Dockerfile` copies `apps/web/dist` → `/web/dist`, served via `os.DirFS(cfg.StaticDir)` (no `//go:embed` coupling; local dev uses Vite proxy with empty `STATIC_DIR`). | `ADR-0006` |
| `G-006` | `DECISION-002` | Defer `worker/` & `/metrics`; Phase 3+ light periodic chores use `time.Ticker` + `ctx.Done()` + `sync.WaitGroup` in `internal/app`; durable SQLite job queue only for restart-survivable heavy jobs. | `ADR-0003` |
