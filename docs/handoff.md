# Handoff — Vibe Music (MyPop-music)

- **Last Updated**: 2026-12-28 22:13+07:00
- **Session ID**: `2026-12-28-799fb191`
- **Status**: `COMPLETED`

## 1. Thông tin dự án (Project Identity)
- **Project**: Vibe Music (repo `MyPop-music`)
- **Workspace Root**: `f:\Build\MyPop-music`
- **Layout**: Single repo (Go backend + SolidJS/Vite SPA under `apps/web/`)
- **Repositories**: `https://github.com/TranDucAnh3103/vibe-music.git` (`main`, HEAD `3a0a794`)
- **Environment**: Windows 11 local dev + Docker Compose (`http://localhost:8080`); parallel workspace `f:\Build\MemoStack` is out of scope.

## 2. Mục tiêu hiện tại (Current Objective)
- Hoàn thiện cấu hình VPS Docker thống nhất dưới một thư mục root (`VPS_STORAGE_ROOT=/srv/vibe-music`), chính sách quota lưu trữ mặc định 10 GB chỉnh/tăng trực tiếp trong Admin Settings (có enforce 507 khi đầy), sửa toàn bộ lỗi CI/CD (`golangci-lint`, Vitest Node 26, E2E) và thiết lập tự động build/push multi-arch Docker image lên GHCR (`ghcr.io/tranducanh3103/vibe-music`).

## 3. Công việc đã hoàn thành (Completed)
### T-001–T-020 — Phase 0–3 BaseCore, Brand SVGs & Full Music Streaming Product
- **Status**: `COMPLETED`
- **Evidence**: `VERIFIED` — committed & pushed at `53f8f1e` and `3a0a794`.
- **Scope**: `backend/`, `apps/web/src/`, `infra/`, `.github/`, `tests/e2e/`.
- **Result**: Full Go BFF + SQLite (`00001`–`00003`) + Gonic Subsonic v1.16.1 adapter + Auth/RBAC/CSRF + library/search/favorites/playlists/history APIs and SPA.

### T-021 — Spotify Liquid Glass Rebuild & Demo Seed
- **Status**: `COMPLETED`
- **Evidence**: `VERIFIED` — `scripts/verify.ps1`, `unslop-anything`, `scripts/seed-demo.py`, Playwright `.playwright-artifacts/final/`.
- **Scope**: 3-pane `100dvh` bento shell, OKLCH Liquid Glass (`ADR-0002`), GPU motion (`A1`–`A3`), demo seed (6 albums, 5 artists, 18 MP3s).
- **Result**: Rebuilt Home/Library/Album/Artist/Search/Favorites/Playlists with scroll-snap shelves and Playwright QA.

### T-022 — Spotify UX v2 Power Features & Pro Audio Engine
- **Status**: `COMPLETED`
- **Evidence**: `VERIFIED` — `scripts/verify.ps1`, Playwright `.playwright-artifacts/ux-final/`.
- **Scope**: `playerContext.tsx`, `audioEq.ts`, `ambientTint.ts`, `NowPlayingSheet`, `NowPlayingSidebar`, `TrackContextMenu`, `CommandPalette`, `ShortcutsDialog`, `ToastContext`.
- **Result**: Preloader, buffered scrub, auto-retry, Fisher-Yates shuffle, persistence, Sleep Timer, Speed, 3-band EQ, swipe gestures, `Ctrl+K`, drag-and-drop reorder.

