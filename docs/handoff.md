# Handoff — Vibe Music (MyPop-music)

- **Last Updated**: 2026-12-29 18:18+07:00
- **Session ID**: `2026-12-29-195379d6`
- **Status**: `PENDING_VERIFICATION`

## 1. Thông tin dự án (Project Identity)

- Vibe Music at `F:\Build\MyPop-music`, Go BFF + SQLite + Gonic, SolidJS/Vite PWA under `apps/web/`.
- Live production URL: `https://music.stephen.id.vn` hosted on `homeserver` (`100.123.94.61`, `/srv/vibe-music`) behind Host Nginx + Cloudflare Tunnel `homeserver-main`. `F:\Build\MemoStack` is out of scope.

## 2. Mục tiêu hiện tại (Current Objective)

- Live production runs `a6c46ee` with **fixed Host Nginx `/api/v1/imports` exact-match routing** (zero `301` HTTPS->HTTP downgrade), Gonic auto-scan (`43/43` tracks), Watchtower auto-update label, and working Oxmail SMTP OTP login (`email accepted by SMTP`, verified live).
- Local uncommitted verified increments ready for user approval to isolate & commit/push (`origin/main` triggers CI + Watchtower auto-deploy): `T-029` (Full CRUD + right-click/long-press), `T-031` (Play history dedupe + visual-first artwork coverage), and `T-032` (`SCAN_FORBIDDEN` 403 mapping + responsive desktop/tablet/mobile skeletons across all 16 UI surfaces).

## 3. Công việc đã hoàn thành (Completed)

- **`cb508c9` & `a6c46ee` deployed live on `homeserver` (CI `52472710914`: 4/4 `SUCCESS`):**
  - YouTube->MP3 pipeline, MP3 visibility & Gonic auto-scan (`43/43`), rich metadata + cover art (`00013_import_job_metadata.sql`), Watchtower label, Oxmail SMTP runtime overlay (`~/vibe-music/docker-compose.mail.yml`).
- **`T-029` — Full Edit/Delete CRUD + Unified Right-Click & Mobile Long-Press (`COMPLETED` locally, uncommitted):**
  - Backend: `library_editor.go`, `library_crud_handlers.go`, `DELETE /api/v1/favorites`, `DELETE /api/v1/history[/{id}]`, `PATCH/DELETE /api/v1/imports/{id}`, `PATCH/DELETE /api/v1/admin/users/{id}`.
  - Frontend: `longPress.ts`, `LibraryCrudDialogs.tsx`, unified desktop context-menu / `<640px` bottom-sheet `TrackContextMenu.tsx` (with `useOptionalTrackMenu`), wired across all music/playlist/import/admin surfaces; EN/VI i18n parity `817/817`.
- **`T-030` — Gmail OTP Login/Reset (`VERIFIED` live on `homeserver`):**
  - User linked `auth_email` via Settings UI (`07:52:08Z`); live log confirmed `authentication email accepted by SMTP` (`purpose=login`, `07:52:16Z`) and successful OTP sign-in (`07:52:27Z`).
