# Project Handoff — Vibe Music (formerly MyPop-music)

- **Last Updated:** `2026-12-28`
- **Canonical Path:** `F:\Build\MyPop-music\docs\handoff.md` (`DECISION-003` Option A)
- **Git Baseline (committed & pushed):** `53f8f1e` on `https://github.com/TranDucAnh3103/vibe-music.git` (`main`) — Phase 2 BaseCore Foundation.
- **Current Status:** **`FULL PRODUCT COMPLETE & VERIFIED` (Uncommitted working tree)** — Brand SVG reconstruction + Auth & Session Core + Full Music Streaming Product (Catalog/Cover Art/Search facade, Favorites, Playlists CRUD & Reorder, Play History, Account Self-Service & Family Admin Console, Persistent HTML5 Audio Player & Queue, Responsive Desktop/Mobile PWA Shell).

---

## Completed

- **Phase 0–2 (`T-001`–`T-013`):** `COMPLETED` (`VERIFIED`, committed at `53f8f1e`).
- **Phase 3 (`T-014`–`T-016`):** `COMPLETED` (`VERIFIED`). Brand SVGs, `00002_auth_users_sessions.sql`, `identity.Service`, `AuthStore`, two-layer CSRF, `bootstrap-admin` CLI, stream AuthN guard, Login UI.
- **Full-Product Music Features (`T-017`–`T-020`):** `COMPLETED` (`VERIFIED`).
  - **Backend Domain & SQLite (`00003_music_user_features.sql`):** Extended `internal/ports/{media.go, music.go}` (stdlib-only); created `favorites`, `playlists`, `playlist_tracks`, `play_history` (auto-trimmed to 500 rows/user); extended `identity/{types.go, service.go}` with `ChangePassword`, `ListUserSessions`, `RevokeOwnSession`, `ListUsers`, `CreateUser`, `SetUserDisabled` (blocks self-disable & last-admin disable), `AdminResetPassword`; implemented `sqlite.MusicStore` with strict `user_id` ownership (zero IDOR).
  - **Gonic Subsonic v1.16.1 Adapter (`internal/platform/gonic/catalog.go`):** `GetArtists`, `GetArtist`, `GetAlbumList`, `GetAlbum`, `GetTrack`, `Search`, `GetCoverArt` (`image/*` validated, `<= 4 MiB`, `private, no-store`), `StartScan`, `GetScanStatus`, all via `doSanitized` (zero `u`/`t`/`s`/`p` leaks) with `flexString` ID decoding.
  - **HTTP Handlers & Composition Root (`internal/platform/httpx/`, `internal/app/app.go`):** Added `RequireAdmin()`, `AccountHandlers`, `LibraryHandlers`, `MusicHandlers`, wired all `/api/v1/{auth,library,favorites,playlists,history,admin}/*` routes with exact rate-limit, AuthN, RBAC, and Step 10 CSRF middleware chains.
  - **Frontend Primitives & Persistent Player (`apps/web/src/`):** Added `CoverArt.tsx`, `ModalDialog.tsx` (native `<dialog>`), `RangeSlider.tsx` (native `<input type="range">`), `lib/format.ts`, `lib/http.ts` `apiJson`, `MusicDataProvider`, `PlayerProvider` (HTML5 `<audio>` above Router, HTTP `206` seek, queue CRUD/reorder, shuffle, repeat, volume/mute, Media Session API, guarded shortcuts, auto history, reset on logout), `PlayerBar.tsx`, and `QueuePage.tsx`.
  - **Complete Pages & Operate-Mode Shell:** `HomePage` (`Listen Now`), `LibraryPage` (Albums/Artists + sort chips), `AlbumDetailPage`, `ArtistDetailPage`, `SearchPage` (semantic `<search>` + IME-safe Enter), `FavoritesPage`, `PlaylistsPage`, `PlaylistDetailPage` (create/edit/delete/reorder), `SettingsPage` (Appearance, Change Password, Active Sessions, Admin Family Users & Library Scan), responsive `Layout.tsx` (desktop sidebar + mobile bottom nav + fixed double-mount auth gate across all routes).
  - **Hardening & QA Fixes Found Live:** Fixed `Layout.tsx` premature child mount during `auth.status() === 'loading'`; moved inline theme bootstrap script from `index.html` into `public/theme-init.js` to eliminate `script-src 'self'` CSP console error (with `/* global localStorage, document */` for ESLint); fixed pluralization in `HomePage` & `AlbumDetailPage` and `welcome-back` anti-slop copy.
  - **Tests & E2E:** Added `music_store_test.go`, `catalog_test.go`, `TestFullProductRoutesRBACIDORAndCatalog`, `music.test.tsx`, jsdom shims in `setup.ts`, and expanded `tests/e2e/smoke.spec.ts`.

## Verification Evidence (`2026-12-28`)

| Check | Result | Notes |
| :--- | :---: | :--- |
| `scripts/verify.ps1` (Go `vet`/`test`/`build`, Web `typecheck`/`test`/`build`, 3× `docker compose config`) | **`PASS`** | 9/9 Go pkgs, 6/6 web suites (21/21 tests), 3× Compose config |
| `apps/web` `pnpm run lint` (`eslint .`) | **`PASS`** | Re-run green after `public/theme-init.js` globals comment |
| `unslop-anything/scripts/detect.js` | **`PASS`** (w/ Brand Keep) | 42 files scanned, 0 UI violations (2 brand logo gradient lines documented in `.unslop-anything/chart.md`) |
| Hardened Docker + real `sentriz/gonic:v0.23.0` + MP3 E2E | **`PASS`** | 37/37 assertions: scan, artists/albums/search, HTTP `206` Range (`512` bytes, `X-Accel-Buffering: no`, `no-store`), CSRF, favorites, history, playlists CRUD/reorder, RBAC `403`, IDOR `404`, password change, sessions (zero `token_hash`), logout, UID `65532` `VACUUM INTO` backup (`16 ms`, SHA-256) |
| Live Chromium Playwright visual QA | **`PASS`** | 5/5 viewport/theme combos (`375x812`, `768x1024`, `1280x800` dark/light, `1920x1080`), 0 overflow, 0 CSP errors; inspected screenshots |
| `golangci-lint`, `govulncheck`, `CGO_ENABLED=1 go test -race` | **`CI`** | Not installed locally on Windows; configured in `.github/workflows/ci.yml` |

## Pending

- **Git Commit & Push:** Working tree has verified Phase 3 + full-product feature changes awaiting explicit user approval before committing/pushing.
- **Target Host Production Deployment:** Provision target server (`uname -m`, local disk, reverse proxy, Gonic `admin:admin` rotation & dedicated non-admin service account, `bootstrap-admin`).