### T-025 — Mobile UX v3, 2-Stage Scroll Chrome & Music Import Engine (Files/Folder/YouTube MP3)
- **Status**: `COMPLETED`
- **Evidence**: `VERIFIED` — `scripts/verify.ps1` 10/10 PASS (10/10 Go pkgs, 9/9 Vitest 31/31), `unslop-anything` 58 files 0 unapproved violations, live Docker Alpine 3.21 (`uid=65532`, `yt-dlp 2025.03.31`, `ffmpeg 6.1.2`), Playwright `.playwright-artifacts/ux-v3-final/` exit 0 (11/11 probes).
- **Scope**: `backend/migrations/00004_import_jobs.sql`, `backend/internal/ports/importer.go`, `backend/internal/platform/{sqlite/import_store*,importer/*,httpx/import_handlers.go,httpx/middleware.go}`, `backend/internal/config/config.go`, `backend/internal/app/app.go`, `infra/{docker/backend.Dockerfile,compose/docker-compose.yml}`, `apps/web/src/{lib/scrollChrome.ts,lib/audioEq.ts,components/{Button,ThemeToggle,Icons,CoverCollage,AudioVisualizer}.tsx,design-system/tokens.css,app/{App,Layout,HomePage}.tsx,features/{import/*,player/*,library/{TrackContextMenu,SearchPage,CommandPalette,LibraryPage}.tsx,playlists/PlaylistDetailPage.tsx},test/{scroll-chrome.test.ts,import-page.test.tsx}}`, `scripts/ui-qa-playwright.py`, `.unslop-anything/visits/2026-12-28-spotify-ux-v3-import-mobile.md`.
- **Result**: Uniform 36px mobile header buttons, non-overlapping Quick Picks play buttons, mobile Edit order toggle, 2-stage progressive scroll hide (swipe 1 hides nav, swipe 2 hides header + shows bottom-right accent Scroll-to-Top FAB), full file/folder drag-and-drop + YouTube single/playlist/multi-URL MP3 queue with auto Gonic scan, 2×2 playlist collage, spectrum visualizer, crossfade (`0/2/4/6s`), Track Radio, Recent Searches, and Daily Mix.

### T-026 — Unified VPS Root Storage, 10 GB Quota Policy & Automated GHCR CI/CD
- **Status**: `COMPLETED`
- **Evidence**: `VERIFIED` — `go vet`, 11/11 Go pkgs, `CGO_ENABLED=0 go build`, `golangci-lint:v2.16.0` (0 issues via Docker), `tsc --noEmit`, `eslint .`, 10/10 Vitest suites (32/32), `vite build` (300.75 kB JS / 68.50 kB CSS), 5× `docker compose config`.
- **Scope**: `backend/migrations/00005_storage_settings.sql`, `backend/internal/ports/{storage.go,importer.go}`, `backend/internal/platform/{storage/*,sqlite/storage_store*,importer/*,httpx/storage_handlers.go,httpx/import_handlers.go}`, `backend/internal/config/config.go`, `backend/internal/app/{app,app_test}.go`, `backend/` lint cleanup (`errcheck`, `bodyclose`, `sqlclosecheck`, `noctx`, `ineffassign`, `staticcheck`), `apps/web/src/features/{settings/*,import/*}`, `apps/web/src/test/{setup.ts,admin-storage.test.tsx,music.test.tsx}`, `infra/{docker/backend.Dockerfile,compose/docker-compose.yml,compose/docker-compose.vps.yml}`, `scripts/{init-vps-storage.sh,verify.ps1}`, `.env.example`, `.github/workflows/ci.yml`, `tests/e2e/smoke.spec.ts`.
- **Result**: Default 10 GiB shared quota enforced on uploads/YouTube imports (HTTP 507), editable/expandable live in Admin Settings with derived VPS paths & copyable `.env`, standalone VPS Compose pulling GHCR image, and CI/CD publishing multi-arch images to `ghcr.io/tranducanh3103/vibe-music`.

### T-023 — Commit, Push & Verify Live GHCR CI/CD
- **Status**: `COMPLETED`
- **Evidence**: `VERIFIED` — GitHub Actions run `52321549388` (`https://github.com/TranDucAnh3103/vibe-music/actions/runs/52321549388`) on commit `3967585`: **4/4 jobs `success`** (`Backend (Go 1.27.5)` 28s, `Frontend (Node 26.15.1 / pnpm 10.34.10)` 34s, `Playwright Smoke E2E` 5m3s, `Docker Compose & GHCR Image` 2m3s). Multi-arch image published: `ghcr.io/tranducanh3103/vibe-music:latest` & `ghcr.io/tranducanh3103/vibe-music:sha-3967585` (digest `sha256:66538b5409cb57c497b97c0ea82be28654103c454a5a18bf893ac220c5fe9b20`).

## 4. Đang làm dở (In Progress)
Không có.

## 5. Chờ thực hiện / Chờ xác minh (Pending)

### T-024 — Target Server Production Deployment
- **Status**: `PENDING`
- **Goal**: Triển khai Vibe Music lên máy chủ đích với hardening đầy đủ và benchmark RAM thực tế.
- **Scope**: Target host Linux (Docker Compose, reverse proxy, Gonic service account, backups, `bootstrap-admin`).
- **Next action**: Kiểm tra `uname -m`, local disk, cấu hình reverse proxy, xoay tài khoản Gonic, chạy `bootstrap-admin`, benchmark cgroup v2 + PSI.
- **Acceptance criteria**: Container chạy với `read_only: true`, `cap_drop: [ALL]`, non-root UID `65532:65532`, backup subcommand verified, RAM trong ngân sách 3.5 GB.
- **Evidence**: `NOT_VERIFIED` — chưa triển khai máy chủ đích.

