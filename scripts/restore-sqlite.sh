#!/usr/bin/env sh
# MyPop-music SQLite Verified Restore Script (G-001, ADR-0004)
# Usage: scripts/restore-sqlite.sh /srv/mypop/backups/app-YYYYMMDDTHHMMSSZ.db
set -eu

if [ "$#" -ne 1 ]; then
  printf 'usage: %s <snapshot-path.db>\n' "$0" >&2
  exit 2
fi

SNAPSHOT="$1"
CHECKSUM_FILE="${SNAPSHOT}.sha256"
COMPOSE_FILE="${MYPOP_COMPOSE_FILE:-infra/compose/docker-compose.yml}"
DATA_HOST_DIR="${MYPOP_DATA_DIR:-/srv/mypop/data}"
TARGET_DB="${DATA_HOST_DIR}/app.db"
READY_URL="${MYPOP_READY_URL:-http://127.0.0.1:8080/readyz}"

if [ ! -f "${SNAPSHOT}" ]; then
  printf 'error: snapshot not found: %s\n' "${SNAPSHOT}" >&2
  exit 1
fi

if [ ! -f "${CHECKSUM_FILE}" ]; then
  printf 'error: checksum file missing: %s\n' "${CHECKSUM_FILE}" >&2
  exit 1
fi

EXPECTED_HASH="$(awk '{print $1}' "${CHECKSUM_FILE}")"
ACTUAL_HASH="$(sha256sum "${SNAPSHOT}" | awk '{print $1}')"
if [ "${EXPECTED_HASH}" != "${ACTUAL_HASH}" ]; then
  printf 'error: sha256 mismatch expected=%s actual=%s\n' "${EXPECTED_HASH}" "${ACTUAL_HASH}" >&2
  exit 1
fi
printf 'verified sha256=%s\n' "${ACTUAL_HASH}"

printf 'stopping backend container...\n'
docker compose -f "${COMPOSE_FILE}" stop backend

printf 'replacing %s and clearing stale -wal/-shm files...\n' "${TARGET_DB}"
cp -f "${SNAPSHOT}" "${TARGET_DB}.restoring"
mv -f "${TARGET_DB}.restoring" "${TARGET_DB}"
rm -f "${TARGET_DB}-wal" "${TARGET_DB}-shm"
chown 65532:65532 "${TARGET_DB}"
chmod 0640 "${TARGET_DB}"

printf 'starting backend container...\n'
docker compose -f "${COMPOSE_FILE}" start backend

i=0
while [ "${i}" -lt 20 ]; do
  if curl -fsS "${READY_URL}" >/dev/null 2>&1; then
    printf 'restore verified: %s returned 200 OK\n' "${READY_URL}"
    exit 0
  fi
  i="$((i + 1))"
  sleep 1
done

printf 'error: backend did not become ready at %s within 20s\n' "${READY_URL}" >&2
exit 1
