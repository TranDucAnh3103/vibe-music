# Project Handoff — MyPop-music (BaseCore Foundation)

- **Last Updated:** `2026-12-28`
- **Canonical Path:** `F:\Build\MyPop-music\docs\handoff.md` (`DECISION-003` Option A)
- **Phase 1 Status:** **`CLOSED / APPROVED` (2026-12-28)** — `ADR-0001`–`ADR-0010` = **`Accepted`**
- **Phase 2 Status:** **`COMPLETED / VERIFIED` (Local + Docker Hardening Verified)** — Slices 1–4 (`AC-1`–`AC-12`), `backend.Dockerfile` (`5.9 MB` distroless), hardened non-root `read_only` + zero-`cap_add` boots (`backend 65532:65532` & `gonic 1000:1000 :4747`), in-container UID `65532` SQLite backup, and Gonic `@sha256` digest pin all **`PASS`**. Remaining checks (`go test -race`, `golangci-lint`, `govulncheck`, Playwright Chromium E2E, multi-arch `buildx`) run in GitHub Actions CI ([ci.yml](file:///F:/Build/MyPop-music/.github/workflows/ci.yml)).

---

## (Completed)

- **`T-001`–`T-007` — Phase 0 & Phase 1 Closure:** `COMPLETED` (`VERIFIED`). All 10 ADRs `Accepted`, `DECISION-001..003` Option A, `G-001`–`G-006` locked.
- **`T-009` — Phase 2 Slice 1 (Repo Foundation, 4 Root Docs, Runbooks — `AC-1`, `AC-2`):** `COMPLETED` (`VERIFIED`).
- **`T-010` — Phase 2 Slice 2 (Go `1.27.5` Backend BaseCore — `AC-3`–`AC-9`):** `COMPLETED` (`VERIFIED`). Includes `healthcheck` CLI subcommand and `/manifest.webmanifest` `application/manifest+json` MIME fix.
- **`T-011` — Phase 2 Slice 3 (`apps/web/` SolidJS + Vite + TS Strict + Tailwind v4 + Strict App-Shell PWA — `AC-10`):** `COMPLETED` (`VERIFIED`). Anti-slop gate (`detect.js`): 17 files scanned, 0 findings.
- **`T-012` — Phase 2 Slice 4 (`infra/`, `scripts/`, `tests/e2e/`, `.github/workflows/ci.yml` — `AC-11`, `AC-12`):** `COMPLETED` (`VERIFIED`).
- **`T-013` — Local Docker Validation, Hardened Boot & Digest Pinning:** `COMPLETED` (`VERIFIED`).
  - Pinned `sentriz/gonic:v0.23.0@sha256:7b2298d905149ecb7e57cdd3bf7a40082758b9bda2e24454b41c17c99bf25e8f` in `infra/compose/docker-compose.yml`.
  - **3 real container bugs caught & fixed during Docker verification:**
    1. `infra/docker/backend.Dockerfile`: `node:26.15.1-alpine` no longer bundles `corepack` → switched to `npm install -g pnpm@10.34.10 --no-audit --no-fund`.
    2. Added `.dockerignore` → shrank Docker build context from `30.7 MB` to `385 KB`.
    3. `infra/compose/docker-compose.yml`: `sentriz/gonic:v0.23.0` requires existing `GONIC_PLAYLISTS_PATH` and `GONIC_PODCAST_PATH` directories on startup → set `GONIC_PLAYLISTS_PATH: /data` and `GONIC_PODCAST_PATH: /cache`.
  - Verified `mypop-backend:phase2-verify` (`5.9 MB` image) under `--user 65532:65532 --read-only --cap-drop=ALL --security-opt no-new-privileges:true` (zero `cap_add`): `healthcheck` CLI exit `0`, 7/7 HTTP routes `PASS`, live in-container `VACUUM INTO` backup `PASS` (`8 ms`, verified `.sha256`).
  - Verified `sentriz/gonic:v0.23.0` under `--user 1000:1000 --read-only --cap-drop=ALL --security-opt no-new-privileges:true` listening on `0.0.0.0:4747` (`starting job "http"`, zero `CAP_NET_BIND_SERVICE`).

## (Verification Evidence — 2026-12-28)

| Check | Result | Notes |
| :--- | :---: | :--- |
| `scripts/verify.ps1` (Go `vet`/`test`/`build`, Web `typecheck`/`lint`/`test`/`build`, 3× `docker compose config`) | **`PASS`** | 10/10 runnable checks green |
| `unslop-anything/scripts/detect.js` | **`PASS`** | 17 files, 0 findings (exit `0`) |
| Live single-origin smoke (host Go + `apps/web/dist`) | **`PASS`** | 10/10 assertions |
| `docker build -f infra/docker/backend.Dockerfile` | **`PASS`** | `28s`, `5.9 MB` compressed image, `385 KB` context |
| Distroless `backend` hardened boot (`65532:65532`, `read_only`, `cap_drop=ALL`) | **`PASS`** | `healthcheck` exit `0`, 7/7 routes, `backup` CLI `8 ms` + SHA256 |
| `sentriz/gonic:v0.23.0` hardened boot (`1000:1000`, `read_only`, `cap_drop=ALL`, `:4747`) | **`PASS`** | Migrated cleanly and started `http` job on `0.0.0.0:4747` |
| `CGO_ENABLED=1 go test -race ./...` | **`CI`** | No local `gcc` on Windows; runs in `ci.yml` |
| `golangci-lint` (`v2.16.0`) / `govulncheck` | **`CI`** | Not installed locally; runs in `ci.yml` |
| Playwright browser E2E (`tests/e2e/smoke.spec.ts`) | **`CI`** | Spec ready; runs in `ci.yml` |

## (Next Phase — Phase 3: Authentication & Session Core)

- `00002_auth_users_sessions.sql`, CLI `bootstrap-admin` (`G-004`), `/api/v1/auth/{login,logout,me}`, Step 9 AuthN (`__Host-` cookie + `last_seen_at` 10m throttle), Step 10 `X-CSRF-Token`, session expiry `time.Ticker` (`G-006`), lock `/api/v1/stream/{trackID}` behind AuthN, and `apps/web/src/features/auth/`.
- Remote Git repository: `https://github.com/TranDucAnh3103/vibe-music.git` (`main`).