## 6. Trở ngại (Blockers)
Không có.

## 7. File đã thay đổi (Changed Files)
- Backend & Infra (uncommitted): `backend/migrations/00004_import_jobs.sql`, `backend/internal/ports/importer.go`, `backend/internal/platform/{sqlite/import_store*,importer/*,httpx/import_handlers.go,httpx/middleware.go,httpx/httpx_test.go}`, `backend/internal/config/config.go`, `backend/internal/app/{app,app_test}.go`, `infra/docker/backend.Dockerfile`, `infra/compose/docker-compose.yml`.
- Frontend & QA (uncommitted): `apps/web/src/**`, `tests/e2e/smoke.spec.ts`, `.gitignore`, `.unslop-anything/{chart.md,visits/*}`, `scripts/{seed-demo.py,ui-qa-playwright.py}`, `docs/{handoff.md,memory.md,sessions/2026-12-28-799fb191.md}`.

## 8. Trạng thái Git & Môi trường (Git & Environment)
| Repo | Branch | HEAD | Sync / Tag | Working Tree |
| :--- | :--- | :--- | :--- | :--- |
| `.` | `main` | `3967585` | `origin/main` | `clean` (CI run `52321549388` 4/4 PASS, GHCR image published) |

- **Discrepancies**: Uncommitted local changes are verified work awaiting explicit approval (`T-023`).
- **Runtime / Services**: Live Docker Compose at `http://localhost:8080` (`mypop-backend` healthy, `alpine:3.21`, `uid=65532`, `yt-dlp 2025.03.31`, `ffmpeg 6.1.2`, `read_only: true`, `cap_drop: [ALL]`, `/music:rw` backend / `:ro` Gonic). Always pass `--env-file f:\Build\MyPop-music\.env` when invoking `docker compose`.

## 9. Bằng chứng xác minh (Verification)
- `VERIFIED`: `scripts/verify.ps1` — 10/10 runnable checks PASS (`go vet`, 10/10 Go pkgs, `CGO_ENABLED=0 go build`, `tsc --noEmit`, `eslint .`, 9/9 Vitest suites / 31 tests, `vite build` 290.06 kB JS / 67.96 kB CSS / PWA 359.85 KiB, 3× `docker compose config`).
- `VERIFIED`: `unslop-anything/scripts/detect.js` (`apps/web/src`, 58 files) — 0 unapproved violations (only 2 documented `chart.md` Keep exceptions).
- `VERIFIED`: Playwright `.playwright-artifacts/ux-v3-final/` — exit 0, 11/11 probes, `page_errors=0`, `failed_requests=0`, `overflows=0`, `broken_images=0`, uniform `[36,36,36,36,36]` mobile header buttons, 2-stage scroll chrome + Scroll-to-Top FAB verified visually and programmatically, live MP3 upload verified (and QA temp file cleaned).
- `REPORTED`: None.
- `NOT_VERIFIED`: `golangci-lint`, `govulncheck`, `CGO_ENABLED=1 go test -race` (CI Linux only); live YouTube network download test (unit-tested with mock runner; `yt-dlp` binary verified present in container); target host cgroup v2 RAM/PSI benchmark.

## 10. Hành động tiếp theo (Next Actions)
1. Chờ người dùng kiểm tra `http://localhost:8080` (đặc biệt trên mobile + trang `/import`) và phê duyệt commit/push (`T-023`) hoặc yêu cầu tiếp theo (`T-024`).
2. Không tự ý sửa `AGENTS.md`, `docs/decisions.md`, `docs/adr/*`, hay `f:\Build\MemoStack`.

## 11. Hướng dẫn tiếp tục (Resume Instructions)
- Tuân thủ Once-Per-Session Bootstrap & Lazy Loading trong `AGENTS.md`.
- Khi chạy lại Docker Compose local, luôn kèm `--env-file f:\Build\MyPop-music\.env`.

## 12. Phiên gần đây (Recent Sessions)
- `2026-12-28-799fb191.md` — 2026-12-28 — Phase 2–3, Spotify × Liquid Glass, UX v2, Mobile UX v3, 2-stage scroll chrome & Music Import Engine.
- `2026-12-28-phase1-closure.md` — 2026-12-28 — Phase 1 architecture adjudication closure.
