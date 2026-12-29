# Handoff — Vibe Music (MyPop-music)

- **Last Updated**: 2026-12-29 09:18+07:00
- **Session ID**: `2026-12-29-8aad20f6`
- **Status**: `COMPLETED`

## 1. Thông tin dự án (Project Identity)

- Vibe Music at `F:\Build\MyPop-music`, Go BFF + SQLite + Gonic, SolidJS/Vite PWA under `apps/web/`.
- Windows/PowerShell local development. Kiri Docker Compose serves `http://localhost:8080`. Preserve existing worktree changes and avoid concurrent writes. `F:\Build\MemoStack` is out of scope.

## 2. Mục tiêu hiện tại (Current Objective)

- Ready for user local QA at `http://localhost:8080` (mobile PWA 4G saver, EN/VI layout, P0–P3 features) and user decision on committing/pushing uncommitted working tree changes. `T-024` production deployment remains deferred until explicitly authorized.

## 3. Công việc đã hoàn thành (Completed)

- **`T-001`–`T-023`, `T-025`–`T-026` (committed & green CI):** Base streaming product, brand kit, Liquid Glass UI, import engine, unified VPS Compose (`infra/compose/docker-compose.vps.yml`), bootstrap script (`scripts/init-vps-storage.sh`), SQLite `00005_storage_settings.sql` (`10 GiB` default quota, HTTP `507`), and automated multi-arch GHCR CI/CD. Run `52321549388` (4/4 jobs `SUCCESS`) on `3967585` published `ghcr.io/tranducanh3103/vibe-music:latest` / `sha-3967585` (`sha256:66538b5409cb57c497b97c0ea82be28654103c454a5a18bf893ac220c5fe9b20`).
- **Codex P0–P3 local features (uncommitted worktree):** Accent-insensitive EN/VI search, retained filters/scroll, reconnect/resume, 50-item import queue, saved collections, playlist bulk edit/undo/M3U, listening history/Daily Mix/autoplay, lyrics/resume, offline albums/playlists, family playlist permissions, Gonic library ACL, remote playback/handoff, spoken content, OTP/reset via local SMTP, migrations through `00012`, and desktop gapless playback.
- **`T-027` — Mobile PWA gapless, weak-4G data saver & EN/VI single-row controls (`VERIFIED` locally):**
  - Fixed `apps/web/src/features/player/playerContext.tsx:418` (`updateDataSaver(false)` → `updateStreamingPreference('auto')` in unauthenticated reset).
  - Fixed `apps/web/src/features/player/playerContext.tsx:546,580`: moved `clearPreloader()` for compact/saver playback from transient `watchBuffer()` into `scheduleRetry()` so transient `waiting`/seek events preserve buffered `two?quality=saver` (`warmup.canWarm()` still gates new downloads while `isBuffering()` is true).
  - Updated gitignored `.agent-state/mobile-pwa-4g-qa.py` (`Accept-Ranges: bytes`/HTTP `206`, `.language-select select`, `/search?q=test`, single `bytes=0-` initial fetch check with `MEDIA COUNT: 2`, `<= 44px` single-line check allowing `52x52px` primary `Play all`).
  - Rebuilt local Kiri Docker (`mypop-backend` `Healthy`, serving `index-CQrkbfCz.js`) and passed all 5 Playwright QA suites (emulated PWA/3G, EN/VI at `320–440px`, WAV/MP3/fallback gapless, unauthenticated `/login`).

## 4. Đang làm dở (In Progress)

Không có.

## 5. Chờ thực hiện / Chờ xác minh (Pending)

### T-024 — Target Server Production Deployment

- **Status**: `PENDING`
- **Goal**: Deploy to the target Linux host with hardening, backups and actual cgroup v2 RAM/PSI measurement.
- **Scope**: Linux Docker Compose (`infra/compose/docker-compose.vps.yml`), reverse proxy, Gonic service account, SQLite backups and bootstrap.
- **Current result**: Standalone VPS Compose, bootstrap script and multi-arch GHCR image are ready; no deployment executed yet.
- **Next action**: Wait for explicit production authorization before acting.
- **Acceptance criteria**: `read_only: true`, `cap_drop: [ALL]`, UID `65532:65532`, verified backup, <= 3.5 GB RAM.
- **Evidence**: `NOT_VERIFIED` — no deployment to target.

## 6. Trở ngại (Blockers)

- Không có blocker kỹ thuật cục bộ.
- Chưa xác minh trên thiết bị thật (`NOT_VERIFIED`): iOS Safari / Android Chrome PWA vật lý, mạng 4G nhà mạng thực tế, phần cứng Cast và máy chủ Linux đích (`T-024`). Native fallback vẫn có thể có khoảng lặng ngắn trên thiết bị thật.

