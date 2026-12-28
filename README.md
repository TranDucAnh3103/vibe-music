# MyPop-music

Self-hosted personal/family music streaming platform (1–10 users) built with a Go Modular Monolith, SolidJS + Tailwind v4 PWA, pure-Go SQLite WAL (`modernc.org/sqlite`), and an isolated `sentriz/gonic` media engine.

> **Current Phase:** **BaseCore Foundation (`Phase 2`)** — architecture, config, logging, middleware, SQLite WAL + backup, health/readiness, streaming proxy boundary, PWA shell, Docker/Compose, and CI gates. Full player/playlist/search/auth CRUD flows are planned for Phase 3+.

## Architecture & Docs

- [ARCHITECTURE.md](./ARCHITECTURE.md) — System overview, acyclic DAG, container contracts, scope.
- [SECURITY.md](./SECURITY.md) — Threat model, Argon2id/CSRF/cookie invariants, credential redaction.
- [AGENTS.md](./AGENTS.md) — Multi-agent ownership & governance contract.
- [docs/adr/](./docs/adr/) — Accepted Architecture Decision Records (`ADR-0001`–`ADR-0010`).
- [docs/runbooks/deployment.md](./docs/runbooks/deployment.md) — Dual proxy topology, Gonic credential bootstrap, UID setup, `bootstrap-admin`.
- [docs/runbooks/backup-restore.md](./docs/runbooks/backup-restore.md) — Host-scheduled UID `65532` `VACUUM INTO` backup & restore.
- [docs/runbooks/testing.md](./docs/runbooks/testing.md) — Test layers, CGO split (`-race`), Playwright, Phase 3 RAM benchmark.

## Pinned Toolchain (`OC-4`)

| Tool | Pinned Version |
| :--- | :--- |
| Go | `1.27.5` |
| Node.js | `26.15.1` (Active LTS — Lithium) |
| pnpm | `10.34.10` |
| `golangci-lint` | `v2.13.2+` (`.golangci.yml` `version: "2"`) |

## Quick Commands

```bash
# Backend (from backend/)
go vet ./...
go test -count=1 ./...
CGO_ENABLED=1 go test -race ./...          # Linux CI / hosts with gcc
CGO_ENABLED=0 go build -o bin/server ./cmd/server

# Unified verify scripts (added in Slice 4)
# ./scripts/verify.sh   (Linux/macOS)
# ./scripts/verify.ps1  (Windows PowerShell)
```
