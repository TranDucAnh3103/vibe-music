# SQLite Backup & Restore Runbook (`OC-3`, `G-001`, `ADR-0004`)

## 1. Safety Rules
- **NO always-on backup container.** Scheduling runs via host `cron` or `systemd` timer.
- **FORBIDDEN:** Never run host `root` or host `sqlite3` CLI directly against live `app.db`, `app.db-wal`, or `app.db-shm` (risks `root:root` ownership corruption causing `SQLITE_READONLY` inside UID `65532` container).
- Backups execute exclusively via the Go Backend binary under UID `65532:65532`:
  ```bash
  docker exec --user 65532:65532 mypop-backend /app/server backup --dest /backups/app-<timestamp>.db
  ```

## 2. Backup Flow (`scripts/backup-sqlite.sh`)
1. Acquire `flock` lockfile (prevent overlapping runs).
2. Verify free disk headroom `>= 2×` current `app.db` size.
3. Trigger `docker exec --user 65532:65532` running `VACUUM INTO` `.tmp` → `PRAGMA integrity_check` (`ok`) → `fsync` → atomic rename `.tmp` → `.db` → write `.sha256`.
4. Emit structured timestamped log line (status, duration, bytes, checksum).
5. Prune expired snapshots per retention policy (never delete the newest verified snapshot).

## 3. Restore Flow (`scripts/restore-sqlite.sh`)
1. Stop Backend cleanly (`docker compose stop backend`).
2. Verify `.sha256` checksum and `PRAGMA integrity_check` on the snapshot file.
3. Replace `app.db`, remove stale `app.db-wal` / `app.db-shm`, and verify ownership is `65532:65532`.
4. Start Backend (`docker compose start backend`) and confirm `/readyz` returns `200 OK`.

## 4. Gonic Internal Database (`gonic.db`)
Backed up separately (quiesced snapshot with Gonic stopped or Gonic-safe sqlite backup). Go Backend never reads or backs up `gonic.db`.