## 7. File đã thay đổi (Changed Files)

- T-027 fixes: `apps/web/src/features/player/playerContext.tsx` (lines 418, 546, 580); gitignored scratch `.agent-state/mobile-pwa-4g-qa.py`.
- Continuity: `docs/handoff.md`, `docs/memory.md`, `docs/sessions/2026-12-29-8aad20f6.md`.
- Codex P0–P3 uncommitted work across `apps/web/`, `backend/` (incl. migrations through `00012`), and `docs/product-roadmap.md` (146 total uncommitted entries — preserve unrelated edits).

## 8. Trạng thái Git & Môi trường (Git & Environment)

| Repo | Branch | HEAD | Sync / Tag | Working Tree |
| :--- | :--- | :--- | :--- | :--- |
| `.` | `main` | `ec0fcef` | `origin/main` | dirty (146 changes: P0–P3 + T-027, uncommitted) |

- Running `mypop-backend` container is `Healthy` on `http://localhost:8080` (`/healthz` -> `200 {"status":"ok"}`), serving bundle `index-CQrkbfCz.js`; `mypop-gonic` is `Up` on `media_internal`.
- Local Compose uses Kiri Docker with existing SMTP override `.agent-state/docker-compose.auth.local.yml` (path reference only, zero secrets). No Git writes, production deployment or volume resets performed.

## 9. Bằng chứng xác minh (Verification)

- `PASS` `apps/web`: `pnpm run typecheck`, `pnpm run lint`, `pnpm run test` (`14/14` files, `48/48` tests), `pnpm run build` (`index-CQrkbfCz.js`, `480.84 kB` JS / `85.09 kB` CSS / PWA `709.59 KiB`).
- `PASS` Docker: Kiri Compose rebuild `mypop-backend` `Healthy`, `/healthz` `200 {"status":"ok"}`.
- `PASS` Playwright QA vs `http://localhost:8080`: `mobile-pwa-4g-qa.py` (emulated standalone PWA/3G, `MEDIA COUNT: 2`, single `bytes=0-` for `two?quality=saver`, tail `bytes=557056-`, persisted `original` override, EN/VI single-row checks at `320/360/390/440px`), `gapless-qa.py` (`[0, 0]` silent samples), `gapless-mp3-qa.py`, `gapless-fallback-qa.py`, unauthenticated `/login`.
- `NOT_VERIFIED`: Physical iOS/Android PWA, real carrier 4G, Cast hardware, target Linux VPS (`T-024`).

## 10. Hành động tiếp theo (Next Actions)

1. Await user testing feedback on `http://localhost:8080` (desktop/mobile PWA, 4G saver, EN↔VI, P0–P3).
2. Only after explicit user approval, review and commit/push the uncommitted P0–P3 + `T-027` changes (exclude `.agent-state/` and `.env`) and monitor CI/GHCR.
3. Keep `T-024` (Linux VPS deployment + cgroup v2/PSI benchmark) pending until explicitly authorized.

## 11. Hướng dẫn tiếp tục (Resume Instructions)

- Bootstrap once in a new scope using `AGENTS.md`. Reconcile live Git, preserve working changes, and keep tool outputs secret-free.
- Local backend rebuild (PowerShell 5.1): prepend `C:\Users\trand\AppData\Local\Kiri\bin` to `PATH`, set `$ErrorActionPreference = "Continue"` and `$env:MYPOP_IMAGE = "compose-backend"`, then run `kiri.exe compose -p compose --env-file F:/Build/MyPop-music/.env -f infra/compose/docker-compose.yml -f infra/compose/docker-compose.dev.yml -f .agent-state/docker-compose.auth.local.yml up -d --build --no-deps --pull never --wait --wait-timeout 90 backend`.
- Respect single-writer paths and SQLite/Gonic guardrails in `AGENTS.md`. No stage, commit, push, production deploy or destructive ops without explicit approval.

## 12. Phiên gần đây (Recent Sessions)

- `2026-12-29-8aad20f6.md` — T-026 VPS/GHCR CI green (`52321549388`) and T-027 completion & Playwright/Docker QA.
- `2026-12-29-01a2bd2e.md` — Codex P1–P3, desktop gapless, partial mobile PWA increment.
- `2026-12-28-799fb191.md` — Phase 2–3, UX v2/v3 and import engine.
- `2026-12-28-phase1-closure.md` — Phase 1 architecture closure.