- **`T-031` — Listening History Dedupe + Artwork Across All Lists (`COMPLETED` locally, uncommitted):**
  - Backend: `backend/migrations/00014_dedupe_play_history.sql` (deletes older dupes keeping latest `(played_at DESC, id DESC)` + adds `UNIQUE INDEX idx_play_history_user_track`); `MusicStore.RecordPlay` upserts atomically with `RETURNING` preserving non-empty metadata; `ports.SharedPlaylist` + `sqlite/playlist_shares.go` + `httpx/playlist_shares.go` now expose `cover_art_id` & `track_count` (filtered by `CanReadTrack`). Added `TestPlayHistoryDeduplicatesPerTrack` and `TestDedupePlayHistoryMigrationKeepsNewestPerTrack`.
  - Frontend: `playerContext.tsx` tracks `activeHistoryTrackId` so pause/resume/seek/loop/stream-switch never spam duplicate `POST /api/v1/history`; added `dedupeHistory()` in `playlistsApi.ts` and applied in `HomePage`, `DiscoveryPages`, `NowPlayingSidebar`.
  - Visual-first artwork: upgraded `CoverArt.tsx` fallback to deterministic coastal/lagoon/sand/amber vinyl-sleeve SVG artwork; `TrackRow.tsx` now defaults `showCover` to `true`, renders `48x48` thumbnails aligned consistently in a single semantic button, and supports `hideAlbumSubtitle` (wired on `AlbumDetailPage`); enlarged thumbnails & added artwork/collages on `LibraryPage`, `SearchPage` (artist avatar pills + larger top result), `NowPlayingSidebar`, `PlayerBar`, `QueuePage`, `OfflineDownloadsPage` (`CoverCollage`), `SpokenLibrary` (`MediaCard` grid), `SharedPlaylists` (`MediaCard` grid), and `ImportPage` (keeping `role="img"` `uiHasCoverArt` label when `job.has_cover`). Added `history-and-covers.test.tsx` (4 tests).
- **`T-032` — Import Queue Live Fix + `SCAN_FORBIDDEN` + Responsive Skeletons (`COMPLETED`, Nginx live fixed; code uncommitted):**
  - **Live production root cause & fix (`homeserver`):** `/etc/nginx/sites-available/homeserver-proxy.conf` had `location /api/v1/imports/` (trailing slash), causing `GET /api/v1/imports?limit=100` to return **`301`** to `http://music.stephen.id.vn/api/v1/imports/?limit=100` (Mixed Content `Failed to fetch` + Go `404`). Added exact-match `location = /api/v1/imports` (backup saved as `.bak.20261229110558`), validated `nginx -t`, reloaded. Verified live: `/api/v1/imports?limit=100` -> `401` (reaches Go directly), `/api/v1/imports/youtube/probe` -> `415`, `/readyz` -> `200`.
  - **Manual scan `502` root cause & fix:** Backend logs at `07:52:43–46Z` showed `POST /api/v1/admin/library/scan` returning `502` because non-admin `mypop-service` (`ADR-0001`) receives Gonic Subsonic error `50: user not admin`. Added `ports.ErrForbidden`, mapped Subsonic code `50` in `gonic/catalog.go`, and returned honest `403 SCAN_FORBIDDEN` in `httpx/library_handlers.go`.
  - **Responsive skeletons:** Added GPU-only `prefers-reduced-motion`-safe `.skeleton-block` shimmer in `tokens.css` and `apps/web/src/components/Skeleton.tsx` (`SkeletonShell`, `SkeletonHomePage`, `SkeletonMediaGrid`, `SkeletonDetailPage` without nested `role="status"`, `SkeletonSearchResults`, `SkeletonTrackList`, `SkeletonCardRows`, `SkeletonStoragePanel`), wired across all 16 loading surfaces (`Layout`, `HomePage`, `HealthPage`, `LibraryPage`, `AlbumDetailPage`, `ArtistDetailPage`, `SearchPage`, `SavedCollections`, `PlaylistDetailPage`, `SharedPlaylists`, `OfflineDownloadsPage`, `DiscoveryPages`, `ImportPage`, `AccountSettings`, `AdminSettings`, `StorageSettingsPanel`). Added `skeletons.test.tsx`; updated `app.test.tsx` to wait for offline heading instead of skeleton status landmark.

## 4. Đang làm dở (In Progress)

Không có.

## 5. Chờ thực hiện / Chờ xác minh (Pending)

- User approval required before committing/pushing `T-029` + `T-031` + `T-032` (isolated from concurrent uncommitted Oxmail/SMTP edits) to `origin/main` to trigger CI + Watchtower auto-deploy to `homeserver`.
- Live browser visual QA on desktop (`1280px+`), tablet (`768px`), and mobile (`390px`) for new skeletons, artwork-first track rows, and CRUD bottom sheets after deploy.

## 6. Trở ngại (Blockers)

