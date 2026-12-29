# Handoff — Vibe Music (MyPop-music)

- **Last Updated**: 2026-12-29 19:59+07:00
- **Session ID**: `2026-12-29-195379d6`
- **Status**: `IN_PROGRESS`

## 1. Thông tin dự án (Project Identity)

- Vibe Music at `F:\Build\MyPop-music`, Go BFF + SQLite + Gonic, SolidJS/Vite PWA under `apps/web/`.
- Live production URL: `https://music.stephen.id.vn` hosted on `homeserver` (`100.123.94.61`, `/srv/vibe-music`) behind Host Nginx + Cloudflare Tunnel `homeserver-main`. `F:\Build\MemoStack` is out of scope.

## 2. Mục tiêu hiện tại (Current Objective)

- Complete handoff for `T-033`, `T-034`, and `T-035`, commit & push isolated changes to `origin/main` (excluding untouched concurrent Oxmail/SMTP edits), monitor GitHub Actions CI until 4/4 `SUCCESS`, publish the first GitHub Release (`v1.0.0`) with the live web URL `https://music.stephen.id.vn`, and redeploy & verify `homeserver`.

## 3. Công việc đã hoàn thành (Completed)

- **`e89cb49` & `d818bcd` pushed & deployed live on `homeserver` (CI `52510047512`: 4/4 `SUCCESS`):**
  - `T-029` full CRUD + right-click/long-press bottom sheets, `T-030` Oxmail SMTP OTP login verified live, `T-031` listening history dedupe (`00014_dedupe_play_history.sql`) + visual-first artwork coverage, `T-032` Host Nginx exact-match `/api/v1/imports` fix + `SCAN_FORBIDDEN` `403` mapping + responsive skeletons across 16 surfaces, and `sqlclosecheck` fix (`listAffectedPlaylistIDs`).
- **`T-033` — Deletion Propagation & Ghost-Track Cleanup (`COMPLETED` locally, ready to push):**
  - Backend: `importer/metadata.go` (`isScanAuthError` checks `ports.ErrForbidden` + `"operation not permitted"`), `sqlite/music_store.go` (`DeleteTrackRefs` cleans `spoken_resume` & `playback_resume` via `json_extract`; `DeleteCollectionRefs("album", id)` cascades across `favorites`, `play_history`, `playlist_tracks` + compaction, `spoken_resume`, `playback_resume`), `httpx/library_crud_handlers.go` (idempotent `200 OK` deletes, always cleans refs even when `tr.Path == ""`, checks DB errors).
  - Frontend: reactive tombstones (`deletedTrackIds`/`deletedAlbumIds`/`deletedArtistIds`, `mark*Deleted`, immediate favorites strip, `vibe-daily-mix:${userId}` clear, settled resync) in `musicDataContext.tsx`, `purgeTracks` in `playerContext.tsx`, wired across `TrackContextMenu`, `HomePage`, `LibraryPage`, `SearchPage`, `AlbumDetailPage`, `ArtistDetailPage`, `NowPlayingSidebar`, `DiscoveryPages`, `FavoritesPage`, `PlaylistDetailPage`, `SavedCollections`.
  - Tests: `TestDeleteTrackAndAlbumRefsCleansResumeAndHistory`, `TestLibraryCRUDHandlers_IdempotentGhostDeleteCleansRefs`, `apps/web/src/test/delete-cleanup.test.tsx`.
- **`T-034` — YouTube Single-Video Artist Album Grouping & Mobile UX Gestures (`COMPLETED` locally, ready to push):**
  - Backend: `applyDefaultSingleAlbum` in `importer/{metadata,manager}.go` assigns `album = firstNonEmpty(album_artist, artist)` and `album_artist = owner` for standalone YouTube videos (`!isPlaylist`) with empty `album`, and re-tags via `ffmpeg` stream-copy (`-id3v2_version 3`, preserving cover art) even when `opts.userMeta` is empty. Added `TestApplyDefaultSingleAlbumRules` and `TestYouTubeSingleVideosGroupByArtistAlbumAndRetag`.
  - Mobile mini-player hold + swipe-left red dismiss: `280ms` hold (`navigator.vibrate?.(12)`) arms `.player-dismiss-rail` (`oklch(48% 0.19 25)` bg, `oklch(98% 0.01 25)` fg); drag past `-72px` calls `player.dismissPlayer()` with Undo toast; quick horizontal swipes still skip next/previous. Localized EN/VI.
  - Mobile scroll jank & Android right-edge swipe-back: `.shelf-track` `touch-action: pan-x pan-y`, `.pressable-card:active` gated to `@media (hover: hover) and (pointer: fine)`, `longPress.ts` tightens move tolerance to `8px` and cancels on capturing passive `scroll`, `TrackRow.tsx` cancels swipe on vertical intent, `Layout.tsx` right-edge (`<= 28px`) swipe-left reveals `.edge-back-indicator` and calls `window.history.back()` past `-64px`. Added `apps/web/src/test/mobile-interactions.test.tsx` (`4/4 PASS`).
