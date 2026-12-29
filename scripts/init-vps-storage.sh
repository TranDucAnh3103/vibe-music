#!/usr/bin/env bash
# Initializes the unified VPS shared root storage tree with least-privilege ownership.
# Usage: sudo VPS_STORAGE_ROOT=/srv/vibe-music bash scripts/init-vps-storage.sh
set -euo pipefail

ROOT="${VPS_STORAGE_ROOT:-/srv/vibe-music}"
BACKEND_UID="${BACKEND_UID:-65532}"
BACKEND_GID="${BACKEND_GID:-65532}"
PUID="${PUID:-1000}"
PGID="${PGID:-1000}"
CADDY_UID="${CADDY_UID:-1000}"
CADDY_GID="${CADDY_GID:-1000}"

if [[ "$ROOT" == "/" || "$ROOT" == *".."* || "$ROOT" != /* ]]; then
  echo "ERROR: VPS_STORAGE_ROOT must be a dedicated absolute path (got '$ROOT')" >&2
  exit 1
fi

echo "Initializing Vibe Music VPS storage root: $ROOT"
mkdir -p \
  "$ROOT/data" \
  "$ROOT/backups" \
  "$ROOT/music/imports" \
  "$ROOT/gonic/data" \
  "$ROOT/gonic/cache" \
  "$ROOT/caddy/data" \
  "$ROOT/caddy/config" \
  "$ROOT/secrets"

chown -R "$BACKEND_UID:$BACKEND_GID" "$ROOT/data" "$ROOT/backups" "$ROOT/music"
chown -R "$PUID:$PGID" "$ROOT/gonic"
chown -R "$CADDY_UID:$CADDY_GID" "$ROOT/caddy"
chmod 755 "$ROOT/music" "$ROOT/music/imports"
chmod 750 "$ROOT/data" "$ROOT/backups" "$ROOT/gonic" "$ROOT/gonic/data" "$ROOT/gonic/cache" "$ROOT/caddy" "$ROOT/caddy/data" "$ROOT/caddy/config" "$ROOT/secrets"

SECRET_FILE="$ROOT/secrets/gonic_password"
if [[ ! -f "$SECRET_FILE" ]]; then
  echo "NOTE: Create $SECRET_FILE with your Gonic service password:"
  echo "  openssl rand -base64 32 > '$SECRET_FILE'"
  echo "  chown $BACKEND_UID:$BACKEND_GID '$SECRET_FILE' && chmod 400 '$SECRET_FILE'"
fi

echo "Done. Storage root ready under $ROOT"
