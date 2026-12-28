# AGENTS.md — MyPop-music Multi-Agent Governance Contract

Single authoritative instruction source for **Claude Code**, **Codex**, and **Antigravity** (`D-011`, `ADR-0009`).

## 1. Roles & Single-Writer Ownership

| Agent | Role | Single-Writer Paths | Forbidden Concurrent Writes |
| :--- | :--- | :--- | :--- |
| **Claude Code** | Lead Architect | `ARCHITECTURE.md`, `docs/adr/`, `docs/decisions.md` | Do not write feature code during review gates |
| **Codex** | Implementation & Testing | `backend/`, `apps/web/src/` | Do not weaken `.golangci.yml` `depguard`, `AGENTS.md`, or `docs/adr/` |
| **Antigravity** | Orchestration & Integration | `infra/`, `scripts/`, `.github/`, `tests/e2e/`, `docs/handoff.md` | Do not edit `apps/web/src/` or `backend/` concurrently with Codex |

- **Worktree Isolation:** Never allow two agents to edit the same working tree simultaneously. Use sequential handoffs or isolated git branches/worktrees.
- **UI QA Routing:** When Antigravity identifies UI issues during Playwright QA, file a scoped task for Codex (or run on a dedicated sequential branch).

## 2. Canonical Continuity (`DECISION-003` Option A)

- Durable state lives strictly in `docs/`:
  - `docs/handoff.md` — current snapshot (no top-level `handoff/` folder).
  - `docs/memory.md` — deduplicated durable facts (zero secrets).
  - `docs/decisions.md` — append-only decision log (`D-NNN`, `OC-N`, `DECISION-NNN`, `G-NNN`).
  - `docs/adr/` — immutable Architecture Decision Records (`ADR-0001`–`ADR-0010`; supersede instead of deleting).
  - `docs/sessions/` — archived session summaries.
- Temporary intra-task scratchpad: `.agent-state/` (gitignored; never commit).

## 3. Hard Architectural Guardrails

- **No unapproved stack/dependency changes** or weakening of `backend/.golangci.yml` (`version: "2"` `depguard`, `sqlclosecheck`, `rowserrcheck`) or ESLint boundaries.
- **Zero Gonic direct access:** Never fork `sentriz/gonic`, never read `gonic.db` from Go, never expose Gonic URLs or Subsonic credentials (`u`, `t`, `s`, `p`) to browsers or logs.
- **SQLite integrity:** Local persistent disk only; split Writer (`_txlock=immediate`) and Reader (`query_only(ON)`); no host `root` / `sqlite3` touching live `app.db`; backups execute via UID `65532:65532` Go binary (`G-001`).
- **Container hardening (`G-002`):** Keep `cap_drop: [ALL]` with zero `cap_add` and `read_only: true` across `backend`, `gonic :4747`, and optional `caddy :8080/:8443`.
- **Verification honesty:** Report exact `PASS` / `FAIL` / `BLOCKED` / `NOT RUN` status. Never delete, skip, or mute failing tests to force green CI.
- **Forbidden without explicit User approval:** `git add` / `commit` / `push` / force-push, destructive host ops, production deploys, modifying `Accepted` ADRs, touching `f:\Build\MemoStack`.
