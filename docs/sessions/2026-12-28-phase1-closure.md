# Project Handoff — MyPop-music (BaseCore Foundation)

- **Last Updated:** `2026-12-28T15:42:39+07:00`
- **Session ID:** `803fb52f-386d-4b71-b549-87f44aa10480`
- **Status:** `IN_PROGRESS` — Stage 1 `READY WITH LIMITATIONS` | **Phase 2 `LOCKED / NOT AUTHORIZED`**

> [!IMPORTANT]
> **Workspace Lock Guardrail:** Per explicit User request (`2026-12-28`), Phase 0/1 review and handoff markdown files are saved inside `f:\Build\MyPop-music\docs\` **only**. Zero code, zero scaffold, zero Dockerfiles, zero configs, and no `.git` exist in `f:\Build\MyPop-music`. Phase 2 remains **`LOCKED / NOT AUTHORIZED`**.

---

## (Project Identity)

- **Project:** MyPop-music — Self-hosted Music Streaming Platform (Spotify-like UX long-term)
- **Current Scope:** BaseCore Codebase Foundation ONLY (zero product features, zero code/scaffold yet)
- **Target Workspace:** `f:\Build\MyPop-music` (strictly empty; `f:\Build\MemoStack` is open in parallel and **out of scope**)
- **AI Agent Roles (`D-011`, `OC-5`):**
  - **Claude Code:** Lead Architect (currently gated for independent review of `ADR-0001`–`ADR-0010`)
  - **Codex:** Implementation & Testing (after Phase 2 approval)
  - **Antigravity:** Orchestration & Integration (current session author)

## (Current Objective)

Hold Phase 2 locked while the User runs **Claude Code (Lead Architect)** independent critical review using [claude_code_review_package.md](./claude_code_review_package.md), then present findings to the User before making any design updates or requesting final Phase 2 approval.

## (Completed)

- **`T-001` — Phase 0 Discovery & Baseline Decisions (`D-001`–`D-014`):** `COMPLETED` (`VERIFIED`). All 14 foundational architectural decisions approved by User (system boundaries, SolidJS/Vite/TS/Tailwind v4/PWA, Go modular monolith `net/http`, `modernc.org/sqlite` WAL + `goose`, opaque session + Argon2id, Docker Compose + optional Caddy, 3.5 GB RAM budget, `log/slog` + health endpoints, testing/CI gates, monorepo layout, agent governance, selective ports, Range streaming proxy, SQLite backup/recovery).
- **`T-002` — Operational Confirmations (`OC-1`–`OC-5`) & Release Verification:** `COMPLETED` (`VERIFIED`). Confirmed dual reverse-proxy topology (`OC-1`), multi-arch `linux/amd64` + `linux/arm64` (`OC-2`), host cron/systemd backup `scripts/backup-sqlite.sh` (`OC-3`), toolchain pins Go `1.27.5` / pnpm `10.34.10` / Node.js `26.x` Active LTS (`OC-4`), and Claude Code review gate before Phase 2 (`OC-5`). Verified external release facts via web search (2026-12-28).
- **`T-003` — Phase 1 Architecture Blueprint:** `COMPLETED` (`VERIFIED`). Written to [phase1_architecture_design.md](./phase1_architecture_design.md) with Mermaid diagrams, repo structure, dependency rules, module ownership matrix, security/threat model, backup/streaming flows, `ADR-0001`–`ADR-0010` (`Proposed — Pending Claude Code Review`), and Phase 2 `AC-1`–`AC-12`.
- **`T-004` — Self-Contained Claude Code Review Package:** `COMPLETED` (`VERIFIED`). Written to [claude_code_review_package.md](./claude_code_review_package.md) containing full baseline, diagrams, ADRs, dependency rules, threat model, SQLite/backup, Gonic streaming, RAM budget, governance, 8 adversarial probes, findings format (`Critical`/`High`/`Medium`/`Low`), and copy-paste prompt.

## (In Progress)

### T-005 — Claude Code Lead Architect Independent Review
- **Status:** `IN_PROGRESS` (waiting on User to invoke Claude Code externally and return findings)
- **Goal:** Obtain adversarial review findings (`Critical`/`High`/`Medium`/`Low`) and co-sign matrix for `ADR-0001`–`ADR-0010`.
- **Scope:** Read-only architecture review of [claude_code_review_package.md](./claude_code_review_package.md).
- **Current result:** Handoff package ready; no review findings received yet.
- **Next action:** User runs the prompt in Section 12 of `claude_code_review_package.md` in Claude Code and pastes findings back into this project.
- **Acceptance criteria:** Findings table + ADR Co-Sign Matrix + Answers to Probes 1–8 + Verdict returned.
- **Evidence:** `NOT_VERIFIED` (external review pending).

## (Pending)

### T-006 — Reconcile Claude Code Review Findings (Design Only)
- **Status:** `PENDING`
- **Goal:** Present all review findings to User FIRST (**do NOT auto-edit design**); after User approves which changes to accept, update `phase1_architecture_design.md` and ADRs.
- **Scope:** Artifacts only — keep `f:\Build\MyPop-music` empty until `T-007` completes.
- **Next action:** Wait for `T-005` output.
- **Acceptance criteria:** Every finding tracked with decision (`Accepted` / `Deferred` / `Rejected`) + User approval.
- **Evidence:** `NOT_VERIFIED`.

### T-007 — Final Architecture Approval & Phase 2 Authorization
- **Status:** `PENDING`
- **Goal:** Obtain explicit User approval to unlock Phase 2 BaseCore Implementation and confirm pre-flight toolchain alignment (`OC-4`).
- **Scope:** Governance gate (`OC-5`).
- **Next action:** Request approval only after `T-006` is reconciled.
- **Acceptance criteria:** Explicit User authorization; then run `handoff` init inside `f:\Build\MyPop-music` if desired (`handoff/` canonical path per `ADR-0009`).
- **Evidence:** `NOT_VERIFIED`.

## (Blockers)

- **Gate Lock (`OC-5`):** Phase 2 is **`LOCKED / NOT AUTHORIZED`** until Claude Code completes review and User grants final approval.
- **Empty Workspace Constraint:** `f:\Build\MyPop-music` must remain completely empty (`ItemCount=0`). Do not write `AGENTS.md`, `docs/`, or `handoff/` into it yet.
- **Local Toolchain Drift (`OC-4` — Pre-flight Prerequisite for Phase 2):**
  - Go: local `go1.26.0 windows/amd64` vs target `1.27.5` (`2026-12-08`)
  - pnpm: local `10.6.2` vs target `10.34.10` (~`2026-12-10`)
  - Node.js: local `v22.14.0` (EOL `2027-04-30`) vs target `26.x` Active LTS (Lithium, EOL `2029-04-30`)
  - `golangci-lint`: `NOT FOUND` locally
  - `go test -race`: requires `CGO_ENABLED=1` + `gcc` (Linux CI runs `-race`; Windows status unverified)
- **Production Prerequisites (Unconfirmed):** Target server CPU arch (`linux/amd64` vs `linux/arm64`, `OC-2`); external reverse proxy presence (`OC-1`).

## (Changed Files)

**Repository (`f:\Build\MyPop-music`):** Only `docs/` markdown files saved per User request (zero code/scaffold/Dockerfiles/configs; mirrored from artifact dir `C:\Users\trand\.gemini\antigravity\brain\803fb52f-386d-4b71-b549-87f44aa10480\`):
- [phase1_architecture_design.md](./phase1_architecture_design.md)
- [claude_code_review_package.md](./claude_code_review_package.md)
- [handoff_snapshot.md](./handoff_snapshot.md) (this file)

## (Git & Environment)

| Repo Path | Branch | HEAD | Working Tree |
| :--- | :--- | :--- | :--- |
| `f:\Build\MyPop-music` | *(no `.git` yet)* | *(none)* | Only `docs/` (3 Phase 0/1 markdown files; zero code/scaffold) |

- **OS:** Windows 11 Home Single Language (x86_64)
- **Verified Local Tools:** `go1.26.0`, `node v22.14.0`, `npm 11.7.0`, `pnpm 10.6.2`, `docker 29.8.2`, `git 2.51.0.windows.1`; `bun` & `golangci-lint` NOT FOUND.
- **Activated Skills Read:** `code-craft` (+ `stage-gates.md`), `deep-investigation`, `complex-task-execution`, `test-and-verification`, `handoff`, `systematic-debugging`, `final-audit`.

## (Verification)

- `Get-ChildItem -Force "f:\Build\MyPop-music"` → `ItemCount=0` (`PASS`, `VERIFIED`)
- Web verification (`2026-12-28`): Go `1.27.5` released `2026-12-08`, pnpm `10.34.10` released ~`2026-12-10`, Node.js `26.x` Active LTS Lithium (`2026-10-28` → `2029-04-30`), `22.x` Maintenance EOL `2027-04-30` (`PASS`, `VERIFIED`)
- Zero code/build/test commands executed because Phase 2 is locked (`NOT RUN`, intentional).
- Zero secrets stored anywhere in artifacts (`PASS`, `VERIFIED`).

## (Next Actions)

1. User sends [claude_code_review_package.md](./claude_code_review_package.md) (Section 12 prompt) to **Claude Code (Lead Architect)**.
2. User shares Claude Code's structured review findings in the next turn.
3. Antigravity presents & triages every finding with the User (**no auto-edits before User confirmation**).
4. After User approves updates, update `phase1_architecture_design.md` / ADRs.
5. Only after explicit User approval, unlock Phase 2, align `OC-4` toolchain, initialize repo + `handoff/` canonical continuity inside `f:\Build\MyPop-music`, and orchestrate BaseCore implementation with Codex per module ownership.

## (Resume Instructions)

When resuming in a new session or agent:
1. Read this file (`handoff_snapshot.md`) first, then `claude_code_review_package.md` and `phase1_architecture_design.md` only as needed.
2. Confirm `f:\Build\MyPop-music` is still empty before any action; do **NOT** create files there unless Phase 2 has explicit User approval.
3. Do **NOT** touch `f:\Build\MemoStack`.
4. Do **NOT** override `D-001`–`D-014` or `OC-1`–`OC-5` silently.
5. Note minor continuity detail to resolve in Phase 2 (`ADR-0009`): `handoff/` is the project's canonical continuity path (rather than default `docs/handoff.md`), so `AGENTS.md` must document that explicitly when repo init is authorized.

## (Recent Sessions)

- `2026-12-28` (`803fb52f-386d-4b71-b549-87f44aa10480`) — Phase 0 Discovery (`D-001`–`D-014`, `OC-1`–`OC-5`) closed; Phase 1 Architecture Blueprint (`ADR-0001`–`ADR-0010`) & Claude Code Review Package completed; Phase 2 locked; workspace remains empty.
