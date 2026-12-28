#!/usr/bin/env sh
# MyPop-music BaseCore Verification Runner (POSIX / Linux CI parity)
set -eu

ROOT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
FAILED=0

run_check() {
  label="$1"
  shift
  printf '\n==> %s\n' "${label}"
  if "$@"; then
    printf '[PASS] %s\n' "${label}"
  else
    printf '[FAIL] %s\n' "${label}"
    FAILED=1
  fi
}

# Backend checks
(
  cd "${ROOT_DIR}/backend"
  run_check "go vet ./..." go vet ./...
  run_check "go test -count=1 ./..." go test -count=1 ./...
  run_check "CGO_ENABLED=0 go build ./cmd/server" env CGO_ENABLED=0 go build -o /tmp/mypop-server-check ./cmd/server
  rm -f /tmp/mypop-server-check

  if command -v golangci-lint >/dev/null 2>&1; then
    run_check "golangci-lint run" golangci-lint run
  else
    printf '[BLOCKED] golangci-lint not installed on host\n'
  fi

  if command -v govulncheck >/dev/null 2>&1; then
    run_check "govulncheck ./..." govulncheck ./...
  else
    printf '[BLOCKED] govulncheck not installed on host\n'
  fi
) || FAILED=1

# Frontend checks
(
  cd "${ROOT_DIR}/apps/web"
  run_check "web typecheck" pnpm run typecheck
  run_check "web lint" pnpm run lint
  run_check "web test" pnpm run test
  run_check "web build" pnpm run build
) || FAILED=1

# Infra Compose syntax check
if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
  run_check "docker compose config (base)" docker compose -f "${ROOT_DIR}/infra/compose/docker-compose.yml" config -q
  run_check "docker compose config (dev)" docker compose -f "${ROOT_DIR}/infra/compose/docker-compose.yml" -f "${ROOT_DIR}/infra/compose/docker-compose.dev.yml" config -q
  run_check "docker compose config (caddy)" docker compose -f "${ROOT_DIR}/infra/compose/docker-compose.yml" -f "${ROOT_DIR}/infra/compose/docker-compose.caddy.yml" --profile caddy config -q
else
  printf '[BLOCKED] Docker daemon unavailable; skipping docker compose config\n'
fi

exit "${FAILED}"