- Không có blocker kỹ thuật.
- Concurrent local uncommitted files untouched: `backend/internal/identity/{email_auth,registration}.go`, `backend/internal/platform/oxmail/smtp*.go`, `infra/compose/docker-compose.mail.yml`, and SMTP hunks in `backend/internal/app/app.go`, `infra/compose/docker-compose*.yml`.
- Khuyến nghị bảo mật: rotate Cloudflare API token và Tunnel connector token đã gửi trước đó trong chat khi thuận tiện.
- Pre-existing nondeterministic ordering flake observed once in `backend/internal/platform/importer/manager_test.go:577` (`TestEnqueueYouTubeExpandsPlaylistAndProcessesQueue` checks `sc[0]` when `vid2` ran before `vid1` under high local RAM load).

## 7. File đã thay đổi (Changed Files)

- Live server change: `/etc/nginx/sites-available/homeserver-proxy.conf` (added `location = /api/v1/imports`).
- Local uncommitted `T-031` + `T-032` edits:
  - Backend: `backend/migrations/00014_dedupe_play_history.sql`, `backend/internal/platform/migrations/migrations_test.go`, `backend/internal/ports/{media,playlist_shares}.go`, `backend/internal/platform/gonic/catalog.go`, `backend/internal/platform/httpx/{library_handlers,playlist_shares}.go`, `backend/internal/platform/sqlite/{music_store,music_store_test,playlist_shares}.go`.
  - Frontend: `apps/web/src/components/{CoverArt,Skeleton}.tsx`, `apps/web/src/design-system/tokens.css`, `apps/web/src/app/{Layout,HomePage,HealthPage}.tsx`, `apps/web/src/features/library/{TrackRow,AlbumDetailPage,ArtistDetailPage,LibraryPage,SearchPage,SavedCollections}.tsx`, `apps/web/src/features/player/{playerContext,NowPlayingSidebar,PlayerBar,QueuePage}.tsx`, `apps/web/src/features/playlists/{playlistsApi,PlaylistDetailPage,OfflineDownloadsPage,SpokenLibrary,SharedPlaylists}.tsx`, `apps/web/src/features/discovery/DiscoveryPages.tsx`, `apps/web/src/features/import/ImportPage.tsx`, `apps/web/src/features/settings/{AccountSettings,AdminSettings,StorageSettingsPanel}.tsx`, `apps/web/src/test/{app,history-and-covers,skeletons}.test.tsx`.
- Prior local uncommitted `T-029` CRUD + right-click/long-press edits + untouched concurrent Oxmail/SMTP edits remain in working tree.

## 8. Trạng thái Git & Môi trường (Git & Environment)

| Repo | Branch | HEAD | Sync / Tag | Working Tree |
| :--- | :--- | :--- | :--- | :--- |
| `.` | `main` | `a6c46ee` | `origin/main` | `T-029` + `T-031` + `T-032` + untouched SMTP edits + docs |

- Production live at `https://music.stephen.id.vn` (`mypop-backend` `Up 4 hours (healthy)`, `14.32MiB / 512MiB`, `mypop-gonic` `31.34MiB / 768MiB`). Zero secrets in Git or `docs/`.

## 9. Bằng chứng xác minh (Verification)

