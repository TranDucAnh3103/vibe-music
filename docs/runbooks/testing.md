# Testing, Verification & RAM Benchmark Runbook (`ADR-0008`)

## 1. Split CGO Profiles (`OC-4`)
- **Production / Docker builds:** `CGO_ENABLED=0` (pure-Go `modernc.org/sqlite`).
- **Race detector tests:** `CGO_ENABLED=1 go test -race ./...` in Linux CI (`ubuntu-latest` with `gcc`). Local Windows hosts without `gcc` record `-race` as `BLOCKED` honestly.

## 2. Automated Quality Gates
- **Backend:** `gofmt`, `go vet ./...`, `golangci-lint` (`v2.13.2+`, `version: "2"`, `depguard`, `sqlclosecheck`, `rowserrcheck`), `govulncheck ./...`, `go test -count=1 ./...` (`-race` in CI), `CGO_ENABLED=0 go build ./cmd/server`.
- **Frontend:** `tsc --noEmit` (strict), ESLint (boundary rules), Vitest + `@solidjs/testing-library`, Vite prod build.
- **Integration & E2E:** SQLite WAL split pool (`query_only(ON)` write rejection, `_txlock=immediate`), UID `65532` `VACUUM INTO` backup/restore, `*url.Error` credential redaction, `HEAD`/`200`/`206`/`416` streaming, active-stream `SIGTERM` shutdown (`< 3s`), Playwright smoke (SW excludes `/api/*`/`206`, direct `/healthz` navigation returns JSON).
- **Infra:** Multi-arch `buildx` (`linux/amd64` + `linux/arm64`), `docker compose config` (base/dev/caddy), real `read_only: true` + non-root container boot test (`gonic :4747`, `backend 65532`, `caddy :8080/:8443`).

## 3. Phase 3 Linux RAM & Pressure Benchmark Protocol (`D-007`, `ADR-0006`)
`GOMEMLIMIT=360MiB` inside `mem_limit: 512M` is **provisional/experimental** until measured on Linux cgroup v2:
Record `memory.current`, `memory.peak`, Linux PSI (`memory.pressure`), and Go `runtime.MemStats` across:
1. Idle baseline (10 min).
2. 5 concurrent direct audio streams (`format=raw`).
3. 2 concurrent `ffmpeg` transcodes + Gonic library scan.
4. Argon2id concurrent login burst (10 parallel requests verifying semaphore cap `max=2` keeps RSS bounded).
5. Live `VACUUM INTO` backup running alongside streaming reads/writes.

Store results in `docs/architecture/ram-benchmark.md` before locking final production limits.
