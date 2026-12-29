# Handoff — Vibe Music (MyPop-music)

- **Last Updated**: 2026-12-29 22:00+07:00
- **Session ID**: `2026-12-29-195379d6`
- **Status**: `IN_PROGRESS`

## 1. Thông tin dự án (Project Identity)

- Vibe Music at `F:\Build\MyPop-music`, Go BFF + SQLite + Gonic, SolidJS/Vite PWA (`apps/web/`).
- Live production: `https://music.stephen.id.vn` on `homeserver` (`100.123.94.61`, `/srv/vibe-music`) behind Host Nginx + Cloudflare Tunnel. `F:\Build\MemoStack` is out of scope.

## 2. Mục tiêu hiện tại (Current Objective)

- Finish `/handoff`, commit & push verified `T-037`–`T-041` changes to `origin/main`, monitor CI to 4/4 `SUCCESS`, and redeploy `mypop-backend` on `homeserver` (preserving `-f docker-compose.mail.yml`).

## 3. Công việc đã hoàn thành (Completed)

- **`v1.0.0` (`89f6d9d`) live** (CI `52525948331`: 4/4 `SUCCESS`; tag CI `52526838103`: `SUCCESS`).
- **`T-037`**: YouTube Playlist/Mix extraction (`maxMixExpand = 20`, saved playlist up to `2000`), `.txt` loader, dedupe, 50-link chunk orchestrator with auto-retry (`MAX_CHUNK_AUTO_RETRIES = 2`), shared playlist/batch `(Album, AlbumArtist)`.
- **`T-038`**: Fixed Gonic ghost duplicate album (`al-2`/`404`) by staging all writes in `/tmp/mypop-stage-*` + non-audio `.mypop-tmp` atomic copy; standalone `Singles/` tracks promote to `<Artist>/<Artist>/` only on a 2nd track by the same artist; UI hides synthetic `"Unknown Album"` cards.
- **`T-039`**: Unified playlist `<AlbumArtist>/<Album>` folder + `--write-info-json` per-track YouTube `channel`/`uploader` artist; persisted `import_queue_paused` in `app_meta`, `RequeueJob`, IDOR-safe `CancelJobs`/`DeleteJobs`/`RetryJobs`, `/api/v1/imports/queue/pause` & `/bulk/{cancel,delete,retry}`; frontend Pause/Resume, Select all, bulk actions & confirm modals.
- **`T-040`**: Standalone Gmail OTP emails (unique `HH:MM #XXXX` Subject, `X-Entity-Ref-ID`, `Auto-Submitted: auto-generated`, dial `5s` / send `12s` / `QUIT` `500ms`); `CooldownError` + `Retry-After` / `retry_after_seconds` / `resend_after_seconds` / `expires_in_seconds`; live 1s countdowns on `LoginPage`.
- **`T-041`**: Integrated & verified concurrent storage/UX updates (`storage/browser.go`, `gonic/proxy.go` 404 mapping, toast undo restore, `SettingsPage` playback/import panels, compose SMTP env placeholders). Fixed `fakeImportStore.NextQueuedJob` map-order flake (`order []string`, verified `10/10`) and added `defer func() { _ = ...Close() }()` in `storage/browser.go` + `sqlite/import_store.go` for `errcheck`/`sqlclosecheck`.

## 4. Đang làm dở (In Progress)

- Committing & pushing `T-037`–`T-041` to `origin/main`, monitoring GitHub Actions CI, and redeploying `mypop-backend` on `homeserver`.

## 5. Chờ thực hiện / Chờ xác minh (Pending)

- Live smoke checks on `https://music.stephen.id.vn` after deploy: clean old `Other music` folders, test `Other music` playlist (1 album, per-track YouTube channel artist), single Maroon 5 → `Singles` → 2nd Maroon 5 → 1 `Maroon 5` album, Queue Pause/Bulk Delete, and Gmail OTP threading + cooldown UI.
- Rotate Cloudflare API token & Tunnel connector token previously shared in chat if still pending.

## 6. Trở ngại (Blockers)

- Không có blocker kỹ thuật. Local `infra/compose/docker-compose.mail.yml` stays untracked (host-specific overlay).

## 7. File đã thay đổi (Changed Files)

- Full verified list archived in `docs/sessions/2026-12-29-195379d6.md`.
- Core groups: `backend/internal/{app,identity,ports,platform/{gonic,httpx,importer,oxmail,sqlite,storage}}`, `apps/web/src/{app,components,design-system,features/{auth,import,library,player,settings},lib,test}`, `infra/compose/{docker-compose,docker-compose.vps}.yml`, `docs/{handoff.md,sessions/2026-12-29-195379d6.md}`.

## 8. Trạng thái Git & Môi trường (Git & Environment)

| Repo | Branch | HEAD | Sync / Tag | Working Tree |
| :--- | :--- | :--- | :--- | :--- |
| `.` | `main` | `89f6d9d` | `origin/main`, `v1.0.0` | `T-037`–`T-041` verified, staging for push |

## 9. Bằng chứng xác minh (Verification)

- `PASS` Backend: `gofmt -l` clean, `go vet ./...` (`0`), `go test -count=1 ./...` (`13/13` packages; `importer` `10/10` after flake fix, `sqlite 2.571s`, `storage 2.999s`).
- `PASS` Frontend: `typecheck` (`0`), `eslint .` (`0`), `vitest run --fileParallelism=false` (`22/22` files, `78/78` tests), `vite build` (`0`, `dist/assets/index-BV5ih8Zr.js`, `dist/sw.js`), EN/VI i18n `953/953`, `git diff --check` (`0`).
- `NOT_VERIFIED`: `golangci-lint` (runs in CI), live deploy & smoke tests after push.

## 10. Hành động tiếp theo (Next Actions)

1. Stage verified changes (excluding `infra/compose/docker-compose.mail.yml` and any `scripts/` files), commit, and `git push origin main`.
2. Watch GitHub Actions CI run to 4/4 `SUCCESS`, then pull & recreate `mypop-backend` on `homeserver` with `-f docker-compose.mail.yml`.
3. Update this file with commit SHA, CI status, image digest, and live HTTP probe results.

## 11. Hướng dẫn tiếp tục (Resume Instructions)

- `homeserver` stack: `cd ~/vibe-music && docker compose -p vibe-music --env-file .env -f docker-compose.vps.yml -f docker-compose.mail.yml ps`.
- Never commit secrets or run host `root`/`sqlite3` on live `app.db`; preserve `G-002` hardening.

## 12. Phiên gần đây (Recent Sessions)

- `2026-12-29-195379d6.md` — `T-031`–`T-041`: history dedupe, artwork, Nginx fix, ghost cleanup, Release `v1.0.0`, YouTube single-album/per-track artist, bulk queue controls, standalone OTP mail + cooldowns, storage browser & push/deploy.
- `2026-12-29-725160cc.md` — `9d6bd48`/`cb508c9`/`a6c46ee`, homeserver deploy, Watchtower, Oxmail SMTP.
- `2026-12-29-8aad20f6.md` — `T-026` unified VPS storage & GHCR CI/CD, `T-027` mobile PWA QA.
- `2026-12-29-01a2bd2e.md` — Codex P1–P3, desktop gapless, mobile PWA increment.
- `2026-12-28-phase1-closure.md` — Phase 1 adjudication closure.