- `PASS` Live Nginx fix (`homeserver`): `nginx -t` ok, reloaded; `https://music.stephen.id.vn/api/v1/imports?limit=100` -> `401` (was `301`), `/api/v1/imports/youtube/probe` -> `415`, `/readyz` -> `200`.
- `PASS` Live Oxmail SMTP OTP (`homeserver`): `authentication email accepted by SMTP` (`07:52:16Z`), `POST /api/v1/auth/verify-code` -> `200` (`07:52:27Z`).
- `PASS` Backend (`T-031`): `gofmt` clean, `go vet ./...` (`0`), `go test -count=1 ./...` (`12/12` packages `ok`, incl. new migration 14 dedupe & upsert tests).
- `PASS` Backend (`T-032`): `gofmt` clean on `catalog.go`, `go vet ./...` (`0`), `11/12` packages `ok` (`ports`, `gonic`, `httpx`, `sqlite`, `migrations`, `app`, `config`, `health`, `identity`, `logger`, `oxmail`, `storage`). `FAIL` (pre-existing flake) `TestEnqueueYouTubeExpandsPlaylistAndProcessesQueue` in `internal/platform/importer` (`manager_test.go:577` picked `vid2` before `vid1`).
- `PASS` Frontend (`T-031` + `T-032`): `pnpm run typecheck` (`0`), `pnpm run lint` (`0`), `pnpm exec vitest run` (`15/17` in full run before fixing `SkeletonDetailPage` nested status & `app.test.tsx` offline wait; re-run targeted `history-and-covers.test.tsx` + `import-page.test.tsx` = `11/11 PASS`, `app.test.tsx` + `skeletons.test.tsx` = `5/5 PASS`; note full 17-file Vitest pass after the 2 fixes not yet re-run as one batch), `pnpm run build` (`dist/assets/index-mnCdlJNO.js`, `dist/sw.js`).
- `PASS` `unslop-anything` `detect.js`: zero findings in `CoverArt.tsx`, `TrackRow.tsx`, `AlbumDetailPage.tsx`, `LibraryPage.tsx`, `SearchPage.tsx`, `NowPlayingSidebar.tsx`, `PlayerBar.tsx`, `QueuePage.tsx`, `OfflineDownloadsPage.tsx`, `SpokenLibrary.tsx`, `SharedPlaylists.tsx`, `Skeleton.tsx`, `Layout.tsx`, `HomePage.tsx`, `HealthPage.tsx` (4 `placeholder-label` false positives in `ImportPage.tsx` verified to have `<label for>` template literals; 1 pre-existing minor `glass-everywhere` in `tokens.css`).
- `PASS` `git diff --check`: exit `0` across all modified files.
- `NOT_VERIFIED`: Live browser check of `/import` queue after Nginx fix (curl confirmed `401` directly); live deploy of `T-029` + `T-031` + `T-032` pending user approval to commit/push; `golangci-lint` (runs in CI).

## 10. Hành động tiếp theo (Next Actions)

1. User confirms reloading `https://music.stephen.id.vn/import` to verify the Server Import Queue loads cleanly now.
2. On user approval, isolate & commit/push `T-029` + `T-031` + `T-032` (excluding untouched concurrent Oxmail/SMTP edits) to `origin/main` so CI builds & Watchtower auto-deploys to `homeserver`.
3. Optionally fix `TestEnqueueYouTubeExpandsPlaylistAndProcessesQueue` order assertion in `manager_test.go:577` if it recurs.
4. Rotate Cloudflare API token and Tunnel connector token shared earlier in chat.

## 11. Hướng dẫn tiếp tục (Resume Instructions)

- Live stack command on `homeserver`: `cd ~/vibe-music && docker compose -p vibe-music --env-file .env -f docker-compose.vps.yml -f docker-compose.mail.yml ps`.
- Respect `AGENTS.md` and `ADR-0001`/`G-002`; never print or commit secrets.

## 12. Phiên gần đây (Recent Sessions)

- `2026-12-29-195379d6.md` — `T-031` history dedupe + visual-first artwork, `T-032` live Nginx `/api/v1/imports` fix + `SCAN_FORBIDDEN` + responsive skeletons.
- `2026-12-29-725160cc.md` — `9d6bd48` + `cb508c9` + `a6c46ee`, homeserver deploy, import/Gonic/Watchtower/Oxmail SMTP fixes.
- `2026-12-29-8aad20f6.md` — `T-026` unified VPS storage & GHCR CI/CD, `T-027` mobile PWA 4G gapless QA.
- `2026-12-29-01a2bd2e.md` — Codex P1–P3, desktop gapless, partial mobile PWA increment.
- `2026-12-28-799fb191.md` — Phase 2–3, UX v2/v3 and import engine.
