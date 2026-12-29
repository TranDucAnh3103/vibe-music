# MyPop-music — Durable Project Memory

> Deduplicated durable facts only (zero task status logs, zero secrets). Decisions live in [decisions.md](./decisions.md) and [docs/adr/](./adr/).

## Product & Scope
- Self-hosted personal/family music streaming platform **Vibe Music** (repo `MyPop-music`; 1–10 users, `admin`/`member`, `user_id` ownership from day 1, no SaaS multi-tenancy).
- Full product features implemented: auth/RBAC/CSRF, Gonic-backed library/search/cover art, favorites, playlists, play history, and Spotify 3-pane Liquid Glass SPA player with pro audio engine (standby next-track preloader, auto-retry, 3-band Web Audio EQ, sleep timer, speed control, ambient cover tint, swipe gestures, `Ctrl+K` command palette).
- Parallel workspace `f:\Build\MemoStack` is strictly out of scope.

## Tech Stack & Pinned Toolchain (`OC-4`)
- **Backend:** Go `1.27.5`, stdlib `net/http`, `encoding/json` v1, manual DI, `modernc.org/sqlite` (`CGO_ENABLED=0` prod builds; `CGO_ENABLED=1 go test -race` in Linux CI), `goose` + `backend/migrations/embed.go`.
- **Frontend:** SolidJS + Vite + TypeScript strict + `@solidjs/router` + Tailwind CSS v4 + `vite-plugin-pwa` (`registerType: 'prompt'`, `navigateFallbackDenylist`).
- **Package Manager / Runtime:** pnpm `10.34.10`, Node.js exact `26.x.y` Active LTS (Lithium — patch locked Day 0), `golangci-lint v2.13.2+` (`.golangci.yml` `version: "2"`), `GOTOOLCHAIN=local` in CI.
- **Media Engine:** Un-forked `sentriz/gonic` on internal Docker network `media_internal` (`internal: true`), Subsonic API `v1.16.1` token+salt (`c=mypop-music`, `f=json`), default `format=raw`, dedicated non-admin service account after rotating default `admin:admin`.

## Hard Architectural Invariants
- **Single-Origin SPA (`G-005`):** Unified multi-stage `backend.Dockerfile` copies `apps/web/dist` → `/web/dist`, served via `os.DirFS(cfg.StaticDir)` (local dev leaves `STATIC_DIR` empty and uses Vite proxy). Strict SPA fallback excludes `/api/*`, `/healthz`, `/readyz`, `/metrics`, and missing extension paths (`404`).
- **Container Hardening (`G-002`):** ALL 3 containers (`backend` `65532:65532` `:8080`, `gonic` `:4747`, optional `caddy` `:8080`/`:8443` mapped `80:8080`/`443:8443`) run with `read_only: true`, `cap_drop: [ALL]`, **zero `cap_add`**, `no-new-privileges: true`, `stop_grace_period: 20s`, `pids_limit` (`backend: 64`, `gonic: 128`, `caddy: 64`).
- **SQLite (`ADR-0004`):** Local persistent disk only (no SMB/NFS); never touch `gonic.db`. Writer (`MaxOpenConns(1)`, `_txlock=immediate`, `cache_size(-8000)`); Reader (`MaxOpenConns(4)`, `query_only(ON)`, `cache_size(-4000)`); no `temp_store(MEMORY)`; shutdown `PRAGMA wal_checkpoint(TRUNCATE)` (`2s`). Backups run via host timer calling `docker exec --user 65532:65532 backend /app/server backup --dest /backups/<ts>.db.tmp` (`G-001`).
- **Auth & CSRF (`ADR-0005`):** `__Host-mypop_session` when `COOKIE_SECURE=true`, SHA-256 hashed in DB, Argon2id `m=32768 KiB, t=2, p=1` + global semaphore `max=2` (`<= 64 MiB` peak, `G-003`), Step 8 Pre-AuthN (`Origin` + `Sec-Fetch-Site` + `Content-Type: application/json`), Step 9 AuthN, Step 10 Post-AuthN (`X-CSRF-Token`), CLI `bootstrap-admin` (`G-004`), rate-limiter hard cap `10,000` + LRU.
- **Streaming (`ADR-0010`):** `doSanitized` strips `*url.Error` `RawQuery`; `HEAD`/`Range`/`If-Range`/`200`/`206`/`304`/`416`; 32 KB loop; `ResponseController.SetWriteDeadline(30s)` + `Unwrap()`; stream semaphore (`StreamMaxPerUser: 4`, `StreamMaxGlobal: 16`); `X-Accel-Buffering: no`; dedicated seek bucket (`seekLimiter: 15 req/s burst 60`); dedicated `streamShutdownCtx` + `sync.WaitGroup`.
- **RAM Budget (`ADR-0006`):** 3.5 GB host ceiling; `backend: 512M` (provisional `GOMEMLIMIT=360MiB`, unbenchmarked), `gonic: 768M`, `caddy: 128M`, `1 MiB` JSON body cap. Must benchmark on Linux cgroup v2 + PSI.
- **Unified VPS Storage & Quota:** Standalone `infra/compose/docker-compose.vps.yml` stores all persistent state under `${VPS_STORAGE_ROOT:-/srv/vibe-music}` (`data/`, `backups/`, `music/imports/`, `gonic/{data,cache}/`, `caddy/{data,config}/`, `secrets/`). Bootstrapped via `scripts/init-vps-storage.sh`. Admin-editable `storage_settings` table defaults to `10 GiB` (`10737418240` bytes) and `64 MiB` max upload, expandable anytime via `GET/PUT /api/v1/admin/storage` and enforced (HTTP `507`) on uploads and YouTube imports.
- **CI/CD & GHCR:** `.github/workflows/ci.yml` runs `backend` (incl. `golangci-lint v2.16.0`, `govulncheck`, `-race`), `web` (Node 26.15.1, `pnpm 10.34.10`, Vitest with `localStorage` stub polyfill in `setup.ts`), `e2e` (Playwright), and `infra` (5 Compose validations + multi-arch `linux/amd64,linux/arm64` build & push to `ghcr.io/tranducanh3103/vibe-music`).