- **`T-035` — VPS Storage Force-Delete File Manager & Locked Path Inputs (`COMPLETED` locally, ready to push):**
  - Backend: `ports/storage.go` (`ErrStoragePathLocked`, `ImportsFileCount`, `RootPathLocked`, `ImportSubpathLocked`, `ListFiles`/`DeleteFiles`/`PurgeMusicStorage`), `sqlite/music_store.go` (`PurgeAllMediaRefs`), `sqlite/import_store.go` (`DeleteJobsByPaths`, `DeleteAllJobs`), `storage/manager.go` (symlink-safe list/delete/purge strictly under `MusicRootDir`, cleans matching `import_jobs` & Gonic catalog refs, locks `vps_root_path` on music/import files and `import_subpath` on import files while keeping quota/max-upload editable), `httpx/storage_handlers.go` & `app/app.go` routes `GET /api/v1/admin/storage/files`, `POST /api/v1/admin/storage/files/delete`, `POST /api/v1/admin/storage/purge` (`confirm: "DELETE"`).
  - Frontend: `LockIcon`, `useOptionalMusicData()`, `settingsApi.ts`, and `StorageSettingsPanel.tsx` (disabled inputs with lock hints when populated, searchable multi-select file manager, delete-selected & force-wipe confirmation modals using WCAG-safe `.player-dismiss-rail`). EN/VI i18n parity `851/851`.

## 4. Đang làm dở (In Progress)

### T-036 — Push, CI Check, First GitHub Release (`v1.0.0`) & Homeserver Redeploy
- **Status**: `IN_PROGRESS`
- **Goal**: Commit & push `T-033`/`T-034`/`T-035` cleanly, confirm CI 4/4 `SUCCESS`, create GitHub Release `v1.0.0` linking `https://music.stephen.id.vn`, and redeploy & verify `homeserver`.
- **Scope**: Release git ops, CI monitoring/fixes, `gh release create`, SSH deploy & live probes on `homeserver`.
- **Current result**: Handoff updated; ready to isolate and commit changes (excluding concurrent Oxmail/SMTP edits).
- **Next action**: Selective stage (using hunk-level patch on `backend/internal/app/app.go`), commit, push, watch CI, create `v1.0.0`, redeploy `mypop-backend`.
- **Acceptance criteria**: Clean commit without Oxmail/SMTP edits; CI 4/4 `SUCCESS`; Release `v1.0.0` live with `https://music.stephen.id.vn`; `homeserver` `mypop-backend` healthy on new digest and probes pass.
- **Evidence**: `NOT_VERIFIED`

## 5. Chờ thực hiện / Chờ xác minh (Pending)

- Complete `T-036` (push, CI watch, Release `v1.0.0`, homeserver redeploy & live probe).
- User decision on separate concurrent local Oxmail/SMTP working-tree edits (kept untouched).

## 6. Trở ngại (Blockers)

- Không có blocker kỹ thuật.
- Concurrent local uncommitted files untouched: `backend/internal/identity/{email_auth,registration}.go`, `backend/internal/platform/oxmail/smtp*.go`, `infra/compose/docker-compose.mail.yml`, `infra/compose/docker-compose*.yml`, and SMTP logging hunk in `backend/internal/app/app.go`.
- Khuyến nghị bảo mật: rotate Cloudflare API token và Tunnel connector token đã gửi trước đó trong chat nếu chưa thực hiện.

