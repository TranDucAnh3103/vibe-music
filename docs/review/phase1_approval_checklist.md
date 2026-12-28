# MyPop-music BaseCore — Phase 1 Final Approval Checklist (Updated v1.1)

- **Date:** 2026-12-28
- **Current Phase 1 Status:** **`CLOSED / APPROVED` (2026-12-28)**
- **Phase 2 Status:** **`AUTHORIZED — Day-0 Pre-Flight`**
- **Purpose:** Single go/no-go gate for the Project Owner (User) to close Phase 1 and authorize Phase 2 BaseCore Implementation (`OC-5`).

### Status Legend
- `VERIFIED` — Confirmed directly via live inspection / evidence.
- `FIXED_UNTESTED` — Applied to Phase 1 architecture design docs & full MADR ADRs (`docs/adr/ADR-0001..0010.md`); runtime test pending Phase 2.
- `NEEDS_BENCHMARK` — Provisional design parameter; requires real Linux measurement in Phase 3 before final lock (`D-007`).
- `PENDING_USER_APPROVAL` — Awaiting explicit final User sign-off.

---

## 1. Đã xác minh (`VERIFIED`)

- [x] **Approved empty folder skeleton created** (33 empty directories across `.github/workflows`, `.agent-state`, `apps/web`, `backend`, `docs`, `infra`, `scripts`, `tests`; zero code, zero Dockerfiles, zero configs, zero migrations, no `.git`). — `VERIFIED`
- [x] **All 3 source review documents read in full & original review report preserved verbatim** (`docs/review/claude_code_review_findings.md` untouched). — `VERIFIED`
- [x] **External toolchain release facts verified (`OC-4`, 2026-12-28):** Go `1.27.5`, pnpm `10.34.10`, Node.js `26.x` Active LTS (Lithium), `golangci-lint v2.13.0+` requirement for Go `1.27`. — `VERIFIED`
- [x] **Independent architecture adjudication completed** (`16/16` findings: `7 Accept`, `9 Modify`, `0 Reject`, `0 Need clarification`). — `VERIFIED`
- [x] **`DECISION-001` (`ARCH-006` / `OC-1` / `D-006`) — Approved Option A (2026-12-28):** Go Backend serves `apps/web/dist` directly (no standalone runtime `web` container; unified multi-stage `backend.Dockerfile`). — `VERIFIED`
- [x] **`DECISION-002` (`ARCH-009` / `D-003` / `D-008`) — Approved Option A (2026-12-28):** Defer `internal/platform/worker/` & `internal/platform/metrics/` from BaseCore; retain graceful shutdown, `streamShutdownCtx`, semaphores & `errgroup.SetLimit`. — `VERIFIED`
- [x] **`DECISION-003` (`ARCH-011` / `D-010` / `ADR-0009`) — Approved Option A (2026-12-28):** Canonical `docs/handoff.md` (NO top-level `handoff/` folder) + exact 4 root `.md` files (`AGENTS.md`, `README.md`, `ARCHITECTURE.md`, `SECURITY.md`). — `VERIFIED`
- [x] **`OC-2` (Multi-arch `linux/amd64` + `linux/arm64`) and `OC-5` (Approval Gate)** verified consistent. — `VERIFIED`

---

## 2. Đã sửa trong tài liệu Phase 1 nhưng chưa kiểm thử runtime (`FIXED_UNTESTED`)

> All 16 change tasks (`CHG-001`–`CHG-016`) are now applied to `docs/phase1_architecture_design.md`, `docs/claude_code_review_package.md`, and `docs/adr/ADR-0001..0010.md`. Runtime verification executes in Phase 2 CI / Docker tests.

### Critical Blockers
- [x] **`CHG-001` (`ARCH-001`):** UID `65532:65532` `VACUUM INTO` + `integrity_check` inside Backend; host cron schedules only; zero host `root` on live `app.db`. — `FIXED_UNTESTED`
- [x] **`CHG-002` (`ARCH-002`):** Per-container hardening contracts (`gonic :4747` zero `cap_add` + `/data`, `/cache`, `/tmp`; `caddy 80:8080/443:8443` + `/data`, `/config`; distroless `backend` `/data` owner `65532:65532`). — `FIXED_UNTESTED`
- [x] **`CHG-003` (`ARCH-003`):** Argon2id (`m=32768 KiB, t=2, p=1`, semaphore `max=2`, peak `<= 64 MiB`), two-layer CSRF (Step 8 Pre-AuthN / Step 10 Post-AuthN), session rotation, `__Host-` prefix, throttled `last_seen_at`, dummy hash, admin bootstrap. — `FIXED_UNTESTED`