## Frontend Architecture & Local QA Tooling
- **ESLint isolation (`apps/web/eslint.config.js`):** `src/components/**`, `src/lib/**`, and `src/design-system/**` cannot import `features/*` or `app/*` (keep `ToastContext`, `HorizontalShelf`, `EqualizerBars`, `audioEq`, `ambientTint` isolated there).
- **Tailwind v4 unlayered CSS precedence:** Unlayered custom rules in `apps/web/src/design-system/tokens.css` (e.g. `.form-input`) override `@layer utilities` unless `!important` or standard utilities are used.
- **Liquid Glass & PWA rules (`ADR-0002`, `ARCH-016`):** Cap `backdrop-filter` blur layers (`1` desktop, `3` mobile idle); suppress background `popover="manual"` toasts while a modal `dialog[open]` is open; Service Worker never caches `/api/*`, audio streams, cover art API responses, or HTTP `206`.
- **Client audio constraints:** Keep standby preloader to a single next track and commit seek on slider release so playback respects `StreamMaxPerUser: 4` and `seekLimiter: 15 req/s burst 60`.
- **Mobile PWA / 4G preloader & EN/VI layout:** Auto / Saver (`96 kbps` MP3 via `quality=saver`) / Original streaming modes; mobile decoded PCM cap `48 MiB` (`12 MiB` encoded). Constrained playback preloads 1 next track (60s lead gated on >=10s active buffer) and preserves `preparedNext` across transient `waiting`/seek events (clearing only in `scheduleRetry()`). Mobile action rows use single-row `.mobile-control-row` (`nowrap`, hidden scrollbar, `overflow-x: auto`); `/settings` renders `.language-select select` (`en`/`vi`), whereas `/login` uses compact toggle buttons.
- **Local Docker Compose runtime:** Uses Kiri Docker (`C:\Users\trand\AppData\Local\Kiri\bin\kiri.exe compose -p compose`) with `MYPOP_IMAGE=compose-backend` and local SMTP overlay `.agent-state/docker-compose.auth.local.yml` (reference path only, zero secrets).
- **Local verification & QA scripts:** `scripts/verify.ps1` (Go/Web/Compose gate), `scripts/seed-demo.py` (idempotent demo audio/cover generator into gitignored `infra/compose/music/`), `scripts/ui-qa-playwright.py` (multi-viewport QA writing gitignored `.playwright-artifacts/`), and `.unslop-anything/chart.md` + `.unslop-anything/visits/` (design governance with 2 Keep exceptions: `BrandMark.tsx`, `tokens.css`).

## Continuity & Ownership (`ADR-0009`)
- Root Markdown files (exact 4): `AGENTS.md`, `README.md`, `ARCHITECTURE.md`, `SECURITY.md`.
- Canonical continuity: `docs/handoff.md`, `docs/memory.md`, `docs/decisions.md`, `docs/sessions/`, `docs/adr/`, `docs/runbooks/`. Temporary scratchpad: `.agent-state/` (gitignored). No top-level `handoff/` folder.
- Single-writer ownership: Claude Code (`ARCHITECTURE.md`, `docs/adr/`, `docs/decisions.md`); Codex (`backend/`, `apps/web/src/`); Antigravity (`infra/`, `scripts/`, `.github/`, `tests/e2e/`, `docs/handoff.md`).
