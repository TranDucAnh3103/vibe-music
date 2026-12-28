#!/usr/bin/env sh
# MyPop-music SQLite Verified Backup Script (G-001, ADR-0004)
# Runs strictly via `docker exec --user 65532:65532` inside the Backend container.
# NEVER executes host root sqlite3 against live app.db / -wal / -shm.
set -eu

CONTAINER="${MYPOP_BACKEND_CONTAINER:-mypop-backend}"
BACKUP_HOST_DIR="${MYPOP_BACKUP_DIR:-/srv/mypop/backups}"
DATA_HOST_DIR="${MYPOP_DATA_DIR:-/srv/mypop/data}"
LOCK_FILE="${MYPOP_BACKUP_LOCK:-/tmp/mypop-backup.lock}"
RETENTION_DAYS="${MYPOP_BACKUP_RETENTION_DAYS:-14}"

TS="$(date -u +%Y%m%dT%H%M%SZ)"
DEST_IN_CONTAINER="/backups/app-${TS}.db"
DEST_ON_HOST="${BACKUP_HOST_DIR}/app-${TS}.db"
START_EPOCH="$(date -u +%s)"

log() {
  printf '%s level=%s msg="%s"\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "$2"
}

exec 9>"${LOCK_FILE}"
if command -v flock >/dev/null 2>&1; then
  if ! flock -n 9; then
    log "warn" "another backup run holds ${LOCK_FILE}; skipping"
    exit 0
  fi
fi

if [ ! -d "${BACKUP_HOST_DIR}" ]; then
  log "error" "backup directory does not exist: ${BACKUP_HOST_DIR}"
  exit 1
fi

# Verify >= 2x free disk headroom relative to live app.db size.
DB_FILE="${DATA_HOST_DIR}/app.db"
if [ -f "${DB_FILE}" ]; then
  DB_BYTES="$(wc -c < "${DB_FILE}" | tr -d ' ')"
  FREE_KB="$(df -Pk "${BACKUP_HOST_DIR}" | awk 'NR==2 {print $4}')"
  FREE_BYTES="$((FREE_KB * 1024))"
  REQUIRED_BYTES="$((DB_BYTES * 2))"
  if [ "${FREE_BYTES}" -lt "${REQUIRED_BYTES}" ]; then
    log "error" "insufficient disk space: free=${FREE_BYTES} required=${REQUIRED_BYTES}"
    exit 1
  fi
fi

log "info" "starting backup container=${CONTAINER} dest=${DEST_IN_CONTAINER}"
if ! docker exec --user 65532:65532 "${CONTAINER}" /app/server backup --dest "${DEST_IN_CONTAINER}"; then
  log "error" "backup command failed inside ${CONTAINER}"
  exit 1
fi

END_EPOCH="$(date -u +%s)"
DURATION_SEC="$((END_EPOCH - START_EPOCH))"
SIZE_BYTES="unknown"
if [ -f "${DEST_ON_HOST}" ]; then
  SIZE_BYTES="$(wc -c < "${DEST_ON_HOST}" | tr -d ' ')"
fi
log "info" "backup completed dest=${DEST_ON_HOST} bytes=${SIZE_BYTES} duration_s=${DURATION_SEC}"

# Retention cleanup: keep newest verified snapshot unconditionally.
NEWEST="$(ls -1t "${BACKUP_HOST_DIR}"/app-*.db 2>/dev/null | head -n 1 || true)"
find "${BACKUP_HOST_DIR}" -maxdepth 1 -type f -name 'app-*.db' -mtime "+${RETENTION_DAYS}" | while read -r old_file; do
  if [ -n "${NEWEST}" ] && [ "${old_file}" = "${NEWEST}" ]; then
    continue
  fi
  rm -f "${old_file}" "${old_file}.sha256"
  log "info" "pruned expired snapshot=${old_file}"
done