### High-Priority Fixes
- [x] **`CHG-004` (`ARCH-004`):** Split Writer (`_txlock=immediate`, `cache_size(-8000)`) / Reader (`query_only(ON)`, `cache_size(-4000)`) DSNs; removed `temp_store(MEMORY)`; `sqlclosecheck`/`rowserrcheck`; shutdown `wal_checkpoint(TRUNCATE)`. — `FIXED_UNTESTED`
- [x] **`CHG-005` (`ARCH-005`):** `doSanitized` `*url.Error` query strip, Safari `HEAD`/`Range`/`If-Range`/`200`/`206`/`304`/`416`, `ResponseController.SetWriteDeadline(30s)` + `Unwrap()`, stream semaphore (`4/user`, `16 global`), `X-Accel-Buffering: no`, seek rate-limit bucket. — `FIXED_UNTESTED`
- [x] **`CHG-006` (`ARCH-006`):** `DECISION-001` Option A applied (Go serves `dist`; strict non-API SPA fallback denylist; single upstream `backend:8080`). — `FIXED_UNTESTED`
- [x] **`CHG-007` (`ARCH-007`):** `backend/migrations/embed.go`, `identity` ↔ `httpx` cycle broken, stdlib-only `health` (`CheckFunc`), complete `depguard` matrix. — `FIXED_UNTESTED`
- [x] **`CHG-008` (`ARCH-008`):** Non-blocking `/readyz` Gonic soft status (`1s` timeout + `5–10s` cache), `pids_limit` (`gonic: 128`, `backend: 64`), Gonic `admin:admin` rotation & `format=raw` default. — `FIXED_UNTESTED`

### Medium / Low Fixes & ADR Expansion
- [x] **`CHG-009` (`ARCH-009`):** Rate-limiter hard cap (`10,000` + LRU), minimal `MediaCatalogPort` (`Ping(ctx)`), `DECISION-002` Option A applied (`AC-8` re-scoped to shutdown + semaphores). — `FIXED_UNTESTED`
- [x] **`CHG-010` (`ARCH-010`):** Exact Node `26.x.y` Day-0 pin, `golangci-lint v2.13.2+` (`version: "2"`), `GOTOOLCHAIN=local`, `encoding/json` v1, Windows Day-0 pre-flight checklist. — `FIXED_UNTESTED`
- [x] **`CHG-011` (`ARCH-011`):** Single-writer ownership, worktree isolation, `.github/CODEOWNERS`, `DECISION-003` Option A applied (`docs/handoff.md` + 4 root `.md`). — `FIXED_UNTESTED`
- [x] **`CHG-012` (`ARCH-012`):** RAM table updated with provisional `GOMEMLIMIT=360MiB`, `1 MiB` JSON body cap, `cpus`/`pids_limit`, Topology B proxy overhead, 5-scenario benchmark protocol. — `FIXED_UNTESTED`
- [x] **`CHG-013` (`ARCH-013`):** Dedicated `streamShutdownCtx` + active-stream `sync.WaitGroup`, `SHUTDOWN_TIMEOUT=10s`, Docker `stop_grace_period: 20s`. — `FIXED_UNTESTED`
- [x] **`CHG-014` (`ARCH-014`):** `app_meta`-only `00001` boundary, Auth-schema coupling rule, Phase 3 `users`/`sessions` target schema contract in `ADR-0005`. — `FIXED_UNTESTED`
- [x] **`CHG-015` (`ARCH-016`):** Workbox `navigateFallbackDenylist`, `Cache-Control`/`Vary` matrix, shared-device logout hygiene, Playwright `/healthz` direct nav check. — `FIXED_UNTESTED`
- [x] **`CHG-016` (`ARCH-015`):** All 10 ADRs expanded to full MADR format in `docs/adr/ADR-0001.md`–`ADR-0010.md` and synchronized with Blueprint & Review Package. — `FIXED_UNTESTED`

---

## 3. Cần benchmark / xác minh runtime thực tế (`NEEDS_BENCHMARK`)

- [ ] **Provisional `GOMEMLIMIT=360MiB` & container limits (`backend: 512M`, `gonic: 768M`, `caddy: 128M`)** under 3.5 GB host ceiling: benchmark on Linux cgroup v2 (`memory.peak`, Linux PSI `memory.pressure`, Go `MemStats`) across 5 profiles in Phase 3 (`D-007`, `ARCH-012`). — `NEEDS_BENCHMARK`
- [ ] **Phase 2 Day-0 Ecosystem & Image Compatibility Probe:** Verify `golang:1.27.5` & `sentriz/gonic` pinned multi-arch (`amd64` + `arm64`) digests, `sentriz/gonic` writable paths (`/playlists`, `/podcasts`) under `read_only: true`, and `modernc.org/sqlite` + `goose` + `govulncheck` + `golangci-lint v2.13.2+` on Go `1.27.5` (`ARCH-002`, `ARCH-010`). — `NEEDS_BENCHMARK`
- [ ] **Pre-Production Host Prerequisites (`OC-1`, `OC-2`, `D-004`):** Confirm target server CPU arch (`uname -m`), external reverse proxy presence, and local persistent disk (non-SMB/NFS) before production deployment. — `NEEDS_BENCHMARK`

---

## 4. Final Approval Gate (`OC-5` — `CLOSED / APPROVED`)

- [x] **Final Phase 1 Baseline Sign-Off & Phase 2 Unlock (`OC-5`):** Explicit User approval via `/grill-me` (2026-12-28) locked `G-001`–`G-006`, promoted `ADR-0001`–`ADR-0010` to **`Accepted`**, canonicalized `docs/handoff.md`, closed Phase 1, and **authorized Phase 2 (Day-0 Pre-Flight)**. — `VERIFIED`