## 7. File đã thay đổi (Changed Files)

- `T-033` + `T-034` + `T-035`: 26 frontend files (incl. `delete-cleanup.test.tsx`, `mobile-interactions.test.tsx`, `admin-storage.test.tsx`, `en.json`/`vi.json`) + 14 backend files (hunks 2–3 of `backend/internal/app/app.go`, `storage`, `httpx`, `importer`, `sqlite`, `ports/storage.go`).
- Untouched concurrent Oxmail/SMTP files remain uncommitted in working tree.

## 8. Trạng thái Git & Môi trường (Git & Environment)

| Repo | Branch | HEAD | Sync / Tag | Working Tree |
| :--- | :--- | :--- | :--- | :--- |
| `.` | `main` | `d818bcd` | `origin/main` | `T-033`/`T-034`/`T-035` + untouched SMTP edits + docs |

- Live production (`homeserver`, pre-redeploy): `https://music.stephen.id.vn` running `d818bcd` (`mypop-backend` healthy `35.71MiB / 512MiB`, `mypop-gonic` `31.58MiB / 768MiB`, host RAM `1.3Gi / 3.5Gi`). Zero secrets in Git or `docs/`.

## 9. Bằng chứng xác minh (Verification)

- `PASS` Backend (`T-033`–`T-035`): `gofmt` clean, `go vet ./...` (`0`), `go test -count=1 ./internal/platform/storage/... ./internal/platform/sqlite/... ./internal/platform/httpx/... ./internal/platform/importer/... ./internal/app/...` (`PASS`).
- `PASS` Frontend (`T-033`–`T-035`): `pnpm run typecheck` (`0`), `pnpm run lint` (`0`), `vitest` (`mobile-interactions`, `player-ux`, `delete-cleanup`, `history-and-covers`, `music` = `5/5, 23/23 PASS`; `admin-storage`, `settings-security`, `delete-cleanup` = `3/3 PASS`), `pnpm run build` (`0`), EN/VI i18n `851/851`.
- `PASS` `unslop-anything` `detect.js`: zero findings in `StorageSettingsPanel.tsx`; pre-existing intentional `glass-everywhere` at `tokens.css:334`. `git diff --check`: `0`.
- `PASS` Live production (`d818bcd`): `/readyz` `200`, Oxmail SMTP OTP verified live, Nginx `/api/v1/imports` exact-match active.
- `NOT_VERIFIED`: CI run, Release `v1.0.0`, and homeserver redeploy for `T-033`–`T-035` (executing in `T-036`).

## 10. Hành động tiếp theo (Next Actions)

1. Execute `T-036`: commit/push `T-033`–`T-035` + docs, watch CI, fix any failure, publish GitHub Release `v1.0.0` with `https://music.stephen.id.vn`, redeploy & verify `homeserver`.
2. Update `docs/handoff.md` with release SHA, Release URL, and live container digest after deploy.
3. Remind user to rotate Cloudflare tokens previously shared in chat if still pending.

## 11. Hướng dẫn tiếp tục (Resume Instructions)

- Live stack command on `homeserver`: `cd ~/vibe-music && docker compose -p vibe-music --env-file .env -f docker-compose.vps.yml -f docker-compose.mail.yml ps`.
- Respect `AGENTS.md` and `ADR-0001`/`G-002`; never print or commit secrets; keep `docker-compose.mail.yml` overlay active on every compose operation.

## 12. Phiên gần đây (Recent Sessions)

- `2026-12-29-195379d6.md` — `T-031`–`T-035`: history dedupe, artwork, Nginx fix, skeletons, ghost cleanup, YouTube single grouping, mobile gestures, VPS storage manager & locked paths.
- `2026-12-29-725160cc.md` — `9d6bd48` + `cb508c9` + `a6c46ee`, homeserver deploy, import/Gonic/Watchtower/Oxmail SMTP fixes.
- `2026-12-29-8aad20f6.md` — `T-026` unified VPS storage & GHCR CI/CD, `T-027` mobile PWA 4G gapless QA.
- `2026-12-29-01a2bd2e.md` — Codex P1–P3, desktop gapless, partial mobile PWA increment.
- `2026-12-28-phase1-closure.md` — Phase 1 adjudication closure.
